import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { activeLock, releaseLock, takeLock } from '../src/orchestrate/lock.js';
import { tempDir } from './helpers.js';

// L854 (retrait des vagues R5) : RunStore et ses cas sont retirés (plus aucun lecteur de .cadence/runs dans src/) ; restent les verrous.
describe('verrous', () => {
  it('un seul porteur ; un pid mort est retiré avec avertissement', () => {
    const file = join(tempDir(), 'orchestrate.lock');
    expect(takeLock(file, { pid: process.pid, wave: 'w1', started: 'now' })).toEqual({ ok: true });
    const second = takeLock(file, { pid: process.pid + 1, wave: 'w2', started: 'now' });
    expect(second.ok).toBe(false);
    expect(activeLock(file)?.wave).toBe('w1');
    releaseLock(file, process.pid);
    expect(activeLock(file)).toBeNull();

    writeFileSync(file, JSON.stringify({ pid: 99_999_999, wave: 'mort', started: 'avant' }));
    expect(activeLock(file)).toBeNull();
    const again = takeLock(file, { pid: process.pid, wave: 'w3', started: 'now' });
    expect(again).toEqual({ ok: true, stale: expect.objectContaining({ wave: 'mort' }) });
    releaseLock(file, process.pid + 5); // pas le sien : reste
    expect(activeLock(file)?.wave).toBe('w3');
  });
});
