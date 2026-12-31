// L1354 (D-154, absorbe L1269) — une publication joue la suite entière une seule fois, sur GitHub : ni la répétition de `cadence release` ni la porte du
// commit de version ne la rejouent quand la CI l'a jouée verte sur ce code. Tout est joué par les vraies commandes (git, npm, clone, porte) sur un paquet
// jouet dont la suite et le `prepack` écrivent une ligne par passage. Le workflow est le vrai tests.yml. Les réponses de gh sont celles du dépôt
// Sylad/cadence relevées le 31-12-2026 (test/fixtures/ci-l1354 : `gh run list --workflow tests.yml --branch main` et `gh run view 52987072925 --json jobs`) :
// runs vert 52987072925, rouge 52703023406, annulé et rejoué 52754249040 ; seul le sha du commit y est remplacé par celui du dépôt jouet.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { poserGel, tagPublie } from '../src/repo/gel-release.js';
import { sansSuite } from '../src/release/release-ci-verdict.js';
import { releaseMarquee } from '../src/release/release.js';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';

afterEach(() => { vi.unstubAllEnvs(); cleanupTempDirs(); });
const ICI = import.meta.dirname;
const TESTS_YML = readFileSync(join(ICI, '../.github/workflows/tests.yml'), 'utf8');
interface Run { headSha: string; headBranch: string; status: string; conclusion: string; databaseId: number; attempt: number; createdAt: string; startedAt: string }
interface Jobs { jobs: { name: string; steps: { name: string; conclusion: string }[] }[] }
const RUNS = JSON.parse(readFileSync(join(ICI, 'fixtures/ci-l1354/runs.json'), 'utf8')) as Run[];
const JOBS = JSON.parse(readFileSync(join(ICI, 'fixtures/ci-l1354/jobs-52987072925.json'), 'utf8')) as Jobs;
const [VERT, ROUGE, ANNULE] = [52987072925, 52703023406, 52754249040];
const reel = (id: number, headSha: string, plus: Partial<Run> = {}): Run => ({ ...RUNS.find((r) => r.databaseId === id)!, headSha, ...plus });
const jobsAvec = (conclusion: string, nom?: string): Jobs => {
  const j = structuredClone(JOBS);
  for (const s of j.jobs[0]!.steps) if (s.name === 'Run npm test') s.conclusion = conclusion;
  if (nom) j.jobs[0]!.name = nom;
  return j;
};
const SUITE = `suite non rejouée : verte sur GitHub, run ${VERT}`;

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

/** Le paquet jouet et son GitHub : `github(runs, jobs)` pose les réponses de gh, `appels()` ce qui lui a été demandé. */
function paquet({ workflows = { 'tests.yml': TESTS_YML }, porte = 'build: node -e 0\n  test: npm test', scripts = {} }: { workflows?: Record<string, string>; porte?: string; scripts?: Record<string, string> } = {}) {
  const dir = gitRepo();
  const hors = tempDir();
  const trace = (nom: string) => `require('fs').appendFileSync(${JSON.stringify(join(hors, nom))}, 'x\\n');\n`;
  const code = ecrire(dir, {
    'package.json': json({ name: 'acme-github', version: '1.2.3', scripts: { prepublishOnly: 'npm run typecheck && npm test', typecheck: 'node -e 0', test: 'node suite.cjs', prepack: 'node pack.cjs', ...scripts }, files: ['suite.cjs'] }),
    'suite.cjs': trace('suite'),
    'pack.cjs': trace('pack'),
    'cadence.yaml': `porte:\n  ${porte}\n`,
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- A thing (L7).\n\n## [1.2.3] - 2026-10-01\n\n- Old.\n',
    'docs/whats-new.md': "# What's new\n\n## In two lines\n\n- **1.2.4**: a.\n- **1.2.3**: old.\n\n## Version by version\n\nIntro.\n\n**1.2.4**: long.\n\n**1.2.3**: old long.\n",
    '.github/workflows/publish.yml': PUBLISH,
    ...Object.fromEntries(Object.entries(workflows).map(([f, t]) => [`.github/workflows/${f}`, t])),
  }, 'feat: a');
  const github = (runs: Run[], jobs: Jobs = JOBS) => {
    writeFileSync(join(hors, 'list'), JSON.stringify(runs));
    writeFileSync(join(hors, 'view'), JSON.stringify(jobs));
  };
  github([reel(VERT, code)]);
  writeFileSync(join(hors, 'gh'), `#!/bin/sh\necho "$*" >> '${hors}/appels'\n[ ! -e '${hors}/panne' ] || { echo 'error connecting to api.github.com' >&2; exit 1; }\ncat '${hors}/'"$2"\n`, { mode: 0o755 });
  vi.stubEnv('PATH', `${hors}:${process.env.PATH}`);
  const lignes = (f: string) => (existsSync(join(hors, f)) ? readFileSync(join(hors, f), 'utf8').trim().split('\n').filter(Boolean) : []);
  return { dir, code, hors, github, suites: () => lignes('suite').length, packs: () => lignes('pack').length, appels: () => lignes('appels') };
}

