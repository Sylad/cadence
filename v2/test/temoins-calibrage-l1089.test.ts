import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import type { Executeur } from '../src/session/claude.js';
import { juger, validerMeca, type Meca, type SortieJugee, type Temoins } from '../src/bench/juges.js';
import type { preparer } from '../src/bench/preparer.js';
import type { Base, MesureEtape, ResultatSequence } from '../src/sequence/passage.js';
import { verdictSequence } from '../src/sequence/verdict.js';
import { temoinsEnDefaut } from '../../scripts/temoins-calibrage.mjs';
import { dossierTemp } from './temp.js';

// L1089 (veille #79 : Vrdoljak et al., arXiv 2612.05127 ; 2611.33893 a dû renoter après un bug de notateur) : chaque sortie attendue d'une
// séquence est aussi jugée sur deux témoins, la base (rien fait : « non » attendu) et la solution de référence (« oui » attendu), dans la
// même passe et par le même juge que les bras, anonymes (T et U). Une sortie dont un témoin ne tient pas est non mesurable.

const meca = { suite_ok: true, caches_passes: 2, caches_total: 2, mutations_tuees: 5, mutations_total: 6, attendu: 'oui', mutations: [] };
const aveugle = { X: { bloquants: 0, majeurs: 0, mineurs: 0 }, Y: { bloquants: 0, majeurs: 0, mineurs: 0 }, prefere: 'egal', ui: 'na', raisons: 'r' };
const AT = [{ k: 1, sortie: 'légende en D/A' }, { k: 2, sortie: 'cartouche à 3 h' }];
const so = (v1: string, v2: string, p = 'p') => [{ i: 1, verdict: v1, preuve: `${p}1` }, { i: 2, verdict: v2, preuve: `${p}2` }];

function decor(): { b: Banc; clones: Record<string, string>; dirEval: string } {
  const r = dossierTemp('temoins-');
  const dir = join(r, 'bancs', 's'); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'demande.md'), 'd');
  const secrets = join(r, 'secrets', 's'); mkdirSync(secrets, { recursive: true }); writeFileSync(join(secrets, 'mesure.md'), '## Écran\nnpm start');
  const clones: Record<string, string> = { A: join(r, 'runs', 'A'), cand: join(r, 'runs', 'cand') };
  mkdirSync(clones.A, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: clones.A });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'base'], { cwd: clones.A });
  execFileSync('git', ['clone', '-q', clones.A, clones.cand]);
  const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: clones.A, encoding: 'utf8' }).trim();
  return { b: { id: 's', dir, secrets, projet: 't', source: '/s', base, install: 'true', tests: 'true', visible: false, taille: 'retouche', frais: false, reponses: false },
    clones, dirEval: join(r, 'runs', 'eval') };
}
/** Faux préparateur : une copie avec son .git et le commit demandé ; chaque appel noté (commit, cible, tests joués ?). */
function fauxPrep(appels: { base: string; cible: string; tests?: boolean }[], echec?: string): typeof preparer {
  return (b, cible, _delai, tests) => {
    appels.push({ base: b.base, cible, tests });
    if (echec && b.base === echec) throw new Error(`install : voir ${cible}.install.log\ndétail`);
    mkdirSync(join(cible, '.git'), { recursive: true }); writeFileSync(join(cible, 'commit'), b.base);
    return { testsBase: 0 };
  };
}
/** Faux claude : écrit les JSON donnés, un par appel, dans le fichier SORTIE du brief ; `vu` reçoit les prompts, `etat` ce que la passe mécanique contient. */
function fauxJuge(rendus: object[], vu: string[] = [], etat?: (p: string) => void): Executeur {
  let i = 0;
  return (args, o) => {
    const p = args[args.indexOf('-p') + 1]; vu.push(p);
    if (i === 0) etat?.(o.cwd);
    writeFileSync(/dans (\S+\.json)/.exec(p)![1], JSON.stringify(rendus[i++] ?? {}));
    return { stdout: JSON.stringify({ session_id: `j${i}`, total_cost_usd: 0, modelUsage: {} }), code: 0 };
  };
}
const temoins = (appels: { base: string; cible: string; tests?: boolean }[], echec?: string): Temoins => ({ base: 'BASE', reference: 'SOL', prep: fauxPrep(appels, echec) });

