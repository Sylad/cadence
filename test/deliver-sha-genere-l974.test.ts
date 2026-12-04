// L974 sur la voie `deliver --sha` (L856, revue r1, constat 3) : un commit qui ne touche que des chemins de `plan.generated`
// (Nouveautés et copie publiée du plan régénérées après le verdict de revue) n'est pas du travail du lot qu'il cite, comme pour le hook
// pre-push (test/push-genere-l974.test.ts) : même prédicat, `planSideAt` lu au sha. Le test était annoncé dans e821ae28 et manquait.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deliveryLots } from '../src/plan/audit.js';
import { deliver, parseDeliverConfig, type DeliverDeps } from '../src/deliver/deliver.js';
import { headSha } from '../src/git.js';
import { Plan } from '../src/plan/plan.js';
import { sharedStateDir } from '../src/session/state.js';
import { commit, gitRepo, tempDir } from './helpers.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
const GENERATED = 'plan:\n  path: .cadence/raf.yaml\n  generated: [frontend/public/nouveautes-data/, frontend/public/plan-data]\n';
const CONFIG = parseDeliverConfig('deliver:\n  deploy:\n    - echo "$CADENCE_SHORT"\n  verify:\n    - command: "true"\n', 'cadence.yaml');

/** Plan de deux lots, L1 et L2 ; `cadence.yaml` déclare les chemins générés quand `generated` est vrai. */
function repo(generated = true): { dir: string; planFile: string; base: string } {
  const dir = gitRepo();
  const planFile = join(dir, '.cadence/raf.yaml');
  const plan = Plan.create(planFile, 'demo', 'L', '2026-09-28');
  plan.add('Livré', '2026-09-28');
  plan.add('Ouvert', '2026-09-28');
  plan.save();
  writeFileSync(join(dir, 'cadence.yaml'), generated ? GENERATED : 'plan:\n  path: .cadence/raf.yaml\n');
  git(dir, 'add', '.');
  commit(dir, 'chore: plan');
  return { dir, planFile, base: headSha(dir)! };
}

function change(dir: string, files: Record<string, string>, message: string): string {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), text);
    git(dir, 'add', file);
  }
  commit(dir, message);
  return headSha(dir)!;
}

const GENERES = {
  'frontend/public/nouveautes-data/2026-11-30.json': '[{"lot":"L2"}]\n',
  'frontend/public/plan-data/plan.json': '{"lots":[]}\n',
};

describe('deliver --sha : un commit qui ne touche que des fichiers de plan.generated n\'est pas du travail du lot (L974)', () => {
  it('R1 — Nouveautés et plan régénérés, sujet « feat(L2): … » : L2 (à faire) ne bloque pas la livraison de L1', () => {
    const { dir, planFile, base } = repo();
    change(dir, { 'src/a.ts': '1\n' }, 'feat(L1): un');
    const sha = change(dir, GENERES, 'feat(L2): nouveautés et plan régénérés');
    const plan = Plan.load(planFile);
    plan.setStatus('L1', 'done', '2026-09-28', { force: true });
    const lots = deliveryLots(plan, dir, sha, base);
    expect(lots.map((l) => l.id)).toEqual(['L1']);
    expect(lots.filter((l) => l.blocking)).toEqual([]);
  });

  it('R2 — un lot relu suivi d\'un commit de fichiers générés reste prêt (pas « relu avant 1 commit »)', () => {
    const { dir, planFile, base } = repo();
    const reviewed = change(dir, { 'src/a.ts': '1\n' }, 'feat(L2): code');
    const sha = change(dir, GENERES, 'chore(L2): nouveautés régénérées');
    const plan = Plan.load(planFile);
    plan.setStatus('L2', 'doing', '2026-09-28');
    plan.recordReview('L2', 'conforme', '2026-09-28', reviewed);
    expect(deliveryLots(plan, dir, sha, base).map((l) => [l.id, l.state, l.blocking])).toEqual([['L2', 'prêt', false]]);
  });

  it('R3 — le même commit qui touche aussi un fichier de code reste du travail de L2 : il bloque, non relu', () => {
    const { dir, planFile, base } = repo();
    const sha = change(dir, { ...GENERES, 'src/b.ts': '2\n' }, 'feat(L2): code et nouveautés');
    const lots = deliveryLots(Plan.load(planFile), dir, sha, base);
    expect(lots.filter((l) => l.blocking).map((l) => [l.id, l.state])).toEqual([['L2', 'à faire, non relu']]);
  });

  it('R4 — sans plan.generated, le même commit de fichiers générés est du travail de L2 : il bloque', () => {
    const { dir, planFile, base } = repo(false);
    const sha = change(dir, GENERES, 'feat(L2): nouveautés et plan régénérés');
    const lots = deliveryLots(Plan.load(planFile), dir, sha, base);
    expect(lots.filter((l) => l.blocking).map((l) => l.id)).toEqual(['L2']);
  });

  it('R5 — de bout en bout, `cadence deliver --sha` livre le sha d\'un commit de fichiers générés au-dessus d\'un lot relu, et refuse sans la clé', async () => {
    for (const generated of [true, false]) {
      const origin = tempDir();
      git(origin, 'init', '-q', '--bare', '-b', 'main');
      const { dir, planFile } = repo(generated);
      git(dir, 'remote', 'add', 'origin', origin);
      const reviewed = change(dir, { 'src/a.ts': '1\n' }, 'feat(L2): code');
      const sha = change(dir, GENERES, 'chore(L2): nouveautés régénérées');
      const plan = Plan.load(planFile);
      plan.setStatus('L2', 'doing', '2026-09-28');
      plan.recordReview('L2', 'conforme', '2026-09-28', reviewed);
      plan.save();
      git(dir, 'push', '-q', '-u', 'origin', `${sha}:refs/heads/main`);
      const err: string[] = [];
      const execs: string[] = [];
      const deps: DeliverDeps = {
        exec: (cmd) => (execs.push(cmd), 0),
        gh: () => [],
        ghReady: () => null,
        fetch: async () => ({ status: 200, text: 'ok' }),
        sleep: async () => {},
        now: () => 0,
      };
      const code = await deliver({ root: dir, state: sharedStateDir(dir), plan: Plan.load(planFile), config: CONFIG, today: '2026-09-28', dryRun: false, sha, args: [], out: () => {}, err: (l: string) => err.push(l) }, deps);
      if (generated) {
        expect(err.join('\n')).toBe('');
        expect(code).toBe(0);
        expect(execs.length).toBeGreaterThan(0);
      } else {
        expect(code).toBe(2);
        expect(err.join('\n')).toMatch(/L2.*relu avant 1 commit/);
        expect(execs).toEqual([]);
      }
    }
  });
});
