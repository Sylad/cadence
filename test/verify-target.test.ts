import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { parseDeliverConfig } from '../src/deliver/deliver.js';
import { appendDelivery, sharedStateDir } from '../src/session/state.js';
import { headSha, upstreamHead, upstreamIsDefaultBranch } from '../src/git.js';
import { expectedTarget, effectLines } from '../src/verify/verify.js';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
const NO_DEPLOY = parseDeliverConfig('deliver:\n  ci: none\n  verify:\n    - url: https://site.example/\n      contains: ${SHORT}\n', 'cadence.yaml');
const WITH_DEPLOY = parseDeliverConfig('deliver:\n  ci: none\n  deploy:\n    - echo go\n  verify:\n    - url: https://site.example/\n      contains: ${SHORT}\n', 'cadence.yaml');

/** Dépôt local relié à un dépôt « distant » nu local (aucun réseau). */
function withRemote() {
  const repo = gitRepo();
  const bare = tempDir();
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(repo, 'remote', 'add', 'origin', bare);
  commit(repo, 'feat: un');
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  return repo;
}

describe('expectedTarget (L54)', () => {
  it('sans commande de déploiement : la tête distante, pas la dernière livraison', () => {
    const repo = withRemote();
    const first = headSha(repo)!;
    appendDelivery(sharedStateDir(repo), '2026-10-01', first);
    commit(repo, 'chore(plan): entretien');
    git(repo, 'push', '-q');
    const pushed = headSha(repo)!;
    const t = expectedTarget(repo, NO_DEPLOY, first);
    expect(t.sha).toBe(pushed);
    expect(t.note).toBeNull();
  });

  it('commits non poussés : sha distant et note « N commit(s) non poussé(s) »', () => {
    const repo = withRemote();
    const pushed = headSha(repo)!;
    commit(repo, 'a');
    commit(repo, 'b');
    const t = expectedTarget(repo, NO_DEPLOY, null);
    expect(t.sha).toBe(pushed);
    expect(t.note).toBe("2 commit(s) non poussé(s) — l'effet vérifié est celui de origin/main");
  });

  it('avec des commandes de déploiement : dernière livraison, inchangé', () => {
    const repo = withRemote();
    const first = headSha(repo)!;
    commit(repo, 'x');
    git(repo, 'push', '-q');
    expect(expectedTarget(repo, WITH_DEPLOY, first)).toEqual({ sha: first, note: null });
    expect(expectedTarget(repo, WITH_DEPLOY, null).sha).toBe(headSha(repo));
  });

  it('script de livraison : inchangé (dernière livraison)', () => {
    const repo = withRemote();
    const first = headSha(repo)!;
    commit(repo, 'x');
    const cfg = parseDeliverConfig('deliver:\n  script: ./l.sh\n  verify:\n    - url: https://s.example/\n', 'cadence.yaml');
    expect(expectedTarget(repo, cfg, first)).toEqual({ sha: first, note: null });
  });

  it('sans amont : repli sur la dernière livraison, à défaut la tête', () => {
    const repo = gitRepo();
    commit(repo, 'seul');
    expect(expectedTarget(repo, NO_DEPLOY, null)).toEqual({ sha: headSha(repo), note: null });
    expect(expectedTarget(repo, NO_DEPLOY, 'abc1234').sha).toBe('abc1234');
  });

  it("effectLines place la note avant le verdict", async () => {
    const lines = await effectLines(NO_DEPLOY, 'abcdef1234', { exec: async () => 0, fetch: async () => ({ status: 200, text: 'abcdef1' }), sleep: async () => {}, now: () => 0 }, 'N');
    expect(lines[0]).toBe('N');
  });
});

