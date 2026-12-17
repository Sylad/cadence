// ── L712, L717, L1171 : la répartition de la hauteur du panneau des lots entre l'arbre, l'ordre des projets et les blocs secondaires ───────────
import type { LotsRow } from '../types'
import { orderNeedOf, tousClos } from './libelles'
import { besoinArbre, buildPanel, horsVue } from './lots'
import type { Panel, PanelInput } from './lots'
import { CEDENT, partage, partageAvecOrdre } from './partage'
import type { Bloc } from './partage'
import { projectsOf } from './projets'

export type Repartition = { share: Record<Bloc, number>; ordered: boolean; orderNeed: number }

/**
 * Le partage de la hauteur (L712) : l'arbre des lots d'abord ; tant qu'il n'a pas de quoi montrer ses projets en cours, le banc, les livraisons puis les décisions
 * se replient en une ligne, puis cèdent cette ligne, dans cet ordre. Sans l'ordre des projets, l'arbre demande aussi la ligne de chaque projet fini (L1171, `finis`).
 * L717 : le dernier verdict du banc garde sa ligne repliée, les autres blocs cédant la leur avant elle, mais seulement si l'arbre a encore sa part : dans la hauteur
 * qui lui reste, un lot, tous ses lots en cours (L712) et chaque projet fini (L1171) ; sinon elle cède sa place, comme avant.
 * L1171 (D-65) : l'ordre des projets (L449), chaque projet du tour et sa barre, passe après l'arbre et avant le détail des livraisons et du banc (repliés pour lui en
 * une ligne). Il ne vient que si l'arbre garde, dans ce qui reste, tous ses lots en cours et, s'il a des lots, au moins un lot : un projet déplié ne perd pas ses lots
 * pour lui (Codex, revue de L1171 : dix projets repliés, p0 déplié, 20 lignes).
 */
export const repartition = (corps: number, input: Omit<PanelInput, 'height'> | undefined, tailles: Readonly<Record<Bloc, number>>, client: boolean): Repartition => {
  const hauteur = (h: Record<Bloc, number>) => corps - CEDENT.reduce((n, b) => n + h[b], 0)
  const besoinFinis = input ? besoinArbre({ ...input, finis: true }, corps) : 1
  const cede = partage(corps, besoinFinis, tailles)
  const orderNeed = orderNeedOf(input?.rows, client)
  if (!input) return { share: cede, ordered: false, orderNeed }
  const avecOrdre = partageAvecOrdre(corps, besoinArbre(input, corps), orderNeed, tailles)
  if (avecOrdre && ordreTient(buildPanel({ ...input, height: hauteur(avecOrdre) - orderNeed }), input)) return { share: avecOrdre, ordered: true, orderNeed }
  const garde = cede.banc === 0 && tailles.banc > 0 ? partage(corps, besoinFinis, tailles, { banc: 1 }) : undefined
  return { share: garde && arbreEntier(buildPanel({ ...input, height: hauteur(garde), finis: true })) ? garde : cede, ordered: false, orderNeed }
}

/** L'arbre que garde le banc replié (L717) : une ligne au moins, aucun lot en cours absent, aucun projet fini sans sa ligne (L1171). */
const arbreEntier = (panel: Panel): boolean => panel.lines.length > 0 && panel.enCours === 0 && panel.closHors === 0

/** L'arbre que laisse l'ordre des projets : tous ses lots en cours et, quand il a des lots, un lot au moins. */
const ordreTient = (panel: Panel, input: Omit<PanelInput, 'height'>): boolean => {
  if (panel.enCours > 0) return false
  return panel.lines.some(l => l.kind !== 'project') || !buildPanel({ ...input, height: Infinity }).lines.some(l => l.kind !== 'project')
}

/**
 * Ce que dit un arbre qui a des lots mais pas la place d'en montrer un : il compte ses lots en cours (L712) et, sans l'ordre des projets, ses projets finis (L1171).
 * Rien quand l'arbre montre une ligne qui n'est pas celle d'un projet fini, ou quand le dossier n'a aucun lot non clos.
 */
export const pasLaPlace = (panel: Panel, rows: readonly LotsRow[], ordered: boolean): string | undefined => {
  if (aucunLot(rows) || panel.lines.some(l => l.kind !== 'project' || !l.clos)) return undefined
  const finis = ordered ? 0 : projectsOf(rows).filter(r => !r.error && (r.lots ?? []).length === 0).length
  const manque = panel.enCours + finis > 0 ? ` (${horsVue({ more: panel.enCours, enCours: panel.enCours, closHors: finis }).slice(2)})` : ''
  return `Pas la place de montrer un lot${manque} : agrandir le panneau.`
}

/** Un dossier dont aucun projet n'a de lot non clos ni d'erreur : « aucun lot » se dit, sous les lignes de ses projets finis (L1171). */
export const aucunLot = (rows: readonly LotsRow[]): boolean => !rows.some(r => r.error || (r.lots && r.lots.length > 0))

/** Ce que dit la ligne d'un projet de l'arbre après sa barre : « tous clos » d'un projet fini (L1171), sinon ses lots non clos, et ses lots en cours quand il est replié. */
export const ligneDetail = (line: { count: number; doing: number; folded?: boolean; clos?: boolean }, row: LotsRow | undefined): string => {
  if (line.clos && row && tousClos(row)) return 'tous clos'
  return `${line.count} lot${line.count > 1 ? 's' : ''} non clos${line.folded ? ` · ${line.doing} en cours` : ''}`
}
