// L1031 : le commit de cadence.yaml produit par `cadence migrate` exigeait au pre-push une porte complète (« aucun verdict de la porte pour ce sha »), Maven
// chez canopy-geoserver le 03-12, pour un simple renommage de clé. migrate prouve que son changement est mécanique (même porte résolue avant/après, seuls
// les fichiers qu'il écrit touchés) : le commit hérite du verdict vert du sha dessous, sans porte. Toute autre modification de cadence.yaml garde la porte.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { run } from '../src/cli.js';
import { recordVerdict, verdictFor } from '../src/porte/gate-verdict.js';
import { PLAN_DEFAULT, PLAN_LEGACY } from '../src/plan/plan-config.js';
import { attestMigration } from '../src/migrate/migrate-verdict.js';
import { sharedStateDir } from '../src/session/state.js';
import { cleanupTempDirs, commit, gitRepo } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const head = (dir: string) => git(dir, 'rev-parse', 'HEAD');
const push = (local: string, remote: string) => `refs/heads/main ${local} refs/heads/main ${remote}\n`;

async function cli(dir: string, stdin: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-04' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-04T10:00:00'), stdin: () => stdin });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const prePush = (dir: string, stdin: string) => cli(dir, stdin, 'hook', 'pre-push', 'origin');

function put(dir: string, file: string, text: string) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
}

/** La clé de la porte sous son nom d'avant 3.0.0, avec des clés des vagues que migrate retire (commentaire compris). */
const OLD = '# porte du projet\norchestrate:\n  test: "mvn -q verify"\n  # ne servait qu\'aux vagues\n  precheck: "true"\n  build: "mvn -q compile"\nverify:\n  inPlace: false\n';

/** Un dépôt à cadence.yaml d'avant 3.0.0 (et `files`), commité ; son sha de tête a une porte verte. */
function project(files: Record<string, string> = {}) {
  const dir = gitRepo();
  put(dir, 'cadence.yaml', OLD);
  put(dir, 'src/a.txt', '1\n');
  for (const [f, t] of Object.entries(files)) put(dir, f, t);
  git(dir, 'add', '-A');
  commit(dir, 'init', '2026-12-04T09:00:00');
  const base = head(dir);
  recordVerdict(dir, base, 0, new Date('2026-12-04T09:30:00'));
  return { dir, base };
}

function commitAll(dir: string, message: string): string {
  git(dir, 'add', '-A');
  commit(dir, message, '2026-12-04T10:00:00');
  return head(dir);
}

