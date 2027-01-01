// L1305 (D-131, D-135) — « le même contenu de code » (scripts/contenu-code.mjs) et le contrôle que les workflows en font avant de sauter la suite
// (scripts/suite-verte.mjs, joué par tests.yml et publish.yml). La forme des runs est celle de l'API GitHub que lit déjà l'étape du cliquet de
// tests.yml (`.workflow_runs[].head_sha`) ; les vraies versions de ce dépôt servent d'entrée réelle.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ecartDeCode } from '../scripts/contenu-code.mjs';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);
const RACINE = join(import.meta.dirname, '..');
const git = (dir: string, ...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

function ecrire(dir: string, fichiers: Record<string, string>, message: string): string {
  for (const [f, t] of Object.entries(fichiers)) {
    mkdirSync(join(dir, f, '..'), { recursive: true });
    writeFileSync(join(dir, f), t);
  }
  git(dir, 'add', '-A');
  commit(dir, message);
  return git(dir, 'rev-parse', 'HEAD');
}

const paquet = (version: string, plus = {}) => json({ name: 'acme', version, dependencies: { yaml: '2.0.0' }, ...plus });
const CODE = {
  'package.json': paquet('1.0.0'), 'package-lock.json': json({ name: 'acme', version: '1.0.0', packages: { '': { name: 'acme', version: '1.0.0' }, 'node_modules/yaml': { version: '2.0.0' } } }),
  '.claude-plugin/marketplace.json': json({ name: 'mk', plugins: [{ name: 'acme', version: '1.0.0' }] }),
  'CHANGELOG.md': 'a\n', 'docs/whats-new.md': 'a\n', 'docs/guide.md': 'a\n', 'changelog.d/L1.md': '### Fixed\n\n- x\n', 'changelog.d/README.md': 'r\n', 'src/a.ts': 'export const a = 1;\n', '.cadence/raf.yaml': 'lots: []\n',
};
const VERSION = {
  'package.json': paquet('1.0.1'), 'package-lock.json': CODE['package-lock.json'].replaceAll('"1.0.0"', '"1.0.1"'),
  '.claude-plugin/marketplace.json': CODE['.claude-plugin/marketplace.json'].replace('1.0.0', '1.0.1'), 'CHANGELOG.md': 'b\n', 'docs/whats-new.md': 'b\n',
};

/** Un dépôt, son commit de code et le commit de version posé dessus, tagué v1.0.1. */
function depot() {
  const dir = gitRepo();
  const code = ecrire(dir, CODE, 'feat(L1): a');
  rmSync(join(dir, 'changelog.d/L1.md'));
  const version = ecrire(dir, VERSION, 'release: 1.0.1');
  git(dir, 'tag', 'v1.0.1');
  return { dir, code, version };
}

describe('L1305 — ecartDeCode : le premier fichier de code qui diffère', () => {
  it('de vraies publications de ce dépôt : release 3.3.0 et 3.1.1 ont le code de leur parent ; 3.2.1 portait aussi un dossier de publication', () => {
    for (const s of ['94fd8baea29', '22a7a73efda']) expect(ecartDeCode(RACINE, `${s}^`, s), s).toBeNull();
    expect(ecartDeCode(RACINE, '07795f62d68^', '07795f62d68')).toBe('docs/v2/publications/3.2.1.md');
    expect(ecartDeCode(RACINE, '22a7a73efda', '94fd8baea29')).toEqual(expect.any(String));
  });

  it('commit de version et commits de plan : même code', () => {
    const { dir, code, version } = depot();
    expect(ecartDeCode(dir, code, version)).toBeNull();
    const plan = ecrire(dir, { '.cadence/raf.yaml': 'lots: [1]\n', '.cadence/gantt.html': 'g\n', '.cadence/connaissances.md': 'c\n', '.cadence/demandes/D-1.json': '{}\n' }, 'plan: x');
    expect(ecartDeCode(dir, code, plan)).toBeNull();
    // un plan rangé ailleurs n'est du plan que si on le dit
    const ailleurs = ecrire(dir, { 'docs/raf/raf.yaml': 'lots: []\n' }, 'plan: y');
    expect(ecartDeCode(dir, plan, ailleurs)).toBe('docs/raf/raf.yaml');
    expect(ecartDeCode(dir, plan, ailleurs, 'docs/raf/raf.yaml')).toBeNull();
  });

  it.each<[string, Record<string, string>, string]>([
    ['un octet de source', { 'src/a.ts': 'export const a = 2;\n' }, 'src/a.ts'],
    ['une page de docs', { 'docs/guide.md': 'b\n' }, 'docs/guide.md'],
    ['une dépendance', { 'package.json': paquet('1.0.0', { dependencies: { yaml: '2.0.1' } }) }, 'package.json'],
    ['la version d’une dépendance du lock', { 'package-lock.json': CODE['package-lock.json'].replace('"2.0.0"', '"2.0.1"') }, 'package-lock.json'],
    ['un manifeste illisible', { 'package.json': '{' }, 'package.json'],
    ['un fragment ajouté', { 'changelog.d/L2.md': 'x\n' }, 'changelog.d/L2.md'],
    ['un fichier voisin du plan', { '.cadence/carte.md': 'x\n' }, '.cadence/carte.md'],
    ['un fichier accentué', { 'src/été.ts': 'x\n' }, 'src/été.ts'],
  ])('%s : c’est du code', (_n, fichiers, attendu) => {
    const { dir, code } = depot();
    git(dir, 'checkout', '-q', '--detach', code);
    expect(ecartDeCode(dir, code, ecrire(dir, fichiers, 'x'))).toBe(attendu);
  });

  it('le mode d’un fichier, le README des fragments retiré, un sha inconnu : jamais « même code »', () => {
    const { dir, code } = depot();
    git(dir, 'checkout', '-q', '--detach', code);
    git(dir, 'update-index', '--chmod=+x', 'CHANGELOG.md');
    git(dir, 'commit', '-qm', 'mode');
    expect(ecartDeCode(dir, code, 'HEAD')).toBe('CHANGELOG.md');
    git(dir, 'reset', '-q', '--hard', code);
    rmSync(join(dir, 'changelog.d/README.md'));
    expect(ecartDeCode(dir, code, ecrire(dir, {}, 'r'))).toBe('changelog.d/README.md');
    expect(ecartDeCode(dir, code, 'f'.repeat(40))).toMatch(/^git diff .* en échec$/);
  });
});

interface RunApi { id: number; head_sha: string; head_branch: string; status: string; conclusion: string | null; run_attempt?: number; created_at?: string; run_started_at?: string }
const vert = (head_sha: string, plus: Partial<RunApi> = {}): RunApi => ({ id: 4242, head_sha, head_branch: 'main', status: 'completed', conclusion: 'success', ...plus });

/**
 * Joue scripts/suite-verte.mjs comme l'étape du workflow : un faux `gh` rend ces runs (ou `brut`, ou une panne), et pour chacun son job Node 24, du même
 * état, qui a joué la suite (L1368 : la preuve est lue dans le job ; les vrais jobs sont dans test/suite-verte-node-l1368.test.ts).
 */
function controle(dir: string, runs: RunApi[] | string | null, env: Record<string, string> = {}) {
  const bin = tempDir();
  const sortie = join(bin, 'sortie');
  writeFileSync(join(bin, 'rep.json'), typeof runs === 'string' ? runs : JSON.stringify({ workflow_runs: runs ?? [] }));
  for (const { id, status, conclusion, run_attempt } of Array.isArray(runs) ? runs : []) {
    writeFileSync(join(bin, `jobs-${id}`), JSON.stringify({ jobs: [{ name: 'tests (24)', status, conclusion, run_attempt, steps: [{ name: 'Run npm test', conclusion }] }] }));
  }
  const rendre = `case "$2" in */jobs*) cat "${bin}/jobs-$(basename "\${2%/jobs*}")" ;; *) cat '${bin}/rep.json' ;; esac`;
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$*" >> '${bin}/appel'\n${runs === null ? 'echo "HTTP 503" >&2; exit 1' : rendre}\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  const r = spawnSync('node', [join(RACINE, 'scripts/suite-verte.mjs')], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: 'acme/outil', DEFAUT: 'main', VERSION_NODE: '24', GITHUB_OUTPUT: sortie, ...env },
  });
  expect(r.status, r.stderr).toBe(0);
  return { sortie: readFileSync(sortie, 'utf8'), texte: r.stdout, appel: () => readFileSync(join(bin, 'appel'), 'utf8').trim() };
}

