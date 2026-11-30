import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { run } from '../src/cli.js';
import { tempDir } from './helpers.js';

const VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

async function raf(cwd: string, argv: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd, env: process.env, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-10-27T12:00:00Z') });
  return { code, out, err };
}

describe('L376 — raf --version, raf -v et le dossier de projet introuvable (accrocs A3 et A9)', () => {
  it('R1 — raf --version et raf -v répondent la version du paquet, comme cadence --version, code 0', async () => {
    for (const flag of ['--version', '-v']) {
      const r = await raf(tempDir(), [flag]);
      expect(r.code).toBe(0);
      expect(r.out).toEqual([VERSION]);
      expect(r.err).toEqual([]);
    }
  });

  it('R2 — la version ne se lit qu\'en premier argument : « raf show --version » reste une option inconnue', async () => {
    const r = await raf(tempDir(), ['show', '--version']);
    expect(r.code).toBe(2);
    expect(r.out).not.toContain(VERSION);
  });

});
