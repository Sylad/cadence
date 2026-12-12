import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { relirePreuves } from '../bench/juges.js';
import type { Executeur } from '../session/claude.js';
import type { Critere, Verdict } from '../bench/verdict.js';
import type { ResultatSequence } from './passage.js';
import { rapportSequence, verdictSequence } from './verdict.js';

type Lu = { verdict?: Verdict; resultat?: ResultatSequence };
/** `preuves` (L882) : relire les preuves des sorties avec ce juge avant de rejuger. */
type Bras = { ref: string; cand?: string; md: boolean; preuves?: { modele: string; exec: Executeur } };

const titre = (v?: Verdict) => (v ? (v.vert ? 'VERT' : 'ROUGE') : 'verdict absent');
const etat = (c: Critere) => (c.ok ? 'ok' : c.bloquant ? 'ROUGE' : 'en dessous (indicatif)');
const rougesDe = (v: Verdict) => (v.vert ? '' : ` ; rouges : ${v.criteres.filter((c) => c.bloquant && !c.ok).map((c) => c.nom).join(', ')}`);

/** Le rapport lu, ou le message qui dit pourquoi il ne se rejuge pas. */
function lire(chemin: string, o: Bras): { lu: Lu; cand: string } | string {
  let lu: Lu;
  try { lu = JSON.parse(readFileSync(chemin, 'utf8')) as Lu; } catch (e) { return `${chemin} illisible (${e instanceof Error ? e.message.split('\n')[0] : String(e)})`; }
  const bras = Object.keys(lu.resultat?.etapes ?? {}), cand = o.cand ?? bras.find((b) => b !== o.ref);
  if (!cand || !bras.includes(o.ref) || !bras.includes(cand)) return `${chemin} n'est pas un rapport de séquence avec les bras ${o.ref} et ${cand ?? '?'} (bras lus : ${bras.join(', ') || 'aucun'})`;
  return { lu, cand };
}

/** Les critères de temps, et ceux dont l'état change au rejugement (l'état au passage entre parenthèses). */
function criteresLus(avant: Verdict | undefined, v: Verdict): string[] {
  const vu = new Map((avant?.criteres ?? []).map((c) => [c.nom, etat(c)]));
  return v.criteres.filter((c) => c.nom.startsWith('temps') || vu.get(c.nom) !== etat(c)).map((c) => {
    const a = vu.get(c.nom), change = a !== undefined && a !== etat(c);
    return `  ${c.nom} : ${c.valeur} | ${c.seuil} | ${etat(c)}${change ? ` (au passage : ${a})` : ''}`;
  });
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

/** L1093 : les sorties de plusieurs rapports d'une même séquence, au cumul ; code 0 vert, 1 rouge, 2 (raison écrite) séquences, sorties ou bras mêlés, doublon. */
function cumul(lus: { r: ResultatSequence; cand: string }[], ref: string, out: (l: string) => void, err: (l: string) => void): number {
  const textes = (x: (typeof lus)[number]) => x.r.jugement?.meca[ref]?.sorties?.map((s) => s.sortie).join('\n'); // une sortie se cumule par son numéro i
  const [p] = lus, autre = lus.find((x) => x.r.sequence !== p.r.sequence || x.cand !== p.cand || x.r.sorties_attendues !== p.r.sorties_attendues
    || (textes(x) !== undefined && textes(p) !== undefined && textes(x) !== textes(p)));
  const double = new Set(lus.map((x) => JSON.stringify(x.r))).size < lus.length; // un rapport compté deux fois
  const raison = autre ? `${autre.r.sequence} (${autre.cand}) contre ${p.r.sequence} (${p.cand}), séquences, sorties ou bras différents` : double && 'un même rapport donné deux fois';
  if (raison) { err(`rejugement : cumul des sorties impossible : ${raison}`); return 2; }
  const c = verdictSequence(p.r, ref, p.cand, { rs: lus.map((x) => x.r), n: lus.length }).criteres.find((x) => x.nom === 'sorties attendues vérifiées');
  if (c) out(`cumul des ${lus.length} rapports (L1093) — ${c.nom} : ${c.valeur} | ${c.seuil} | ${etat(c)}`);
  return !c || c.ok ? 0 : 1;
}

/**
 * Rejuge des rapports de séquence déjà écrits (`rapports/<run>-<id>-r<N>.json`) avec le verdict courant, sans rien rejouer ni écrire :
 * ni rapport, ni ligne d'historique (la garde ne voit pas un rejugement). Un chemin relatif se lit dans `<racine>/rapports/`.
 * Bras : `ref`, et `cand` ou, à défaut, l'autre bras du rapport ; `md` : le rapport complet. Avec `preuves` (L882), les verdicts des sorties sont
 * d'abord relus sur leurs preuves (un appel au juge par rapport, rien d'écrit). Plusieurs rapports : les sorties de chacun sont indicatives, jugées
 * au cumul de tous (L1093). Codes : 0 tous verts au rejugement, 1 un rouge, 2 rapport illisible, relecture en échec ou cumul impossible.
 */
export function rejuger(fichiers: string[], o: Bras, racine: string, out: (l: string) => void, err: (l: string) => void): number {
  let code = 0;
  const lus: { r: ResultatSequence; cand: string }[] = [], plusieurs = fichiers.length > 1 ? { rs: [], n: fichiers.length } : undefined;
  for (const f of fichiers) {
    const chemin = isAbsolute(f) ? f : join(racine, 'rapports', f), x = lire(chemin, o);
    if (typeof x === 'string') { err(`rejugement : ${x}`); return 2; }
    const r = o.preuves ? relire(x.lu.resultat!, [o.ref, x.cand], o.preuves, out) : x.lu.resultat!;
    if (typeof r === 'string') { err(`rejugement : ${chemin}, relecture des preuves en échec : ${r}`); return 2; }
    const v = verdictSequence(r, o.ref, x.cand, plusieurs);
    lus.push({ r, cand: x.cand });
    out(`${basename(chemin)} : ${titre(x.lu.verdict)} au passage, ${titre(v)} rejugé (${x.cand} contre ${o.ref}, L1082)${rougesDe(v)}`);
    criteresLus(x.lu.verdict, v).forEach((l) => out(l));
    if (o.md) out(rapportSequence(r, o.ref, x.cand, v, { date: 'rejugement', empreinte: `${basename(chemin)} rejugé (L1082)` }));
    if (!v.vert) code = 1;
  }
  return plusieurs ? Math.max(code, cumul(lus, o.ref, out, err)) : code;
}
