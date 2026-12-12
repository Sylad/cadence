import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { relirePreuves } from '../bench/juges.js';
import type { Executeur } from '../session/claude.js';
import type { Verdict } from '../bench/verdict.js';
import type { ResultatSequence } from './passage.js';
import { rapportSequence, verdictSequence } from './verdict.js';
import { cumulsPartiels, rapportsMeles, rejugeSeul, repetitionsDuRapport } from '../../../scripts/sorties-cumul.mjs';
import { criteresLus, etat, rougesDe, titre } from '../../../scripts/lignes-rejugement.mjs';

type Lu = { verdict?: Verdict; resultat?: ResultatSequence; repetition?: number; repetitions?: number }; // répétitions : écrites depuis la revue L1093
/** `preuves` (L882) : relire les preuves des sorties avec ce juge avant de rejuger. */
type Bras = { ref: string; cand?: string; md: boolean; preuves?: { modele: string; exec: Executeur } };

/** Le rapport lu, ou le message qui dit pourquoi il ne se rejuge pas. */
type Rapport = { lu: Lu; cand: string; chemin: string; repetition?: number; repetitions: number };
function lire(chemin: string, o: Bras): Rapport | string {
  let lu: Lu;
  try { lu = JSON.parse(readFileSync(chemin, 'utf8')) as Lu; } catch (e) { return `${chemin} illisible (${e instanceof Error ? e.message.split('\n')[0] : String(e)})`; }
  const bras = Object.keys(lu.resultat?.etapes ?? {}), cand = o.cand ?? bras.find((b) => b !== o.ref);
  if (!cand || !bras.includes(o.ref) || !bras.includes(cand)) return `${chemin} n'est pas un rapport de séquence avec les bras ${o.ref} et ${cand ?? '?'} (bras lus : ${bras.join(', ') || 'aucun'})`;
  return { lu, cand, chemin, ...repetitionsDuRapport(chemin, lu) };
}

/**
 * L882 : les verdicts des sorties relus sur leurs preuves écrites (relirePreuves), le résultat rendu avec ces verdicts, et une ligne par
 * verdict changé. Une relecture en échec rend sa raison.
 */
