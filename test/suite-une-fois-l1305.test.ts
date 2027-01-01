// L1305 (D-131, D-135) — une seule suite entière en local par publication : jouée dans le clone neuf de `cadence release`, son vert vaut pour l'essai à
// blanc suivi de la vraie release, et pour la porte du commit de version. Tout est joué pour de vrai (git, npm, clone, porte) sur un paquet jouet dont les
// scripts ont la forme de ceux de cadence (`prepublishOnly` appelle `npm test`) ; sa suite écrit une ligne par passage, et c'est ce compte qui est lu.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { run } from '../src/cli.js';
import { suiteJouee } from '../src/release/release-ci-verdict.js';
import { cleDuCommit, noterSuiteVerte, sansSuiteDejaVerte, suiteVerte } from '../src/verify/suite-verdict.js';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';

afterEach(() => { vi.unstubAllEnvs(); cleanupTempDirs(); });
const RACINE = join(import.meta.dirname, '..');
const git = (dir: string, ...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const PUBLISH = "on:\n  push:\n    tags: ['v*']\njobs:\n  publish:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm publish --access public\n";

function ecrire(dir: string, fichiers: Record<string, string>, message: string): string {
  for (const [f, t] of Object.entries(fichiers)) {
    mkdirSync(join(dir, f, '..'), { recursive: true });
    writeFileSync(join(dir, f), t);
  }
  git(dir, 'add', '-A');
  commit(dir, message);
  return git(dir, 'rev-parse', 'HEAD');
}

/** Le paquet jouet ; `passages()` : combien de fois sa suite a tourné, où que ce soit. */
function paquet(porteTest = 'npm test') {
  const dir = gitRepo();
  const compte = join(tempDir(), 'passages');
  ecrire(dir, {
    'package.json': json({ name: 'acme-une-fois', version: '1.2.3', scripts: { prepublishOnly: 'npm run typecheck && npm test', typecheck: 'node -e 0', test: 'node suite.cjs' }, files: ['suite.cjs'] }),
    'suite.cjs': `require('fs').appendFileSync(${JSON.stringify(compte)}, 'x\\n'); process.exit(require('fs').existsSync('rouge') ? 1 : 0);\n`,
    'cadence.yaml': `porte:\n  build: node -e 0\n  test: ${porteTest}\n`,
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- A thing (L7).\n\n## [1.2.3] - 2026-10-01\n\n- Old.\n',
    'docs/whats-new.md': "# What's new\n\n## In two lines\n\n- **1.2.4**: a.\n- **1.2.3**: old.\n\n## Version by version\n\nIntro.\n\n**1.2.4**: long.\n\n**1.2.3**: old long.\n",
    '.github/workflows/publish.yml': PUBLISH,
  }, 'feat: a');
  return { dir, passages: () => (existsSync(compte) ? readFileSync(compte, 'utf8').length / 2 : 0) };
}

async function cadence(dir: string, ...argv: string[]) {
  const texte: string[] = [];
  const io = { cwd: dir, env: { RAF_TODAY: '2026-12-30' }, out: (l: string) => texte.push(l), err: (l: string) => texte.push(l), now: () => new Date('2026-12-30T09:00:00') };
  const code = await run(argv, io);
  return { code, texte: texte.join('\n') };
}
/** Le commit de version et son tag, comme les étapes imprimées le demandent. */
function commiterVersion(dir: string): void {
  git(dir, 'commit', '-qam', 'release: 1.2.4');
  git(dir, 'tag', 'v1.2.4');
}
const DEJA = 'CI de publication non rejouée : déjà verte sur ce même contenu, en clone neuf';

describe('L1305 — de l’essai à blanc à la porte du commit de version', () => {
  it('essai à blanc, release, porte : la suite tourne une fois en tout', async () => {
    const { dir, passages } = paquet();
    expect((await cadence(dir, 'release', 'patch', '--dry-run')).code).toBe(0);
    expect(passages()).toBe(1);
    const vraie = await cadence(dir, 'release', 'patch');
    expect(vraie.code, vraie.texte).toBe(0);
    expect(vraie.texte).toContain(DEJA);
    commiterVersion(dir);
    const porte = await cadence(dir, 'verify', '--gate', '--sha', 'HEAD');
    expect(porte.code, porte.texte).toBe(0);
    expect(porte.texte).toMatch(/tests non rejoués — la suite entière \(node suite\.cjs\) est déjà verte sur ce même contenu, en clone neuf par cadence release/);
    expect(porte.texte).toMatch(/build/);
    expect(passages()).toBe(1);
  }, 180_000);

  it('un octet changé après l’essai à blanc : la release rejoue la suite ; un octet dans le commit de version : la porte la rejoue', async () => {
    const { dir, passages } = paquet();
    await cadence(dir, 'release', 'patch', '--dry-run');
    ecrire(dir, { 'a.txt': 'x' }, 'fix: octet');
    const vraie = await cadence(dir, 'release', 'patch');
    expect(vraie.texte).not.toContain(DEJA);
    expect(passages()).toBe(2);
    writeFileSync(join(dir, 'a.txt'), 'y');
    commiterVersion(dir);
    const porte = await cadence(dir, 'verify', '--gate', '--sha', 'HEAD');
    expect(porte.texte).not.toContain('tests non rejoués');
    expect(passages()).toBe(3);
  }, 180_000);

  it('même arbre sur un autre commit de départ : le verdict est refusé, la suite est jouée', async () => {
    const { dir, passages } = paquet();
    await cadence(dir, 'release', 'patch');
    git(dir, 'stash', '-q');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'autre départ');
    git(dir, 'stash', 'pop', '-q');
    commiterVersion(dir);
    await cadence(dir, 'verify', '--gate', '--sha', 'HEAD');
    expect(passages()).toBe(2);
  }, 180_000);

  it('suite rouge : aucun verdict noté, elle est rejouée à chaque fois', async () => {
    const { dir, passages } = paquet();
    ecrire(dir, { rouge: '' }, 'test: rouge');
    for (const n of [1, 2]) {
      expect((await cadence(dir, 'release', 'patch', '--dry-run')).code).toBe(2);
      expect(passages()).toBe(n);
    }
  }, 180_000);

  it('porte.test écrite autrement que le script `test` : on ne sait pas que c’est la même suite, elle est jouée', async () => {
    const { dir, passages } = paquet('node suite.cjs --autre');
    await cadence(dir, 'release', 'patch');
    commiterVersion(dir);
    await cadence(dir, 'verify', '--gate', '--sha', 'HEAD');
    expect(passages()).toBe(2);
  }, 180_000);

  it('sans verdict (commit ordinaire), la porte joue la suite', async () => {
    const { dir, passages } = paquet();
    ecrire(dir, { 'a.txt': 'x' }, 'fix: a');
    expect((await cadence(dir, 'verify', '--gate', '--sha', 'HEAD')).code).toBe(0);
    expect(passages()).toBe(1);
  }, 180_000);
});

