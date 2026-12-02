import { readFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import type { Critere, Verdict } from '../bench/verdict.js';
import type { ResultatSequence } from './passage.js';
import { rapportSequence, verdictSequence } from './verdict.js';

type Lu = { verdict?: Verdict; resultat?: ResultatSequence };
type Bras = { ref: string; cand?: string; md: boolean };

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
 * L992 : rejuge des rapports de séquence déjà écrits (`rapports/<run>-<id>-r<N>.json`) avec le verdict courant, sans rien rejouer ni écrire :
 * ni rapport, ni ligne d'historique (la garde ne voit pas un rejugement). Un chemin relatif se lit dans `<racine>/rapports/`.
 * Bras : `ref`, et `cand` ou, à défaut, l'autre bras du rapport ; `md` : le rapport complet. Codes : 0 tous verts au rejugement, 1 un rouge, 2 rapport illisible.
 */
export function rejuger(fichiers: string[], o: Bras, racine: string, out: (l: string) => void, err: (l: string) => void): number {
  let code = 0;
  for (const f of fichiers) {
    const chemin = isAbsolute(f) ? f : join(racine, 'rapports', f), x = lire(chemin, o);
    if (typeof x === 'string') { err(`rejugement : ${x}`); return 2; }
    const r = x.lu.resultat!, v = verdictSequence(r, o.ref, x.cand);
    out(`${basename(chemin)} : ${titre(x.lu.verdict)} au passage, ${titre(v)} rejugé (${x.cand} contre ${o.ref}, L995)${rougesDe(v)}`);
    criteresLus(x.lu.verdict, v).forEach((l) => out(l));
    if (o.md) out(rapportSequence(r, o.ref, x.cand, v, { date: 'rejugement', empreinte: `${basename(chemin)} rejugé (L995)` }));
    if (!v.vert) code = 1;
  }
  return code;
}
