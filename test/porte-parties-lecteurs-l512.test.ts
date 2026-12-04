import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';

import { verifyGate } from '../src/verify/verify-gate.js';
import { fakeRemote } from './fake-ssh.js';
import { git } from './session-harness.js';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

// L512 (fiche docs/specs/rejeu-porte-composee) : les lecteurs de orchestrate.test en liste de parties — la porte du lot et sa ligne de base (R3–R6, R8), le contrôle de la session accept et le message de porte verte (R9),
// cadence verify --gate (R6, R9) et la porte déportée (R9). Les lanceurs sont des `gate.sh` dans `backend/` et `frontend/`, joués par « cd <dir> && sh gate.sh », donc depuis leur dossier (« ../a.txt » est le fichier commité par le lot).

afterEach(cleanupTempDirs);
const LABEL = 'backend : sh gate.sh ; frontend : sh gate.sh';
const lines = (log: string): string[] => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);

/** Dépôt de `cadence verify --gate` : la porte en parties (`backend/gate.sh`, `frontend/gate.sh`), `.gitignore` sur node_modules, copie jetable imposée. */
function gateProject(s: { backend: string; frontend: string }, extra = ''): { repo: string; sha: string } {
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), `orchestrate:\n  test:\n    - { dir: backend, run: sh gate.sh }\n    - { dir: frontend, run: sh gate.sh, replay: "sh gate.sh {files}" }\n${extra}verify:\n  inPlace: false\n`);
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');
  for (const [dir, text] of Object.entries(s)) {
    mkdirSync(join(repo, dir), { recursive: true });
    writeFileSync(join(repo, dir, 'gate.sh'), `${text}\n`);
  }
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  return { repo, sha: git(repo, 'rev-parse', 'HEAD') };
}

async function gate(repo: string, sha: string, env?: Record<string, string | undefined>) {
  const out: string[] = [];
  const cfg = join(repo, 'cadence.yaml');
  const code = await verifyGate({ repo, sha, config: readPorteConfig(cfg), verify: readVerifyConfig(cfg), out: (l) => out.push(l), ...(env ? { env } : {}) });
  return { code, text: out.join('\n') };
}
const FRONT_RED = (log: string) => `echo "$PWD $@" >> ${log}; if [ -n "$1" ]; then echo " ✓ $@ (1 test)"; exit 0; fi; echo " FAIL  src/x.spec.ts > charge"; exit 1`;

