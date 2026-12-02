import type { FailedDelivery } from '../types'
import { runStateFr } from './format'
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

// ── L888 : « À toi », en tête du panneau cadence (`/hud panneau`) : chaque décision qui attend la personne ─────────────────────

/** Un bouton d'une décision : il pose `prompt` en brouillon dans la saisie (rien n'est envoyé ni lancé sans la personne). */
export type AToiAction = { key: string; label: string; prompt: string }
/** Une décision qui attend la personne : ce qu'il y a à faire, le projet et le lot, depuis quand (ISO ou jour), le détail, ses boutons. */
export type AToi = { kind: 'question' | 'rendu' | 'ux' | 'livraison' | 'decider'; text: string; project: string; lot: string | null; since: string | null; detail: string | null; actions: AToiAction[] }

/** Ce qu'il faut savoir pour dresser « À toi » : le panneau le tire des runs, du plan et du journal des livraisons. */
export type AToiInput = {
  /** Les runs qui attendent une réponse (état attente) : un par lot, le dernier. */
  questions: readonly { project: string; lot: string; run: string; question: string | null; since: string }[]
  /** Les runs rendus (ni intégrés ni vivants : échec, conflit, porte rouge…) : un par lot, le dernier. */
  rendus: readonly { project: string; lot: string; run: string; etat: string; detail: string; since: string }[]
  /** Les lots visibles dont le verdict UX attend la personne (`lead.ux: human`, le défaut). */
  ux: readonly { project: string; lot: string; since: string | null }[]
  /** Les livraisons en échec (journal de cadence deliver). */
  failed: readonly FailedDelivery[]
  /** Les lots « à décider » du plan. */
  decider: readonly { project: string; lot: string; title: string; since: string | null }[]
}

const who = (lot: string | null, project: string): string => (lot ? `${lot} (${project})` : project)

/**
 * « À toi » : les questions de run d'abord (un run attend), puis les runs rendus, les verdicts UX, les livraisons en échec (decisionsOf, L412) et les lots à décider.
 * Chaque décision a ses boutons, qui posent un brouillon dans la saisie : la personne relit et envoie.
 */
export const aToiOf = (input: AToiInput): AToi[] => [
  ...input.questions.map((q): AToi => ({
    kind: 'question', text: 'Répondre à la question du run', project: q.project, lot: q.lot, since: q.since, detail: q.question,
    actions: [{ key: `repondre:${q.project}:${q.lot}`, label: 'Répondre', prompt: `Réponse à la question du run ${q.run} de ${who(q.lot, q.project)} : ` }],
  })),
  ...input.rendus.map((r): AToi => ({
    kind: 'rendu', text: `Décider de la suite du run (${runStateFr(r.etat)})`, project: r.project, lot: r.lot, since: r.since, detail: r.detail || null,
    actions: [{ key: `suite:${r.project}:${r.lot}`, label: 'Décider', prompt: `Le run ${r.run} de ${who(r.lot, r.project)} est rendu (${runStateFr(r.etat)}) : ` }],
  })),
  ...input.ux.map((u): AToi => ({
    kind: 'ux', text: 'Poser le verdict UX', project: u.project, lot: u.lot, since: u.since, detail: null,
    actions: [
      { key: `ux-valider:${u.project}:${u.lot}`, label: 'Valider', prompt: `Verdict UX de ${who(u.lot, u.project)} : conforme` },
      { key: `ux-commenter:${u.project}:${u.lot}`, label: 'Commenter', prompt: `Verdict UX de ${who(u.lot, u.project)} : non conforme — ` },
    ],
  })),
  ...decisionsOf(input.failed).map((d, i): AToi => ({
    kind: 'livraison', text: 'Livraison en échec', project: d.project, lot: null, since: input.failed[i]!.day, detail: d.text,
    actions: [{ key: `livraison:${d.project}`, label: 'Décider', prompt: `La livraison de ${d.project} a échoué (${d.text}) : ` }],
  })),
  ...input.decider.map((d): AToi => ({
    kind: 'decider', text: `Décider de ${d.lot}`, project: d.project, lot: d.lot, since: d.since, detail: d.title,
    actions: [
      { key: `decider-valider:${d.project}:${d.lot}`, label: 'Valider', prompt: `${who(d.lot, d.project)} : je valide.` },
      { key: `decider-commenter:${d.project}:${d.lot}`, label: 'Commenter', prompt: `${who(d.lot, d.project)} : ` },
    ],
  })),
]
