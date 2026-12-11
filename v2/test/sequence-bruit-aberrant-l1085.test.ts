import { describe, expect, it } from 'vitest';
import type { MesureEtape, ResultatSequence } from '../src/sequence/passage.js';
import { BRUIT_ABERRANT_RAPPORT, BRUIT_ABERRANT_S, criteresTempsSequence } from '../src/sequence/verdict.js';

// L1085 (proposé par L1082) : une étape de bruit (brief identique) aberrante — un bras dure plus de 10 × l'autre, ou plus de 3 h — est notée
// « non mesurée, aberrante », nommée, et ne fixe plus le bruit médian de la séquence. Revue r1 de L1085 : un candidat aberrant n'élargit jamais
// le seuil (M1) ; durées réelles des rapports JSON du 05-12 r1 (empreinte 1032f516e778, ~/bench-cadence/rapports/2026-12-05-2042-1032f516e778-
// aether-b68-court-r1.json, relevées par la revue) et du 06-12 r1 (empreinte 55f619db07e8) ; écarts jugés tels qu'affichés, au centième.

const etape = (k: number, duree_s: number, empreinte_bras: string, echec: string | null = null): MesureEtape => ({
  k, portee_suite: 'tout', fuites: [], fuites_a_verifier: [], suite_en_erreur: null, mesure_en_erreur: null,
  mesure: { bras: 'x', banc: 's', debut: '', fin: '', duree_s, tokens: 1, cout_usd: 1, questions: 0, questions_texte: [], sessions: [], echec, empreinte_bras },
  lecture: { ouvertes: [], manquantes: [], apres_ecriture: [], partielles: [] }, suite: { passes: 1, total: 1 },
  regressions: { rouges: [], disparus: [] }, nouveaux: [], tests_affaiblis: { fichiers_supprimes: [], tests_retires: [], skip_only: [] },
  build_ok: true, maintenabilite: { duplication_pct: 1, plus_gros: [], fichiers_400: 0 } });
type Ligne = [number, number, number, string, string];
const seq = (lignes: Ligne[], echecA: number[] = []): ResultatSequence => ({ run: 'r', sequence: 'aether-b68-court', clones: { c1: 'cadence-run', c2: 'A' },
  base: {}, reglages_utilisateur: [],
  etapes: { A: lignes.map(([k, a, , ea]) => etape(k, a, ea, echecA.includes(k) ? 'échec' : null)), 'cadence-run': lignes.map(([k, , c, , ec]) => etape(k, c, ec)) } });
const temps = (r: ResultatSequence) => Object.fromEntries(criteresTempsSequence(r, 'A', 'cadence-run').map((c) => [c.nom, c]));
const BRUIT = 'temps des étapes à brief identique';

// 06-12 r1 : étape 1 comptée, étapes 2 et 3 à brief identique.
const DU_06_12: Ligne[] = [[1, 242, 531, 'b698057f5138', '71c68e8cd30d'], [2, 1582, 1502, 'de7c334380d7', 'de7c334380d7'], [3, 240, 102, '0c9756c75edf', '0c9756c75edf']];
// 05-12 r1, durées du JSON : étape 1 comptée, A 545 s contre 424 s ; étape 2, A 60 747 s contre 478 s (écart 127) ; étape 3, A 116 s contre 240 s.
const DU_05_12: Ligne[] = [[1, 545, 424, 'b698057f5138', '71c68e8cd30d'], [2, 60747, 478, 'de7c334380d7', 'de7c334380d7'], [3, 116, 240, '0c9756c75edf', '0c9756c75edf']];
const ETAPE_2_DU_05_12 = DU_05_12[1];
const ABERRANTE_05_12 = 'étape 2 : non mesurée, aberrante (A 60747 s, cadence-run 478 s : > 10 × l\'autre bras, > 3 h)';

