import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// L854 (D-51, retrait des vagues R5, docs/etudes/retrait-vagues.md §4) : cadence perf, corrections et inspect lisent les états de cadence run
// (`<dossier du dépôt>/.cadence-run/`) ; RunStore, readJournals, gate-record et verify-gate-plan sont retirés. Mesure de fin : plus aucun lecteur
// de `.cadence/runs` dans src/ (ni v2/src/). Le registre `<CADENCE_HOME>/runs` de src/orchestrate/registry.ts n'est pas `.cadence/runs` : il reste.

const RACINE = join(import.meta.dirname, '..');

/** Les fichiers .ts sous `dir` (récursif). */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
  });
}

/** Ce qui désigne le dossier des vagues ou son lecteur : le chemin, écrit d'un bloc ou en morceaux de join, et les noms retirés. */
const LECTEUR = /\.cadence\/runs|['"]\.cadence['"],\s*['"]runs['"]|\bRunStore\b|\breadJournals\b|\breadRuns\b|\bgate-record\b|\bverify-gate-plan\b/;

describe('retrait des vagues R5 (L854)', () => {
  it('plus aucun fichier de src/ ni de v2/src/ ne lit .cadence/runs ni ne nomme RunStore, readJournals, readRuns, gate-record ou verify-gate-plan', () => {
    const hits = [...sources(join(RACINE, 'src')), ...sources(join(RACINE, 'v2', 'src'))].flatMap((f) =>
      readFileSync(f, 'utf8').split('\n').flatMap((l, i) => (LECTEUR.test(l) ? [`${relative(RACINE, f)}:${i + 1}: ${l.trim()}`] : [])),
    );
    expect(hits).toEqual([]);
  });

  it('le motif reconnaît chaque forme qu\'il interdit (le cliquet ne passe pas à vide)', () => {
    for (const l of ["join(dir, '.cadence', 'runs')", 'const d = ".cadence/runs/w1";', 'RunStore.last(x)', 'readJournals(dir)', 'readRuns(p)', "import './gate-record.js'", "from './verify-gate-plan.js'"]) expect(l).toMatch(LECTEUR);
    for (const l of ["join(home, 'runs')", "join(parent, '.cadence-run')", 'runJournals(states)']) expect(l).not.toMatch(LECTEUR);
  });
});
