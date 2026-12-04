import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dossierTemp } from './temp.js';

// L1038 (sous-lot g du nettoyage L1029, docs/etudes/nettoyage-L1029.md §3.2 g) : `cadence run` lance sa session Claude par v2/src/session/,
// sans tirer le banc (v2/src/bench, v2/src/sequence). Le banc importe ce module, jamais l'inverse.

const V2 = join(import.meta.dirname, '..');
const IMPORT = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;

/** Les fichiers de `racine` atteints depuis `entree` par les imports relatifs, imports de type compris (chemins relatifs à `racine`). */
function atteints(racine: string, entree: string): Set<string> {
  const vus = new Set<string>(), pile = [entree];
  while (pile.length) {
    const f = pile.pop()!;
    if (vus.has(f) || !existsSync(join(racine, f))) continue;
    vus.add(f);
    for (const m of readFileSync(join(racine, f), 'utf8').matchAll(IMPORT)) {
      const spec = m[1] ?? m[2] ?? m[3];
      if (spec.startsWith('.')) pile.push(posix.normalize(posix.join(posix.dirname(f), spec)).replace(/\.js$/, '.ts'));
    }
  }
  return vus;
}
const duBanc = (l: Iterable<string>) => [...l].filter((f) => /^src\/(bench|sequence)\//.test(f)).sort();
const importsDe = (f: string) => [...readFileSync(join(V2, f), 'utf8').matchAll(IMPORT)].map((m) => m[1] ?? m[2] ?? m[3]);

describe('cadence run sans le banc (L1038)', () => {
  it('la mesure voit le banc quand le run l\'importe, même par un import de type, et ne le voit plus sans', () => {
    const d = dossierTemp('run-sans-banc-');
    const ecrire = (f: string, t: string) => { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), t); };
    ecrire('src/run/cli.ts', "import { a } from './run.js';\n");
    ecrire('src/run/run.ts', "import type { X } from '../session/claude.js';\n");
    ecrire('src/session/claude.ts', 'export type X = 1;\n');
    ecrire('src/bench/bras.ts', "import type { X } from '../session/claude.js';\n");
    expect(duBanc(atteints(d, 'src/run/cli.ts'))).toEqual([]);
    ecrire('src/session/claude.ts', "import type { Y } from '../bench/bras.js';\nexport type X = 1;\n");
    expect(duBanc(atteints(d, 'src/run/cli.ts'))).toEqual(['src/bench/bras.ts']);
  });

  it('run/cli.ts n\'atteint aucun fichier de v2/src/bench ni de v2/src/sequence', () => {
    const run = atteints(V2, 'src/run/cli.ts');
    expect(run.has('src/session/claude.ts')).toBe(true);
    expect(run.has('src/session/environnement.ts')).toBe(true);
    expect(duBanc(run)).toEqual([]);
  });

  it('v2/src/session/ n\'importe ni le banc ni la séquence ; le banc l\'importe', () => {
    for (const f of ['src/session/claude.ts', 'src/session/environnement.ts'])
      expect(importsDe(f).filter((s) => /\/(bench|sequence)\//.test(s)), f).toEqual([]);
    expect(importsDe('src/bench/bras.ts')).toContain('../session/claude.js');
    expect(importsDe('src/bench/environnement.ts')).toContain('../session/environnement.js');
  });

  it('le lancement d\'une session n\'existe qu\'à un endroit : session/, plus dans le banc', async () => {
    const claude = await import('../src/session/claude.js'), env = await import('../src/session/environnement.js');
    const bras: Record<string, unknown> = await import('../src/bench/bras.js'), envBanc: Record<string, unknown> = await import('../src/bench/environnement.js');
    for (const n of ['creerExecuteur', 'argsClaude', 'libererReglages', 'lire', 'OUTILS_INTERDITS']) {
      expect(claude, n).toHaveProperty(n);
      expect(bras[n], n).toBeUndefined();
    }
    for (const n of ['ajouterSession', 'claudeVide']) {
      expect(env, n).toHaveProperty(n);
      expect(envBanc[n], n).toBeUndefined();
    }
  });
});
