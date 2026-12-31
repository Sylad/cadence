// L1331 : à la fin de verify --gate, une étape verte qui a pris plus de 70 % de son délai est signalée en une ligne.
// Sources des données :
// - cas vécu : plan, lot L1331 (.cadence/raf.yaml) et sa demande (.cadence/contrats/L1331.json) : warhammer40k, 31-12, une partie de tests à 28 min pour 30 ;
// - la porte en parties de warhammer40k : docs/specs/rejeu-porte-composee/fiche.yaml, cas C4 (« orchestrate.test de warhammer40k ») ;
//   (la partie longue placée au frontend et la durée de l'autre partie sont des choix du test, la demande ne les donne pas) ;
// - 1 998 s à 4 workers, 120 min de délai au plancher : docs/etudes/2026-11-25-temps-lot-prod-et-tests.md, docs/porte.md (L812/t1).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { verifyGate, verifyTests, type GateCtx } from '../src/verify/verify-gate.js';
import { fakeRemote } from './fake-ssh.js';
import { git } from './session-harness.js';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const MIN = 60_000;
const VITEST = "npx vitest run --exclude '**/*.e2e.spec.ts'";
const WARHAMMER = `porte:\n  test:\n    - { dir: backend, run: npm test }\n    - { dir: frontend, run: "${VITEST}", replay: "npx vitest run {files}" }\n`;

function project(yaml: string, verify = 'verify:\n  inPlace: false\n'): { repo: string; sha: string } {
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), `${yaml}${verify}`);
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');
  for (const d of ['backend', 'frontend']) {
    mkdirSync(join(repo, d));
    writeFileSync(join(repo, d, '.keep'), '');
  }
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  return { repo, sha: git(repo, 'rev-parse', 'HEAD') };
}

/** Des lanceurs `npm` et `npx` en tête du PATH : les commandes de la porte sont celles de warhammer40k, leur corps est posé par le test. */
function lanceurs(o: { npm?: string; npx?: string } = {}): Record<string, string | undefined> {
  const bin = tempDir();
  for (const nom of ['npm', 'npx'] as const) {
    writeFileSync(join(bin, nom), `#!/bin/sh\n${o[nom] ?? 'exit 0'}\n`);
    chmodSync(join(bin, nom), 0o755);
  }
  return { ...process.env, CADENCE_TEST_WORKERS: undefined, CADENCE_MAX_SESSIONS: undefined, PATH: `${bin}${delimiter}${process.env.PATH}` };
}

/** L'horloge de la porte : la n-ième commande jouée dure `durees[n]` ms (deux lectures par commande : son départ, sa fin). */
function chrono(...durees: number[]): () => number {
  let t = 0, lectures = 0;
  return () => (lectures++ % 2 ? (t += durees[(lectures >> 1) - 1] ?? 0) : t);
}

const LIBRE = { cores: 32, load: 0 };
async function gate(p: { repo: string; sha: string }, o: Partial<GateCtx> = {}, tests?: string[]) {
  const lines: string[] = [];
  const cfg = join(p.repo, 'cadence.yaml');
  const ctx: GateCtx = { ...p, config: readPorteConfig(cfg), verify: readVerifyConfig(cfg), out: (l) => lines.push(l), env: lanceurs(), ...LIBRE, ...o };
  const code = await (tests ? verifyTests(ctx, tests) : verifyGate(ctx));
  return { code, lines, signal: lines.filter((l) => l.includes('de son délai')) };
}