describe('L1305 — le verdict noté', () => {
  const noter = (dir: string, plus = {}) => noterSuiteVerte(dir, { cle: cleDuCommit(dir, 'HEAD')!, suite: 'vitest run', node: process.version, at: '2026-12-30T09:00:00Z', ...plus });
  const etapes = (test: string) => [{ name: 'build', gate: 'tsc' }, { name: 'tests', gate: test }];
  const depot = () => { const { dir } = paquet(); ecrire(dir, { 'a.txt': 'x' }, 'fix: a'); return dir; };

  it.each([['vitest run', 1], ['npx vitest run', 1], ['npm test', 1], ['npm run test', 1], ['npx vitest run test/a.test.ts', 2], ['npm run test:court', 2], ['npm test && npm run e2e', 2]])('porte.test « %s » → %i étape(s)', (test, n) => {
    const dir = depot();
    noter(dir);
    expect(sansSuiteDejaVerte(dir, 'HEAD', etapes(test), () => undefined)).toHaveLength(n);
  });

  it('une autre version de node, un rejeu sans suite, un fichier abîmé : la suite est jouée', () => {
    const dir = depot();
    noter(dir, { node: 'v20.0.0' });
    expect(suiteVerte(dir, cleDuCommit(dir, 'HEAD'))).toBeNull();
    noter(dir, { suite: null });
    expect(sansSuiteDejaVerte(dir, 'HEAD', etapes('npm test'), () => undefined)).toHaveLength(2);
    noter(dir);
    expect(sansSuiteDejaVerte(dir, 'HEAD', etapes('npm test'), () => undefined)).toHaveLength(1);
    writeFileSync(join(dir, '.git/cadence/suite-verdicts.json'), '{');
    expect(sansSuiteDejaVerte(dir, 'HEAD', etapes('npm test'), () => undefined)).toHaveLength(2);
  });

  it('un commit de fusion n’a pas de clé ; un commit racine non plus', () => {
    const dir = depot();
    expect(cleDuCommit(dir, git(dir, 'rev-list', '--max-parents=0', 'HEAD').split('\n')[0]!)).toBeNull();
    git(dir, 'checkout', '-qb', 'b', 'HEAD~1');
    ecrire(dir, { b: '' }, 'b');
    git(dir, 'merge', '-q', '--no-ff', '-m', 'fusion', 'main');
    expect(cleDuCommit(dir, 'HEAD')).toBeNull();
  });

  it('la suite n’est dite jouée que si une étape l’appelle à coup sûr ; les vrais scripts de cadence en sont', () => {
    const clone = (scripts: Record<string, string>) => { const d = tempDir(); writeFileSync(join(d, 'package.json'), json({ scripts })); return d; };
    const pub = [{ commandes: [['npm', 'run', 'prepublishOnly', '--if-present']] }];
    expect(suiteJouee(RACINE, pub)).toBe('vitest run');
    const s = (prepublishOnly: string) => suiteJouee(clone({ prepublishOnly, test: 'vitest run' }), pub);
    expect(s('tsc && npm test')).toBe('vitest run');
    for (const non of ['tsc', 'npm test || true', 'npm test; true', 'npm test | tail', 'npm run test:court']) expect(s(non), non).toBeNull();
    expect(suiteJouee(clone({ test: 'vitest run' }), [{ commandes: [['npm', 'test']], dossier: 'v2' }])).toBeNull();
    expect(suiteJouee(clone({ a: 'npm run b', b: 'npm run a', test: 'x' }), [{ commandes: [['npm', 'run', 'a']] }])).toBeNull();
  });
});

