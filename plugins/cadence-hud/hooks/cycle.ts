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

// ── L888 : la chaîne d'un lot vivant dans le panneau cadence (`/hud panneau`) : les 6 étapes du parcours ─────────────────────

/** Les 6 étapes, dans l'ordre du parcours. */
export const CHAIN_STAGES = ['Run', 'Porte', 'Code', 'UX', 'Livraison', 'QA'] as const
export type ChainStageName = (typeof CHAIN_STAGES)[number]

/** L'état d'une étape : faite, en cours, à venir, rouge, sautée (sans objet : l'UX d'un lot non visible, la livraison d'un projet qui ne livre pas). */
export type ChainState = 'done' | 'current' | 'todo' | 'red' | 'skipped'
export type ChainStage = { name: ChainStageName; state: ChainState }

/** Le mot de chaque état (jamais la couleur seule, A3). */
export const CHAIN_WORD: Record<ChainState, string> = { done: 'fait', current: 'en cours', todo: 'à venir', red: 'rouge', skipped: 'sans objet' }
/** L'icône de chaque état : coche, roue, cercle pointillé, triangle, barré. */
export const CHAIN_GLYPH: Record<ChainState, string> = { done: '✓', current: '⟳', todo: '◌', red: '▲', skipped: '⊘' }

/** Ce que la chaîne lit d'un run du lot (le dernier fait foi). */
export type ChainRun = { etat: string; live: boolean; role: string | null; portes: readonly boolean[]; correction: boolean; debut: string | null }
/** Ce que la chaîne lit du plan (lead tour --json) ; absent quand le tour ne connaît pas le lot. */
export type ChainPlan = { review?: { date: string; ok: boolean }; ux?: { date: string; ok: boolean }; visible?: boolean; qa?: { date: string; ok: boolean }; closed?: boolean; delivered?: boolean }
export type ChainInput = {
  /** Les runs du lot, du plus ancien au plus récent. */
  runs: readonly ChainRun[]
  plan?: ChainPlan
  /** Le lot est visible d'après son dernier run, quand le plan ne le dit pas (null : inconnu). */
  runVisible?: boolean | null
  /** Le projet livre (`cadence deliver` a un journal) ; false : la livraison et la QA sont sans objet ; absent : inconnu. */
  delivering?: boolean
  /** La dernière livraison du projet est rouge. */
  deliveryRed?: boolean
}

/** Un run qui a fini son travail sans être intégré parce que la porte l'a arrêté. */
const PORTE_ROUGE = new Set(['porte-rouge', 'environnement-perime', 'sans-porte'])

const runStage = (last: ChainRun | undefined, settled: boolean): ChainState => {
  if (!last) return settled ? 'done' : 'current'
  if (last.live || last.etat === 'en-cours' || last.etat === 'attente') return 'current'
  if (last.etat === 'integre' || PORTE_ROUGE.has(last.etat)) return 'done'
  return 'red'
}

const porteStage = (last: ChainRun | undefined, run: ChainState, settled: boolean): ChainState => {
  if (!last) return settled ? 'done' : 'todo'
  if (last.etat === 'integre') return 'done'
  if (PORTE_ROUGE.has(last.etat)) return 'red'
  const lastGate = last.portes.at(-1)
  if (lastGate === undefined) return 'todo'
  if (lastGate) return 'done'
  return run === 'current' ? 'current' : 'todo'
}

/** Une revue (de code ou UX) non conforme est dépassée quand le dernier run est une correction lancée le jour du verdict ou après. */
const superseded = (verdict: { date: string }, last: ChainRun | undefined): boolean => !!last?.correction && (last.debut ?? '').slice(0, 10) >= verdict.date

const reviewStage = (verdict: { date: string; ok: boolean } | undefined, last: ChainRun | undefined, post: boolean, closed: boolean): ChainState => {
  if (verdict && (verdict.ok || !superseded(verdict, last))) return verdict.ok ? 'done' : 'red'
  if (closed) return 'done'
  return post ? 'current' : 'todo'
}

/** Le lot est-il visible : le plan le dit quand il est lu (absent = non), sinon le dernier run (null : inconnu). */
const visibleOf = (input: ChainInput): boolean | null | undefined => (input.plan ? input.plan.visible === true || (input.plan.visible === undefined && input.runVisible === true) : input.runVisible)

const uxStage = (input: ChainInput, last: ChainRun | undefined, post: boolean, closed: boolean): ChainState => {
  const visible = visibleOf(input)
  if (visible === false) return 'skipped'
  if (visible === true) return reviewStage(input.plan?.ux, last, post, closed)
  return post ? 'current' : 'todo'
}

/** Livraison et QA : le plan (`delivered:`, note « QA ») et le journal des livraisons ; sans objet pour un projet qui ne livre pas. */
const deliveryStages = (input: ChainInput, closed: boolean): [ChainState, ChainState] => {
  const plan = input.plan ?? {}
  const noDelivery = input.delivering === false && !plan.delivered
  return [livraisonStage(plan.delivered === true, noDelivery, closed, input.deliveryRed === true), qaStage(plan.qa, noDelivery, plan.delivered === true)]
}

const livraisonStage = (delivered: boolean, noDelivery: boolean, closed: boolean, red: boolean): ChainState => {
  if (delivered) return 'done'
  if (noDelivery) return 'skipped'
  if (!closed) return 'todo'
  return red ? 'red' : 'current'
}

const qaStage = (qa: { ok: boolean } | undefined, noDelivery: boolean, delivered: boolean): ChainState => {
  if (qa) return qa.ok ? 'done' : 'red'
  if (noDelivery) return 'skipped'
  return delivered ? 'current' : 'todo'
}

/**
 * La chaîne d'un lot : Run, Porte, Code, UX, Livraison, QA. Le dernier run dit le run et la porte (sans run, le plan : un lot revu ou clos les a passés) ;
 * le plan dit les revues (une revue non conforme reste rouge jusqu'à une correction lancée après elle), la livraison et la QA (note « QA … » du plan).
 * Revue de code et verdict UX courent ensemble dès que le run est intégré. UX : sans objet pour un lot non visible. Livraison et QA : sans objet pour un projet qui ne livre pas.
 */
export const chainOf = (input: ChainInput): ChainStage[] => {
  const last = input.runs.at(-1)
  const closed = input.plan?.closed === true
  const settled = closed || input.plan?.review !== undefined
  const run = runStage(last, settled)
  const post = last ? last.etat === 'integre' : settled
  const states: ChainState[] = [run, porteStage(last, run, settled), reviewStage(input.plan?.review, last, post, closed), uxStage(input, last, post, closed), ...deliveryStages(input, closed)]
  return CHAIN_STAGES.map((name, i) => ({ name, state: states[i]! }))
}
