import type { ThemeKey } from 'claude-code'

// ── L413 : la frise du cycle d'un lot dans le panneau des lots — les étapes du plan (L980 : plus d'étapes de vague, retirées en 3.0.0) ─────────

/** Les étapes du plan : la revue de code posée au plan, le lot clos, le lot livré. */
const PLAN_STAGES = ['revue posée', 'clos', 'livré'] as const

/** Ce que la frise lit du plan pour ce lot. */
export type PlanInput = { reviewed: boolean; /** le plan le tient `doing` */ doing?: boolean }

export type Stage = { label: string; state: 'done' | 'current' | 'todo' }

/**
 * La frise d'un lot : les étapes du plan (revue posée faite → clos courant → livré). Seul un lot que le plan tient en cours en a une, et seulement
 * une fois sa revue posée (avant, rien ne s'est passé qu'une frise puisse montrer) ; un lot à faire, ou sans lecture du plan, n'a rien (`[]`).
 */
export const cycleOf = (plan: PlanInput | undefined): Stage[] => {
  if (!plan?.doing || !plan.reviewed) return []
  return PLAN_STAGES.map((label, i) => ({ label, state: i === 0 ? 'done' : i === 1 ? 'current' : 'todo' }))
}

const GLYPH: Record<Stage['state'], string> = { done: '✔', current: '▶', todo: '○' }
const COLOR: Record<Stage['state'], ThemeKey> = { done: 'success', current: 'claude', todo: 'subtle' }

/** Une étape en texte : « ▶ clos ». */
const stageText = (s: Stage): string => `${GLYPH[s.state]} ${s.label}`

/** Un segment de la frise : `sep`, ce qui le sépare du précédent (vide au premier). */
export type CycleSeg = { text: string; color: ThemeKey; bold?: boolean; sep: string }

const SEP = ' → '
/** Le séparateur de la frise serrée, quand même repliée elle ne tient pas. */
const TIGHT = ' '

/** Coupe à `max` caractères avec « … » (jamais plus long). */
const cut = (text: string, max: number): string => (max <= 0 ? '' : text.length <= max ? text : max === 1 ? '…' : `${text.slice(0, max - 1)}…`)

/**
 * La frise en segments colorés pour `width` colonnes. Trop longue, par degrés : les étapes faites du début se replient en « ✔ n » (l'étape courante et les à venir restent entières),
 * puis les flèches deviennent de simples espaces ; trop longue encore, la fin est coupée par « … ». Jamais plus large que `width`.
 */
export const cycleSegments = (stages: readonly Stage[], width: number): CycleSeg[] => {
  if (width <= 0 || stages.length === 0) return []
  const seg = (s: Stage): Omit<CycleSeg, 'sep'> => ({ text: stageText(s), color: COLOR[s.state], ...(s.state === 'current' ? { bold: true } : {}) })
  const full = stages.map(seg)
  const lead = stages.findIndex(s => s.state !== 'done')
  const folded = lead < 0 ? stages.length : lead
  const fold = folded >= 1 ? [{ text: `✔ ${folded}`, color: COLOR.done }, ...full.slice(folded)] : full
  const size = (segs: readonly { text: string }[], gap: string) => segs.reduce((n, s) => n + s.text.length, 0) + gap.length * Math.max(0, segs.length - 1)
  let segs = full
  let sep = SEP
  if (size(segs, sep) > width) segs = fold
  if (size(segs, sep) > width) sep = TIGHT
  // coupe : les segments entiers qui tiennent, puis le suivant tronqué
  const out: CycleSeg[] = []
  let used = 0
  for (const s of segs) {
    const gap = out.length > 0 ? sep : ''
    const room = width - used - gap.length
    if (room <= 0) break
    const text = cut(s.text, room)
    out.push({ ...s, text, sep: gap })
    used += gap.length + text.length
    if (text.length < s.text.length) break
  }
  return out
}

/** La frise en une chaîne, ses segments avec leurs séparateurs. */
export const cycleText = (stages: readonly Stage[], width: number): string => cycleSegments(stages, width).map(s => s.sep + s.text).join('')
