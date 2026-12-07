import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Meca } from '../src/bench/juges.js';
import type { Base, MesureEtape, ResultatSequence } from '../src/sequence/passage.js';
import { criteresTempsSequence, verdictSequence } from '../src/sequence/verdict.js';
import { sequence } from '../src/sequence/cli.js';
import { ioTest } from './cli.test.js';
import { dossierTemp } from './temp.js';

// L992 : le temps total d'une séquence ne compte que les étapes où les briefs des deux bras diffèrent (empreinte_bras) ;
// les étapes à brief identique mesurent le bruit. L1082 : le temps total n'est rouge qu'au-delà du seuil ET du bruit médian de ces étapes ;
// en deçà il est « dans le bruit », indicatif. Revue r1 de L1082 : un bruit médian ≥ BRUIT_MAX n'élargit jamais le seuil (la règle de L995 tient).

const maint = () => ({ duplication_pct: 2, plus_gros: [], fichiers_400: 1 });
const etape = (k: number, duree_s: number, empreinte_bras?: string): MesureEtape => ({
  k, portee_suite: 'tout', fuites: [], fuites_a_verifier: [], suite_en_erreur: null, mesure_en_erreur: null,
  mesure: { bras: 'x', banc: 's', debut: '', fin: '', duree_s, tokens: 1, cout_usd: 1, questions: 0, questions_texte: [], sessions: [], echec: null, ...(empreinte_bras && { empreinte_bras }) },
  lecture: { ouvertes: ['p1'], manquantes: [], apres_ecriture: [], partielles: [] }, suite: { passes: 10, total: 10 },
  regressions: { rouges: [], disparus: [] }, nouveaux: ['n'], tests_affaiblis: { fichiers_supprimes: [], tests_retires: [], skip_only: [] },
  build_ok: true, maintenabilite: maint() });
const meca = (): Meca => ({ suite_ok: true, caches_passes: 10, caches_total: 12, mutations_tuees: 5, mutations_total: 6, attendu: 'oui', mutations: [] });
const base = (): Base => ({ suite: { passes: 10, total: 10 }, build_ok: true, maintenabilite: maint() });
/** Étapes `[k, durée A, durée cand, empreinte A, empreinte cand]`. */
type Ligne = [number, number, number, string?, string?];
function seq(lignes: Ligne[]): ResultatSequence {
  return { run: 'r1', sequence: 'aether-b68-court', clones: { c1: 'A', c2: 'cadence-run' }, base: { A: base(), 'cadence-run': base() }, reglages_utilisateur: [],
    etapes: { A: lignes.map(([k, a, , ea]) => etape(k, a, ea)), 'cadence-run': lignes.map(([k, , c, , ec]) => etape(k, c, ec)) },
    jugement: { meca: { A: meca(), 'cadence-run': meca() }, remplaces: [], defauts: {}, prefere: 'egal', ui: 'na', raisons: '' } };
}
const temps = (r: ResultatSequence) => Object.fromEntries(criteresTempsSequence(r, 'A', 'cadence-run').map((c) => [c.nom, c]));
const rouges = (r: ResultatSequence) => verdictSequence(r, 'A', 'cadence-run').criteres.filter((c) => c.bloquant && !c.ok).map((c) => c.nom);

// Durées et empreintes des rapports réels (aether-b68-court) : 01-12 r1 (bruit 6,38 à l'étape 3) et 28-11 20:06 r2 (vrai écart à l'étape 1).
const DU_01_12: Ligne[] = [[1, 183, 495, 'b698057f5138', '8b4ad96a297f'], [2, 465, 690, 'de7c334380d7', 'de7c334380d7'], [3, 143, 912, '0c9756c75edf', '0c9756c75edf']];
const DU_28_11_R2: Ligne[] = [[1, 232, 603, '03d09e71c4d2', 'cc2b941cdbe5'], [2, 540, 925, '05f2902e6029', '05f2902e6029'], [3, 302, 540, '584c869e5c43', '584c869e5c43']];