function relire(r: ResultatSequence, bras: string[], p: NonNullable<Bras['preuves']>, out: (l: string) => void): ResultatSequence | string {
  const j = r.jugement, t = j?.temoins, listes = [...bras.map((b) => j?.meca[b]?.sorties ?? []), ...(t ? [t.vide, t.reference] : [])]; // L1089 : témoins relus avec
  if (!j || !listes.some((l) => l.length)) { out('  preuves : aucune sortie jugée dans ce rapport'); return r; }
  const dir = mkdtempSync(join(tmpdir(), 'cadence-preuves-'));
  try {
    const rl = relirePreuves(listes, dir, p.modele, p.exec);
    if (typeof rl === 'string') return rl;
    const changes = [...bras, 'témoin base', 'témoin solution de référence'].flatMap((b, n) => (rl[n] ?? []).flatMap((x, k) => (x.verdict === listes[n][k].verdict ? [] // L1089
      : [`  S${x.i} ${b} (étape ${x.k}) : ${listes[n][k].verdict} au passage, ${x.verdict} sur sa preuve — ${x.sortie} (${x.preuve})`]))); // verdict archivé, pas celui de l'écran
    out(`  preuves : ${listes.flat().filter((x) => x.verdict !== 'incertain').length} relues, ${changes.length} verdict(s) changé(s) (L882)${t ? ', témoins compris (L1089)' : ''}`);
    changes.forEach((l) => out(l));
    const meca = { ...j.meca }; bras.forEach((b, n) => { if (meca[b]) meca[b] = { ...meca[b], sorties: rl[n] }; });
    return { ...r, jugement: { ...j, meca, ...(t ? { temoins: { vide: rl[2], reference: rl[3] } } : {}) } };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/**
 * Rejuge des rapports de séquence déjà écrits (`rapports/<run>-<id>-r<N>.json`) avec le verdict courant, sans rien rejouer ni écrire :
 * ni rapport, ni ligne d'historique (la garde ne voit pas un rejugement). Un chemin relatif se lit dans `<racine>/rapports/`.
 * Bras : `ref`, et `cand` ou, à défaut, l'autre bras du rapport ; `md` : le rapport complet. Avec `preuves` (L882), les verdicts des sorties sont
 * d'abord relus sur leurs preuves (un appel au juge par rapport, rien d'écrit). Plusieurs rapports : les sorties de chacun sont indicatives, jugées
 * au cumul de tous (L1093). Codes : 0 tous verts au rejugement, 1 un rouge, 2 rapport illisible, relecture en échec ou cumul impossible.
 */
export function rejuger(fichiers: string[], o: Bras, racine: string, out: (l: string) => void, err: (l: string) => void): number {
  const rapports: Rapport[] = [], plus = fichiers.length > 1 ? fichiers.length : 0, lus: { r: ResultatSequence; cand: string }[] = [];
  for (const f of fichiers) {
    const x = lire(isAbsolute(f) ? f : join(racine, 'rapports', f), o);
    if (typeof x === 'string') { err(`rejugement : ${x}`); return 2; }
    rapports.push(x);
  }
  const tels = rapports.map((x) => ({ r: x.lu.resultat!, cand: x.cand, nom: basename(x.chemin), repetition: x.repetition, repetitions: x.repetitions }));
  const m = plus ? rapportsMeles(tels, o.ref) : null;
  if (m) { err(`rejugement : cumul des sorties impossible : ${m}`); return 2; } // revue L1093 : avant tout appel au juge des preuves
  let code = 0;
  for (const x of rapports) {
    const u = rejugerUn(x, o, plus, out);
    if (typeof u === 'string') { err(`rejugement : ${u}`); return 2; }
    lus.push({ r: u.r, cand: x.cand });
    if (!u.vert) code = 1;
  }
  return plus ? Math.max(code, cumul(lus, o.ref, out, cumulsPartiels(tels))) : code;
}

/** Un rapport rejugé, ses lignes écrites ; `plus` : le nombre de rapports rejugés ensemble, 0 seul. Relecture en échec : sa raison. */
function rejugerUn(x: Rapport, o: Bras, plus: number, out: (l: string) => void): { r: ResultatSequence; vert: boolean } | string {
  const r = o.preuves ? relire(x.lu.resultat!, [o.ref, x.cand], o.preuves, out) : x.lu.resultat!;
  if (typeof r === 'string') return `${x.chemin}, relecture des preuves en échec : ${r}`;
  const indicatif = verdictSequence(r, o.ref, x.cand, { rs: [r], n: plus || x.repetitions }); // seul, sorties indicatives comme au passage (revue L1093)
  const { v, lignes } = plus ? { v: indicatif, lignes: [] } : rejugeSeul(indicatif, x.lu.verdict, x.repetitions, r.run, Boolean(r.sorties_attendues)); // cumul du passage repris
  out(`${basename(x.chemin)} : ${titre(x.lu.verdict)} au passage, ${titre(v)} rejugé (${x.cand} contre ${o.ref}, L1082)${rougesDe(v)}`);
  [...criteresLus(x.lu.verdict, v), ...lignes].forEach((l) => out(l));
  if (o.md) out(rapportSequence(r, o.ref, x.cand, v, { date: 'rejugement', empreinte: `${basename(x.chemin)} rejugé (L1082)` }));
  return { r, vert: v.vert };
}

/** L1093 : les sorties de plusieurs rapports d'une même séquence, au cumul, puis les runs donnés en partie (`partiels`) ; code 0 vert, 1 rouge. */
function cumul(lus: { r: ResultatSequence; cand: string }[], ref: string, out: (l: string) => void, partiels: string[]): number {
  const c = verdictSequence(lus[0]!.r, ref, lus[0]!.cand, { rs: lus.map((x) => x.r), n: lus.length }).criteres.find((x) => x.nom === 'sorties attendues vérifiées');
  if (c) out(`cumul des ${lus.length} rapports (L1093) — ${c.nom} : ${c.valeur} | ${c.seuil} | ${etat(c)}`);
  partiels.forEach((l) => out(l));
  return !c || c.ok ? 0 : 1;
}
