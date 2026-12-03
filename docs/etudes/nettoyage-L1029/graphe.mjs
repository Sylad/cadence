// L1029 (docs/etudes/nettoyage-L1029.md) — à lancer depuis la racine du dépôt.
// Graphe des imports statiques et dynamiques (chaînes littérales) depuis des entrées données.
import { readFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join, normalize } from 'node:path';
const suivis = new Set(execSync('git ls-files', { encoding: 'utf8' }).split('\n').filter(Boolean));
const RE = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
function resoudre(de, spec) {
  if (!spec.startsWith('.')) return null;
  let p = normalize(join(dirname(de), spec));
  p = p.replace(/^dist\//, 'src/').replace(/^v2\/dist\//, 'v2/src/');
  const cands = [p, p.replace(/\.js$/, '.ts'), p.replace(/\.js$/, '.tsx'), p.replace(/\.mjs$/, '.mts'), p + '.ts', p + '/index.ts'];
  return cands.find((c) => suivis.has(c) && !c.endsWith('.d.mts')) ?? cands.find((c) => suivis.has(c)) ?? null;
}
export function atteints(entrees) {
  const vus = new Set(); const pile = [...entrees];
  while (pile.length) { const f = pile.pop(); if (vus.has(f) || !existsSync(f)) continue; vus.add(f);
    const src = readFileSync(f, 'utf8'); for (const m of src.matchAll(RE)) { const r = resoudre(f, m[1] ?? m[2] ?? m[3]); if (r) pile.push(r); } }
  return vus;
}
export { suivis };
