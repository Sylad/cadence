import { execFile, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { claudeConfigDir } from '../src/session-claude/launch.js';

import * as clean from '../src/session/clean.js';
import * as state from '../src/session/state.js';

// probe(L485) : bords du retrait de staleFiles / readFailedDeliveries et de l'alignement de claudeConfigDir
const root = join(__dirname, '..');
const lire = (f: string) => readFileSync(join(root, f), 'utf8');
const fichiers = (d: string): string[] =>
  readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? fichiers(join(d, e.name)) : [join(d, e.name)]));

describe('L485 — claudeConfigDir aux bords', () => {
  it('CLAUDE_CONFIG_DIR vide est traité comme absent', () => {
    expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: '', HOME: '/h' })).toBe('/h/.claude');
  });
  it('HOME vide retombe sur le dossier de l’utilisateur', () => {
    expect(claudeConfigDir({ HOME: '' })).toBe(join(homedir(), '.claude'));
  });
  it('environnement vide : dossier de l’utilisateur', () => {
    expect(claudeConfigDir({})).toBe(join(homedir(), '.claude'));
  });
});

describe('L485 — fonctions retirées', () => {
  it('staleFiles et readFailedDeliveries ne sont plus exportées', () => {
    expect((clean as Record<string, unknown>).staleFiles).toBeUndefined();
    expect((state as Record<string, unknown>).readFailedDeliveries).toBeUndefined();
  });
  it('scanStale et readFailedEntries (les remplaçantes) restent exportées', () => {
    expect(typeof clean.scanStale).toBe('function');
    expect(typeof state.readFailedEntries).toBe('function');
  });
  it('aucune référence restante dans src, test (hors sondes) et scripts', () => {
    const cibles = [...fichiers('src'), ...fichiers('test'), ...fichiers('scripts')].filter((f) => /\.(ts|mjs|js)$/.test(f) && !f.includes('probe-L485'));
    const restes = cibles.filter((f) => /\b(staleFiles|readFailedDeliveries)\b/.test(lire(f)));
    expect(restes).toEqual([]);
  });
  it('plus de recopie `join(homedir(), \'.claude\')` hors de launch.ts', () => {
    const restes = fichiers('src').filter((f) => f.endsWith('.ts') && !f.endsWith('session-claude/launch.ts') && /CLAUDE_CONFIG_DIR\s*\|\|/.test(lire(f)));
    expect(restes).toEqual([]);
  });
});

describe('L485 — cliquet', () => {
  // le clone de la CI (actions/checkout) n'a pas de branche locale main : la base est alors origin/main, comme tests.yml
  const base = ['main', 'origin/main'].find((ref) => spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: root }).status === 0);
  // L1000 : attendu sans bloquer le worker (execFile, pas execFileSync) : le cliquet sur tout le dépôt dure 2 à 3 min sous charge, et un bloc
  // synchrone de plus de 60 s fait expirer l'appel « onTaskUpdate » de vitest (erreur non gérée qui rougit la porte sans nommer de test).
  it.skipIf(!base)('node scripts/qualite.mjs --contre main passe', async () => {
    const { stdout } = await promisify(execFile)('node', ['scripts/qualite.mjs', '--contre', base!], { cwd: root, encoding: 'utf8' });
    expect(stdout).toBeTypeOf('string');
  }, 300000);
});
