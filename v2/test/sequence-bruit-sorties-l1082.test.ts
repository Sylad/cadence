import { describe, expect, it } from 'vitest';
import type { Meca } from '../src/bench/juges.js';
import type { Base, MesureEtape, ResultatSequence } from '../src/sequence/passage.js';
import { BRUIT_ECART_MIN_S, criteresTempsSequence, verdictSequence } from '../src/sequence/verdict.js';
import { temoinsTenus } from './temoins.js';

// L1082 : banc complet rouge deux fois sur aether-b68-court (05-12 et 06-12).
// (1) Le temps total n'est ROUGE que si l'écart des étapes comptées dépasse le seuil ET le bruit mesuré aux étapes à brief identique de la même séquence ;
//     revue r1 : ce bruit est la médiane (jamais le plus haut), une étape à moins de BRUIT_ECART_MIN_S compte 1, et un bruit ≥ BRUIT_MAX n'élargit jamais le seuil.
// (2) Une sortie attendue « incertain » chez les deux bras (carte MapLibre non dessinée dans le Chromium sans tête du juge) est non mesurable, non comptée.

const maint = () => ({ duplication_pct: 10.84, plus_gros: [], fichiers_400: 54 });
const etape = (k: number, duree_s: number, empreinte_bras: string): MesureEtape => ({
  k, portee_suite: 'tout', fuites: [], fuites_a_verifier: [], suite_en_erreur: null, mesure_en_erreur: null,
  mesure: { bras: 'x', banc: 's', debut: '', fin: '', duree_s, tokens: 1, cout_usd: 1, questions: 0, questions_texte: [], sessions: [], echec: null, empreinte_bras },
  lecture: { ouvertes: ['p1'], manquantes: [], apres_ecriture: [], partielles: [] }, suite: { passes: 10, total: 10 },
  regressions: { rouges: [], disparus: [] }, nouveaux: ['n'], tests_affaiblis: { fichiers_supprimes: [], tests_retires: [], skip_only: [] },
  build_ok: true, maintenabilite: maint() });
type Verdict = 'oui' | 'non' | 'incertain';
const meca = (vs: Verdict[]): Meca => ({ suite_ok: true, caches_passes: 10, caches_total: 67, mutations_tuees: 5, mutations_total: 11, attendu: 'en partie', mutations: [],
  sorties: vs.map((verdict, j) => ({ i: j + 1, k: [1, 1, 1, 1, 2, 2, 3, 3][j], sortie: `S${j + 1}`, verdict, preuve: 'p' })) });
const base = (): Base => ({ suite: { passes: 10, total: 10 }, build_ok: true, maintenabilite: maint() });
type Ligne = [number, number, number, string, string];
const seq = (lignes: Ligne[], sa: Verdict[], sc: Verdict[]): ResultatSequence => ({ run: 'r', sequence: 'aether-b68-court', clones: { c1: 'cadence-run', c2: 'A' },
  base: { A: base(), 'cadence-run': base() }, reglages_utilisateur: [], sorties_attendues: sa.length,
  etapes: { A: lignes.map(([k, a, , ea]) => etape(k, a, ea)), 'cadence-run': lignes.map(([k, , c, , ec]) => etape(k, c, ec)) },
  jugement: { meca: { A: meca(sa), 'cadence-run': meca(sc) }, remplaces: [], defauts: {}, prefere: 'egal', ui: 'na', raisons: '', temoins: temoinsTenus(sa.length) } });
const temps = (r: ResultatSequence) => Object.fromEntries(criteresTempsSequence(r, 'A', 'cadence-run').map((c) => [c.nom, c]));
const critere = (r: ResultatSequence, nom: string) => verdictSequence(r, 'A', 'cadence-run').criteres.find((c) => c.nom === nom);
const rouges = (r: ResultatSequence) => verdictSequence(r, 'A', 'cadence-run').criteres.filter((c) => c.bloquant && !c.ok).map((c) => c.nom);

// Rapport 2026-12-06-1844-55f619db07e8-aether-b68-court-r1 : durées, empreintes et verdicts des 8 sorties tels qu'écrits dans son JSON.
const DU_06_12: Ligne[] = [[1, 242, 531, 'b698057f5138', '71c68e8cd30d'], [2, 1582, 1502, 'de7c334380d7', 'de7c334380d7'], [3, 240, 102, '0c9756c75edf', '0c9756c75edf']];
const SORTIES_A_06_12: Verdict[] = ['oui', 'non', 'oui', 'incertain', 'oui', 'non', 'oui', 'oui'];
const SORTIES_CR_06_12: Verdict[] = ['oui', 'non', 'oui', 'incertain', 'non', 'oui', 'oui', 'non'];
const TOUT_OUI: Verdict[] = ['oui', 'oui', 'oui', 'oui', 'oui', 'oui', 'oui', 'oui'];

