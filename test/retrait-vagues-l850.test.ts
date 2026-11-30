import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { mesurerDeclarations } from './declarations-vivantes.js';
import { tempDir, testPackage } from './helpers.js';

// L850 (D-51, retrait des vagues R1, docs/etudes/retrait-vagues.md §4) : `cadence orchestrate` est coupé et les fichiers qui ne
// servaient qu'aux vagues sont supprimés. Le reste du retrait (R2 à R7) est porté par L851 à L856.

const RACINE = join(import.meta.dirname, '..');

function lancer(argv: string[]): { code: number | Promise<number>; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: tempDir(), env: {}, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-30T10:00:00') });
  return { code, out, err };
}

describe('cadence orchestrate est retiré (L850)', () => {
  it.each([
    [['orchestrate']],
    [['orchestrate', 'cadence:L1']],
    [['orchestrate', '--status']],
    [['orchestrate', '--resume', '--wave', 'w1']],
    [['orchestrate', 'queue', 'show']],
    [['orchestrate', '--continue', '--until', '18:00']],
  ])('%j répond par ce qui le remplace (cadence run), code 2, sans pile d\'erreur', async (argv) => {
    const r = lancer(argv);
    expect(await r.code).toBe(2);
    expect(r.out).toEqual([]);
    expect(r.err).toHaveLength(1);
    expect(r.err[0]).toMatch(/^cadence orchestrate est retiré/);
    expect(r.err[0]).toContain('cadence run "<demande>" --lot <lot>');
    expect(r.err[0]).toContain('cadence run --liste');
    expect(r.err[0]).not.toMatch(/\n\s+at /);
  });

  it('le binaire publié répond de même : message clair, code 2, ni « outil inconnu » ni pile', () => {
    const r = spawnSync(process.execPath, [join(testPackage(), 'bin/cadence.js'), 'orchestrate', '--status'], { encoding: 'utf8', cwd: tempDir() });
    expect(r.status).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('cadence orchestrate est retiré');
    expect(r.stderr).toContain('cadence run');
    expect(r.stderr).not.toContain('outil inconnu');
    expect(r.stderr).not.toMatch(/\n\s+at /);
  });

  it("l'aide ne décrit plus ses modes : une seule ligne, qui dit qu'il est retiré et ce qui le remplace", async () => {
    const r = lancer(['help']);
    expect(await r.code).toBe(0);
    const lignes = r.out.join('\n').split('\n').filter((l) => /cadence orchestrate\b/.test(l));
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatch(/^\s*cadence orchestrate\s+retiré \(L850/);
    expect(lignes[0]).toContain('cadence run');
    expect(lignes[0]).not.toMatch(/--resume|--status|--continue|queue/);
  });
});

describe('src/orchestrate/ ne garde que du code vivant (mesure de docs/etudes/retrait-vagues.md §1)', () => {
  const bilan = mesurerDeclarations(RACINE);

  it('chaque fichier de src/orchestrate/ porte au moins une déclaration atteinte depuis src/cli.ts', () => {
    const orchestrate = bilan.filter((b) => b.fichier.startsWith('src/orchestrate/'));
    expect(orchestrate.length).toBeGreaterThan(0);
    expect(orchestrate.filter((b) => b.vivantes === 0).map((b) => b.fichier)).toEqual([]);
  });

  it('src/cli.ts est vivant en entier et la mesure voit les fonctions encore utilisées (verify --gate, lead tour, spec reseal)', () => {
    const de = (f: string) => bilan.find((b) => b.fichier === f);
    expect(de('src/cli.ts')?.mortes).toBe(0);
    for (const f of ['src/orchestrate/workers.ts', 'src/orchestrate/registry.ts', 'src/orchestrate/accept.ts', 'src/orchestrate/state.ts']) {
      expect(de(f)?.vivantes, f).toBeGreaterThan(0);
    }
  });
});
