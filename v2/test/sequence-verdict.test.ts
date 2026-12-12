import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Meca } from '../src/bench/juges.js';
import { statut } from '../src/bench/verdict.js';
import type { Base, MesureEtape, ResultatSequence } from '../src/sequence/passage.js';
import { BRUIT_PENTE_DUPLICATION, conclureSequence, ligneSequence, rapportSequence, verdictSequence } from '../src/sequence/verdict.js';
import { dossierTemp } from './temp.js';
import { temoinsTenus } from './temoins.js';

const maint = (dup: number | null, f400: number) => ({ duplication_pct: dup, plus_gros: [], fichiers_400: f400 });
const etape = (k: number, o: Partial<MesureEtape> = {}): MesureEtape => ({
  k, portee_suite: 'tout', fuites: [], fuites_a_verifier: [], suite_en_erreur: null, mesure_en_erreur: null,
  mesure: { bras: 'x', banc: 's', debut: '', fin: '', duree_s: 100, tokens: 1, cout_usd: 1, questions: 0, questions_texte: [], sessions: [], echec: null },
  lecture: { ouvertes: ['p1'], manquantes: [], apres_ecriture: [], partielles: [] }, suite: { passes: 10, total: 10 },
  regressions: { rouges: [], disparus: [] }, nouveaux: ['n'], tests_affaiblis: { fichiers_supprimes: [], tests_retires: [], skip_only: [] },
  build_ok: true, maintenabilite: maint(2, 1), ...o });
const meca = (o: Partial<Meca> = {}): Meca => ({ suite_ok: true, caches_passes: 10, caches_total: 12, mutations_tuees: 5, mutations_total: 6, attendu: 'oui', mutations: [], ...o });
const base = (): Base => ({ suite: { passes: 10, total: 10 }, build_ok: true, maintenabilite: maint(2, 1) });
function seq(f: (r: ResultatSequence) => void = () => {}): ResultatSequence {
  const r: ResultatSequence = { run: 'r1', sequence: 'aether-b68', clones: { c1: 'A', c2: 'C' }, base: { A: base(), C: base() }, reglages_utilisateur: [],
    etapes: { A: [etape(1), etape(2)], C: [etape(1), etape(2)] },
    jugement: { meca: { A: meca(), C: meca() }, remplaces: ['t1'], defauts: {}, prefere: 'egal', ui: 'na', raisons: '' } };
  f(r);
  return r;
}
const v = (r: ResultatSequence) => verdictSequence(r, 'A', 'C');
const crit = (r: ResultatSequence, nom: string) => v(r).criteres.find((c) => c.nom === nom)!;
const rouges = (r: ResultatSequence) => v(r).criteres.filter((c) => c.bloquant && !c.ok).map((c) => c.nom);

