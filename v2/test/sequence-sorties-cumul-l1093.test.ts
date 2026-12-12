import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Meca } from '../src/bench/juges.js';
import type { Base, MesureEtape, ResultatSequence } from '../src/sequence/passage.js';
import { conclusions } from '../src/sequence/cli.js';
import { rejuger } from '../src/sequence/rejuger.js';
import { verdictSequence, type Cumul } from '../src/sequence/verdict.js';
import { ioTest } from './cli.test.js';
import { dossierTemp } from './temp.js';
import { temoinsTenus } from './temoins.js';

// L1093 (lot (d) de L1082, décision de Sylvain du 07-12 9 h 38) : « sorties attendues ≥ A » se juge au cumul des répétitions, plus par
// répétition ; garde-fou : reste rouge si le candidat rate une sortie à TOUTES les répétitions quand A la tient à toutes.
// Critères d'acceptation tirés du lot : égalité au cumul (05-12 et 06-12) = vert ; perte systématique compensée ailleurs = rouge ;
// --rejuger appliqué aux rapports (ici leurs sorties, reconstituées : les rapports réels sont sur la machine du banc, hors du dépôt).

const maint = () => ({ duplication_pct: 10.84, plus_gros: [], fichiers_400: 54 });
const etape = (k: number, empreinte_bras: string): MesureEtape => ({
  k, portee_suite: 'tout', fuites: [], fuites_a_verifier: [], suite_en_erreur: null, mesure_en_erreur: null,
  mesure: { bras: 'x', banc: 's', debut: '', fin: '', duree_s: 100, tokens: 1, cout_usd: 1, questions: 0, questions_texte: [], sessions: [], echec: null, empreinte_bras },
  lecture: { ouvertes: ['p1'], manquantes: [], apres_ecriture: [], partielles: [] }, suite: { passes: 10, total: 10 },
  regressions: { rouges: [], disparus: [] }, nouveaux: ['n'], tests_affaiblis: { fichiers_supprimes: [], tests_retires: [], skip_only: [] },
  build_ok: true, maintenabilite: maint() });
type V = 'oui' | 'non' | 'incertain';
const meca = (vs: V[]): Meca => ({ suite_ok: true, caches_passes: 10, caches_total: 67, mutations_tuees: 5, mutations_total: 11, attendu: 'en partie', mutations: [],
  sorties: vs.map((verdict, j) => ({ i: j + 1, k: [1, 1, 1, 1, 2, 2, 3, 3][j] ?? 1, sortie: `S${j + 1}`, verdict, preuve: 'p' })) });
const base = (): Base => ({ suite: { passes: 10, total: 10 }, build_ok: true, maintenabilite: maint() });
const seq = (sa: V[], sc: V[], run = 'r', sequence = 'aether-b68-court'): ResultatSequence => ({ run, sequence, clones: { c1: 'cadence-run', c2: 'A' },
  base: { A: base(), 'cadence-run': base() }, reglages_utilisateur: [], sorties_attendues: sa.length,
  etapes: { A: [etape(1, 'a'), etape(2, 'm')], 'cadence-run': [etape(1, 'c'), etape(2, 'm')] },
  jugement: { meca: { A: meca(sa), 'cadence-run': meca(sc) }, remplaces: [], defauts: {}, prefere: 'egal', ui: 'na', raisons: '', temoins: temoinsTenus(sa.length) } });
const NOM = 'sorties attendues vérifiées';
const sorties = (r: ResultatSequence, cumul?: Cumul) => verdictSequence(r, 'A', 'cadence-run', cumul).criteres.find((c) => c.nom === NOM)!;
const cumulDe = (...rs: ResultatSequence[]) => sorties(rs.at(-1)!, { rs, n: rs.length });

// 06-12 r1 : verdicts du JSON du rapport (repris de sequence-bruit-sorties-l1082.test.ts). 05-12 r1 : reconstitué des notes de L1082 (« oui »
// 4 contre 3 ; bascules S5 A non→oui, S6 cadence-run non→oui, S8 A non→oui, S2 cadence-run oui→non ; étape 1 cadence-run 5/7, A 4/7 sur les deux jours).
const A_06: V[] = ['oui', 'non', 'oui', 'incertain', 'oui', 'non', 'oui', 'oui'];
const CR_06: V[] = ['oui', 'non', 'oui', 'incertain', 'non', 'oui', 'oui', 'non'];
const A_05: V[] = ['oui', 'non', 'oui', 'non', 'non', 'non', 'oui', 'non'];
const CR_05: V[] = ['oui', 'oui', 'oui', 'non', 'non', 'non', 'oui', 'non'];
const DU_05 = seq(A_05, CR_05, '2026-12-05-2042-1032f516e778'), DU_06 = seq(A_06, CR_06, '2026-12-06-1844-55f619db07e8');

