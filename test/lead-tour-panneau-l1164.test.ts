import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L1164 (D-65, D-72) : `cadence lead tour --json --panneau` rend, sans la dérive, les seuls champs que lit le panneau des lots (parseLotsBoard),
// les mêmes valeurs et dans le même ordre que `--json`.

const TODAY = '2026-12-16';
afterEach(() => cleanupTempDirs());

const lot = (id: string, status: string, extra = '') => `  - id: ${id}\n    title: "Titre ${id}"\n    status: ${status}\n    estimate: 1\n${extra}`;

/** Un projet natif `name` sous `root` (dépôt git, un commit), plan donné. */
function project(root: string, name: string, lots: string): string {
  const dir = join(root, name);
  mkdirSync(join(dir, '.cadence'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, '.cadence/raf.yaml'), `version: 1\nproject: ${name}\nprefix: L\nlots:\n${lots}`);
  git('add', '-A');
  git('commit', '-q', '-m', 'plan');
  return dir;
}

async function tour(root: string, ...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const home = join(root, '.home');
  const code = await run(['lead', 'tour', ...args], {
    cwd: root,
    env: { RAF_TODAY: TODAY, CADENCE_HOME: home, OLLAMA_HOST: 'http://127.0.0.1:9' },
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => new Date(`${TODAY}T10:00:00`),
  });
  return { code, text: out.join('\n'), err: err.join('\n') };
}

/** Les champs d'une ligne de `--json` que lit le panneau, `doing` réduit à ses ids : ce que `--panneau` doit rendre à l'identique. */
const panelView = (row: Record<string, unknown>) => {
  const keep = ['project', 'error', 'progress', 'lots', 'closed', 'unpublished'];
  const view: Record<string, unknown> = Object.fromEntries(Object.entries(row).filter(([k]) => keep.includes(k)));
  view.doing = ((row.doing as { id: string }[] | undefined) ?? []).map((d) => ({ id: d.id }));
  return view;
};

/** Un dossier de lead : trois projets (priority: beta d'abord), un plan illisible, des lots en cours, à faire, clos aujourd'hui, à sous-lots. */
function lead(): string {
  const root = tempDir();
  writeFileSync(join(root, 'cadence.yaml'), 'priority: [beta]\n');
  project(root, 'alpha', lot('L1', 'doing') + lot('L2', 'todo', '    after: [L1]\n') + lot('L3', 'done', `    finished: ${TODAY}\n`));
  project(root, 'beta', lot('L7', 'todo', '    tasks:\n      - { id: 1, title: "Tâche 1", status: doing }\n      - { id: 2, title: "Tâche 2", status: done }\n') + lot('L8', 'dropped'));
  const broken = project(root, 'casse', lot('L1', 'todo'));
  writeFileSync(join(broken, '.cadence/raf.yaml'), 'lots: [');
  return root;
}

describe('cadence lead tour --json --panneau (L1164)', () => {
  it('rend, ligne à ligne et dans le même ordre, les champs du panneau de --json, et rien d’autre', async () => {
    const root = lead();
    const full = await tour(root, '--json');
    const panel = await tour(root, '--json', '--panneau');
    expect(full.code).toBe(0);
    expect(panel.code).toBe(0);
    const rows = JSON.parse(panel.text) as Record<string, unknown>[];
    expect(rows.map((r) => r.project)).toEqual(['beta', 'alpha', 'casse']);
    expect(rows).toEqual((JSON.parse(full.text) as Record<string, unknown>[]).map(panelView));
    // ni dérive, ni notes, ni état du dépôt, ni prochain lot, ni tirables : ce que le panneau ne lit pas n'est pas calculé
    for (const r of rows) for (const k of ['drift', 'notes', 'repo', 'next', 'free', 'head', 'noTest']) expect(r).not.toHaveProperty(k);
    expect(rows[1]).toMatchObject({ doing: [{ id: 'L1' }], progress: { done: 1, doing: 1, todo: 1 }, closed: [{ id: 'L3' }] });
    expect(rows[0]!.lots).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'L7/1', parent: 'L7' })]));
    expect(rows[2]!.error).toBeTruthy();
  });

  it('un cadence.yaml illisible : la même ligne d’erreur en tête que --json, puis les projets', async () => {
    const root = lead();
    writeFileSync(join(root, 'cadence.yaml'), 'priority: [beta\n');
    const full = JSON.parse((await tour(root, '--json')).text) as Record<string, unknown>[];
    const panel = JSON.parse((await tour(root, '--json', '--panneau')).text) as Record<string, unknown>[];
    expect(panel[0]).toMatchObject({ project: 'cadence.yaml' });
    expect(panel[0]!.error).toBeTruthy();
    expect(panel).toEqual(full.map(panelView));
  });

  it('un dossier qui est lui-même le projet : sa seule ligne, comme --json', async () => {
    const root = tempDir();
    const dir = project(root, 'seul', lot('L1', 'doing'));
    const full = JSON.parse((await tour(dir, '--json')).text) as Record<string, unknown>[];
    const panel = JSON.parse((await tour(dir, '--json', '--panneau')).text) as Record<string, unknown>[];
    expect(panel.map((r) => r.project)).toEqual(['seul']);
    expect(panel).toEqual(full.map(panelView));
  });

  it('rien n’est gardé d’une lecture à l’autre : un plan changé entre deux appels est relu tel quel', async () => {
    const root = lead();
    const before = JSON.parse((await tour(root, '--json', '--panneau')).text) as { project: string; doing: { id: string }[] }[];
    expect(before.find((r) => r.project === 'alpha')!.doing).toEqual([{ id: 'L1' }]);
    writeFileSync(join(root, 'alpha/.cadence/raf.yaml'), `version: 1\nproject: alpha\nprefix: L\nlots:\n${lot('L1', 'done', `    finished: ${TODAY}\n`)}${lot('L2', 'doing')}`);
    const after = JSON.parse((await tour(root, '--json', '--panneau')).text) as { project: string; doing: { id: string }[]; lots: { id: string }[] }[];
    const alpha = after.find((r) => r.project === 'alpha')!;
    expect(alpha.doing).toEqual([{ id: 'L2' }]);
    expect(alpha.lots.map((l) => l.id)).toEqual(['L2']);
  });

  it.each([
    [['--panneau'], "--panneau ne va qu'avec --json"],
    [['--json', '--panneau', '--court'], '--panneau ne va pas avec --court ni --lu'],
    [['--panneau', '--court', '--lu', '2'], '--panneau ne va pas avec --court ni --lu'],
    [['--json', '--panneau', '--idle', '3'], '--idle ne va pas avec --panneau'],
  ])('%j est refusé, rien n’est écrit sur la sortie', async (args, said) => {
    const root = lead();
    const r = await tour(root, ...args);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(said);
    expect(r.text).toBe('');
  });
});
