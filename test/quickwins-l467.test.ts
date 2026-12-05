import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { gitRepo } from './helpers.js';

// L467 — les gains rapides : les lots prêts de petite estimation (ou ⚡), avec les non estimés, dans la section « Gains rapides » de session start.
// La commande raf quickwins (et ses --by, --max) est retirée en 3.1.0 (L1040) : la règle n'est plus lue que par session start.
const PLAN = '.cadence/raf.yaml';
const EXTRAS = 'plan:\n  extras:\n    theme: { enum: [infra, ui, data] }\n    owner: { default: claude }\n';

function cadence(cwd: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd, env: { RAF_TODAY: '2026-11-03' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-03T09:00:00') }) as number;
  return { code, out: out.join('\n'), err: err.join('\n') };
}

function project(yaml = EXTRAS) {
  const dir = gitRepo();
  writeFileSync(join(dir, 'cadence.yaml'), yaml);
  cadence(dir, 'init', '--project', 'demo', '--no-hook');
  return dir;
}
const edit = (dir: string, fn: (t: string) => string) => writeFileSync(join(dir, PLAN), fn(readFileSync(join(dir, PLAN), 'utf8')));

/** La section « Gains rapides » de session start, sans son titre ; '' quand elle est absente. */
const gains = (dir: string): string => cadence(dir, 'session', 'start').out.split('\nGains rapides\n')[1]?.split('\n\n')[0] ?? '';

describe('R1 — quels lots sont des gains rapides', () => {
  it('R1 — un lot prêt de 0,25 j y est, 0,26 j non, un lot ⚡ gros y est', () => {
    const dir = project();
    cadence(dir, 'add', 'Petit', '--estimate', '0.25');
    cadence(dir, 'add', 'Moyen', '--estimate', '0.26');
    cadence(dir, 'add', 'Drapeau', '--estimate', '3', '--quickwin');
    const out = gains(dir);
    expect(out).toContain('L1  Petit');
    expect(out).not.toContain('Moyen');
    expect(out).toContain('⚡ L3  Drapeau');
  });
  it('R1 — un lot bloqué par un after ouvert, en cours, terminé ou récurrent n’y est pas ; livré, la dépendance le libère', () => {
    const dir = project();
    cadence(dir, 'add', 'Base', '--estimate', '0.1');
    cadence(dir, 'add', 'Après', '--estimate', '0.1', '--after', 'L1');
    cadence(dir, 'add', 'Récurrent', '--estimate', '0.1', '--every', '7');
    cadence(dir, 'add', 'En cours', '--estimate', '0.1');
    cadence(dir, 'start', 'L4');
    let out = gains(dir);
    expect(out).toContain('L1  Base');
    expect(out).not.toMatch(/L2 |Récurrent|En cours/);
    edit(dir, (t) => t.replace(/(- id: L1\n\s+title: Base\n\s+status: )todo/, '$1done'));
    out = gains(dir);
    expect(out).not.toContain('Base');
    expect(out).toContain('L2  Après');
  });
  it('R1 — rien de prêt : pas de section', () => {
    expect(gains(project())).toBe('');
  });
});

describe('R3 — les non estimés', () => {
  it('R3 — un lot prêt sans estimate est listé à part, jamais comme gain rapide ; ⚡ sans estimate reste un gain rapide', () => {
    const dir = project();
    cadence(dir, 'add', 'Sans', '--estimate', '1');
    cadence(dir, 'add', 'Flag', '--quickwin');
    cadence(dir, 'add', 'Bloqué', '--after', 'L1');
    edit(dir, (t) => t.replace(/\n\s+estimate: 1\n(\s+quickwin: true\n)?/g, (m, q) => `\n${q ?? ''}`));
    const out = gains(dir);
    expect(out).toMatch(/Non estimés\n\s+L1  Sans/);
    expect(out).not.toMatch(/Non estimés[\s\S]*(Flag|Bloqué)/);
    expect(out).toContain('⚡ L2  Flag');
    expect(out.split('Non estimés')[0]).not.toContain('L1  Sans');
  });
  it('R3 — l’absence d’estimation n’apparaît pas dans raf list --json', () => {
    const dir = project();
    cadence(dir, 'add', 'Sans');
    edit(dir, (t) => t.replace(/\n\s+estimate: 1\n/, '\n'));
    const lot = JSON.parse(cadence(dir, 'list', '--json').out)[0];
    expect(Object.keys(lot)).not.toContain('unestimated');
  });
});

describe('R4 — lu par session start', () => {
  it('R4 — la section « Gains rapides » liste les gains rapides prêts et les non estimés ; absente sans eux', async () => {
    const dir = project();
    expect(cadence(dir, 'session', 'start').out).not.toContain('Gains rapides');
    cadence(dir, 'add', 'Petit', '--estimate', '0.1');
    cadence(dir, 'add', 'Gros', '--estimate', '2');
    const out = cadence(dir, 'session', 'start').out;
    expect(out).toMatch(/Gains rapides[^\n]*\n\s+L1  Petit/);
    expect(out.split('Gains rapides')[1].split('\n\n')[0]).not.toContain('Gros');
  });
  it('R4 — un prêt sans estimation y figure sous « Non estimés »', () => {
    const dir = project();
    cadence(dir, 'add', 'Sans');
    edit(dir, (t) => t.replace(/\n\s+estimate: 1\n/, '\n'));
    const out = cadence(dir, 'session', 'start').out;
    expect(out).toMatch(/Gains rapides[^\n]*\n\s+Non estimés\n\s+L1  Sans/);
  });
});
