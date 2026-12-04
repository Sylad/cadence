// L976 (D-52) : revue de code proportionnée à la taille du lot. Un petit lot — moins de review.smallLines lignes (100 par défaut) hors tests et fichiers
// générés, aucun écran, rien sous review.fullPaths — se relit sur Sonnet ; sinon Opus. Bords : 99/100 lignes, lot visible, un fichier sous un chemin
// sensible, fichiers générés et tests hors du compte, et la clé mal formée. Revue r1 : diff NET du lot (un correctif qui réécrit le feat, un git mv pur),
// fichiers du plan par planSideAt (plan.onWrite.files compris), une seule fonction pour le tour et la fin du run (lotReviewAdvice).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diffNet, ligneRevue, lireRevue, revueConseillee } from '../scripts/revue-conseillee.mjs';
import { lotReviewAdvice, reviewAdviceLine, tourReviewLines } from '../src/review/review-advice.js';
import { planLoader } from '../src/plan/plan-config.js';
import { validateConfig } from '../src/config/config-set.js';
import { tourRow } from '../src/lead/lead.js';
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
/** Le conseil du lot L1 du dépôt `d`, par la fonction unique du tour et de la fin du run (ses commits non revus). */
const conseil = (d: string, lot = 'L1') => lotReviewAdvice(planLoader(d)(), d, lot)?.advice;

