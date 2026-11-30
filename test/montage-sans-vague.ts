import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { processStart } from '../src/proc.js';
import type { liveWaves } from '../src/orchestrate/registry.js';
import type { LotState } from '../src/orchestrate/state.js';

// L852 (D-51, retrait des vagues R3, docs/etudes/retrait-vagues.md §4) : le montage des cas qui testent une fonction encore vivante
// (lead tour, créneaux, raf done, verify --gate, spec reseal/green, pre-push…) sans passer par le code des vagues retiré de src/orchestrate/
// (newLot, registerWave, updateWaveRepos, unregisterWave, sealAcceptation). Chaque aide écrit les données telles que les lecteurs vivants
// (liveWaves, RunStore, redSha, resealAcceptation…) les lisent.

type VagueVivante = ReturnType<typeof liveWaves>[number];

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

const vagues = (home: string) => join(home, 'waves');

/** Inscrit une vague vivante au registre (`<home>/waves/<pid>.json`), avec l'heure de démarrage de son processus. */
export function inscrireVague(home: string, w: VagueVivante): void {
  mkdirSync(vagues(home), { recursive: true });
  const file = join(vagues(home), `${w.pid}.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify({ ...w, start: w.start ?? processStart(w.pid) ?? undefined }));
  renameSync(`${file}.tmp`, file);
}

/** Change les dépôts tenus (et le nombre de lots joués à la fois) d'une vague inscrite. */
export function majVague(home: string, pid: number, repos: string[], lanes?: number): void {
  const file = join(vagues(home), `${pid}.json`);
  const w = JSON.parse(readFileSync(file, 'utf8')) as VagueVivante;
  writeFileSync(file, JSON.stringify({ ...w, repos, ...(lanes === undefined ? {} : { lanes }) }));
}

export function retirerVague(home: string, pid: number): void {
  rmSync(join(vagues(home), `${pid}.json`), { force: true });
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
 * keptTrees, baseBranchOf, lotDiff et branchStaleness.
 */
export function brancheDeLot(t: { repo: string; dir: string; branch: string; base: string; lot?: string; created?: number }): void {
  const g = (...args: string[]) => execFileSync('git', args, { cwd: t.repo, stdio: 'pipe' });
  mkdirSync(join(t.dir, '..'), { recursive: true });
  g('worktree', 'add', '-q', '-b', t.branch, t.dir, t.base);
  g('config', '--local', `branch.${t.branch}.cadence-base`, t.base);
  g('config', '--local', `branch.${t.branch}.cadence-created`, String(t.created ?? Date.now()));
  if (t.lot) g('config', '--local', `branch.${t.branch}.cadence-lot`, t.lot);
}