describe('L1305 — les workflows de cadence', () => {
  type Etape = { id?: string; run?: string; if?: string; name?: string; env?: Record<string, string> };
  type Workflow = { on: Record<string, unknown>; jobs: Record<string, { uses?: string; needs?: string; steps: Etape[]; permissions?: Record<string, string>; strategy?: { matrix: { node: string } } }> };
  const lire = (f: string) => parse(readFileSync(join(RACINE, '.github/workflows', f), 'utf8')) as Workflow;
  const [tests, publish] = [lire('tests.yml'), lire('publish.yml')];

  /** L'expression de la matrice évaluée : ses `==`, `&&`, `||` et fromJSON ont en JavaScript le sens de GitHub sur ces chaînes non vides. */
  const matrice = (ref_type: string, event_name: string, nom = 'main'): number[] => {
    const expr = /^\$\{\{ (.*) \}\}$/.exec(tests.jobs.tests!.strategy!.matrix.node)![1]!;
    return new Function('github', 'fromJSON', `return ${expr}`)({ ref_type, event_name, ref: `refs/${ref_type === 'tag' ? 'tags' : 'heads'}/${nom}` }, JSON.parse) as number[];
  };

  it('tests.yml : Node 22 et 24 à chaque push de main (L1368) et à la main, Node 24 sur diag/**, Node 22 sur un tag', () => {
    expect(matrice('branch', 'push')).toEqual([22, 24]);
    expect(matrice('branch', 'push', 'diag/main')).toEqual([24]);
    expect(matrice('tag', 'push', 'v1.2.4')).toEqual([22]);
    expect(matrice('tag', 'push', 'main')).toEqual([22]);
    expect(matrice('branch', 'workflow_dispatch', 'x')).toEqual([22, 24]);
    expect(matrice('tag', 'workflow_dispatch', 'v1.2.4')).toEqual([22]);
    expect(Object.keys(tests.on)).toContain('workflow_call');
    expect(tests.on.push).toEqual({ branches: ['main', 'diag/**'] }); // le tag passe par publish.yml : un seul Node 22 par tag
  });

  it('tests.yml : le contrôle saute la suite d’un commit de version poussé, et celle d’un tag (L1368), jamais celle d’un lancement à la main', () => {
    const steps = tests.jobs.tests!.steps;
    const i = steps.findIndex((s) => s.id === 'suite');
    const j = steps.findIndex((s) => s.run === 'npm test');
    expect(steps[i]).toMatchObject({ run: 'node scripts/suite-verte.mjs', if: "github.event_name == 'push'" });
    expect(j).toBeGreaterThan(i);
    expect(steps[j]!.if).toBe("steps.suite.outputs.verte != 'true'");
    expect(steps.filter((s) => /npm (run )?test\b/.test(s.run ?? ''))).toHaveLength(1);
  });

  it('publish.yml : npm attend le passage Node 22 ; la suite n’est sautée que sur le vert du contrôle', () => {
    expect(publish.jobs['node-minimal']).toEqual({ permissions: { contents: 'read', actions: 'read' }, uses: './.github/workflows/tests.yml' });
    expect(publish.jobs.publish!.needs).toBe('node-minimal');
    const steps = publish.jobs.publish!.steps;
    const i = steps.findIndex((s) => s.id === 'suite');
    const j = steps.findIndex((s) => s.name === 'Publier sur npm');
    expect(steps[i]!.run).toBe('node scripts/suite-verte.mjs');
    expect(i).toBeGreaterThan(steps.findIndex((s) => s.run === 'npm ci'));
    expect(j).toBeGreaterThan(i);
    expect(steps[j]!.env).toEqual({ SUITE_VERTE: '${{ steps.suite.outputs.verte }}' });
  });

  it.each([['true', ' --ignore-scripts'], ['false', ''], ['', '']])('publish.yml, contrôle rendu « %s » : npm publish%s', (verte, plus) => {
    const bin = tempDir();
    writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$*" >> '${bin}/appels'\n`, { mode: 0o755 });
    const script = publish.jobs.publish!.steps.find((s) => s.name === 'Publier sur npm')!.run!;
    execFileSync('bash', ['-e', '-o', 'pipefail', '-c', script], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, SUITE_VERTE: verte, GITHUB_REF_NAME: 'v1.2.4' } });
    expect(readFileSync(join(bin, 'appels'), 'utf8')).toBe(`publish --access public --provenance${plus}\n`);
  });
});
