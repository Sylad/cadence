// L1330 (revue de L1308, D2 et Codex D2) : une ligne allongée dans un lot passe la porte verte de cadence run ; sa hausse n'arrivait ni au journal ni au
// détail de l'état integre. Le vrai cliquet (ESLint, knip, jscpd) est la porte du run ; 1007 → 1011 colonnes, les chiffres de L1266 (30-12, v2/src/run/run.ts).
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { executerRun } from '../src/run/run.js';
import { depot, fauxClaude, git, io } from './run-outils.js';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const QUALITE = join(REPO, 'scripts/qualite.mjs');
const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const RUN = 'src/run.ts';
// jscpd n'écrit pas de rapport sans fichier d'une taille minimale : cent instructions distinctes avant la ligne longue
const long = (n: number) => `let x = 0;\n${Array.from({ length: 100 }, (_, i) => `x += ${i};\n`).join('')}${'x'.padEnd(155 + n, ' ')}+= 1;\nconsole.log(x);\n`;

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
  const e = executerRun({ repo, demande: 'Allonge', lot: 'L9', exec: fauxClaude([allonge]), out });
  expect(e.etat, l.join('\n')).toBe('integre');
  const hausse = `À surveiller : eslint|${RUN}|cadence/max-len|total : 1007 → 1011`;
  expect(l.filter((x) => x === hausse), l.join('\n')).toHaveLength(1);
  expect((e.detail ?? '').split('\n')).toContain(`${hausse} — à relire`);
});
