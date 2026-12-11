// L1126/t3 : la salle des machines d'après la spec v3 (11-12) et sa maquette demo-v3, sur la vraie salle du 11-12 figée et anonymisée
// (test/salle-fixture-11-12.ts). Un test par cas R1 à R5 de la spec v3, § 1, et par absence comblée (colonne « En prod », case « IA locale »),
// puis la page nourrie de la fixture à 1440 px, mesurée (aucune étiquette n'en touche une autre) et capturée (SALLE_CAPTURES=<dossier>).
process.env.TZ = 'Europe/Paris'; // les heures de la fixture sont celles de nos machines (heure de Paris), le Chrome lancé plus bas aussi
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runsDuMoteur } from '../src/salle/salle-evenements.js';
import type { Evenement, MachineSalle, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { DEMARRAGE, ERREUR_SSH, MAINTENANT, PROJETS, vueFigee } from './salle-fixture-11-12.js';
import { AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const PAGE = '../templates/salle/';
const { bandeauNonLues, casesDuRun, etatsDeLaVue, raisonNonLue, texteQuestion } = await import(`${PAGE}bord.mjs`);
const { boitesEtiquettes, colonnesDe, disposerCarte, recouvre, sousEtiquette, surLaCarte } = await import(`${PAGE}disposition.mjs`);

const mesure = (t: string, taille = 13) => t.length * taille * 0.6;
const cle = (r: RunSalle) => `${r.projet}:${r.lot}`;
const machine = (v: VueSalle, nom: string) => v.machines.find((m) => m.nom === nom)!;
const tous = (v: VueSalle) => v.machines.flatMap((m) => m.runs);
const a = (hm: string) => new Date(`2026-12-11T${hm}+01:00`);
/** Les appareils du ciel : machine, nom et suite de l'étiquette. */
const ciel = (v: VueSalle, t = MAINTENANT) => disposerCarte(v.machines, 1440, mesure, t.getTime(), undefined, { revue: true, prod: !!v.prod }).appareils
  .map((x: { machine: string; etiquette: { titre: string; suite: string } }) => `${x.machine} ${x.etiquette.titre}${x.etiquette.suite}`);

const v0 = await vueFigee();

describe('L1126/t3 spec v3, R1 : le projet d’un run est son dépôt, jamais le dossier de travail', () => {
  it('ciel, bandeau, À bord et fil disent « atlas-web:Q4/admin-6 », « cadence:L1126/t2 » — ni « .po-… », ni « -lead », ni « cadence-L1126_t1 »', () => {
    const connus = PROJETS.map(([n]) => n);
    // les dossiers de travail de la fixture : « .po-atlas-web-Q4_admin-6-lead », « .po-cadence-L1126_t1 » (lot L1126/t2) ; la ligne FINI du moteur
    // écrit « cadence-L1126_t1:L1126/t2 »
    expect(tous(v0).map((r) => r.projet).filter((p) => !connus.includes(p))).toEqual([]);
    expect(v0.evenements.filter((e) => e.lot).map((e) => e.lot.split(':')[0]).filter((p) => !connus.includes(p!))).toEqual([]);
    expect(ciel(v0)).toContain('portable atlas-web:Q4/admin-6');
    expect(v0.evenements.find((e) => e.type === 'fini' && e.lot.endsWith(':L1126/t2'))!.lot).toBe('cadence:L1126/t2');
    expect(etatsDeLaVue(v0, MAINTENANT.getTime()).question.map(cle)).toEqual(['atlas-web:Q4/admin-5']);
    expect(JSON.stringify(v0)).not.toMatch(/"projet":"\.|"lot":"[^"]*-lead|cadence-L1126_t1:/);
  });
});

describe('L1126/t3 spec v3, R2 : une machine non lue garde les runs que le journal du moteur dit en vol', () => {
  it('tour : cadence:L1083 et L1084 ; ci-runner : cadence:L1085 — en contour, « vu par le moteur », en colonne Code ; 5 runs en vol', () => {
    const vus = (nom: string) => machine(v0, nom).runs.map((r) => [cle(r), r.moteur, r.statut, r.etape]);
    expect(vus('tour').sort()).toEqual([['cadence:L1083', true, 'vol', 'Session'], ['cadence:L1084', true, 'vol', 'Session']]);
    expect(vus('ci-runner')).toEqual([['cadence:L1085', true, 'vol', 'Session']]);
    // dans l'ordre de lancement : L1084 (08:33) avant L1083, relancé à 08:47 après sa revue non conforme
    // cadence:L1061 (LANCÉ 07:48, A_REVOIR 08:47) et atlas-web:Q4/a-propos-2 (LANCÉ 08:26, A_REVOIR 08:47) ont fini : pas en vol
    expect(ciel(v0).filter((x: string) => !x.startsWith('portable'))).toEqual(['tour cadence:L1084 · vu par le moteur, dernière ligne il y a 38 min',
      'tour cadence:L1083 · vu par le moteur, dernière ligne il y a 24 min', 'ci-runner cadence:L1085 · vu par le moteur, dernière ligne il y a 22 min']); // L1126/t6 : l'âge de la dernière ligne est dit
    expect(etatsDeLaVue(v0, MAINTENANT.getTime()).enVol).toBe(5); // 2 lus sur portable + 3 du journal
    const c = disposerCarte(v0.machines, 1440, mesure, MAINTENANT.getTime(), undefined, { revue: true, prod: true });
    expect(new Set(c.appareils.filter((x: { run: RunSalle }) => x.run.moteur).map((x: { colonne: string }) => x.colonne))).toEqual(new Set(['Code']));
  });

  it('« non lue depuis 09:00 (ssh : cadence absent) » : l’heure du premier échec, la raison en quelques mots, le bandeau qui les nomme ensemble', () => {
    expect(machine(v0, 'tour').erreur).toBe(ERREUR_SSH);
    expect(machine(v0, 'tour').erreurDepuis).toBe(DEMARRAGE.toISOString()); // relue en échec à 09:11:30 : la panne date toujours de 09:00
    expect(raisonNonLue(machine(v0, 'tour'))).toBe('ssh : cadence absent');
    expect(raisonNonLue({ lire: 'ssh', erreur: 'ssh: connect to host tour port 22: Connection refused' })).toBe('ssh : ssh: connect to host tour port 22: Connection refused');
    expect(bandeauNonLues(v0)).toEqual([{ noms: ['tour', 'ci-runner'], depuis: '09:00', raison: 'ssh : cadence absent', moteur: true,
      texte: 'non lues depuis 09:00 (ssh : cadence absent) — leurs runs viennent du journal du moteur, dessinés en contour' }]);
    expect(machine(v0, 'portable').runs.some((r) => r.moteur)).toBe(false); // lue : aucun run tiré du journal
  });

  it('un run déjà lu n’est pas ajouté une seconde fois ; une ligne qui suit le LANCÉ le termine ; une ligne sans machine ne compte pas', () => {
    const l = (hm: string, type: string, m: string, lot: string): Evenement => ({ heure: a(hm).toISOString(), type, machine: m, lot, texte: '', source: 'moteur' });
    const lignes = [l('08:00', 'lancé', 'tour', 'p:L1'), l('08:00', 'lancé', 'tour', 'p:L2'), l('08:30', 'a_revoir', 'tour', 'p:L2'), l('08:40', 'revue', '', 'p:L1'),
      l('08:00', 'lancé', 'ci-runner', 'p:L3')];
    expect(runsDuMoteur('tour', lignes, []).map(cle)).toEqual(['p:L1']);
    const lu = { projet: 'p', lot: 'L1', machine: 'tour', debut: a('08:01').toISOString() } as RunSalle;
    expect(runsDuMoteur('tour', lignes, [lu])).toEqual([]);
  });

  it('« À bord » d’un run vu par le moteur : session et porte « détail non lu », le moteur rempli par sa ligne LANCÉ', () => {
    const r = machine(v0, 'tour').runs.find((x) => x.lot === 'L1084')!;
    expect(casesDuRun(r, v0, MAINTENANT.getTime()).map((c: { nom: string; etat: string; texte: string }) => [c.nom, c.etat, c.texte]).slice(0, 3))
      .toEqual([['Moteur', 'ok', '✓ fait · 08:33'], ['Session', 'na', 'détail non lu (machine non lue)'], ['Porte', 'na', 'détail non lu (machine non lue)']]);
  });
});

describe('L1126/t3 spec v3, R3 : la machine d’une ligne du fil est celle écrite dans la ligne', () => {
  it('LANCÉ tour → tour, FINI portable → portable ; REVUE, CORRECTION-AUTO, INTÉGRÉ-AUTO sans machine → aucune (la source déclare portable)', () => {
    const moteur = v0.evenements.filter((e) => e.source === 'moteur');
    const de = (type: string) => [...new Set(moteur.filter((e) => e.type === type).map((e) => e.machine))].sort();
    expect(de('lancé')).toEqual(['ci-runner', 'tour']);
    expect(de('fini')).toEqual(['portable']);
    expect(de('a_revoir')).toEqual(['ci-runner', 'tour']);
    for (const t of ['revue', 'correction-auto', 'intégré-auto', 'suite']) expect(de(t), t).toEqual(['']);
  });
});

describe('L1126/t3 spec v3, R4 : un intégré quitte le ciel 2 min après son éclair ; chaque avion d’une ligne a sa rangée', () => {
  const eclairs = (t: Date) => surLaCarte(machine(v0, 'portable'), t.getTime(), tous(v0)).filter((r: RunSalle) => r.statut === 'fini').map(cle);
  it('à 09:02 : cadence:L1126/t2 (intégré 09:00:46) est encore à Intégré, status:L23 (08:59:08) et atlas-web:Q4/admin-7 (08:56) sont partis ; à 09:11:30, aucun', () => {
    expect(eclairs(a('09:02:00'))).toEqual(['cadence:L1126/t2']);
    expect(eclairs(a('09:01:00')).sort()).toEqual(['cadence:L1126/t2', 'status:L23']);
    expect(eclairs(MAINTENANT)).toEqual([]);
  });

  it('rangées 0, −26, +26 dans l’ordre de lancement, quelle que soit la colonne ; aucune boîte d’étiquette n’en touche une autre', () => {
    const c = disposerCarte(v0.machines, 1440, mesure, a('09:01:00').getTime(), undefined, { revue: true, prod: true });
    const portable = c.appareils.filter((x: { machine: string }) => x.machine === 'portable');
    const ligne = c.routes.find((r: { nom: string }) => r.nom === 'portable').y;
    // lancés (heure de Paris) : cadence:L1126/t2 (07:46), status:L23 (08:33), N0/taf-echelle (09:06:03.43), Q4/admin-6 (09:06:03.56) — deux à Intégré, deux en Code
    expect(portable.map((x: { run: RunSalle; y: number }) => [cle(x.run), x.y - ligne])).toEqual([['cadence:L1126/t2', 0], ['status:L23', -26],
      ['atlas-web:N0/taf-echelle', 26], ['atlas-web:Q4/admin-6', -52]]);
    const b = boitesEtiquettes(c);
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) expect(recouvre(b[i], b[j]), `${b[i].id} / ${b[j].id}`).toBe(false);
  });
});

describe('L1126/t3 spec v3, R5 : une question de plus de 2 h sort du ciel et reste dans le bandeau', () => {
  const q = () => machine(v0, 'portable').runs.find((r) => r.statut === 'attend')!;
  it('atlas-web:Q4/admin-5, en question depuis hier 19 h 12 : hors du ciel, dans le bandeau « question posée depuis hier 19 h 12 · hors place »', () => {
    expect(cle(q())).toBe('atlas-web:Q4/admin-5');
    expect(ciel(v0).some((x: string) => x.includes('admin-5'))).toBe(false);
    expect(texteQuestion(q(), MAINTENANT.getTime())).toBe('question posée depuis hier 19 h 12 · hors place');
    expect(q().reprendre).toBe('cadence run --reponse 20261210181110-2171670 "…"');
  });

  it('la même question 1 h 59 après : un avion ambre « question posée · hors place » ; 2 h 01 après, hors du ciel', () => {
    const pose = Date.parse(q().dernier), dans = (min: number) => surLaCarte(machine(v0, 'portable'), pose + min * 60_000, tous(v0)).some((r: RunSalle) => r === q());
    expect([dans(119), dans(121)]).toEqual([true, false]);
    expect(sousEtiquette(q(), pose + 60 * 60_000)).toBe('question posée · hors place');
    expect(texteQuestion(q(), pose + 30 * 60_000)).toBe('question posée depuis 19 h 12 · hors place');
  });
});

describe('L1126/t3 spec v3, les deux absences de la v2', () => {
  it('colonne « En prod » : là dès que le journal de cadence deliver d’un projet existe ; aucun journal ni ligne LIVRÉ : absente', async () => {
    expect(v0.prod).toBe(true);
    expect(colonnesDe(v0.machines, { revue: true, prod: v0.prod })).toEqual(['Lecture', 'Code', 'Tests', 'Porte', 'Revue', 'Intégré', 'En prod']);
    const sans = await vueFigee(MAINTENANT, { livraisons: false });
    expect(sans.prod).toBe(false);
    expect(colonnesDe(sans.machines, { revue: true, prod: sans.prod })).not.toContain('En prod');
  });

  it('case « IA locale » : là dès qu’une ligne nomme une pré-lecture (FINI … pré-lecture 5090 : diff-….md), faite pour son run ; sinon absente', async () => {
    expect(v0.sources).toContain('pré-lecture');
    const t2 = machine(v0, 'portable').runs.find((r) => r.lot === 'L1126/t2')!, a6 = machine(v0, 'portable').runs.find((r) => r.lot === 'Q4/admin-6')!;
    const ia = (r: RunSalle, v: VueSalle) => casesDuRun(r, v, MAINTENANT.getTime()).find((c: { nom: string }) => c.nom === 'IA locale');
    expect(ia(t2, v0)).toMatchObject({ etat: 'ok', texte: '✓ fait · 09:01 · diff-cadence-L1126_t1-portable_L1126_t2.md' });
    expect(ia(a6, v0)).toMatchObject({ etat: 'attente', texte: 'en attente' });
    const sans = await vueFigee(MAINTENANT, { journal: (t) => t.replace(/ \(pré-lecture [^)]*\)/g, '') });
    expect(sans.sources).not.toContain('pré-lecture');
    expect(ia(machine(sans, 'portable').runs.find((r) => r.lot === 'Q4/admin-6')!, sans)).toBeUndefined();
  });
});

describe.skipIf(!AVEC_CHROME)('L1126/t3 la page nourrie de la vraie salle figée, à 1440 px (maquette v3)', () => {
  const fermer: (() => Promise<void>)[] = [];
  afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

  it('mêmes zones, mêmes avions, mêmes étiquettes que demo-v3 ; aucune étiquette n’en touche une autre ; capture (SALLE_CAPTURES)', async () => {
    const { n } = await pageDeVues(1440, v0, fermer);
    const lu = await n.eval<Record<string, unknown>>(`(() => {
      const t = (s) => [...document.querySelectorAll(s)].map((e) => e.textContent.trim());
      return {
        compteurs: ['enVol', 'lances', 'integres', 'revues'].map((id) => document.getElementById(id).textContent),
        question: t('#question > div'), nonlues: t('#nonlues > div'),
        colonnes: t('.lib-col'), machines: t('.nom-machine'), marges: [...document.querySelectorAll('.desc-machine, .etat-route')].map((e) => [...e.querySelectorAll('tspan')].map((s) => s.textContent)),
        avions: [...document.querySelectorAll('#avions .appareil')].map((g) => [g.querySelector('[data-etiquette]').textContent, g.classList.contains('contour')]),
        bord: document.getElementById('bord-nom').textContent, cases: t('#chaine .st b'),
        fil: [...document.querySelectorAll('#fil li')].slice(0, 4).map((li) => li.querySelector('.x').textContent.split(' ')[0]),
      }; })()`);
    expect(lu).toEqual({
      // lancés : les 10 lignes LANCÉ du jour (tour, ci-runner) + les 5 runs lus sur portable qu'aucune ne nomme (revue de t3, majeur 2 : 12 perdait des lancements)
      compteurs: ['5', '15', '4', '8'],
      question: ['atlas-web:Q4/admin-5question posée depuis hier 19 h 12 · hors place — répondre :cadence run --reponse 20261210181110-2171670 "…"'],
      nonlues: ['tour et ci-runner non lues depuis 09:00 (ssh : cadence absent) — leurs runs viennent du journal du moteur, dessinés en contour'],
      colonnes: ['Lecture', 'Code', 'Tests', 'Porte', 'Revue', 'Intégré', 'En prod'], machines: ['portable', 'tour', 'ci-runner'],
      marges: [['RTX 5090', '32 cœurs'], ['non lue depuis 09:00', 'runs du journal du moteur'], ['non lue depuis 09:00', 'runs du journal du moteur']],
      avions: [['atlas-web:N0/taf-echelle', false], ['atlas-web:Q4/admin-6', false], ['cadence:L1084 · vu par le moteur, dernière ligne il y a 38 min', true],
        ['cadence:L1083 · vu par le moteur, dernière ligne il y a 24 min', true], ['cadence:L1085 · vu par le moteur, dernière ligne il y a 22 min', true]],
      bord: 'atlas-web:Q4/admin-6', cases: ['Moteur', 'Session', 'Porte', 'Revue auto', 'IA locale', 'Lead'],
      // le plus récent en haut : les lancements de 09:06 (portable), puis les lignes du moteur sans machine (R3)
      fil: ['portable', 'portable', 'status:L23', 'status:L23'],
    });
    // aucune boîte d'étiquette (ciel, marge, colonnes) n'en touche une autre, mesurées dans la page
    const touches = await n.eval<string[][]>(`(() => { const b = [...document.querySelectorAll('#carte [data-etiquette]')].map((e) => [e.textContent, e.getBoundingClientRect()]).filter(([, r]) => r.width);
      const out = []; for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) { const [p, r] = b[i], [q, s] = b[j];
        if (r.left < s.right && s.left < r.right && r.top < s.bottom && s.top < r.bottom) out.push([p, q]); } return out; })()`);
    expect(touches).toEqual([]);
    expect(await n.eval<boolean>('document.documentElement.scrollWidth > innerWidth')).toBe(false);
    if (process.env.SALLE_CAPTURES) {
      mkdirSync(process.env.SALLE_CAPTURES, { recursive: true });
      writeFileSync(join(process.env.SALLE_CAPTURES, 'salle-v3-fixture-1440.png'), Buffer.from(await n.capture(), 'base64'));
    }
  }, 90_000);
});

// la machine non lue sans run du journal : le bandeau ne dit pas d'où viendraient ses runs
it('L1126/t3 une seule machine non lue, sans run du journal : « non lue depuis HH:MM (raison) », sans phrase sur le contour', () => {
  const m = { nom: 'tour', lire: 'ssh', erreur: ERREUR_SSH, erreurDepuis: DEMARRAGE.toISOString(), runs: [] } as unknown as MachineSalle;
  expect(bandeauNonLues({ machines: [m] }).map((g: { texte: string }) => g.texte)).toEqual(['non lue depuis 09:00 (ssh : cadence absent)']);
});