describe('L512 R6/R9 — cadence verify --gate joue la porte en parties et rejoue chaque rouge dans sa partie', () => {
  it('R9 — toutes les parties jouées, rouge de charge du frontend rejoué chez lui : porte verte qui le dit instable, étape libellée « dir : run ; … »', async () => {
    const log = join(tempDir(), 'gate.log');
    const { repo, sha } = gateProject({ backend: `echo "$PWD $@" >> ${log}; exit 0`, frontend: FRONT_RED(log) });
    const r = await gate(repo, sha);
    expect(r.code).toBe(0);
    expect(r.text).toContain(`✓ tests (${LABEL}) — 1 test(s) rouge(s) sous charge, verts rejoués seuls (instables sous charge) :`);
    expect(r.text).toContain('  - src/x.spec.ts > charge');
    const all = lines(log);
    expect(all.some((l) => /\/backend $/.test(l))).toBe(true);
    expect(all.filter((l) => /\/frontend src\/x\.spec\.ts$/.test(l))).toHaveLength(1);
  });
  it('R9 — backend rouge sans replay et frontend instable : porte rouge, parties rouges nommées, seul le rouge du backend listé', async () => {
    const log = join(tempDir(), 'gate.log');
    const { repo, sha } = gateProject({ backend: 'echo " FAIL  src/b.spec.ts > bug"; exit 1', frontend: FRONT_RED(log) });
    const r = await gate(repo, sha);
    expect(r.code).toBe(1);
    expect(r.text).toContain(`✗ tests (${LABEL}) — code 1`);
    expect(r.text).toContain('  parties rouges : backend (code 1), frontend (code 1)');
    expect(r.text).toContain('  - src/b.spec.ts > bug');
    expect(r.text).not.toMatch(/^  - src\/x\.spec\.ts > charge$/m);
    expect(r.text).toMatch(/^    - src\/x\.spec\.ts > charge$/m); // dit instable, à part
    expect(r.text).toMatch(/verify --gate \w+ : rouge \(1 étape sur 1\)/);
  });
  it('R5/R9 — même nom rouge dans les deux parties, vert seulement au rejeu du frontend : la porte reste rouge sur ce nom', async () => {
    const log = join(tempDir(), 'gate.log');
    const { repo, sha } = gateProject({ backend: `echo "$PWD $@" >> ${log}; echo " FAIL  src/a.spec.ts > same"; exit 1`, frontend: `echo "$PWD $@" >> ${log}; if [ -n "$1" ]; then echo " ✓ $@ (1 test)"; exit 0; fi; echo " FAIL  src/a.spec.ts > same"; exit 1` }, '');
    writeFileSync(join(repo, 'cadence.yaml'), `orchestrate:\n  test:\n    - { dir: backend, run: sh gate.sh, replay: "sh gate.sh {files}" }\n    - { dir: frontend, run: sh gate.sh, replay: "sh gate.sh {files}" }\nverify:\n  inPlace: false\n`);
    git(repo, 'commit', '-qam', 'parties avec replay');
    const r = await gate(repo, git(repo, 'rev-parse', 'HEAD'));
    expect(r.code).toBe(1);
    expect(r.text).toContain('  - src/a.spec.ts > same');
    expect(r.text).not.toContain('instable');
    expect(lines(log).filter((l) => /\/backend src\/a\.spec\.ts$/.test(l))).toHaveLength(2);
    expect(lines(log).filter((l) => /\/frontend src\/a\.spec\.ts$/.test(l))).toHaveLength(1);
  });
  it.each([
    ['erreur de compilation', 'echo "Error: type error in src/foo.ts"; exit 1'],
    ['seuil de couverture', 'echo "ERROR: Coverage for lines (50%) does not meet global threshold (80%)"; exit 1'],
    ['dossier introuvable', null],
  ])('R3 — BLOQUANT revue : partie rouge sans test nommé (%s) + instables d\'une autre partie : la porte reste rouge, jamais 0', async (_, backend) => {
    const log = join(tempDir(), 'gate.log');
    const { repo, sha } = gateProject({ backend: backend ?? 'exit 0', frontend: FRONT_RED(log) }, '');
    let at = sha;
    if (backend === null) {
      writeFileSync(join(repo, 'cadence.yaml'), `orchestrate:\n  test:\n    - { dir: nope, run: sh gate.sh }\n    - { dir: frontend, run: sh gate.sh, replay: "sh gate.sh {files}" }\nverify:\n  inPlace: false\n`);
      git(repo, 'commit', '-qam', 'dossier introuvable');
      at = git(repo, 'rev-parse', 'HEAD');
    }
    const r = await gate(repo, at);
    expect(r.code).toBe(1);
    expect(r.text).not.toContain(': vert');
    expect(r.text).toMatch(/parties rouges : (backend|nope) \(code [1-9]\d*\)/);
  });
  it('R9 — forme chaîne : libellé et lancement inchangés', async () => {
    const repo = gitRepo();
    writeFileSync(join(repo, 'cadence.yaml'), 'orchestrate:\n  test: "echo ok"\nverify:\n  inPlace: false\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    const r = await gate(repo, git(repo, 'rev-parse', 'HEAD'));
    expect(r.code).toBe(0);
    expect(r.text).toContain('✓ tests (echo ok)');
  });
});

describe('L512 R9 — porte déportée : chaque partie jouée dans son dossier du worktree de l\'hôte', () => {
  it('R9 — la partie et son rejeu tournent dans <worktree de l\'hôte>/frontend', async () => {
    const remote = fakeRemote();
    const mark = join(tempDir(), 'ran.log');
    const parent = tempDir();
    const repo = join(parent, 'depot');
    mkdirSync(repo);
    for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@example.com'], ['config', 'user.name', 'T'], ['config', 'commit.gpgsign', 'false']]) git(repo, ...a);
    writeFileSync(join(repo, 'cadence.yaml'), `orchestrate:\n  test:\n    - { dir: frontend, run: "pwd >> ${mark}; echo ' FAIL  a.test.ts > suite > cas'; exit 1", replay: "pwd >> ${mark}; echo ran {files}" }\n  gate:\n    host: machine\n    install: mkdir -p node_modules\nverify:\n  inPlace: false\n`);
    writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');
    writeFileSync(join(repo, 'package-lock.json'), '{"v":1}\n');
    mkdirSync(join(repo, 'frontend'));
    writeFileSync(join(repo, 'frontend', '.keep'), '');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'init');
    mkdirSync(join(repo, 'node_modules', 'dep'), { recursive: true });
    writeFileSync(join(repo, 'node_modules', 'dep', 'index.js'), 'local');
    const r = await gate(repo, git(repo, 'rev-parse', 'HEAD'), remote.env);
    expect(r.text).toContain('porte jouée sur');
    expect(r.code).toBe(0);
    expect(r.text).toContain('instables sous charge');
    const where = lines(mark);
    expect(where).toHaveLength(2);
    const work = join(remote.home, '.cadence-gate', 'depot', 'wt');
    for (const w of where) expect(w).toMatch(new RegExp(`^${work.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[^/]+/frontend$`));
  });
});
