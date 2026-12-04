import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plan } from '../src/plan/plan.js';
import { git } from './session-harness.js';
import { tempDir } from './helpers.js';

interface LotSpec {
  title: string;
  estimate?: number;
  after?: string[];
  visible?: boolean;
  /** Lot sans écran à fiche back (`spec: true`). */
  spec?: boolean;
  /** Dépôts voisins (clé de lot `repos:`), chemins relatifs au dépôt du projet. */
  repos?: string[];
  /** Sous-tâches du lot (`L1/t1`…). */
  tasks?: string[];
}

/** Un dépôt `a` sous un dossier de lancement, des lots, un cadence.yaml (worktrees par défaut). */
export function setup(lots: LotSpec[] = [{ title: 'un' }, { title: 'deux' }], yaml = 'worktrees: true\n', files: Record<string, string> = {}) {
  const parent = tempDir();
  const repo = join(parent, 'a');
  mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 't@example.com');
  git(repo, 'config', 'user.name', 'T');
  git(repo, 'config', 'commit.gpgsign', 'false');
  const plan = Plan.create(join(repo, '.cadence/raf.yaml'), 'a', 'L', '2026-09-01');
  for (const l of lots) {
    const id = plan.add(l.title, '2026-10-01', { estimate: l.estimate ?? 0.5, after: l.after, visible: l.visible, spec: l.spec });
    if (l.repos) plan.setRepos(id, l.repos.map((path) => ({ path })));
    for (const t of l.tasks ?? []) plan.addTask(id, t);
  }
  plan.enableReview('2026-09-01');
  plan.save();
  writeFileSync(join(repo, 'cadence.yaml'), `orchestrate:\n  precheck: false\n${yaml.split('\n').filter(Boolean).map((l) => `  ${l}`).join('\n')}\n`);
  writeFileSync(join(repo, 'base.txt'), 'base\n');
  for (const [f, text] of Object.entries(files)) writeFileSync(join(repo, f), text);
  git(repo, 'add', '--', '.cadence/raf.yaml', 'cadence.yaml', 'base.txt', ...Object.keys(files));
  git(repo, 'commit', '-q', '-m', 'chore: plan');
  return { parent, repo };
}
