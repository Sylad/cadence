// L1382 (critère 18, docs/salle.md, « Reliability and cost ») : les lignes des sources, rangées une fois. Un journal de 8 Mio a des dizaines de milliers de
// lignes et en gagne une ou deux par minute : seules les neuves sont nommées, comparées et rangées, le reste est celui de la fois d'avant.
import { toDay, type Day } from '../dates.js';
import { ajoutDe, auxNomsConnus, cleLigne, instantDe, prolonger } from './salle-evenements.js';
import type { Evenement } from './salle-types.js';

export interface LigneRangee { e: Evenement; t: number; jour: Day }
type Noms = { connus: readonly string[]; worktrees?: ReadonlyMap<string, string> };

/** Les lignes datées de `evs` qu'on n'a pas encore vues, leur lot au nom de son projet, dans l'ordre du temps ; à la même minute, celui de l'écriture ; `vues` les retient. Une panne ou une heure seule (son jour n'est pas sûr) n'en est pas une. */
function ranger(evs: readonly Evenement[], noms: Noms, vues: Set<string>): LigneRangee[] {
  const nommer = auxNomsConnus(noms.connus, noms.worktrees), lignes: LigneRangee[] = [];
  for (const brute of evs) {
    if (brute.panne || brute.heureSeule) continue;
    const e = nommer(brute), cle = cleLigne(e);
    if (vues.has(cle)) continue;
    vues.add(cle);
    const t = instantDe(e);
    lignes.push({ e, t, jour: toDay(new Date(t)) });
  }
  return lignes.sort((a, b) => a.t - b.t);
}

export const rangerLignes = (evs: readonly Evenement[], noms: Noms): LigneRangee[] => ranger(evs, noms, new Set());

/** Les lignes ajoutées aux tableaux d'avant ; null : l'un d'eux a changé autrement. */
function ajoutees(lignes: readonly (readonly Evenement[])[], avant: readonly (readonly Evenement[])[]): Evenement[] | null {
  if (lignes.length !== avant.length) return null;
  const neuves: Evenement[] = [];
  for (const [i, l] of lignes.entries()) {
    if (l === avant[i]) continue;
    const ajout = ajoutDe(l);
    if (ajout?.avant !== avant[i]) return null;
    neuves.push(...ajout!.neuves);
  }
  return neuves;
}

/** Les lignes rangées de plusieurs lectures, gardées d'une fois à l'autre : tout est repris quand un nom change, ou qu'une ligne neuve est plus vieille que la dernière. */
export function suiviDesRangees(): (lectures: readonly (readonly Evenement[])[], noms: Noms) => readonly LigneRangee[] {
  let avant: readonly (readonly Evenement[])[] = [], cle = '', vues = new Set<string>(), gardees: readonly LigneRangee[] | null = null;
  return (lectures, noms) => {
    const neuve = JSON.stringify([noms.connus, [...(noms.worktrees ?? [])]]), ajout = gardees && neuve === cle ? ajoutees(lectures, avant) : null;
    avant = lectures; cle = neuve;
    if (ajout) {
      const deja = gardees!, neuves = ranger(ajout, noms, vues);
      if (!neuves.length) return deja;
      if (!deja.length || neuves[0]!.t >= deja.at(-1)!.t) { gardees = prolonger(deja, neuves); return gardees; }
    }
    vues = new Set();
    gardees = ranger(lectures.flat(), noms, vues);
    return gardees;
  };
}
