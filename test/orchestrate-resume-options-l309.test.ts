import { describe, expect, it } from 'vitest';
import { parseOrchestrateArgs } from '../src/orchestrate/command-args.js';
import { RunStore, type WaveState } from '../src/orchestrate/state.js';
import { tempDir } from './helpers.js';

/** Une vague écrite à la main, sans lot : assez pour que `--resume` la trouve ; les refus testés tombent avant toute action. */
function wave(launch: string, id: string, created: string, status: WaveState['status']): RunStore {
  const store = new RunStore(launch, id);
  store.writeWave({ id, created, cwd: launch, budget: 1_000_000, consumed: 0, cacheRead: 0, status, pid: 1, lots: [] });
  return store;
}

describe('orchestrate --resume : une option ignorée est refusée (L309)', () => {
  it('R1 — --resume --wave <id> est un synonyme de --resume <id> ; deux vagues différentes sont refusées', () => {
    expect(parseOrchestrateArgs(['--resume', '--wave', 'vague-a', '--budget', '3M'])).toMatchObject({ resume: 'vague-a', budget: 3_000_000 });
    expect(parseOrchestrateArgs(['--wave', 'vague-a', '--resume'])).toMatchObject({ resume: 'vague-a' });
    expect(parseOrchestrateArgs(['--resume', 'vague-a', '--wave', 'vague-a'])).toMatchObject({ resume: 'vague-a' });
    expect(() => parseOrchestrateArgs(['--resume', 'vague-a', '--wave', 'vague-b'])).toThrow(/--resume vague-a et --wave vague-b/);
  });

  it('R4 — les vagues non terminées : les terminées ne comptent pas, la plus récente d\'abord', () => {
    const launch = tempDir();
    wave(launch, 'finie', '2026-10-24T10:00:00', 'done');
    wave(launch, 'seule', '2026-10-19T10:00:00', 'interrupted');
    expect(RunStore.unfinished(launch).map((s) => s.id)).toEqual(['seule']);
    wave(launch, 'autre', '2026-10-20T10:00:00', 'interrupted');
    expect(RunStore.unfinished(launch).map((s) => s.id)).toEqual(['autre', 'seule']);
    expect(RunStore.unfinished(tempDir())).toEqual([]);
  });
});
