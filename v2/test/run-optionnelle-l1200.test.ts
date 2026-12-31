// L1200 (preuve 2 du plan, .cadence/raf.yaml L1200) : `cadence run` refusé au lancement après un npm ci réussi, parce qu'une dépendance optionnelle
// réservée à un autre système (`os`, celui de fsevents dans le package-lock.json de cadence), que npm saute, était dite absente. Vrai processus, vrai
// npm (hors ligne) ; le claude du PATH échoue en disant qu'il a été appelé : le run est alors allé au-delà du lancement.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { envNpm, reglagesHostiles } from '../../test/env-npm.js';
import { depot, etats, git, sortieProcessus } from './run-outils.js';
import { dossierTemp } from './temp.js';

const FOND = join(import.meta.dirname, 'fond');
const DE_CADENCE = (JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'package-lock.json'), 'utf8')) as { packages: Record<string, { os?: string[] }> }).packages;
const AUTRE_OS = ['node_modules/fsevents', 'node_modules/@esbuild/linux-x64'].map((k) => DE_CADENCE[k]!.os!).find((os) => !os.includes(process.platform))!;

it('node_modules en retard, optionnelle d\'un autre système : npm ci joué, réussi, et la session est lancée', { timeout: 60_000 }, async () => {
  Object.entries(reglagesHostiles(AUTRE_OS[0]!)).forEach(([k, v]) => vi.stubEnv(k, v)); // revue : les réglages npm de qui lance la suite sont écartés
  const repo = depot('test -f fait.txt'), env = envNpm();
  const paquet = (nom: string, pj: object) => { mkdirSync(join(repo, nom), { recursive: true }); writeFileSync(join(repo, nom, 'package.json'), JSON.stringify({ name: nom, version: '1.0.0', ...pj })); };
  paquet('natif', { os: AUTRE_OS });
  paquet('socle', {});
  paquet('.', { name: 'app', dependencies: { socle: 'file:./socle' }, optionalDependencies: { natif: 'file:./natif' } });
  execFileSync('npm', ['install'], { cwd: repo, env, stdio: 'pipe' });
  git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'dépendances');
  rmSync(join(repo, 'node_modules', 'socle')); // en retard : le lancement doit jouer npm ci
  const bin = dossierTemp('l1200-bin-');
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "claude appelé" >&2; exit 3\n', { mode: 0o755 });
  const r = await sortieProcessus(spawn(process.execPath, ['--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs'), 'run', 'x'], { cwd: repo, env: { ...env, PATH: `${bin}:${process.env.PATH}` } }));
  const sortie = r.sortie + r.err, [e] = etats(repo);
  expect(sortie).toContain('npm ci joué');
  expect(sortie).not.toContain('natif absent');
  expect(e!.etat, sortie).not.toBe('environnement-perime');
  expect(e!.perime_au_lancement).toBeUndefined();
  expect(e!.passes.length, sortie).toBeGreaterThan(0); // une session a été lancée
  expect(existsSync(join(e!.worktree, 'node_modules', 'natif'))).toBe(false); // npm l'a bien sautée
});