describe('L1089 : témoins de calibrage au juge mécanique', () => {
  it('les témoins T et U sont posés dans la passe mécanique (base et solution, sans suite, sans .git, recette à côté), jugés par le même juge, puis effacés', () => {
    const { b, clones, dirEval } = decor(), appels: { base: string; cible: string; tests?: boolean }[] = [], vu: string[] = [];
    let vus: Record<string, unknown> = {};
    const etat = (p: string) => { vus = Object.fromEntries(['T', 'U'].flatMap((k) => [[`${k}.git`, existsSync(join(p, k, '.git'))], [k, readFileSync(join(p, k, 'commit'), 'utf8')], [`${k}.recette`, existsSync(join(p, `${k}.captures`, 'ecran.mjs'))]])); };
    const rendu = { X: { ...meca, sorties: so('oui', 'oui') }, Y: { ...meca, sorties: so('oui', 'non') }, remplaces: [], temoins: { T: { sorties: so('non', 'non', 't') }, U: { sorties: so('oui', 'oui', 'u') } } };
    const j = juger(b, clones, dirEval, 'opus', fauxJuge([rendu, { verdicts: ['oui', 'oui', 'oui', 'non', 'non', 'non', 'oui', 'oui'] }, aveugle, aveugle], vu, etat), () => 0.2, '', { liste: AT, temoins: temoins(appels) });
    expect(appels.map((a) => [a.base, a.cible.slice(dirEval.length), a.tests])).toEqual([['BASE', '/meca/T', false], ['SOL', '/meca/U', false]]); // tirage 0,2 : T = la base
    expect(vus).toEqual({ 'T.git': false, T: 'BASE', 'T.recette': true, 'U.git': false, U: 'SOL', 'U.recette': true });
    expect(vu[0]).toMatch(/Deux copies de plus, \S+\/meca\/T et \S+\/meca\/U/);
    const para = vu[0].slice(vu[0].indexOf('Deux copies de plus')).split('\n')[0];
    expect(para).not.toMatch(/base|référence|reference|témoin|solution|vide/i); // le juge ne sait pas lequel est lequel
    expect(vu[1]).toMatch(/P8\./); // relecture L882 : les 4 listes (X, Y, T, U) dans un seul appel
    expect(j!.temoins!.vide.map((x) => x.verdict)).toEqual(['non', 'non']);
    expect(j!.temoins!.reference.map((x) => x.verdict)).toEqual(['oui', 'oui']);
    expect(j!.temoins!.reference[0]).toMatchObject({ i: 1, k: 1, sortie: 'légende en D/A', preuve: 'u1' });
    expect(['T', 'U'].some((k) => existsSync(join(dirEval, 'meca', k)))).toBe(false); // copies effacées
  });
  it('anonymes : au tirage 0,8, T est la solution de référence ; le jugement les range quand même par témoin', () => {
    const { b, clones, dirEval } = decor(), appels: { base: string; cible: string }[] = [];
    const rendu = { X: { ...meca, sorties: so('oui', 'oui') }, Y: { ...meca, sorties: so('oui', 'oui') }, remplaces: [], temoins: { T: { sorties: so('oui', 'oui', 't') }, U: { sorties: so('non', 'non', 'u') } } };
    const j = juger(b, clones, dirEval, 'opus', fauxJuge([rendu, { verdicts: Array(8).fill(null).map((_, n) => (n === 6 || n === 7 ? 'non' : 'oui')) }, aveugle, aveugle]), () => 0.8, '', { liste: AT, temoins: temoins(appels) });
    expect(appels.map((a) => [a.base, a.cible.slice(-1)])).toEqual([['SOL', 'T'], ['BASE', 'U']]);
    expect(j!.temoins!.reference.map((x) => x.preuve)).toEqual(['t1', 't2']);
    expect(j!.temoins!.vide.map((x) => x.preuve)).toEqual(['u1', 'u2']);
  });
  it('JSON sans témoins quand ils sont posés : relance précise, puis non jugé ; témoins rendus sans être posés : ignorés', () => {
    expect(validerMeca({ X: { ...meca, sorties: so('oui', 'oui') }, Y: { ...meca, sorties: so('oui', 'oui') }, remplaces: [] }, AT, true))
      .toEqual(['temoins.T.sorties : i attendus [1, 2] dans l\'ordre, sans doublon ; reçus [] (manquants : 1, 2)', 'temoins.U.sorties : i attendus [1, 2] dans l\'ordre, sans doublon ; reçus [] (manquants : 1, 2)']);
    expect(validerMeca({ X: { ...meca, sorties: so('oui', 'oui') }, Y: { ...meca, sorties: so('oui', 'oui') }, remplaces: [], temoins: { T: { sorties: so('non', 'peut-être') }, U: { sorties: so('oui', 'oui') } } }, AT, true))
      .toEqual(['temoins.T.sorties[i=2].verdict doit valoir oui, non ou incertain']);
    const { b, clones, dirEval } = decor();
    const rendu = { X: { ...meca, sorties: so('oui', 'oui') }, Y: { ...meca, sorties: so('oui', 'oui') }, remplaces: [], temoins: { T: { sorties: so('non', 'non') }, U: { sorties: so('oui', 'oui') } } };
    const j = juger(b, clones, dirEval, 'opus', fauxJuge([rendu, { verdicts: ['oui', 'oui', 'oui', 'oui'] }, aveugle, aveugle]), () => 0.2, '', AT);
    expect(j!.temoins).toBeUndefined(); // sans Temoins (aucune référence) : rien de calibré, les sorties seront non mesurables
  });
  it('un témoin qui ne s\'installe pas (réseau tombé) : non jugé, la raison nomme le témoin et le journal, sans un mot sur le juge', () => {
    const { b, clones, dirEval } = decor(), appels: { base: string; cible: string }[] = [], vu: string[] = [];
    expect(juger(b, clones, dirEval, 'opus', fauxJuge([], vu), () => 0.2, '', { liste: AT, temoins: temoins(appels, 'SOL') })).toBeNull();
    expect(readFileSync(join(dirEval, 'non-juge.txt'), 'utf8')).toBe(`témoin solution de référence : install : voir ${join(dirEval, 'meca', 'U')}.install.log — détail`); // revue L1089 : les lignes suivantes gardées
    expect(vu).toEqual([]); // aucun juge lancé pour rien
    expect(existsSync(join(dirEval, 'meca', 'T'))).toBe(false); // le témoin déjà posé est effacé
  });
  it('relecture : une preuve de témoin identique à celle d\'un bras, verdicts différents, vaut « non » des deux côtés (L882) ; le témoin « oui » tombe', () => {
    const { b, clones, dirEval } = decor();
    const rendu = { X: { ...meca, sorties: so('oui', 'oui', 'même') }, Y: { ...meca, sorties: so('oui', 'oui', 'y') }, remplaces: [], temoins: { T: { sorties: so('non', 'non', 't') }, U: { sorties: so('oui', 'oui', 'même') } } };
    // la relecture rend « non » pour la preuve « même1 » côté X et « oui » côté U : deux verdicts pour une même preuve
    const j = juger(b, clones, dirEval, 'opus', fauxJuge([rendu, { verdicts: ['non', 'oui', 'oui', 'oui', 'non', 'non', 'oui', 'oui'] }, aveugle, aveugle]), () => 0.2, '', { liste: AT, temoins: temoins([]) });
    expect(j!.temoins!.reference[0]).toMatchObject({ verdict: 'non', verdict_ecran: 'oui' });
    expect(temoinsEnDefaut(j!.temoins, 2)).toEqual(new Map([[1, 'solution de référence : non (même1), attendu oui']]));
  });
});

