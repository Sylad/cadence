// L1126/t1, passe « maquette + spec » (10-12, 22 h 44) : la page de `cadence salle` est la maquette validée (docs/maquettes/salle/demo-v2.html) nourrie
// des vraies données. Acceptation de la spec (section 6) : (2) un test compare la structure de la page à la maquette — colonnes, compteurs, cases
// « À bord », titres des panneaux, style règle par règle ; (3) chaque ligne du tableau des états a son test, lu sur la page dans un vrai navigateur ;
// (1) la capture à 1440 px de la page nourrie de données proches de la maquette, posée à côté de celle de la maquette (SALLE_CAPTURES=<dossier>).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { lireSalle } from '../src/salle/salle-config.js';
import { compteursDuJour, etapesDesSources, livraisonConnue } from '../src/salle/salle-evenements.js';
import { lireJournal } from '../src/salle/salle-sources.js';
import type { EtapeRun, Evenement, MachineSalle, RunSalle, VueSalle } from '../src/salle/salle-types.js';
// @ts-expect-error module de la page, sans déclaration de types
import { CASES, casesDuRun, etatsDeLaVue, journalDuRun, metaDuRun } from '../templates/salle/bord.mjs';
// @ts-expect-error module de la page, sans déclaration de types
import { abandonne, COLONNES, disposerCarte, texteLueA } from '../templates/salle/disposition.mjs';
import { AVEC_CHROME, envChrome, navigateur, pageDeVues, serveurDeVues } from './salle-navigateur.js';

const racine = join(import.meta.dirname, '..');
const MAQUETTE = join(racine, 'docs', 'maquettes', 'salle', 'demo-v2.html');
const maquette = readFileSync(MAQUETTE, 'utf8');
const page = readFileSync(join(racine, 'templates', 'salle', 'index.html'), 'utf8');
const style = readFileSync(join(racine, 'templates', 'salle', 'salle.css'), 'utf8');

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

type Case = { nom: string; etat: string; texte: string; couleur: string };
const il = (min: number, t = Date.now()) => new Date(t - min * 60_000).toISOString();
const hhmm = (iso: string) => new Date(iso).toTimeString().slice(0, 5);
/** Une constante de la maquette (`const NOM=[…];`), lue dans son script. */
const constante = <T>(nom: string): T => JSON.parse(new RegExp(`const ${nom}=(\\[.*?\\]);\\n`, 's').exec(maquette)![1]!.replace(/,\s*\]/g, ']')) as T;
const textes = (html: string, re: RegExp) => [...html.matchAll(re)].map((m) => m[1]!.replace(/<[^>]+>/g, '').trim());

/** Un run à l'étape `etape`, entré dans cette étape il y a `depuis` min. */
function run(machine: string, projet: string, lot: string, etape: string, o: Partial<RunSalle> & { depuis?: number; noms?: string[] } = {}): RunSalle {
  const { depuis = 5, noms = ['Lancé', 'Session', 'Porte', 'Intégré'], ...plus } = o, statut = plus.statut ?? 'vol', ici = noms.indexOf(etape);
  const etapes = noms.map((nom, i): EtapeRun => ({ nom, etat: statut === 'fini' || i < ici ? 'fait' : i === ici ? (statut === 'bloque' ? 'rouge' : 'actif') : 'avenir',
    ...(i <= ici ? { debut: il(depuis + (ici - i) * 3) } : {}) }));
  return { id: `${projet}-${lot}`.replace(/[^\w-]/g, '-'), projet, lot, demande: `Lot ${lot}`, machine, statut, raison: '', etape, etapes, debut: il(depuis + ici * 3), dernier: il(0), ...plus };
}
const machine = (nom: string, runs: RunSalle[], plus: Partial<MachineSalle> = {}): MachineSalle => ({ nom, libelle: '', lire: 'local', runs, ...plus });
const vue = (machines: MachineSalle[], plus: Partial<VueSalle> = {}): VueSalle => ({ maintenant: new Date().toISOString(), bloqueApresMin: 20, projets: [], evenements: [], machines,
  compteurs: { lances: 0, integresSeuls: 0, revues: 0 }, sources: [], prod: false, ...plus });

