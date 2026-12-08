import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { GATE_LOCK, verifyGate } from '../src/verify/verify-gate.js';
import { verdictFor } from '../src/porte/gate-verdict.js';
import { sharedStateDir } from '../src/session/state.js';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/** Un dépôt dont la porte attend qu'un fichier `stop` (hors du dépôt) existe : la première porte tourne tant que le test ne la libère pas. */
function project(): { repo: string; sha: string; stop: string; started: string } {
  const side = tempDir();
  const stop = join(side, 'stop');
  const started = join(side, 'started');
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: touch ${started}; while [ ! -f ${stop} ]; do sleep 0.05; done\n`);
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  return { repo, sha: git(repo, 'rev-parse', 'HEAD'), stop, started };
}

async function gate(repo: string, sha: string) {
  const lines: string[] = [];
  const file = join(repo, 'cadence.yaml');
  const code = await verifyGate({ repo, sha, config: readPorteConfig(file), verify: readVerifyConfig(file), out: (l) => lines.push(l) });
  return { code, text: lines.join('\n') };
}

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setTimeout(r, 25));
  expect(cond()).toBe(true);
}

describe('L934 — une seule verify --gate à la fois par dépôt', () => {
  it('une seconde porte lancée pendant la première est refusée (code 2, rien joué ni noté) ; la première finit verte, puis le verrou est rendu', async () => {
    const { repo, sha, stop, started } = project();
    const first = gate(repo, sha);
    await until(() => existsSync(started));
    const lock = join(sharedStateDir(repo), GATE_LOCK);
    expect(JSON.parse(readFileSync(lock, 'utf8'))).toMatchObject({ pid: process.pid, wave: `verify --gate ${sha.slice(0, 7)}` });

    const second = await gate(repo, sha);
    expect(second.code).toBe(2);
    expect(second.text).toContain('refusée, rien n\'est joué — une porte tourne déjà sur ce dépôt');
    expect(second.text).toContain(`pid ${process.pid}`);
    expect(second.text).not.toMatch(/✓|✗|: vert|: rouge/);
    expect(verdictFor(repo, sha)).toBeNull();

    writeFileSync(stop, '');
    const r = await first;
    expect(r.code).toBe(0);
    expect(verdictFor(repo, sha)?.code).toBe(0);
    expect(existsSync(lock)).toBe(false);

    // Le verrou rendu, une nouvelle porte joue.
    expect((await gate(repo, sha)).code).toBe(0);
  });

  it('le verrou d\'une porte morte (pid disparu) ne bloque pas : il est repris', async () => {
    const { repo, sha, stop } = project();
    writeFileSync(stop, '');
    writeFileSync(join(sharedStateDir(repo), GATE_LOCK), JSON.stringify({ pid: 2 ** 22 + 12345, wave: 'verify --gate 0000000', started: '2026-11-27T10:00:00.000Z' }));
    const r = await gate(repo, sha);
    expect(r.code).toBe(0);
    expect(r.text).not.toContain('refusée');
  });

  it('l\'agent livreur lance la porte avec un délai de 600000 ms ou en arrière-plan, jamais deux portes sur le même arbre', () => {
    const livreur = readFileSync(join(__dirname, '..', 'agents', 'livreur.md'), 'utf8');
    expect(livreur).toContain('timeout 600000');
    expect(livreur).toContain('run_in_background');
    expect(livreur).toMatch(/never a second gate/i);
  });
});
