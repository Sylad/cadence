import type { FailedDelivery } from '../types'
import { ellipsize } from './lots'

// ── L412 : « ce qui attend une décision », en tête du panneau des lots ───────────────────────────────────────────
// L855 (retrait des vagues R6) : les questions de session, les lots rendus au lead et les verdicts UX à poser venaient des états de vague, que le collecteur
// ne lit plus (aucune vague ne tourne depuis L850) ; leur commande, `cadence orchestrate --resume --wave … --answer`, est coupée. Restent les livraisons en échec.

export type Decision = { kind: 'livraison'; project: string; text: string }

/** Ce qui attend une décision de la personne : une livraison en échec par projet, dans l'ordre du journal ; le plan n'y change rien. */
export const decisionsOf = (deliveries: readonly FailedDelivery[]): Decision[] =>
  // deliver écrit le sha entier (40 caractères) : court (7), sinon il ne restait que 6 caractères de raison à 80 colonnes
  deliveries.map(d => ({ kind: 'livraison', project: d.project, text: `${d.sha.slice(0, 7)} · ${d.reason} (${d.day})` }))

/** Les livraisons en échec lues par le script DELIVERIES ; une sortie illisible ou étrangère n'en donne aucune (le panneau garde le reste). */
export const parseDeliveries = (stdout: string): FailedDelivery[] => {
  try {
    const raw: unknown = JSON.parse(stdout)
    return (Array.isArray(raw) ? raw : []).filter(
      (d): d is FailedDelivery => typeof d === 'object' && d !== null && ['project', 'day', 'sha', 'reason'].every(k => typeof (d as Record<string, unknown>)[k] === 'string'),
    ).map(d => ({ project: d.project, day: d.day, sha: d.sha, reason: d.reason }))
  } catch {
    return []
  }
}

export type DecisionLine = { text: string; tone: 'title' | 'error' | 'text' | 'subtle' }

/** La ligne d'une décision, coupée à la largeur. */
const lineOf = (d: Decision, columns: number): DecisionLine => ({ text: ellipsize(`✖ ${d.project}  livraison : ${d.text}`, columns), tone: 'error' })

/**
 * Le bloc de tête du panneau pour `columns` colonnes et `height` lignes : un titre, puis les décisions dans l'ordre de `decisionsOf`, une ligne chacune. Trop haut : les
 * premières décisions qui tiennent avec la ligne « … +N décisions de plus » (`more` = N). Aucune décision : aucune ligne, le bloc n'occupe rien.
 */
export const buildDecisions = (decisions: readonly Decision[], columns: number, height: number): { lines: DecisionLine[]; more: number } => {
  if (decisions.length === 0) return { lines: [], more: 0 }
  const all = decisions.map(d => lineOf(d, columns))
  const title: DecisionLine = { text: ellipsize(`Ce qui attend une décision (${decisions.length})`, columns), tone: 'title' }
  if (1 + all.length <= height) return { lines: [title, ...all], more: 0 }
  // le titre et la ligne « … +N » : une décision par ligne, il en reste toujours au moins deux de cachées
  const kept = all.slice(0, Math.max(0, height - 2))
  const more = all.length - kept.length
  return { lines: [title, ...kept, { text: ellipsize(`… +${more} décisions de plus`, columns), tone: 'subtle' }], more }
}
