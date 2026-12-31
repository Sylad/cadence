import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, RenderChildren, RenderElement, ThemeKey, Timer } from 'claude-code'

import type { CadenceBoard, FondView, LeadHold, Lu } from '../types'
import { buildCadence, depuis, parseRunStates, RUN_STATES, sectionTitle } from './cadence'
import type { CadenceView } from './cadence'
import { DELIVERIES, LAST_DELIVERIES, LAUNCH_FOLDER, PLAN_STAMPS } from './collect'
import { CHAIN_GLYPH, CHAIN_WORD } from './cycle'
import type { ChainStage } from './cycle'
import { parseDeliveries } from './decisions'
import { parseLastDeliveries } from './deliveries'
import { launchFolder, liveHolds, tourDue } from './format'
import { stampsSignature } from './lots'
import { enginePlacesText, placesUnknown } from './places-moteur'
import { readBoard } from './tour'
import { parseFondConfig } from './machines'
import { findConfig, lastLine, readSource, REMOTE_MS, seenWithMachines } from './machines-pane'

// L888 (D-37) : le panneau cadence, partie A (`/hud panneau`) : « À toi » (les décisions qui attendent la personne), « En cours » (la chaîne de chaque lot vivant
// sur les 6 étapes), « Bloquants » (les dépôts tenus par une publication ou le banc, L956, puis le banc), « En fond » (clé hud.fond), « Livré aujourd'hui ». Ses sources ne sont lues que panneau ouvert, toutes les 5 s comme
// la bande ; le tour (`cadence lead tour --json --panneau`, L1164) au plus toutes les minutes ou quand un plan change ; les sources « En fond » toutes les 30 s.

const PANE = 'cadence'
const TICK_MS = 5_000
const TIMEOUT_MS = 4_000

const board = atom({ plugin: 'cadence-hud', key: 'cadenceBoard' } as const, null)
// ce que la bande lit déjà toutes les 5 s (register.tsx), lu ici sous la même clé
const leadHolds = atom({ plugin: 'cadence-hud', key: 'leadHolds' } as const, [])
const liveRuns = atom({ plugin: 'cadence-hud', key: 'liveRuns' } as const, [])
const engine = atom({ plugin: 'cadence-hud', key: 'engine' } as const, null)
const slotCap = atom({ plugin: 'cadence-hud', key: 'slotCap' } as const, 2)
const banc = atom({ plugin: 'cadence-hud', key: 'banc' } as const, null)
const enCours = atom({ plugin: 'cadence-hud', key: 'enCours' } as const, null)
const tenues = atom({ plugin: 'cadence-hud', key: 'publications' } as const, [])
const bancErreur = atom({ plugin: 'cadence-hud', key: 'bancErreur' } as const, null)
const now = atom({ plugin: 'cadence-hud', key: 'now' } as const, 0)

let timer: Timer | undefined
let busy = false
let folder: string | undefined
let tourSignature: string | undefined
let tourAt = 0
let tourRead: Lu<CadenceBoard['tour'] extends Lu<infer T> | null ? T : never> | null = null
let fondAt = -Infinity
let fondRead: CadenceBoard['fond'] = null

