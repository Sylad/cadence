import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { rebaseNotes } from '../src/orchestrate/integrate.js';
import { lotBranch, lotTreeDir, prepareTree } from '../src/orchestrate/worktree.js';
import { RunStore } from '../src/orchestrate/state.js';
import { git } from './orchestrate-harness.js';
import { gitRepo, tempDir } from './helpers.js';

// L538 — la ligne de base du cliquet (qualite-baseline.json) en conflit au rebase d'intégration : recalculée sur main + les baisses propres au lot.
const BASE = 'qualite-baseline.json';
type Mesure = Record<string, number>;
const bl = (m: Mesure) => `${JSON.stringify(Object.fromEntries(Object.entries(m).sort(([x], [y]) => (x < y ? -1 : 1))), null, 2)}\n`;
/** `null` : le fichier est supprimé ; une chaîne : le contenu brut (une version illisible). */
type Version = Mesure | string | null;
type Files = Record<string, string | null>;
const put = (dir: string, files: Files, message: string) => {
  for (const [f, text] of Object.entries(files)) {
    if (text === null) {
      git(dir, 'rm', '-q', '--', f);
      continue;
    }
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
    git(dir, 'add', '--', f);
  }
  git(dir, 'commit', '-q', '-m', message);
};
const text = (v: Version) => (v === null || typeof v === 'string' ? v : bl(v));

/** Un lot parti de `start` : ses commits (`lot`) puis un commit de main (`main`), le rebase n'a pas eu lieu. Les fichiers src/a.ts, b.ts, c.ts existent au départ. */
function scene(o: { start: Version; main: Version | Files; lot: (Version | Files)[]; startFiles?: Files }) {
  const repo = gitRepo();
  const as = (v: Version | Files): Files => (v === null || typeof v === 'string' || Object.values(v).some((x) => typeof x === 'number') ? { [BASE]: text(v as Version) } : (v as Files));
  put(repo, { 'src/a.ts': 'a\n', 'src/b.ts': 'b\n', 'src/c.ts': 'c\n', ...(o.start === null ? {} : { [BASE]: text(o.start) }), ...o.startFiles }, 'init');
  const store = new RunStore(tempDir(), 'w1');
  const t = { repo, dir: lotTreeDir(store.dir, 'p', 'L1'), branch: lotBranch('w1', 'p', 'L1'), base: 'main', lot: 'p:L1' };
  expect(prepareTree(t).ok).toBe(true);
  o.lot.forEach((v, i) => put(t.dir, as(v), `feat(L1): commit ${i + 1}`));
  put(repo, as(o.main), 'feat(L2): main');
  return { repo, t, read: () => readFileSync(join(t.dir, BASE), 'utf8'), shas: () => [git(repo, 'rev-parse', 'main'), git(repo, 'rev-parse', t.branch)] };
}

describe('L541 — la base fusionnée sans conflit par git', () => {
  const commits = (s: ReturnType<typeof scene>) => git(s.t.dir, 'log', '--format=%s', 'main..HEAD').split('\n');
  it('R8 — le journal dit la base recomposée sans conflit', () => {
    const notes = rebaseNotes({ kind: 'rebased', before: 'a', after: 'b', changelog: 0, baseline: 0, moved: 0, settled: false, silent: true }, 'p:L1');
    expect(notes).toEqual([`p:L1 ${BASE} : base recomposée sur main + baisses du lot (fusion sans conflit de git corrigée)`]);
  });
});
