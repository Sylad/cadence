// L1126/t2 : finir la salle sur la base de t1. Un test par défaut de la revue du 10-12 23 h 42 (1 à 7) et de ce que le lead a vu sur la vraie salle
// le 10-12 à 23 h 45 (8 à 13), tirés de la demande, de la spec et de la maquette (docs/maquettes/salle/demo-v2.html) ; chaque règle est essayée
// des deux côtés. Les captures à 1440 px (page et maquette côte à côte) s'écrivent avec SALLE_CAPTURES=<dossier> ; le GIF du README avec
// SALLE_GIF=<dossier de travail> (images capturées dans Chrome, assemblées par Pillow).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigSalle } from '../src/salle/salle-config.js';
import { nomDuProjet } from '../src/salle/salle-etapes.js';
import { compteursDuJour, dedoublonner, etapesDesSources } from '../src/salle/salle-evenements.js';
import { runsLocaux } from '../src/salle/salle-local.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import { lireJournal } from '../src/salle/salle-sources.js';
import type { EtatMachine, Evenement, MachineSalle, RunSalle, VueSalle } from '../src/salle/salle-types.js';
// @ts-expect-error module de la page, sans déclaration de types
import { caseDeLigne, casesDuRun, etatsDeLaVue, journalDuRun, lignesDuRun, metaDuRun } from '../templates/salle/bord.mjs';
// @ts-expect-error module de la page, sans déclaration de types
import { COLONNES, couleurAppareil, disposerCarte, memoireCarte } from '../templates/salle/disposition.mjs';
import { entreeDuLot } from './changelog-section.js';
import { tempDir } from './helpers.js';
import { constanteMaquette, nommer, vueDemo } from './salle-demo.js';
import { etatRun, projet } from './salle-helpers.js';
import { auRepos, AVEC_CHROME, navigateur, pageDeVues } from './salle-navigateur.js';

const racine = join(import.meta.dirname, '..');
const MAQUETTE = join(racine, 'docs', 'maquettes', 'salle', 'demo-v2.html');
const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

const T = new Date(2026, 11, 10, 12, 30);
const a = (h: number, m = 0) => new Date(2026, 11, 10, h, m).toISOString();
const hhmm = (iso: string) => new Date(iso).toTimeString().slice(0, 5);
/** Un run du lot api:L1 sur tour, lancé à `debut`. */
const run = (id: string, debut: string, plus: Partial<RunSalle> = {}): RunSalle => ({ id, projet: 'api', lot: 'L1', demande: '', machine: 'tour', statut: 'vol', raison: '', etape: 'Porte',
  etapes: [{ nom: 'Lancé', etat: 'fait', debut }, { nom: 'Session', etat: 'fait', debut }, { nom: 'Porte', etat: 'actif', debut }], debut, dernier: debut, ...plus });
const ligne = (heure: string, type: string, texte = '', plus: Partial<Evenement> = {}): Evenement => ({ heure, type, machine: '', lot: 'api:L1', texte, source: 'moteur', ...plus });
const vue = (machines: MachineSalle[], plus: Partial<VueSalle> = {}): VueSalle => ({ maintenant: T.toISOString(), bloqueApresMin: 20, projets: [], evenements: [], machines,
  compteurs: { lances: 0, integresSeuls: 0, revues: 0 }, sources: ['moteur'], ...plus });
const machine = (nom: string, runs: RunSalle[]): MachineSalle => ({ nom, libelle: '', lire: 'local', runs });
type Case = { nom: string; etat: string; texte: string };

