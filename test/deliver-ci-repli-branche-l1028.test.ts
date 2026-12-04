import { execFileSync } from 'node:child_process';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ghRuns } from '../src/deliver/deliver-ci.js';
import { deliver, parseDeliverConfig, realDeps, type DeliverDeps, type GhRun } from '../src/deliver/deliver.js';
import { headSha } from '../src/git.js';
import { Plan } from '../src/plan/plan.js';
import { sharedStateDir } from '../src/session/state.js';
import { commit, gitRepo, tempDir } from './helpers.js';

/**
 * L1028 (warhammer 9ab0b56, 02-12) : `gh run list --commit <sha>` (filtre head_sha de l'API) rendait 0 run alors que les
 * 2 runs du sha existaient, verts depuis 40 min ; deliver ne lisait que ce filtre et finissait sur « aucun run CI après 5 min ».
 */
const SHA = '9ab0b56cb18c0000000000000000000000000000';
const AUTRE = '1111111111111111111111111111111111111111';

const RUNS_BRANCHE = [
  { headSha: AUTRE, name: 'build', status: 'completed', conclusion: 'failure', createdAt: '2026-12-02T16:50:00Z' },
  { headSha: SHA, name: 'build', status: 'completed', conclusion: 'success', createdAt: '2026-12-02T17:04:00Z' },
  { headSha: SHA, name: 'deploy', status: 'completed', conclusion: 'success', createdAt: '2026-12-02T17:04:02Z' },
];