async function cadence(dir: string, argv: string[], stdin = '') {
  const texte: string[] = [];
  const dire = (l: string) => texte.push(l);
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-31' }, out: dire, err: dire, now: () => new Date('2026-12-31T17:00:00'), stdin: () => stdin });
  return { code, texte: texte.join('\n') };
}
const porteDe = (dir: string, sha = 'HEAD') => cadence(dir, ['verify', '--gate', '--sha', sha]);
/** Un commit de version écrit à la main (la version seule), sans passer par la release. */
function versionner(dir: string): string {
  return ecrire(dir, { 'package.json': readFileSync(join(dir, 'package.json'), 'utf8').replace('1.2.3', '1.2.4') }, 'release: 1.2.4');
}

describe('L1354 — une publication de bout en bout, CI verte', () => {
  it('essai à blanc, release, porte du commit de version : 0 suite en local, le paquet et le build joués', async () => {
    const p = paquet({ porte: 'build: node pack.cjs\n  test: npm test' });
    const blanc = await cadence(p.dir, ['release', 'patch', '--dry-run']);
    expect(blanc.code, blanc.texte).toBe(0);
    expect(blanc.texte.split('\n')).toContain(SUITE);
    expect(blanc.texte).toMatch(/✓ .*→ npm run typecheck && npm pack --dry-run \(/);
    expect(blanc.texte).not.toContain('npm run prepublishOnly');
    expect(p.packs()).toBe(1);
    const vraie = await cadence(p.dir, ['release', 'patch']);
    expect(vraie.code, vraie.texte).toBe(0);
    expect(vraie.texte.split('\n')).toContain(SUITE);
    git(p.dir, 'commit', '-qam', 'release: 1.2.4');
    git(p.dir, 'tag', 'v1.2.4');
    const porte = await porteDe(p.dir);
    expect(porte.code, porte.texte).toBe(0);
    expect(porte.texte).toMatch(new RegExp(`^verify --gate [0-9a-f]{7} : ${SUITE}$`, 'm'));
    expect(porte.texte).toContain('✓ build');
    expect(porte.texte).not.toContain('✓ tests');
    expect(p.packs()).toBe(2); // la répétition, puis le build de la porte
    expect(p.suites()).toBe(0);
  }, 180_000);

  it('un correctif par-dessus le commit de version, tagué, sa CI verte : la porte ne rejoue pas la suite', async () => {
    const p = paquet();
    versionner(p.dir);
    const fix = ecrire(p.dir, { 'a.txt': 'x' }, 'fix: a');
    git(p.dir, 'tag', 'v1.2.4');
    p.github([reel(VERT, fix)]);
    expect((await porteDe(p.dir)).texte).toContain(SUITE);
    expect(p.suites()).toBe(0);
  }, 180_000);

  it('un publish.yml qui appelle aussi npm test : ce passage est sauté de même', async () => {
    const p = paquet({ workflows: { 'tests.yml': TESTS_YML, 'publish.yml': PUBLISH.replace('      - run: npm publish', '      - run: npm test\n      - run: npm publish') } });
    const r = await cadence(p.dir, ['release', 'patch', '--dry-run']);
    expect(r.texte).toContain(`non rejouée : npm test (suite verte sur GitHub, run ${VERT})`);
    expect([p.suites(), p.packs()]).toEqual([0, 1]);
  }, 180_000);
});

type Projet = ReturnType<typeof paquet>;
/** Chaque preuve absente : comment la poser, la raison dite par la porte, le refus de la release (null : elle passe et joue la suite). */
const ABSENTES: [string, (p: Projet) => void, RegExp, RegExp | null][] = [
  ['gh injoignable', (p) => writeFileSync(join(p.hors, 'panne'), ''), /CI injoignable ou illisible : error connecting to api\.github\.com ; vérifier l'accès \(gh auth status\)$/m, /CI injoignable ou illisible/],
  ['run rouge', (p) => p.github([reel(ROUGE, p.code)]), new RegExp(`CI de main rouge sur [0-9a-f]{7} : tests\\.yml \\(run ${ROUGE}\\)$`, 'm'), /CI de main rouge/],
  ['run en cours', (p) => p.github([reel(VERT, p.code, { status: 'in_progress', conclusion: '' })]), /CI de main en cours sur/, /CI de main en cours/],
  ['run annulé', (p) => p.github([reel(ANNULE, p.code, { attempt: 1 })]), /CI de main annulée sur/, /CI de main annulée/],
  ['un octet de code différent', (p) => { ecrire(p.dir, { 'a.txt': 'x' }, 'fix: octet'); }, /CI de main absente sur/, /CI de main absente/],
  ['npm test sauté dans un run vert', (p) => p.github([reel(VERT, p.code)], jobsAvec('skipped')), /la CI est verte, mais aucun de ses runs sur ce code ne montre verte l'étape « Run npm test » du job « tests »$/m, null],
];

describe('L1354 — la répétition garde ce que prepublishOnly contrôle en plus de la suite', () => {
  const avec = (prepublishOnly: string, verif: string) => paquet({ scripts: { prepublishOnly, verif, postprepublishOnly: 'node pack.cjs' } });

  it('un contrôle que la CI ne joue pas : joué, vert ou rouge, sans la suite', async () => {
    const vert = avec('npm run verif && npm test && node -e "process.exit(0)"', 'node -e 0');
    const r = await cadence(vert.dir, ['release', 'patch', '--dry-run']);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain('→ npm run verif && npm exec -c node -e "process.exit(0)" && npm exec -c node pack.cjs && npm pack --dry-run (');
    expect([vert.suites(), vert.packs()]).toEqual([0, 2]);
    const rouge = avec('npm run verif && npm test', 'node -e process.exit(7)');
    const refus = await cadence(rouge.dir, ['release', 'patch', '--dry-run']);
    expect(refus.code).toBe(2);
    expect(refus.texte).toContain('$ npm run verif');
    expect(rouge.suites()).toBe(0);
  }, 180_000);

  it('un prepublishOnly qui ne se découpe pas : joué en entier, suite comprise, et dit', async () => {
    const p = avec('cd . && npm run verif && npm test', 'node -e 0');
    const r = await cadence(p.dir, ['release', 'patch', '--dry-run']);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain('suite jouée ici : le script npm qui l\'appelle (prepublishOnly) ne se découpe pas en commandes « a && b »');
    expect(r.texte).not.toContain('suite non rejouée');
    expect(p.suites()).toBe(1);
  }, 180_000);

  it.each<[string, string[][] | null]>([
    ['npm test', []],
    ['npm run test', []],
    ['npm run typecheck && npm run qualite && npm test', [['npm', 'run', 'typecheck'], ['npm', 'run', 'qualite']]],
    ['npm run tout', [['npm', 'run', 'lint']]],
    ['CI=1 tsc && npm t', [['npm', 'exec', '-c', 'CI=1 tsc']]],
    ['X=1 && npm test', null],
    ['node -e "a && b" && npm test', null],
    ['(cd v2 && tsc) && npm test', null],
  ])('%s sans la suite', (commande, reste) => {
    expect(sansSuite(commande, { test: 'vitest run', tout: 'npm run lint && npm test' })).toEqual(reste);
  });
});

describe('L1354 — preuve absente : comportement d’avant', () => {
  it.each(ABSENTES)('%s : la porte joue la suite et dit pourquoi', async (_n, poser, raison) => {
    const p = paquet();
    poser(p);
    versionner(p.dir);
    const r = await porteDe(p.dir);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toMatch(raison);
    expect(r.texte).toContain('suite jouée ici : ');
    expect(r.texte).toContain('✓ tests');
    expect(p.suites()).toBe(1);
  }, 180_000);

  it.each(ABSENTES)('%s : la release refuse, ou joue la suite', async (_n, poser, _r, refus) => {
    const p = paquet();
    poser(p);
    const r = await cadence(p.dir, ['release', 'patch', '--dry-run']);
    expect(r.texte).not.toContain('suite non rejouée');
    if (refus) expect(r.texte).toMatch(refus);
    expect([r.code, p.suites()]).toEqual(refus ? [2, 0] : [0, 1]);
  }, 180_000);

  it('aucun workflow de branche : la release et la porte jouent la suite', async () => {
    const p = paquet({ workflows: {} });
    const r = await cadence(p.dir, ['release', 'patch', '--dry-run']);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain('suite jouée ici : aucun workflow ne part à chaque envoi de main');
    expect(p.suites()).toBe(1);
    // le rejeu vert est noté : la release qui suit ne dit pas « jouée ici » d'une suite qu'elle ne joue pas
    const vraie = await cadence(p.dir, ['release', 'patch']);
    expect(vraie.texte).toContain('CI de publication non rejouée');
    expect(vraie.texte).not.toContain('suite jouée ici');
    git(p.dir, 'checkout', '-q', '.');
    ecrire(p.dir, { 'a.txt': 'x' }, 'fix: a');
    versionner(p.dir);
    expect((await porteDe(p.dir)).texte).toContain('suite jouée ici : aucun workflow');
    expect(p.suites()).toBe(2);
    expect(p.appels()).toEqual([]);
  }, 180_000);

  const ILLISIBLE = 'aucune étape de ses workflows ne se lit comme npm test seul à la racine (sans option, continue-on-error, working-directory ni shell)';
  const PAS_VERTE = (job: string) => `aucun de ses runs sur ce code ne montre verte l'étape « Run npm test » du job « ${job} »`;
  it.each<[string, string, Jobs | undefined, string]>([
    ['sans étape de tests', TESTS_YML.replace(/npm test$/m, 'npm run lint'), undefined, ILLISIBLE],
    ['npm test au rouge toléré', TESTS_YML.replace('- run: npm test\n', '- run: npm test\n        continue-on-error: true\n'), undefined, ILLISIBLE],
    ['npm test avec une option', TESTS_YML.replace('- run: npm test\n', '- run: npm test -- --reporter=dot\n'), undefined, ILLISIBLE],
    ['npm test dans un dossier', TESTS_YML.replace('- run: npm test\n', '- run: npm test\n        working-directory: v2\n'), undefined, ILLISIBLE],
    ['un job au nom calculé', TESTS_YML.replace('  tests:\n    runs-on', '  tests:\n    name: tests node ${{ matrix.node }}\n    runs-on'), jobsAvec('success', 'tests node 24'), PAS_VERTE('tests node ${{ matrix.node }}')],
    ['npm test || true', TESTS_YML.replace('- run: npm test\n', '- run: npm test || true\n'), undefined, ILLISIBLE],
    ['un job voisin « tests-lint »', TESTS_YML, jobsAvec('success', 'tests-lint (24)'), PAS_VERTE('tests')],
  ])('CI verte, %s : elle ne prouve pas la suite, et le message ne dit que ce qui a été lu', async (_n, yml, jobs, raison) => {
    const p = paquet({ workflows: { 'tests.yml': yml } });
    if (yml !== TESTS_YML || jobs) p.github([reel(VERT, p.code)], jobs);
    versionner(p.dir);
    expect((await porteDe(p.dir)).texte).toContain(`suite jouée ici : la CI est verte, mais ${raison}\n`);
    expect(p.suites()).toBe(1);
  }, 180_000);

  it('porte.test qui ne joue pas le script npm test : jouée', async () => {
    const p = paquet({ porte: 'test: node suite.cjs --autre' });
    versionner(p.dir);
    expect((await porteDe(p.dir)).texte).toContain('suite jouée ici : porte.test ne joue pas le script npm test');
    expect(p.suites()).toBe(1);
  }, 180_000);

  it('un commit de lot, sa CI verte : la porte entière, rien n’est demandé à GitHub', async () => {
    const p = paquet();
    const lot = ecrire(p.dir, { 'a.txt': 'x' }, 'feat(L11): a');
    p.github([reel(VERT, lot)]);
    const r = await porteDe(p.dir);
    expect(r.texte).not.toContain('GitHub');
    expect(p.suites()).toBe(1);
    expect(p.appels()).toEqual([]);
  }, 180_000);
});

describe('L1354 — la preuve change entre la lecture et l’usage', () => {
  it('verte à blanc, perdue à la vraie release : le rejeu noté sans la suite ne vaut plus, la suite est jouée', async () => {
    const p = paquet();
    expect((await cadence(p.dir, ['release', 'patch', '--dry-run'])).texte).toContain(SUITE);
    p.github([reel(VERT, p.code)], jobsAvec('skipped'));
    const r = await cadence(p.dir, ['release', 'patch']);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).not.toContain('CI de publication non rejouée');
    expect(p.suites()).toBe(1);
  }, 180_000);

  it('rouge pendant le build de la porte : code 2, aucun verdict noté ; la commande conseillée joue la suite', async () => {
    const hors = tempDir();
    const p = paquet({ porte: `build: sh ${join(hors, 'build.sh')}\n  test: npm test` });
    writeFileSync(join(hors, 'rouge'), JSON.stringify([reel(ROUGE, p.code)]));
    writeFileSync(join(hors, 'build.sh'), `cp '${join(hors, 'rouge')}' '${join(p.hors, 'list')}'\n`);
    const sha = versionner(p.dir);
    const r = await porteDe(p.dir);
    expect(r.code, r.texte).toBe(2);
    expect(r.texte).toContain('la preuve de la suite a changé pendant la porte : CI de main rouge');
    expect(r.texte).not.toMatch(/ : vert$/m);
    const conseil = / ; relancer : cadence (verify --gate --sha [0-9a-f]{7})$/m.exec(r.texte)![1]!;
    const push = `refs/heads/main ${sha} refs/heads/main ${'0'.repeat(40)}\n`;
    expect((await cadence(p.dir, ['hook', 'pre-push', 'origin'], push)).texte).toContain('aucun verdict de la porte');
    expect((await cadence(p.dir, conseil.split(' '))).code).toBe(0);
    expect(p.suites()).toBe(1);
  }, 180_000);
});

describe('L1354 — porte.push: ci', () => {
  const pousser = (dir: string, { branche = 'main', distant = 'origin', sha = git(dir, 'rev-parse', 'HEAD') } = {}) =>
    cadence(dir, ['hook', 'pre-push', distant], `refs/heads/${branche} ${sha} refs/heads/${branche} ${'0'.repeat(40)}\n`);
  const PORTE = 'test: npm test';
  const AVEC = `${PORTE}\n  push: ci`;

  it('avec la clé, main part sans verdict ; sans elle, le refus d’avant, mot pour mot', async () => {
    expect(await pousser(paquet({ porte: AVEC }).dir)).toEqual({ code: 0, texte: '' });
    const { dir, code } = paquet({ porte: PORTE });
    const s = code.slice(0, 7);
    expect(await pousser(dir)).toEqual({ code: 3, texte: `raf: push refusé — ${s} : aucun verdict de la porte pour ce sha ; la rejouer : cadence verify --gate --sha ${s} (vert, le push passe) ; CADENCE_PUSH_UNGATED=1 git push … pour passer outre` });
  });

  it.each<[string, Parameters<typeof paquet>[0], Parameters<typeof pousser>[1], string]>([
    ['aucun workflow de branche', { workflows: {} }, {}, 'porte.push: ci sans effet : aucun workflow de .github/workflows ne part à chaque envoi de main'],
    ['un workflow filtré par chemins', { workflows: { 'tests.yml': 'on:\n  push:\n    branches: [main]\n    paths: [src/**]\njobs: {}\n' } }, {}, 'aucun workflow de .github/workflows ne part à chaque envoi de main'],
    ['un autre distant', {}, { distant: 'sauvegarde' }, "porte.push: ci sans effet : l'envoi va à sauvegarde, pas à origin"],
    ['une autre branche', {}, { branche: 'diag/x' }, 'aucun verdict de la porte pour ce sha'],
    ['une branche au nom voisin', {}, { branche: 'main-2' }, 'aucun verdict de la porte pour ce sha'],
  ])('%s : le verdict reste exigé', async (_n, options, envoi, attendu) => {
    const r = await pousser(paquet({ ...options, porte: AVEC }).dir, envoi);
    expect(r.code).toBe(3);
    expect(r.texte).toContain(attendu);
  });

  it('le workflow se lit au sha poussé, pas dans l’arbre ni à HEAD', async () => {
    const { dir, code } = paquet({ workflows: {}, porte: AVEC });
    ecrire(dir, { '.github/workflows/tests.yml': TESTS_YML }, 'ci: tests');
    expect((await pousser(dir)).code).toBe(0);
    expect((await pousser(dir, { sha: code })).code).toBe(3);
  });

  it.each(['fix: a [skip ci]', 'fix: a\n\n\nskip-checks: true'])('un commit sur lequel GitHub ne lance rien (%j) : le verdict reste exigé', async (message) => {
    const { dir } = paquet({ porte: AVEC });
    ecrire(dir, { 'a.txt': 'x' }, message);
    const r = await pousser(dir);
    expect(r.code).toBe(3);
    expect(r.texte).toContain('porte.push: ci sans effet : le message de ce commit dit à GitHub de ne lancer aucun workflow');
  });

  it('un verdict rouge refuse toujours', async () => {
    const { dir } = paquet({ porte: 'test: node -e process.exit(1)\n  push: ci' });
    expect((await porteDe(dir)).code).toBe(1);
    const r = await pousser(dir);
    expect(r.code).toBe(3);
    expect(r.texte).toContain('sa porte est rouge');
  }, 60_000);

  it('la garde des lots relus reste entière', async () => {
    const { dir } = paquet({ porte: AVEC });
for (const argv of [['init', '--no-hook'], ['review', 'enable'], ['add', 'Cache'], ['start', 'L1']]) expect((await cadence(dir, argv)).code).toBe(0);
    writeFileSync(join(dir, 'b.txt'), 'x');
    git(dir, 'add', 'b.txt');
    commit(dir, 'feat(L1): b', '2026-12-31T10:00:00');
    const r = await pousser(dir);
    expect(r.code).toBe(3);
    expect(r.texte).toContain('sans verdict de revue postérieur : L1 (');
  });

  it('une faute dans la clé refuse l’envoi, elle ne lève pas la porte en silence', async () => {
    const { dir } = paquet({ porte: `${PORTE}\n  push: CI` });
    const r = await pousser(dir);
    expect(r.code).toBe(3);
    expect(r.texte).toContain('porte.push : "CI" inconnu (ci, ou la clé absente)');
  });

  it('le cadence.yaml de ce dépôt se lit, sa clé posée ou retirée un jour', () => {
    expect([undefined, 'ci']).toContain(readPorteConfig(join(ICI, '../cadence.yaml')).push);
  });
});

describe('L1354 — les majeurs de la revue de L1269', () => {
  it('majeur 1 : la branche poussée seule, l’étiquette restée locale : une reprise au suivi du run rouge garde le gel', () => {
    const p = paquet();
    versionner(p.dir);
    git(p.dir, 'tag', 'v1.2.4');
    const distant = tempDir();
    git(distant, 'init', '-q', '--bare');
    git(p.dir, 'remote', 'add', 'origin', distant);
    git(p.dir, 'push', '-q', '--no-verify', 'origin', 'main');
    const gel = poserGel(p.dir, '1.2.4', 'main', new Date());
    expect(tagPublie(p.dir, '1.2.4')).toBe(false);
    const code = releaseMarquee({ rest: [], dryRun: false, suite: true, root: p.dir, today: '2026-12-31' as never, out: () => undefined,
      marque: { home: tempDir(), now: () => new Date() }, executant: { lancer: () => ({ code: 0, sortie: '' }), attendre: () => undefined } });
    expect([code, existsSync(gel as unknown as string)]).toEqual([1, true]);
  });
});