describe('L1126/t2, revue du 10-12 23 h 42', () => {
  // 1. « À bord » d'un ancien run d'un lot relancé prenait les lignes du run suivant
  it('1. « À bord » : les lignes d’un lot relancé vont au run qu’elles suivent, dans les deux sens (A n’a pas la revue de B, B n’a pas celle de A)', () => {
    const A = run('a', a(10)), B = run('b', a(12));
    const evs = [ligne(a(12, 20), 'revue', 'conforme (run B)'), ligne(a(11, 55), 'lancé', 'B choisi'), ligne(a(11), 'revue', 'non conforme (run A)'), ligne(a(9, 55), 'lancé', 'A choisi')];
    const v = vue([machine('tour', [A, B])], { evenements: evs });
    const revue = (r: RunSalle) => casesDuRun(r, v, T.getTime()).find((c: Case) => c.nom === 'Revue auto').texte;
    expect([revue(A), revue(B)]).toEqual(['✓ fait · non conforme (run A)', '✓ fait · conforme (run B)']);
    // le moteur : A lancé à 9 h 55 (son lancement, pas celui de B), B à 11 h 55, 5 min avant son lancement (le moteur choisit, puis lance)
    const moteur = (r: RunSalle) => casesDuRun(r, v, T.getTime()).find((c: Case) => c.nom === 'Moteur').texte;
    expect([moteur(A), moteur(B)]).toEqual([`✓ fait · ${hhmm(a(9, 55))}`, `✓ fait · ${hhmm(a(11, 55))}`]);
    expect(lignesDuRun(A, evs, [A, B]).map((e: Evenement) => e.texte)).toEqual(['non conforme (run A)', 'A choisi']);
    expect(lignesDuRun(B, evs, [A, B]).map((e: Evenement) => e.texte)).toEqual(['conforme (run B)', 'B choisi']);
    expect(journalDuRun(A, evs, 4, [A, B]).map((e: Evenement) => e.texte)).toEqual(['non conforme (run A)', 'A choisi']);
    expect(metaDuRun(A, v)).toBe(`tour · lancé par le moteur à ${hhmm(A.debut).replace(':', ' h ')}`);
    // sans B (le lot n'a pas été relancé), A garde toutes les lignes de son lot écrites après lui
    expect(lignesDuRun(A, evs, [A]).map((e: Evenement) => e.texte)).toEqual(['conforme (run B)', 'B choisi', 'non conforme (run A)', 'A choisi']);
  });

  // 2. runDeLEtape appliquait l'avance de 10 min aux lignes REVUE et LIVRÉ
  it.each(['revue', 'livré'])('2. une ligne %s de A à 11 h 58 reste à A quand B est lancé à 12 h 03 ; écrite à 12 h 04, elle est à B', (type) => {
    const nom = type === 'revue' ? 'Revue' : 'En prod';
    const A = run('a', a(11, 30)), B = run('b', a(12, 3));
    const de = (heure: string) => etapesDesSources([A, B], [ligne(heure, type, 'x')]).map((r) => r.etapes.some((e) => e.nom === nom));
    expect(de(a(11, 58))).toEqual([true, false]);
    expect(de(a(12, 4))).toEqual([false, true]);
    // même règle dans la page : « À bord » de A garde la ligne de 11 h 58, celui de B ne la prend pas
    const bord = (heure: string) => [A, B].map((r) => lignesDuRun(r, [ligne(heure, type, 'x')], [A, B]).length);
    expect(bord(a(11, 58))).toEqual([1, 0]);
    expect(bord(a(12, 4))).toEqual([0, 1]);
  });
  it('2. une ligne LANCÉ ou une étape déclarée garde son avance de 10 min : à 11 h 58, elle est à B lancé à 12 h 03 ; à 11 h 50, à A', () => {
    const A = run('a', a(11, 30)), B = run('b', a(12, 3));
    const de = (heure: string) => etapesDesSources([A, B], [ligne(heure, 'etape', 'Pré-lecture')]).map((r) => r.etapes.some((e) => e.nom === 'Pré-lecture'));
    expect(de(a(11, 58))).toEqual([false, true]);
    expect(de(a(11, 50))).toEqual([true, false]);
  });

  // 3. le GIF du README : 1440 px, la nouvelle page, données de démonstration anonymisées ; texte alternatif et doc à jour
  it('3. le GIF du README fait 1440 px de large et s’anime ; son texte alternatif et docs/salle.md décrivent la page de la maquette, pas l’ancienne', () => {
    const gif = readFileSync(join(racine, 'docs', 'salle-des-machines.gif')), png = readFileSync(join(racine, 'docs', 'salle-des-machines.png'));
    expect(gif.subarray(0, 6).toString()).toBe('GIF89a');
    expect(gif.readUInt16LE(6)).toBe(1440);
    expect(gif.filter((o, i) => o === 0x2c && gif[i - 1] === 0x00 && gif[i - 7] === 0xf9).length).toBeGreaterThan(10); // plusieurs images (extension 21 F9 04 … 00, puis 2C)
    expect(png.readUInt32BE(16)).toBe(1440);
    const readme = readFileSync(join(racine, 'README.md'), 'utf8'), alt = /<img alt="([^"]+)" src="docs\/salle-des-machines\.gif"/.exec(readme)![1]!;
    for (const vieux of ['Lancé, Session, Porte, Intégré', 'BLOQUÉ banner', 'laptop and workstation']) expect(alt, vieux).not.toContain(vieux);
    for (const neuf of ['Lecture', 'En prod', 'À bord', 'Fil de bord']) expect(alt, neuf).toContain(neuf);
    expect(readme).toMatch(/src="docs\/salle-des-machines\.gif" width="1440"/);
    const doc = readFileSync(join(racine, 'docs', 'salle.md'), 'utf8'), gifDoc = doc.slice(doc.indexOf('## The GIF of the README'), doc.indexOf('## Narrow screens'));
    expect(gifDoc).toContain('1440 px');
    expect(gifDoc).not.toMatch(/880 px|four `cadence run`/);
    expect(gifDoc).toContain('SALLE_GIF');
  });

  // 4. le fragment du changelog se contredisait (ligne d'alerte « toujours là » puis « disparue », temps de vol, traînée depuis Lancé)
  it('4. changelog.d/L1126.md ne dit plus ce que la page ne fait pas : ni ligne d’alerte, ni temps de vol sur l’avion, ni avions au-dessus de la route', () => {
    const f = entreeDuLot(racine, 'L1126'); // le fragment, ou la section publiée une fois le fragment retiré
    for (const faux of ['alert line is always there', 'time in flight', 'right above the route', 'from the `Lancé` beacon']) expect(f, faux).not.toContain(faux);
    expect(f).toContain('The alert line and the legend are gone');
    expect(f).toMatch(/on the line of its machine/);
  });

  // 5. docs/salle.md disait un compteur de revues facultatif et une chaîne qui défile : la page affiche toujours le compteur, sans défilement
  it('5. docs/salle.md dit ce que fait la page : quatre compteurs toujours là, six cases sur une rangée sans défilement', () => {
    const doc = readFileSync(join(racine, 'docs', 'salle.md'), 'utf8'), page = readFileSync(join(racine, 'templates', 'salle', 'index.html'), 'utf8');
    expect(doc).not.toMatch(/only when a source gives review lines|scrolls sideways/);
    expect(doc).toMatch(/four counters, always shown/);
    expect(page).toContain('<b id="revues">'); // le compteur est dans la page, sans condition
    const css = readFileSync(join(racine, 'templates', 'salle', 'salle.css'), 'utf8');
    expect(css).not.toMatch(/\.chain\{[^}]*overflow-x/);
  });

  // 6. les lignes de moteur exportées par --etat d'une machine distante n'ouvraient ni la case Moteur ni « par le moteur »
  it('6. une machine distante qui déclare un moteur (--etat) ouvre la case Moteur et « lancé par le moteur » ; sans moteur déclaré nulle part, ni l’un ni l’autre', async () => {
    const maintenant = new Date(), il = (min: number) => new Date(maintenant.getTime() - min * 60_000).toISOString();
    const r: RunSalle = run('r1', il(30)); // machine « tour » : ce que lireEtatMachine rend d'une sortie --etat
    const lire = async (etat: EtatMachine) => {
      const config: ConfigSalle = { machines: [{ nom: 'tour', libelle: '', lire: 'ssh', hote: 'tour' }], sources: [], bloqueApresMin: 20, port: 0, fichier: null };
      const s = serveurSalle({ config, dossiers: [], projets: [], env: {}, maintenant: () => maintenant, lireDistante: async () => etat, compterCommits: async () => 0 });
      fermer.push(s.fermer);
      s.relireDistantes();
      await new Promise((ok) => setTimeout(ok, 30));
      return s.relire();
    };
    const avec = await lire({ lu: maintenant.toISOString(), runs: [r], sources: ['moteur'], evenements: [{ ...ligne(il(31), 'lancé', 'choisi'), machine: '' }] });
    const rv = avec.machines[0]!.runs[0]!;
    expect(avec.sources).toEqual(['moteur']);
    expect(casesDuRun(rv, avec).map((c: Case) => [c.nom, c.etat])[0]).toEqual(['Moteur', 'ok']);
    expect(metaDuRun(rv, avec)).toMatch(/^tour · lancé par le moteur à /);
    // une salle distante d'avant (sans « sources ») : ses lignes de moteur suffisent
    const ancienne = await lire({ lu: maintenant.toISOString(), runs: [r], evenements: [{ ...ligne(il(31), 'lancé', 'choisi'), machine: '' }] });
    expect(ancienne.sources).toEqual(['moteur']);
    const sans = await lire({ lu: maintenant.toISOString(), runs: [r], evenements: [] });
    expect(sans.sources).toEqual([]);
    expect(casesDuRun(sans.machines[0]!.runs[0]!, sans).map((c: Case) => c.nom)).not.toContain('Moteur');
    expect(metaDuRun(sans.machines[0]!.runs[0]!, sans)).toMatch(/^tour · lancé à /);
  });

  // 7. une ligne datée ISO avec Z ou décalage était sautée sans rien dire
  it('7. une ligne de moteur datée ISO, avec Z, un décalage ou des millisecondes, est lue à son instant ; une ligne mal formée reste sautée', () => {
    const evs = lireJournal(['2026-12-10T10:16:00Z LANCÉ portable api:L10 choisi', '2026-12-10T11:20:00+01:00 REVUE api:L9 : conforme',
      '2026-12-10T11:21:30.250-0100 REVUE api:L8 : non conforme', '2026-12-10T11:22 FINI api:L7 fini', '2026-12-10TXX:22 FINI api:L6', '2026-12-10 PAUSE'].join('\n'),
    { maintenant: T, source: 'moteur' });
    expect(evs.map((e) => [e.heure, e.type, e.machine, e.lot, e.texte])).toEqual([
      ['2026-12-10T10:16:00.000Z', 'lancé', 'portable', 'api:L10', 'choisi'], ['2026-12-10T10:20:00.000Z', 'revue', '', 'api:L9', 'conforme'],
      ['2026-12-10T12:21:30.250Z', 'revue', '', 'api:L8', 'non conforme'], [new Date(2026, 11, 10, 11, 22).toISOString(), 'fini', '', 'api:L7', 'fini']]);
  });
});

