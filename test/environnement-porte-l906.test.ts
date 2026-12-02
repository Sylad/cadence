// L906 : la porte remet à niveau elle-même un node_modules en retard sur son package-lock.json (npm ci du dossier, lockfile seul), puis joue ; elle ne
// rend la main que si npm ci échoue, et dit pourquoi. Vécu 26-11 sur maritime : run rendu environnement-perime (489 écarts dans services/api, lot qui ne
// touchait que le frontend), verify --gate du lead refusé pareil.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPorteConfig } from '../src/porte-config.js';
import { readVerifyConfig } from '../src/verify-config.js';
import { verifyGate } from '../src/verify-gate.js';
import { remettreANiveau } from '../scripts/environnement-porte.mjs';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const lockfile = (paquets: Record<string, string>) =>
  JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'x' }, ...Object.fromEntries(Object.entries(paquets).map(([n, v]) => [`node_modules/${n}`, { version: v }])) } });

/** Un faux `npm` seul devant /usr/bin : `npm ci` note son dossier dans `log`, puis refait node_modules d'après package-lock.json, ou échoue (`echec`). */
function fauxNpm(echec = false): { env: Record<string, string | undefined>; appels: () => string[] } {
  const bin = join(tempDir(), 'bin'), log = join(bin, 'npm.log');
  mkdirSync(bin);
  const corps = echec
    ? 'rm -rf node_modules\necho "npm error code ERESOLVE"\necho "npm error ERESOLVE could not resolve maplibre-gl@6.19.0" >&2\nexit 1\n'
    : 'rm -rf node_modules && mkdir node_modules && cp package-lock.json node_modules/.package-lock.json\n';
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$PWD $*" >> ${log}\n${corps}`);
  chmodSync(join(bin, 'npm'), 0o755);
  return { env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` }, appels: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []) };
}

/** Un dossier de projet : package-lock.json demandé, node_modules/.package-lock.json installé. */
function projet(d: string, voulu: Record<string, string>, installe: Record<string, string>): string {
  mkdirSync(join(d, 'node_modules'), { recursive: true });
  writeFileSync(join(d, 'package.json'), JSON.stringify({ name: 'x' }));
  writeFileSync(join(d, 'package-lock.json'), lockfile(voulu));
  writeFileSync(join(d, 'node_modules', '.package-lock.json'), lockfile(installe));
  return d;
}

describe('remettreANiveau : npm ci dans le seul dossier en retard', () => {
  it('cas maritime : services/api en retard, frontend à jour : npm ci joué dans services/api seulement, avec son temps, puis plus rien de périmé', () => {
    const racine = tempDir(), npm = fauxNpm();
    const api = projet(join(racine, 'services', 'api'), { express: '5.1.0' }, { express: '4.21.0' });
    projet(join(racine, 'frontend'), { 'maplibre-gl': '6.19.0' }, { 'maplibre-gl': '6.19.0' });
    const r = remettreANiveau({ qui: 'porte du run', racine, env: npm.env, node: null });
    expect(npm.appels()).toEqual([`${api} ci`]);
    expect(r.problemes).toEqual([]);
    expect(r.remis).toEqual([{ dossier: api, ecarts: 1, ms: expect.any(Number) }]);
    expect(r.lignes).toHaveLength(1);
    expect(r.lignes[0]).toMatch(new RegExp(`^porte du run : services/api/node_modules en retard sur services/api/package-lock\\.json \\(1 écart\\(s\\)\\) : npm ci joué dans ${api} \\(\\d+,\\d s\\)$`));
  });

  it('deux dossiers en retard : un npm ci chacun, et le temps total ajouté à la porte', () => {
    const racine = tempDir(), npm = fauxNpm();
    const api = projet(join(racine, 'api'), { a: '2.0.0' }, { a: '1.0.0' }), web = projet(join(racine, 'web'), { b: '2.0.0' }, { b: '1.0.0' });
    const r = remettreANiveau({ qui: 'q', racine, env: npm.env, node: null });
    expect(npm.appels().sort()).toEqual([`${api} ci`, `${web} ci`]);
    expect(r.problemes).toEqual([]);
    expect(r.lignes.at(-1)).toMatch(/^q : remise à niveau, temps ajouté à la porte : \d+,\d s$/);
  });

  it('à jour : pas de npm ci, aucune ligne', () => {
    const racine = tempDir(), npm = fauxNpm();
    projet(racine, { a: '1.0.0' }, { a: '1.0.0' });
    const r = remettreANiveau({ qui: 'q', racine, env: npm.env, node: null });
    expect(npm.appels()).toEqual([]);
    expect(r).toEqual({ problemes: [], remis: [], lignes: [] });
  });

  it('npm ci en échec : la cause (dossier, code, fin de sortie, écarts lus) rendue avec la remise à niveau à la main', () => {
    const racine = tempDir(), npm = fauxNpm(true);
    const api = projet(join(racine, 'services', 'api'), { 'maplibre-gl': '6.19.0' }, { 'maplibre-gl': '5.24.0' });
    const r = remettreANiveau({ qui: 'porte du run', racine, env: npm.env, node: null });
    expect(r.remis).toEqual([]);
    expect(r.problemes).toHaveLength(1);
    expect(r.problemes[0].probleme).toMatch(/^npm ci a échoué dans services\/api \(code 1, \d+,\d s\), joué par la porte parce que services\/api\/node_modules n'est pas à jour/);
    expect(r.problemes[0].probleme).toContain('maplibre-gl 5.24.0 installé, 6.19.0 au lockfile');
    expect(r.problemes[0].probleme).toContain('| npm error ERESOLVE could not resolve maplibre-gl@6.19.0');
    expect(r.problemes[0].remede).toBe(`cd ${api} && npm ci`);
    expect(r.lignes).toEqual([expect.stringMatching(/^porte du run : npm ci en échec dans services\/api \(code 1, \d+,\d s\) — la porte n'est pas jouée$/)]);
  });

  it('npm introuvable sur le PATH de la porte : rendu avec la cause (code 127)', () => {
    const racine = tempDir();
    projet(racine, { a: '2.0.0' }, { a: '1.0.0' });
    const r = remettreANiveau({ qui: 'q', racine, env: { ...process.env, PATH: join(tempDir(), 'vide') }, node: null });
    expect(r.problemes[0].probleme).toMatch(/^npm ci a échoué dans \. \(code 127/);
  });
});

/** Un dépôt propre dont la porte est `true` et dont node_modules est en retard sur package-lock.json. */
function depotEnRetard(): { repo: string; sha: string } {
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), 'orchestrate:\n  test: "true"\n');
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');
  writeFileSync(join(repo, 'package-lock.json'), lockfile({ tailwindcss: '4.1.0' }));
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'x' }));
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'init');
  mkdirSync(join(repo, 'node_modules'));
  writeFileSync(join(repo, 'node_modules', '.package-lock.json'), lockfile({ tailwindcss: '3.4.17' }));
  return { repo, sha: git(repo, 'rev-parse', 'HEAD') };
}

async function gate(repo: string, sha: string, env: Record<string, string | undefined>) {
  const lines: string[] = [];
  const f = join(repo, 'cadence.yaml');
  const code = await verifyGate({ repo, sha, config: readPorteConfig(f), verify: readVerifyConfig(f), out: (l) => lines.push(l), env });
  return { code, lines, text: lines.join('\n') };
}

describe('verify --gate (L906)', () => {
  it('node_modules en retard : npm ci joué dans le dossier, puis la porte jouée (vert)', async () => {
    const { repo, sha } = depotEnRetard(), npm = fauxNpm();
    const r = await gate(repo, sha, npm.env);
    expect(npm.appels()).toEqual([`${repo} ci`]);
    expect(r.code).toBe(0);
    const ci = r.lines.findIndex((l) => l.includes('npm ci joué dans')), vert = r.lines.indexOf(`verify --gate ${sha.slice(0, 7)} : vert`);
    expect(ci).toBeGreaterThan(-1);
    expect(vert).toBeGreaterThan(ci); // npm ci, puis la porte
    expect(r.text).toContain('✓ tests (true)');
    expect(r.text).not.toContain('périmé');
  });

  it('npm ci en échec : rien n\'est joué, code 2, la cause dite', async () => {
    const { repo, sha } = depotEnRetard(), npm = fauxNpm(true);
    const r = await gate(repo, sha, npm.env);
    expect(r.code).toBe(2);
    expect(r.text).toContain(`verify --gate ${sha.slice(0, 7)} : npm ci en échec dans . (code 1`);
    expect(r.text).toContain(`verify --gate ${sha.slice(0, 7)} : environnement périmé, rien n'est joué`);
    expect(r.text).toContain('npm ci a échoué dans . (code 1');
    expect(r.text).toContain('| npm error ERESOLVE could not resolve');
    expect(r.text).toContain(`remise à niveau : cd ${repo} && npm ci`);
    expect(r.text).not.toMatch(/✓|✗/);
  });

  it('à jour : pas de npm ci, la porte joue', async () => {
    const { repo, sha } = depotEnRetard(), npm = fauxNpm();
    writeFileSync(join(repo, 'node_modules', '.package-lock.json'), lockfile({ tailwindcss: '4.1.0' }));
    const r = await gate(repo, sha, npm.env);
    expect(npm.appels()).toEqual([]);
    expect(r.code).toBe(0);
    expect(r.text).not.toContain('npm ci');
  });
});
