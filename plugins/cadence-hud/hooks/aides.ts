import type { ClientProps, ElementConstructor, EngineInterface, ThemeKey } from 'claude-code'

import type { LotsNotice, ShownRun } from '../types'
import { PLAN_STAMPS } from './collect'
import type { DeliveryLine } from './deliveries'
import { isRunLive } from './format'
import { ellipsize, stampsSignature } from './lots'

// L1069 : petites fonctions pures sorties de register.tsx (passe qualité de décembre), sans changement de comportement.

/** Le dernier mot du panneau sur un déplacement, sous le titre : fait (vert), sans effet (le lot était déjà là, en couleur du texte), refusé (rouge). */
export const NOTICE_LOOK: Record<LotsNotice['kind'], { glyph: string; color: 'success' | 'text' | 'error' }> = {
  done: { glyph: '✔ ', color: 'success' },
  unchanged: { glyph: '• ', color: 'text' },
  refused: { glyph: '✖ ', color: 'error' },
}

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export const onlyBooleans = (v: Record<string, unknown>): Record<string, boolean> =>
  Object.fromEntries(Object.entries(v).filter((e): e is [string, boolean] => typeof e[1] === 'boolean'))

/** Le dossier est-il dans un dépôt git (L687) : vrai, faux (git répond qu'il n'y en a pas), null quand git n'a pas pu répondre (absent, délai). */
export function isGitRepo($: EngineInterface, dir: string): Promise<boolean | null> {
  return $.process.run(['git', '-C', dir, 'rev-parse', '--is-inside-work-tree'], { timeoutMs: 4_000 }).then(
    r => (r.exitCode === 0 ? r.stdout.trim() !== 'false' : /not a git repository/i.test(r.stderr) ? false : null),
    () => null,
  )
}

/** La signature des dates de modification des plans du dossier ; vide si la lecture échoue. */
export function planStamps($: EngineInterface, folder: string): Promise<string> {
  return $.process
    .run(['python3', '-I', '-c', PLAN_STAMPS, folder], { timeoutMs: 4_000 })
    .then(r => (r.exitCode === 0 ? stampsSignature(r.stdout) : ''), () => '')
}

/** La région Client de la table, seulement sur les surfaces qui en ont une (terminal, bureau) : les autres dessinent les lots sans les réordonner. */
export const clientOf = (table: object, surface: string): ElementConstructor<ClientProps> | undefined =>
  surface === 'terminal' || surface === 'desktop' ? (table as { Client: ElementConstructor<ClientProps> }).Client : undefined

type BenchLine = { text: string; color?: ThemeKey; bold?: boolean }
/** Une ligne du banc qui porte un ✗ se dit en rouge. */
const enRouge = (l: string): { color?: 'error' } => (l.includes('✗') ? { color: 'error' } : {})

/** Le bloc du banc du panneau des lots : un titre et les derniers passages (`passages` lus, 5 au plus), et sa ligne repliée (le dernier passage). */
export const benchOf = (detail: readonly string[], passages: number): { lines: BenchLine[]; folded: BenchLine | undefined } => ({
  lines: detail.length > 0 ? [{ text: `Banc : ${Math.min(5, passages)} derniers passages`, bold: true }, ...detail.map(l => ({ text: l, ...enRouge(l) }))] : [],
  folded: detail[0] !== undefined ? { text: `Banc : ${detail[0]}`, bold: true, ...enRouge(detail[0]) } : undefined,
})

/** Les lots que joue un run vivant de cadence run (L1346 : tous ceux d'une fournée) : le dossier de son dépôt fait le projet. */
export const runLotsOf = (runs: readonly ShownRun[]) =>
  runs
    .filter(r => isRunLive(r) && r.lot)
    .flatMap(r => (r.lots ?? [r.lot!]).map(lot => ({ project: r.repo.split('/').filter(Boolean).pop() ?? '', lot, state: r.role === 'attente' ? 'quota' : 'en-cours' })))

/** La ligne repliée des livraisons : la première, en rouge et avec leur nombre quand des livraisons sont rouges. */
export const shippedFolded = (first: DeliveryLine | undefined, rouges: number, columns: number): DeliveryLine | undefined =>
  first && (rouges > 0 ? { text: ellipsize(`${first.text} · ✖ ${rouges} rouge${rouges > 1 ? 's' : ''}`, columns), tone: 'error' } : first)