describe('L1126/t2, vu par le lead sur la vraie salle (10-12 23 h 45)', () => {
  // 8. 162 lancés, 81 intégrés, 123 revues pour une journée d'une quarantaine de runs
  it('8. compteurs : une ligne portée par deux sources ou deux machines compte une fois, un run vu par deux machines aussi ; rien d’hier', () => {
    const hier = new Date(2026, 11, 9, 23, 50).toISOString();
    const L = (heure: string, type: string, lot: string, machine = '') => ({ ...ligne(heure, type, 'x', { lot, machine }) });
    // la même ligne lue ici et exportée par deux autres machines, puis une ligne d'hier. L1126/t7 (revue de t6, mineur 3) : la machine d'une ligne
    // est celle que la ligne écrit (spec v3, R3), la même d'où qu'on la lise — ce test donnait à chaque copie le nom de la machine qui la lisait
    const sources = [L(a(9), 'revue', 'api:L2'), L(a(9), 'revue', 'api:L2'), L(a(9), 'revue', 'api:L2'), L(hier, 'revue', 'api:L3'),
      L(a(9, 5), 'lancé', 'api:L9', 'portable'), L(a(9, 5), 'lancé', 'api:L9', 'portable'), L(hier, 'lancé', 'api:L8'),
      L(a(10), 'intégré-auto', 'api:L9'), L(a(10), 'intégré-auto', 'api:L9')];
    const r1 = { ...run('r1', a(8)), lot: 'L1' }, fini = { ...run('r2', a(8, 30)), lot: 'L2', statut: 'fini' as const, integre: 'abc', principale: true, fin: a(9, 30) };
    const runs = [r1, { ...r1, machine: 'ci' }, fini, { ...fini, machine: 'portable' }, { ...run('r0', hier), lot: 'L0', statut: 'fini' as const, integre: 'def', principale: true, fin: hier }];
    expect(compteursDuJour(runs, sources, T)).toEqual({ lances: 3, integresSeuls: 2, revues: 1 }); // r1, r2, L9 ; r2 et L9 ; la revue de L2
    // l'autre côté : deux lignes différentes restent deux, deux runs différents restent deux
    expect(compteursDuJour([r1, { ...r1, id: 'r3', debut: a(11) }], [L(a(9), 'revue', 'api:L2'), L(a(9, 1), 'revue', 'api:L2')], T)).toEqual({ lances: 2, integresSeuls: 0, revues: 2 });
    // minuit local : une ligne de 00 h 01 compte, celle de 23 h 59 la veille non
    expect(compteursDuJour([], [L(new Date(2026, 11, 10, 0, 1).toISOString(), 'revue', 'api:L4'), L(new Date(2026, 11, 9, 23, 59).toISOString(), 'revue', 'api:L5')], T).revues).toBe(1);
    expect(dedoublonner(sources).length).toBe(5);
    // l'autre côté (L1126/t7) : la même heure, le même lot, le même texte sur deux machines sont deux lignes, et deux lancements
    const deux = [L(a(9, 5), 'lancé', 'api:L9', 'portable'), L(a(9, 5), 'lancé', 'api:L9', 'tour')];
    expect(dedoublonner(deux).length).toBe(2);
    expect(compteursDuJour([], deux, T).lances).toBe(2);
  });

  it('8. le serveur : un journal lu ici et exporté par une machine distante donne une ligne au fil et compte une fois', async () => {
    const d = tempDir(), maintenant = new Date(), hm = (min: number) => new Date(maintenant.getTime() - min * 60_000);
    const iso = (min: number) => hm(min).toISOString();
    const journal = `${iso(5)}\trevue\tportable\tapi:L2\tconforme\n${iso(4)}\tlancé\tportable\tapi:L9\tchoisi\n`;
    writeFileSync(join(d, 'moteur.log'), journal);
    const distants = lireJournal(journal, { maintenant, source: 'moteur' });
    const config: ConfigSalle = { machines: [{ nom: 'portable', libelle: '', lire: 'local' }, { nom: 'tour', libelle: '', lire: 'ssh', hote: 'tour' }],
      sources: [{ fichier: join(d, 'moteur.log') }], bloqueApresMin: 20, port: 0, fichier: null };
    const s = serveurSalle({ config, dossiers: [d], projets: [], env: {}, maintenant: () => maintenant, compterCommits: async () => 0,
      lireDistante: async () => ({ lu: maintenant.toISOString(), runs: [], evenements: distants, sources: ['moteur'] }) });
    fermer.push(s.fermer);
    s.relireDistantes();
    await new Promise((ok) => setTimeout(ok, 30));
    const v = s.relire();
    expect(v.evenements.filter((e) => e.texte === 'conforme').length).toBe(1);
    const jour = hm(5).toDateString() === maintenant.toDateString() && hm(4).toDateString() === maintenant.toDateString();
    expect(v.compteurs).toEqual(jour ? { lances: 1, integresSeuls: 0, revues: 1 } : expect.anything());
  });

  // 9. « N runs en vol » comptait des runs bloqués ou arrêtés depuis des jours
  it('9. « runs en vol » ne compte que les runs vivants qui avancent ; un run arrêté dont le lot a été relancé sort du ciel, dans la ligne repliée', () => {
    const t = T.getTime(), il = (min: number) => new Date(t - min * 60_000).toISOString();
    const vol = run('v', il(10), { lot: 'L1' }), bloque = run('b', il(40), { lot: 'L2', statut: 'bloque', raison: 'porte rouge, corrections épuisées', dernier: il(35) });
    const question = run('q', il(50), { lot: 'L3', statut: 'attend', raison: 'question posée' });
    const remplace = run('x', il(300), { lot: 'L1', statut: 'bloque', raison: 'processus du run arrêté', dernier: il(290) });
    const e = etatsDeLaVue(vue([machine('tour', [vol, bloque, question, remplace])]), t);
    expect(e.enVol).toBe(1);
    expect(e.abandonnes.map((x: { run: RunSalle; relance?: string }) => [x.run.id, x.relance])).toEqual([['x', vol.debut]]);
    expect(e.question.map((r: RunSalle) => r.id)).toEqual(['q']);
    const c = disposerCarte([machine('tour', [vol, bloque, question, remplace])], 1200, (s: string) => s.length * 8, t, memoireCarte());
    expect(c.appareils.map((p: { run: RunSalle }) => p.run.id).sort()).toEqual(['b', 'q', 'v']); // le bloqué non relancé reste dans le ciel, rouge
    // l'autre côté : le même run arrêté sans relance du lot reste dans le ciel ; un relancé sur une autre machine en sort aussi
    expect(etatsDeLaVue(vue([machine('tour', [remplace])]), t).abandonnes).toEqual([]);
    expect(etatsDeLaVue(vue([machine('tour', [remplace]), machine('ci', [{ ...vol, machine: 'ci' }])]), t).abandonnes.length).toBe(1);
    // un run fini ou en vol n'est jamais « remplacé » ; un run en vol plus ancien qu'un autre du même lot reste en vol
    expect(etatsDeLaVue(vue([machine('tour', [{ ...remplace, statut: 'vol' }, vol])]), t).enVol).toBe(2);
  });

  // 9, vu sur la vraie salle le 11-12 : alfred:L11, interrompu la veille et jamais relancé, était encore rouge dans le ciel
  it('9. un run arrêté (processus interrompu ou mort), même jamais relancé, n’est ni en vol ni dans le ciel : il est dans la ligne repliée, « arrêté vers HH:MM »', () => {
    const t = T.getTime(), il = (min: number) => new Date(t - min * 60_000).toISOString();
    const arrete = run('s', il(600), { lot: 'L4', statut: 'bloque', raison: 'processus du run arrêté', dernier: il(590), arrete: true });
    const rouge = run('r', il(60), { lot: 'L5', statut: 'bloque', raison: 'porte rouge, corrections épuisées', dernier: il(50) });
    const v = vue([machine('tour', [arrete, rouge])]), e = etatsDeLaVue(v, t);
    expect([e.enVol, e.abandonnes.map((x: { run: RunSalle; arrete?: string }) => [x.run.id, x.arrete])]).toEqual([0, [['s', il(590)]]]);
    const c = disposerCarte(v.machines, 1200, (s: string) => s.length * 8, t, memoireCarte());
    expect(c.appareils.map((p: { run: RunSalle }) => p.run.id)).toEqual(['r']); // le bloqué qui attend le lead reste rouge dans le ciel
    // le drapeau vient de l'état du run : interrompu, ou en cours avec un processus mort ; pas une porte rouge
    const d = tempDir(), depot = projet(d, 'orbite'), debut = new Date(Date.now() - 3_600_000).toISOString();
    etatRun(d, { id: '20261211070000-1', repo: depot, lot: 'L1', etat: 'interrompu', debut });
    etatRun(d, { id: '20261211070000-2', repo: depot, lot: 'L2', etat: 'en-cours', debut }, { vivant: false });
    etatRun(d, { id: '20261211070000-3', repo: depot, lot: 'L3', etat: 'porte-rouge', debut });
    etatRun(d, { id: '20261211070000-4', repo: depot, lot: 'L6', etat: 'en-cours', debut }, { vivant: true });
    const lus = runsLocaux({ dossiers: [d], machine: 'tour', maintenant: new Date(), bloqueApresMin: 600, env: {} });
    expect(lus.map((r) => [r.lot, r.statut, !!r.arrete]).sort()).toEqual([['L1', 'bloque', true], ['L2', 'bloque', true], ['L3', 'bloque', false], ['L6', 'vol', false]]);
  });

  // 10. noms de worktree affichés bruts
  it('10. le projet d’un run lancé dans un worktree est celui du dépôt (« cadence », pas « .bb-cadence-L1126_t1 »), même worktree retiré', () => {
    const d = tempDir(), depot = projet(d, 'orbite'), wt = join(d, '.wk-orbite-L7_t2');
    execFileSync('git', ['-C', depot, 'worktree', 'add', '-q', '--detach', wt]);
    expect(nomDuProjet(wt, 'L7/t2')).toBe('orbite');
    expect(nomDuProjet(depot, 'L7/t2')).toBe('orbite');
    expect(nomDuProjet(join(d, '.bb-cadence-L1126_t1'), 'L1126/t1')).toBe('cadence'); // retiré : lu par son nom
    expect(nomDuProjet(join(d, 'sans-point-L3'), 'L3')).toBe('sans-point-L3'); // un dossier qui n'est pas caché garde son nom
    etatRun(d, { id: '20261210110000-1', repo: wt, lot: 'L7/t2', etat: 'en-cours', debut: new Date().toISOString() }, { vivant: true });
    const runs = runsLocaux({ dossiers: [d], machine: 'tour', maintenant: new Date(), bloqueApresMin: 20, env: {} });
    expect(runs.map((r) => [r.projet, r.lot])).toEqual([['orbite', 'L7/t2']]);
  });

  // 11. ciel trop haut (570 px contre 470) et avions posés au-dessus de leur ligne
  it('11. à 1440 px (1240 px de carte), le ciel de la démo fait la hauteur de la maquette, et chaque avion est sur la ligne de sa machine ou à une rangée d’elle', () => {
    const v = vueDemo(), c = disposerCarte(v.machines, 1240, (s: string, t = 13) => s.length * t * 0.6, Date.now(), memoireCarte(), { revue: true, prod: true });
    expect(Math.abs(c.hauteur - 470)).toBeLessThanOrEqual(20);
    for (const p of c.appareils) {
      const route = c.routes.find((r: { nom: string }) => r.nom === p.machine), d = p.y - route.y;
      expect(Math.abs(d), p.id).toBeLessThanOrEqual(26);
      if (p.rang === 0) expect(d, p.id).toBe(0);
    }
    // les routes sont espacées comme les voies de la maquette : (470 − 58 − 28) / 3 = 128 px
    expect(c.routes.map((r: { y: number }) => r.y)).toEqual([122, 250, 378]);
  });

  // 11, vu sur la vraie salle le 11-12 : deux machines injoignables à 1 et 2 créneaux, routes à 24 px, noms et « injoignable » l'un sur l'autre
  it('11. une route de 1 ou 2 rangées garde la place de sa marge (nom au-dessus de la ligne, état ou description au-dessous) : deux marges voisines ne se touchent pas', () => {
    const t = T.getTime(), m = (nom: string, creneaux: number): MachineSalle => ({ ...machine(nom, []), libelle: 'i9 · 32 Go', creneaux, erreur: 'ssh : refusé', lu: a(11) });
    const c = disposerCarte([machine('big', [run('v', a(12))]), m('dark', 2), m('mini', 1)], 1240, (s: string, k = 13) => s.length * k * 0.6, t, memoireCarte());
    // la marge d'une route occupe de 20 px au-dessus de sa ligne (le nom, 16 px) à 34 px au-dessous (deux lignes de 12 px, à +16 et +30)
    const marges = c.routes.map((r: { y: number; haut: number; hauteur: number }) => [r.y - 20, r.y + 34, r.haut, r.haut + r.hauteur]);
    for (const [i, [h, b, haut, bas]] of marges.entries()) {
      expect(h, `route ${i}`).toBeGreaterThanOrEqual(haut);
      expect(b, `route ${i}`).toBeLessThanOrEqual(bas);
      if (i) expect(h, `route ${i}`).toBeGreaterThan(marges[i - 1]![1]!);
    }
  });

  // 12. couleur à l'étape Porte : verte au lieu d'ambre
  it('12. la couleur d’un avion suit son étape comme la maquette : vert de Lecture à Tests, ambre à Porte et Revue, rose à Intégré et En prod ; rouge seulement bloqué', () => {
    const r = run('a', a(10));
    expect(COLONNES.map((c: string) => couleurAppareil(r, c))).toEqual(['--green', '--green', '--green', '--amber', '--amber', '--mag', '--mag']);
    expect(COLONNES.map((c: string) => couleurAppareil({ ...r, statut: 'bloque' }, c))).toEqual(Array(7).fill('--red'));
    expect(couleurAppareil({ ...r, statut: 'attend' }, 'Code')).toBe('--amber');
    expect([couleurAppareil(r, 'Porte', true), couleurAppareil({ ...r, statut: 'fini' }, 'Intégré', true)]).toEqual(['--dim', '--mag']);
  });

  // 13. journal « À bord » vide avec les données de démonstration
  it('13. avec les données de démonstration, le journal « À bord » de chaque run a ses lignes, nommées par la case qui les écrit (Moteur, Session, Porte…)', () => {
    const v = vueDemo(), runs = v.machines.flatMap((m) => m.runs);
    for (const r of runs) expect(journalDuRun(r, v.evenements, 4, runs).length, `${r.projet}:${r.lot}`).toBeGreaterThanOrEqual(2);
    const l10 = runs.find((r) => r.lot === 'L10')!, lignes = journalDuRun(l10, v.evenements, 4, runs);
    expect(lignes.map((e: Evenement) => caseDeLigne(e).nom)).toEqual(['Session', 'Session', 'Moteur']);
    expect(lignes.at(-1).texte).toBe('cadence suivant → majordome:L10, portable froide');
    expect(caseDeLigne(ligne(a(9), 'revue', 'conforme'))).toEqual({ nom: 'Revue auto', couleur: '--ink' });
    expect(caseDeLigne({ ...ligne(a(9), 'bloque'), source: undefined })).toEqual({ nom: 'Session', couleur: '--red' });
    expect(caseDeLigne({ ...ligne(a(9), 'porte'), source: undefined }).nom).toBe('Porte');
    expect(caseDeLigne({ ...ligne(a(9), 'integre'), source: undefined }).nom).toBe('Lead');
  });

  it('les données de démonstration anonymisées ne nomment aucune machine ni aucun projet de la maquette', () => {
    const v = vueDemo({ anonyme: true }), texte = JSON.stringify(v);
    const vrais = [...constanteMaquette<[string, string][]>('LANES').map(([n]) => n), ...constanteMaquette<[string, number][]>('PROJ').map(([n]) => n), 'veille-web'];
    // « cadence suivant » est la commande du moteur (le produit filmé), pas le projet « cadence » de la maquette
    for (const n of vrais) expect(new RegExp(`(?<![\\p{L}\\d-])${n}(?![\\p{L}\\d-]| suivant)`, 'u').test(texte), n).toBe(false);
    expect(nommer('portable majordome:L10', true)).toBe('poste concierge:L10');
  });
});