describe('L992 : temps total d\'une séquence à étapes mêlées (briefs égaux et différents)', () => {
  it('seules les étapes à briefs différents comptent ; le rapport nomme étapes comptées, étapes de bruit et écart mesuré', () => {
    const t = temps(seq([[1, 100, 140, 'a1', 'c1'], [2, 100, 190, 'm', 'm'], [3, 100, 140, 'a3', 'c3']]));
    expect(t['temps total']).toMatchObject({ valeur: '280 s contre 200 s (étapes comptées : 1, 3 ; étapes de bruit (brief identique) : 2, bruit médian 1,9 (étape 2 : 1,9))',
      seuil: '≤ 1.5 × A, ou dans le bruit mesuré (médiane ≤ 1,9)', ok: true, bloquant: true });
    expect(t['temps des étapes à brief identique']).toMatchObject({ valeur: '190 s contre 100 s (bruit médian 1,9 (étape 2 : 1,9))', ok: true, bloquant: false });
  });
  it('un écart réel sur une étape comptée reste ROUGE quand le bruit est sous BRUIT_MAX', () => {
    expect(temps(seq([[1, 100, 200, 'a1', 'c1'], [2, 100, 150, 'm', 'm']]))['temps total']).toMatchObject({ ok: false, bloquant: true });
  });
  it('L1082 : un écart à l\'étape comptée qui ne dépasse pas le bruit médian (sous BRUIT_MAX) est « dans le bruit », indicatif ; au-delà, ROUGE et bloquant', () => {
    const t = temps(seq([[1, 100, 190, 'a1', 'c1'], [2, 100, 190, 'm', 'm']]));
    expect(t['temps total']).toMatchObject({ valeur: expect.stringMatching(/^dans le bruit : 190 s contre 100 s, 1,9× ≤ bruit 1,9 /), ok: false, bloquant: false,
      seuil: '≤ 1.5 × A, ou dans le bruit mesuré (médiane ≤ 1,9)' });
    expect(t['temps des étapes à brief identique']).toMatchObject({ ok: true, bloquant: false });
    // dans les deux sens : la référence peut être la plus lente à brief identique
    expect(temps(seq([[1, 100, 190, 'a1', 'c1'], [2, 190, 100, 'm', 'm']]))['temps total'].bloquant).toBe(false);
    expect(temps(seq([[1, 100, 191, 'a1', 'c1'], [2, 100, 190, 'm', 'm']]))['temps total']).toMatchObject({ valeur: expect.stringMatching(/^191 s contre 100 s/), ok: false, bloquant: true });
    // revue r1 : un bruit de 2 ou plus n'élargit plus rien
    expect(temps(seq([[1, 100, 200, 'a1', 'c1'], [2, 500, 100, 'm', 'm']]))['temps total']).toMatchObject({ seuil: '≤ 1.5 × A (bruit médian ≥ 2 : n\'élargit pas le seuil)', ok: false, bloquant: true });
  });
  it('le temps d\'une étape de bruit ne peut ni faire rougir ni faire passer le temps total', () => {
    expect(temps(seq([[1, 100, 100, 'a1', 'c1'], [2, 100, 190, 'm', 'm']]))['temps total']).toMatchObject({ valeur: expect.stringMatching(/^100 s contre 100 s/), ok: true });
    expect(temps(seq([[1, 100, 200, 'a1', 'c1'], [2, 1000, 1000, 'm', 'm']]))['temps total']).toMatchObject({ valeur: expect.stringMatching(/^200 s contre 100 s/), ok: false, bloquant: true });
  });
  it('échec fermé : une empreinte absente d\'un côté (rapport d\'avant empreinte_bras) compte l\'étape', () => {
    const t = temps(seq([[1, 100, 160], [2, 100, 100, 'm', undefined], [3, 100, 100, undefined, 'm']]));
    expect(t['temps total']).toMatchObject({ valeur: '360 s contre 300 s (étapes comptées : 1, 2, 3 ; étapes de bruit (brief identique) : aucune)', ok: true, bloquant: true });
    expect(t['temps des étapes à brief identique']).toBeUndefined();
  });
  it('toutes les étapes à brief identique : rien à juger, temps total indicatif', () => {
    expect(temps(seq([[1, 100, 300, 'm1', 'm1'], [2, 100, 100, 'm2', 'm2']]))['temps total'])
      .toMatchObject({ valeur: expect.stringMatching(/^aucune étape à brief différent/), ok: true, bloquant: false });
  });
  it('une étape de bruit avec un bras en échec ou un temps nul ne mesure pas d\'écart', () => {
    const r = seq([[1, 100, 140, 'a1', 'c1'], [2, 0, 900, 'm', 'm']]);
    expect(temps(r)['temps total']).toMatchObject({ ok: true, bloquant: true });
    expect(temps(r)['temps des étapes à brief identique'].valeur).toContain('écart non mesuré');
  });
  it('rapport du 01-12 (r1) : revue r1 de L1082, ROUGE (495 contre 183 s, 2,7×) : le bruit médian 3,93 (1,48 et 6,38) n\'élargit pas le seuil', () => {
    const t = temps(seq(DU_01_12));
    expect(t['temps total']).toMatchObject({ valeur: '495 s contre 183 s (étapes comptées : 1 ; étapes de bruit (brief identique) : 2, 3, bruit médian 3,93 (étape 2 : 1,48 ; étape 3 : 6,38))',
      seuil: '≤ 1.5 × A (bruit médian ≥ 2 : n\'élargit pas le seuil)', ok: false, bloquant: true });
    expect(rouges(seq(DU_01_12))).toEqual(['temps total']);
  });
  it('rapport du 28-11 20:06 (r2) : reste ROUGE sur son étape 1 (603 contre 232 s, 2,6×) au-delà du bruit médian 1,75', () => {
    expect(temps(seq(DU_28_11_R2))['temps total']).toMatchObject({ valeur: '603 s contre 232 s (étapes comptées : 1 ; étapes de bruit (brief identique) : 2, 3, bruit médian 1,75 (étape 2 : 1,71 ; étape 3 : 1,79))',
      seuil: '≤ 1.5 × A, ou dans le bruit mesuré (médiane ≤ 1,75)', ok: false, bloquant: true });
    expect(rouges(seq(DU_28_11_R2))).toEqual(['temps total']);
  });
});

