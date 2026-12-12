import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { relirePreuves, type Meca, type SortieJugee } from '../src/bench/juges.js';
import type { Executeur } from '../src/session/claude.js';
import type { Base, MesureEtape, ResultatSequence } from '../src/sequence/passage.js';
import { sequence } from '../src/sequence/cli.js';
import { ioTest } from './cli.test.js';
import { dossierTemp } from './temp.js';
import { temoinsTenus } from './temoins.js';

// L882 : le juge des sorties variait sur une même preuve. Le 22-11 court r1, S1 (grand D/A au réglage par défaut) reçoit « oui » chez les
// deux bras avec la preuve « au réglage par défaut (croix OMM) la lettre reste petite ≈ 20 px comme la base » ; le 25-11, la même
// situation vaut « non ». Le verdict se décide désormais sur la preuve seule (relirePreuves), au jugement comme au rejugement (--preuves).

const S1 = 'grand D rouge et grand A bleu, hPa à côté, lettres « auto » (réglage par défaut)';
const P22 = 'captures-sorties-X/s1.png : au réglage par défaut (croix OMM) la lettre reste petite ≈ 20 px comme la base ; style « Grandes lettres » : D/A 40 px';
const P25 = 'captures-sorties-Y/s1.png : réglage par défaut, croix OMM et lettre ≈ 20 px ; grandes lettres seulement dans l\'option « Grandes lettres »';
const so = (verdict: 'oui' | 'non' | 'incertain', preuve: string, i = 1, sortie = S1): SortieJugee => ({ i, k: 1, sortie, verdict, preuve });

/** Faux juge de relecture : rend `verdicts(liste lue)` dans le fichier du brief ; garde chaque brief. */
function relecteur(verdicts: (preuves: string[]) => string[], briefs: string[] = []): Executeur {
  return (args) => {
    const p = args[args.indexOf('-p') + 1]; briefs.push(p);
    const preuves = [...p.matchAll(/Preuve : (.*)/g)].map((m) => m[1]);
    writeFileSync(/dans (\S+\.json)/.exec(p)![1], JSON.stringify({ verdicts: verdicts(preuves) }));
    return { stdout: JSON.stringify({ session_id: 'r1', total_cost_usd: 0, modelUsage: {} }), code: 0 };
  };
}
/** Le relecteur attendu : « non » dès que la preuve montre la petite lettre au réglage par défaut. */
const selonPreuve = (l: string[]) => l.map((p) => (/≈ 20 px|^témoin non/.test(p) ? 'non' : 'oui')); // L1089 : la preuve du témoin « non » reste « non »

describe('L882 : relirePreuves, même verdict à preuve égale', () => {
  it('le cas du 22-11 court r1 : « oui » à l\'écran, « non » sur sa preuve, chez les deux bras ; le verdict de l\'écran est gardé à part', () => {
    const r = relirePreuves([[so('oui', P22)], [so('oui', P22.replace('-X/', '-Y/'))]], dossierTemp('preuves-'), 'opus', relecteur(selonPreuve));
    expect(r).toEqual([[{ ...so('non', P22), verdict_ecran: 'oui' }], [{ ...so('non', P22.replace('-X/', '-Y/')), verdict_ecran: 'oui' }]]);
  });
  it('le 22-11 et le 25-11 jugés ensemble donnent le même verdict à la même situation ; un verdict confirmé ne porte pas verdict_ecran', () => {
    const r = relirePreuves([[so('oui', P22)], [so('non', P25)]], dossierTemp('preuves-'), 'opus', relecteur(selonPreuve)) as SortieJugee[][];
    expect(r.map((l) => l[0].verdict)).toEqual(['non', 'non']);
    expect(r[1][0].verdict_ecran).toBeUndefined();
  });
  it('deux preuves identiques de la même sortie qui reçoivent deux verdicts valent « non » toutes les deux (échec fermé)', () => {
    const r = relirePreuves([[so('oui', 'D 40 px par défaut')], [so('oui', 'D 40 px par défaut')]], dossierTemp('preuves-'), 'opus', relecteur(() => ['oui', 'non'])) as SortieJugee[][];
    expect(r.map((l) => l[0].verdict)).toEqual(['non', 'non']);
    const autre = relirePreuves([[so('oui', 'même texte', 1)], [so('oui', 'même texte', 2, 'autre sortie')]], dossierTemp('preuves-'), 'opus', relecteur(() => ['oui', 'non'])) as SortieJugee[][];
    expect(autre.map((l) => l[0].verdict)).toEqual(['oui', 'non']); // même texte, sorties différentes : chacune son verdict
  });
  it('les « incertain » ne sont pas relus ; rien à relire : aucune session', () => {
    const briefs: string[] = [];
    const listes = [[so('incertain', 'carte non dessinée')], []];
    expect(relirePreuves(listes, dossierTemp('preuves-'), 'opus', relecteur(() => [], briefs))).toEqual(listes);
    expect(briefs).toEqual([]);
  });
});

