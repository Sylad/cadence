// L976 (D-52) : revue de code proportionnée à la taille du lot. Un petit lot — moins de review.smallLines lignes (100 par défaut) hors tests et fichiers
// générés, aucun écran, rien sous review.fullPaths — se relit sur Sonnet ; sinon Opus. Bords : 99/100 lignes, lot visible, un fichier sous un chemin
// sensible, fichiers générés et tests hors du compte, et la clé mal formée.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ligneRevue, lireRevue, revueConseillee } from '../scripts/revue-conseillee.mjs';
import { tourReviewLines } from '../src/review-advice.js';
import { validateConfig } from '../src/config-set.js';
import { tourRow } from '../src/lead.js';
import { tempDir } from './helpers.js';

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
const lignes = (n: number, mot = 'x') => Array.from({ length: n }, (_, i) => `${mot}${i}`).join('\n') + (n ? '\n' : '');
const PLAN = (champs = '') => `version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: T\n    status: doing\n${champs}`;

/** Un dépôt avec un plan et un cadence.yaml ; `commit` écrit des fichiers et rend le sha du commit. */
function depot(o: { plan?: string; yaml?: string } = {}) {
  const d = tempDir();
  git(d, 'init', '-q', '-b', 'main');
  mkdirSync(join(d, '.cadence'));
  writeFileSync(join(d, '.cadence/raf.yaml'), o.plan ?? PLAN());
  writeFileSync(join(d, 'cadence.yaml'), o.yaml ?? 'docs: {}\n');
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'init');
  const commit = (fichiers: Record<string, string>, msg = 'feat(L1): x') => {
    for (const [f, t] of Object.entries(fichiers)) { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), t); }
    git(d, 'add', '-A'); git(d, 'commit', '-qm', msg);
    return git(d, 'rev-parse', 'HEAD');
  };
  return { d, commit };
}

