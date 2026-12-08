// L938 (D-45, piste 3) : le contexte des appels de cadence run, sur les états des runs (`.cadence-run/*.json`, à côté des dépôts). Chaque passe
// d'un run fait depuis L938 porte `jetons.contexte` (scripts/contexte-session.mjs) : appels, contexte moyen et max, compactages, et les caractères
// que chaque sorte de résultat d'outil a ajoutés au fil. Une passe plus ancienne compte « non mesurée ».
//   node scripts/contexte-runs.mjs [--runs <dossier .cadence-run>] [--depuis <date ISO>] [--json]
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mesureDesRuns } from './passes-porte-rouge.mjs';

/** La sorte d'une passe, d'après son `quoi` (escalade.ts) : « correction 2 (porte rouge) » donne « correction (porte rouge) ». */
export const sorte = (quoi) => String(quoi ?? '?').replace(/^correction \d+ /, 'correction ');

const vide = () => ({ passes: 0, non_mesurees: 0, appels: 0, somme: 0, max: 0, au_dela_200k: 0, compactages: 0, sources: {} });
function ajouter(m, c) {
  if (!c) { m.non_mesurees++; return; }
  m.passes++; m.appels += c.appels; m.somme += c.moyen * c.appels; m.max = Math.max(m.max, c.max);
  m.au_dela_200k += c.au_dela_200k; m.compactages += c.compactages ?? 0;
  for (const [s, n] of Object.entries(c.sources ?? {})) m.sources[s] = (m.sources[s] ?? 0) + n;
}

/** Les comptes au total et par sorte de passe, et le coût moyen d'un run intégré (le coût par lot réussi du banc, lu ici sur les runs réels). */
export function mesurer(etats) {
  const total = vide(), parSorte = {};
  let integres = 0, cout = 0;
  for (const e of etats) {
    if (e.etat === 'integre') { integres++; cout += e.cout_usd ?? 0; }
    for (const p of e.passes ?? []) {
      ajouter(total, p.jetons?.contexte);
      const cle = sorte(p.quoi);
      parSorte[cle] ??= vide();
      ajouter(parSorte[cle], p.jetons?.contexte);
    }
  }
  const fini = (m) => ({ ...m, moyen: m.appels ? Math.round(m.somme / m.appels) : null });
  return { runs: etats.length, integres, cout_moyen_integre: integres ? Math.round((100 * cout) / integres) / 100 : null, total: fini(total),
    parSorte: Object.fromEntries(Object.entries(parSorte).map(([k, m]) => [k, fini(m)])) };
}

const k = (n) => (n == null ? '—' : `${Math.round(n / 1000)}k`);
const part = (n, d) => (d ? `${Math.round((100 * n) / d)} %` : '—');
const ligne = (nom, m) => `| ${nom} | ${m.passes} | ${m.non_mesurees} | ${m.appels} | ${k(m.moyen)} | ${k(m.passes ? m.max : null)} | ${part(m.au_dela_200k, m.appels)} | ${m.compactages} |`;

export function rendre(r, dossier, depuis) {
  const sources = Object.entries(r.total.sources).sort(([, a], [, b]) => b - a), somme = sources.reduce((s, [, n]) => s + n, 0);
  return [`Contexte des appels de cadence run (${dossier}${depuis ? `, depuis ${depuis}` : ''}) — L938 :`, '',
    '| passe | mesurées | non mesurées | appels | contexte moyen | max | au-delà de 200k | compactages |', '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...Object.entries(r.parSorte).sort(([a], [b]) => a.localeCompare(b)).map(([n, m]) => ligne(n, m)), ligne('**total**', r.total), '',
    `Ce que les résultats d'outils ont ajouté au fil (caractères) : ${sources.map(([s, n]) => `${s} ${k(n)} (${part(n, somme)})`).join(' · ') || 'rien de mesuré'}`,
    `Runs : ${r.runs}, intégrés : ${r.integres}, coût moyen d'un run intégré : ${r.cout_moyen_integre == null ? '—' : `${r.cout_moyen_integre.toFixed(2)} $`}`,
    'Cible (L938) : contexte moyen d\'un appel sous 120k ; bilan du 27-11 avant L938 : 175k en moyenne, 266k au plus, 14 % des appels au-delà de 200k.'].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(mesureDesRuns(process.argv.slice(2), mesurer, rendre)); } catch (err) { console.error(`contexte-runs : ${err.message}`); process.exit(2); }
}