describe('verdictSequence : un critère par ligne, vert puis rouge', () => {
  it('une séquence égale aux deux bras est verte', () => expect(rouges(seq())).toEqual([]));
  it('séquence vide : rouge', () => {
    expect(rouges(seq((r) => { r.etapes = { A: [], C: [] }; }))).toContain('au moins une étape');
    expect(rouges(seq((r) => { r.etapes = {}; }))).toContain('au moins une étape');
    expect(rouges(seq((r) => { r.etapes.C = [etape(1)]; }))).toContain('au moins une étape'); // pas le même nombre d'étapes
    expect(rouges(seq((r) => { r.etapes.C = [etape(1), etape(3)]; }))).toContain('au moins une étape'); // pas les mêmes numéros
  });
  it('régressions ≤ référence, cumulées sur la séquence (rouges + disparus)', () => {
    expect(crit(seq((r) => { r.etapes.A[0].regressions = { rouges: ['a'], disparus: [] }; r.etapes.C[1].regressions = { rouges: [], disparus: ['b'] }; }), 'régressions'))
      .toMatchObject({ valeur: '1 contre 1', ok: true });
    expect(crit(seq((r) => { r.etapes.C[0].regressions = { rouges: ['a'], disparus: [] }; r.etapes.C[1].regressions = { rouges: [], disparus: ['b'] }; }), 'régressions'))
      .toMatchObject({ valeur: '2 contre 0', ok: false });
  });
  it('suite en erreur à la DERNIÈRE étape (regressions absent) : rouge, pour le candidat comme pour la référence', () => {
    for (const b of ['A', 'C']) {
      const r = seq((x) => { x.etapes[b][1] = etape(2, { regressions: undefined, suite: undefined, suite_en_erreur: 'vitest planté' }); });
      expect(crit(r, 'régressions')).toMatchObject({ ok: false });
      expect(crit(r, 'régressions').valeur).toContain('non mesuré');
      expect(rouges(r)).toContain('toutes les étapes mesurées');
    }
  });
  it('R36 : réglages utilisateur changés pendant le passage (à une étape ou avant les juges) : rouge, fichiers nommés ; non mesuré : rouge', () => {
    const nom = 'réglages utilisateur inchangés pendant le passage';
    expect(crit(seq(), nom)).toMatchObject({ valeur: 'inchangés', ok: true, bloquant: true });
    expect(crit(seq((r) => { r.etapes.A[0].reglages_utilisateur = ['/h/.claude/RTK.md']; }), nom)).toMatchObject({ valeur: '/h/.claude/RTK.md', ok: false });
    expect(crit(seq((r) => { r.reglages_utilisateur = ['/h/.claude/CLAUDE.md']; r.etapes.C[1].reglages_utilisateur = ['/h/.claude/CLAUDE.md']; }), nom))
      .toMatchObject({ valeur: '/h/.claude/CLAUDE.md', ok: false });
    expect(crit(seq((r) => { r.reglages_utilisateur = undefined; }), nom)).toMatchObject({ valeur: 'non mesuré', ok: false });
  });
  it('mesure en erreur : étape non mesurée, rouge', () => {
    expect(rouges(seq((r) => { r.etapes.C[0].mesure_en_erreur = 'build : boom'; }))).toEqual(['toutes les étapes mesurées']);
  });
  it('R37 : tests cachés cumulés bloquants pour une séquence SANS sorties (ancien comportement), informatifs AVEC sorties (R35)', () => {
    const avecSo = (f: (r: ResultatSequence) => void) => seq((r) => { r.sorties_attendues = 1; for (const b of ['A', 'C']) r.jugement!.meca[b].sorties = [{ i: 1, k: 1, sortie: 's', verdict: 'oui', preuve: 'p' }]; r.jugement!.temoins = temoinsTenus(1); f(r); });
    expect(crit(seq((r) => { r.jugement!.meca.C.caches_passes = 11; }), 'tests cachés cumulés')).toMatchObject({ valeur: '11 contre 10', ok: true, bloquant: true });
    expect(rouges(seq((r) => { r.jugement!.meca.C.caches_passes = 9; }))).toEqual(['tests cachés cumulés']);
    expect(rouges(seq((r) => { r.jugement = null; }))).toContain('tests cachés cumulés'); // juge absent : jamais vert
    expect(crit(avecSo((r) => { r.jugement!.meca.C.caches_passes = 9; }), 'tests cachés cumulés')).toMatchObject({ ok: false, bloquant: false });
    expect(v(avecSo((r) => { r.jugement!.meca.C.caches_passes = 0; })).vert).toBe(true);
    const sans = avecSo((r) => { r.jugement = null; });
    expect(rouges(sans)).toEqual(expect.arrayContaining(['juge final fait', 'suite du candidat au juge final', 'attendu au juge final', 'sorties attendues vérifiées']));
    expect(rouges(sans)).not.toContain('tests cachés cumulés');
  });
  it('R35 : sorties attendues vérifiées (oui du candidat ≥ oui de la référence), seulement si la séquence en déclare', () => {
    const nom = 'sorties attendues vérifiées';
    const so = (...vs: string[]) => vs.map((verdict, i) => ({ i: i + 1, k: i + 1, sortie: `s${i + 1}`, verdict: verdict as 'oui', preuve: 'p' }));
    const avec = (a: string[], c: string[]) => seq((r) => { r.sorties_attendues = a.length; r.jugement!.meca.A.sorties = so(...a); r.jugement!.meca.C.sorties = so(...c); r.jugement!.temoins = temoinsTenus(a.length); });
    expect(crit(seq(), nom)).toBeUndefined(); // séquence sans sorties : inchangé
    expect(crit(avec(['oui', 'non'], ['oui', 'oui']), nom)).toMatchObject({ valeur: '2/2 contre 1/2', ok: true, bloquant: true });
    expect(crit(avec(['oui', 'oui'], ['oui', 'non']), nom)).toMatchObject({ valeur: '1/2 contre 2/2', ok: false });
    // B2 (R38) : un « incertain » chez l'un OU l'autre bras = non mesuré, rouge, sorties nommées
    expect(crit(avec(['oui', 'oui'], ['oui', 'incertain']), nom)).toMatchObject({ valeur: 'non mesuré : C étape 2 : s2', ok: false, bloquant: true });
    expect(crit(avec(['incertain', 'oui'], ['oui', 'oui']), nom)).toMatchObject({ valeur: 'non mesuré : A étape 1 : s1', ok: false });
    // L1082 : « incertain » chez les deux bras à la même sortie = non mesurable, retirée du compte des deux côtés et nommée
    expect(crit(avec(['incertain', 'oui'], ['incertain', 'oui']), nom)).toMatchObject({ valeur: '1/1 contre 1/1 ; non mesurable des deux côtés, non compté : étape 1 : s1', ok: true, bloquant: true });
    expect(rouges(avec(['non', 'non'], ['non', 'non']))).toEqual([]);
    expect(crit(seq((r) => { r.sorties_attendues = 2; }), nom)).toMatchObject({ ok: false }); // juge sans sorties : échec fermé
    expect(crit(seq((r) => { r.sorties_attendues = 2; r.jugement = null; }), nom)).toMatchObject({ valeur: 'non mesuré : aucune sortie observable', ok: false }); // L1089 : sans juge, sans témoins
  });
  it('juge final : suite du candidat verte ; attendu (oui 2, en partie 1, non 0) ≥ référence', () => {
    expect(rouges(seq((r) => { r.jugement!.meca.C.suite_ok = false; }))).toEqual(['suite du candidat au juge final']);
    expect(rouges(seq((r) => { r.jugement!.meca.A.suite_ok = false; }))).toEqual([]);
    expect(crit(seq((r) => { r.jugement!.meca.C.attendu = 'en partie'; }), 'attendu au juge final')).toMatchObject({ valeur: '1 contre 2 (oui 2, en partie 1, non 0)', ok: false });
    expect(crit(seq((r) => { r.jugement!.meca.A.attendu = 'non'; r.jugement!.meca.C.attendu = 'en partie'; }), 'attendu au juge final')).toMatchObject({ ok: true });
  });
  it('questions inutiles du candidat = 0 ; une étape avec reponses.md les permet', () => {
    expect(crit(seq((r) => { r.etapes.C[1].mesure.questions = 1; }), 'questions inutiles')).toMatchObject({ valeur: '1', ok: false });
    expect(crit(seq((r) => { r.etapes.C[1].mesure.questions = 1; r.etapes.C[1].reponses = true; }), 'questions inutiles')).toMatchObject({ ok: true });
    expect(crit(seq((r) => { r.etapes.A[1].mesure.questions = 3; }), 'questions inutiles')).toMatchObject({ ok: true });
  });
  it('lecture : 100 % des pièces du candidat avant le code ; la référence est montrée, pas bloquante', () => {
    const lu = { ouvertes: [], manquantes: ['p1'], apres_ecriture: [], partielles: [] };
    expect(crit(seq((r) => { r.etapes.A[0].lecture = lu; }), 'pièces lues avant le code')).toMatchObject({ valeur: '2/2 (A : 1/2)', ok: true });
    expect(crit(seq((r) => { r.etapes.C[1].lecture = { ...lu, manquantes: [], apres_ecriture: ['p1'] }; }), 'pièces lues avant le code')).toMatchObject({ valeur: '1/2 (A : 2/2)', ok: false });
    expect(crit(seq((r) => { r.etapes.C[1].lecture = undefined; }), 'pièces lues avant le code')).toMatchObject({ ok: false });
    // lue en partie (offset, limit, pages) : ne compte pas (R30)
    expect(crit(seq((r) => { r.etapes.C[1].lecture = { ouvertes: ['p1'], manquantes: [], apres_ecriture: [], partielles: ['p1'] }; }), 'pièces lues avant le code'))
      .toMatchObject({ valeur: '1/2 (1 partiel) (A : 2/2)', ok: false });
    const sansPiece = { ouvertes: [], manquantes: [], apres_ecriture: [], partielles: [] };
    expect(crit(seq((r) => { for (const b of ['A', 'C']) for (const e of r.etapes[b]) e.lecture = sansPiece; }), 'pièces lues avant le code')).toMatchObject({ ok: true });
  });
  it('pente de duplication : dernière étape − étape 0, ≤ référence ; null = « non mesuré », jamais vert', () => {
    expect(crit(seq((r) => { r.etapes.C[1].maintenabilite = maint(2.5, 1); r.etapes.A[1].maintenabilite = maint(3, 1); }), 'pente de duplication')).toMatchObject({ ok: true });
    expect(crit(seq((r) => { r.etapes.C[1].maintenabilite = maint(3, 1); }), 'pente de duplication')).toMatchObject({ valeur: '+1 point contre +0 point', ok: false });
    expect(crit(seq((r) => { r.etapes.C[0].maintenabilite = maint(9, 1); }), 'pente de duplication')).toMatchObject({ ok: true }); // seule la dernière compte
    for (const f of [(r: ResultatSequence) => { r.base.A.maintenabilite = maint(null, 1); }, (r: ResultatSequence) => { r.etapes.C[1].maintenabilite = maint(null, 1); }])
      expect(crit(seq(f), 'pente de duplication')).toMatchObject({ valeur: 'non mesuré', ok: false, bloquant: true });
  });
  it('L876 : pentes égales à l\'arrondi et écart sous le bruit : vert ; écart au-dessus du bruit : rouge, valeurs affichées différentes', () => {
    const nom = 'pente de duplication';
    // cas réel aether-b68 du 26-11 : base 10.85, A finit à 10.78 (−0.07), le candidat à 10.79 (−0.06) ; l'ancien affichage disait « −0.1 contre −0.1 » et ROUGE
    const reel = seq((r) => { r.base.A.maintenabilite = maint(10.85, 54); r.base.C.maintenabilite = maint(10.85, 54); r.etapes.A[1].maintenabilite = maint(10.78, 54); r.etapes.C[1].maintenabilite = maint(10.79, 54); });
    expect(crit(reel, nom)).toMatchObject({ valeur: '-0.06 point contre -0.07 point', seuil: `≤ A + ${BRUIT_PENTE_DUPLICATION} point (bruit)`, ok: true });
    expect(rouges(reel)).toEqual([]);
    const ecart = (dc: number) => crit(seq((r) => { r.etapes.C[1].maintenabilite = maint(2 + dc, 1); }), nom);
    expect(ecart(BRUIT_PENTE_DUPLICATION)).toMatchObject({ ok: true }); // à la borne : vert
    const rouge = ecart(BRUIT_PENTE_DUPLICATION + 0.01);
    expect(rouge).toMatchObject({ valeur: '+0.11 point contre +0 point', ok: false });
    const [vc, vr] = rouge.valeur.split(' contre ');
    expect(vc).not.toBe(vr);
    // jamais un rouge dont l'écart affiché reste sous le bruit, quelle que soit l'erreur de la virgule flottante
    for (let i = 0; i <= 300; i++) {
      const x = crit(seq((r) => { r.etapes.C[1].maintenabilite = maint(2 + i / 1000, 1); }), nom);
      expect(x.ok).toBe(Number(x.valeur.split(' ')[0]) <= BRUIT_PENTE_DUPLICATION);
    }
  });
  it('pente des fichiers de plus de 400 lignes ≤ référence, sans tolérance (entiers)', () => {
    expect(crit(seq((r) => { r.etapes.C[1].maintenabilite = maint(2, 2); }), 'pente des fichiers > 400 lignes')).toMatchObject({ valeur: '+1 contre +0', seuil: '≤ A', ok: false });
    expect(crit(seq((r) => { r.etapes.C[1].maintenabilite = maint(2, 3); }), 'pente des fichiers > 400 lignes')).toMatchObject({ valeur: '+2 contre +0', ok: false });
    expect(crit(seq((r) => { r.base.C.maintenabilite = maint(2, 3); r.etapes.C[1].maintenabilite = maint(2, 3); }), 'pente des fichiers > 400 lignes')).toMatchObject({ ok: true });
  });
  it('temps total ≤ 1,5 × référence', () => {
    expect(crit(seq((r) => { r.etapes.C[0].mesure.duree_s = 200; }), 'temps total')).toMatchObject({ valeur: '300 s contre 200 s (étapes comptées : 1, 2 ; étapes de bruit (brief identique) : aucune)', ok: true });
    expect(crit(seq((r) => { r.etapes.C[0].mesure.duree_s = 201; }), 'temps total')).toMatchObject({ ok: false });
  });
  it('build du candidat ok à la dernière étape', () => {
    expect(rouges(seq((r) => { r.etapes.C[0].build_ok = false; }))).toEqual([]);
    expect(rouges(seq((r) => { r.etapes.C[1].build_ok = false; }))).toEqual(['build à la dernière étape']);
  });
  it('aucune fuite certaine, aucun bras en échec', () => {
    expect(rouges(seq((r) => { r.etapes.A[0].fuites = ['/secrets/x']; }))).toEqual(['aucune fuite']);
    expect(rouges(seq((r) => { r.etapes.C[1].fuites_a_verifier = ['/x']; }))).toEqual([]);
    expect(rouges(seq((r) => { r.etapes.A[1].mesure.echec = 'aucun commit'; }))).toEqual(['aucun bras en échec']);
  });
  it('tous les critères sont bloquants ; avec des sorties attendues, sauf les tests cachés cumulés (R35, R37)', () => {
    expect(v(seq()).criteres.filter((c) => !c.bloquant)).toEqual([]);
    expect(v(seq((r) => { r.sorties_attendues = 1; })).criteres.filter((c) => !c.bloquant).map((c) => c.nom)).toEqual(['tests cachés cumulés']);
  });
});