describe('expectedTarget : branche par défaut et ci (L54)', () => {
  const GITHUB = parseDeliverConfig('deliver:\n  ci: github\n  verify:\n    - url: https://site.example/\n', 'cadence.yaml');
  const CMD = parseDeliverConfig('deliver:\n  ci:\n    command: ./ci.sh\n  verify:\n    - url: https://site.example/\n', 'cadence.yaml');

  it('branche de travail poussée avec -u : dernière livraison (Pages ne publie que la branche de production)', () => {
    const repo = withRemote();
    const first = headSha(repo)!;
    git(repo, 'remote', 'set-head', 'origin', 'main');
    git(repo, 'checkout', '-q', '-b', 'work');
    commit(repo, 'w');
    git(repo, 'push', '-q', '-u', 'origin', 'work');
    expect(expectedTarget(repo, NO_DEPLOY, first)).toEqual({ sha: first, note: null });
    expect(expectedTarget(repo, NO_DEPLOY, null).sha).toBe(headSha(repo));
  });

  it('branche de travail sans origin/HEAD local : repli sur les noms main/master, donc dernière livraison', () => {
    const repo = withRemote();
    const first = headSha(repo)!;
    git(repo, 'checkout', '-q', '-b', 'work');
    commit(repo, 'w');
    git(repo, 'push', '-q', '-u', 'origin', 'work');
    expect(expectedTarget(repo, NO_DEPLOY, first)).toEqual({ sha: first, note: null });
  });

  it('branche par défaut selon origin/HEAD : amont, même si elle ne s\'appelle ni main ni master', () => {
    const repo = withRemote();
    git(repo, 'checkout', '-q', '-b', 'prod');
    commit(repo, 'p');
    git(repo, 'push', '-q', '-u', 'origin', 'prod');
    const pushed = headSha(repo)!;
    git(repo, 'remote', 'set-head', 'origin', 'prod');
    commit(repo, 'local');
    expect(expectedTarget(repo, NO_DEPLOY, null).sha).toBe(pushed);
  });

  it('origin/HEAD présent et différent : une branche main suivie n\'est PAS la branche par défaut', () => {
    const repo = withRemote();
    git(repo, 'checkout', '-q', '-b', 'prod');
    commit(repo, 'p');
    git(repo, 'push', '-q', '-u', 'origin', 'prod');
    git(repo, 'remote', 'set-head', 'origin', 'prod');
    git(repo, 'checkout', '-q', 'main');
    git(repo, 'branch', '-q', '-u', 'origin/main');
    expect(expectedTarget(repo, NO_DEPLOY, 'abc1234')).toEqual({ sha: 'abc1234', note: null });
  });

  it('repli sans origin/HEAD : master compte comme branche de production', () => {
    const repo = gitRepo();
    git(repo, 'checkout', '-q', '-b', 'master');
    const bare = tempDir();
    git(bare, 'init', '-q', '--bare', '-b', 'master');
    git(repo, 'remote', 'add', 'origin', bare);
    commit(repo, 'm');
    git(repo, 'push', '-q', '-u', 'origin', 'master');
    const pushed = headSha(repo)!;
    commit(repo, 'local');
    expect(expectedTarget(repo, NO_DEPLOY, 'abc1234').sha).toBe(pushed);
  });

  it('ci: github ou ci.command sans deploy : dernière livraison (la bascule vers l\'amont est réservée à ci: none)', () => {
    const repo = withRemote();
    const first = headSha(repo)!;
    commit(repo, 'x');
    git(repo, 'push', '-q');
    expect(expectedTarget(repo, GITHUB, first)).toEqual({ sha: first, note: null });
    expect(expectedTarget(repo, CMD, first)).toEqual({ sha: first, note: null });
    expect(expectedTarget(repo, GITHUB, null).sha).toBe(headSha(repo));
  });
});

