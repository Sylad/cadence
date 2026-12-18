// ── L712, L717, L1171 : la répartition de la hauteur du panneau des lots entre l'arbre, l'ordre des projets et les blocs secondaires ───────────
import type { LotsRow } from '../types'
import { orderNeedOf, tousClos } from './libelles'
import { compteHors } from './hors-vue'
import { besoinArbre, buildPanel } from './lots'
import type { Panel, PanelInput } from './lots'
import { CEDENT, partage, partageAvecOrdre } from './partage'
import type { Bloc } from './partage'

export type Repartition = { share: Record<Bloc, number>; ordered: boolean; orderNeed: number }

/**
 * Le partage de la hauteur (L712) : l'arbre des lots d'abord ; tant qu'il n'a pas de quoi montrer ses projets en cours, le banc, les livraisons puis les décisions
 * se replient en une ligne, puis cèdent cette ligne, dans cet ordre. Sans l'ordre des projets, l'arbre demande aussi la ligne de chaque projet fini (L1171, `finis`).
 * L717 : le dernier verdict du banc garde sa ligne repliée, les autres blocs cédant la leur avant elle, mais seulement si l'arbre a encore sa part : dans la hauteur
 * qui lui reste, un lot, tous ses lots en cours (L712) et chaque projet fini (L1171) ; sinon elle cède sa place, comme avant.
 * L1171 (D-65) : l'ordre des projets (L449), chaque projet du tour et sa barre, passe après l'arbre et avant le détail des livraisons et du banc (repliés pour lui en
 * une ligne). Il ne vient que si l'arbre garde, dans ce qui reste, tous ses lots en cours et, s'il a des lots, au moins un lot : un projet déplié ne perd pas ses lots
 * pour lui (Codex, revue de L1171 : dix projets repliés, p0 déplié, 20 lignes). L1205 : ni un projet que la personne a déplié (`folds`) et qui montre un lot dans
 * l'arbre sans l'ordre (second avis Codex : six projets de 21 lots, p0 puis p1 dépliés, 19 lignes : l'ordre faisait disparaître p1). Un projet déplié par défaut que
 * l'arbre coupe à la fin reste compté dans « … +N lots de plus », sous l'ordre qui montre sa barre.
 */
export const repartition = (corps: number, input: Omit<PanelInput, 'height'> | undefined, tailles: Readonly<Record<Bloc, number>>, client: boolean): Repartition => {
  const hauteur = (h: Record<Bloc, number>) => corps - CEDENT.reduce((n, b) => n + h[b], 0)
  const besoinFinis = input ? besoinArbre({ ...input, finis: true }, corps) : 1
  const cede = partage(corps, besoinFinis, tailles)
  const orderNeed = orderNeedOf(input?.rows, client)
  if (!input) return { share: cede, ordered: false, orderNeed }
  const garde = cede.banc === 0 && tailles.banc > 0 ? partage(corps, besoinFinis, tailles, { banc: 1 }) : undefined
  const sansOrdre = garde && arbreEntier(buildPanel({ ...input, height: hauteur(garde), finis: true })) ? garde : cede
  const avecOrdre = partageAvecOrdre(corps, besoinArbre(input, corps), orderNeed, tailles)
  const sans = buildPanel({ ...input, height: hauteur(sansOrdre), finis: true })
  if (avecOrdre && ordreTient(buildPanel({ ...input, height: hauteur(avecOrdre) - orderNeed }), input, sans)) {
    return { share: avecOrdre, ordered: true, orderNeed }
  }
  return { share: sansOrdre, ordered: false, orderNeed }
}

/**
 * L'arbre que garde le banc replié (L717) : une ligne au moins, aucun lot en cours absent, aucun projet fini sans sa ligne (L1171).
 * Un projet ouvert absent (L1119) ne fait pas céder le banc : il est compté sous l'arbre, et le verdict du banc reste à 6 lignes (L717).
 */
const arbreEntier = (panel: Panel): boolean => panel.lines.length > 0 && panel.enCours === 0 && panel.closHors === 0