describe('pre-push : le commit de cadence migrate hérite du verdict vert du sha dessous (L1031)', () => {
  it('R1 — migrate renomme orchestrate: en porte:, le commit de cadence.yaml seul passe sans porte : 0 porte jouée, aucun verdict propre', async () => {
    const { dir, base } = project();
    expect((await cli(dir, '', 'migrate')).code).toBe(0);
    expect(readFileSync(join(dir, 'cadence.yaml'), 'utf8')).toContain('porte:\n  test: "mvn -q verify"');
    const sha = commitAll(dir, 'chore: cadence migrate');
    expect(git(dir, 'diff-tree', '--no-commit-id', '--name-only', '-r', sha)).toBe('cadence.yaml');
    const r = await prePush(dir, push(sha, base));
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    // la porte n'a pas été jouée : aucun verdict noté pour le sha de migrate, il reprend celui du parent
    expect(verdictFor(dir, sha)).toBeNull();
  });

  it('R1 — le plan déplacé et ses lecteurs réécrits par migrate, commités avec cadence.yaml : le push passe sans porte', async () => {
    const { dir, base } = project({ [PLAN_LEGACY]: 'project: demo\nprefix: L\nlots: []\n', 'scripts/plan.sh': `#!/bin/sh\ncat ${PLAN_LEGACY}\n` });
    expect((await cli(dir, '', 'migrate')).code).toBe(0);
    const sha = commitAll(dir, 'chore: cadence migrate');
    expect(git(dir, 'diff-tree', '--no-commit-id', '--name-only', '-r', sha).split('\n').sort()).toEqual(['.cadence/raf.yaml', 'cadence.yaml', PLAN_LEGACY, 'scripts/plan.sh']);
    const r = await prePush(dir, push(sha, base));
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
  });

  it('R1 — un commit de plan seul empilé sur le commit de migrate hérite aussi, de proche en proche', async () => {
    const { dir, base } = project();
    await cli(dir, '', 'migrate');
    commitAll(dir, 'chore: cadence migrate');
    put(dir, '.cadence/raf.yaml', 'project: demo\nprefix: L\nlots: []\n');
    const sha = commitAll(dir, 'plan: L1');
    expect((await prePush(dir, push(sha, base))).code).toBe(0);
  });

  it('R2 — un commit de cadence.yaml qui change la porte (écrit à la main) : refusé sans porte', async () => {
    const { dir, base } = project();
    put(dir, 'cadence.yaml', OLD.replace('orchestrate:', 'porte:').replace('mvn -q verify', 'true'));
    const sha = commitAll(dir, 'chore: porte');
    const r = await prePush(dir, push(sha, base));
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('aucun verdict de la porte pour ce sha');
  });

  it('R2 — migrate, puis la porte changée à la main avant le commit : refusé sans porte', async () => {
    const { dir, base } = project();
    await cli(dir, '', 'migrate');
    put(dir, 'cadence.yaml', readFileSync(join(dir, 'cadence.yaml'), 'utf8').replace('mvn -q verify', 'true'));
    const sha = commitAll(dir, 'chore: cadence migrate');
    expect((await prePush(dir, push(sha, base))).err).toContain('aucun verdict de la porte pour ce sha');
  });

  it('R2 — le commit de migrate qui touche aussi un autre fichier : refusé sans porte', async () => {
    const { dir, base } = project();
    await cli(dir, '', 'migrate');
    put(dir, 'src/a.txt', '2\n');
    const sha = commitAll(dir, 'chore: cadence migrate');
    expect((await prePush(dir, push(sha, base))).err).toContain('aucun verdict de la porte pour ce sha');
  });

  it('R2 — le commit de migrate sur un parent sans verdict vert : refusé (rien à hériter)', async () => {
    const { dir, base } = project();
    recordVerdict(dir, base, 1, new Date('2026-12-04T09:40:00'));
    await cli(dir, '', 'migrate');
    const sha = commitAll(dir, 'chore: cadence migrate');
    expect((await prePush(dir, push(sha, base))).err).toContain('sa porte est rouge');
  });

  it('R2 — migrate --dry-run n\'atteste rien : le même changement commité à la main garde la porte', async () => {
    const { dir, base } = project();
    await cli(dir, '', 'migrate', '--dry-run');
    put(dir, 'cadence.yaml', OLD.replace('orchestrate:', 'porte:').replace('  # ne servait qu\'aux vagues\n  precheck: "true"\n', ''));
    const sha = commitAll(dir, 'chore: porte');
    expect((await prePush(dir, push(sha, base))).err).toContain('aucun verdict de la porte pour ce sha');
  });

  // Revue de L1031 : le commit doit porter TOUTE l'attestation d'un même migrate ; un commit partiel peut avoir un arbre rouge (le lecteur réécrit lit
  // .cadence/raf.yaml, absent du commit ; ou le plan déplacé sans le lecteur qui le lit encore à l'ancien chemin).
  const READER = { [PLAN_LEGACY]: 'project: demo\nprefix: L\nlots: []\n', 'test/plan.test.sh': `test -f ${PLAN_LEGACY}\n` };

  it('R2 — le lecteur réécrit commité seul après migrate (commit partiel) : refusé sans porte', async () => {
    const { dir, base } = project(READER);
    expect((await cli(dir, '', 'migrate')).code).toBe(0);
    expect(readFileSync(join(dir, 'test/plan.test.sh'), 'utf8')).toBe(`test -f ${PLAN_DEFAULT}\n`);
    git(dir, 'reset', '-q');
    git(dir, 'add', 'test/plan.test.sh');
    commit(dir, 'chore: lecteur', '2026-12-04T10:00:00');
    const sha = head(dir);
    expect(git(dir, 'diff-tree', '--no-commit-id', '--name-only', '-r', sha)).toBe('test/plan.test.sh');
    expect((await prePush(dir, push(sha, base))).err).toContain('aucun verdict de la porte pour ce sha');
  });

  it('R2 — le seul déplacement du plan indexé par migrate, commité sans le reste (commit partiel) : refusé sans porte', async () => {
    const { dir, base } = project(READER);
    expect((await cli(dir, '', 'migrate')).code).toBe(0);
    commit(dir, 'chore: plan', '2026-12-04T10:00:00');
    const sha = head(dir);
    expect(git(dir, 'diff-tree', '--no-commit-id', '--name-only', '-r', sha).split('\n').sort()).toEqual([PLAN_DEFAULT, PLAN_LEGACY]);
    expect((await prePush(dir, push(sha, base))).err).toContain('aucun verdict de la porte pour ce sha');
  });

  it('R2 — le commit de migrate repris par une fusion (deux parents) : refusé sans porte', async () => {
    const { dir, base } = project();
    git(dir, 'checkout', '-q', '-b', 'side');
    await cli(dir, '', 'migrate');
    commitAll(dir, 'chore: cadence migrate');
    git(dir, 'checkout', '-q', '-');
    git(dir, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');
    const sha = head(dir);
    expect(git(dir, 'rev-list', '--parents', '-n1', sha).split(' ')).toHaveLength(3);
    expect((await prePush(dir, push(sha, base))).err).toContain('aucun verdict de la porte pour ce sha');
  });

  it('R2 — le commit de migrate sur un parent sans aucun verdict : refusé (rien à hériter)', async () => {
    const { dir, base } = project();
    put(dir, 'src/a.txt', '2\n');
    commitAll(dir, 'feat: a');
    await cli(dir, '', 'migrate');
    const sha = commitAll(dir, 'chore: cadence migrate');
    expect((await prePush(dir, push(sha, base))).err).toContain('aucun verdict de la porte pour ce sha');
  });

  it('R2 — une migration dont la porte résolue change n\'atteste rien', () => {
    const { dir } = project();
    const before = new Map([['cadence.yaml', Buffer.from(OLD)]]);
    const after = new Map([['cadence.yaml', Buffer.from(OLD.replace('orchestrate:', 'porte:').replace('mvn -q verify', 'true'))]]);
    expect(attestMigration(dir, 'cadence.yaml', before, after)).toBe(false);
    expect(existsSync(join(sharedStateDir(dir), 'migrations.json'))).toBe(false);
  });
});