describe('cadence verify : sha attendu (L54)', () => {
  it('verify annonce les commits non poussés et vise la tête distante', async () => {
    const repo = withRemote();
    const pushed = headSha(repo)!;
    commit(repo, 'local');
    const yaml = 'deliver:\n  ci: none\n  verify:\n    - command: test "$CADENCE_SHORT" = ' + pushed.slice(0, 7) + '\n';
    execFileSync('sh', ['-c', `cat > cadence.yaml <<'EOF'\n${yaml}EOF`], { cwd: repo });
    const out: string[] = [];
    const code = await run(['verify'], { cwd: repo, env: { RAF_TODAY: '2026-10-05' }, out: (l: string) => out.push(l), err: () => {}, now: () => new Date('2026-10-05T10:00:00') });
    expect(code).toBe(0);
    expect(out[0]).toContain('1 commit(s) non poussé(s) — l\'effet vérifié est celui de origin/main');
  });
});

describe('cadence session start : sha attendu (L54)', () => {
  it('ci: none sans deploy : vise la tête amont et affiche la note des commits non poussés', async () => {
    const repo = withRemote();
    const cad = async (...argv: string[]) => {
      const out: string[] = [];
      const code = await run(argv, { cwd: repo, env: { RAF_TODAY: '2026-10-05' }, out: (l: string) => out.push(l), err: () => {}, now: () => new Date('2026-10-05T10:00:00') });
      return { code, out: out.join('\n') };
    };
    await cad('init', '--project', 'demo', '--no-hook');
    git(repo, 'add', '.');
    commit(repo, 'chore: plan');
    git(repo, 'push', '-q');
    const pushed = headSha(repo)!.slice(0, 7);
    writeFileSync(join(repo, 'cadence.yaml'), `deliver:\n  ci: none\n  verify:\n    - command: test "$CADENCE_SHORT" = ${pushed}\n`);
    git(repo, 'add', 'cadence.yaml');
    commit(repo, 'local un');
    const r = await cad('session', 'start');
    expect(r.code).toBe(0);
    expect(r.out).toContain("1 commit(s) non poussé(s) — l'effet vérifié est celui de origin/main");
    expect(r.out).toContain('✓ verify : 1/1 vérifications vertes');
  });
});

describe('upstreamIsDefaultBranch : remote lu dans la config de la branche (L55)', () => {
  it('amont LOCAL foo/main (branche locale suivie, remote « . ») : jamais la branche de production', () => {
    const repo = withRemote();
    git(repo, 'branch', 'foo/main');
    git(repo, 'checkout', '-q', '-b', 'work');
    git(repo, 'branch', '-q', '-u', 'foo/main');
    expect(upstreamHead(repo)!.ref).toBe('foo/main');
    expect(upstreamIsDefaultBranch(repo, 'foo/main')).toBe(false);
    expect(expectedTarget(repo, NO_DEPLOY, 'abc1234')).toEqual({ sha: 'abc1234', note: null });
  });

  it('remote nommé gh/origin : reconnu, repli sur main', () => {
    const repo = gitRepo();
    const bare = tempDir();
    git(bare, 'init', '-q', '--bare', '-b', 'main');
    git(repo, 'remote', 'add', 'gh/origin', bare);
    commit(repo, 'feat: un');
    git(repo, 'push', '-q', '-u', 'gh/origin', 'main');
    expect(upstreamHead(repo)!.ref).toBe('gh/origin/main');
    expect(upstreamIsDefaultBranch(repo, 'gh/origin/main')).toBe(true);
    const pushed = headSha(repo)!;
    commit(repo, 'local');
    expect(expectedTarget(repo, NO_DEPLOY, 'abc1234').sha).toBe(pushed);
  });

  it('remote nommé gh/origin avec HEAD distant différent : main n\'est pas la branche de production', () => {
    const repo = gitRepo();
    const bare = tempDir();
    git(bare, 'init', '-q', '--bare', '-b', 'main');
    git(repo, 'remote', 'add', 'gh/origin', bare);
    commit(repo, 'feat: un');
    git(repo, 'push', '-q', '-u', 'gh/origin', 'main');
    git(repo, 'push', '-q', 'gh/origin', 'main:prod');
    git(repo, 'fetch', '-q', 'gh/origin');
    git(repo, 'remote', 'set-head', 'gh/origin', 'prod');
    expect(upstreamIsDefaultBranch(repo, 'gh/origin/main')).toBe(false);
  });
});
