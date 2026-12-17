// Les libellés de projet du panneau des lots et leur alignement (L1171, D-65) : la région « ordre des projets » et, quand elle n'a pas la place, les lignes de projet de l'arbre.
import { projectsOf } from './projets'
import type { LotsRow } from '../types'
import type { PanelLine } from './lots'

/**
 * La marge de la boîte du nom d'un projet, en cellules, au-delà du plus long nom (L1171) : la boîte compte des cellules de la métrique monospace de la surface, or l'app de bureau
 * dessine en police proportionnelle (L495, R8 de L592) ; un nom plus large que ses cellules serait coupé (« maritime-atl… »). Toutes les barres commencent après la même boîte.
 */
export const NAME_SLACK = 2

/** Un projet dont tous les lots sont clos (L1171) : le tour ne lui donne aucun lot ouvert, pas même une sous-tâche, et son avancement n'a plus de reste ; sa barre est pleine. */
export const tousClos = (r: LotsRow): boolean =>
  r.error === undefined && (r.lots ?? []).length === 0 && r.progress !== undefined && r.progress.done > 0 && r.progress.doing + r.progress.todo === 0

/** Les lignes que demande l'ordre des projets (son titre et une par projet du tour), là où il peut être dessiné (une région `Client`) et quand il y a un ordre à ranger. */
export const orderNeedOf = (rows: readonly LotsRow[] | undefined, client: boolean): number => {
  const n = rows ? projectsOf(rows).length : 0
  return client && n >= 2 ? n + 1 : 0
}

/** Le libellé d'une ligne de projet de l'arbre : son nom, précédé de sa bascule `▸`/`▾` quand elle en a une (L409). */
export const projectLabel = (l: { name: string; folded?: boolean }): string => (l.folded === undefined ? l.name : `${l.folded ? '▸' : '▾'} ${l.name}`)

/** La boîte du libellé des lignes de projet de l'arbre : la largeur du plus long et sa marge, pour que leurs barres commencent toutes à la même colonne ;
 *  libre quand l'ordre des projets est dessiné (les lignes de l'arbre n'ont alors pas de barre). */
export const labelBoxOf = (lines: readonly PanelLine[], ordered: boolean): { width?: number } =>
  ordered ? {} : { width: Math.max(0, ...lines.map(l => (l.kind === 'project' ? projectLabel(l).length : 0))) + NAME_SLACK }

/** L1117 : le mot d'un projet en pause dans priority:, le même dans l'ordre des projets et sur sa ligne de l'arbre. */
export const EN_PAUSE = 'en pause'
