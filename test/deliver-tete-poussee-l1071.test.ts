import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deliver, parseDeliverConfig, type GhRun } from '../src/deliver/deliver.js';
import { headSha } from '../src/git.js';
import { lastDelivery, sharedStateDir as stateDir } from '../src/session/state.js';
import { cleanupTempDirs, commit } from './helpers.js';
import { ctx, fakeDeps, livre, planCommit, sourceCommit } from './deliver-ci-plan-seul-banc.js';

/**
 * L1071 (maritime UXW-5n, 04-12 18 h 55) : `deliver --sha 299059c` refusé « AUCUN run CI » : GitHub n'avait construit que
 * la tête du push (17a565e), dont les commits au-dessus de 299059c ne touchaient que le plan. Il a fallu relivrer à la main.
 */
afterEach(() => cleanupTempDirs());

const START = Date.UTC(2026, 11, 4, 17, 55, 0);
const GREEN: GhRun[] = [{ name: 'ci', status: 'completed', conclusion: 'success' }];
const GITHUB = parseDeliverConfig('deliver:\n  ci: github\n  deploy:\n    - echo "$CADENCE_SHORT"\n  verify:\n    - command: "true"\n', 'cadence.yaml');
const SCRIPT = parseDeliverConfig('deliver:\n  script: ./livrer.sh\n  verify:\n    - command: "true"\n', 'cadence.yaml');
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

/** Faux gh : runs verts pour les shas de `withRuns`, aucun pour les autres ; chaque sha interrogé est noté. */
function harness(withRuns: string[], over: Parameters<typeof fakeDeps>[1] = {}) {
  const envs: Record<string, string>[] = [];
  const h = fakeDeps(START, {
    gh: (sha) => {
      h.ghCalls.push(sha);
      return withRuns.includes(sha) ? GREEN : [];
    },
    exec: (cmd, env) => {
      h.execs.push(cmd);
      envs.push(env);
      return 0;
    },
    ...over,
  });
  return { ...h, envs };
}

/** Commit qui ne touche que le registre des demandes (côté plan, `.cadence/demandes/`), poussé. */
function demandeCommit(dir: string): void {
  mkdirSync(join(dir, '.cadence/demandes'), { recursive: true });
  writeFileSync(join(dir, '.cadence/demandes/2026-12.md'), '- une demande\n');
  git(dir, 'add', '.cadence/demandes');
  commit(dir, 'plan: demande');
  git(dir, 'push', '-q');
}

/** Le vécu : un commit de code (le sha demandé), puis des commits de plan poussés au-dessus ; seule la tête a des runs. */
async function maritime(): Promise<{ dir: string; sha: string; head: string }> {
  const dir = await livre();
  sourceCommit(dir, 'feat: L12 écran');
  const sha = headSha(dir)!;
  planCommit(dir, 'L12 terminé');
  demandeCommit(dir);
  return { dir, sha, head: headSha(dir)! };
}

