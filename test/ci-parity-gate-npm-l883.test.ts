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

/** Le package.json du dépôt signalé par le compte pro le 26-11 (Angular) : `gate` enchaîne plusieurs npm run puis ng test. */
const ANGULAR = {
  ng: 'ng',
  build: 'ng build',
  test: 'ng test',
  lint: 'ng lint',
  'format:check': 'prettier --check "src/**/*.{ts,html,scss}"',
  gate: 'npm run lint && npm run format:check && npm run build && ng test --no-watch',
};
/** Le même, dont la porte ne joue pas ng test : l'écart avec la CI est vrai. */
const SANS_TEST = { ...ANGULAR, gate: 'npm run lint && npm run format:check && npm run build' };

interface Depot {
  gate: string;
  scripts?: Record<string, string>;
  ci?: string[];
  /** Le dossier du package.json et le working-directory de la CI. */
  app?: string;
}

function gaps({ gate, scripts = ANGULAR, ci = ['npm ci', 'npx ng test --no-watch'], app = '.' }: Depot): string[] {
  const dir = join(tempDir(), 'p');
  mkdirSync(join(dir, '.github/workflows'), { recursive: true });
  mkdirSync(join(dir, app), { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'cadence.yaml'), `porte:\n  precheck: false\n  test: ${JSON.stringify(gate)}\n`);
  writeFileSync(join(dir, app, 'package.json'), JSON.stringify({ scripts }));
  const steps = ci.map((run) => `      - run: ${JSON.stringify(run)}\n${app === '.' ? '' : `        working-directory: ${app}\n`}`).join('');
  writeFileSync(join(dir, '.github/workflows/ci.yml'), `name: ci\non: push\njobs:\n  t:\n    runs-on: x\n    steps:\n${steps}`);
  return ciParityGaps(dir).map((g) => g.command);
}

/** Les façons d'appeler le script `gate` depuis porte.test qui n'étaient pas dépliées avant L883 (sortie filtrée, option avant le nom…). */
const APPELS = [
  'npm run gate 2>&1 | tail -40',
  'set -o pipefail; npm run gate 2>&1 | tail -40',
  'npm run gate > /tmp/gate.log',
  'npm run gate 2>&1',
  'npm run -s gate',
  'npm run --silent gate',
  'npm --loglevel=warn run gate',
  'npm run-script gate',
  'npm --prefix . run gate',
  'bash -c "npm run gate"',
  "sh -c 'npm run gate 2>&1 | tail -40'",
];

describe('parité porte ↔ CI — un script npm qui enchaîne plusieurs npm run puis ng test (L883, compte pro du 26-11)', () => {
  it('R1 — le cas signalé : porte.test = npm run gate, la CI joue npx ng test --no-watch : rien à signaler', () => {
    expect(gaps({ gate: 'npm run gate' })).toEqual([]);
  });

  it('R2 — le script gate est déplié quelle que soit la forme de son appel : rien à signaler', () => {
    for (const gate of APPELS) expect(gaps({ gate }), gate).toEqual([]);
  });

  it('R3 — un vrai écart reste signalé : la porte joue gate sans ng test, sous chacune de ces formes', () => {
    for (const gate of ['npm run gate', ...APPELS]) expect(gaps({ gate, scripts: SANS_TEST }), gate).toEqual(['npx ng test --no-watch']);
  });

  it('R4 — une autre suite de la CI (ng e2e) reste signalée à côté de ng test couvert', () => {
    expect(gaps({ gate: 'npm run gate 2>&1 | tail -40', ci: ['npx ng test --no-watch', 'npx ng e2e'] })).toEqual(['npx ng e2e']);
  });

  it('R5 — --prefix lit le package.json de ce dossier, celui de la CI quand elle y joue (working-directory)', () => {
    expect(gaps({ gate: 'npm --prefix app run gate', app: 'app' })).toEqual([]);
    expect(gaps({ gate: 'npm run gate --prefix=app 2>&1 | tail', app: 'app' })).toEqual([]);
    expect(gaps({ gate: 'npm --prefix app run gate', app: 'app', scripts: SANS_TEST })).toEqual(['npx ng test --no-watch']);
  });

  it('R6 — côté CI aussi : npm run test:ci 2>&1 | tee ci.log est déplié, puis comparé', () => {
    const scripts = { ...ANGULAR, 'test:ci': 'ng test --no-watch --browsers=ChromeHeadless' };
    expect(gaps({ gate: 'npm run gate', scripts, ci: ['npm run test:ci 2>&1 | tee ci.log'] })).toEqual([]);
    expect(gaps({ gate: 'npm run gate', scripts: { ...SANS_TEST, 'test:ci': scripts['test:ci'] }, ci: ['npm run test:ci 2>&1 | tee ci.log'] })).toEqual([
      'ng test --no-watch --browsers=ChromeHeadless',
    ]);
  });

  it('R7 — une option qui change de paquet (--workspace, --filter) ou un argument en plus : pas déplié, la commande reste entière', () => {
    expect(gaps({ gate: 'npm run gate --workspace=web' })).toEqual(['npx ng test --no-watch']);
    expect(gaps({ gate: 'pnpm --filter web gate' })).toEqual(['npx ng test --no-watch']);
  });
});
