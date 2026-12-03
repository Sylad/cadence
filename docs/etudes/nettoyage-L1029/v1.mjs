// L1029 (docs/etudes/nettoyage-L1029.md) — à lancer depuis la racine du dépôt.
import { atteints, suivis } from './graphe.mjs';
import { readFileSync } from 'node:fs';
const lignes = (f) => readFileSync(f, 'utf8').split('\n').length;
const ext = process.argv.slice(2);
const prod = atteints(['bin/cadence.js', 'bin/raf.js', 'v2/bin/cadence2.js', ...ext]);
const tests = atteints([...suivis].filter((f) => /^(test|v2\/test)\/.*\.test\.ts$/.test(f)));
for (const dossier of ['src/', 'v2/src/', 'scripts/']) {
  const fichiers = [...suivis].filter((f) => f.startsWith(dossier) && /\.(ts|tsx|mjs|js|mts)$/.test(f) && !f.endsWith('.d.mts'));
  const p = fichiers.filter((f) => prod.has(f)), t = fichiers.filter((f) => !prod.has(f) && tests.has(f)), n = fichiers.filter((f) => !prod.has(f) && !tests.has(f));
  const L = (l) => l.reduce((a, f) => a + lignes(f), 0);
  console.log(`${dossier}\tfichiers ${fichiers.length} (${L(fichiers)} l.)\tprod ${p.length} (${L(p)} l.)\ttests seuls ${t.length} (${L(t)} l.)\tni l'un ni l'autre ${n.length} (${L(n)} l.)`);
  if (process.env.DETAIL) { for (const f of t) console.log('  T', f, lignes(f)); for (const f of n) console.log('  N', f, lignes(f)); }
}
