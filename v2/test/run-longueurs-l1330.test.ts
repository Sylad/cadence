// L1330 (revue de L1308, D2 et Codex D2) : une ligne allongée dans un lot passe la porte verte de cadence run ; sa hausse n'arrivait ni au journal ni au
// détail de l'état integre. Le vrai cliquet (ESLint, knip, jscpd) est la porte du run ; 1007 → 1011 colonnes, les chiffres de L1266 (30-12, v2/src/run/run.ts).
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import { haussesEnDernier } from '../../scripts/qualite.mjs';
import { executerRun } from '../src/run/run.js';
import { relaiDuDetail } from '../src/run/relais.js';
import { depot, fauxClaude, git, io } from './run-outils.js';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const QUALITE = join(REPO, 'scripts/qualite.mjs');
const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const RUN = 'src/run.ts';
// jscpd n'écrit pas de rapport sans fichier d'une taille minimale : cent instructions distinctes avant la ligne longue
const long = (n: number) => `let x = 0;\n${Array.from({ length: 100 }, (_, i) => `x += ${i};\n`).join('')}${'x'.padEnd(155 + n, ' ')}+= 1;\nconsole.log(x);\n`;

// Relecture du 31-12 (défaut 1) : la ligne de fin ne garde que les 8 premières lignes d'un détail long, neuf hausses en tête en sortaient tout le reste.
it('les hausses ferment le détail : la ligne de fin montre d\'abord ce que la session a corrigé ou résolu', () => {
  const hausses = Array.from({ length: 9 }, (_, i) => `À surveiller : eslint|src/f${i}.ts|cadence/max-len|total : 1007 → 1011 — à relire`);
  const autres = ['analyse : config changée : lint — à relire', 'conflit résolu par la session', ...Array.from({ length: 6 }, (_, i) => `ligne ${i}`)];
  const dir = mkdtempSync(join(tmpdir(), 'l1330-'));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const detail = haussesEnDernier([...hausses, ...autres]);
  expect(detail).toEqual([...autres, ...hausses]);
  expect(relaiDuDetail({ detail: detail.join('\n'), fichier: join(dir, 'e.json') })).toContain(autres.join('\n'));
});

it('cadence run : la hausse passée par la porte verte est au journal, une fois, et au détail de l\'état integre', { timeout: 180_000 }, () => {
  // le worktree du run n'a pas les outils du dépôt jetable : la porte les relie avant de jouer le cliquet
  const repo = depot(`ln -sfn ${join(REPO, 'node_modules')} node_modules && node ${QUALITE} --contre main`);
  rmSync(join(repo, 'node_modules'), { recursive: true });
  symlinkSync(join(REPO, 'node_modules'), join(repo, 'node_modules'));
  cpSync(join(REPO, 'eslint.config.mjs'), join(repo, 'eslint.config.mjs'));
  writeFileSync(join(repo, 'knip.json'), JSON.stringify({ entry: [RUN], project: ['src/**/*.ts'], ignoreDependencies: ['.*'] }));
  writeFileSync(join(repo, '.jscpd.json'), readFileSync(join(REPO, '.jscpd.json'), 'utf8').replace(/"path": \[[^\]]*\]/, '"path": ["src"]'));
  writeFileSync(join(repo, 'package.json'), '{"name":"p","type":"module"}\n');
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, RUN), long(1007));
  execFileSync(process.execPath, [QUALITE, '--init'], { cwd: repo });
  git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'projet');

  const { l, out } = io();
  const allonge = (cwd: string) => { writeFileSync(join(cwd, RUN), long(1011)); git(cwd, ...ID, 'commit', '-qam', 'feat(L9): run.ts'); };
  // la porte refuse d'abord un fichier mort, que la session retire : le détail dit la correction avant la hausse
  const mort = (cwd: string) => { writeFileSync(join(cwd, 'src/mort.ts'), 'export const mort = 1;\n'); git(cwd, 'add', 'src'); allonge(cwd); };
  const retire = (cwd: string) => { git(cwd, 'rm', '-q', 'src/mort.ts'); git(cwd, ...ID, 'commit', '-qm', 'fix(L9): mort'); };
  const e = executerRun({ repo, demande: 'Allonge', lot: 'L9', exec: fauxClaude([mort, retire]), out });
  expect(e.etat, l.join('\n')).toBe('integre');
  const hausse = `À surveiller : eslint|${RUN}|cadence/max-len|total : 1007 → 1011`;
  expect(l.filter((x) => x === hausse), l.join('\n')).toHaveLength(1);
  const detail = (e.detail ?? '').split('\n');
  expect(detail[0]).toMatch(/^porte rouge \(.*corrigée par la session/);
  expect(detail.at(-1)).toBe(`${hausse} — à relire`);
});