describe('L1093 : sorties attendues jugées au cumul des répétitions', () => {
  it('05-12 et 06-12 : 8/15 contre 8/15 au cumul (S4 du 06-12 hors compte des deux côtés) = vert, bloquant ; le 06-12 seul reste rouge (4/7 contre 5/7)', () => {
    expect(sorties(DU_06)).toMatchObject({ valeur: '4/7 contre 5/7 ; non mesurable des deux côtés, non compté : étape 1 : S4', seuil: '≥ A', ok: false, bloquant: true });
    expect(sorties(DU_05)).toMatchObject({ valeur: '4/8 contre 3/8', ok: true, bloquant: true });
    const c = cumulDe(DU_05, DU_06);
    expect(c).toEqual({ nom: NOM, valeur: '8/15 contre 8/15 ; non mesurable des deux côtés, non compté : étape 1 : S4',
      seuil: '≥ A, au cumul des 2 répétitions, sans sortie que A tient à chacune et que cadence-run rate à chacune (L1093)', ok: true, bloquant: true });
    expect(cumulDe(DU_06, DU_05)).toMatchObject({ valeur: c.valeur, ok: true }); // l'ordre des répétitions ne change rien
  });
  it('perte systématique compensée ailleurs : S1 ratée aux deux répétitions, tenue aux deux par A, compensée par S2 = égalité au cumul, mais ROUGE', () => {
    const r = seq(['oui', 'non', 'oui'], ['non', 'oui', 'oui']);
    const c = cumulDe(r, seq(['oui', 'non', 'oui'], ['non', 'oui', 'oui'], 'r2'));
    expect(c).toMatchObject({ valeur: '4/6 contre 4/6 ; ratée à chaque répétition par cadence-run, tenue à chacune par A : étape 1 : S1', ok: false, bloquant: true });
    expect(verdictSequence(r, 'A', 'cadence-run', { rs: [r, seq(['oui', 'non', 'oui'], ['non', 'oui', 'oui'], 'r2')], n: 2 }).vert).toBe(false);
  });
  it('une sortie perdue une fois seulement (A la rate aussi, ou le candidat la tient à l\'autre répétition) : bruit, jugé au compte seul', () => {
    expect(cumulDe(seq(['oui', 'non'], ['non', 'oui']), seq(['non', 'oui'], ['non', 'oui'], 'r2'))).toMatchObject({ valeur: '2/4 contre 2/4', ok: true });
    expect(cumulDe(seq(['oui', 'non'], ['non', 'oui']), seq(['oui', 'non'], ['oui', 'non'], 'r2'))).toMatchObject({ valeur: '2/4 contre 2/4', ok: true });
    // au compte, une perte nette reste rouge
    expect(cumulDe(seq(['oui', 'oui'], ['oui', 'non']), seq(['oui', 'oui'], ['non', 'oui'], 'r2'))).toMatchObject({ valeur: '2/4 contre 4/4', ok: false, bloquant: true });
  });
  it('garde-fou, échec fermé : observée à une seule répétition (incertaine des deux côtés à l\'autre), ratée là où A la tient : ROUGE', () => {
    const c = cumulDe(seq(['oui', 'non'], ['non', 'oui']), seq(['incertain', 'oui'], ['incertain', 'oui'], 'r2'));
    expect(c).toMatchObject({ valeur: '2/3 contre 2/3 ; ratée à chaque répétition par cadence-run, tenue à chacune par A : étape 1 : S1 ; non mesurable des deux côtés, non compté : étape 1 : S1',
      ok: false, bloquant: true });
  });
  it('L1089 : un témoin en défaut à une répétition sort la sortie du compte et du garde-fou de cette répétition, avec sa raison', () => {
    const r2 = seq(['oui', 'non', 'oui'], ['non', 'oui', 'oui'], 'r2'), t = temoinsTenus(3);
    t.reference[0] = { ...t.reference[0], verdict: 'non', preuve: 'solution sans la sortie' }; // S1 : la solution de référence ne la tient pas
    const c = cumulDe(seq(['oui', 'non', 'oui'], ['non', 'oui', 'oui']), { ...r2, jugement: { ...r2.jugement!, temoins: t } });
    expect(c).toMatchObject({ ok: false, bloquant: true, valeur: expect.stringMatching(/^4\/5 contre 3\/5 ; ratée à chaque répétition par cadence-run, tenue à chacune par A : étape 1 : S1 ; non mesurable des deux côtés, non compté : étape 1 : S1 \(témoins : /) });
    // sans témoins jugés (rapports d'avant L1089, comme les 05-12 et 06-12 réels) : aucune sortie observable, non mesuré
    expect(cumulDe({ ...DU_05, jugement: { ...DU_05.jugement!, temoins: undefined } }, DU_06)).toMatchObject({ ok: false, bloquant: true });
  });
  it('« incertain » d\'un seul bras à une répétition : « non mesuré », ROUGE au cumul (R38) ; un juge absent à une répétition : « – », ROUGE', () => {
    expect(cumulDe(seq(['oui', 'oui'], ['oui', 'oui']), seq(['oui', 'oui'], ['incertain', 'oui'], 'r2')))
      .toMatchObject({ valeur: 'non mesuré : cadence-run étape 1 : S1', ok: false, bloquant: true });
    const sansJuge = { ...seq(['oui'], ['oui'], 'r2'), jugement: null };
    expect(cumulDe(seq(['oui'], ['oui']), sansJuge)).toMatchObject({ valeur: '– contre –', ok: false, bloquant: true });
  });
  it('avant la dernière répétition : cette répétition seule, indicative (jamais rouge à elle seule) ; une seule répétition : la règle d\'avant, bloquante', () => {
    expect(sorties(DU_06, { rs: [DU_06], n: 2 })).toEqual({ nom: NOM, valeur: '4/7 contre 5/7 ; non mesurable des deux côtés, non compté : étape 1 : S4 (cette répétition seule)',
      seuil: 'jugé au cumul des 2 répétitions (L1093), indicatif ici', ok: false, bloquant: false });
    expect(verdictSequence(DU_06, 'A', 'cadence-run', { rs: [DU_06], n: 2 }).vert).toBe(true);
    expect(sorties(DU_06, { rs: [DU_06], n: 1 })).toEqual(sorties(DU_06));
    // un seul passage n'établit aucune perte systématique : le garde-fou attend deux répétitions
    expect(sorties(seq(['oui', 'non'], ['non', 'oui']))).toMatchObject({ valeur: '1/2 contre 1/2', ok: true });
  });
});

/** Les lignes d'historique écrites par les conclusions du CLI, appelées dans l'ordre `ordre` (ordre de fin, en parallèle) ; `echoue` : une répétition levée. */
function passer(rs: ResultatSequence[], ordre: number[], echoue?: number) {
  const racine = dossierTemp('seq-cumul-'), io = ioTest({ BENCH_ROOT: racine, HOME: racine });
  const c = conclusions({ racine, id: 'aether-b68-court', ref: 'A', cand: 'cadence-run', n: rs.length, emp: 'e1', modele: 'opus', alias: {}, version: '2.0.0', juge: 'opus', io });
  for (const k of ordre) if (k === echoue) c.echec('levée', k, 'r', {}); else c.apres(rs[k - 1], k);
  const lignes = readFileSync(join(racine, 'historique.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { repetition: number; vert: boolean; rouges: string[] });
  return { lignes: lignes.map((l) => [l.repetition, l.vert, l.rouges]), racine, verts: c.verts };
}

describe('L1093 : le passage (conclusions du CLI) juge les sorties à la dernière répétition finie', () => {
  const rouge06 = { ...DU_06, run: 'r' }, vert05 = { ...DU_05, run: 'r' };
  it('2 répétitions, 06-12 puis 05-12 : la première n\'est pas rouge pour ses sorties seules, la seconde porte le cumul vert', () => {
    const { lignes, racine } = passer([rouge06, vert05], [1, 2]);
    expect(lignes).toEqual([[1, true, []], [2, true, []]]);
    const r2 = JSON.parse(readFileSync(join(racine, 'rapports', 'r-aether-b68-court-r2.json'), 'utf8')) as { verdict: { criteres: { nom: string; valeur: string }[] } };
    expect(r2.verdict.criteres.find((c) => c.nom === NOM)?.valeur).toBe('8/15 contre 8/15 ; non mesurable des deux côtés, non compté : étape 1 : S4');
  });
  it('en parallèle, la répétition 2 finit avant la 1 : la dernière finie (1) porte le cumul, rouge sur une perte systématique', () => {
    const perte = (run: string) => ({ ...seq(['oui', 'non', 'oui'], ['non', 'oui', 'oui']), run });
    expect(passer([perte('r'), perte('r')], [2, 1]).lignes).toEqual([[2, true, []], [1, false, [NOM]]]);
  });
  it('une répétition levée : aucun cumul (il manque une répétition) ; la ligne « non terminée » garde le run rouge', () => {
    const { lignes, verts } = passer([vert05, rouge06], [1, 2], 2);
    expect(lignes).toEqual([[1, true, []], [2, false, ['répétition non terminée : levée']]]);
    expect(verts).toEqual([true, false]);
  });
});

describe('L1093 : --rejuger de plusieurs rapports juge leurs sorties au cumul', () => {
  const ecrire = (d: string, nom: string, r: ResultatSequence) => { writeFileSync(join(d, nom), JSON.stringify({ resultat: r })); return join(d, nom); };
  const lancer = (fichiers: string[]) => { const out: string[] = [], err: string[] = []; return { code: rejuger(fichiers, { ref: 'A', md: false }, '/nulle-part', (l) => out.push(l), (l) => err.push(l)), out, err }; };
  it('05-12 et 06-12 rejugés ensemble : chaque rapport indicatif pour ses sorties, cumul 8/15 contre 8/15, code 0 ; le 06-12 seul : code 1', () => {
    const d = dossierTemp('rejuger-cumul-'), f5 = ecrire(d, '05.json', DU_05), f6 = ecrire(d, '06.json', DU_06);
    const x = lancer([f5, f6]);
    expect(x.code).toBe(0);
    expect(x.out).toContain('cumul des 2 rapports (L1093) — sorties attendues vérifiées : 8/15 contre 8/15 ; non mesurable des deux côtés, non compté : étape 1 : S4'
      + ' | ≥ A, au cumul des 2 répétitions, sans sortie que A tient à chacune et que cadence-run rate à chacune (L1093) | ok');
    expect(x.out.find((l) => l.startsWith('06.json : '))).toMatch(/VERT rejugé/);
    expect(lancer([f6]).code).toBe(1);
  });
  it('perte systématique : code 1 et la sortie nommée ; séquences différentes ou même rapport deux fois : code 2, rien de cumulé', () => {
    const d = dossierTemp('rejuger-cumul-'), perte = seq(['oui', 'non', 'oui'], ['non', 'oui', 'oui']);
    const x = lancer([ecrire(d, 'a.json', perte), ecrire(d, 'b.json', { ...perte, run: 'r2' })]);
    expect(x.code).toBe(1);
    expect(x.out.at(-1)).toMatch(/ratée à chaque répétition par cadence-run, tenue à chacune par A : étape 1 : S1 \| .* \| ROUGE$/);
    const y = lancer([ecrire(d, 'c.json', DU_05), ecrire(d, 'd.json', { ...DU_06, sequence: 'autre' })]);
    expect([y.code, y.err]).toEqual([2, ['rejugement : cumul des sorties impossible : autre (cadence-run) contre aether-b68-court (cadence-run), séquences, sorties ou bras différents']]);
    // même séquence, même nombre de sorties, mais leur texte a changé d'un run à l'autre : S1 n'est plus la même sortie
    const autreTexte: ResultatSequence = { ...DU_06, jugement: { ...DU_06.jugement!, meca: { A: { ...meca(A_06), sorties: meca(A_06).sorties!.map((x) => ({ ...x, sortie: `T${x.i}` })) },
      'cadence-run': meca(CR_06) } } };
    expect(lancer([ecrire(d, 'f.json', DU_05), ecrire(d, 'g.json', autreTexte)]).code).toBe(2);
    const f = ecrire(d, 'e.json', DU_05), z = lancer([f, f]);
    expect([z.code, z.err]).toEqual([2, ['rejugement : cumul des sorties impossible : un même rapport donné deux fois']]);
  });
});