const maint = () => ({ duplication_pct: 10, plus_gros: [], fichiers_400: 5 });
const etape = (k: number): MesureEtape => ({ k, portee_suite: 'tout', fuites: [], fuites_a_verifier: [], suite_en_erreur: null, mesure_en_erreur: null,
  mesure: { bras: 'x', banc: 's', debut: '', fin: '', duree_s: 100, tokens: 1, cout_usd: 1, questions: 0, questions_texte: [], sessions: [], echec: null, empreinte_bras: `e${k}` },
  lecture: { ouvertes: [], manquantes: [], apres_ecriture: [], partielles: [] }, suite: { passes: 1, total: 1 }, regressions: { rouges: [], disparus: [] }, nouveaux: [],
  tests_affaiblis: { fichiers_supprimes: [], tests_retires: [], skip_only: [] }, build_ok: true, maintenabilite: maint() });
type V = 'oui' | 'non' | 'incertain';
const liste = (vs: V[], p = 'p'): SortieJugee[] => vs.map((verdict, j) => ({ i: j + 1, k: 1, sortie: `S${j + 1}`, verdict, preuve: `${p}${j + 1}` }));
const mecaV = (vs: V[]): Meca => ({ ...meca, attendu: 'oui', sorties: liste(vs) });
const base = (): Base => ({ suite: { passes: 1, total: 1 }, build_ok: true, maintenabilite: maint() });
function seq(a: V[], c: V[], t?: { vide: V[]; reference: V[] }): ResultatSequence {
  return { run: 'r', sequence: 's', clones: {}, base: { A: base(), C: base() }, reglages_utilisateur: [], sorties_attendues: a.length, etapes: { A: [etape(1)], C: [etape(1)] },
    jugement: { meca: { A: mecaV(a), C: mecaV(c) }, remplaces: [], defauts: {}, prefere: 'egal', ui: 'na', raisons: '', ...(t ? { temoins: { vide: liste(t.vide, 'v'), reference: liste(t.reference, 'r') } } : {}) } };
}
const sorties = (r: ResultatSequence) => verdictSequence(r, 'A', 'C').criteres.find((c) => c.nom === 'sorties attendues vérifiées')!;