describe('L1331 — une étape verte à plus de 70 % de son délai', () => {
  it('cas vécu : une partie de tests à 28 min pour 30 → une ligne (étape, durée, délai, part), juste avant le verdict, code 0', async () => {
    const p = project(WARHAMMER);
    const r = await gate(p, { chrono: chrono(6 * MIN, 28 * MIN) });
    const short = p.sha.slice(0, 7);
    expect(r.code).toBe(0);
    expect(r.lines.slice(-2)).toEqual([
      `verify --gate ${short} : étape verte à plus de 70 % de son délai — tests (frontend : ${VITEST}) : durée 28 min, délai 30 min, part 93,3 % (L1331)`,
      `verify --gate ${short} : vert`,
    ]);
    expect(r.signal).toHaveLength(1);
  });

  it('le délai vaut par partie : deux parties à 20 min (40 min en tout) ne sont pas signalées ; deux à 28 et 25 min le sont sur la même ligne', async () => {
    const p = project(WARHAMMER);
    expect((await gate(p, { chrono: chrono(20 * MIN, 20 * MIN) })).signal).toEqual([]);
    const { signal } = await gate(p, { chrono: chrono(28 * MIN, 25 * MIN) });
    expect(signal).toHaveLength(1);
    expect(signal[0]).toContain('tests (backend : npm test) : durée 28 min, délai 30 min, part 93,3 % ; tests (frontend');
    expect(signal[0]).toContain('durée 25 min, délai 30 min, part 83,3 %');
  });

  it.each([[20.9, false], [21, false], [21.01, true]])('le seuil : %s min sur 30 → signalée : %s', async (min, dite) => {
    const r = await gate(project('porte:\n  build: npm run build\n'), { chrono: chrono(min * MIN) });
    expect(r.code).toBe(0);
    expect(r.signal).toHaveLength(dite ? 1 : 0);
    if (dite) expect(r.signal[0]).toMatch(/build \(npm run build\) : durée 21 min, délai 30 min, part 70,1 %/); // jamais « 70 % » à côté de « plus de 70 % »
  });

  it('le délai comparé est celui de la porte, allongé sous charge : 1 998 s (33,3 min) au plancher, 120 min de délai → rien', async () => {
    const p = project('porte:\n  test: npx vitest run\n');
    const r = await gate(p, { load: 76, chrono: chrono(1_998_000) });
    expect(r.lines.join('\n')).toContain('délai de chaque commande 120 min');
    expect(r.signal).toEqual([]);
    expect((await gate(p, { load: 76, chrono: chrono(100 * MIN) })).signal[0]).toContain('durée 100 min, délai 120 min, part 83,3 %');
  });

  it('une commande sur plusieurs lignes dans cadence.yaml : le signalement reste une seule ligne', async () => {
    const { signal } = await gate(project('porte:\n  build: |\n    npm ci\n    npm run build\n'), { chrono: chrono(28 * MIN) });
    expect(signal).toHaveLength(1);
    expect(signal[0]).not.toContain('\n');
    expect(signal[0]).toContain('build (npm ci npm run build) : durée 28 min');
  });

  it('étape rouge à 28 min : jamais signalée, code 1 ; l\'étape verte lente de la même porte l\'est', async () => {
    const p = project('porte:\n  build: npm run build\n  test: npx vitest run\n');
    const r = await gate(p, { env: lanceurs({ npx: 'exit 1' }), chrono: chrono(25 * MIN, 28 * MIN) });
    expect(r.code).toBe(1);
    expect(r.signal).toHaveLength(1);
    expect(r.signal[0]).toContain('build (npm run build) : durée 25 min');
    expect(r.signal[0]).not.toContain('tests');
    expect(r.lines.at(-1)).toContain(': rouge (1 étape sur 2)');
  });

  it('verte au rejeu seul (instable sous charge) : signalée d\'après la commande de la porte, pas d\'après le rejeu', async () => {
    const npx = 'case "$*" in *a.test.ts*) echo " ✓ a.test.ts (1 test) 5ms";; *) echo " FAIL  a.test.ts > suite > cas"; exit 1;; esac';
    const p = project(WARHAMMER);
    const r = await gate(p, { env: lanceurs({ npx }), chrono: chrono(MIN, 28 * MIN, MIN) });
    expect(r.code).toBe(0);
    expect(r.lines.join('\n')).toContain('instables sous charge');
    expect(r.signal).toHaveLength(1);
    expect(r.signal[0]).toContain('durée 28 min');
    expect((await gate(p, { env: lanceurs({ npx }), chrono: chrono(MIN, MIN, 28 * MIN) })).signal).toEqual([]);
  });

  it('dans l\'arbre principal (verify.inPlace: true) et avec --tests : signalée aussi', async () => {
    const enPlace = await gate(project(WARHAMMER, 'verify:\n  inPlace: true\n'), { chrono: chrono(MIN, 28 * MIN) });
    expect(enPlace.code).toBe(0);
    expect(enPlace.signal).toHaveLength(1);
    const cibles = await gate(project('porte:\n  test: npx vitest run\n  testReplay: "npx vitest run {files}"\n'), { chrono: chrono(28 * MIN) }, ['test/a.test.ts']);
    expect(cibles.code).toBe(0);
    expect(cibles.signal[0]).toContain('tests (npx vitest run test/a.test.ts) : durée 28 min');
  });

  it('sur l\'hôte (porte.gate.host) : comparée au délai de l\'hôte, 30 min', async () => {
    const remote = fakeRemote();
    const p = project('porte:\n  test: "true"\n  gate:\n    host: machine\n    install: mkdir -p node_modules\n', '');
    writeFileSync(join(p.repo, 'package-lock.json'), '{"v":1}\n');
    git(p.repo, 'add', '.');
    git(p.repo, 'commit', '-q', '-m', 'verrou');
    const r = await gate({ repo: p.repo, sha: git(p.repo, 'rev-parse', 'HEAD') }, { env: remote.env, chrono: chrono(28 * MIN) });
    expect(r.lines.join('\n')).toContain("porte jouée sur l'hôte machine");
    expect(r.code).toBe(0);
    expect(r.signal).toHaveLength(1);
    expect(r.signal[0]).toContain('tests (true) : durée 28 min, délai 30 min, part 93,3 %');
  });

  // L1345 : ce cas exigeait le code 0 (verte au rejeu, « coupée à son délai »), un faux vert : le reste de la suite n'avait jamais été joué
  it('coupée à son délai, un rouge nommé vert seul : étape rouge, jamais signalée ; un code 124 rendu avant le délai (`timeout` interne) aussi', async () => {
    const npx = 'case "$*" in *a.test.ts*) echo " ✓ a.test.ts (1 test) 5ms";; *) echo " FAIL  a.test.ts > suite > cas"; exit 124;; esac';
    const p = project(WARHAMMER);
    const coupee = await gate(p, { env: lanceurs({ npx }), chrono: chrono(MIN, 30 * MIN, MIN) });
    expect([coupee.code, coupee.signal]).toEqual([1, []]);
    expect(coupee.lines.join('\n')).toContain('code 124 — une commande a dépassé son délai (code 124) : elle n\'est pas allée au bout, rien n\'est rejoué ni excusé');
    const avant = await gate(p, { env: lanceurs({ npx }), chrono: chrono(MIN, 28 * MIN, MIN) });
    expect([avant.code, avant.signal]).toEqual([1, []]);
  });

  // L1270 (D-113) : aucun temps réel jugé. L'horloge de Node avance de 28 min quand la commande a vraiment tourné (son fichier existe).
  it('sans horloge posée par l\'appelant : celle de Node (performance.now) est lue avant et après la commande', async () => {
    const temoin = join(tempDir(), 'jouee');
    const p = project(`porte:\n  build: touch ${temoin}\n`);
    const horloge = vi.spyOn(performance, 'now').mockImplementation(() => (existsSync(temoin) ? 28 * MIN : 0));
    try {
      const r = await gate(p);
      expect(r.code).toBe(0);
      expect(r.signal[0]).toContain('durée 28 min, délai 30 min, part 93,3 %');
    } finally {
      horloge.mockRestore();
    }
  });

  it('délai vraiment dépassé : étape rouge « délai dépassé », pas de signalement', async () => {
    const r = await gate(project('porte:\n  build: sleep 30\n'), { timeoutMs: 500 });
    expect([r.code, r.signal]).toEqual([1, []]);
    expect(r.lines.join('\n')).toContain('délai dépassé');
  });
});
