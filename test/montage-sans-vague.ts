import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { LotState } from '../src/orchestrate/state.js';

// L852 (D-51, retrait des vagues R3, docs/etudes/retrait-vagues.md §4) : le montage des cas qui testent une fonction encore vivante
// (lead tour, créneaux, raf done, verify --gate, spec reseal/green, pre-push…) sans passer par le code des vagues retiré de src/orchestrate/
// (newLot, registerWave, updateWaveRepos, unregisterWave, sealAcceptation). Chaque aide écrit les données telles que les lecteurs vivants
// (RunStore, redSha, resealAcceptation…) les lisent. L853 (R4) : plus aucun lecteur des vagues vivantes ; les aides du registre (inscrireVague,
// majVague, retirerVague) sont retirées, un test qui pose un reste de vague écrit lui-même son fichier dans `<CADENCE_HOME>/waves/`.

/** L'état d'un lot juste ajouté à une vague (`queued`, aucune étape) : ce que lisent RunStore, lead tour, raf done et verify --gate. */
export function etatDeLot(o: Pick<LotState, 'project' | 'repo' | 'lot' | 'title' | 'visible' | 'small' | 'model' | 'readOnlyPlan'> & Partial<LotState>): LotState {
  return {
    status: 'queued',
    pass: 0,
    next: null,
    steps: [],
    constats: [],
    verdict: null,
    uxVerdict: null,
    questions: [],
    choix: [],
    answers: [],
    proposals: [],
    warnings: [],
    instables: undefined,
    delaisJustes: undefined,
    outcome: null,
    ...o,
  };
}

/** Scelle une acceptation (empreinte git de chaque fichier de tests listé), comme le programme le faisait après la session accept ; le commit est à faire. */
export function sceller(repo: string, path: string): void {
  const file = join(repo, path);
  const doc = JSON.parse(readFileSync(file, 'utf8')) as { fichiers: string[]; empreintes?: Record<string, string> };
  doc.empreintes = Object.fromEntries(
    doc.fichiers.map((f) => posix.normalize(f)).map((f) => [f, execFileSync('git', ['hash-object', '--', f], { cwd: repo, encoding: 'utf8' }).trim()]),
  );
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
}

/**
 * Une branche de lot d'une vague passée et son worktree, posés par git comme le faisait la vague : branche `branch` créée sur `base`
 * dans `dir`, avec `branch.<b>.cadence-base`, `cadence-created` (maintenant, ou `created`) et `cadence-lot`, ce que lisent
 * keptTrees, baseBranchOf et branchStaleness.
 */
export function brancheDeLot(t: { repo: string; dir: string; branch: string; base: string; lot?: string; created?: number }): void {
  const g = (...args: string[]) => execFileSync('git', args, { cwd: t.repo, stdio: 'pipe' });
  mkdirSync(join(t.dir, '..'), { recursive: true });
  g('worktree', 'add', '-q', '-b', t.branch, t.dir, t.base);
  g('config', '--local', `branch.${t.branch}.cadence-base`, t.base);
  g('config', '--local', `branch.${t.branch}.cadence-created`, String(t.created ?? Date.now()));
  if (t.lot) g('config', '--local', `branch.${t.branch}.cadence-lot`, t.lot);
}