function isOpen($: EngineInterface): Promise<boolean> {
  return $.ui.panes().then(
    list => list.some(p => p.id === PANE),
    () => false,
  )
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Lance un script de lecture (python3 -I) et lit sa sortie ; un échec (code, délai, sortie illisible) devient le texte de « lecture impossible ». */
async function script<T>($: EngineInterface, code: string, args: string[], parse: (stdout: string) => T): Promise<Lu<T>> {
  try {
    const r = await $.process.run(['python3', '-I', '-c', code, ...args], { timeoutMs: TIMEOUT_MS })
    if (r.exitCode !== 0) return { ok: false, error: `code ${r.exitCode}${lastLine(r.stderr) ? ` : ${lastLine(r.stderr).slice(0, 120)}` : ''}` }
    return { ok: true, value: parse(r.stdout) }
  } catch (err) {
    return { ok: false, error: lastLine(messageOf(err)).slice(0, 120) || 'sans réponse' }
  }
}

/** Les deux journaux de livraison se lisent en JSON ; une sortie qui n'en est pas un tableau est illisible, pas « aucune livraison ». */
const asArray = <T,>(parse: (s: string) => T[]) => (stdout: string): T[] => {
  if (!Array.isArray(JSON.parse(stdout))) throw new Error('sortie illisible')
  return parse(stdout)
}

/** Le tour : au plus toutes les minutes, ou quand la date d'un plan change ; entre deux, la dernière lecture (ou son échec) reste. */
async function readTour($: EngineInterface, dir: string, at: number): Promise<CadenceBoard['tour']> {
  const stamps = await $.process.run(['python3', '-I', '-c', PLAN_STAMPS, dir], { timeoutMs: TIMEOUT_MS }).then(r => (r.exitCode === 0 ? stampsSignature(r.stdout) : ''), () => '')
  if (!tourDue(tourSignature, tourAt, stamps, at)) return tourRead
  tourSignature = stamps
  tourAt = at
  // L1164 : le mode panneau du tour et le délai partagé avec le panneau des lots (tour.ts), qui dit délai, lancement, code de sortie ou sortie illisible
  const r = await readBoard($, dir)
  tourRead = r.ok ? { ok: true, value: r.board } : { ok: false, error: r.why }
  return tourRead
}

/** Les sources « En fond » (clé hud.fond du cadence.yaml le plus proche) : au plus toutes les 30 s. */
async function readFond($: EngineInterface, at: number): Promise<CadenceBoard['fond']> {
  if (at - fondAt < REMOTE_MS) return fondRead
  fondAt = at
  const cwd = await $.session.cwd().catch(() => '/')
  const found = await findConfig(path => $.fs.read(path) as Promise<string>, cwd, parseFondConfig)
  if (!found) {
    fondRead = null
    return null
  }
  const home = (await $.env.get('HOME')) ?? ''
  const sources = await Promise.all(
    found.config.map(async (src): Promise<FondView> => {
      const r = await readSource($, src, at, home)
      if ('error' in r) return { name: src.name, text: null, error: r.error }
      const text = lastLine(r.text)
      return { name: src.name, text, error: null }
    }),
  )
  fondRead = { config: found.path, sources }
  return fondRead
}

/** Une lecture de toutes les sources, panneau ouvert seulement ; fermé (par sa croix aussi), le minuteur s'arrête et rien n'est lu. */
export async function refreshCadence($: EngineInterface): Promise<void> {
  if (!(await isOpen($))) {
    timer?.cancel()
    timer = undefined
    return
  }
  if (busy) return
  busy = true
  try {
    const at = await $.clock.now()
    if (!folder) {
      const cwd = await $.session.cwd().catch(() => '/')
      const r = await $.process.run(['python3', '-I', '-c', LAUNCH_FOLDER, cwd], { timeoutMs: TIMEOUT_MS }).catch(() => undefined)
      folder = r && r.exitCode === 0 ? launchFolder(r.stdout, cwd) : cwd
    }
    const dir = folder
    const [runs, failed, last, tour, fond] = await Promise.all([
      script($, RUN_STATES, [dir], parseRunStates),
      script($, DELIVERIES, [dir], asArray(parseDeliveries)),
      script($, LAST_DELIVERIES, [dir], asArray(parseLastDeliveries)),
      readTour($, dir, at),
      readFond($, at),
    ])
    const next: CadenceBoard = { at, runs, failed, last, tour, fond }
    // une lecture qui finit après le déchargement du module (rechargement, fin de session) : l'écriture est refusée, il n'y a plus rien à dire
    await update($, board, () => next).catch(() => undefined)
  } finally {
    busy = false
  }
}

/** `/hud panneau` : ouvre le panneau et lance sa lecture (puis toutes les 5 s), ou le ferme et arrête toute lecture. */
export async function toggleCadence($: EngineInterface): Promise<{ text: string }> {
  if (await isOpen($)) {
    await $.ui.close({ id: PANE })
    timer?.cancel()
    timer = undefined
    return { text: 'panneau cadence fermé.' }
  }
  const opened = await $.ui.open({ id: PANE, title: 'Cadence' })
  if (!opened.isPlaced) return { text: `panneau cadence non placé : ${opened.reason}` }
  // une ouverture relit tout : le dossier, le tour et les sources « En fond » (rien de gardé d'une ouverture précédente)
  folder = undefined
  tourSignature = undefined
  tourRead = null
  fondAt = -Infinity
  timer?.cancel()
  timer = $.clock.every(TICK_MS, () => void refreshCadence($))
  void refreshCadence($)
  return { text: 'panneau cadence ouvert (/hud panneau pour le fermer).' }
}

// ── dessin ──────────────────────────────────────────────────────────────────────────────────────────────────────

const STAGE_COLOR: Record<ChainStage['state'], ThemeKey> = { done: 'success', current: 'inverseText', todo: 'subtle', red: 'error', skipped: 'subtle' }

type Elements = ReturnType<EngineInterface['ui']['resolve']>

/** Une étape de la chaîne : son icône, son nom et son état en mot ; en cours, sur le fond d'accent ; sautée, barrée. */
const stageCell = ({ Box, Text }: Elements, s: ChainStage, key: string): RenderChildren => (
  <Box key={key} flexDirection="column" alignItems="center" flexGrow={1} flexShrink={1} minWidth={0} {...(s.state === 'current' ? { backgroundColor: 'suggestion' } : {})}>
    <Text color={STAGE_COLOR[s.state]} wrap="truncate-end">
      {CHAIN_GLYPH[s.state]}
    </Text>
    <Text size="footnote" color={STAGE_COLOR[s.state]} strikethrough={s.state === 'skipped'} wrap="truncate-end">
      {s.name}
    </Text>
    <Text size="footnote" color={s.state === 'current' ? 'inverseText' : s.state === 'red' ? 'error' : 'subtle'} wrap="truncate-end">
      {CHAIN_WORD[s.state]}
    </Text>
  </Box>
)

const heading = ({ Box, Text }: Elements, text: string, key: string): RenderChildren => (
  <Box key={key} marginTop={1}>
    <Text size="footnote" color="subtle" wrap="truncate-end">
      {text}
    </Text>
  </Box>
)

const errorLines = ({ Text }: Elements, list: string[], key: string): RenderChildren[] =>
  list.map((e, i) => (
    <Text key={`${key}-err-${i}`} size="footnote" color="error" wrap="wrap">
      ⚠ {e}
    </Text>
  ))

/** Une ligne en texte secondaire : « Aucun lot en cours », « Rien ne bloque »… */
const quiet = ({ Text }: Elements, text: string, key: string): RenderChildren => (
  <Text key={key} size="footnote" color="subtle" wrap="wrap">
    {text}
  </Text>
)

/** « À toi », en premier (A2) : une carte encadrée par décision, avec la main ; sans décision ni erreur, une seule ligne. */
const drawAToi = (el: Elements, view: CadenceView, at: number, fill: (text: string) => void): RenderChildren[] => {
  const { Box, Text, Button } = el
  const { items, errors } = view.aToi
  if (items.length === 0 && errors.length === 0)
    return [
      <Box key="atoi-rien" marginTop={1}>
        {quiet(el, "✋ Rien ne t'attend", 'atoi-rien-t')}
      </Box>,
    ]
  const cards = items.map((d, i) => {
    const since = depuis(d.since, at)
    return (
      <Box key={`atoi-${i}`} flexDirection="column" borderStyle="round" borderColor="warning" paddingX={1} marginBottom={1}>
        <Text wrap="wrap">
          ✋ {d.text}{' '}
          <Text color="subtle">
            · {d.project}
            {d.lot && !d.text.includes(d.lot) ? ` ${d.lot}` : ''}
          </Text>
        </Text>
        {d.detail && (
          <Text size="footnote" color="subtle" wrap="wrap" maxLines={2}>
            {d.detail}
          </Text>
        )}
        {since && quiet(el, `En attente ${since}`, `atoi-${i}-depuis`)}
        <Box flexDirection="row" gap={1}>
          {d.actions.map(a => (
            <Button key={a.key} onPress={() => fill(a.prompt)}>
              {a.label}
            </Button>
          ))}
        </Box>
      </Box>
    )
  })
  return [heading(el, sectionTitle('À toi', items.length), 'atoi-h'), ...cards, ...errorLines(el, errors, 'atoi')]
}

/** « En cours » : une ligne par lot vivant, la chaîne des 6 étapes sur une ligne, ce qu'il attend. */
const drawEnCours = (el: Elements, view: CadenceView): RenderChildren[] => {
  const { Box, Text } = el
  const { items, errors } = view.enCours
  const lots = items.map((l, i) => (
    <Box key={`lot-${i}`} flexDirection="column" marginBottom={1}>
      <Box flexDirection="row" justifyContent="space-between">
        <Text wrap="truncate-end">
          <Text weight="medium">{l.lot}</Text> · {l.project}
        </Text>
        <Text color="subtle" wrap="truncate-end">
          {[l.cost, l.duration].filter(Boolean).join(' · ')}
        </Text>
      </Box>
      <Box key={`chaine-${i}`} flexDirection="row" flexWrap="nowrap" gap={0}>
        {l.chain.map((s, j) => stageCell(el, s, `st-${i}-${j}`))}
      </Box>
      {quiet(el, l.attente, `lot-${i}-attente`)}
    </Box>
  ))
  const none = items.length === 0 && errors.length === 0 ? [quiet(el, 'Aucun lot en cours', 'cours-rien')] : []
  return [heading(el, sectionTitle('En cours', items.length), 'cours-h'), ...none, ...lots, ...errorLines(el, errors, 'cours')]
}

/** « Bloquants », « En fond », « Livré aujourd'hui ». */
const drawRest = (el: Elements, view: CadenceView): RenderChildren[] => {
  const { Box, Text } = el
  const { bloquants, fond, livres } = view
  return [
    heading(el, sectionTitle('Bloquants', bloquants.items.length), 'bloq-h'),
    ...(bloquants.items.length === 0 && bloquants.errors.length === 0 ? [quiet(el, 'Rien ne bloque', 'bloq-rien')] : []),
    ...bloquants.items.map((b, i) => (
      <Box key={`bloq-${i}`} flexDirection="column">
        <Text wrap="truncate-end">
          {b.kind === 'tenue' ? '⏸' : '⚗'} {b.title}
          {b.project ? <Text color="subtle"> · {b.project}</Text> : ''}
        </Text>
        {quiet(el, b.detail, `bloq-${i}-detail`)}
      </Box>
    )),
    ...errorLines(el, bloquants.errors, 'bloq'),
    heading(el, sectionTitle('En fond', fond.items.length), 'fond-h'),
    ...(fond.declared ? [] : [quiet(el, 'Aucune source déclarée (clé hud.fond de cadence.yaml)', 'fond-rien')]),
    ...fond.items.map((f, i) => quiet(el, `◎ ${f.name}${f.text ? ` · ${f.text}` : ''}`, `fond-${i}`)),
    ...errorLines(el, fond.errors, 'fond'),
    heading(el, sectionTitle("Livré aujourd'hui", livres.items.length), 'livre-h'),
    ...(livres.items.length === 0 && livres.errors.length === 0 ? [quiet(el, "Rien de livré aujourd'hui", 'livre-rien')] : []),
    ...livres.items.map((l, i) => (
      <Text key={`livre-${i}`} size="footnote" wrap="truncate-end">
        <Text color={l.ok === false ? 'error' : 'success'}>{l.ok === false ? '▲' : '✓'}</Text> {l.lot} · {l.project} <Text color="subtle">· {l.qa}</Text>
      </Text>
    )),
    ...errorLines(el, livres.errors, 'livre'),
  ]
}

/** Le panneau dessiné à partir de la vue (cadence.ts) ; `fill` pose un brouillon dans la saisie (boutons de « À toi »). */
export const drawCadence = (el: Elements, view: CadenceView, at: number, fill: (text: string) => void): RenderElement => {
  const { Box, Text } = el
  return (
    <Box flexDirection="column" paddingX={1}>
      <Box key="head" flexDirection="row" justifyContent="space-between">
        <Text weight="medium" wrap="truncate-end">
          Cadence
        </Text>
        <Text size="footnote" color="subtle" wrap="truncate-end">
          {view.header ? `◷ ${view.header}` : 'lecture…'}
        </Text>
      </Box>
      {view.places && (
        <Text key="places" size="footnote" color="subtle" wrap="wrap">
          {view.places}
        </Text>
      )}
      {drawAToi(el, view, at, fill)}
      {drawEnCours(el, view)}
      {drawRest(el, view)}
      <Box key="pied" marginTop={1}>
        {quiet(el, '/hud panneau pour fermer', 'pied-t')}
      </Box>
    </Box>
  )
}

/** Inscrit le dessin du panneau cadence (appelé par `register`, register.tsx : un mod n'a qu'un module de hooks). */
export function registerCadence(on: On): void {
  // `/hud panneau` : ce hook passe la main à celui de la bande (register.tsx) pour tout autre argument
  on('command.run', { command: 'hud' }, async ($, e, next) => (e.args.trim() === 'panneau' ? toggleCadence($) : next(e)))
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const [b, holds, runs, cap, passages, running, bancError, at] = await Promise.all([read($, board), read($, leadHolds), read($, liveRuns), read($, slotCap), read($, banc), read($, enCours), read($, bancErreur), read($, now)])
    const clock = b?.at ?? at
    const publications = await read($, tenues) // L956 : les dépôts tenus, lus par le collecteur de la bande
    const seen = await seenWithMachines($, await read($, engine)) // L1329 : les places du moteur quand il vit, comme la bande
    const taken = runs.length + liveHolds(holds as LeadHold[], clock).length
    const slots = { taken, cap, engine: enginePlacesText(seen, runs.length), unknown: placesUnknown(seen) }
    const view = buildCadence({ board: b, slots, banc: passages, bancError, enCours: running, publications, now: clock })
    const el = $.ui.resolve(e)
    if (e.props.placement === 'widget') {
      const { Text } = el
      return (
        <Text size="footnote" wrap="truncate-end">
          Cadence · {sectionTitle('À toi', view.aToi.items.length)} · {sectionTitle('En cours', view.enCours.items.length)}
        </Text>
      )
    }
    return drawCadence(el, view, clock, text => void $.prompt.fill({ text }))
  })
}