describe('L1089 : une sortie dont un témoin ne tient pas est non mesurable', () => {
  it('les deux témoins tiennent pour chaque sortie : le critère compte toutes les sorties', () => {
    expect(sorties(seq(['oui', 'non', 'oui'], ['oui', 'oui', 'oui'], { vide: ['non', 'non', 'non'], reference: ['oui', 'oui', 'oui'] }))).toMatchObject({ valeur: '3/3 contre 2/3', ok: true });
  });
  it('sans témoins jugés (rapport d\'avant L1089, ou sans référence) : aucune sortie n\'est mesurable, ROUGE « non mesuré »', () => {
    expect(sorties(seq(['oui', 'oui'], ['oui', 'oui']))).toMatchObject({ ok: false, bloquant: true,
      valeur: 'non mesuré : aucune sortie observable ; non mesurable des deux côtés, non compté : étape 1 : S1 (témoins : témoins non jugés) ; étape 1 : S2 (témoins : témoins non jugés)' });
  });
  it('la base obtient « oui » (le juge voit la sortie sans travail) : sortie retirée des deux côtés, avec la preuve ; un « oui » du bras n\'y compte pas', () => {
    const c = sorties(seq(['non', 'oui'], ['oui', 'oui'], { vide: ['oui', 'non'], reference: ['oui', 'oui'] }));
    expect(c).toMatchObject({ ok: true, valeur: '1/1 contre 1/1 ; non mesurable des deux côtés, non compté : étape 1 : S1 (témoins : sans changement (la base) : oui (v1), attendu non)' });
  });
  it('la solution de référence n\'obtient pas « oui » (non, incertain, absente) : sortie non mesurable, raison écrite', () => {
    const c = sorties(seq(['oui', 'oui', 'non'], ['non', 'oui', 'non'], { vide: ['non', 'non', 'non'], reference: ['non', 'incertain', 'oui'] }));
    expect(c.valeur).toBe('0/1 contre 0/1 ; non mesurable des deux côtés, non compté : étape 1 : S1 (témoins : solution de référence : non (r1), attendu oui) ; '
      + 'étape 1 : S2 (témoins : solution de référence : incertain (r2), attendu oui)');
    expect(c.ok).toBe(true); // le « oui » de A à S1 (non mesurable) ne fait plus perdre C
    const r = seq(['oui'], ['oui'], { vide: ['non'], reference: [] });
    expect(sorties(r).valeur).toBe('non mesuré : aucune sortie observable ; non mesurable des deux côtés, non compté : étape 1 : S1 (témoins : solution de référence : absent, attendu oui)');
  });
  it('les deux témoins en défaut sur une même sortie : les deux raisons ; un « incertain » d\'un seul bras sur une sortie non calibrée ne rend plus « non mesuré »', () => {
    expect(temoinsEnDefaut({ vide: liste(['incertain'], 'v'), reference: liste(['non'], 'r') }, 1).get(1)).toBe('sans changement (la base) : incertain (v1), attendu non ; solution de référence : non (r1), attendu oui');
    const c = sorties(seq(['incertain', 'oui'], ['oui', 'oui'], { vide: ['oui', 'non'], reference: ['oui', 'oui'] }));
    expect(c).toMatchObject({ ok: true, valeur: expect.stringMatching(/^1\/1 contre 1\/1 ; /) });
  });
  it('deux jugements différents ne donnent pas le même compte : le témoin ne se lit que par son numéro de sortie, jamais par sa position ou son texte', () => {
    const t = { vide: [{ i: 2, k: 1, sortie: 'S2', verdict: 'non' as const, preuve: 'v2' }, { i: 1, k: 1, sortie: 'S1', verdict: 'oui' as const, preuve: 'v1' }], reference: liste(['oui', 'oui'], 'r') };
    expect([...temoinsEnDefaut(t, 2).keys()]).toEqual([1]); // désordonné : c'est i qui compte
    expect([...temoinsEnDefaut({ ...t, vide: t.vide.map((x) => ({ ...x, sortie: 'S9' })) }, 2).keys()]).toEqual([1]);
  });
});

