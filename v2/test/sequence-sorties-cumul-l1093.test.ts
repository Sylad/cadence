import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Meca } from '../src/bench/juges.js';
import type { Critere } from '../src/bench/verdict.js';
import type { Executeur } from '../src/session/claude.js';
import type { Base, MesureEtape, ResultatSequence } from '../src/sequence/passage.js';
import { arretAuRouge, conclusions } from '../src/sequence/cli.js';
import { sautees } from '../../scripts/sorties-cumul.mjs';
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
    expect([z.code, z.err]).toEqual([2, ['rejugement : cumul des sorties impossible : un même rapport donné deux fois (e.json)']]);
  });
});

// Revue L1093 (12-12, revue auto et second avis) : chaque défaut, avec son scénario.
describe('revue L1093 : rejugement d\'un rapport seul, doublons, sorties mêlées, cumul au passage', () => {
  const ecrire = (d: string, nom: string, x: object) => { writeFileSync(join(d, nom), JSON.stringify(x)); return join(d, nom); };
  const lancer = (fichiers: string[], preuves?: { modele: string; exec: Executeur }) => {
    const out: string[] = [], err: string[] = [];
    return { code: rejuger(fichiers, { ref: 'A', md: false, preuves }, '/nulle-part', (l) => out.push(l), (l) => err.push(l)), out, err };
  };
  const rouge06 = { ...DU_06, run: 'r' }, vert05 = { ...DU_05, run: 'r' };

  it('majeur : r2 (06-12) d\'un run à 2 répétitions, vert au cumul, rejugé seul : VERT, sorties indicatives comme au passage, code 0', () => {
    const { racine } = passer([vert05, rouge06], [1, 2]);
    const r2 = join(racine, 'rapports', 'r-aether-b68-court-r2.json');
    expect(JSON.parse(readFileSync(r2, 'utf8'))).toMatchObject({ repetition: 2, repetitions: 2 });
    const x = lancer([r2]);
    expect(x.code).toBe(0);
    expect(x.out[0]).toBe('r-aether-b68-court-r2.json : VERT au passage, VERT rejugé (cadence-run contre A, L1082)');
    expect(x.out).toContain('  sorties attendues : jugées au cumul des 2 répétitions du run r (L1093) ; pour ce critère, rejuger ses 2 rapports ensemble'
      + ' (ici : le cumul écrit au passage, ok, repris sans être rejugé)');
    expect(x.out.join('\n')).not.toMatch(/ROUGE/);
    // ses deux rapports ensemble : le cumul vert du passage
    expect(lancer([join(racine, 'rapports', 'r-aether-b68-court-r1.json'), r2]).code).toBe(0);
  });
  it('majeur : r1 (06-12) « en dessous (indicatif) » au passage, rejugé seul : toujours indicatif, aucun critère changé, code 0', () => {
    const { racine } = passer([rouge06, vert05], [1, 2]);
    const x = lancer([join(racine, 'rapports', 'r-aether-b68-court-r1.json')]);
    expect(x.code).toBe(0);
    expect(x.out.filter((l) => l.includes(NOM))).toEqual([]); // l'état du critère n'a pas changé
  });
  it('rapport d\'avant la revue (sans « repetitions ») : son numéro -r2 dans le nom dit un run à plusieurs répétitions ; -r1 ou sans numéro : règle par répétition', () => {
    const d = dossierTemp('rejuger-ancien-');
    expect(lancer([ecrire(d, 'x-aether-b68-court-r2.json', { resultat: DU_06 })]).code).toBe(0);
    expect(lancer([ecrire(d, 'x-aether-b68-court-r1.json', { resultat: DU_06 })]).code).toBe(1);
    expect(lancer([ecrire(d, 'x.json', { resultat: DU_06 })]).code).toBe(1);
    expect(lancer([ecrire(d, 'y-aether-b68-court-r1.json', { repetitions: 2, resultat: DU_06 })]).code).toBe(0);
  });
  it('doublon avec --preuves : le même fichier deux fois est refusé avant tout appel au juge, même s\'il changerait d\'avis (code 2)', () => {
    const d = dossierTemp('rejuger-double-'), f = ecrire(d, 'r-s-r1.json', { resultat: DU_05 });
    let appels = 0;
    const exec: Executeur = () => { appels++; throw new Error('aucun juge avant le contrôle des doublons'); };
    const x = lancer([f, f], { modele: 'opus', exec });
    expect([x.code, x.err, appels]).toEqual([2, ['rejugement : cumul des sorties impossible : un même rapport donné deux fois (r-s-r1.json)'], 0]);
    // même répétition du même run, contenu retouché (un verdict changé) : toujours le même passage
    const retouche: ResultatSequence = { ...DU_05, jugement: { ...DU_05.jugement!, meca: { ...DU_05.jugement!.meca, A: meca(['oui', 'oui', 'oui', 'non', 'non', 'non', 'oui', 'non']) } } };
    expect(lancer([ecrire(d, 'a.json', { repetition: 1, resultat: DU_05 }), ecrire(d, 'b.json', { repetition: 1, resultat: retouche })]).code).toBe(2);
    // deux répétitions du même run : se cumulent
    expect(lancer([ecrire(d, 'c.json', { repetition: 1, resultat: DU_05 }), ecrire(d, 'e.json', { repetition: 2, resultat: { ...DU_06, run: DU_05.run } })]).code).toBe(0);
  });
  it('une sortie déplacée de l\'étape 1 à l\'étape 2, même texte : sorties différentes, code 2', () => {
    const d = dossierTemp('rejuger-etape-'), deplace = (m: Meca): Meca => ({ ...m, sorties: m.sorties!.map((x) => (x.i === 1 ? { ...x, k: 2 } : x)) });
    const r = { ...DU_06, jugement: { ...DU_06.jugement!, meca: { A: deplace(meca(A_06)), 'cadence-run': deplace(meca(CR_06)) } } };
    const x = lancer([ecrire(d, 'a.json', { resultat: DU_05 }), ecrire(d, 'b.json', { resultat: r })]);
    expect([x.code, x.err[0]]).toEqual([2, expect.stringMatching(/séquences, sorties ou bras différents$/)]);
  });
  it('en parallèle, la dernière répétition finie a perdu ses sorties (séquence relue sans elles) : le critère reste, ROUGE « sorties différentes »', () => {
    const avec = { ...seq(['oui', 'oui'], ['non', 'non']), run: 'r' }, sans: ResultatSequence = { ...seq([], []), run: 'r', sorties_attendues: 0 };
    const { lignes, racine } = passer([avec, sans], [1, 2]);
    expect(lignes).toEqual([[1, true, []], [2, false, [NOM]]]);
    const c = (JSON.parse(readFileSync(join(racine, 'rapports', 'r-aether-b68-court-r2.json'), 'utf8')) as { verdict: { criteres: { nom: string; valeur: string }[] } })
      .verdict.criteres.find((x) => x.nom === NOM);
    expect(c?.valeur).toMatch(/^non mesuré : sorties différentes d'une répétition à l'autre \(2 sorties contre 0/);
    // juge absent à la dernière (aucun texte à comparer) : le nombre de sorties suffit à les dire différentes
    const sansJuge = passer([avec, { ...sans, jugement: null }], [1, 2]).racine;
    expect((JSON.parse(readFileSync(join(sansJuge, 'rapports', 'r-aether-b68-court-r2.json'), 'utf8')) as { verdict: { criteres: Critere[] } }).verdict.criteres
      .find((x) => x.nom === NOM)?.valeur).toMatch(/^non mesuré : sorties différentes/);
    // mêmes sorties aux deux : le critère est le cumul habituel
    expect(passer([avec, { ...avec }], [2, 1]).lignes).toEqual([[2, true, []], [1, false, [NOM]]]);
  });
  it('en série, le rapport de r1 ne s\'écrit pas : r1 « non terminée » n\'entre pas au cumul de r2 (cette répétition seule, indicatif)', () => {
    const racine = dossierTemp('seq-ecriture-'), io = ioTest({ BENCH_ROOT: racine, HOME: racine });
    mkdirSync(join(racine, 'rapports', 'r-aether-b68-court-r1.json'), { recursive: true }); // writeFileSync du JSON de r1 échoue
    const c = conclusions({ racine, id: 'aether-b68-court', ref: 'A', cand: 'cadence-run', n: 2, emp: 'e1', modele: 'opus', alias: {}, version: '2.0.0', juge: 'opus', io });
    for (const [k, r] of [[1, rouge06], [2, vert05]] as const) try { c.apres(r, k); } catch (e) { c.echec(String(e), k, 'r', {}); } // comme passage.ts, repetition()
    expect(c.verts).toEqual([false, true]);
    const v2 = (JSON.parse(readFileSync(join(racine, 'rapports', 'r-aether-b68-court-r2.json'), 'utf8')) as { verdict: { criteres: Critere[] } }).verdict.criteres.find((x) => x.nom === NOM);
    expect(v2).toMatchObject({ valeur: '4/8 contre 3/8 (cette répétition seule)', bloquant: false });
  });
  it('--arret-au-rouge : un « incertain » d\'un seul bras à r1 (verte) rend le cumul déjà rouge, r2 n\'est pas jouée ; sans lui, rien n\'arrête', () => {
    const racine = dossierTemp('seq-arret-'), io = ioTest({ BENCH_ROOT: racine, HOME: racine });
    const c = conclusions({ racine, id: 's', ref: 'A', cand: 'cadence-run', n: 3, emp: 'e1', modele: 'opus', alias: {}, version: '2.0.0', juge: 'opus', io });
    const arret = arretAuRouge(['--arret-au-rouge'], c.perdu), sans = arretAuRouge([], c.perdu);
    c.apres({ ...seq(['oui', 'oui'], ['oui', 'oui']), run: 'r' }, 1);
    expect([c.verts, arret()]).toEqual([[true], false]); // une répétition propre ne perd rien
    c.apres({ ...seq(['oui', 'oui'], ['incertain', 'oui']), run: 'r' }, 2);
    expect([c.verts, arret(), sans()]).toEqual([[true, true], true, false]);
    expect(sautees('s', 3, c.verts, c.perdu)).toEqual(['SAUTÉ — séquence s : répétition 3/3 non jouée, le cumul est déjà rouge à la répétition 2 '
      + '(sorties attendues non mesurées au cumul : cadence-run étape 1 : S1) : le run ne peut plus être vert']);
    // une seule répétition : son propre critère est bloquant, aucun cumul à perdre
    const un = conclusions({ racine, id: 's', ref: 'A', cand: 'cadence-run', n: 1, emp: 'e1', modele: 'opus', alias: {}, version: '2.0.0', juge: 'opus', io });
    un.apres({ ...seq(['oui'], ['incertain']), run: 'r1' }, 1);
    expect(un.perdu.cumul).toBeNull();
  });
});

// Second avis de la revue du 12-12 (17 h 53) : quatre défauts reproduits ici avant d'être corrigés, puis les cas voisins (D-87).
describe('revue L1093, second avis : ancien -r1, rapport final rejugé seul, premier rapport sans jugement, même run id depuis deux racines', () => {
  type Ecrit = { verdict: { vert: boolean; criteres: Critere[] }; repetition?: number; repetitions?: number; resultat: ResultatSequence };
  const ecrire = (d: string, nom: string, x: object) => { writeFileSync(join(d, nom), JSON.stringify(x)); return join(d, nom); };
  const lancer = (fichiers: string[]) => { const out: string[] = [], err: string[] = []; return { code: rejuger(fichiers, { ref: 'A', md: false }, '/nulle-part', (l) => out.push(l), (l) => err.push(l)), out, err }; };
  const rapport = (racine: string, k: number) => join(racine, 'rapports', `r-aether-b68-court-r${k}.json`);
  const lu = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as Ecrit;
  /** Le rapport tel qu'écrit avant la revue : sans « repetition » ni « repetitions ». */
  const ancien = (f: string): object => { const { repetition: _k, repetitions: _n, ...reste } = lu(f); return reste; };
  const rouge06 = { ...DU_06, run: 'r' }, vert05 = { ...DU_05, run: 'r' };
  /** Un passage réellement joué : ses étapes ont un début et des sessions, qui le distinguent d'un autre passage (les fixtures, sinon, n'en ont pas). */
  const joue = (r: ResultatSequence, debut: string, session: string): ResultatSequence => ({ ...r, run: 'r', etapes: Object.fromEntries(Object.entries(r.etapes)
    .map(([b, es]) => [b, es.map((e) => ({ ...e, mesure: { ...e.mesure, debut, sessions: [`${session}-${b}-${e.k}`] } }))])) });
  const perte = (k = 1): ResultatSequence => joue(seq(['oui', 'non', 'oui'], ['non', 'oui', 'oui']), `2026-12-12T10:0${k}:00.000Z`, `s${k}`);
  const REPRIS = (etat: string) => `  sorties attendues : jugées au cumul des 2 répétitions du run r (L1093) ; pour ce critère, rejuger ses 2 rapports ensemble (ici : le cumul écrit au passage, ${etat}, repris sans être rejugé)`;

  it('ancien -r1.json (sans « repetitions ») d\'un run à 2 répétitions : son verdict écrit dit « jugé au cumul des 2 répétitions », il reste indicatif (VERT, code 0)', () => {
    const { racine } = passer([rouge06, vert05], [1, 2]), d = dossierTemp('rejuger-ancien-r1-');
    const x = lancer([ecrire(d, 'x-aether-b68-court-r1.json', ancien(rapport(racine, 1)))]);
    expect([x.code, x.out[0]]).toEqual([0, 'x-aether-b68-court-r1.json : VERT au passage, VERT rejugé (cadence-run contre A, L1082)']);
    expect(x.out).toContain('  sorties attendues : jugées au cumul des 2 répétitions du run r (L1093) ; pour ce critère, rejuger ses 2 rapports ensemble');
    // sans numéro dans le nom non plus : le verdict écrit suffit ; le même rapport d'un run à UNE répétition (seuil « ≥ A ») garde la règle par répétition
    expect(lancer([ecrire(d, 'copie.json', ancien(rapport(racine, 1)))]).code).toBe(0);
    const seul = passer([rouge06], [1]).racine;
    expect(lancer([ecrire(d, 'y-aether-b68-court-r1.json', ancien(rapport(seul, 1)))]).code).toBe(1);
    // « repetitions » écrit l'emporte sur le nom et le seuil ; une valeur qui n'est pas un entier ≥ 1 est ignorée (le nom, -r1, décide)
    expect(lancer([ecrire(d, 'z-aether-b68-court-r1.json', { repetitions: 0, resultat: DU_06 })]).code).toBe(1);
    expect(lancer([ecrire(d, 'w-aether-b68-court-r1.json', { repetitions: '2', resultat: DU_06 })]).code).toBe(1);
  });
  it('rapport final d\'un run rouge pour perte systématique, rejugé seul : le cumul écrit au passage est repris, ROUGE, code 1 (jamais remplacé par l\'indicatif)', () => {
    const { racine, lignes } = passer([perte(1), perte(2)], [1, 2]);
    expect(lignes).toEqual([[1, true, []], [2, false, [NOM]]]);
    const x = lancer([rapport(racine, 2)]);
    expect([x.code, x.out[0]]).toEqual([1, `r-aether-b68-court-r2.json : ROUGE au passage, ROUGE rejugé (cadence-run contre A, L1082) ; rouges : ${NOM}`]);
    expect(x.out).toContain(REPRIS('ROUGE'));
    expect(x.out.filter((l) => l.includes('au passage : '))).toEqual([]); // aucun critère annoncé changé
    // la première répétition, indicative au passage, le reste ; les deux ensemble : rouge au cumul recalculé
    const y = lancer([rapport(racine, 1)]);
    expect([y.code, y.out.some((l) => l.includes('repris'))]).toEqual([0, false]);
    expect(lancer([rapport(racine, 1), rapport(racine, 2)]).code).toBe(1);
    // le même rapport final, écrit avant la revue (sans « repetitions », nom sans numéro) : le seuil écrit dit le cumul, toujours ROUGE
    expect(lancer([ecrire(dossierTemp('rejuger-final-'), 'final.json', ancien(rapport(racine, 2)))]).code).toBe(1);
  });
  it('rapport final rejugé seul avec --md : le rapport complet porte le cumul repris, pas l\'indicatif', () => {
    const { racine } = passer([perte(1), perte(2)], [1, 2]), out: string[] = [];
    expect(rejuger([rapport(racine, 2)], { ref: 'A', md: true }, '/nulle-part', (l) => out.push(l), () => undefined)).toBe(1);
    const md = out.find((l) => l.startsWith('# Séquence'))!;
    expect(md).toMatch(/^# Séquence aether-b68-court rejugement — cadence-run contre A — ROUGE/);
    expect(md).toMatch(/\| sorties attendues vérifiées \| 4\/6 contre 4\/6 ; ratée à chaque répétition .* \(cumul écrit au passage, non rejugé\) \| .* \| \*\*ROUGE\*\* \|/);
  });
  it('rapport final « sorties différentes » dont la répétition n\'a plus de sorties, rejugé seul : le critère repris reste, ROUGE', () => {
    const avec = { ...seq(['oui', 'oui'], ['non', 'non']), run: 'r' }, sans: ResultatSequence = { ...seq([], []), run: 'r', sorties_attendues: 0 };
    const { racine } = passer([avec, sans], [1, 2]), x = lancer([rapport(racine, 2)]);
    expect([x.code, x.out[0]]).toEqual([1, `r-aether-b68-court-r2.json : ROUGE au passage, ROUGE rejugé (cadence-run contre A, L1082) ; rouges : ${NOM}`]);
    expect(x.out).toContain(REPRIS('ROUGE'));
  });
  it('trois rapports, le premier sans jugement : une sortie déplacée d\'étape entre les deux suivants est vue, quel que soit le rang du rapport sans jugement (code 2)', () => {
    const d = dossierTemp('rejuger-trois-'), deplace = (m: Meca): Meca => ({ ...m, sorties: m.sorties!.map((x) => (x.i === 1 ? { ...x, k: 2 } : x)) });
    const r = { ...DU_06, jugement: { ...DU_06.jugement!, meca: { A: deplace(meca(A_06)), 'cadence-run': deplace(meca(CR_06)) } } };
    const muet = ecrire(d, 'muet.json', { resultat: { ...DU_05, run: 'r0', jugement: null } }), a = ecrire(d, 'a.json', { resultat: DU_05 }), b = ecrire(d, 'b.json', { resultat: r });
    for (const ordre of [[muet, a, b], [a, muet, b], [a, b, muet]]) {
      const x = lancer(ordre);
      expect([x.code, x.err[0]]).toEqual([2, expect.stringMatching(/séquences, sorties ou bras différents$/)]);
    }
    // les mêmes sorties aux deux rapports jugés : le rapport sans jugement ne les rend pas « différents » (cumul rouge, « – », code 1)
    expect(lancer([muet, a, ecrire(d, 'c.json', { resultat: DU_06 })]).code).toBe(1);
    // au passage aussi : r1 sans juge, r2 et r3 aux sorties déplacées → « sorties différentes », pas un compte
    expect(cumulDe({ ...DU_05, jugement: null }, DU_05, r).valeur).toMatch(/^non mesuré : sorties différentes d'une répétition à l'autre/);
    expect(cumulDe({ ...DU_05, jugement: null }, DU_05, DU_06).valeur).not.toMatch(/sorties différentes/);
  });
  it('deux passages distincts au même run id (deux racines de banc, même minute, même commit) : pas un doublon, ils se cumulent ; le même passage retouché en reste un', () => {
    const d = dossierTemp('rejuger-racines-');
    const p1 = joue(DU_05, '2026-12-05T20:42:03.000Z', 'big'), p2 = joue(DU_06, '2026-12-05T20:42:41.000Z', 'mini');
    const x = lancer([ecrire(d, 'big.json', { repetition: 1, repetitions: 1, resultat: p1 }), ecrire(d, 'mini.json', { repetition: 1, repetitions: 1, resultat: p2 })]);
    expect([x.code, x.err]).toEqual([0, []]);
    expect(x.out.at(-1)).toMatch(/^cumul des 2 rapports \(L1093\) — sorties attendues vérifiées : 8\/15 contre 8\/15/);
    // même passage (mêmes sessions, mêmes débuts), un verdict retouché : doublon
    const retouche: ResultatSequence = { ...p1, jugement: { ...p1.jugement!, meca: { ...p1.jugement!.meca, A: meca(['oui', 'oui', 'oui', 'non', 'non', 'non', 'oui', 'non']) } } };
    const y = lancer([ecrire(d, 'p1.json', { repetition: 1, resultat: p1 }), ecrire(d, 'p1-bis.json', { repetition: 1, resultat: retouche })]);
    expect([y.code, y.err]).toEqual([2, ['rejugement : cumul des sorties impossible : un même rapport donné deux fois (p1-bis.json)']]);
    // un contenu identique sous deux noms, sans numéro de répétition : doublon par le contenu
    expect(lancer([ecrire(d, 'u.json', { resultat: p1 }), ecrire(d, 'v.json', { resultat: p1 })]).code).toBe(2);
  });
  it('une partie seulement des rapports d\'un run : le cumul est dit partiel ; tous ses rapports : rien', () => {
    const { racine } = passer([vert05, rouge06, joue(vert05, '2026-12-12T11:00:00.000Z', 's3')], [1, 2, 3]);
    const x = lancer([rapport(racine, 1), rapport(racine, 2)]);
    expect(x.out.at(-1)).toBe('  cumul partiel : 2 des 3 répétitions du run r données ; le verdict du run se lit avec ses 3 rapports');
    expect(x.out.at(-2)).toMatch(/^cumul des 2 rapports/);
    const y = lancer([rapport(racine, 1), rapport(racine, 2), rapport(racine, 3)]);
    expect(y.out.filter((l) => l.includes('cumul partiel'))).toEqual([]);
    expect(y.out.at(-1)).toMatch(/^cumul des 3 rapports/);
  });
  it('--arret-au-rouge : des sorties différentes à r2 rendent le cumul déjà rouge (raison écrite), r3 n\'est pas jouée ; mêmes sorties : rien', () => {
    const conclure = () => { const racine = dossierTemp('seq-melees-'), io = ioTest({ BENCH_ROOT: racine, HOME: racine });
      return conclusions({ racine, id: 's', ref: 'A', cand: 'cadence-run', n: 3, emp: 'e1', modele: 'opus', alias: {}, version: '2.0.0', juge: 'opus', io }); };
    const c = conclure(), arret = arretAuRouge(['--arret-au-rouge'], c.perdu);
    c.apres({ ...seq(['oui', 'oui'], ['oui', 'oui']), run: 'r' }, 1);
    c.apres({ ...seq(['oui', 'oui', 'oui'], ['oui', 'oui', 'oui']), run: 'r' }, 2);
    expect(c.perdu.cumul).toEqual({ k: 2, raison: 'sorties différentes d\'une répétition à l\'autre (2 sorties contre 3, ou leur texte ou leur étape)' });
    expect([c.verts, arret()]).toEqual([[true, true], true]);
    expect(sautees('s', 3, c.verts, c.perdu)[0]).toMatch(/^SAUTÉ — séquence s : répétition 3\/3 non jouée, le cumul est déjà rouge à la répétition 2 \(sorties différentes/);
    const m = conclure();
    m.apres({ ...seq(['oui', 'oui'], ['oui', 'oui']), run: 'r' }, 1); m.apres({ ...seq(['oui', 'non'], ['non', 'oui']), run: 'r' }, 2);
    expect([m.perdu.cumul, arretAuRouge(['--arret-au-rouge'], m.perdu)()]).toEqual([null, false]);
  });
});