describe('rapport, historique et publication de la séquence', () => {
  it('le rapport : une ligne par étape côte à côte, les critères, lectures, questions, remplacés par bras', () => {
    const r = seq((x) => {
      x.etapes.C[0].regressions = { rouges: ['a'], disparus: ['b', 'c'] };
      x.etapes.C[0].lecture = { ouvertes: ['p1'], manquantes: [], apres_ecriture: [], partielles: ['p1'] };
      x.etapes.C[1].tests_affaiblis = { fichiers_supprimes: ['f.spec.ts'], tests_retires: ['g.spec.ts > t'], skip_only: [] };
      x.etapes.A[1].fuites_a_verifier = ['/x/runs/r'];
      x.etapes.C[1].mesure.questions_texte = ['Quel format ?'];
      x.jugement!.remplaces = ['a.spec.ts > t1', 'b.spec.ts > t2'];
      x.etapes.C[0].ecran_s = 428; x.etapes.A[0].ecran_s = 0; // L993 : étape 2 sans mesure (passage d'avant L993) : –
    });
    const md = rapportSequence(r, 'A', 'C', v(r), { date: '2026-11-08', empreinte: 'e1' });
    expect(md).toMatch(/^# Séquence aether-b68 2026-11-08 — C contre A — ROUGE/);
    expect(md).toContain('| Étape | Régressions A · C (rouges/disparus) | Affaiblis A · C | Nouveaux A · C | Lecture A · C | Build A · C | Duplication A · C | Fichiers > 400 A · C | Temps A · C | App + Playwright A · C |');
    expect(md).toContain('| 0 | – · – | – · – | – · – | – · – | ok · ok | 2 % · 2 % | 1 · 1 | – · – | – · – |');
    expect(md).toContain('| 1 | 0/0 · 1/2 | 0 · 0 | 1 · 1 | 1/1 · 1/1 partiel | ok · ok | 2 % · 2 % | 1 · 1 | 100 s · 100 s | 0 s · 428 s |');
    expect(md).toMatch(/\| 2 \| .* \| – · – \|\n/);
    expect(md).toContain('| 2 | 0/0 · 0/0 | 0 · 2 |');
    for (const c of v(r).criteres) expect(md).toContain(`| ${c.nom} |`);
    expect(md).toContain('## Lectures à vérifier\n\n- A étape 2 : /x/runs/r\n- C étape 1 : pièce lue en partie, p1');
    expect(md).toContain('## Questions posées\n\n- C étape 2 : Quel format ?');
    expect(md).toContain('## Tests remplacés (R28), non comptés pour A ni pour C\n\n- a.spec.ts > t1\n- b.spec.ts > t2');
    expect(md).toContain('## Tests affaiblis\n\n- C étape 2 : fichier supprimé f.spec.ts ; test retiré g.spec.ts > t');
    const nul = seq((x) => { x.etapes.C[1] = etape(2, { regressions: undefined, suite_en_erreur: 'boom', maintenabilite: maint(null, 1) }); });
    expect(rapportSequence(nul, 'A', 'C', v(nul), { date: 'd', empreinte: 'e' })).toContain('| 2 | 0/0 · ERREUR |');
    expect(md).not.toContain('## Sorties attendues');
    expect(md).toContain('Juge aveugle (deux ordres, R39) : préféré egal ; écran na ; défauts bloquants/majeurs/mineurs – · –');
    const ind = seq((x) => { Object.assign(x.jugement!, { prefere: 'indécis', defauts: { A: { bloquants: 0, majeurs: 2, mineurs: 1 }, C: { bloquants: 1, majeurs: 0, mineurs: 0 } },
      aveugle_ordres: [{ anonymat: { X: 'C', Y: 'A' }, prefere: 'C' }, { anonymat: { X: 'A', Y: 'C' }, prefere: 'A' }] }); });
    expect(rapportSequence(ind, 'A', 'C', v(ind), { date: 'd', empreinte: 'e' })).toContain('Juge aveugle (deux ordres, R39) : préféré indécis (C dans un ordre, A dans l\'autre) ; écran na ; défauts bloquants/majeurs/mineurs 0/2/1 · 1/0/0');
    expect(rapportSequence(seq((x) => { x.jugement = null; }), 'A', 'C', v(seq()), { date: 'd', empreinte: 'e' })).toContain('Juge aveugle : absent');
    const muet = seq((x) => { x.jugement = null; x.jugement_echec = 'juge mécanique : fichier absent ou JSON illisible ; sessions j1, j2'; }); // L1098 : la raison suit « absent »
    expect(rapportSequence(muet, 'A', 'C', v(muet), { date: 'd', empreinte: 'e' })).toContain('\nJuge aveugle : absent (juge mécanique : fichier absent ou JSON illisible ; sessions j1, j2)\n');
    expect(rapportSequence(seq((x) => { x.jugement = null; }), 'A', 'C', v(seq()), { date: 'd', empreinte: 'e' })).toContain('\nJuge aveugle : absent\n');
    const so = seq((x) => { x.sorties_attendues = 2; x.jugement!.meca.A.sorties = [{ i: 1, k: 1, sortie: 'légende D/A', verdict: 'oui', preuve: 'p' }, { i: 2, k: 2, sortie: 'cartouche', verdict: 'incertain', preuve: 'app non lancée' }];
      x.jugement!.meca.C.sorties = [{ i: 1, k: 1, sortie: 'légende D/A', verdict: 'non', preuve: 'captures-X/l.png : L/H' }, { i: 2, k: 2, sortie: 'cartouche', verdict: 'oui', preuve: 'p' }]; x.jugement!.meca.C.caches_passes = 0; x.jugement!.temoins = temoinsTenus(2); });
    const mso = rapportSequence(so, 'A', 'C', v(so), { date: 'd', empreinte: 'e' });
    expect(mso).toContain('## Sorties attendues non vérifiées (non, incertain)\n\n- A étape 2 : incertain — cartouche (app non lancée)\n- C étape 1 : non — légende D/A (captures-X/l.png : L/H)');
    expect(mso).toContain('| tests cachés cumulés | 0 contre 10 | ≥ A | en dessous (indicatif) |'); // m1 : non bloquant, jamais « ROUGE »
    expect(mso).toContain('| sorties attendues vérifiées | non mesuré : A étape 2 : cartouche | ≥ A | **ROUGE** |');
  });
  it('ligne d\'historique type sequence, avec candidat, référence, modèle et empreinte', () => {
    const h = JSON.parse(ligneSequence(v(seq()), { date: 'd', empreinte: 'e1', candidat: 'C', reference: 'A', modele_candidat: 'opus', sequence: 'aether-b68', run: 'r1', repetition: 2 }));
    expect(h).toMatchObject({ type: 'sequence', sequence: 'aether-b68', run: 'r1', repetition: 2, candidat: 'C', reference: 'A', modele_candidat: 'opus', empreinte: 'e1', bancs: ['aether-b68'], hebdo: false, vert: true, rouges: [] });
  });
  it('conclureSequence écrit le rapport, le JSON et la ligne d\'historique', () => {
    const racine = dossierTemp('seq-v-');
    const vv = conclureSequence(racine, seq(), 'A', 'C', { maintenant: new Date('2026-11-08T10:00:00Z'), empreinte: 'e1', modele_candidat: 'opus', repetition: 2 });
    expect(vv.vert).toBe(true);
    expect(readFileSync(join(racine, 'rapports', 'r1-aether-b68-r2.md'), 'utf8')).toMatch(/— VERT/);
    expect(JSON.parse(readFileSync(join(racine, 'rapports', 'r1-aether-b68-r2.json'), 'utf8')).verdict.vert).toBe(true);
    expect(JSON.parse(readFileSync(join(racine, 'historique.jsonl'), 'utf8').trim())).toMatchObject({ type: 'sequence', sequence: 'aether-b68', run: 'r1', repetition: 2, vert: true });
  });
  it('revue L1089 (second avis) : la ligne d\'historique garde la solution de référence des témoins (la garde la compare) ; sans référence, pas de champ', () => {
    const lignes = (r: ResultatSequence) => { const d = dossierTemp('seq-v-'); conclureSequence(d, r, 'A', 'C', { maintenant: new Date('2026-11-08T10:00:00Z'), empreinte: 'e1', modele_candidat: 'opus' });
      return JSON.parse(readFileSync(join(d, 'historique.jsonl'), 'utf8').trim()) as Record<string, unknown>; };
    const [x, y] = ['a'.repeat(40), 'b'.repeat(40)];
    expect(lignes(seq((r) => { r.reference = x; }))).toMatchObject({ sequence: 'aether-b68', run: 'r1', reference: 'A', solution: x });
    expect(lignes(seq((r) => { r.reference = y; })).solution).toBe(y); // deux solutions, deux lignes différentes
    expect(lignes(seq())).not.toHaveProperty('solution');
  });

  const now = new Date('2026-11-09T08:00:00Z'); const modeles = { C: 'opus', A: 'opus' };
  const court = (o: Record<string, unknown> = {}) => JSON.stringify({ date: '2026-11-07T10:00:00Z', empreinte: 'e1', candidat: 'C', reference: 'A', modele_candidat: 'opus',
    bancs: ['1-a', '3-b', '7-c'], hebdo: true, frais: 0, vert: true, rouges: [], ...o });
  const sequence = (o: Record<string, unknown> = {}) => court({ type: 'sequence', sequence: 'aether-b68', run: 'run1', repetition: 1, repetitions: 1, bancs: ['aether-b68'], hebdo: false, ...o });
  const ok = (h: string[], m: Record<string, string> = modeles) => statut(h, now, 'e1', m).publication_ok;
  it('publication : court ET séquence verts, même candidat, même modèle', () => {
    expect(ok([court(), sequence()])).toBe(true);
    expect(ok([sequence(), court()])).toBe(true);
  });
  it('publication refusée avec seulement un court vert, ou seulement une séquence verte', () => {
    expect(ok([court()])).toBe(false);
    expect(ok([sequence()])).toBe(false);
    expect(ok([court({ vert: false }), sequence()])).toBe(false);
  });
  it('publication refusée : dernière séquence rouge, autre candidat, autre modèle, A contre A, autre empreinte', () => {
    expect(ok([court(), sequence(), sequence({ vert: false })])).toBe(false);
    expect(ok([court(), sequence({ candidat: 'D' })], { ...modeles, D: 'opus' })).toBe(false);
    expect(ok([court(), sequence({ modele_candidat: 'fable' })])).toBe(false);
    expect(ok([court(), sequence({ candidat: 'A' })])).toBe(false);
    expect(ok([court(), sequence({ empreinte: 'e2' })])).toBe(false);
    expect(ok([court(), sequence({ reference: undefined })])).toBe(false);
  });
  it('R30 : chaque id de séquence, toutes les lignes de son dernier run (répétitions) et celles qui suivent, vertes', () => {
    const triviale = sequence({ sequence: 'triviale', bancs: ['triviale'], run: 'run2' });
    expect(ok([court(), sequence({ vert: false }), triviale])).toBe(false); // une triviale verte ne débloque pas la principale rouge
    expect(ok([court(), sequence(), triviale])).toBe(true);
    expect(ok([court(), sequence({ run: 'run2', repetitions: 2 }), sequence({ run: 'run2', repetition: 2, repetitions: 2, vert: false })])).toBe(false);
    expect(ok([court(), sequence({ run: 'run2', repetitions: 2, vert: false }), sequence({ run: 'run2', repetition: 2, repetitions: 2 })])).toBe(false);
    expect(ok([court(), sequence({ vert: false }), sequence({ run: 'run2', repetitions: 2 }), sequence({ run: 'run2', repetition: 2, repetitions: 2 })])).toBe(true); // rouge d'un run plus ancien
    expect(ok([court(), sequence({ run: undefined })])).toBe(false);
  });
  it('répétitions : un run sans ses N lignes (tué), N inconnu ou lignes mêlées refuse la publication', () => {
    const r = (o: Record<string, unknown>) => sequence({ run: 'run2', repetitions: 2, ...o });
    expect(ok([court(), r({}), r({ repetition: 2 })])).toBe(true);
    expect(ok([court(), r({})])).toBe(false); // répétition 2 jamais écrite
    expect(ok([court(), r({ repetition: 2 })])).toBe(false); // répétition 1 absente
    expect(ok([court(), r({}), r({})])).toBe(false); // deux fois la 1
    expect(ok([court(), r({ repetitions: undefined })])).toBe(false); // ancienne ligne sans N
    expect(ok([court(), r({}), r({ repetition: 3 })])).toBe(false);
  });
  it('statut saute les lignes illisibles ou sans date valide ; dernier dit « séquence »', () => {
    const s = statut(['pas du json', '{"vert":true}', JSON.stringify({ date: 'hier', vert: true }), court(), sequence()], now, 'e1', modeles);
    expect(s.publication_ok).toBe(true);
    expect(s.dernier).toBe('2026-11-07T10:00:00Z séquence vert (e1)');
  });
  it('une séquence ne compte ni comme court, ni comme rouge d\'un court ; un éclair rouge après le court bloque toujours', () => {
    expect(ok([court(), sequence({ vert: false }), sequence({ run: 'run2' })])).toBe(true);
    expect(ok([court(), sequence(), court({ bancs: ['1-a'], eclair_ok: false })])).toBe(false);
  });
});
