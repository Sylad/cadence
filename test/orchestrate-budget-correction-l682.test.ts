import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { gitRepo } from './helpers.js';

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-12' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-12T10:00:00') }) as number;
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un dépôt avec un plan et le dossier du cycle. */
function depot(): string {
  const dir = gitRepo();
  mkdirSync(join(dir, 'src/orchestrate/cycle'), { recursive: true });
  raf(dir, 'init', '--project', 'demo', '--no-hook');
  return dir;
}
const estimateOf = (dir: string, id: string) => Number(new RegExp(`id: ${id}\\n(?:.*\\n)*?\\s+estimate: ([\\d.]+)`).exec(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8'))?.[1]);

describe("raf add : l'estimate d'un lot qui cite le cycle n'est plus doublée (L708, retire le doublement de L682)", () => {
  it("R5 — un titre qui cite src/orchestrate/cycle/ garde l'estimate donnée, ou celle par défaut, et rien n'est dit sur stderr", () => {
    const dir = depot();
    const a = raf(dir, 'add', 'Budget : réserve prise dans src/orchestrate/cycle/budget.ts', '--estimate', '0.25');
    expect(a.code).toBe(0);
    expect(estimateOf(dir, 'L1')).toBe(0.25);
    expect(a.err).not.toContain('estimate doublée');
    raf(dir, 'add', 'src/orchestrate/cycle/review.ts');
    expect(estimateOf(dir, 'L2')).toBe(1);
  });
});