/** L1119 : les projets à lots ou illisibles dont la ligne n'a pas tenu dans l'arbre sans l'ordre des projets. */
export const projetsAbsents = (panel: Pick<Panel, 'projetsHors'>): number => panel.projetsHors.ouverts + panel.projetsHors.illisibles

/**
 * L'arbre que laisse l'ordre des projets : tous ses lots en cours, quand il a des lots un lot au moins, et (L1205) un lot de chaque projet que la personne a déplié
 * et qui en montre un dans `sans`, l'arbre sans l'ordre : déplier un projet ne le fait pas disparaître.
 */
const ordreTient = (panel: Panel, input: Omit<PanelInput, 'height'>, sans: Panel): boolean => {
  if (panel.enCours > 0) return false
  const montres = projetsAvecUnLot(panel)
  if ([...projetsAvecUnLot(sans)].some(p => input.folds?.[p] === false && !montres.has(p))) return false
  return panel.lines.some(l => l.kind !== 'project') || !buildPanel({ ...input, height: Infinity }).lines.some(l => l.kind !== 'project')
}

/** Les projets de l'arbre qui montrent au moins un de leurs lots (le nom est le dossier du projet, unique au tour) : un lot suit toujours la ligne de son projet. */
const projetsAvecUnLot = (panel: Panel): Set<string> => {
  const out = new Set<string>()
  let projet: string | undefined
  for (const l of panel.lines) {
    if (l.kind === 'project') projet = l.name
    else if (l.kind === 'lot' && projet !== undefined) out.add(projet)
  }
  return out
}

/**
 * Ce que dit un arbre qui a des lots mais pas la place d'en montrer un : il compte ses lots en cours (L712) et, sans l'ordre des projets, ses projets finis qui n'ont pas tenu (L1171, L1205).
 * Rien quand l'arbre montre une ligne qui n'est pas celle d'un projet fini, ou quand le dossier n'a aucun lot non clos.
 */
export const pasLaPlace = (panel: Panel, rows: readonly LotsRow[], columns = Infinity): string | undefined => {
  if (aucunLot(rows) || panel.lines.some(l => l.kind !== 'project' || !l.clos)) return undefined
  const apres = ' : agrandir le panneau.'
  if (panel.enCours + panel.closHors + projetsAbsents(panel) === 0) return `Pas la place de montrer un lot${apres}`
  // L1205 : les projets finis que l'arbre montre gardent leur ligne au-dessus du message, seuls ceux qui n'ont pas tenu sont comptés (closHors) ;
  // revue L1119 : dans la largeur du panneau, une forme plus courte (des comptes, puis de « Pas la place ») plutôt qu'un compte ou « agrandir le panneau » coupé
  const hors = { more: panel.enCours, enCours: panel.enCours, closHors: panel.closHors, projetsHors: panel.projetsHors }
  const dit = (avant: string, largeur: number) => `${avant} (${compteHors(hors, largeur - avant.length - apres.length - 3)})${apres}`
  const long = dit('Pas la place de montrer un lot', columns)
  return long.length <= columns ? long : dit('Pas la place', columns)
}

/** Un dossier dont aucun projet n'a de lot non clos ni d'erreur : « aucun lot » se dit, sous les lignes de ses projets finis (L1171). */
export const aucunLot = (rows: readonly LotsRow[]): boolean => !rows.some(r => r.error || (r.lots && r.lots.length > 0))

/** Ce que dit la ligne d'un projet de l'arbre après sa barre : « tous clos » d'un projet fini (L1171), sinon ses lots non clos, et ses lots en cours quand il est replié. */
export const ligneDetail = (line: { count: number; doing: number; folded?: boolean; clos?: boolean }, row: LotsRow | undefined): string => {
  if (line.clos && row && tousClos(row)) return 'tous clos'
  return `${line.count} lot${line.count > 1 ? 's' : ''} non clos${line.folded ? ` · ${line.doing} en cours` : ''}`
}