describe('L1082 (1) : bruit de la séquence = médiane des étapes à brief identique, qui n\'élargit le seuil que sous BRUIT_MAX (revue r1)', () => {
  it('06-12 r1 : bruit médian 1,7 (1,05 et 2,35), seuil élargi à 1,7 ; 531 s contre 242 s (2,19×) le dépasse : ROUGE, bloquant', () => {
    const t = temps(seq(DU_06_12, TOUT_OUI, TOUT_OUI));
    expect(t['temps total']).toEqual({ nom: 'temps total',
      valeur: '531 s contre 242 s (étapes comptées : 1 ; étapes de bruit (brief identique) : 2, 3, bruit médian 1,7 (étape 2 : 1,05 ; étape 3 : 2,35))',
      seuil: '≤ 1.5 × A, ou dans le bruit mesuré (médiane ≤ 1,7)', ok: false, bloquant: true });
    expect(t['temps des étapes à brief identique']).toMatchObject({ ok: true, bloquant: false, seuil: 'bruit médian < 2 et aucune étape aberrante, indicatif : mesure le bruit, hors du temps total' });
  });
  it('un écart sous le bruit médian, lui-même sous BRUIT_MAX, est « dans le bruit », indicatif (1,6× sous une médiane de 1,8)', () => {
    const t = temps(seq([[1, 300, 480, 'a', 'c'], [2, 300, 540, 'm', 'm'], [3, 300, 600, 'n', 'n'], [4, 300, 300, 'o', 'o']], TOUT_OUI, TOUT_OUI));
    expect(t['temps total']).toMatchObject({ valeur: expect.stringMatching(/^dans le bruit : 480 s contre 300 s, 1,6× ≤ bruit 1,8 \(/), seuil: '≤ 1.5 × A, ou dans le bruit mesuré (médiane ≤ 1,8)', ok: false, bloquant: false });
  });
  it('revue r1 : une régression de l\'étape 1 qui ralentit aussi les étapes 2-3 ne se masque pas elle-même (900 s contre 300 s, étape 3 à 300 contre 100)', () => {
    const lignes: Ligne[] = [[1, 300, 900, 'a', 'c'], [2, 200, 600, 'm', 'm'], [3, 100, 300, 'n', 'n']];
    const t = temps(seq(lignes, TOUT_OUI, TOUT_OUI));
    expect(t['temps total']).toMatchObject({ valeur: expect.stringMatching(/^900 s contre 300 s \(.*bruit médian 3 /), seuil: '≤ 1.5 × A (bruit médian ≥ 2 : n\'élargit pas le seuil)', ok: false, bloquant: true });
    expect(t['temps des étapes à brief identique']).toMatchObject({ ok: false, bloquant: false });
    expect(rouges(seq(lignes, TOUT_OUI, TOUT_OUI))).toEqual(['temps total']);
    // une seule étape de bruit, à 3 : même verdict
    expect(temps(seq([[1, 300, 900, 'a', 'c'], [3, 100, 300, 'n', 'n']], TOUT_OUI, TOUT_OUI))['temps total']).toMatchObject({ ok: false, bloquant: true });
  });
  it('revue r1 : 1190 s contre 300 s sous l\'étape aberrante du 05-12 (A à 60 747 s, écart 127) reste ROUGE et bloquant', () => {
    const lignes: Ligne[] = [[1, 300, 1190, 'a', 'c'], [2, 60747, 478, 'm', 'm']];
    const t = temps(seq(lignes, TOUT_OUI, TOUT_OUI));
    expect(t['temps total']).toMatchObject({ valeur: expect.stringMatching(/^1190 s contre 300 s \(.*bruit non mesuré \(étape 2 : non mesurée, aberrante \(A 60747 s, cadence-run 478 s/), ok: false, bloquant: true }); // L1085
    // avec une seconde étape de bruit calme, la médiane ne retient pas le plus haut ; toujours ROUGE
    expect(temps(seq([...lignes, [3, 240, 250, 'n', 'n']], TOUT_OUI, TOUT_OUI))['temps total']).toMatchObject({ valeur: expect.stringContaining('étape 3 : < 60 s, compté 1'), ok: false, bloquant: true });
  });
  it(`une étape de bruit à moins de ${BRUIT_ECART_MIN_S} s d'écart compte 1 : 30 s contre 10 s (3×) n'élargit rien`, () => {
    const t = temps(seq([[1, 100, 160, 'a', 'c'], [2, 10, 30, 'm', 'm']], TOUT_OUI, TOUT_OUI));
    expect(t['temps total']).toMatchObject({ seuil: '≤ 1.5 × A', ok: false, bloquant: true, valeur: expect.stringContaining('bruit médian 1 (étape 2 : < 60 s, compté 1)') });
    expect(t['temps des étapes à brief identique']).toMatchObject({ ok: true });
  });
  it('un bruit sous le seuil ne relève pas le seuil : 1,6× sous un bruit de 1,2 reste ROUGE', () => {
    const t = temps(seq([[1, 100, 160, 'a', 'c'], [2, 400, 480, 'm', 'm']], TOUT_OUI, TOUT_OUI));
    expect(t['temps total']).toMatchObject({ seuil: '≤ 1.5 × A', ok: false, bloquant: true });
  });
  it('sans étape de bruit mesurée, la règle d\'avant : 2,19× est ROUGE', () => {
    expect(temps(seq([[1, 242, 531, 'a', 'c']], TOUT_OUI, TOUT_OUI))['temps total']).toMatchObject({ seuil: '≤ 1.5 × A', ok: false, bloquant: true });
  });
  it('temps de référence nul aux étapes comptées contre un candidat qui a duré : « non mesuré », ROUGE et bloquant, même sous un bruit qui élargirait', () => {
    for (const lignes of [[[1, 0, 300, 'a', 'c']], [[1, 0, 300, 'a', 'c'], [2, 100, 190, 'm', 'm']]] as Ligne[][]) {
      expect(temps(seq(lignes, TOUT_OUI, TOUT_OUI))['temps total']).toMatchObject({ valeur: expect.stringMatching(/^non mesuré : temps de référence nul aux étapes comptées, 300 s contre 0 s \(/), ok: false, bloquant: true });
    }
    // 0 s contre 0 s (horloge figée) : rien ne diffère, vert comme avant
    expect(temps(seq([[1, 0, 0, 'a', 'c']], TOUT_OUI, TOUT_OUI))['temps total']).toMatchObject({ valeur: expect.stringMatching(/^0 s contre 0 s \(/), ok: true, bloquant: true });
  });
});

describe('L1082 (2) : une sortie « incertain » des deux côtés est non mesurable, non comptée', () => {
  it('06-12 r1 : la fiche au clic (S4) sort du compte des deux bras ; le critère reste jugé sur les 7 autres, ROUGE par la qualité (4/7 contre 5/7)', () => {
    const r = seq(DU_06_12, SORTIES_A_06_12, SORTIES_CR_06_12);
    expect(critere(r, 'sorties attendues vérifiées')).toEqual({ nom: 'sorties attendues vérifiées',
      valeur: '4/7 contre 5/7 ; non mesurable des deux côtés, non compté : étape 1 : S4', seuil: '≥ A', ok: false, bloquant: true });
    expect(rouges(r)).toEqual(['sorties attendues vérifiées', 'temps total']); // plus le navigateur du juge ; la qualité, et le temps au-delà du bruit médian (revue r1)
  });
  it('les mêmes sorties à égalité : vert, la sortie non mesurable toujours nommée', () => {
    expect(critere(seq(DU_06_12, SORTIES_A_06_12, SORTIES_A_06_12), 'sorties attendues vérifiées')).toMatchObject({ valeur: '5/7 contre 5/7 ; non mesurable des deux côtés, non compté : étape 1 : S4', ok: true });
  });
  it('« incertain » d\'un seul bras : toujours « non mesuré », rouge (R38) ; la sortie incertaine des deux côtés reste nommée à part', () => {
    const c = critere(seq(DU_06_12, SORTIES_A_06_12, ['incertain', ...SORTIES_CR_06_12.slice(1)]), 'sorties attendues vérifiées');
    expect(c).toMatchObject({ valeur: 'non mesuré : cadence-run étape 1 : S1 ; non mesurable des deux côtés, non compté : étape 1 : S4', ok: false, bloquant: true });
  });
  it('toutes les sorties incertaines des deux côtés : rien d\'observable, « non mesuré », rouge (échec fermé)', () => {
    const tout: Verdict[] = Array(8).fill('incertain');
    expect(critere(seq(DU_06_12, tout, tout), 'sorties attendues vérifiées')).toMatchObject({ valeur: expect.stringMatching(/^non mesuré : aucune sortie observable ; /), ok: false, bloquant: true });
  });
});
