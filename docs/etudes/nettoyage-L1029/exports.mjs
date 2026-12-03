// L1029 (docs/etudes/nettoyage-L1029.md) — à lancer depuis la racine du dépôt.
// Exports de src/, v2/src/ et scripts/ que seul un test cite (ou personne) : recherche du nom comme mot entier.
import { readFileSync } from 'node:fs';
import { suivis } from './graphe.mjs';
const code = [...suivis].filter((f) => /^(src|v2\/src|scripts|bin|v2\/bin|plugins)\//.test(f) && /\.(ts|tsx|mjs|js)$/.test(f) && !f.endsWith('.d.mts'));
const tests = [...suivis].filter((f) => /^(test|v2\/test)\//.test(f) && /\.(ts|mjs)$/.test(f));
const txt = new Map([...code, ...tests].map((f) => [f, readFileSync(f, 'utf8')]));
const RE = /^export\s+(?:async\s+)?(?:function\*?|const|let|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm;
const res = { testsSeuls: [], personne: [] };
for (const f of code.filter((x) => /^(src|v2\/src|scripts)\//.test(x))) {
  for (const m of txt.get(f).matchAll(RE)) {
    const n = m[1], w = new RegExp(`\\b${n.replace(/\$/g, '\\$')}\\b`, 'g');
    const dansLui = (txt.get(f).match(w) ?? []).length > 1;
    const ailleurs = code.some((g) => g !== f && w.test(txt.get(g)));
    if (dansLui || ailleurs) continue;
    (tests.some((g) => w.test(txt.get(g))) ? res.testsSeuls : res.personne).push(`${f}:${n}`);
  }
}
const parDossier = (l) => l.reduce((a, x) => { const d = x.startsWith('v2/') ? 'v2/src' : x.split('/')[0]; a[d] = (a[d] ?? 0) + 1; return a; }, {});
console.log('exports cités par les seuls tests', res.testsSeuls.length, parDossier(res.testsSeuls));
console.log('exports cités par personne', res.personne.length, parDossier(res.personne));
if (process.env.DETAIL) { console.log(res.testsSeuls.join('\n')); console.log('--'); console.log(res.personne.join('\n')); }