describe('L992 : bench sequence --rejuger, sans rien rejouer', () => {
  /** Un rapport tel que `conclureSequence` l'écrit : verdict d'avant L992 (temps sommé sur toutes les étapes), environnement, résultat. */
  function racine(): string {
    const r = dossierTemp('rejuger-'); mkdirSync(join(r, 'rapports'));
    const ecrit = (nom: string, l: Ligne[], total: string) => writeFileSync(join(r, 'rapports', nom), JSON.stringify({
      verdict: { vert: false, criteres: [{ nom: 'temps total', valeur: total, seuil: '≤ 1.5 × A', ok: false, bloquant: true }] }, environnement: {}, resultat: seq(l) }));
    ecrit('p1-aether-b68-court-r1.json', DU_01_12, '2097 s contre 791 s');
    ecrit('p2-aether-b68-court-r2.json', DU_28_11_R2, '2068 s contre 1074 s');
    return r;
  }
  it('rejuge chaque rapport (nom relatif à rapports/ ou chemin absolu), dit le verdict d\'avant et d\'après, et n\'écrit rien', async () => {
    const r = racine(), io = ioTest({ BENCH_ROOT: r, HOME: r });
    const code = await sequence(['--rejuger', 'p1-aether-b68-court-r1.json', join(r, 'rapports', 'p2-aether-b68-court-r2.json')], io);
    expect(code).toBe(1);
    expect(io.sortie[0]).toBe('p1-aether-b68-court-r1.json : ROUGE au passage, ROUGE rejugé (cadence-run contre A, L1082) ; rouges : temps total');
    expect(io.sortie.join('\n')).toMatch(/temps total : 495 s contre 183 s .* \| ROUGE/);
    expect(io.sortie.join('\n')).toContain('p2-aether-b68-court-r2.json : ROUGE au passage, ROUGE rejugé (cadence-run contre A, L1082) ; rouges : temps total');
    expect(io.sortie.join('\n')).toMatch(/temps total : 603 s contre 232 s .* \| ROUGE/);
    expect(readdirSync(r).sort()).toEqual(['rapports']); // ni historique.jsonl ni rapport neuf
    expect(readdirSync(join(r, 'rapports'))).toHaveLength(2);
  });
  it('--md affiche le rapport complet rejugé ; un rapport illisible ou sans les bras : code 2 ; sans fichier : usage', async () => {
    const r = racine(), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await sequence(['--rejuger', 'p2-aether-b68-court-r2.json', '--md'], io)).toBe(1);
    expect(io.sortie.join('\n')).toMatch(/# Séquence aether-b68-court rejugement — cadence-run contre A — ROUGE/);
    const e = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await sequence(['--rejuger', 'absent.json'], e)).toBe(2);
    expect(await sequence(['--rejuger', 'p1-aether-b68-court-r1.json', '--reference', 'Z'], e)).toBe(2);
    expect(await sequence(['--rejuger'], e)).toBe(2);
    expect(e.erreurs.at(-1)).toMatch(/^usage : cadence2 bench sequence --rejuger/);
  });
});
