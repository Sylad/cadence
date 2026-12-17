import type { EngineInterface } from 'claude-code'

import type { AgentsSummary, LeadHold, LiveRun, ShownRun, Usage } from '../types'
import { CONTEXT_WRITER, DEFAULT_CAP, parseCollected, QUOTA_WRITER } from './collect'

/**
 * Les morceaux d'un rafraîchissement de la bande qui ne touchent pas à son état (L1223 : sortis de register.tsx, que la porte qualité
 * ne laisse pas grossir) : le relevé d'usage mis en forme, les sous-agents vivants, la sortie du collecteur, et les deux fichiers publiés.
 */

/** La période du rafraîchissement de la bande. */
export const REFRESH_MS = 5_000
// L1223 (#86) : sans rafraîchissement abouti depuis 6 périodes, le mod se réarme au premier événement (prompt, fin de tour, appel d'outil).
// Vu le 17-12 : après un compactage, rien publié pendant 2 h 37 et `/hud` inconnue ; un `$.clock.every` meurt dès qu'une période est refusée.
export const STALE_MS = 6 * REFRESH_MS
/** Un rafraîchissement en vol depuis plus longtemps que cela (le collecteur et l'écriture ont 4 s chacun) ne retient plus le suivant. */
export const STUCK_MS = 4 * REFRESH_MS

type SessionUsage = Awaited<ReturnType<EngineInterface['session']['usage']>>
type Collected = { exitCode: number; stdout: string; stderr: string }
type AgentEntry = { status: string; name?: string; type: string }

/** Le relevé de la session tel que la bande le garde ; null sans relevé. */
export const usageOf = (u: SessionUsage | null): Usage | null =>
  u
    ? {
        percent: u.context.percent,
        tokens: u.context.tokens,
        window: u.context.window,
        usd: u.cost?.usd,
        limits: u.rateLimits.map(r => ({ kind: r.kind, percentUsed: r.percentUsed, resetsAt: r.resetsAt })),
      }
    : null

// L802 (D-30) : comptent les sous-agents qui travaillent ou sont retenus (AgentStatus du SDK : `running`, `pending`, et `waiting`, retenu par sa
// commande de fond, l'approbation d'un plan ou un appel Agent imbriqué) ; un agent au repos entre deux tours (`idle`, il attend un message) ou fini
// ne retient pas la fermeture
const LIVE_AGENT = new Set(['running', 'pending', 'waiting'])

/** Les sous-agents de la session qui travaillent, et leurs noms. */
export const liveAgents = (list: readonly AgentEntry[]): AgentsSummary => {
  const live = list.filter(a => LIVE_AGENT.has(a.status))
  return { running: live.length, names: live.map(a => a.name ?? a.type) }
}

export type Found = { holds: LeadHold[]; runs: LiveRun[]; shown: ShownRun[]; cap: number; setting: number; problem: string | null }

/** La sortie du collecteur lue : sessions tenues, runs, plafond ; en échec ou illisible, des listes vides et la cause dans `problem`. */
export const foundOf = (collected: Collected): Found => {
  const none: Found = { holds: [], runs: [], shown: [], cap: DEFAULT_CAP, setting: DEFAULT_CAP, problem: null }
  if (collected.exitCode !== 0) {
    return { ...none, problem: `collecteur : ${(collected.stderr || `code ${collected.exitCode}`).trim().split('\n').pop()?.slice(0, 80)}` }
  }
  try {
    const c = parseCollected(collected.stdout)
    return { holds: c.holds, runs: c.runs, shown: c.shownRuns, cap: c.cap, setting: c.capSetting, problem: null }
  } catch (err) {
    return { ...none, problem: `collecteur illisible : ${String(err).slice(0, 60)}` }
  }
}

/**
 * Publie les deux fichiers que la bande écrit hors d'elle (accessoires : un échec ne coûte qu'une lecture) :
 * - le contexte de la session, que la session lead lit avec `cadence session context` (un fichier par session, rattaché à son dossier,
 *   `cwd` de session.start sinon celui de la session) ;
 * - la jauge hebdo, que `cadence lead tour` lit pour ne pas lancer un banc coûteux près de la limite (L700, D-15) ; sa fenêtre est
 *   écrite (L1064), les lecteurs ne la devinent pas.
 */
export async function publishFigures($: EngineInterface, u: Usage | null, startCwd: string | undefined, at: number): Promise<void> {
  if (u && u.percent !== undefined) {
    const session = await $.session.id().catch(() => undefined)
    const cwd = startCwd ?? (await $.session.cwd().catch(() => undefined))
    if (session && cwd) {
      const published = JSON.stringify({ session, cwd, percent: u.percent, tokens: u.tokens, window: u.window, at })
      await $.process.run(['python3', '-I', '-c', CONTEXT_WRITER, published], { timeoutMs: 4_000 }).catch(() => undefined)
    }
  }
  const week = u?.limits.find(l => l.kind === 'seven_day')
  if (week && Number.isFinite(week.percentUsed)) {
    const published = JSON.stringify({ window: 'seven_day', percent: week.percentUsed, resetsAt: week.resetsAt, at })
    await $.process.run(['python3', '-I', '-c', QUOTA_WRITER, published], { timeoutMs: 4_000 }).catch(() => undefined)
  }
}
