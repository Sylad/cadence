// L1347 (critère de coût, docs/salle.md, « Reliability and cost ») : ce que la salle garde d'une composition à l'autre. Elle se recompose toutes les
// 2 s ; au repos, ses lignes n'ont pas changé, et ce qui s'en tire non plus.
import { auxNomsConnus, dedoublonner, instantDe, recentesDe } from './salle-evenements.js';
import { JOUR_MS } from './salle-sources.js';
import type { Evenement } from './salle-types.js';

interface EntreesDuJour {
  /** Les lignes de chaque lecture, ici et ailleurs : un même tableau d'une fois à l'autre n'a pas changé. */
  lignes: readonly (readonly Evenement[])[];
  /** Les pannes de source en cours, datées : elles restent tant qu'elles durent. */
  pannes: readonly Evenement[];
  connus: readonly string[];
  worktrees?: ReadonlyMap<string, string>;
  maintenant: Date;
}

/**
 * Les pannes, puis les lignes des dernières 24 h, chacune une fois, son lot au nom de son projet. Le même tableau revient tant que les mêmes lectures,
 * pannes et noms reviennent et que la plus vieille ligne n'a pas 24 h : ce qui en est tiré (parTableau) reste gardé aussi.
 */
export function suiviDesLignesDuJour(): (o: EntreesDuJour) => Evenement[] {
  const duJour = recentesDe(JOUR_MS, (e) => !e.panne);
  let avant: EntreesDuJour['lignes'] | null = null, cle = '', de = 0, jusqua = 0, gardees: Evenement[] = [];
  return ({ lignes, pannes, connus, worktrees, maintenant }) => {
    const t = maintenant.getTime(), neuve = JSON.stringify([pannes, connus, [...(worktrees ?? [])]]);
    const memes = avant?.length === lignes.length && lignes.every((l, i) => l === avant![i]);
    if (memes && neuve === cle && t >= de && t <= jusqua) return gardees;
    const recentes = lignes.flatMap((l) => duJour(l, maintenant));
    gardees = dedoublonner([...pannes, ...recentes].map(auxNomsConnus(connus, worktrees)));
    avant = lignes; cle = neuve; de = t;
    jusqua = recentes.reduce((min, e) => Math.min(min, instantDe(e)), Infinity) + JOUR_MS;
    return gardees;
  };
}