describe('L976 : revue conseillée selon la taille du lot', () => {
  it('99 lignes : sonnet ; 100 lignes : opus (le seuil compte, ajoutées et retirées)', () => {
    const a = depot();
    const s99 = a.commit({ 'src/a.ts': lignes(99) });
    expect(revueConseillee(a.d, { lot: 'L1', commits: [s99] })).toMatchObject({ modele: 'sonnet', lignes: 99, raison: '99 lignes, pas d\'écran' });
    const s1 = a.commit({ 'src/b.ts': lignes(1) });
    const r = revueConseillee(a.d, { lot: 'L1', commits: [s99, s1] })!;
    expect(r).toMatchObject({ modele: 'opus', lignes: 100, raison: '100 lignes (seuil 100)' });
    expect(ligneRevue(r)).toBe('revue conseillée : opus — 100 lignes (seuil 100)');
    // une ligne retirée compte autant qu'une ajoutée : 99 retirées + 1 ajoutée
    const b = depot(); const base = b.commit({ 'src/a.ts': lignes(99) }, 'init a');
    expect(base).toBeTruthy();
    const mod = b.commit({ 'src/a.ts': '', 'src/c.ts': 'y\n' });
    expect(revueConseillee(b.d, { lot: 'L1', commits: [mod] })).toMatchObject({ modele: 'opus', lignes: 100 });
  });

  it('un lot visible (visible: true, ou screen) part sur opus même petit', () => {
    for (const champ of ['    visible: true\n', '    screen: page\n']) {
      const a = depot({ plan: PLAN(champ) });
      const s = a.commit({ 'src/a.ts': lignes(3) });
      expect(revueConseillee(a.d, { lot: 'L1', commits: [s] })).toMatchObject({ modele: 'opus', visible: true, raison: 'lot visible' });
    }
    // `visible` donné par l'appelant (cadence run l'a lu au lancement) prime sur le plan
    const b = depot({ plan: PLAN('    visible: true\n') });
    expect(revueConseillee(b.d, { lot: 'L1', commits: [b.commit({ 'src/a.ts': 'x\n' })], visible: false })?.modele).toBe('sonnet');
  });

  it('un fichier sous review.fullPaths part sur opus ; un test sous ce chemin ne compte pas', () => {
    const a = depot({ yaml: 'review:\n  fullPaths: [v2/]\n' });
    const s = a.commit({ 'v2/src/run/run.ts': 'x\n', 'src/a.ts': 'y\n' });
    expect(revueConseillee(a.d, { lot: 'L1', commits: [s] })).toMatchObject({ modele: 'opus', lignes: 2, sensibles: ['v2/src/run/run.ts'], raison: 'touche v2/src/run/run.ts (review.fullPaths)' });
    const t = a.commit({ 'v2/test/run.test.ts': lignes(5) });
    expect(revueConseillee(a.d, { lot: 'L1', commits: [t] })).toMatchObject({ modele: 'sonnet', lignes: 0, sensibles: [] });
    // sans la clé, aucun chemin n'est sensible : rien de propre à un dépôt
    const b = depot();
    expect(revueConseillee(b.d, { lot: 'L1', commits: [b.commit({ 'v2/src/x.ts': 'x\n' })] })?.modele).toBe('sonnet');
    // « v2/ » ne prend pas « v2bis/ »
    expect(revueConseillee(a.d, { lot: 'L1', commits: [a.commit({ 'v2bis/x.ts': 'x\n' })] })?.modele).toBe('sonnet');
  });

  it('les tests et les fichiers générés (plan, .cadence/, plan.generated, changelog.d/) sont hors du compte', () => {
    const a = depot({ yaml: 'plan:\n  path: gestion/plan.yaml\n  generated: [frontend/public/plan-data]\n' });
    const s = a.commit({
      'src/a.ts': lignes(10), 'test/a.test.ts': lignes(200), 'src/b.spec.tsx': lignes(200), 'tests/test_x.py': lignes(200),
      'gestion/plan.yaml': lignes(200), '.cadence/raf.yaml': lignes(200), '.cadence/demandes/D-1.json': lignes(200),
      'frontend/public/plan-data/plan.json': lignes(200), 'changelog.d/L1.md': lignes(200),
    });
    expect(revueConseillee(a.d, { lot: 'L1', commits: [s] })).toMatchObject({ modele: 'sonnet', lignes: 10 });
    // un fichier voisin d'un chemin généré compte, lui
    const t = a.commit({ 'frontend/public/plan-data2/x.json': lignes(95) });
    expect(revueConseillee(a.d, { lot: 'L1', commits: [s, t] })).toMatchObject({ modele: 'opus', lignes: 105 });
  });

  it('seuil réglable (review.smallLines) ; plusieurs raisons à la fois', () => {
    const a = depot({ plan: PLAN('    visible: true\n'), yaml: 'review: { smallLines: 20, fullPaths: [core] }\n' });
    const s = a.commit({ 'core/a.ts': lignes(15), 'core/b.ts': lignes(5), 'src/c.ts': lignes(1) });
    expect(revueConseillee(a.d, { lot: 'L1', commits: [s] })?.raison).toBe('21 lignes (seuil 20), lot visible, touche core/a.ts et 1 autre (review.fullPaths)');
  });

  it('git illisible : null (jamais un conseil inventé)', () => {
    const a = depot();
    expect(revueConseillee(a.d, { lot: 'L1', commits: ['0'.repeat(40)] })).toBeNull();
  });

  it('lireRevue : défauts, et une clé mal formée nomme le fichier et la clé ; validateConfig la refuse', () => {
    expect(lireRevue(undefined, 'cadence.yaml')).toEqual({ smallLines: 100, fullPaths: [] });
    expect(lireRevue({ fullPaths: ['./v2/'] }, 'cadence.yaml')).toEqual({ smallLines: 100, fullPaths: ['v2'] });
    expect(() => lireRevue({ seuil: 3 }, 'c.yaml')).toThrow('c.yaml : review.seuil inconnu (attendu : smallLines, fullPaths)');
    expect(() => lireRevue({ smallLines: 0 }, 'c.yaml')).toThrow('review.smallLines : entier ≥ 1 attendu');
    expect(() => lireRevue({ smallLines: 1.5 }, 'c.yaml')).toThrow('review.smallLines');
    expect(() => lireRevue({ fullPaths: 'v2' }, 'c.yaml')).toThrow('review.fullPaths : liste');
    expect(() => lireRevue({ fullPaths: ['../x'] }, 'c.yaml')).toThrow('hors du dépôt');
    expect(() => lireRevue({ fullPaths: ['.'] }, 'c.yaml')).toThrow('hors du dépôt');
    expect(() => lireRevue([], 'c.yaml')).toThrow('review doit être un objet');
    const a = depot({ yaml: 'review: { smallLines: -1 }\n' });
    expect(() => validateConfig(join(a.d, 'cadence.yaml'), a.d)).toThrow('review.smallLines');
  });

  it('le tour : une ligne par lot en attente de revue, avec le conseil', () => {
    const advice = { modele: 'sonnet' as const, raison: '42 lignes, pas d\'écran', lignes: 42, visible: false, sensibles: [] };
    expect(tourReviewLines([{ project: 'cadence', reviewAdvice: [{ lot: 'L976', commits: 3, advice }] }, { project: 'autre' }]))
      .toEqual(['revue en attente · cadence:L976 (3 commits) · revue conseillée : sonnet — 42 lignes, pas d\'écran']);
  });

  it('tourRow : un lot en cours dont des commits attendent la revue porte son conseil ; relu jusqu\'à sa tête, plus rien', () => {
    const a = depot({ plan: PLAN() });
    const sha = a.commit({ 'src/a.ts': lignes(42) }, 'feat(L1): quarante-deux lignes');
    const row = tourRow(a.d, '2026-11-30');
    expect(row.error).toBeUndefined();
    expect(row.reviewAdvice).toEqual([{ lot: 'L1', commits: 1, advice: expect.objectContaining({ modele: 'sonnet', raison: '42 lignes, pas d\'écran' }) }]);
    writeFileSync(join(a.d, '.cadence/raf.yaml'), `${PLAN()}    review: { date: 2026-11-30, verdict: conforme, commit: ${sha} }\n`);
    git(a.d, 'add', '-A'); git(a.d, 'commit', '-qm', 'plan: L1 revue');
    expect(tourRow(a.d, '2026-11-30').reviewAdvice).toBeUndefined();
    // un correctif après le commit relu : seul lui est mesuré
    a.commit({ 'src/b.ts': lignes(3) }, 'fix(L1): correctif');
    expect(tourRow(a.d, '2026-11-30').reviewAdvice).toEqual([{ lot: 'L1', commits: 1, advice: expect.objectContaining({ lignes: 3 }) }]);
  });
});
