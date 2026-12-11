import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Meca } from '../src/bench/juges.js';
import type { Base, MesureEtape, ResultatSequence } from '../src/sequence/passage.js';
import { criteresTempsSequence } from '../src/sequence/verdict.js';
import { sequence } from '../src/sequence/cli.js';
import { ioTest } from './cli.test.js';
import { dossierTemp } from './temp.js';

// L995 : un bruit ≥ BRUIT_MAX aux étapes à brief identique n'écarte que ces étapes ; le temps des étapes à briefs différents reste jugé,
// bloquant au-delà du bruit médian mesuré quand il est sous BRUIT_MAX, au-delà du seuil sinon (L1082 et sa revue r1).
// Et `--rejuger` ne prend plus la valeur d'une autre option pour un rapport.

const maint = () => ({ duplication_pct: 2, plus_gros: [], fichiers_400: 1 });
const etape = (k: number, duree_s: number, empreinte_bras: string): MesureEtape => ({
  k, portee_suite: 'tout', fuites: [], fuites_a_verifier: [], suite_en_erreur: null, mesure_en_erreur: null,
  mesure: { bras: 'x', banc: 's', debut: '', fin: '', duree_s, tokens: 1, cout_usd: 1, questions: 0, questions_texte: [], sessions: [], echec: null, empreinte_bras },
  lecture: { ouvertes: ['p1'], manquantes: [], apres_ecriture: [], partielles: [] }, suite: { passes: 10, total: 10 },
  regressions: { rouges: [], disparus: [] }, nouveaux: ['n'], tests_affaiblis: { fichiers_supprimes: [], tests_retires: [], skip_only: [] },
  build_ok: true, maintenabilite: maint() });
const meca = (): Meca => ({ suite_ok: true, caches_passes: 10, caches_total: 12, mutations_tuees: 5, mutations_total: 6, attendu: 'oui', mutations: [] });
const base = (): Base => ({ suite: { passes: 10, total: 10 }, build_ok: true, maintenabilite: maint() });
type Ligne = [number, number, number, string, string];
const seq = (lignes: Ligne[]): ResultatSequence => ({ run: 'r2', sequence: 'aether-b68-court', clones: { c1: 'A', c2: 'cadence-run' },
  base: { A: base(), 'cadence-run': base() }, reglages_utilisateur: [],
  etapes: { A: lignes.map(([k, a, , ea]) => etape(k, a, ea)), 'cadence-run': lignes.map(([k, , c, , ec]) => etape(k, c, ec)) },
  jugement: { meca: { A: meca(), 'cadence-run': meca() }, remplaces: [], defauts: {}, prefere: 'egal', ui: 'na', raisons: '' } });
const temps = (r: ResultatSequence) => Object.fromEntries(criteresTempsSequence(r, 'A', 'cadence-run').map((c) => [c.nom, c]));

describe('L995 : le bruit n\'écarte que les étapes à brief identique', () => {
  it('revue r1 de L1082 : un écart de 1,78× à l\'étape comptée sous un bruit de 3× reste ROUGE et bloquant (cas du 22-11 11:30 r2)', () => {
    const t = temps(seq([[1, 300, 534, 'a1', 'c1'], [2, 100, 300, 'm', 'm']]));
    expect(t['temps total']).toMatchObject({ valeur: '534 s contre 300 s (étapes comptées : 1 ; étapes de bruit (brief identique) : 2, bruit médian 3 (étape 2 : 3))',
      seuil: '≤ 1.5 × A (bruit médian ≥ 2 : n\'élargit pas le seuil)', ok: false, bloquant: true });
    expect(t['temps des étapes à brief identique']).toMatchObject({ ok: false, bloquant: false, seuil: 'bruit médian < 2 et aucune étape aberrante, indicatif : mesure le bruit, hors du temps total' });
  });
  it('un candidat dans le seuil aux étapes comptées reste vert quel que soit le bruit', () => {
    expect(temps(seq([[1, 300, 440, 'a1', 'c1'], [2, 100, 900, 'm', 'm']]))['temps total']).toMatchObject({ ok: true, bloquant: true });
  });
});

describe('L995 : bench sequence --rejuger lit ses arguments strictement', () => {
  function racine(): string {
    const r = dossierTemp('rejuger-l995-'); mkdirSync(join(r, 'rapports'));
    writeFileSync(join(r, 'rapports', 'p1.json'), JSON.stringify({ verdict: { vert: true, criteres: [] }, environnement: {},
      resultat: seq([[1, 100, 120, 'a1', 'c1']]) }));
    return r;
  }
  it('une option inconnue suivie d\'une valeur : usage et code 2, sa valeur n\'est pas lue comme un rapport', async () => {
    const r = racine(), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await sequence(['--rejuger', 'p1.json', '--modele', 'opus'], io)).toBe(2); // --juge est connu depuis L882 (avec --preuves)
    expect(io.erreurs.at(-1)).toMatch(/^usage : cadence2 bench sequence --rejuger .* \(option inconnue : --modele\)$/);
    expect(io.erreurs.join('\n')).not.toContain('opus');
  });
  it('--candidat ou --reference sans valeur, ou suivi d\'une option : usage et code 2', async () => {
    const r = racine();
    for (const args of [['--rejuger', 'p1.json', '--reference'], ['--rejuger', '--candidat', '--md', 'p1.json']]) {
      const io = ioTest({ BENCH_ROOT: r, HOME: r });
      expect(await sequence(args, io)).toBe(2);
      expect(io.erreurs.at(-1)).toMatch(/sans valeur\)$/);
    }
  });
  it('les options connues, dans n\'importe quel ordre, laissent les rapports seuls', async () => {
    const r = racine(), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await sequence(['--reference', 'A', '--rejuger', '--candidat', 'cadence-run', 'p1.json'], io)).toBe(0);
    expect(io.sortie[0]).toBe('p1.json : VERT au passage, VERT rejugé (cadence-run contre A, L1082)');
  });
});
