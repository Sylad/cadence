import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { mesurerDeclarations } from './declarations-vivantes.js';
import { tempDir, testPackage } from './helpers.js';

// L850 (D-51, retrait des vagues R1, docs/etudes/retrait-vagues.md §4) : `cadence orchestrate` est coupé et les fichiers qui ne
// servaient qu'aux vagues sont supprimés. Le reste du retrait (R2 à R7) est porté par L851 à L856. L1040 (3.1.0) retire la commande elle-même :
// son nom répond encore par son remplaçant (table des commandes retirées de src/cli.ts), l'aide ne la nomme plus.

const RACINE = join(import.meta.dirname, '..');

function lancer(argv: string[]): { code: number | Promise<number>; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: tempDir(), env: {}, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-30T10:00:00') });
  return { code, out, err };
}

describe('cadence orchestrate est retiré (L850, puis L1040)', () => {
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
    expect(r.err[0]).toMatch(/^cadence orchestrate est retiré \(3\.1\.0\)/);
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

  it("l'aide ne le nomme plus (L1040) : ni ses modes, ni une ligne de commande retirée", async () => {
    const r = lancer(['help']);
    expect(await r.code).toBe(0);
    expect(r.out.join('\n')).not.toMatch(/cadence orchestrate\b/);
  });
});

// L855 (R6) : src/orchestrate/ n'existe plus ; la mesure porte sur ce qui en est sorti (src/porte/, src/acceptation/, src/registre/, src/session-claude/ et les
// cinq fichiers posés à la racine de src/), qui ne garde, comme avant, que du code vivant.
const EXTRAITS = ['src/porte/', 'src/acceptation/', 'src/registre/', 'src/session-claude/'];
/** Les fichiers de la racine de src/ rangés dans src/porte/ avec les autres (organisation par domaine) : ils ne viennent pas de src/orchestrate/. */
const VENUS_DE_LA_RACINE = ['src/porte/gate-config.ts', 'src/porte/gate-verdict.ts', 'src/porte/porte-config.ts', 'src/porte/remote-gate.ts'];
/** Les fichiers écrits après le retrait dans ces dossiers : ils ne viennent pas de src/orchestrate/ (L990 : la porte et l'acceptation scellée par la session). */
const ECRITS_APRES = ['src/acceptation/acceptation-scellee.ts', 'src/porte/porte-du-lead.ts' /* L1073 */, 'src/porte/remote-horloge.ts' /* L1127 */,
  'src/porte/porte-lente.ts' /* L1293 */, 'src/registre/reprise.ts' /* L1139 */, 'src/porte/remote-venv.ts' /* L1351 */];
const A_LA_RACINE = ['src/lead/tirage.ts', 'src/plan/notes-programme.ts', 'src/hook/geste.ts', 'src/duree.ts', 'src/perf/decision-constat.ts'];

describe('le code sorti de src/orchestrate/ ne garde que du code vivant (mesure de docs/etudes/retrait-vagues.md §1)', () => {
  const bilan = mesurerDeclarations(RACINE);

  it('chaque fichier sorti de src/orchestrate/ porte au moins une déclaration atteinte depuis src/cli.ts, et src/orchestrate/ n\'a plus aucun fichier', () => {
    const extraits = bilan.filter((b) => (EXTRAITS.some((d) => b.fichier.startsWith(d)) && ![...VENUS_DE_LA_RACINE, ...ECRITS_APRES].includes(b.fichier)) || A_LA_RACINE.includes(b.fichier));
    expect(extraits.length).toBe(25);
    expect(extraits.filter((b) => b.vivantes === 0).map((b) => b.fichier)).toEqual([]);
    expect(bilan.filter((b) => b.fichier.startsWith('src/orchestrate/'))).toEqual([]);
  });

  it('src/cli.ts est vivant en entier et la mesure voit les fonctions encore utilisées (verify --gate, lead tour, spec reseal, perf)', () => {
    const de = (f: string) => bilan.find((b) => b.fichier === f);
    expect(de('src/cli.ts')?.mortes).toBe(0);
    for (const f of ['src/porte/workers.ts', 'src/registre/registry.ts', 'src/acceptation/accept.ts', 'src/perf/decision-constat.ts']) {
      expect(de(f)?.vivantes, f).toBeGreaterThan(0);
    }
  });
});
