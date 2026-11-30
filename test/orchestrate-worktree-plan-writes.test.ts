import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { isPlanOnly, lotWork, unreviewedWork } from '../src/audit.js';
import { lotBranch, lotTreeDir } from '../src/orchestrate/worktree.js';
import { Plan } from '../src/plan.js';
import { commitFile, git } from './orchestrate-harness.js';
import { setup } from './orchestrate-worktree-harness.js';
import { brancheDeLot } from './montage-sans-vague.js';
import { tempDir } from './helpers.js';

// L279 — le plan n'est jamais écrit dans un worktree de lot (R21) et chaque écriture est gardée (R26) ; R2, R15, R16.
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});
const PLAN = '.cadence/raf.yaml';
/** R16 : l'attente de l'étape de L2 pendant la session UX de L1, et le délai de ces tests. 25 s ne tenaient pas sous la charge d'une porte complète
 * (17-11 : suite à 600 s, L2 pas encore à `next = ux` après 25 s) ; l'attente finit dès l'événement, la durée normale ne change pas, et un L2 qui n'y arrive
 * jamais échoue toujours. */
const ATTENTE_R16_MS = 90_000, DELAI_R16_MS = 120_000;

// L853 (retrait des vagues R4) : « L433 — un lot fini ne garde plus de créneau » (freeSlots d'une vague à 0 ou 1 lot) est retiré avec la part des vagues dans les créneaux.

describe('R21 — le plan n\'est jamais écrit dans un worktree de lot', () => {
  it('R21 — un commit de plan venu de la branche du dépôt par le rebase : isPlanOnly le reconnaît depuis le worktree, lotWork et unreviewedWork ne le comptent pas', () => {
    const { repo } = setup([{ title: 'un' }]);
    const waveDir = tempDir();
    const t = { repo, dir: lotTreeDir(waveDir, 'a', 'L1'), branch: lotBranch('w', 'a', 'L1'), base: 'main', lot: 'a:L1' };
    brancheDeLot(t);
    commitFile(t.dir, 'x.txt', 'feat(L1): travail');
    // le programme écrit au plan du dépôt du lead (« plan: L1 … » cite le lot), puis le lot est rebasé dessus
    const p = Plan.load(join(repo, PLAN));
    p.note('L1', 'une note', '2026-10-04');
    p.save();
    git(repo, 'add', '--', PLAN);
    git(repo, 'commit', '-q', '-m', 'plan: L1 une note');
    git(t.dir, 'rebase', 'main');
    const view = Plan.load(join(t.dir, PLAN)); // le plan tel que le worktree le voit après le rebase
    const planCommit = git(t.dir, 'log', '--format=%H', '-1', '--grep=^plan: L1', 'HEAD');
    expect(isPlanOnly(planCommit, view, t.dir)).toBe(true);
    expect(lotWork(view, t.dir, 'L1').map((c) => c.subject)).toEqual(['feat(L1): travail']);
    expect(unreviewedWork(view, t.dir, 'L1')).toBe(1); // le seul commit de travail, pas le commit de plan
  });
});
