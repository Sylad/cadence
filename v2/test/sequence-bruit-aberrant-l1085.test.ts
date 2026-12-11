import { describe, expect, it } from 'vitest';
import type { MesureEtape, ResultatSequence } from '../src/sequence/passage.js';
import { BRUIT_ABERRANT_RAPPORT, BRUIT_ABERRANT_S, criteresTempsSequence } from '../src/sequence/verdict.js';

// L1085 (proposé par L1082) : une étape de bruit (brief identique) aberrante — un bras dure plus de 10 × l'autre, ou plus de 3 h — est notée
// « non mesurée, aberrante », nommée, et ne fixe plus le bruit médian de la séquence. Chiffres des rapports du 05-12 r1 (empreinte 1032f516e778)
// et du 06-12 r1 (empreinte 55f619db07e8) tels que relevés dans le dépôt (test L1082, docs/v2/banc.md) : les JSON eux-mêmes sont sur la machine du banc.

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
// 05-12 r1 : étape 2 à brief identique, A à 60 747 s contre 478 s (écart 127). L'étape comptée prend la durée du cas de la revue r1 de L1082.
const ETAPE_2_DU_05_12: Ligne = [2, 60747, 478, 'de7c334380d7', 'de7c334380d7'];

describe('L1085 : une étape de bruit aberrante est notée non mesurée, elle ne fixe plus le bruit', () => {
  it('05-12 r1 : l\'étape 2 (A 60 747 s contre 478 s) est aberrante pour ses deux raisons ; sans autre étape de bruit, la règle d\'avant : ROUGE', () => {
    const t = temps(seq([[1, 300, 1190, 'a', 'c'], ETAPE_2_DU_05_12]));
    expect(t['temps total']).toEqual({ nom: 'temps total',
      valeur: '1190 s contre 300 s (étapes comptées : 1 ; étapes de bruit (brief identique) : 2, bruit non mesuré (étape 2 : non mesurée, aberrante (A 60747 s, cadence-run 478 s : > 10 × l\'autre bras, > 3 h)))',
      seuil: '≤ 1.5 × A', ok: false, bloquant: true });
    // le critère indicatif signale l'étape aberrante (rouge, non bloquant) au lieu de la prendre pour du bruit
    expect(t[BRUIT]).toEqual({ nom: BRUIT, valeur: '478 s contre 60747 s (bruit non mesuré (étape 2 : non mesurée, aberrante (A 60747 s, cadence-run 478 s : > 10 × l\'autre bras, > 3 h)))',
      seuil: 'bruit médian < 2 et aucune étape aberrante, indicatif : mesure le bruit, hors du temps total', ok: false, bloquant: false });
  });
  it('05-12 r1 : l\'étape aberrante ne fixe plus la médiane — avec une étape de bruit à 1,8, le bruit est 1,8 (avant : (127,09 + 1,8) / 2 ≥ 2)', () => {
    const t = temps(seq([[1, 300, 480, 'a', 'c'], ETAPE_2_DU_05_12, [3, 300, 540, 'n', 'n']]));
    expect(t['temps total']).toMatchObject({ valeur: expect.stringMatching(/^dans le bruit : 480 s contre 300 s, 1,6× ≤ bruit 1,8 \(.*bruit médian 1,8 \(étape 2 : non mesurée, aberrante \(A 60747 s, cadence-run 478 s : > 10 × l'autre bras, > 3 h\) ; étape 3 : 1,8\)\)$/),
      seuil: '≤ 1.5 × A, ou dans le bruit mesuré (médiane ≤ 1,8)', ok: false, bloquant: false });
    // au-delà de la médiane mesurée : toujours ROUGE et bloquant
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
  it('un candidat aberrant à une étape de bruit est nommé du même côté, et ne fait pas plus de bruit qu\'un A aberrant', () => {
    const cand = temps(seq([[1, 300, 480, 'a', 'c'], [2, 300, 4000, 'm', 'm'], [3, 300, 540, 'n', 'n']]));
    const ref = temps(seq([[1, 300, 480, 'a', 'c'], [2, 4000, 300, 'm', 'm'], [3, 300, 540, 'n', 'n']]));
    expect(cand[BRUIT].valeur).toContain('étape 2 : non mesurée, aberrante (A 300 s, cadence-run 4000 s : > 10 × l\'autre bras)');
    expect(ref[BRUIT].valeur).toContain('étape 2 : non mesurée, aberrante (A 4000 s, cadence-run 300 s : > 10 × l\'autre bras)');
    expect(cand['temps total']).toMatchObject({ seuil: ref['temps total'].seuil, ok: false, bloquant: false });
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
    expect(t['temps total']).toMatchObject({ seuil: '≤ 1.5 × A', ok: true, bloquant: true });
  });
});