describe('L976 : revue conseillée selon la taille du lot', () => {
  it('99 lignes : sonnet ; 100 lignes : opus (le seuil compte, ajoutées et retirées)', () => {
    const a = depot();
    a.commit({ 'src/a.ts': lignes(99) });
    expect(conseil(a.d)).toMatchObject({ modele: 'sonnet', lignes: 99, raison: '99 lignes, pas d\'écran' });
    a.commit({ 'src/b.ts': lignes(1) });
    const r = conseil(a.d)!;
    expect(r).toMatchObject({ modele: 'opus', lignes: 100, raison: '100 lignes (seuil 100)' });
    expect(ligneRevue(r)).toBe('revue conseillée : opus — 100 lignes (seuil 100)');
    // une ligne retirée compte autant qu'une ajoutée : 99 retirées + 1 ajoutée (le commit de base ne cite pas le lot)
    const b = depot(); b.commit({ 'src/a.ts': lignes(99) }, 'init a');
    b.commit({ 'src/a.ts': '', 'src/c.ts': 'y\n' });
    expect(conseil(b.d)).toMatchObject({ modele: 'opus', lignes: 100 });
  });

  it('un lot visible (visible: true, ou screen) part sur opus même petit', () => {
    for (const champ of ['    visible: true\n', '    visible: true\n    screen: page\n']) {
      const a = depot({ plan: PLAN(champ) });
      a.commit({ 'src/a.ts': lignes(3) });
      expect(conseil(a.d)).toMatchObject({ modele: 'opus', visible: true, raison: 'lot visible' });
    }
    // la formule seule : `visible` vient de l'appelant
    const b = depot();
    expect(revueConseillee(b.d, { commits: [b.commit({ 'src/a.ts': 'x\n' })], visible: false })?.modele).toBe('sonnet');
  });

  it('un fichier sous review.fullPaths part sur opus ; un test sous ce chemin ne compte pas', () => {
    const a = depot({ yaml: 'review:\n  fullPaths: [v2/]\n' });
    const s = a.commit({ 'v2/src/run/run.ts': 'x\n', 'src/a.ts': 'y\n' });
    expect(revueConseillee(a.d, { commits: [s], visible: false })).toMatchObject({ modele: 'opus', lignes: 2, sensibles: ['v2/src/run/run.ts'], raison: 'touche v2/src/run/run.ts (review.fullPaths)' });
    const t = a.commit({ 'v2/test/run.test.ts': lignes(5) });
    expect(revueConseillee(a.d, { commits: [t], visible: false })).toMatchObject({ modele: 'sonnet', lignes: 0, sensibles: [] });
    // sans la clé, aucun chemin n'est sensible : rien de propre à un dépôt
    const b = depot();
    expect(revueConseillee(b.d, { commits: [b.commit({ 'v2/src/x.ts': 'x\n' })], visible: false })?.modele).toBe('sonnet');
    // « v2/ » ne prend pas « v2bis/ »
    expect(revueConseillee(a.d, { commits: [a.commit({ 'v2bis/x.ts': 'x\n' })], visible: false })?.modele).toBe('sonnet');
  });

  it('les tests, changelog.d/ et les fichiers du plan (plan, .cadence/, plan.onWrite.files, plan.generated) sont hors du compte', () => {
    const yaml = 'plan:\n  path: gestion/plan.yaml\n  generated: [frontend/public/plan-data]\n  onWrite:\n    command: "true"\n    files: [frontend/public/nouveautes.json]\n';
    const a = depot({ yaml });
    mkdirSync(join(a.d, 'gestion')); writeFileSync(join(a.d, 'gestion/plan.yaml'), PLAN()); git(a.d, 'add', '-A'); git(a.d, 'commit', '-qm', 'plan déplacé');
    a.commit({
      'src/a.ts': lignes(10), 'test/a.test.ts': lignes(200), 'src/b.spec.tsx': lignes(200), 'tests/test_x.py': lignes(200),
      '.cadence/raf.yaml': lignes(200), '.cadence/demandes/D-1.json': lignes(200),
      'frontend/public/plan-data/plan.json': lignes(200), 'frontend/public/nouveautes.json': lignes(200), 'changelog.d/L1.md': lignes(200),
    });
    // revue r1 (m3) : plan.onWrite.files, lu par planSideAt comme pour la porte de push, ne compte plus
    expect(conseil(a.d)).toMatchObject({ modele: 'sonnet', lignes: 10 });
    // un fichier voisin d'un chemin généré compte, lui
    a.commit({ 'frontend/public/plan-data2/x.json': lignes(95) });
    expect(conseil(a.d)).toMatchObject({ modele: 'opus', lignes: 105 });
  });

  it('diff NET (revue r1, M1) : un correctif qui réécrit les lignes du feat les compte une fois ; un git mv pur vaut 0 ligne', () => {
    const a = depot();
    a.commit({ 'src/a.ts': lignes(60) }, 'feat(L1): soixante lignes');
    a.commit({ 'src/a.ts': lignes(60, 'y') }, 'fix(L1): les mêmes lignes réécrites');
    // somme des commits : 60 + 120 = 180 (opus) ; diff net de la base du lot à son dernier commit : 60 lignes ajoutées
    expect(conseil(a.d)).toMatchObject({ modele: 'sonnet', lignes: 60 });
    const b = depot();
    b.commit({ 'src/vieux.ts': lignes(80) }, 'init : quatre-vingts lignes');
    git(b.d, 'mv', 'src/vieux.ts', 'src/neuf.ts'); git(b.d, 'commit', '-qm', 'refactor(L1): renomme');
    expect(diffNet(b.d, [git(b.d, 'rev-parse', 'HEAD')])).toEqual([{ avant: 'src/vieux.ts', fichier: 'src/neuf.ts', lignes: 0 }]);
    // somme des git show --no-renames : 160 lignes (opus) ; net : 0
    expect(conseil(b.d)).toMatchObject({ modele: 'sonnet', lignes: 0 });
    // un renommage reste sensible si l'un de ses deux chemins est sous review.fullPaths
    const c = depot({ yaml: 'review:\n  fullPaths: [v2/]\n' });
    c.commit({ 'v2/a.ts': lignes(5), 'src/garde.ts': 'x\n' }, 'init');
    git(c.d, 'mv', 'v2/a.ts', 'src/a.ts'); git(c.d, 'commit', '-qm', 'refactor(L1): sort de v2');
    expect(conseil(c.d)).toMatchObject({ modele: 'opus', lignes: 0, sensibles: ['v2/a.ts'] });
    // un commit d'un autre lot glissé entre ceux du lot, sur d'autres fichiers, ne compte pas
    const d = depot();
    d.commit({ 'src/a.ts': lignes(10) }, 'feat(L1): a');
    d.commit({ 'src/autre.ts': lignes(500) }, 'feat(L2): autre lot');
    d.commit({ 'src/b.ts': lignes(5) }, 'fix(L1): b');
    expect(conseil(d.d)).toMatchObject({ lignes: 15 });
    // le premier commit du lot est la racine du dépôt : la base est l'arbre vide
    const e = tempDir();
    git(e, 'init', '-q', '-b', 'main'); writeFileSync(join(e, 'a.ts'), lignes(7)); git(e, 'add', '-A'); git(e, 'commit', '-qm', 'feat(L1): racine');
    expect(diffNet(e, [git(e, 'rev-parse', 'HEAD')])).toEqual([{ fichier: 'a.ts', lignes: 7 }]);
  });

  it('seuil réglable (review.smallLines) ; plusieurs raisons à la fois', () => {
    const a = depot({ plan: PLAN('    visible: true\n'), yaml: 'review: { smallLines: 20, fullPaths: [core] }\n' });
    a.commit({ 'core/a.ts': lignes(15), 'core/b.ts': lignes(5), 'src/c.ts': lignes(1) });
    expect(conseil(a.d)?.raison).toBe('21 lignes (seuil 20), lot visible, touche core/a.ts et 1 autre (review.fullPaths)');
  });

  it('git illisible : null (jamais un conseil inventé)', () => {
    const a = depot();
    expect(revueConseillee(a.d, { commits: ['0'.repeat(40)], visible: false })).toBeNull();
  });

  it('lireRevue : défauts, et une clé mal formée nomme le fichier et la clé ; validateConfig la refuse', () => {
    expect(lireRevue(undefined, 'cadence.yaml')).toEqual({ smallLines: 100, fullPaths: [] });
    expect(lireRevue({ fullPaths: ['./v2/'] }, 'cadence.yaml')).toEqual({ smallLines: 100, fullPaths: ['v2'] });
    expect(() => lireRevue({ seuil: 3 }, 'c.yaml')).toThrow('c.yaml : review.seuil inconnu (attendu : smallLines, fullPaths, second)');
    expect(() => lireRevue({ smallLines: 0 }, 'c.yaml')).toThrow('review.smallLines : entier ≥ 1 attendu');
    expect(() => lireRevue({ smallLines: 1.5 }, 'c.yaml')).toThrow('review.smallLines');
    expect(() => lireRevue({ fullPaths: 'v2' }, 'c.yaml')).toThrow('review.fullPaths : liste');
    expect(() => lireRevue({ fullPaths: ['../x'] }, 'c.yaml')).toThrow('hors du dépôt');
    expect(() => lireRevue({ fullPaths: ['.'] }, 'c.yaml')).toThrow('hors du dépôt');
    expect(() => lireRevue([], 'c.yaml')).toThrow('review doit être un objet');
    const a = depot({ yaml: 'review: { smallLines: -1 }\n' });
    expect(() => validateConfig(join(a.d, 'cadence.yaml'), a.d)).toThrow('review.smallLines');
  });

  it('le tour : une ligne par lot en attente de revue, avec le conseil ; raf commits --revue : la même, avec le nombre de commits non revus', () => {
    const advice = { modele: 'sonnet' as const, raison: '42 lignes, pas d\'écran', lignes: 42, visible: false, sensibles: [] };
    expect(tourReviewLines([{ project: 'cadence', reviewAdvice: [{ lot: 'L976', commits: 3, advice }] }, { project: 'autre' }]))
      .toEqual(['revue en attente · cadence:L976 (3 commits) · revue conseillée : sonnet — 42 lignes, pas d\'écran']);
    expect(reviewAdviceLine({ lot: 'L976', commits: 1, advice })).toBe('revue conseillée : sonnet — 42 lignes, pas d\'écran (1 commit non revu)');
    expect(reviewAdviceLine({ lot: 'L976', commits: 3, advice })).toBe('revue conseillée : sonnet — 42 lignes, pas d\'écran (3 commits non revus)');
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