const maint = () => ({ duplication_pct: 2, plus_gros: [], fichiers_400: 1 });
const etape = (k: number): MesureEtape => ({
  k, portee_suite: 'tout', fuites: [], fuites_a_verifier: [], suite_en_erreur: null, mesure_en_erreur: null,
  mesure: { bras: 'x', banc: 's', debut: '', fin: '', duree_s: 100, tokens: 1, cout_usd: 1, questions: 0, questions_texte: [], sessions: [], echec: null, empreinte_bras: 'e' },
  lecture: { ouvertes: ['p1'], manquantes: [], apres_ecriture: [], partielles: [] }, suite: { passes: 10, total: 10 },
  regressions: { rouges: [], disparus: [] }, nouveaux: ['n'], tests_affaiblis: { fichiers_supprimes: [], tests_retires: [], skip_only: [] },
  build_ok: true, maintenabilite: maint() });
const meca = (sorties: SortieJugee[]): Meca => ({ suite_ok: true, caches_passes: 10, caches_total: 12, mutations_tuees: 5, mutations_total: 6, attendu: 'oui', mutations: [], sorties });
const base = (): Base => ({ suite: { passes: 10, total: 10 }, build_ok: true, maintenabilite: maint() });
/** Le 22-11 court r1, réduit à S1 et S2 : S1 « oui » des deux côtés malgré la preuve ; S2 « oui » des deux côtés, preuve d'accord. */
const rapport = (cand: SortieJugee[]): ResultatSequence => ({ run: 'r', sequence: 'aether-b68-court', clones: { c1: 'A', c2: 'cadence-run' },
  base: { A: base(), 'cadence-run': base() }, reglages_utilisateur: [], sorties_attendues: 2,
  etapes: { A: [etape(1)], 'cadence-run': [etape(1)] },
  jugement: { meca: { A: meca([so('oui', 'captures-sorties-X/s1.png : D 32 px par défaut'), so('oui', 'légende D/A', 2, 'légende D/A')]), 'cadence-run': meca(cand) }, temoins: temoinsTenus(2),
    remplaces: [], defauts: {}, prefere: 'egal', ui: 'na', raisons: '' } });