/** Faux gh sur le PATH : `--commit` rend [] (le vécu), toute autre liste rend les runs de la branche ; chaque appel est noté. */
function fakeGh(): { log: string } {
  const bin = tempDir();
  const log = join(bin, 'appels.log');
  writeFileSync(join(bin, 'runs.json'), JSON.stringify(RUNS_BRANCHE));
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh\necho "$*" >> '${log}'\ncase " $* " in *" --commit "*) echo '[]' ;; *) cat '${join(bin, 'runs.json')}' ;; esac\n`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  process.env.PATH = `${bin}:${PATH0}`;
  return { log };
}
const PATH0 = process.env.PATH;
afterEach(() => {
  process.env.PATH = PATH0;
});

describe('L1028 — runs du sha quand le filtre par commit de l’API rend 0', () => {
  it('le gh réel de deliver relit les runs de la branche et filtre le headSha', () => {
    const { log } = fakeGh();
    const runs = realDeps(tempDir()).gh(SHA, 'main');
    expect(runs).toEqual([
      { name: 'build', status: 'completed', conclusion: 'success' },
      { name: 'deploy', status: 'completed', conclusion: 'success' },
    ]);
    const appels = readFileSync(log, 'utf8').trim().split('\n');
    expect(appels[0]).toContain(`--commit ${SHA}`);
    expect(appels[1]).toMatch(/^run list --branch main --limit \d+ --json headSha,name,status,conclusion$/);
  });

  it('sans branche connue (sha choisi hors tête) : les derniers runs du dépôt, sans --branch', () => {
    const { log } = fakeGh();
    expect(realDeps(tempDir()).gh(SHA)).toHaveLength(2);
    expect(readFileSync(log, 'utf8').trim().split('\n')[1]).not.toContain('--branch');
  });

  it('le filtre par commit rend des runs : pas de relecture de la branche', () => {
    const appels: string[][] = [];
    const runs = ghRuns((args) => (appels.push(args), JSON.stringify([{ name: 'ci', status: 'queued', conclusion: '' }])), SHA, 'main');
    expect(runs).toEqual([{ name: 'ci', status: 'queued', conclusion: '' }]);
    expect(appels).toHaveLength(1);
  });

  it('L1028/t1 : --branch ne rend aucun run du sha (filtre de l’API) : 2e repli sur les derniers runs du dépôt, sans --branch', () => {
    const appels: string[][] = [];
    const gh = (args: string[]): string => {
      appels.push(args);
      if (args.includes('--commit')) return '[]';
      return JSON.stringify(args.includes('--branch') ? RUNS_BRANCHE.slice(0, 1) : RUNS_BRANCHE);
    };
    expect(ghRuns(gh, SHA, 'main')).toEqual([
      { name: 'build', status: 'completed', conclusion: 'success' },
      { name: 'deploy', status: 'completed', conclusion: 'success' },
    ]);
    expect(appels.map((a) => a.slice(0, 4).join(' '))).toEqual([`run list --commit ${SHA}`, 'run list --branch main', 'run list --limit 100']);
    expect(appels[2]).not.toContain('--branch');
  });

  it('--branch rend les runs du sha : pas de 2e repli ; sans branche : un seul repli', () => {
    const appels: string[][] = [];
    const gh = (args: string[]): string => (appels.push(args), args.includes('--commit') ? '[]' : JSON.stringify(RUNS_BRANCHE));
    expect(ghRuns(gh, SHA, 'main')).toHaveLength(2);
    expect(appels).toHaveLength(2);
    appels.length = 0;
    expect(ghRuns(gh, SHA)).toHaveLength(2);
    expect(appels).toHaveLength(2);
  });

  it('aucun run du sha ni dans la branche ni dans le dépôt : [] (deliver continue d’attendre)', () => {
    const appels: string[][] = [];
    const runs = ghRuns((args) => (appels.push(args), args.includes('--commit') ? '[]' : JSON.stringify(RUNS_BRANCHE.slice(0, 1))), SHA, 'main');
    expect(runs).toEqual([]);
    expect(appels).toHaveLength(3);
  });
});

describe('L1028 — deliver retient un run du sha fini avant son lancement', () => {
  it('runs verts dès le premier tour, vus par le repli de branche : CI verte sans attendre, branche de la tête passée à gh', async () => {
    const dir = gitRepo();
    const plan = Plan.create(join(dir, '.cadence/raf.yaml'), 'demo', 'L', '2026-12-02');
    plan.add('Cache', '2026-12-02');
    plan.save();
    commit(dir, 'chore: plan');
    const origin = tempDir();
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main'], { cwd: origin });
    execFileSync('git', ['remote', 'add', 'origin', origin], { cwd: dir });
    execFileSync('git', ['push', '-q', '-u', 'origin', 'main'], { cwd: dir, stdio: 'ignore' });
    const sha = headSha(dir)!;
    RUNS_BRANCHE[1].headSha = RUNS_BRANCHE[2].headSha = sha;
    const { log } = fakeGh();
    const reel = realDeps(dir);
    const branches: (string | undefined)[] = [];
    let clock = 0;
    const deps: DeliverDeps = {
      exec: () => 0,
      gh: (s, b): GhRun[] => (branches.push(b), reel.gh(s, b)),
      ghReady: () => null,
      fetch: async () => ({ status: 200, text: 'ok' }),
      sleep: async (ms) => {
        clock += ms;
      },
      now: () => clock,
    };
    const out: string[] = [];
    const err: string[] = [];
    const config = parseDeliverConfig('deliver:\n  ci: github\n  deploy:\n    - "true"\n  verify:\n    - url: https://app.example/\n      contains: ok\n', 'cadence.yaml');
    const c = { root: dir, state: sharedStateDir(dir), plan: Plan.load(join(dir, '.cadence/raf.yaml')), config, today: '2026-12-02', dryRun: false, args: [] as string[], out: (l: string) => out.push(l), err: (l: string) => err.push(l) };
    try {
      expect(await deliver(c, deps)).toBe(0);
    } finally {
      RUNS_BRANCHE[1].headSha = RUNS_BRANCHE[2].headSha = SHA;
    }
    expect(err.join('\n')).not.toContain('aucun run CI');
    expect(out.join('\n')).toContain('2 run(s), 2 terminé(s)');
    expect(clock).toBe(0);
    expect(branches).toEqual(['main']);
    expect(readFileSync(log, 'utf8')).toContain('--branch main');
  });
});