/** La hauteur des zones de la page (titre, ciel, « À bord », fil et océan) et les avions : position, couleur, ligne de leur machine. */
const ZONES = `(() => { const h = (s) => Math.round(document.querySelector(s).getBoundingClientRect().height);
  return { top: h('.top'), nd: h('.nd'), bord: h('.bord'), low: h('.low') }; })()`;

describe.skipIf(!AVEC_CHROME)('L1126/t2 : la page à 1440 px, à côté de la maquette', () => {
  it('11-13. mêmes zones et mêmes hauteurs que la maquette (±20 px), avions sur leur ligne et colorés par étape, « À bord » rempli ; captures (SALLE_CAPTURES)', async () => {
    const v = vueDemo(), { n } = await pageDeVues(1440, v, fermer);
    const m = await navigateur(1440);
    fermer.push(m.fermer);
    await m.aller(`file://${MAQUETTE}`);
    // la maquette est mesurée une fois chargée (polices et chaîne de six cases posées), pas après un délai fixe
    const pret = `document.readyState === 'complete' && document.fonts.status === 'loaded' && document.getElementById('chain').children.length === 6`;
    for (let i = 0; i < 40 && !(await m.eval<boolean>(pret)); i++) await new Promise((ok) => setTimeout(ok, 150));
    await new Promise((ok) => setTimeout(ok, 300));
    const [page, maquette] = [await n.eval<Record<string, number>>(ZONES), await m.eval<Record<string, number>>(ZONES)];
    for (const z of Object.keys(maquette)) expect(Math.abs(page[z]! - maquette[z]!), `${z} : page ${page[z]}, maquette ${maquette[z]}`).toBeLessThanOrEqual(20);
    // chaque avion sur sa ligne (ou à une rangée d'elle), dans la couleur de son étape
    const avions = await n.eval<[string, string, number][]>(auRepos(`[...document.querySelectorAll('#avions .appareil')].map((g) => { const b = g.querySelector('path').getBoundingClientRect();
      const lignes = [...document.querySelectorAll('line.route')].map((l) => l.getBoundingClientRect().top);
      return [g.querySelector('.etiquette text').textContent, g.querySelector('path').getAttribute('fill'), Math.min(...lignes.map((y) => Math.abs(b.top + b.height / 2 - y)))]; })`));
    const couleurs = Object.fromEntries(avions.map(([nom, fill]) => [nom, fill]));
    expect(couleurs).toEqual({ 'majordome:L10': '#3ee07a', 'majordome:L8/t3': '#3ee07a', 'cadence:L1026': '#3ee07a', 'cadence:L924': '#ffb627', 'atlas-web:N0/colour-state': '#3ee07a' });
    for (const [nom, , d] of avions) expect(d, nom).toBeLessThanOrEqual(27);
    expect(avions.filter(([, , d]) => d <= 2).length).toBe(3); // le plus ancien de chaque machine est sur sa ligne
    // « À bord » : le run le plus récent par défaut, son journal rempli ; un clic sur majordome:L10 le met à bord, comme la maquette
    expect(await n.eval<number>(`document.querySelectorAll('#bord-journal li').length`)).toBeGreaterThanOrEqual(2);
    await n.eval(`document.querySelector('#avions [data-run$="20261210111600-4210"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    expect(await n.eval(`[document.getElementById('bord-nom').textContent, [...document.querySelectorAll('#bord-journal li')].map((l) => [...l.children].slice(1).map((s) => s.textContent).join(' '))]`))
      .toEqual(['majordome:L10', [expect.stringMatching(/^Session /), expect.stringMatching(/^Session /), 'Moteur cadence suivant → majordome:L10, portable froide']]);
    expect(await n.eval(`document.getElementById('bord-meta').textContent`)).toMatch(/^portable · lancé par le moteur à /);
    const dossier = process.env.SALLE_CAPTURES;
    if (!dossier) return;
    mkdirSync(dossier, { recursive: true });
    await n.eval(`scrollTo(0, 0)`);
    writeFileSync(join(dossier, 'salle-t2-page-1440.png'), Buffer.from(await n.capture(), 'base64'));
    writeFileSync(join(dossier, 'salle-t2-maquette-1440.png'), Buffer.from(await m.capture(), 'base64'));
  }, 90_000);

  // 3. le GIF : la démo anonymisée qui avance (un run passe la porte puis la revue et s'intègre, un autre entre en session, un nouveau arrive)
  it.skipIf(!process.env.SALLE_GIF)('3. tourne le GIF du README à 1440 px sur la démo anonymisée (SALLE_GIF=<dossier>)', async () => {
    const dossier = process.env.SALLE_GIF!, images = join(dossier, 'images');
    mkdirSync(images, { recursive: true });
    const t0 = Date.now(), base = { anonyme: true, maintenant: t0 };
    const nouveau = (id: string, cle: string, machine: string, debut: string): RunSalle => {
      const [p, l] = cle.split(':') as [string, string];
      return { id, projet: p, lot: l, demande: 'Export CSV des relevés', machine, statut: 'vol', raison: '', etape: 'Lancé', etapes: [{ nom: 'Lancé', etat: 'actif', debut }],
        debut, dernier: debut, modele: 'opus' };
    };
    const etapes: Record<string, string[]>[] = [
      {}, { 'cadence:L924': ['10:58', '11:00', '11:21', '11:45', '11:50'] },
      { 'cadence:L924': ['10:58', '11:00', '11:21', '11:45', '11:50'], 'cadence:L1026': ['11:43', '11:50'] },
      { 'cadence:L924': ['10:58', '11:00', '11:21', '11:45', '11:50', '11:51'], 'cadence:L1026': ['11:43', '11:50'], 'atlas-web:N0/colour-state': ['11:27', '11:28', '11:35', '11:51'] },
    ];
    const vues: VueSalle[] = etapes.map((e) => vueDemo({ ...base, etapes: e }));
    vues.push(vueDemo({ ...base, etapes: etapes[3], integres: ['cadence:L924'] }));
    const arrive = nouveau('20261210115100-7001', 'fonds-ecran:L18', 'ci-runner', new Date(t0).toISOString());
    vues.push(vueDemo({ ...base, etapes: { ...etapes[3], 'majordome:L8/t3': ['11:05', '11:51'] }, integres: ['cadence:L924'], plus: [arrive] }));
    const { n, pousser } = await pageDeVues(1440, vues[0]!, fermer);
    await n.largeur(1440, 1000);
    let k = 0;
    const filmer = async (ms: number, pas = 120) => {
      for (let t = 0; t < ms; t += pas) {
        writeFileSync(join(images, `${String(k++).padStart(4, '0')}.png`), Buffer.from(await n.capture(), 'base64'));
        await new Promise((ok) => setTimeout(ok, pas));
      }
    };
    await new Promise((ok) => setTimeout(ok, 800));
    await filmer(1_500, 500);
    for (const v of vues.slice(1)) { await pousser(v); await filmer(2_400); }
    await filmer(2_000, 500);
    const sortie = join(racine, 'docs', 'salle-des-machines.gif'), fixe = join(racine, 'docs', 'salle-des-machines.png');
    const py = `import sys, glob\nfrom PIL import Image\nfs = sorted(glob.glob(sys.argv[1] + '/*.png'))\nims = [Image.open(f).convert('RGB').crop((0, 0, 1440, 1000)) for f in fs]\n`
      // une palette tirée de plusieurs images (les verts, l'ambre, le rose et le rouge de chaque étape y sont), 128 couleurs, sans tramage
      + `pick = ims[::max(1, len(ims) // 8)]\nmos = Image.new('RGB', (1440, 1000 * len(pick)))\nfor i, im in enumerate(pick): mos.paste(im, (0, 1000 * i))\n`
      + `pal = mos.quantize(colors=128, method=Image.Quantize.MEDIANCUT)\nq = [im.quantize(palette=pal, dither=Image.Dither.NONE) for im in ims]\n`
      + `q[0].save(sys.argv[2], save_all=True, append_images=q[1:], duration=120, loop=0, optimize=True)\nims[-1].save(sys.argv[3], optimize=True)\n`;
    execFileSync('python3', ['-c', py, images, sortie, fixe], { cwd: dossier }); // Pillow est souvent installé pour l'utilisateur : pas de -I
    expect(readdirSync(images).length).toBeGreaterThan(20);
  }, 180_000);
});