describe('L1085 : une étape de bruit aberrante est notée non mesurée, elle ne fixe plus le bruit', () => {
  it('05-12 r1 rejoué sur ses trois étapes : l\'étape 2 sort de la médiane, bruit médian 2,07 (étape 3 seule), sans élargissement ; temps total vert (424 s contre 545 s)', () => {
    const t = temps(seq(DU_05_12));
    expect(t['temps total']).toEqual({ nom: 'temps total',
      valeur: `424 s contre 545 s (étapes comptées : 1 ; étapes de bruit (brief identique) : 2, 3, bruit médian 2,07 (${ABERRANTE_05_12} ; étape 3 : 2,07))`,
      seuil: '≤ 1.5 × A (bruit médian ≥ 2 : n\'élargit pas le seuil)', ok: true, bloquant: true });
    // le critère indicatif dit pourquoi il est rouge : la médiane au-dessus de 2 et l'étape aberrante (mineur de la revue r1)
    expect(t[BRUIT]).toEqual({ nom: BRUIT, valeur: `718 s contre 60863 s (bruit médian 2,07 (${ABERRANTE_05_12} ; étape 3 : 2,07)) — rouge : bruit médian 2,07 ≥ 2, étape aberrante`,
      seuil: 'bruit médian < 2 et aucune étape aberrante, indicatif : mesure le bruit, hors du temps total', ok: false, bloquant: false });
    // avant L1085 : médiane (127,09 ; 2,07) ≥ 2, même verdict ; l'étape comptée 1,5 × A pile reste verte, au-delà ROUGE (le bruit n'élargit rien)
    expect(temps(seq([[1, 545, 817, 'a', 'c'], ETAPE_2_DU_05_12, DU_05_12[2]]))['temps total']).toMatchObject({ ok: true, bloquant: true });
    expect(temps(seq([[1, 545, 818, 'a', 'c'], ETAPE_2_DU_05_12, DU_05_12[2]]))['temps total']).toMatchObject({ ok: false, bloquant: true });
  });
  it('05-12 r1, étape 2 seule : aberrante pour ses deux raisons ; sans autre étape de bruit, la règle d\'avant (1190 s contre 300 s : ROUGE)', () => {
    const t = temps(seq([[1, 300, 1190, 'a', 'c'], ETAPE_2_DU_05_12]));
    expect(t['temps total']).toEqual({ nom: 'temps total',
      valeur: `1190 s contre 300 s (étapes comptées : 1 ; étapes de bruit (brief identique) : 2, bruit non mesuré (${ABERRANTE_05_12}))`,
      seuil: '≤ 1.5 × A', ok: false, bloquant: true });
    expect(t[BRUIT]).toEqual({ nom: BRUIT, valeur: `478 s contre 60747 s (bruit non mesuré (${ABERRANTE_05_12})) — rouge : étape aberrante`,
      seuil: 'bruit médian < 2 et aucune étape aberrante, indicatif : mesure le bruit, hors du temps total', ok: false, bloquant: false });
  });
  it('une référence aberrante sort de la médiane : avec une étape de bruit à 1,8, le bruit est 1,8 et élargit le seuil (avant : (127,09 + 1,8) / 2 ≥ 2)', () => {
    const t = temps(seq([[1, 300, 480, 'a', 'c'], ETAPE_2_DU_05_12, [3, 300, 540, 'n', 'n']]));
    expect(t['temps total']).toMatchObject({ valeur: `dans le bruit : 480 s contre 300 s, 1,6× ≤ bruit 1,8 (étapes comptées : 1 ; étapes de bruit (brief identique) : 2, 3, bruit médian 1,8 (${ABERRANTE_05_12} ; étape 3 : 1,8))`,
      seuil: '≤ 1.5 × A, ou dans le bruit mesuré (médiane ≤ 1,8)', ok: false, bloquant: false });
    expect(temps(seq([[1, 300, 1190, 'a', 'c'], ETAPE_2_DU_05_12, [3, 300, 540, 'n', 'n']]))['temps total']).toMatchObject({ ok: false, bloquant: true });
  });
  it('06-12 r1 : aucune étape aberrante (1,05 et 2,35), verdict de L1082 inchangé : ROUGE au-delà de la médiane 1,7', () => {
    const t = temps(seq(DU_06_12));
    expect(t['temps total']).toMatchObject({ valeur: '531 s contre 242 s (étapes comptées : 1 ; étapes de bruit (brief identique) : 2, 3, bruit médian 1,7 (étape 2 : 1,05 ; étape 3 : 2,35))',
      ok: false, bloquant: true });
    expect(t[BRUIT]).toMatchObject({ ok: true });
  });
  it(`bornes strictes : ${BRUIT_ABERRANT_RAPPORT} × l'autre bras pile est mesuré, au-delà aberrant ; ${BRUIT_ABERRANT_S} s pile est mesuré, au-delà aberrant`, () => {
    expect(temps(seq([[1, 100, 100, 'a', 'c'], [2, 1000, 100, 'm', 'm']]))[BRUIT].valeur).toContain('bruit médian 10 (étape 2 : 10)');
    expect(temps(seq([[1, 100, 100, 'a', 'c'], [2, 1001, 100, 'm', 'm']]))[BRUIT].valeur).toContain('étape 2 : non mesurée, aberrante (A 1001 s, cadence-run 100 s : > 10 × l\'autre bras)');
    expect(temps(seq([[1, 100, 100, 'a', 'c'], [2, 10800, 10000, 'm', 'm']]))[BRUIT].valeur).toContain('bruit médian 1,08 (étape 2 : 1,08)');
    expect(temps(seq([[1, 100, 100, 'a', 'c'], [2, 10000, 10801, 'm', 'm']]))[BRUIT].valeur).toContain('étape 2 : non mesurée, aberrante (A 10000 s, cadence-run 10801 s : > 3 h)');
  });
  it('revue r1 (M1) : un candidat aberrant à une étape de bruit n\'élargit jamais le seuil — 480/300 + 4000/300 + 540/300 : ROUGE bloquant', () => {
    const cand = temps(seq([[1, 300, 480, 'a', 'c'], [2, 300, 4000, 'm', 'm'], [3, 300, 540, 'n', 'n']]));
    expect(cand[BRUIT].valeur).toContain('bruit médian 1,8 (étape 2 : non mesurée, aberrante (A 300 s, cadence-run 4000 s : > 10 × l\'autre bras) ; étape 3 : 1,8)');
    expect(cand['temps total']).toMatchObject({ valeur: expect.stringMatching(/^480 s contre 300 s \(/),
      seuil: '≤ 1.5 × A (étape de bruit aberrante du candidat : n\'élargit pas le seuil)', ok: false, bloquant: true });
    // même étape, la référence lente : le seuil s'élargit à la médiane 1,8, non bloquant
    const ref = temps(seq([[1, 300, 480, 'a', 'c'], [2, 4000, 300, 'm', 'm'], [3, 300, 540, 'n', 'n']]));
    expect(ref['temps total']).toMatchObject({ seuil: '≤ 1.5 × A, ou dans le bruit mesuré (médiane ≤ 1,8)', ok: false, bloquant: false });
    // candidat > 3 h sans être 10 × l'autre : même règle ; la référence > 3 h, le candidat sous 3 h : élargit
    expect(temps(seq([[1, 300, 480, 'a', 'c'], [2, 10000, 10801, 'm', 'm'], [3, 300, 540, 'n', 'n']]))['temps total']).toMatchObject({ ok: false, bloquant: true });
    expect(temps(seq([[1, 300, 480, 'a', 'c'], [2, 10801, 10000, 'm', 'm'], [3, 300, 540, 'n', 'n']]))['temps total']).toMatchObject({ ok: false, bloquant: false });
    // candidat aberrant mais étape comptée sous 1,5 × A : vert
    expect(temps(seq([[1, 300, 450, 'a', 'c'], [2, 300, 4000, 'm', 'm'], [3, 300, 540, 'n', 'n']]))['temps total']).toMatchObject({ ok: true, bloquant: true });
  });
  it('second avis (Majeur) : écarts jugés tels qu\'affichés — 1,999 et 2 s\'affichent « 2 » et rendent le même verdict, 1,994 (« 1,99 ») élargit', () => {
    const avec = (a: number, c: number) => temps(seq([[1, 300, 480, 'a', 'c'], ETAPE_2_DU_05_12, [3, a, c, 'n', 'n']]))['temps total'];
    for (const c of [1999, 2000]) expect(avec(1000, c)).toMatchObject({ seuil: '≤ 1.5 × A (bruit médian ≥ 2 : n\'élargit pas le seuil)', ok: false, bloquant: true,
      valeur: expect.stringContaining('bruit médian 2 (') });
    expect(avec(1000, 1994)).toMatchObject({ seuil: '≤ 1.5 × A, ou dans le bruit mesuré (médiane ≤ 1,99)', ok: false, bloquant: false });
    // le rapport de l'étape comptée aussi : 1,994× s'affiche 1,99, dans le bruit 1,99 ; 1,996× s'affiche 2 : ROUGE
    const compte = (c: number) => temps(seq([[1, 1000, c, 'a', 'c'], ETAPE_2_DU_05_12, [3, 1000, 1990, 'n', 'n']]))['temps total'];
    expect(compte(1994)).toMatchObject({ valeur: expect.stringMatching(/^dans le bruit : 1994 s contre 1000 s, 1,99× ≤ bruit 1,99 /), ok: false, bloquant: false });
    expect(compte(1996)).toMatchObject({ valeur: expect.stringMatching(/^1996 s contre 1000 s /), ok: false, bloquant: true });
    // la médiane aussi, au même arrondi que l'affichage : (1,99 + 2) / 2 = 1,995 s'affiche « 2 » et n'élargit rien ;
    // (1,98 + 2,01) / 2 = 1,99499… en flottant s'affiche « 1,99 » et élargit (jamais affichée 2 et jugée 1,99)
    const deux = (c3: number, c4: number) => temps(seq([[1, 300, 480, 'a', 'c'], [3, 1000, c3, 'n', 'n'], [4, 1000, c4, 'o', 'o']]))['temps total'];
    expect(deux(1990, 2000)).toMatchObject({ seuil: '≤ 1.5 × A (bruit médian ≥ 2 : n\'élargit pas le seuil)', ok: false, bloquant: true, valeur: expect.stringContaining('bruit médian 2 (') });
    expect(deux(1980, 2010)).toMatchObject({ seuil: '≤ 1.5 × A, ou dans le bruit mesuré (médiane ≤ 1,99)', ok: false, bloquant: false, valeur: expect.stringContaining('bruit médian 1,99 (') });
    // 1,5 et 1,51 : médiane 1,505, jugée 1,5 (n'élargit pas le seuil 1,5) et affichée 1,5, jamais « 1,51 » sur un seuil resté à 1,5
    expect(deux(1500, 1510)).toMatchObject({ seuil: '≤ 1.5 × A', ok: false, bloquant: true, valeur: expect.stringContaining('bruit médian 1,5 (étape 3 : 1,5 ; étape 4 : 1,51)') });
    // 10,004 × l'autre bras s'affiche 10 : mesuré, comme 10 pile
    expect(temps(seq([[1, 100, 100, 'a', 'c'], [2, 10004, 1000, 'm', 'm']]))[BRUIT].valeur).toContain('bruit médian 10 (étape 2 : 10)');
  });
  it('deux entrées différentes, deux textes différents : étape aberrante, bras en échec et étape calme ne se confondent pas', () => {
    const aberrante = temps(seq([[1, 100, 140, 'a', 'c'], [2, 5000, 400, 'm', 'm']]))[BRUIT];
    const echec = temps(seq([[1, 100, 140, 'a', 'c'], [2, 5000, 400, 'm', 'm']], [2]))[BRUIT];
    const calme = temps(seq([[1, 100, 140, 'a', 'c'], [2, 430, 400, 'm', 'm']]))[BRUIT];
    expect(aberrante).toMatchObject({ valeur: expect.stringContaining('étape 2 : non mesurée, aberrante (A 5000 s, cadence-run 400 s : > 10 × l\'autre bras)'), ok: false });
    expect(echec).toMatchObject({ valeur: expect.stringContaining('écart non mesuré'), ok: true });
    expect(calme).toMatchObject({ valeur: expect.stringContaining('étape 2 : < 60 s, compté 1'), ok: true });
  });
  it('plusieurs étapes aberrantes : toutes nommées dans l\'ordre, aucune dans la médiane', () => {
    const t = temps(seq([[1, 300, 400, 'a', 'c'], [2, 60747, 478, 'm', 'm'], [3, 100, 2000, 'n', 'n'], [4, 300, 350, 'o', 'o']]));
    expect(t[BRUIT].valeur).toContain('bruit médian 1 (étape 2 : non mesurée, aberrante (A 60747 s, cadence-run 478 s : > 10 × l\'autre bras, > 3 h) ; étape 3 : non mesurée, aberrante (A 100 s, cadence-run 2000 s : > 10 × l\'autre bras) ; étape 4 : < 60 s, compté 1)');
    // revue r1 (M1) : l'étape 3 est aberrante côté candidat, le seuil le dit
    expect(t['temps total']).toMatchObject({ seuil: '≤ 1.5 × A (étape de bruit aberrante du candidat : n\'élargit pas le seuil)', ok: true, bloquant: true });
  });
});
