import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { verdictFor } from '../src/porte/gate-verdict.js';

import { verifyGate } from '../src/verify/verify-gate.js';
import { fakeRemote } from './fake-ssh.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/* ---------- C1 : verify --gate ---------- */

function project(orchestrate: string) {
  const remote = fakeRemote();
  const mark = join(tempDir(), 'ran.log');
  const repo = join(tempDir(), 'depot');
  mkdirSync(repo);
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@example.com'], ['config', 'user.name', 'T'], ['config', 'commit.gpgsign', 'false']]) git(repo, ...a);
  writeFileSync(join(repo, 'cadence.yaml'), `orchestrate:\n${orchestrate.replaceAll('{MARK}', mark)}verify:\n  inPlace: false\n`);
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');
  writeFileSync(join(repo, 'package-lock.json'), '{"v":1}\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  return { repo, sha: git(repo, 'rev-parse', 'HEAD'), remote, mark, work: join(remote.home, '.cadence-gate', 'depot') };
}
type Proj = ReturnType<typeof project>;
const marks = (p: Proj) => (existsSync(p.mark) ? readFileSync(p.mark, 'utf8').split('\n').filter(Boolean) : []);
async function gate(p: Proj) {
  const lines: string[] = [];
  const cfg = join(p.repo, 'cadence.yaml');
  const code = await verifyGate({ repo: p.repo, sha: p.sha, config: readPorteConfig(cfg), verify: readVerifyConfig(cfg), env: p.remote.env, out: (l) => lines.push(l) });
  return { code, text: lines.join('\n'), lines };
}
const HOST = '  gate:\n    host: machine\n    install: mkdir -p node_modules\n';

describe('L403 probe — R6 (C1) : bords de la connexion perdue de verify --gate', () => {
  it('R6 — 255 pendant la 2e étape (tests) après un build vert distant : le build n\'est dit qu\'une fois, rejeu local complet', async () => {
    const p = project(`  build: echo "build $(pwd)" >> {MARK}\n  test: echo "tests $(pwd)" >> {MARK}\n${HOST}`);
    // 1er appel de commande de porte = build, 2e = tests.
    p.remote.loseNth('export CADENCE_TEST_WORKERS', 2);
    const r = await gate(p);
    expect(r.code).toBe(0);
    expect(r.lines.filter((l) => l.startsWith('✓ build'))).toHaveLength(1);
    expect(r.lines.filter((l) => l.startsWith('✓ tests'))).toHaveLength(1);
    expect(r.text).toContain('connexion perdue avec machine pendant la porte — rejouée en local');
    // Le build local a bien été rejoué (le build distant ne vaut pas pour le verdict).
    expect(marks(p).filter((m) => m.startsWith('build')).some((m) => !m.includes('.cadence-gate'))).toBe(true);
    expect(verdictFor(p.repo, p.sha)?.code).toBe(0);
  });

  it('R6 — 255 pendant le rejeu seul d\'un rouge : rejeu local, ni rouge ni instable déduit du 255', async () => {
    const p = project(`  test: sh -c 'test -f fixed.txt || { echo " FAIL  a.test.ts > suite > cas"; exit 1; }'\n  testReplay: echo ran {files}\n${HOST}`);
    // 1: tests (rouge), 2: rejeu seul → perdu.
    p.remote.loseNth('export CADENCE_TEST_WORKERS', 2);
    const r = await gate(p);
    expect(r.text).toContain('connexion perdue avec machine pendant la porte — rejouée en local');
    // Rejoué en local, le même scénario rend le verdict d'une porte locale (tests rouges puis rejeu qui passe = instable → vert).
    const local = project(`  test: sh -c 'test -f fixed.txt || { echo " FAIL  a.test.ts > suite > cas"; exit 1; }'\n  testReplay: echo ran {files}\n`);
    const l = await gate(local);
    expect(r.code).toBe(l.code);
  });

  it('R6 — 255 sur chaque commande successive (hôte instable) : une seule ligne « connexion perdue », verdict local', async () => {
    const p = project(`  build: echo b\n  test: echo t\n${HOST}`);
    p.remote.lose('export CADENCE_TEST_WORKERS');
    const r = await gate(p);
    expect(r.code).toBe(0);
    expect(r.lines.filter((l) => l.includes('connexion perdue'))).toHaveLength(1);
  });

  it('R6 — 255 puis code 1 local : le rouge local reste rouge (code 1), non confondu avec la perte', async () => {
    const p = project(`  test: echo ' FAIL  a.test.ts > suite > cas'; exit 1\n${HOST}`);
    p.remote.lose('export CADENCE_TEST_WORKERS');
    const r = await gate(p);
    expect(r.code).toBe(1);
    expect(r.text).toContain('rejouée en local');
    expect(verdictFor(p.repo, p.sha)?.code).toBe(1);
  });

  it('R8 — code distant 2 ou 127 ou 130 : rouge, pas de repli', async () => {
    for (const c of [2, 127, 130, 254]) {
      const p = project(`  test: echo "tests $(pwd)" >> {MARK}; exit ${c}\n${HOST}`);
      const r = await gate(p);
      expect(r.code, `exit ${c}`).toBe(1);
      expect(r.text, `exit ${c}`).not.toContain('rejouée en local');
      expect(marks(p), `exit ${c}`).toHaveLength(1);
    }
  });
});