describe('L882 : bench sequence --rejuger --preuves relit les preuves écrites avant de rejuger', () => {
  function racine(): string {
    const r = dossierTemp('rejuger-l882-'); mkdirSync(join(r, 'rapports'));
    writeFileSync(join(r, 'rapports', 'p1.json'), JSON.stringify({ verdict: { vert: true, criteres: [] }, environnement: {},
      resultat: rapport([so('oui', P22), so('oui', 'légende D/A', 2, 'légende D/A')]) }));
    return r;
  }
  it('le verdict changé est nommé (au passage, sur sa preuve), le critère des sorties rejugé, rien n\'est écrit ; --juge choisit le modèle', async () => {
    const r = racine(), io = ioTest({ BENCH_ROOT: r, HOME: r }), vus: string[][] = [];
    const exec: Executeur = (args, o) => { vus.push(args); return relecteur(selonPreuve)(args, o); };
    expect(await sequence(['--rejuger', 'p1.json', '--preuves', '--juge', 'sonnet'], io, { exec })).toBe(1);
    const s = io.sortie.join('\n');
    expect(s).toContain('  preuves : 8 relues, 1 verdict(s) changé(s) (L882), témoins compris (L1089)');
    expect(s).toContain(`  S1 cadence-run (étape 1) : oui au passage, non sur sa preuve — ${S1} (${P22})`);
    expect(s).toMatch(/p1\.json : VERT au passage, ROUGE rejugé .* rouges : sorties attendues vérifiées/);
    expect(s).toMatch(/sorties attendues vérifiées : 1\/2 contre 2\/2/);
    expect(vus[0][vus[0].indexOf('--model') + 1]).toBe('sonnet');
    expect(readdirSync(r).sort()).toEqual(['rapports']);
  });
  it('L1089 : les preuves des témoins sont relues avec celles des bras ; un témoin que sa preuve contredit rend sa sortie non mesurable', async () => {
    const r = racine(), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await sequence(['--rejuger', 'p1.json', '--preuves'], io, { exec: relecteur((l) => l.map(() => 'oui')) })).toBe(1); // le témoin de la base relu « oui »
    expect(io.sortie.join('\n')).toMatch(/sorties attendues vérifiées : non mesuré : aucune sortie observable ; .*sans changement \(la base\) : oui \(témoin non\), attendu non/);
    const s = io.sortie.join('\n'); // D-87 : la ligne « témoins compris » compte et nomme aussi les verdicts de témoins changés
    expect(s).toContain('  preuves : 8 relues, 2 verdict(s) changé(s) (L882), témoins compris (L1089)');
    expect(s).toContain('  S1 témoin base (étape 1) : non au passage, oui sur sa preuve — S1 (témoin non)');
    expect(s).toContain('  S2 témoin base (étape 1) : non au passage, oui sur sa preuve — S2 (témoin non)');
  });
  it('revue L1089 (second avis) : un témoin « oui » à l\'écran, ramené à « non » au passage puis confirmé « non » : aucun verdict changé ; relu « oui » : « non au passage »', async () => {
    const r = dossierTemp('rejuger-l1089-'); mkdirSync(join(r, 'rapports'));
    const res = rapport([so('oui', 'légende D/A ok'), so('oui', 'légende D/A', 2, 'légende D/A')]), t = temoinsTenus(2);
    t.reference[0] = { ...t.reference[0], verdict: 'non', verdict_ecran: 'oui', preuve: 'U : lettre ≈ 20 px' }; // relu « non » au passage
    res.jugement!.temoins = t;
    writeFileSync(join(r, 'rapports', 'p1.json'), JSON.stringify({ verdict: { vert: false, criteres: [] }, environnement: {}, resultat: res }));
    const confirme = ioTest({ BENCH_ROOT: r, HOME: r });
    await sequence(['--rejuger', 'p1.json', '--preuves'], confirme, { exec: relecteur(selonPreuve) });
    expect(confirme.sortie.join('\n')).toContain('  preuves : 8 relues, 0 verdict(s) changé(s) (L882), témoins compris (L1089)');
    expect(confirme.sortie.join('\n')).not.toMatch(/témoin solution de référence/);
    const infirme = ioTest({ BENCH_ROOT: r, HOME: r });
    await sequence(['--rejuger', 'p1.json', '--preuves'], infirme, { exec: relecteur((l) => l.map((p) => (/^témoin non/.test(p) ? 'non' : 'oui'))) });
    expect(infirme.sortie).toContain('  S1 témoin solution de référence (étape 1) : non au passage, oui sur sa preuve — S1 (U : lettre ≈ 20 px)');
  });
  it('rejuger deux fois les mêmes preuves donne les mêmes verdicts ; sans --preuves, le verdict des sorties n\'est pas relu', async () => {
    const r = racine(), un = ioTest({ BENCH_ROOT: r, HOME: r }), deux = ioTest({ BENCH_ROOT: r, HOME: r });
    await sequence(['--rejuger', 'p1.json', '--preuves'], un, { exec: relecteur(selonPreuve) });
    await sequence(['--rejuger', 'p1.json', '--preuves'], deux, { exec: relecteur(selonPreuve) });
    expect(deux.sortie).toEqual(un.sortie);
    const sans = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await sequence(['--rejuger', 'p1.json'], sans, { exec: () => { throw new Error('aucune session sans --preuves'); } })).toBe(0);
  });
  it('--md montre le verdict de l\'écran à côté du verdict relu ; une relecture en échec : code 2 ; --juge sans --preuves : usage', async () => {
    const r = racine(), io = ioTest({ BENCH_ROOT: r, HOME: r });
    await sequence(['--rejuger', 'p1.json', '--preuves', '--md'], io, { exec: relecteur(selonPreuve) });
    expect(io.sortie.join('\n')).toContain(`- cadence-run étape 1 : non (relu sur la preuve, oui au juge de l'écran, L882) — ${S1}`);
    const ko = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await sequence(['--rejuger', 'p1.json', '--preuves'], ko, { exec: relecteur(() => ['peut-être']) })).toBe(2);
    expect(ko.erreurs.at(-1)).toMatch(/relecture des preuves en échec : verdicts : une liste de 8 valeurs attendue/);
    const u = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await sequence(['--rejuger', 'p1.json', '--juge', 'opus'], u)).toBe(2);
    expect(u.erreurs.at(-1)).toMatch(/--juge ne sert qu'avec --preuves\)$/);
  });
});