describe('L1305 — suite-verte.mjs : la suite n’est sautée que sur preuve', () => {
  it('run vert de main sur le commit de code : suite déjà verte, le run est nommé', () => {
    const { dir, code } = depot();
    const r = controle(dir, [vert(code)]);
    expect(r.sortie).toBe('verte=true\n');
    expect(r.texte).toContain(`job tests (24) vert dans le run 4242 de tests.yml, sur ${code}, même contenu de code que v1.0.1`);
    expect(r.appel()).toBe('api repos/acme/outil/actions/workflows/tests.yml/runs?branch=main&per_page=100\napi repos/acme/outil/actions/runs/4242/jobs?per_page=100');
  });

  it('un octet de code changé depuis le run vert : suite jouée, le fichier est nommé', () => {
    const { dir, code } = depot();
    git(dir, 'tag', '-d', 'v1.0.1');
    ecrire(dir, { 'src/a.ts': 'export const a = 1;;\n' }, 'fix(L1): octet');
    git(dir, 'tag', 'v1.0.1');
    const r = controle(dir, [vert(code)]);
    expect(r.sortie).toBe('verte=false\n');
    expect(r.texte).toContain('diffère par src/a.ts');
  });

  it('un run d’un autre commit, même de contenu égal hors de l’histoire de HEAD, ne prouve rien', () => {
    const { dir, code, version } = depot();
    git(dir, 'checkout', '-q', '--orphan', 'autre', code);
    const etranger = ecrire(dir, {}, 'autre histoire');
    git(dir, 'checkout', '-q', '--detach', version);
    expect(ecartDeCode(dir, etranger, version)).toBeNull();
    expect(controle(dir, [vert(etranger), vert('9ab0b56cb18c0000000000000000000000000000')]).sortie).toBe('verte=false\n');
  });

  it.each<[string, Partial<RunApi>]>([
    ['rouge', { conclusion: 'failure' }], ['annulé', { conclusion: 'cancelled' }], ['en cours', { status: 'in_progress', conclusion: null }], ['d’une autre branche', { head_branch: 'diag/x' }],
  ])('run %s sur le bon commit : suite jouée, même si l’API le rend', (_n, plus) => {
    const { dir, code } = depot();
    expect(controle(dir, [vert(code, plus)]).sortie).toBe('verte=false\n');
  });

  it('sans le tag de la version sur HEAD, un écart de version seul : suite jouée', () => {
    const { dir, code } = depot();
    git(dir, 'tag', '-d', 'v1.0.1');
    const r = controle(dir, [vert(code)]);
    expect(r.sortie).toBe('verte=false\n');
    expect(r.texte).toMatch(/HEAD ne porte pas le tag v1\.0\.1.*diffère par /);
    git(dir, 'tag', 'v1.0.1', code); // le tag existe, sur un autre commit
    expect(controle(dir, [vert(code)]).sortie).toBe('verte=false\n');
  });

  it('commits de plan seuls poussés sur main après un run vert : suite non rejouée, sans tag ; un octet de code ou un fichier de version : jouée', () => {
    const { dir, version } = depot();
    git(dir, 'tag', '-d', 'v1.0.1');
    ecrire(dir, { '.cadence/raf.yaml': 'lots: [1]\n' }, 'plan: a');
    ecrire(dir, { '.cadence/raf.yaml': 'lots: [1, 2]\n', '.cadence/demandes/D-1.json': '{}\n' }, 'plan: b');
    expect(controle(dir, [vert(version)]).sortie).toBe('verte=true\n');
    ecrire(dir, { 'CHANGELOG.md': 'c\n' }, 'docs: changelog');
    expect(controle(dir, [vert(version)]).sortie).toBe('verte=false\n');
    git(dir, 'reset', '-q', '--hard', 'HEAD^');
    ecrire(dir, { 'src/a.ts': 'export const a = 3;\n' }, 'fix: a');
    expect(controle(dir, [vert(version)]).sortie).toBe('verte=false\n');
  });

  it.each<[string, Partial<RunApi>, string]>([
    ['rouge', { conclusion: 'failure' }, 'false'], ['hors délai', { conclusion: 'timed_out' }, 'false'],
    ['rejoué, en cours', { status: 'in_progress', conclusion: null, run_attempt: 2 }, 'false'],
    ['annulé', { conclusion: 'cancelled' }, 'true'], ['en cours, premier essai', { status: 'in_progress', conclusion: null, run_attempt: 1 }, 'true'],
  ])('un run plus récent du même code, %s, devant un run vert', (_n, plus, verte) => {
    const { dir, code, version } = depot();
    expect(controle(dir, [vert(version, { id: 4243, ...plus }), vert(code)]).sortie).toBe(`verte=${verte}\n`);
  });

  it('un run relancé rouge après un vert créé après lui : la relance est la dernière nouvelle, suite jouée', () => {
    const { dir, code, version } = depot();
    const apres = vert(code, { id: 2, created_at: '2026-12-02T18:00:00Z', run_started_at: '2026-12-02T18:00:00Z' });
    const relance = vert(version, { id: 1, conclusion: 'failure', run_attempt: 2, created_at: '2026-12-02T17:00:00Z', run_started_at: '2026-12-02T19:00:00Z' });
    expect(controle(dir, [apres, relance]).sortie).toBe('verte=false\n'); // l'API les range par date de création
  });

  it('API en panne, réponse illisible, environnement incomplet : suite jouée, la cause en avertissement, jamais un échec de l’étape', () => {
    const { dir } = depot();
    const panne = controle(dir, null);
    expect(panne.sortie).toBe('verte=false\n');
    expect(panne.texte).toContain('::warning title=CI verte non vérifiée::HTTP 503 ; la suite entière est jouée.');
    expect(controle(dir, 'pas du json').sortie).toBe('verte=false\n');
    expect(controle(dir, '{}').sortie).toBe('verte=false\n');
    const sans = controle(dir, [], { DEFAUT: '' });
    expect(sans.sortie).toBe('verte=false\n');
    expect(sans.texte).toContain('GITHUB_REPOSITORY, DEFAUT ou VERSION_NODE absent');
  });
});
