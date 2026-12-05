import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { gitRepo } from './helpers.js';

// L467 — sonde des bords des gains rapides (section « Gains rapides » de session start) : estimation illisible sous toutes ses formes, fuite du marqueur
// dans le plan. raf quickwins, --max et --by sont retirés en 3.1.0 (L1040), leurs bords avec eux.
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
const setEstimate = (dir: string, v: string | null) => edit(dir, (t) => t.replace(/\n(\s+)estimate: 1\n/, v === null ? '\n' : `\n$1estimate: ${v}\n`));

describe('bords — estimation illisible', () => {
  for (const [label, v] of [['absente', null], ['nulle', '0'], ['négative', '-2'], ['null', 'null'], ['chaîne', '"0.1"'], ['liste', '[1]'], ['booléen', 'true']] as const) {
    it(`estimation ${label} — prêt non estimé, jamais gain rapide par taille`, () => {
      const dir = project();
      cadence(dir, 'add', 'Sans');
      setEstimate(dir, v);
      const out = gains(dir);
      expect(out).toMatch(/Non estimés\n\s+L1  Sans$/);
      expect(out).not.toContain('(1 j)');
      expect(out.split('Non estimés')[0]).not.toContain('Sans');
    });
  }
  it('estimation .inf — ni gain rapide ni plantage', () => {
    const dir = project();
    cadence(dir, 'add', 'Inf');
    setEstimate(dir, '.inf');
    const r = cadence(dir, 'session', 'start');
    expect(r.code).toBe(0);
    expect(gains(dir).split('Non estimés')[0]).not.toContain('Inf');
  });
  it('estimation .nan — ne devient pas un gain rapide', () => {
    const dir = project();
    cadence(dir, 'add', 'Nan');
    setEstimate(dir, '.nan');
    const r = cadence(dir, 'session', 'start');
    expect(r.code).toBe(0);
    expect(gains(dir).split('Non estimés')[0]).not.toContain('Nan');
  });
  it('estimation 1 écrite explicitement — estimé : ni gain rapide (au-delà de 0,25 j) ni sous Non estimés', () => {
    const dir = project();
    cadence(dir, 'add', 'Un');
    expect(gains(dir)).toBe('');
    cadence(dir, 'add', 'Quart', '--estimate', '0.25');
    expect(gains(dir)).toBe('  L2  Quart  (0.25 j)');
  });
  it('sans estimation et ⚡ — une seule fois, sans « (1 j) », pas sous Non estimés', () => {
    const dir = project();
    cadence(dir, 'add', 'Flag', '--quickwin');
    setEstimate(dir, null);
    expect(gains(dir)).toBe('  ⚡ L1  Flag');
  });
});

describe('bords — le marqueur ne fuit pas dans le plan', () => {
  it('un raf note sur un lot sans estimate ne réécrit pas unestimated ni estimate: 1', () => {
    const dir = project();
    cadence(dir, 'add', 'Sans');
    setEstimate(dir, null);
    cadence(dir, 'note', 'L1', 'une note');
    const t = readFileSync(join(dir, PLAN), 'utf8');
    expect(t).not.toContain('unestimated');
    expect(t).not.toMatch(/estimate: 1\b/);
  });
  it('raf show / list --json / gantt sur un lot sans estimate ne mentionnent pas unestimated', () => {
    const dir = project();
    cadence(dir, 'add', 'Sans');
    setEstimate(dir, null);
    for (const a of [['show', 'L1'], ['list', '--json'], ['list'], ['now']]) expect(cadence(dir, ...a).out).not.toContain('unestimated');
  });
});

describe('bords — session start', () => {
  it('un lot ⚡ non estimé seul — la section est affichée, sans ligne « aucun gain rapide prêt »', () => {
    const dir = project();
    cadence(dir, 'add', 'Flag', '--quickwin');
    const out = cadence(dir, 'session', 'start').out;
    expect(out).toContain('Gains rapides');
    expect(out).not.toContain('aucun gain rapide prêt');
  });
  it('titre contenant « Non estimés » ou deux espaces en tête — la section reste lisible', () => {
    const dir = project();
    cadence(dir, 'add', 'Petit', '--estimate', '0.1');
    const out = cadence(dir, 'session', 'start').out;
    expect(out).toMatch(/L1  Petit/);
  });
  it('lot en cours seul (petit) — pas de section Gains rapides', () => {
    const dir = project();
    cadence(dir, 'add', 'Petit', '--estimate', '0.1');
    cadence(dir, 'start', 'L1');
    expect(cadence(dir, 'session', 'start').out).not.toContain('Gains rapides');
  });
  it('plan vide — session start passe, pas de section', () => {
    const dir = project();
    const r = cadence(dir, 'session', 'start');
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('Gains rapides');
  });
});
