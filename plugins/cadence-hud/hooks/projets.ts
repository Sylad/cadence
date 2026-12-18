import type { ThemeKey } from 'claude-code'

import type { LotsRow, MoveAsk } from '../types'
import { colorOfDone, progressBar } from './format'
import { tousClos } from './libelles'
import { openCount } from './lots'

// ── L449 : l'ordre des projets, réécrit dans la liste priority: du cadence.yaml du dossier (cadence lead priority) ──

/** La ligne que `lead tour` ajoute quand le cadence.yaml du dossier est illisible : elle n'est pas un projet, on ne la range pas. */
const FOLDER_PROBLEM = 'cadence.yaml'

/** Les projets que le panneau range, dans l'ordre où le tour les donne (celui de `priority:`) : toute ligne du tour sauf l'erreur du cadence.yaml du dossier. */
export const projectsOf = (rows: readonly LotsRow[]): LotsRow[] => rows.filter(r => !estLeDossier(r))

/** La ligne de l'erreur du cadence.yaml du dossier (revue L1119, Codex 2 : comptée à tort « projet illisible » quand elle ne tenait pas dans l'arbre). */
export const estLeDossier = (r: { project?: string; name?: string; error?: string }): boolean =>
  r.error !== undefined && (r.project ?? r.name) === FOLDER_PROBLEM

/** Une ligne de la région des projets : le nom et ce que le projet tient (son nombre de lots non clos, ou l'erreur de sa lecture). */
export const projectDetail = (r: LotsRow): string => {
  if (r.error !== undefined) return 'illisible'
  const n = openCount(r.lots ?? [])
  return tousClos(r) ? 'tous clos' : `${n} lot${n > 1 ? 's' : ''} non clos` // L1171 ; une sous-tâche ouverte sous un lot clos laisse « 0 lot non clos »
}

/** L'avancement d'un projet pour l'ordre des projets (L481, rendu par D-1 suite de L716) : la barre de la bande, sa couleur selon la part de lots clos, `fait/total`.
 *  Rien pour un projet illisible ou d'un cadence qui ne donne pas `progress`. */
export const projectProgress = (r: LotsRow): { bar: string; color: ThemeKey; figures: string } | undefined => {
  if (r.error !== undefined || !r.progress) return undefined
  const { done, doing, todo } = r.progress
  return { bar: progressBar(done, done + doing + todo), color: colorOfDone(done, done + doing + todo), figures: `${done}/${done + doing + todo}` }
}

/** Lit ce que la région des projets a posté : placer `id` avant ou après `target`, deux projets différents du tableau lu, sinon rien (la donnée vient du dessin, elle n'est pas crue). */
export const parseProjectMoveAsk = (data: unknown, rows: readonly LotsRow[]): MoveAsk | undefined => {
  if (typeof data !== 'object' || data === null) return undefined
  const d = data as Record<string, unknown>
  if (d.kind !== 'project-move' || typeof d.id !== 'string' || typeof d.target !== 'string' || d.id === d.target) return undefined
  if (d.place !== 'before' && d.place !== 'after') return undefined
  const names = projectsOf(rows).map(r => r.project)
  return names.includes(d.id) && names.includes(d.target) ? { id: d.id, target: d.target, place: d.place } : undefined
}

/** La commande qui range un projet : `cadence lead priority` sur le dossier du tour. */
export const priorityArgv = (folder: string, ask: MoveAsk): string[] => ['cadence', 'lead', 'priority', ask.id, `--${ask.place}`, ask.target, folder]

/**
 * Ce que le panneau dit après un déplacement réussi (L687, D-1) : « à commiter » seulement quand le fichier modifié est dans un dépôt git. `inGit` : vrai dans un dépôt,
 * faux hors dépôt (git y répond « not a git repository »), null quand git n'a pas pu répondre (on garde alors le conseil d'avant, plutôt que de taire un commit dû).
 * Case : le dossier parent de dix projets porte le `cadence.yaml` de `priority:` sans être un dépôt ; le panneau disait « à commiter » un fichier que rien ne commite.
 */
export const movedText = (kind: 'lot' | 'project', ask: { id: string; place: 'before' | 'after'; target: string }, inGit: boolean | null): string => {
  const head = `${ask.id} placé ${ask.place === 'before' ? 'avant' : 'après'} ${ask.target}`
  if (kind === 'project') return `${head} — priority: du cadence.yaml est modifiée${inGit === false ? ' (dossier hors dépôt git : rien à commiter)' : ', à commiter'}`
  return `${head} — le plan est modifié${inGit === false ? ' (dossier hors dépôt git : rien à commiter)' : ', à commiter (raf move ne commite pas)'}`
}
