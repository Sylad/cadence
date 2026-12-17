// L1056 : la porte d'un cadence run et sa session sous le plafond mémoire (run.memoryMax). Un seul dépassement réel, sous un plafond de 64M (quelques
// dizaines de Mo, jamais un Go), sauté sur une machine sans systemd utilisateur ; les règles elles-mêmes : test/plafond-memoire-l1056.test.ts.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { jouerCommandes } from '../src/run/rejeu.js';
import { creerExecuteur } from '../src/session/claude.js';
import { executerRun } from '../src/run/run.js';
import { systemdUtilisateur, VARIABLE_PLAFOND } from '../../scripts/plafond-memoire.mjs';
import { depot, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const W = { workers: 1, part: 1, raison: 'test' };
const ALLOUE = 'node -e "const a=[];for(;;)a.push(Buffer.alloc(1<<20,1))"';

describe('L1056 — plafond mémoire de la porte et de la session de cadence run', () => {
  const avant = process.env[VARIABLE_PLAFOND];
  beforeEach(() => { delete process.env[VARIABLE_PLAFOND]; });
  afterEach(() => { process.env[VARIABLE_PLAFOND] = avant; });
  const worktree = (memoire: string) => { const w = dossierTemp('l1056-'); writeFileSync(join(w, 'cadence.yaml'), `run:\n  memoryMax: ${memoire}\n`); return w; };

  it.skipIf(!systemdUtilisateur().ok)('une commande de porte qui dépasse est tuée, la porte rouge le dit, sans rejeu ; la suivante n\'est pas jouée', () => {
    const w = worktree('64M'), { l, out } = io();
    const r = jouerCommandes([ALLOUE, 'touch jouee'], { worktree: w }, out, 60_000, { workers: W });
    expect(r.p.ok).toBe(false);
    expect(r.p.sortie).toContain('plafond mémoire atteint (run.memoryMax = 64M, L1056) : la commande tuée par le noyau');
    expect(l.some((x) => x.startsWith('porte du run : plafond mémoire atteint (run.memoryMax = 64M, L1056) : « node -e'))).toBe(true);
    expect(l.join('\n')).not.toContain('rejoués seuls');
  });

  it.skipIf(!systemdUtilisateur().ok)('sous le plafond, la porte joue comme avant (environnement et dossier gardés)', () => {
    const w = worktree('64M'), { out } = io();
    expect(jouerCommandes(['test "$CADENCE_TEST_WORKERS" = 1 && test -f cadence.yaml'], { worktree: w }, out, 60_000, { workers: W }).p.ok).toBe(true);
  });

  it('run.memoryMax: false : la commande joue sans scope, même rouge elle n\'est jamais dite au plafond', () => {
    const w = worktree('false'), { l, out } = io();
    const r = jouerCommandes(['kill -9 $$'], { worktree: w }, out, 60_000, { workers: W });
    expect(r.p.ok).toBe(false);
    expect(`${r.p.sortie}${l.join('\n')}`).not.toContain('plafond mémoire');
  });

  it('l\'exécuteur de session accepte la commande en liste (systemd-run … -- claude) : la session reçoit ses arguments derrière', () => {
    const exec = creerExecuteur(['env', 'L1056=plafonne', 'sh'], 10_000);
    expect(exec(['-c', 'echo "$L1056 $0"'], { cwd: dossierTemp('l1056-'), env: process.env }).stdout.trim()).toBe('plafonne sh');
  });

  it('run.memoryMax mal formé : le run est refusé avant son worktree', () => {
    const repo = depot();
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\nrun:\n  memoryMax: 8 Go\n');
    git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'memoire');
    expect(() => executerRun({ repo, demande: 'x', out: () => {}, exec: () => { throw new Error('aucune session'); } })).toThrow('run.memoryMax : une taille');
    expect(git(repo, 'worktree', 'list').trim().split('\n')).toHaveLength(1);
  });
});