/** Une source réelle : la base, puis la solution de référence qui ajoute solution.txt (le vrai preparer, pas un faux). */
function sourceReelle(r: string): { src: string; base: string; sol: string } {
  const src = join(r, 'source'), git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: src, encoding: 'utf8' }).trim();
  mkdirSync(src); git('init', '-q', '-b', 'main'); writeFileSync(join(src, 'a.txt'), 'a'); git('add', '.'); git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(join(src, 'solution.txt'), 'le vrai lot'); git('add', '.'); git('commit', '-q', '-m', 'solution');
  return { src, base, sol: git('rev-parse', 'HEAD') };
}

describe('L1089 (D-87) : témoins posés par le vrai preparer', () => {
  it('chaque témoin est cloné à son commit, installé, sans .git et sans sa suite (aucun tests-base.log)', () => {
    const { b, clones, dirEval } = decor(), g = sourceReelle(dirname(dirEval));
    let vus: Record<string, boolean> = {};
    const etat = (p: string) => { vus = Object.fromEntries(['T', 'U'].flatMap((k) => [[`${k}.solution`, existsSync(join(p, k, 'solution.txt'))], [`${k}.git`, existsSync(join(p, k, '.git'))], [`${k}.tests`, existsSync(join(p, `${k}.tests-base.log`))]])); };
    const rendu = { X: { ...meca, sorties: so('oui', 'oui') }, Y: { ...meca, sorties: so('oui', 'oui') }, remplaces: [], temoins: { T: { sorties: so('non', 'non', 't') }, U: { sorties: so('oui', 'oui', 'u') } } };
    const j = juger({ ...b, source: g.src, tests: 'false' }, clones, dirEval, 'opus', fauxJuge([rendu, { verdicts: Array(8).fill('oui').map((v, n) => (n === 4 || n === 5 ? 'non' : v)) }, aveugle, aveugle], [], etat), () => 0.2, '',
      { liste: AT, temoins: { base: g.base, reference: g.sol } });
    expect(vus).toEqual({ 'T.solution': false, 'T.git': false, 'T.tests': false, 'U.solution': true, 'U.git': false, 'U.tests': false }); // 0,2 : T = la base
    expect(temoinsEnDefaut(j!.temoins, 2).size).toBe(0);
  });
  it('install en échec (réseau tombé après le clone) : le message nomme le bon témoin et un journal qui existe encore après le ménage', () => {
    const { b, clones, dirEval } = decor(), g = sourceReelle(dirname(dirEval)), vu: string[] = [];
    const bc = { ...b, source: g.src, install: 'test -f solution.txt || { echo "npm ERR! network ECONNRESET"; exit 1; }' };
    expect(juger(bc, clones, dirEval, 'opus', fauxJuge([], vu), () => 0.2, '', { liste: AT, temoins: { base: g.base, reference: g.sol } })).toBeNull();
    const raison = readFileSync(join(dirEval, 'non-juge.txt'), 'utf8'), log = join(dirEval, 'meca', 'T.install.log');
    expect(raison).toBe(`témoin sans changement (la base) : install : voir ${log}`);
    expect(readFileSync(log, 'utf8')).toContain('ECONNRESET'); // le journal cité dit la vraie cause
    expect(vu).toEqual([]);
    expect(existsSync(join(dirEval, 'meca', 'T'))).toBe(false);
  });
  it('deux jugements de suite dans le même dossier : le second ne lit rien du premier (témoins, captures, non-juge.txt)', () => {
    const { b, clones, dirEval } = decor(), g = sourceReelle(dirname(dirEval));
    const bc = { ...b, source: g.src, install: 'test -f solution.txt' };
    expect(juger(bc, clones, dirEval, 'opus', fauxJuge([]), () => 0.2, '', { liste: AT, temoins: { base: g.base, reference: g.sol } })).toBeNull();
    const rendu = { X: { ...meca, sorties: so('oui', 'oui') }, Y: { ...meca, sorties: so('oui', 'oui') }, remplaces: [], temoins: { T: { sorties: so('non', 'non', 't') }, U: { sorties: so('oui', 'oui', 'u') } } };
    const j = juger({ ...bc, install: 'true' }, clones, dirEval, 'opus', fauxJuge([rendu, { verdicts: Array(8).fill('oui').map((v, n) => (n === 4 || n === 5 ? 'non' : v)) }, aveugle, aveugle]), () => 0.2, '',
      { liste: AT, temoins: { base: g.base, reference: g.sol } });
    expect(j!.temoins!.vide.map((x) => x.verdict)).toEqual(['non', 'non']);
    expect(existsSync(join(dirEval, 'non-juge.txt'))).toBe(false); // la raison périmée du premier ne survit pas au second
  });
});
