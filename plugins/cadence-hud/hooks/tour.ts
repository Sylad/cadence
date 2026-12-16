import type { EngineInterface } from 'claude-code'

import type { LotsBoard } from '../types'
import { parseLotsBoard } from './lots'

// L1164 (D-65, D-72) : le tour que lisent le panneau des lots (register.tsx) et le panneau cadence (cadence-pane.tsx), un seul appel et un seul délai.
// `cadence lead tour --json` mettait 32 s sur le dossier du lead (seize projets, mesuré le 16-12) et le panneau coupait à 20 s : plus aucune liste.
// 24 s sur 28 partaient dans la dérive, que le panneau ne lit pas : `--panneau` (cadence ≥ L1164) ne calcule que ses champs, en moins d'une seconde.

/** Le délai du tour, le même pour les deux panneaux (la copie installée avait été passée à 60 s à la main le 16-12, la source restait à 20 s). */
export const TOUR_TIMEOUT_MS = 60_000

/** Ce qu'un cadence d'avant `--panneau` répond (parseArgs strict, cli.ts : code 2, « Unknown option '--panneau' ») ; les guillemets écartent une autre option qui commencerait pareil. */
const PANNEAU_INCONNU = /Unknown option '--panneau'/

/** La dernière ligne non vide d'un texte. */
const lastLine = (text: string): string => text.trim().split('\n').at(-1)?.trim() ?? ''

/** Une lecture du tour : sa sortie, ou pourquoi il n'en a pas donné, en mots vrais (délai, lancement, code de sortie). */
export type TourRun = { ok: true; stdout: string } | { ok: false; why: string }

/**
 * Lance `cadence lead tour <dossier> --json --panneau` ; un cadence qui ne connaît pas `--panneau` est relancé aussitôt sans (le tour complet, lent, mais
 * lisible). Rien n'est retenu d'un appel à l'autre : un cadence mis à jour en cours de session sert le mode panneau dès la lecture suivante.
 */
export async function runTour($: EngineInterface, dir: string): Promise<TourRun> {
  const panneau = await once($, ['cadence', 'lead', 'tour', dir, '--json', '--panneau'])
  if (panneau.ok || !panneau.refused) return panneau.ok ? { ok: true, stdout: panneau.stdout } : { ok: false, why: panneau.why }
  const full = await once($, ['cadence', 'lead', 'tour', dir, '--json'])
  return full.ok ? { ok: true, stdout: full.stdout } : { ok: false, why: full.why }
}

/** Un appel ; `refused` : cadence a refusé l'option `--panneau` (trop ancien pour elle). */
async function once($: EngineInterface, argv: string[]): Promise<{ ok: true; stdout: string } | { ok: false; why: string; refused: boolean }> {
  const started = await $.clock.now()
  try {
    const r = await $.process.run(argv, { timeoutMs: TOUR_TIMEOUT_MS })
    if (r.exitCode === 0) return { ok: true, stdout: r.stdout }
    const last = lastLine(r.stderr).slice(0, 120)
    return { ok: false, why: `code ${r.exitCode}${last ? ` : ${last}` : ''}`, refused: r.exitCode === 2 && PANNEAU_INCONNU.test(r.stderr) }
  } catch (err) {
    // process.run rejette dans deux cas (types du moteur) : la commande ne démarre pas, ou tourne encore au délai ; le temps écoulé les sépare
    const elapsed = (await $.clock.now()) - started
    if (elapsed >= TOUR_TIMEOUT_MS) return { ok: false, why: `pas de réponse en ${TOUR_TIMEOUT_MS / 1000} s`, refused: false }
    const message = lastLine(err instanceof Error ? err.message : String(err)).slice(0, 120)
    return { ok: false, why: `lancement impossible${message ? ` : ${message}` : ''}`, refused: false }
  }
}

/** Le tableau des lots lu par le tour, ou la cause en mots vrais : celle de runTour, ou « sortie illisible » quand la sortie n'est pas un tableau. */
export async function readBoard($: EngineInterface, dir: string): Promise<{ ok: true; board: LotsBoard } | { ok: false; why: string }> {
  const r = await runTour($, dir)
  if (!r.ok) return r
  try {
    return { ok: true, board: parseLotsBoard(r.stdout) }
  } catch {
    return { ok: false, why: 'sortie illisible' }
  }
}
