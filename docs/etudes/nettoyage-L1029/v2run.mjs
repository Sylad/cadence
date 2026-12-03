// L1029 (docs/etudes/nettoyage-L1029.md) — à lancer depuis la racine du dépôt.
import { atteints, suivis } from './graphe.mjs';
import { readFileSync } from 'node:fs';
const L = (l) => l.reduce((a, f) => a + readFileSync(f, 'utf8').split('\n').length, 0);
const run = atteints(['v2/src/run/cli.ts']);
const f = [...suivis].filter((x) => x.startsWith('v2/src/') && /\.tsx?$/.test(x) && x !== 'v2/src/cli.ts');
const hors = f.filter((x) => !run.has(x));
console.log('v2/src hors cli.ts', f.length, L(f), '| atteint par run/cli.ts', f.length - hors.length, L(f.filter((x) => run.has(x))), '| banc/séquence seulement', hors.length, L(hors));
console.log(hors.join(' '));
console.log('run tire du banc :', [...run].filter((x) => /bench|sequence/.test(x)).join(' '));