describe('L1071 — deliver --sha sans run CI sous une tête poussée qui en a', () => {
  it('que du plan entre les deux (ci: github) : la tête est livrée, et la sortie le dit en une ligne', async () => {
    const { dir, sha, head } = await maritime();
    const h = harness([head]);
    const { c, out, err } = ctx(dir, GITHUB, { sha: sha.slice(0, 7) });
    expect(await deliver(c, h.deps)).toBe(0);
    const text = out.join('\n');
    const line = out.filter((l) => l.includes('aucun run CI'));
    expect(line).toHaveLength(1);
    expect(line[0]).toContain(`${sha.slice(0, 7)} demandé n'a aucun run CI : livraison de ${head.slice(0, 7)} à sa place, tête poussée origin/main`);
    expect(line[0]).toContain('2 commit(s) au-dessus, tous du plan');
    expect(text).toContain(`→ CI : attente des runs GitHub de ${head.slice(0, 7)}`);
    expect(text).toContain(`✓ livré et vérifié : ${head.slice(0, 7)}`);
    expect(h.execs).toContain('echo "$CADENCE_SHORT"');
    expect(h.envs[0].CADENCE_SHA).toBe(head);
    expect(lastDelivery(stateDir(dir))).toBe(head);
    expect(err).toEqual([]);
  });

  it('que du plan entre les deux (script du projet) : le script reçoit la tête dans CADENCE_SHA', async () => {
    const { dir, sha, head } = await maritime();
    const h = harness([head]);
    const { c, out } = ctx(dir, SCRIPT, { sha });
    expect(await deliver(c, h.deps)).toBe(0);
    expect(out.join('\n')).toContain(`livraison de ${head.slice(0, 7)} à sa place`);
    expect(h.envs[0].CADENCE_SHA).toBe(head);
    expect(h.envs[0].CADENCE_BRANCH).toBe('main');
    expect(lastDelivery(stateDir(dir))).toBe(head);
  });

  it('un commit de code au-dessus : refus avant d\'agir (code 2) qui nomme ce commit, rien n\'est lancé', async () => {
    for (const config of [GITHUB, SCRIPT]) {
      const dir = await livre();
      sourceCommit(dir, 'feat: L12 écran');
      const sha = headSha(dir)!;
      planCommit(dir, 'L12 terminé');
      sourceCommit(dir, 'fix: L13 autre écran');
      const code = headSha(dir)!;
      planCommit(dir, 'L13 terminé');
      const head = headSha(dir)!;
      const before = lastDelivery(stateDir(dir));
      const h = harness([head]);
      const { c, err } = ctx(dir, config, { sha });
      expect(await deliver(c, h.deps)).toBe(2);
      const msg = err.join('\n');
      expect(msg).toContain(`aucun run CI pour ${sha.slice(0, 7)}`);
      expect(msg).toContain(`le commit ${code.slice(0, 7)} « fix: L13 autre écran »`);
      expect(msg).toContain('src.txt');
      expect(h.execs).toEqual([]);
      expect(lastDelivery(stateDir(dir))).toBe(before);
    }
  });

  it('cas nominal : le sha demandé a ses runs, il est livré tel quel, sans ligne de bascule', async () => {
    const { dir, sha } = await maritime();
    const h = harness([sha, headSha(dir)!]);
    const { c, out } = ctx(dir, GITHUB, { sha });
    expect(await deliver(c, h.deps)).toBe(0);
    expect(out.join('\n')).not.toContain('à sa place');
    expect(h.envs[0].CADENCE_SHA).toBe(sha);
    expect(lastDelivery(stateDir(dir))).toBe(sha);
  });

  it('cas nominal : la tête elle-même (deliver sans --sha) n\'interroge gh que pour l\'attente', async () => {
    const { dir, head } = await maritime();
    sourceCommit(dir);
    const tip = headSha(dir)!;
    const h = harness([tip]);
    const { c, out } = ctx(dir, GITHUB);
    expect(await deliver(c, h.deps)).toBe(0);
    expect(h.ghCalls).toEqual([tip]);
    expect(out.join('\n')).not.toContain('à sa place');
    expect(tip).not.toBe(head);
  });

  it('aucune tête n\'a encore de run (CI pas apparue) : rien ne change, l\'attente habituelle tranche', async () => {
    const { dir, sha } = await maritime();
    const h = harness([]);
    const { c, err } = ctx(dir, GITHUB, { sha });
    expect(await deliver(c, h.deps)).toBe(1);
    expect(err.join('\n')).toContain('aucun run CI pour ce sha après 5 min');
  });

  it('script du projet sans gh authentifié : le sha demandé va au script, comme avant', async () => {
    const { dir, sha } = await maritime();
    const h = harness([], { ghReady: () => 'gh: not logged in' });
    const { c } = ctx(dir, SCRIPT, { sha });
    expect(await deliver(c, h.deps)).toBe(0);
    expect(h.ghCalls).toEqual([]);
    expect(h.envs[0].CADENCE_SHA).toBe(sha);
  });

  it('--dry-run --sha, que du plan entre les deux : la simulation annonce la tête, comme la vraie livraison, sans rien lancer', async () => {
    for (const config of [GITHUB, SCRIPT]) {
      const { dir, sha, head } = await maritime();
      const before = lastDelivery(stateDir(dir));
      const h = harness([head]);
      const { c, out, err } = ctx(dir, config, { sha, dryRun: true });
      expect(await deliver(c, h.deps)).toBe(0);
      const text = out.join('\n');
      expect(text).toContain(`${sha.slice(0, 7)} demandé n'a aucun run CI : livraison de ${head.slice(0, 7)} à sa place`);
      expect(text).toContain(`Livraison de ${head.slice(0, 7)} (main) — simulation`);
      expect(text).toContain(`CADENCE_SHA=${head}`);
      expect(h.execs).toEqual([]);
      expect(lastDelivery(stateDir(dir))).toBe(before);
      expect(err).toEqual([]);
    }
  });

  it('--dry-run --sha, un commit de code au-dessus : la simulation refuse en code 2 et nomme ce commit, comme la vraie livraison', async () => {
    const dir = await livre();
    sourceCommit(dir, 'feat: L12 écran');
    const sha = headSha(dir)!;
    sourceCommit(dir, 'fix: L13 autre écran');
    const code = headSha(dir)!;
    planCommit(dir, 'L13 terminé');
    const head = headSha(dir)!;
    const errs: string[] = [];
    for (const dryRun of [true, false]) {
      const h = harness([head]);
      const { c, out, err } = ctx(dir, GITHUB, { sha, dryRun });
      expect(await deliver(c, h.deps)).toBe(2);
      expect(err.join('\n')).toContain(`le commit ${code.slice(0, 7)} « fix: L13 autre écran »`);
      expect(out.join('\n')).not.toContain('simulation');
      expect(h.execs).toEqual([]);
      errs.push(err.join('\n'));
    }
    expect(errs[0]).toBe(errs[1]);
  });

  it('gh en erreur : rien ne bascule, le sha demandé est livré (script) ou simulé (ci: github) comme avant', async () => {
    const boom = () => {
      throw new Error('gh: HTTP 502');
    };
    const { dir, sha } = await maritime();
    const h = harness([], { gh: boom });
    const { c, out } = ctx(dir, SCRIPT, { sha });
    expect(await deliver(c, h.deps)).toBe(0);
    expect(out.join('\n')).not.toContain('à sa place');
    expect(h.envs[0].CADENCE_SHA).toBe(sha);
    expect(lastDelivery(stateDir(dir))).toBe(sha);

    const g = harness([], { gh: boom });
    const dry = ctx(dir, GITHUB, { sha, dryRun: true });
    expect(await deliver(dry.c, g.deps)).toBe(0);
    expect(dry.out.join('\n')).toContain(`Livraison de ${sha.slice(0, 7)} (sha choisi`);
    expect(dry.out.join('\n')).not.toContain('à sa place');
  });

  it('plusieurs têtes distantes : la plus proche que seul le plan sépare et qui a ses runs est livrée ; gh n\'est pas interrogé plus loin', async () => {
    const { dir, sha, head } = await maritime(); // origin/main : 2 commits de plan au-dessus du sha
    // origin/code : 1 commit de code au-dessus du sha (plus proche, avec runs) : écartée sans interroger gh.
    git(dir, 'checkout', '-q', '-b', 'code', sha);
    writeFileSync(join(dir, 'src.txt'), 'autre\n');
    git(dir, 'add', 'src.txt');
    commit(dir, 'fix: ailleurs');
    const code = headSha(dir)!;
    git(dir, 'push', '-q', 'origin', 'code');
    git(dir, 'checkout', '-q', 'main');
    const h = harness([code, head]);
    const { c, out } = ctx(dir, GITHUB, { sha, dryRun: true });
    expect(await deliver(c, h.deps)).toBe(0);
    expect(out.join('\n')).toContain(`livraison de ${head.slice(0, 7)} à sa place, tête poussée origin/main`);
    expect(h.ghCalls).toEqual([sha, head]);

    // origin/plan-proche : 1 commit de plan au-dessus du sha, avec runs : livrée, origin/main n'est plus interrogée.
    git(dir, 'push', '-q', 'origin', `${headSha(dir)}~1:refs/heads/plan-proche`);
    const near = execFileSync('git', ['rev-parse', 'origin/plan-proche'], { cwd: dir, encoding: 'utf8' }).trim();
    expect(near).not.toBe(head);
    const g = harness([near, head, code]);
    const second = ctx(dir, GITHUB, { sha, dryRun: true });
    expect(await deliver(second.c, g.deps)).toBe(0);
    expect(second.out.join('\n')).toContain(`livraison de ${near.slice(0, 7)} à sa place, tête poussée origin/plan-proche`);
    expect(g.ghCalls).toEqual([sha, near]);

    // Aucune tête de plan n'a de run, la tête de code en a : refus qui la nomme.
    const r = harness([code]);
    const third = ctx(dir, GITHUB, { sha, dryRun: true });
    expect(await deliver(third.c, r.deps)).toBe(2);
    expect(third.err.join('\n')).toContain(`la tête poussée ${code.slice(0, 7)} (origin/code)`);
    expect(r.ghCalls).toEqual([sha, near, head, code]);
  });
});
