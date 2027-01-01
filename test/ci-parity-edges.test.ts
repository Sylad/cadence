import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ciParityGaps } from '../src/porte/ci-parity.js';
import { git } from './session-harness.js';
import { tempDir } from './helpers.js';

const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

const WF = (steps: string, extra = '') => `name: ci\non: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n${extra}    steps:\n${steps}`;
const GATE = 'porte:\n  precheck: false\n  test: npx vitest run\n  build: npx tsc --noEmit\n';

function project(files: Record<string, string>, config = GATE): string {
  const dir = join(tempDir(), 'p');
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'cadence.yaml'), config);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(dir, f, '..'), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
}
const ci = (run: string, files: Record<string, string> = {}, config = GATE) =>
  ciParityGaps(project({ '.github/workflows/ci.yml': WF(`      - run: ${run}\n`), ...files }, config)).map((g) => g.command);

describe('parité porte ↔ CI — bords (L499)', () => {
  it('E1 — python -m pytest est un lanceur reconnu (la clé coupée au « -m » ne le perd pas)', () => {
    expect(ci('python -m pytest')).toEqual(['python -m pytest']);
  });

  it('E2 — mvn -B test est signalé (option avant la cible)', () => {
    expect(ci('mvn -B test')).toEqual(['mvn -B test']);
  });

  it('E3 — xvfb-run npx playwright test est vu comme un test', () => {
    expect(ci('xvfb-run npx playwright test')).toEqual(['xvfb-run npx playwright test']);
  });

  it('E4 — une variable d\'environnement entre guillemets avec espace n\'empêche pas la reconnaissance', () => {
    expect(ci('FOO="a b" npx playwright test')).toEqual(['FOO="a b" npx playwright test']);
  });

  it('E5 — cd backend && npm test lit le package.json de backend/', () => {
    const files = { 'backend/package.json': '{"scripts":{"test":"playwright test"}}' };
    expect(ci('cd backend && npm test', files)).toEqual(['playwright test']);
  });

  it('E6 — un test dans un if/then multi-ligne est vu', () => {
    expect(ci('|\n          if [ -n "$X" ]; then\n            npx playwright test\n          fi')).toEqual(['npx playwright test']);
  });

  it('E7 — npx vitest-foo (autre outil) n\'est pas un lanceur de test', () => {
    expect(ci('npx jest-junit-merge')).toEqual([]);
  });

  it('E8 — pnpm test / yarn test sans package.json sont signalés comme npm test', () => {
    expect(ci('pnpm test')).toEqual(['pnpm test']);
    expect(ci('yarn test')).toEqual(['yarn test']);
  });

  it('E9 — scripts npm cycliques a → b → a : termine, sans exception', () => {
    const files = { 'package.json': '{"scripts":{"a":"npm run b","b":"npm run a"}}' };
    expect(() => ci('npm run a', files, 'porte:\n  test: npm run a\n')).not.toThrow();
  });

  it('E10 — continuation de ligne en CRLF : une seule commande, couverte par la porte', () => {
    const wf = WF('      - run: |\r\n          npx vitest run \\\r\n            --coverage\r\n');
    expect(ciParityGaps(project({ '.github/workflows/ci.yml': wf })).map((g) => g.command)).toEqual([]);
  });

  it('E11 — working-directory hors du dépôt (../) ne lit pas de package.json extérieur et ne lève pas', () => {
    const wf = WF('      - run: npm test\n        working-directory: ../../etc\n');
    expect(() => ciParityGaps(project({ '.github/workflows/ci.yml': wf }))).not.toThrow();
  });

  it('E12 — working-directory numérique ou expression ${{ }} : ne lève pas', () => {
    const wf = WF('      - run: npx playwright test\n        working-directory: ${{ matrix.dir }}\n      - run: npx jest\n        working-directory: 12\n');
    expect(ciParityGaps(project({ '.github/workflows/ci.yml': wf })).map((g) => g.command)).toEqual(['npx playwright test', 'npx jest']);
  });

  it('E13 — workflow vide, null, liste, jobs null, steps objet : aucune erreur', () => {
    for (const body of ['', 'null', '- a\n- b\n', 'jobs:\n', 'jobs:\n  t:\n    steps:\n      run: x\n', 'jobs: [1,2]\n']) {
      expect(ciParityGaps(project({ '.github/workflows/ci.yml': body }))).toEqual([]);
    }
  });

  it('E14 — un dossier nommé x.yml dans workflows/ ne fait pas échouer la lecture', () => {
    const repo = project({ '.github/workflows/ci.yml': WF('      - run: npx jest\n'), '.github/workflows/x.yml/keep': 'a' });
    expect(ciParityGaps(repo).map((g) => g.command)).toEqual(['npx jest']);
  });

  it('E15 — .github/workflows est un fichier : pas d\'exception', () => {
    expect(ciParityGaps(project({ '.github/workflows': 'oops' }))).toEqual([]);
  });

  it('E16 — appel répété : même résultat (pas d\'état partagé)', () => {
    const repo = project({ '.github/workflows/ci.yml': WF('      - run: npx jest\n') });
    expect(ciParityGaps(repo)).toEqual(ciParityGaps(repo));
  });

  it('E17 — une commande de test entre guillemets dans un echo n\'est pas signalée', () => {
    expect(ci('echo "npx playwright test && x"')).toEqual([]);
    expect(ci('echo "a && npx playwright test"')).toEqual([]);
  });

  it('E18 — porte en parties : un dossier avec .. ou absolu ne lève pas', () => {
    const cfg = 'porte:\n  test:\n    - { dir: ., run: npx vitest run }\n    - { dir: sub, run: npm test }\n';
    expect(() => ci('npm test', { 'sub/package.json': '{"scripts":{"test":"jest"}}' }, cfg)).not.toThrow();
  });

  it('E19 — le workflow réel du dépôt : npm test (= vitest run) est couvert, rien de faux n\'est signalé', () => {
    expect(ciParityGaps(process.cwd()).map((g) => g.command)).toEqual([]);
  });

  it('E19 bis — vitest run sur des fichiers (étape « Tests des fichiers de version » de tests.yml, L1373) est une part de la suite que joue la porte', () => {
    expect(ci('npx vitest run test/changelog.test.ts test/readme-accueil.test.ts')).toEqual([]);
    expect(ci('CI=1 npx vitest run test/changelog.test.ts --coverage 2>&1 | tee log')).toEqual([]);
    // une autre configuration, une porte qui ne joue qu'une part, un autre lanceur (pytest : un chemin donné remplace testpaths) : toujours signalés
    for (const run of ['npx vitest run e2e/a.test.ts -c vitest.e2e.config.ts', 'npx vitest run -c vitest.e2e.config.ts e2e/a.test.ts', 'npx vitest related src/a.ts']) expect(ci(run)).toEqual([run]);
    const partielle = 'porte:\n  test: npx vitest run test/changelog.test.ts\n';
    for (const run of ['npx vitest run', 'npx vitest run test/readme-accueil.test.ts']) expect(ci(run, {}, partielle)).toEqual([run]);
    expect(ci('pytest tests/e2e', {}, 'porte:\n  test: pytest\n')).toEqual(['pytest tests/e2e']);
  });

  it('E19 bis — des fichiers nommés sont couverts par la suite entière de la porte, jamais l\'inverse, ni une autre configuration, ni un autre lanceur', () => {
    const porte = (test: string) => `porte:\n  test: ${test}\n`;
    expect(ci('npx vitest run test/a.test.ts test/b.test.ts')).toEqual([]);
    expect(ci('npx jest a.test.js', {}, porte('npx jest'))).toEqual([]);
    expect(ci('npx vitest run', {}, porte('npx vitest run test/a.test.ts'))).toEqual(['npx vitest run']);
    expect(ci('npx vitest run test/a.test.ts', {}, porte('npx vitest run test/b.test.ts'))).toEqual(['npx vitest run test/a.test.ts']);
    expect(ci('npx vitest run e2e/a.test.ts --config e2e.config.ts')).toEqual(['npx vitest run e2e/a.test.ts --config e2e.config.ts']);
    expect(ci('pytest lent/test_a.py', {}, porte('pytest'))).toEqual(['pytest lent/test_a.py']);
  });

  it('E19 ter — une porte qui retire une partie de sa suite (--exclude, --shard, -t, ce qui suit « -- ») ne couvre aucun fichier ; une option sans effet, si', () => {
    const porte = (test: string) => `porte:\n  test: ${test}\n`;
    const retirent = ['npx vitest run --exclude e2e/**', 'npx vitest run --dir src', 'npx vitest run --shard=1/3', 'npx vitest run --changed', 'npx vitest run -t unit',
      'npx jest --testPathIgnorePatterns e2e', 'npx jest --onlyChanged'];
    for (const t of retirent) {
      const commande = `${t.includes('jest') ? 'npx jest' : 'npx vitest run'} e2e/a.test.ts`;
      expect([t, ci(commande, {}, porte(t))]).toEqual([t, [commande]]);
    }
    for (const t of ['npx vitest run --coverage --reporter dot', 'npx vitest run --maxWorkers=$CADENCE_TEST_WORKERS', 'npx vitest run --bail 1 2>&1']) {
      expect([t, ci('npx vitest run e2e/a.test.ts', {}, porte(t))]).toEqual([t, []]);
    }
    expect(ci('npx jest a.test.js', {}, porte('npx jest --ci --runInBand'))).toEqual([]);
    // npm passe au script ce qui suit « -- »
    const files = { 'package.json': '{"scripts":{"test":"vitest run"}}' }, un = 'npx vitest run e2e/a.test.ts';
    expect(ci(un, files, porte('npm test -- --exclude e2e/**'))).toEqual([un]);
    expect(ci(un, files, porte('npm test -- src/a.test.ts'))).toEqual([un]);
    expect(ci(un, files, porte('npm test -- --coverage'))).toEqual([]);
    // côté CI, à côté de ses fichiers : une option inconnue reste signalée, une option sans effet non
    expect(ci(`${un} --environment jsdom`)).toEqual([`${un} --environment jsdom`]);
    expect(ci(`${un} --coverage`)).toEqual([]);
  });

  it('E19 quinquies — une option qui ne retire rien de la suite la laisse entière, quelle que soit son écriture ; une option qui peut retirer, non', () => {
    const porte = (test: string) => `porte:\n  test: ${test}\n`, un = 'npx vitest run test/a.test.ts', jest = 'npx jest a.test.js';
    const neutres = ['--testTimeout=20000', '--testTimeout 20000', '--test-timeout=20000', '--retry=2', '--retry 2', '--retry.count 2', '--no-file-parallelism',
      '--fileParallelism=false', '--hookTimeout 1000 --teardownTimeout 1000', '--isolate false', '--no-isolate', '--sequence.shuffle', '--logHeapUsage',
      '--outputFile.junit=r.xml', '--outputFile r.xml', '--maxConcurrency 2', '--slowTestThreshold 900', '--watch=false', '--no-watch', '--run', '--no-cache', '--silent passed-only'];
    for (const o of neutres) expect([o, ci(un, {}, porte(`npx vitest run ${o}`))]).toEqual([o, []]);
    for (const o of ['--testTimeout=1', '--detectOpenHandles', '-w 2', '-w=50%', '--logHeapUsage --randomize', '--workerIdleMemoryLimit 1GB']) {
      expect([o, ci(jest, {}, porte(`npx jest ${o}`))]).toEqual([o, []]);
    }
    // côté CI aussi, et ce qui suit « -- » d'un script npm
    expect(ci(`${un} --testTimeout=20000 --retry 2`)).toEqual([]);
    expect(ci(un, { 'package.json': '{"scripts":{"test":"vitest run"}}' }, porte('npm test -- --testTimeout 20000'))).toEqual([]);
    for (const o of ['--allowOnly', '--tagsFilter lent', '--clearCache', '--listTags', '--typecheck.only', '--mergeReports', '--watch', '--testTimeout 20000 test/b.test.ts', '--no-file-parallelism test/b.test.ts']) {
      expect([o, ci(un, {}, porte(`npx vitest run ${o}`))]).toEqual([o, [un]]);
    }
  });

  it('E19 quater — la suite entière ne couvre que les fichiers nommés depuis son dossier, quelle que soit la façon de le dire', () => {
    const porte = (dir: string) => `porte:\n  test:\n    - { dir: ${dir}, run: npx vitest run }\n`;
    const un = 'npx vitest run api.test.ts', etape = (wf: string, config = porte('front')) => ciParityGaps(project({ '.github/workflows/ci.yml': wf }, config)).map((g) => g.command);
    const dans = (dir: string) => WF(`      - run: ${un}\n        working-directory: ${dir}\n`);
    const defautDuJob = (dir: string) => WF(`      - run: ${un}\n`, `    defaults:\n      run:\n        working-directory: ${dir}\n`);
    const defautDuWorkflow = (dir: string) => `defaults:\n  run:\n    working-directory: ${dir}\n${WF(`      - run: ${un}\n`)}`;
    for (const wf of [dans('back'), WF(`      - run: ${un}\n`), WF(`      - run: cd back && ${un}\n`), defautDuJob('back'), defautDuWorkflow('back')]) expect([wf, etape(wf)]).toEqual([wf, [un]]);
    for (const wf of [dans('front'), dans('./front'), dans('front/'), WF(`      - run: cd front/ && ${un}\n`), defautDuJob('front'), defautDuWorkflow('front')]) {
      expect([wf, etape(wf)]).toEqual([wf, []]);
      expect([wf, etape(wf, porte('./front/'))]).toEqual([wf, []]);
    }
    // porte à la racine, CI dans un sous-dossier par le défaut du workflow : sa suite n'est pas celle de la racine
    expect(etape(defautDuWorkflow('back'), GATE)).toEqual([un]);
    // le défaut du job l'emporte sur celui du workflow, l'étape sur les deux
    expect(etape(`defaults:\n  run:\n    working-directory: back\n${defautDuJob('front')}`)).toEqual([]);
  });

  it('E20 — sous-shells : (cd backend && npm test) && (cd frontend && npx vitest run) est lu, le cd ne fuit pas hors de la parenthèse', () => {
    const files = { 'backend/package.json': '{"scripts":{"test":"jest"}}', 'frontend/package.json': '{"scripts":{"test":"vitest run"}}' };
    const gate = 'porte:\n  test:\n    - { dir: backend, run: npm test }\n    - { dir: frontend, run: npx vitest run }\n';
    expect(ci('(cd backend && npm test) && (cd frontend && npx vitest run)', files, gate)).toEqual([]);
    expect(ci('(cd frontend && npm test)', files, gate)).toEqual([]);
    expect(ci('(cd backend && true); npm test', { ...files, 'package.json': '{"scripts":{"test":"playwright test"}}' }, gate)).toEqual(['playwright test']);
  });

  it('E21 — une option qui désigne une autre suite (-c, --config, --project) fait une autre commande', () => {
    expect(ci('npx vitest run -c vitest.e2e.config.ts')).toEqual(['npx vitest run -c vitest.e2e.config.ts']);
    expect(ci('npx jest --config ./test/jest-e2e.json', {}, 'porte:\n  test: npx jest\n')).toEqual(['npx jest --config ./test/jest-e2e.json']);
    const pw = 'porte:\n  test: npx playwright test --project=chromium\n';
    expect(ci('npx playwright test --project=firefox', {}, pw)).toEqual(['npx playwright test --project=firefox']);
    expect(ci('npx playwright test --project=chromium --headed', {}, pw)).toEqual([]);
  });

  it('E22 — le script test:e2e d\'un package.json (vitest run -c …) n\'est pas couvert par une porte vitest run', () => {
    const files = { 'package.json': '{"scripts":{"test:e2e":"vitest run -c vitest.e2e.config.ts"}}' };
    expect(ci('npm run test:e2e', files)).toEqual(['vitest run -c vitest.e2e.config.ts']);
  });

  it('E23 — une variable d\'environnement devant un script npm ne l\'empêche pas d\'être déplié (CI=true npm test, DEBUG=… npm run test:e2e -- …)', () => {
    const files = { 'package.json': '{"scripts":{"test":"vitest run"}}' };
    expect(ci('CI=true npm test', files)).toEqual([]);
    const wh = { 'frontend/package.json': '{"scripts":{"test:e2e":"vitest run -c vitest.e2e.config.ts"}}' };
    const gate = 'porte:\n  test:\n    - { dir: frontend, run: npm run test:e2e }\n';
    const wf = WF('      - run: DEBUG=pw:api npm run test:e2e -- --reporter=junit\n        working-directory: frontend\n');
    expect(ciParityGaps(project({ '.github/workflows/ci.yml': wf, ...wh }, gate)).map((g) => g.command)).toEqual([]);
    expect(ciParityGaps(project({ '.github/workflows/ci.yml': wf, ...wh })).map((g) => g.command)).toEqual(['vitest run -c vitest.e2e.config.ts']);
  });

  it('E24 — une redirection (2>&1 | tee, > out.log, 2>/dev/null) ne coupe pas la commande et ne compte pas dans la clé', () => {
    expect(ci('npx vitest run 2>&1 | tee log')).toEqual([]);
    expect(ci('npx vitest run > out.log')).toEqual([]);
    expect(ci('npx vitest run 2>/dev/null')).toEqual([]);
    expect(ci('npx vitest run 2>&1 -c vitest.e2e.config.ts')).toEqual(['npx vitest run 2>&1 -c vitest.e2e.config.ts']);
    expect(ci('npx vitest run 2>&1 -c vitest.e2e.config.ts', {}, 'porte:\n  test: npx vitest run -c vitest.e2e.config.ts\n')).toEqual([]);
    expect(ci('npx playwright test --reporter=line 2>&1 | tee e2e.log')).toEqual(['npx playwright test --reporter=line 2>&1']);
  });
});
