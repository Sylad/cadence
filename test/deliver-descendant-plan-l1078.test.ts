// L1078 (warhammer L236/t3, 05-12 19 h 39) : `deliver --sha <x>` sans run CI attendait 5 min puis échouait, alors que la CI
// avait construit un descendant poussé (61293b7) que seuls des commits de plan séparaient de x. Désormais, avant toute attente,
// ce descendant est dit en une ligne avec la commande exacte, code 2, et rien n'est livré d'office.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deliver, parseDeliverConfig, type GhRun } from '../src/deliver/deliver.js';
import { deliverCommand } from '../src/deliver/deliver-tete.js';
import { headSha } from '../src/git.js';
import { Plan, type PlanFormat } from '../src/plan/plan.js';
import { appendDelivery, lastDelivery, sharedStateDir as stateDir } from '../src/session/state.js';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';
import { ctx, fakeDeps, livre, planCommit, sourceCommit } from './deliver-ci-plan-seul-banc.js';

afterEach(() => cleanupTempDirs());

const START = Date.UTC(2026, 11, 5, 18, 39, 0);
const GREEN: GhRun[] = [{ name: 'ci', status: 'completed', conclusion: 'success' }];
const GITHUB = parseDeliverConfig('deliver:\n  ci: github\n  deploy:\n    - echo "$CADENCE_SHORT"\n  verify:\n    - command: "true"\n', 'cadence.yaml');
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