// ——— Acceptation 2 : la structure de la page est celle de la maquette ———
describe('L1126/t1 maquette : la structure de la page est celle de demo-v2.html', () => {
  it('même titre, mêmes 4 compteurs (libellés, ordre, couleurs, identifiants), mêmes titres de panneaux', () => {
    expect(textes(page, /<h1>(.*?)<\/h1>/g)).toEqual(['Salle des machines']);
    expect(textes(maquette, /<h1>(.*?)<span/g)).toEqual(['Salle des machines']);
    // L1126/t8 : le libellé de « runs en vol » porte un identifiant (il dit « (machines lues) » quand une machine n'est pas lue)
    const compteurs = (html: string) => [...html.matchAll(/<div class="(r[^"]*)"><b id="(\w+)">[^<]*<\/b><span(?: id="enVol-lib")?>([^<]+)<\/span><\/div>/g)].map((m) => m.slice(1, 4));
    expect(compteurs(maquette)).toEqual([['r', 'enVol', 'runs en vol'], ['r c', 'lances', 'lancés aujourd\'hui'], ['r m', 'integres', 'intégrés seuls'], ['r a', 'revues', 'revues de code']]);
    expect(compteurs(page)).toEqual(compteurs(maquette));
    // les panneaux : « À bord de … », « Fil de bord », « L'océan : commits des 30 derniers jours », dans cet ordre (la page n'en a pas d'autre)
    const panneaux = (html: string) => textes(html.replace(/<section id="panne".*?<\/section>/s, ''), /<h2>(.*?)(?:<span|<\/h2>)/g);
    expect(panneaux(maquette)).toEqual(['À bord de', 'Fil de bord', 'L\'océan : commits des 30 derniers jours']);
    expect(panneaux(page)).toEqual(panneaux(maquette));
  });

  it('mêmes zones, dans le même ordre : titre et compteurs, ciel, « À bord » (chaîne puis journal), fil et océan côte à côte', () => {
    const zones = (html: string) => [...html.matchAll(/class="(top|ro|nd|fig|bord|bh|chain|blog|low|box|feed|bars)[" ]/g)].map((m) => m[1]);
    expect(zones(maquette)).toEqual(['top', 'ro', 'nd', 'fig', 'bord', 'bh', 'chain', 'blog', 'low', 'box', 'feed', 'box', 'bars']);
    expect(zones(page)).toEqual(zones(maquette));
  });

  it('mêmes colonnes du ciel (les 7 de la maquette, dans son ordre) et mêmes cases « À bord » (les 6, mêmes couleurs)', () => {
    expect(COLONNES).toEqual(constante<string[]>('STAGES'));
    const ch = constante<[string, string, string][]>('CH');
    // la spec v2 nommait « Session » sans le modèle ; la maquette v3 (11-12) garde « IA locale », comme celle-ci
    const nomSpec: Record<string, string> = { 'Session Opus': 'Session' };
    expect(CASES.map((c: Case) => [c.nom, c.couleur])).toEqual(ch.map(([nom, , couleur]) => [nomSpec[nom] ?? nom, couleur]));
  });

  it('même style : chaque règle CSS de la maquette est dans salle.css, telle quelle', () => {
    const css = /<style>(.*?)<\/style>/s.exec(maquette)![1]!;
    const regles = css.slice(css.indexOf(':root{')).split('\n').map((l) => l.trim()).filter(Boolean);
    expect(regles.length).toBeGreaterThan(40);
    const copie = style.slice(style.indexOf('maquette : début'), style.indexOf('maquette : fin'));
    for (const r of regles) expect(copie.includes(r), r).toBe(true);
    // et rien d'un autre thème : les couleurs de la page sont celles de la maquette
    expect(/:root\{[^}]*\}/.exec(style)![0]).toBe(/:root\{[^}]*\}/.exec(css)![0]);
  });

  it('rien de nos noms dans le code de la page ni de la salle : machines, sous-titres et sources viennent de la config', () => {
    const lanes = constante<[string, string][]>('LANES').flat(), projets = constante<[string, number][]>('PROJ').map(([n]) => n).filter((n) => n !== 'cadence');
    const code = ['templates/salle/index.html', 'templates/salle/salle.js', 'templates/salle/bord.mjs', 'templates/salle/disposition.mjs', 'templates/salle/salle.css',
      'src/salle/salle-config.ts', 'src/salle/salle-serveur.ts', 'src/salle/salle-evenements.ts', 'src/salle/salle-sources.ts']
      .map((f) => readFileSync(join(racine, f), 'utf8').replace(/« [^»]*»/g, '')).join('\n'); // hors exemples cités entre guillemets dans un commentaire
    // le nom entier, pas un bout de mot (« entoure », « tourne »)
    const mot = (nom: string) => new RegExp(`(?<![\\p{L}\\d])${nom.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'iu');
    // « serveur » (sous-titre d'une machine de la maquette) est aussi le mot du code pour le serveur de la page : il n'est pas cherché
    for (const nom of [...lanes.filter((n) => n !== 'serveur'), ...projets, 'blue', 'qwen', '5090']) expect(mot(nom).test(code), nom).toBe(false);
  });
});

// ——— Les données réelles de chaque élément (sources-de-la-maquette.md) ———
describe('L1126/t1 maquette : les vraies données', () => {
  const T = new Date(2026, 11, 10, 12, 0, 0);

  it('salle.machines[].description est le sous-titre de la ligne (libelle reste lu) ; salle.sources[].nom nomme la source (« moteur » par défaut)', () => {
    const c = lireSalle({ salle: { machines: [{ nom: 'a', description: 'poste principal' }, { nom: 'b', libelle: 'serveur' }, { nom: 'c', description: 'gagne', libelle: 'perd' }],
      sources: [{ fichier: '/x/moteur.log' }, { nom: 'Pré-lecture', fichier: '/x/pre.log' }] } }, 'cadence.yaml');
    expect(c.machines.map((m) => m.libelle)).toEqual(['poste principal', 'serveur', 'gagne']);
    expect(c.sources.map((s) => s.nom)).toEqual(['moteur', 'pré-lecture']);
    expect(() => lireSalle({ salle: { machines: [{ nom: 'a', description: 3 }] } }, 'cadence.yaml')).toThrow(/salle\.machines\[0\]\.description doit être un texte/);
  });

  it('une ligne de journal de moteur « AAAA-MM-JJ HH:MM MOT [machine] projet:lot texte » est lue, avec ou sans machine ; une ligne sans date est sautée', () => {
    const evs = lireJournal(['2026-12-10 11:16 LANCÉ portable api:L10', '2026-12-10 11:20 REVUE api:L9/t1 : conforme', '2026-12-10 11:43 CORRECTION-AUTO api:L924 : en tête (non conforme n° 2)',
      '2026-12-10 11:50 PAUSE', 'du texte libre', '11:16 LANCÉ portable api:L10'].join('\n'), { maintenant: T, source: 'moteur' });
    expect(evs.map((e) => [hhmm(e.heure), e.type, e.machine, e.lot, e.texte, e.source])).toEqual([
      ['11:16', 'lancé', 'portable', 'api:L10', 'lancé', 'moteur'], ['11:20', 'revue', '', 'api:L9/t1', 'conforme', 'moteur'],
      ['11:43', 'correction-auto', '', 'api:L924', 'en tête (non conforme n° 2)', 'moteur'], ['11:50', 'pause', '', '', 'pause', 'moteur']]);
    // le format à tabulations d'avant reste lu
    expect(lireJournal('11:16\tetape\ttour\tapi:L1\tPré-lecture', { maintenant: T }).map((e) => [e.type, e.machine, e.lot, e.texte])).toEqual([['etape', 'tour', 'api:L1', 'Pré-lecture']]);
  });

  it('compteurs du jour : un run et la ligne LANCÉ de son lot comptent une fois ; intégrés seuls = runs intégrés + lignes INTÉGRÉ d’autres lots ; revues = lignes REVUE + revues de run ; hier ne compte pas', () => {
    const a = (h: number, m = 0) => new Date(2026, 11, 10, h, m).toISOString(), hier = new Date(2026, 11, 9, 23, 0).toISOString();
    const r = (lot: string, plus: Partial<RunSalle>): RunSalle => ({ ...run('tour', 'api', lot, 'Session'), debut: a(9), ...plus });
    const runs = [r('L1', {}), r('L2', { statut: 'fini', integre: 'abc', fin: a(10) }), r('L3', { debut: hier, statut: 'fini', integre: 'def', fin: hier }),
      r('L4', { etapes: [{ nom: 'Revue', etat: 'fait', debut: a(11) }] })];
    const ev = (heure: string, type: string, lot: string): Evenement => ({ heure, type, machine: '', lot, texte: '', source: 'moteur' });
    const sources = [ev(a(9), 'lancé', 'api:L1'), ev(a(9, 30), 'lancé', 'api:L9'), ev(hier, 'lancé', 'api:L8'), ev(a(10), 'intégré-auto', 'api:L2'), ev(a(10, 5), 'intégré-auto', 'api:L7'),
      ev(a(11), 'revue', 'api:L1'), ev(a(11, 5), 'revue', 'api:L7'), ev(hier, 'revue', 'api:L3')];
    expect(compteursDuJour(runs, sources, T)).toEqual({ lances: 4, integresSeuls: 2, revues: 3 }); // lancés : L1, L2, L4 (runs du jour) + L9 ; revues : 2 lignes + L4
    expect(compteursDuJour([], [], T)).toEqual({ lances: 0, integresSeuls: 0, revues: 0 });
  });

  it('une ligne REVUE d’une source est l’étape « Revue » de son run ; une ligne LIVRÉ fait connaître une livraison (« En prod »), rien d’autre ne le fait', () => {
    const r = run('tour', 'api', 'L1', 'Porte');
    const revue: Evenement = { heure: il(1), type: 'revue', machine: '', lot: 'api:L1', texte: 'conforme', source: 'moteur' };
    expect(etapesDesSources([r], [revue])[0]!.etapes.map((e) => e.nom)).toContain('Revue');
    expect(etapesDesSources([r], [{ ...revue, lot: 'api:L2' }])[0]!.etapes.map((e) => e.nom)).not.toContain('Revue');
    expect(livraisonConnue([r], [revue])).toBe(false);
    expect(livraisonConnue([r], [{ ...revue, type: 'livré' }])).toBe(true);
    expect(livraisonConnue([{ ...r, etapes: [...r.etapes, { nom: 'QA', etat: 'avenir' }] }], [])).toBe(true);
  });

  it('« À bord » : chaque case fait / en cours / en attente d’après le run et les lignes de ses sources ; lancé par le moteur ou par le lead ; 4 lignes de journal', () => {
    const r = run('portable', 'api', 'L10', 'Porte', { modele: 'opus', depuis: 7 });
    const ev = (min: number, type: string, source: string, texte = '', lot = 'api:L10'): Evenement => ({ heure: il(min), type, machine: '', lot, texte, source });
    const evenements = [ev(1, 'revue', 'moteur', 'conforme'), ev(2, 'note', 'pré-lecture', '0 majeur, 1 piste'), ev(11, 'lancé', 'moteur', 'choisi'), ev(3, 'revue', 'moteur', 'autre lot', 'api:L11'),
      ev(500, 'revue', 'moteur', 'run d’avant')];
    const v = vue([machine('portable', [r])], { evenements, sources: ['moteur', 'pré-lecture'] });
    expect(casesDuRun(r, v).map((c: Case) => [c.nom, c.etat, c.texte])).toEqual([['Moteur', 'ok', `✓ fait · ${hhmm(il(11))}`], ['Session', 'ok', '✓ fait'], ['Porte', 'on', '● en cours · 7 min'],
      ['Revue auto', 'ok', '✓ fait · conforme'], ['IA locale', 'ok', `✓ fait · ${hhmm(il(2))}`], ['Lead', 'attente', 'en attente']]);
    expect(casesDuRun(r, v)[1]!.quoi).toBe('opus · lit, code, lance les tests ciblés');
    expect(metaDuRun(r, v)).toBe(`portable · lancé par le moteur à ${hhmm(r.debut).replace(':', ' h ')}`);
    // sans ligne LANCÉ pour ce lot : lancé par le lead, la case Moteur le dit (maquette v3 : faite, « lancé à la main par le lead ») ; sans ligne de
    // revue ni de pré-lecture : en attente
    const sans = { ...v, evenements: [] };
    expect(casesDuRun(r, sans).map((c: Case) => [c.nom, c.etat])).toEqual([['Moteur', 'ok'], ['Session', 'ok'], ['Porte', 'on'], ['Revue auto', 'attente'], ['IA locale', 'attente'], ['Lead', 'attente']]);
    expect(casesDuRun(r, sans)[0]!.texte).toBe('lancé à la main par le lead');
    expect(metaDuRun(r, sans)).toMatch(/^portable · lancé par le lead à /);
    expect(metaDuRun(r, { ...sans, sources: [] })).toMatch(/^portable · lancé à /);
    // bloqué en porte : la case Porte est rouge et dit pourquoi ; intégré : tout est fait, le Lead dit le sha
    const rouge = run('portable', 'api', 'L10', 'Porte', { statut: 'bloque', raison: 'porte rouge, corrections épuisées' });
    expect(casesDuRun(rouge, sans).find((c: Case) => c.nom === 'Porte')).toMatchObject({ etat: 'rouge', texte: '✕ porte rouge, corrections épuisées' });
    const fini = run('portable', 'api', 'L10', 'Intégré', { statut: 'fini', integre: 'abc1234', fin: il(0) });
    expect(casesDuRun(fini, sans).filter((c: Case) => c.nom !== 'Moteur').map((c: Case) => c.etat)).toEqual(['ok', 'ok', 'attente', 'attente', 'ok']);
    expect(casesDuRun(fini, sans).at(-1)!.texte).toBe('✓ fait · intégré abc1234');
    // le journal : les lignes des sources de ce lot et les événements du run, 4 au plus, jamais celles d'un autre lot ni d'un run d'avant
    const duRun: Evenement = { heure: il(7), type: 'porte', machine: 'portable', lot: 'api:L10', texte: 'porte commence', run: r.id };
    const tries = [...evenements, duRun, { ...duRun, heure: il(10), type: 'session', texte: 'session commence' }].sort((x, y) => y.heure.localeCompare(x.heure));
    expect(journalDuRun(r, tries).map((e: { texte: string }) => e.texte)).toEqual(['conforme', '0 majeur, 1 piste', 'porte commence', 'session commence']);
  });
});

// ——— Acceptation 3 : chaque ligne du tableau des états (spec, section 3), lue sur la page ———
const AVIONS = `[...document.querySelectorAll('#avions .appareil')].map((g) => [g.dataset.run.split('/')[1], g.querySelector('path').getAttribute('fill'), g.querySelector('.etiquette text').textContent])`;
const montre = (sel: string) => `(() => { const e = document.querySelector('${sel}'); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0; })()`;
const VERT = '#3ee07a', AMBRE = '#ffb627', ROUGE = '#ff5a5a', GRIS = '#8a9aab', FOND = '#05080d';
/** Le trait de l'avion d'un run (L1126/t8 : en contour gris, sur le fond de la carte, quand sa machine n'est plus lue). */
const TRAITS = `[...document.querySelectorAll('#avions .appareil')].map((g) => g.querySelector('path').getAttribute('stroke'))`;

describe.skipIf(!AVEC_CHROME)('L1126/t1 maquette : le tableau des états, sur la page à 1440 px', () => {
  const ouvrir = (v: VueSalle) => pageDeVues(1440, v, fermer);

  // Porte de L1090 rouge le 12-12 : sans NODEVICE_SELECT, le Chrome des tests peut attendre l'affichage de WSLg et la première vue n'est pas rendue en 5 s.
  it('le Chrome des tests est lancé avec NODEVICE_SELECT=1, que la suite l\'ait ou non dans son environnement ; le reste est transmis tel quel', () => {
    expect(envChrome({ HOME: '/h' })).toEqual({ HOME: '/h', NODEVICE_SELECT: '1' });
    expect(envChrome({ HOME: '/h', NODEVICE_SELECT: '0' }).NODEVICE_SELECT).toBe('1');
    const avant = process.env.NODEVICE_SELECT; delete process.env.NODEVICE_SELECT;
    try { expect(envChrome().NODEVICE_SELECT).toBe('1'); expect(envChrome().PATH).toBe(process.env.PATH); } finally { if (avant !== undefined) process.env.NODEVICE_SELECT = avant; }
    expect(readFileSync(join(import.meta.dirname, 'salle-navigateur.ts'), 'utf8')).toMatch(/spawn\(CHROME!,[^;]*env: envChrome\(\) \}\);/s); // c'est bien lui que le lancement reçoit
  });

  it('aucun run en vol : lignes des machines vides, « Aucun run en vol » sous le ciel, compteurs et fil restent ; avec un run, la phrase part', async () => {
    const ev: Evenement = { heure: il(30), type: 'fini', machine: 'tour', lot: 'api:L1', texte: 'fini rc=integre' };
    const vide = vue([machine('portable', []), machine('tour', [])], { evenements: [ev], compteurs: { lances: 3, integresSeuls: 2, revues: 4 } });
    const { n, pousser } = await ouvrir(vide);
    const lire = () => n.eval(`[${montre('#vide')}, document.getElementById('vide').textContent, document.querySelectorAll('line.route').length, document.querySelectorAll('#avions .appareil').length,
      ['enVol', 'lances', 'integres', 'revues'].map((id) => document.getElementById(id).textContent), document.querySelectorAll('#fil li').length, document.querySelector('#fil li').textContent.includes('fini rc=integre')]`);
    expect(await lire()).toEqual([true, 'Aucun run en vol', 2, 0, ['0', '3', '2', '4'], 1, true]);
    await pousser({ ...vide, machines: [machine('portable', [run('portable', 'api', 'L2', 'Session')]), machine('tour', [])] });
    expect(await lire()).toEqual([false, 'Aucun run en vol', 2, 1, ['1', '3', '2', '4'], 1, true]);
  }, 60_000);

  it('machine non lue (spec v3, était « injoignable ») : sa ligne en pointillé ambre, « non lue depuis HH:MM », ses derniers avions en contour gris « lue à HH:MM » ; les autres continuent', async () => {
    const lu = il(12), { n } = await ouvrir(vue([machine('portable', [run('portable', 'api', 'L1', 'Session')]),
      machine('tour', [run('tour', 'api', 'L2', 'Porte')], { lire: 'ssh', erreur: 'Connection refused', lu })]));
    expect(await n.eval(`[...document.querySelectorAll('line.route')].map((l) => [l.getAttribute('stroke'), l.getAttribute('stroke-dasharray')])`)).toEqual([['#ff5ad9', null], [AMBRE, '6 6']]);
    expect(await n.eval(`[...document.querySelectorAll('.etat-route')].map((t) => [...t.querySelectorAll('tspan')].map((s) => s.textContent).join(' '))`)).toEqual([`non lue depuis ${hhmm(lu)}`]);
    expect(await n.eval(AVIONS)).toEqual([['api-L1', VERT, 'api:L1'], ['api-L2', FOND, `api:L2 · ${texteLueA(lu)}`]]);
    expect(await n.eval(TRAITS)).toEqual([null, GRIS]);
  }, 60_000);

  it('source figée (état non réécrit depuis plus de 5 min) : « figée depuis HH:MM » sur sa ligne, ses avions grisés, pas ceux des autres', async () => {
    const depuis = il(9), { n } = await ouvrir(vue([machine('portable', [run('portable', 'api', 'L1', 'Session')]),
      machine('tour', [run('tour', 'api', 'L2', 'Porte')], { lire: 'fichier', figeDepuis: depuis, lu: depuis })]));
    expect(await n.eval(`[...document.querySelectorAll('.etat-route')].map((t) => [...t.querySelectorAll('tspan')].map((s) => s.textContent).join(' '))`)).toEqual([`figée depuis ${hhmm(depuis)}`]);
    expect(await n.eval(AVIONS)).toEqual([['api-L1', VERT, 'api:L1'], ['api-L2', FOND, `api:L2 · ${texteLueA(depuis)}`]]);
    expect(await n.eval(TRAITS)).toEqual([null, GRIS]);
  }, 60_000);

  it('run en question : avion ambre, étiquette « question posée » ; L1189 : plus de bandeau, une icône neutre « ? 1 » près du titre, la commande dans sa bulle ; sans question, pas d’icône', async () => {
    const q = run('tour', 'api', 'L2', 'Session', { statut: 'attend', raison: 'question posée', reprendre: 'cadence run --reponse api-L2 "…"' });
    const { n, pousser } = await ouvrir(vue([machine('tour', [run('tour', 'api', 'L1', 'Porte'), q])]));
    // L1126/t2 : un avion à Porte est ambre (couleur par étape de la maquette) ; la question se dit par son étiquette
    // spec v3, R5 : une question récente reste un avion ambre, « question posée », et ne prend pas de place du moteur (« hors place »)
    expect(await n.eval(AVIONS)).toEqual([['api-L1', AMBRE, 'api:L1'], ['api-L2', AMBRE, 'api:L2 · question posée · hors place']]);
    expect(await n.eval(`[${montre('#questions-bouton')}, document.getElementById('questions-n').textContent, document.querySelector('#questions-liste code').textContent,
      document.getElementById('questions-liste').textContent.includes('api:L2'), document.getElementById('question')]`))
      .toEqual([true, '1', 'cadence run --reponse api-L2 "…"', true, null]);
    // dans l'en-tête, à côté du titre, au-dessus du ciel
    expect(await n.eval(`(() => { const y = (s) => document.querySelector(s).getBoundingClientRect(); return y('#questions-bouton').bottom <= y('.top').bottom && y('#questions-bouton').bottom <= y('#carte-bloc').top; })()`)).toBe(true);
    await pousser(vue([machine('tour', [run('tour', 'api', 'L1', 'Porte'), { ...q, statut: 'vol', raison: '' }])]));
    expect(await n.eval(montre('#questions-bouton'))).toBe(false);
    expect(await n.eval(AVIONS)).toEqual([['api-L1', AMBRE, 'api:L1'], ['api-L2', VERT, 'api:L2']]);
  }, 60_000);

  it('run bloqué (porte rouge, processus arrêté depuis moins de 24 h) : avion rouge, « bloqué depuis N min », dans le ciel', async () => {
    const b = run('tour', 'api', 'L3', 'Porte', { statut: 'bloque', raison: 'porte rouge, corrections épuisées', fin: il(38.5), dernier: il(38.5) });
    const hier = run('tour', 'api', 'L4', 'Session', { statut: 'bloque', raison: 'processus du run arrêté', fin: il(23 * 60 + 50.5), dernier: il(23 * 60 + 50.5) });
    const { n } = await ouvrir(vue([machine('tour', [run('tour', 'api', 'L1', 'Session'), b, hier])]));
    expect((await n.eval<string[][]>(AVIONS)).sort()).toEqual([['api-L1', VERT, 'api:L1'], ['api-L3', ROUGE, 'api:L3 · bloqué depuis 38 min'], ['api-L4', ROUGE, 'api:L4 · bloqué depuis 23 h 50']]);
    expect(await n.eval(montre('#abandonnes'))).toBe(false);
  }, 60_000);

  it('run abandonné (plus de 24 h sans bouger) : pas dans le ciel ; ligne repliée « N runs abandonnés » sous le ciel, avec la commande pour nettoyer', async () => {
    const vieux = (lot: string, h: number) => run('tour', 'api', lot, 'Porte', { statut: 'bloque', raison: 'porte rouge, corrections épuisées', fin: il(h * 60), dernier: il(h * 60) });
    // la limite, des deux côtés : 24 h moins une minute reste dans le ciel, 24 h plus une minute en sort ; un run en vol n'est jamais abandonné,
    // une question non plus (spec v3, R5 : elle reste sous l'icône des questions tant qu'on n'y a pas répondu, L1189)
    const t = Date.now(), a = (min: number, statut: RunSalle['statut'] = 'bloque') => abandonne({ ...vieux('x', 0), statut, fin: undefined, dernier: il(min, t) } as RunSalle, t);
    expect([a(24 * 60 - 1), a(24 * 60 + 1), a(24 * 60 + 1, 'attend'), a(24 * 60 + 1, 'vol'), a(24 * 60 + 1, 'fini')]).toEqual([false, true, false, false, false]);
    const { n, pousser } = await ouvrir(vue([machine('tour', [run('tour', 'api', 'L1', 'Session'), vieux('L5', 30), vieux('L6', 50)])]));
    expect(await n.eval(AVIONS)).toEqual([['api-L1', VERT, 'api:L1']]);
    expect(await n.eval(`[${montre('#abandonnes')}, document.querySelector('#abandonnes').open, document.querySelector('#abandonnes summary').textContent,
      [...document.querySelectorAll('#abandonnes code')].map((c) => c.textContent), document.getElementById('enVol').textContent]`))
      .toEqual([true, false, '2 runs abandonnés', ['cadence run --clore api-L5', 'cadence run --clore api-L6'], '1']);
    await pousser(vue([machine('tour', [run('tour', 'api', 'L1', 'Session'), vieux('L5', 30)])]));
    expect(await n.eval(`document.querySelector('#abandonnes summary').textContent`)).toBe('1 run abandonné');
    await pousser(vue([machine('tour', [run('tour', 'api', 'L1', 'Session')])]));
    expect(await n.eval(montre('#abandonnes'))).toBe(false);
  }, 60_000);

  it('pas de source moteur ni de pré-lecture déclarée : leurs cases (« Moteur », « Revue auto », « IA locale ») et la colonne « Revue » sont absentes, pas vides ; déclarées, elles sont là', async () => {
    const r = run('tour', 'api', 'L1', 'Session');
    const { n, pousser } = await ouvrir(vue([machine('tour', [r])]));
    const lire = () => n.eval(`[[...document.querySelectorAll('#chaine .st b')].map((b) => b.textContent), [...document.querySelectorAll('.lib-col')].map((t) => t.textContent)]`);
    expect(await lire()).toEqual([['Session', 'Porte', 'Lead'], ['Lecture', 'Code', 'Tests', 'Porte', 'Intégré']]);
    await pousser(vue([machine('tour', [r])], { sources: ['pré-lecture'] }));
    expect(await lire()).toEqual([['Session', 'Porte', 'IA locale', 'Lead'], ['Lecture', 'Code', 'Tests', 'Porte', 'Intégré']]);
    await pousser(vue([machine('tour', [r])], { sources: ['moteur', 'pré-lecture'] }));
    expect(await lire()).toEqual([['Moteur', 'Session', 'Porte', 'Revue auto', 'IA locale', 'Lead'], ['Lecture', 'Code', 'Tests', 'Porte', 'Revue', 'Intégré']]);
  }, 60_000);

  it('pas de livraison connue : pas de colonne « En prod » ; une livraison connue : elle est là, en dernier', async () => {
    const r = run('tour', 'api', 'L1', 'Session');
    const { n, pousser } = await ouvrir(vue([machine('tour', [r])], { sources: ['moteur'] }));
    const colonnes = () => n.eval(`[...document.querySelectorAll('.lib-col')].map((t) => t.textContent)`);
    expect(await colonnes()).toEqual(['Lecture', 'Code', 'Tests', 'Porte', 'Revue', 'Intégré']);
    await pousser(vue([machine('tour', [r])], { sources: ['moteur'], prod: true }));
    expect(await colonnes()).toEqual(COLONNES);
  }, 60_000);

  it('chargement : des squelettes gris à la place des zones, une seconde au plus ; à la première vue, plus aucun', async () => {
    const s = await serveurDeVues(), n = await navigateur(1440);
    fermer.push(s.fermer, n.fermer);
    await n.aller(s.url); // aucune vue poussée : le flux reste muet
    const quand = (cond: string) => `new Promise((ok, ko) => { const t0 = performance.now(); (function f() { if (${cond}) ok(Math.round(performance.now() - t0)); else if (performance.now() - t0 > 5000) ko(new Error('attente')); else setTimeout(f, 20); })(); })`;
    await n.eval(quand(`document.readyState === 'complete'`));
    const SQUELETTES = `['#fig', '#chaine', '#fil', '#echelle'].map((z) => [...document.querySelectorAll(z + ' .sq')].filter((e) => e.getBoundingClientRect().height > 0).length)`;
    const debut = await n.eval<number[]>(SQUELETTES);
    expect(debut.every((k) => k >= 3), JSON.stringify(debut)).toBe(true);
    expect(await n.eval(`getComputedStyle(document.querySelector('#fig .sq')).backgroundImage.includes('rgb(22, 34, 47)')`)).toBe(true); // gris
    // une seconde au plus : sans vue, les squelettes partent et la page dit qu'elle attend
    await n.eval(quand(`document.body && !document.body.classList.contains('charge')`));
    expect(await n.eval<number>(`performance.now()`)).toBeLessThan(3_000);
    expect(await n.eval(SQUELETTES)).toEqual([0, 0, 0, 0]);
    expect(await n.eval(montre('#connexion'))).toBe(true);
    s.pousser(vue([machine('tour', [run('tour', 'api', 'L1', 'Session')])]));
    await n.eval(quand(`window.salleEtat().vues >= 1`));
    expect(await n.eval(`[${montre('#connexion')}, ...${SQUELETTES}, document.querySelectorAll('#avions .appareil').length]`)).toEqual([false, 0, 0, 0, 0, 1]);
  }, 60_000);

  it('configuration fausse : la page entière dit « La salle ne peut rien lire » et la ligne fautive de cadence.yaml ; corrigée, la salle revient', async () => {
    const erreur = 'cadence.yaml : salle.machines[1] : « lire » doit valoir local, ssh, fichier, commande (lu : « sshh »)';
    const v = vue([machine('tour', [run('tour', 'api', 'L1', 'Session')])]);
    const { n, pousser } = await ouvrir({ ...v, erreur });
    const lire = () => n.eval(`[${montre('#panne')}, document.querySelector('#panne h2').textContent, document.getElementById('panne-texte').textContent,
      ...['#carte-bloc', '#bord', '#bas', '#chiffres'].map((s) => getComputedStyle(document.querySelector(s)).display !== 'none')]`);
    expect(await lire()).toEqual([true, 'La salle ne peut rien lire', erreur, false, false, false, false]);
    await pousser(v);
    expect((await lire() as unknown[]).filter((x) => typeof x === 'boolean')).toEqual([false, true, true, true, true]);
  }, 60_000);
});

// ——— Acceptation 1 : la page nourrie de données proches de la maquette, à côté de la maquette ———
describe.skipIf(!AVEC_CHROME)('L1126/t1 maquette : la page nourrie des données de la maquette', () => {
  /** La vue que donnerait le serveur pour l'instantané de la maquette : ses machines, ses runs à leur étape, son fil, ses projets, ses compteurs. */
  function vueMaquette(): VueSalle {
    const lanes = constante<[string, string][]>('LANES'), proj = constante<[string, number][]>('PROJ'), ev = constante<[string, string, string][]>('EV');
    const jour = (hm: string) => { const d = new Date(); d.setHours(Number(hm.slice(0, 2)), Number(hm.slice(3)), 0, 0); if (d.getTime() > Date.now()) d.setDate(d.getDate() - 1); return d.toISOString(); };
    const [m0, m1, m2] = lanes.map(([nom]) => nom) as [string, string, string];
    const complet = ['Lancé', 'Session', 'Tests', 'Porte', 'Revue', 'Intégré'];
    const runs: [string, RunSalle][] = [
      [m0, run(m0, 'majordome', 'L10', 'Session', { depuis: 28, noms: complet })], [m0, run(m0, 'majordome', 'L8/t3', 'Lancé', { depuis: 40, noms: complet })],
      [m1, run(m1, 'cadence', 'L1026', 'Lancé', { depuis: 60, noms: complet })], [m1, run(m1, 'cadence', 'L924', 'Porte', { depuis: 5, noms: complet })],
      [m2, run(m2, 'atlas-web', 'N0/colour-state', 'Tests', { depuis: 8, noms: complet })]];
    const evenements = ev.map(([h, mot, x]): Evenement => { const mots = x.split(' '), i = mots.findIndex((w) => /^[\w.-]+:\S+$/.test(w));
      return { heure: jour(h), type: mot.toLowerCase(), machine: i === 1 ? mots[0]! : '', lot: mots[i] ?? '', texte: mots.slice(i + 1).join(' ').replace(/^: /, ''), source: 'moteur' }; }).reverse();
    return vue(lanes.map(([nom, libelle]) => machine(nom, runs.filter(([m]) => m === nom).map(([, r]) => r), { libelle })), { evenements, sources: ['moteur', 'pré-lecture'], prod: true,
      projets: proj.map(([nom, commits30], i) => ({ nom, rang: i + 1, commits30, integresAujourdhui: 0 })), compteurs: { lances: 21, integresSeuls: 11, revues: 30 } });
  }

  it('à 1440 px : mêmes colonnes, machines, compteurs, cases, fil et océan que la maquette ; les deux captures sont posées côte à côte (SALLE_CAPTURES)', async () => {
    const v = vueMaquette(), { n } = await pageDeVues(1440, v, fermer);
    await new Promise((ok) => setTimeout(ok, 700));
    const lue = await n.eval<Record<string, unknown>>(`({ colonnes: [...document.querySelectorAll('.lib-col')].map((t) => t.textContent), machines: [...document.querySelectorAll('.nom-machine')].map((t) => t.textContent),
      descriptions: [...document.querySelectorAll('.desc-machine')].map((t) => [...t.querySelectorAll('tspan')].map((l) => l.textContent).join(' · ')), compteurs: ['enVol', 'lances', 'integres', 'revues'].map((id) => document.getElementById(id).textContent),
      avions: [...document.querySelectorAll('#avions .appareil')].map((g) => g.querySelector('.etiquette text').textContent).sort(), cases: [...document.querySelectorAll('#chaine .st b')].map((b) => b.textContent),
      fil: document.querySelectorAll('#fil li').length, premier: document.querySelector('#fil li').textContent, ocean: [...document.querySelectorAll('#echelle .bar .n')].map((e) => e.textContent),
      sousTitre: document.getElementById('sous-titre').textContent, defile: document.documentElement.scrollWidth > innerWidth })`);
    const lanes = constante<[string, string][]>('LANES');
    expect(lue).toEqual({ colonnes: constante<string[]>('STAGES'), machines: lanes.map(([nom]) => nom), descriptions: lanes.map(([, d]) => d), compteurs: ['5', '21', '11', '30'],
      avions: ['atlas-web:N0/colour-state', 'cadence:L1026', 'cadence:L924', 'majordome:L10', 'majordome:L8/t3'], cases: CASES.map((c: Case) => c.nom), fil: 12,
      premier: expect.stringContaining('majordome:L8/t2 (main cac3318) : non conforme'), ocean: constante<[string, number][]>('PROJ').map(([nom]) => nom),
      sousTitre: '3 machines, 16 projets : ce qui vole en ce moment, et l\'altitude atteinte aujourd\'hui.', defile: false });
    // la disposition du ciel : chaque avion dans la colonne de son étape, entre sa balise et la suivante
    const c = disposerCarte(v.machines, 1240, (t: string, taille = 13) => t.length * taille * 0.6, Date.now(), undefined, { revue: true, prod: true });
    for (const a of c.appareils) { const i = c.colonnes.findIndex((k: { nom: string }) => k.nom === a.colonne); expect(a.x >= c.colonnes[i].x && a.x < c.colonnes[i + 1].x, a.id).toBe(true); }
    expect(Object.fromEntries(c.appareils.map((a: { run: RunSalle; colonne: string }) => [a.run.lot, a.colonne]))).toEqual({ L10: 'Code', 'L8/t3': 'Lecture', L1026: 'Lecture', L924: 'Porte', 'N0/colour-state': 'Tests' });
    const dossier = process.env.SALLE_CAPTURES;
    if (!dossier) return;
    mkdirSync(dossier, { recursive: true });
    writeFileSync(join(dossier, 'salle-page-1440.png'), Buffer.from(await n.capture(), 'base64'));
    const m = await navigateur(1440);
    fermer.push(m.fermer);
    await m.aller(`file://${MAQUETTE}`);
    await new Promise((ok) => setTimeout(ok, 2_500));
    writeFileSync(join(dossier, 'salle-maquette-1440.png'), Buffer.from(await m.capture(), 'base64'));
  }, 90_000);
});