/** Faux gh : runs verts pour les shas de `withRuns` ; chaque sha interrogé est noté, chaque attente aussi. */
function harness(withRuns: string[]) {
  const sleeps: number[] = [];
  const h = fakeDeps(START, {
    gh: (sha) => {
      h.ghCalls.push(sha);
      return withRuns.includes(sha) ? GREEN : [];
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { ...h, sleeps };
}

describe('L1078 — deliver --sha sans run CI : le descendant poussé de plan seul est proposé, sans attente', () => {
  it('le vécu : x sans run, un descendant de plan seul a ses runs, la tête au-dessus touche du code : proposé en une ligne, code 2, aucune attente', async () => {
    const dir = await livre();
    sourceCommit(dir, 'feat(L236/t3): écran');
    const x = headSha(dir)!;
    planCommit(dir, 'L236/t3 fait');
    const built = headSha(dir)!; // 61293b7 du vécu : la seule tête construite
    sourceCommit(dir, 'feat(L237): suite'); // poussé ensuite, CI pas encore apparue
    const before = lastDelivery(stateDir(dir));
    const h = harness([built]);
    const { c, out, err } = ctx(dir, GITHUB, { sha: x.slice(0, 7) });
    expect(await deliver(c, h.deps)).toBe(2);
    expect(err).toEqual([
      `deliver : ${x.slice(0, 7)} n'a aucun run CI ; son descendant poussé ${built.slice(0, 7)} (origin/main) en a, et les 1 commit(s) au-dessus ` +
        `ne touchent que le plan (${built.slice(0, 7)}) : rien n'est livré, pour livrer ce descendant : cadence deliver --sha ${built}`,
    ]);
    expect(h.sleeps).toEqual([]);
    expect(h.clock()).toBe(START);
    expect(out.join('\n')).not.toContain('→ CI');
    expect(h.execs).toEqual([]);
    expect(lastDelivery(stateDir(dir))).toBe(before);
  });

  it('un descendant qui touche du code n\'est jamais proposé : seul celui de plan sans run, l\'autre avec runs → refus qui nomme le commit de code', async () => {
    const dir = await livre();
    sourceCommit(dir, 'feat: L12 écran');
    const x = headSha(dir)!;
    planCommit(dir, 'L12 terminé');
    const planOnly = headSha(dir)!;
    sourceCommit(dir, 'fix: L13 autre écran');
    const code = headSha(dir)!;
    const h = harness([code]);
    const { c, out, err } = ctx(dir, GITHUB, { sha: x });
    expect(await deliver(c, h.deps)).toBe(2);
    const msg = err.join('\n');
    expect(msg).not.toContain('cadence deliver --sha');
    expect(msg).not.toContain('descendant poussé');
    expect(msg).toContain(`le commit ${code.slice(0, 7)} « fix: L13 autre écran »`);
    expect(h.ghCalls).toEqual([x, planOnly, code]);
    expect(h.sleeps).toEqual([]);
    expect(out.join('\n')).not.toContain('→ CI');
    expect(h.execs).toEqual([]);
  });

  it('sha avec ses runs : inchangé, livré tel quel, sans proposition', async () => {
    const dir = await livre();
    sourceCommit(dir, 'feat: L12 écran');
    const x = headSha(dir)!;
    planCommit(dir, 'L12 terminé');
    const h = harness([x, headSha(dir)!]);
    const { c, out, err } = ctx(dir, GITHUB, { sha: x });
    expect(await deliver(c, h.deps)).toBe(0);
    expect(err.join('\n')).not.toContain('descendant');
    expect(out.join('\n')).toContain(`✓ livré et vérifié : ${x.slice(0, 7)}`);
    expect(lastDelivery(stateDir(dir))).toBe(x);
  });

  it('plan d\'un autre outil déclaré dans cadence.yaml (gestion/taches.yaml) : son fichier compte comme le plan, rien de codé en dur', async () => {
    const FORMAT: PlanFormat = { lots: 'taches', fields: { title: ['titre'], status: ['etat'] }, statuses: { prevu: 'todo', en_cours: 'doing', livre: 'done' }, estimates: {} };
    const origin = tempDir();
    git(origin, 'init', '-q', '--bare', '-b', 'main');
    const dir = gitRepo();
    mkdirSync(join(dir, 'gestion'), { recursive: true });
    const tasks = join(dir, 'gestion/taches.yaml');
    writeFileSync(tasks, 'taches:\n- { id: W-1, titre: Écran, etat: en_cours }\n');
    writeFileSync(join(dir, 'cadence.yaml'), 'plan: gestion/taches.yaml\ndeliver:\n  ci: github\n');
    git(dir, 'add', '.');
    commit(dir, 'chore: plan');
    git(dir, 'remote', 'add', 'origin', origin);
    git(dir, 'push', '-q', '-u', 'origin', 'main');
    appendDelivery(stateDir(dir), '2026-12-05', headSha(dir)!);
    writeFileSync(join(dir, 'a.txt'), 'écran\n');
    git(dir, 'add', 'a.txt');
    commit(dir, 'feat(W-1): écran');
    const x = headSha(dir)!;
    writeFileSync(tasks, 'taches:\n- { id: W-1, titre: Écran, etat: livre }\n');
    git(dir, 'add', 'gestion/taches.yaml');
    commit(dir, 'plan: W-1 livré');
    const built = headSha(dir)!;
    git(dir, 'push', '-q');
    const plan = Plan.load(tasks, { format: FORMAT, config: join(dir, 'cadence.yaml') });
    const h = harness([built]);
    const script = parseDeliverConfig('deliver:\n  script: ./livrer.sh\n  verify:\n    - command: "true"\n', 'cadence.yaml');
    const { c, err } = ctx(dir, script, { sha: x, plan, block: 'api', args: ['un arg'] });
    expect(await deliver(c, h.deps)).toBe(2);
    expect(err.join('\n')).toContain(`son descendant poussé ${built.slice(0, 7)} (origin/main)`);
    expect(err.join('\n')).toContain(`cadence deliver --sha ${built} --block api -- 'un arg'`);
    expect(h.execs).toEqual([]);
  });

  it('la commande proposée garde --dry-run, --block et les arguments, quotés pour sh', () => {
    expect(deliverCommand({ dryRun: false, args: [] }, 'abc')).toBe('cadence deliver --sha abc');
    expect(deliverCommand({ dryRun: true, block: 'web', args: ['prod', "l'autre"] }, 'abc')).toBe(`cadence deliver --dry-run --sha abc --block web -- prod 'l'\\''autre'`);
  });
});
