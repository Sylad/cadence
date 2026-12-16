import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import { test } from './kit'

import { COLLECTOR, LAUNCH_FOLDER, PLAN_STAMPS, parseCollected } from '../hooks/collect'
import { register } from '../hooks/register'
import { expiredHolds, expiredHoldText, freeSlots, holdText, liveHolds, slotsLine, launchFolder, colorOfDone, progressBar, tourDue, TOUR_REFRESH_MS, commandLabel, commandsText, endedOwners, splitCommands, ago, attributeTurn, endedCommands, endedTask, notifiedEnd, withoutIds, startedCommand, stoppedTask, trackCommand, bar, colorOfLot, colorOfPercent, cells, duration, fit, k, fitSegments, RESET_BACK, modelsText, parseAmbiguous, shortModel } from '../hooks/format'
import type { LeadHold, LotsBoard, Wave } from '../types'

/** Minuterie du moteur de test (absente des types du module, qui n'a ni DOM ni Node) : pour laisser se poser un travail lancé sans être attendu. */
declare function setTimeout(fn: () => void, ms?: number): unknown

const PLUGIN = 'cadence-hud'
const BAND = {
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

/** Une vague telle que la rendait le collecteur d'avant L855 (retrait des vagues R6) : les cas qui la passent prouvent qu'elle n'est plus lue. */
const WAVE: Wave = {
  id: '2026-10-07-2103',
  pid: 1,
  cwd: '/x',
  cap: 2,
  started: '2026-10-07T19:03:10.939Z',
  status: 'running',
  live: true,
  budget: 1_000_000,
  consumed: 81_926,
  lots: [
    {
      project: 'cadence',
      lot: 'L75',
      title: 'raf show aligne les lignes suivantes d’une note',
      status: 'fixing',
      pass: 0,
      model: 'sonnet',
      next: 'fix',
      steps: 3,
      step: { kind: 'fix', model: 'sonnet', started: '2026-10-07T19:11:11.066Z', pid: 2, alive: true, sub: 0 },
    },
    { project: 'cadence', lot: 'L110', title: 'un lot en attente', status: 'queued', pass: 0, model: 'sonnet', next: null, steps: 0, step: null },
  ],
}

test('les couleurs suivent les seuils', () => {
  expect(colorOfPercent(undefined)).toBe('subtle')
  expect(colorOfPercent(10)).toBe('success')
  expect(colorOfPercent(70)).toBe('warning')
  expect(colorOfPercent(90)).toBe('error')
  expect(colorOfPercent(60, 50, 75)).toBe('warning')
  expect(colorOfLot('ready')).toBe('success')
  expect(colorOfLot('failed')).toBe('error')
  expect(colorOfLot('question')).toBe('warning')
  expect(colorOfLot('queued')).toBe('subtle')
  expect(colorOfLot('fixing')).toBe('claude')
})

test('les nombres, barres et durées sont courts', () => {
  expect(k(85_300)).toBe('85k')
  expect(k(1_000_000)).toBe('1M')
  expect(k(1_500_000)).toBe('1.5M')
  expect(k(undefined)).toBe('-')
  expect(bar(0)).toBe('▱▱▱▱▱▱▱▱▱▱')
  expect(bar(50)).toBe('▰▰▰▰▰▱▱▱▱▱')
  expect(bar(100)).toBe('▰▰▰▰▰▰▰▰▰▰')
  expect(duration(42_000)).toBe('42 s')
  expect(duration(3 * 60_000)).toBe('3 min')
  expect(duration(65 * 60_000)).toBe('1 h 05')
  expect(duration(23 * 3_600_000 + 59 * 60_000)).toBe('23 h 59')
  expect(duration(159 * 3_600_000 + 28 * 60_000)).toBe('6 j 15 h')
  expect(duration(72 * 3_600_000)).toBe('3 j')
})

test('le collecteur se lit, et une sortie étrange vaut aucune session du lead, aucun run et le plafond par défaut', () => {
  expect(parseCollected(JSON.stringify({ holds: [], runs: [], shownRuns: [], cap: 3, capSetting: 3 }))).toEqual({ holds: [], runs: [], shownRuns: [], cap: 3, capSetting: 3, publications: [], moteur: null })
  expect(parseCollected('{}')).toEqual({ holds: [], runs: [], shownRuns: [], cap: 2, capSetting: 2, publications: [], moteur: null })
  expect(parseCollected('null')).toEqual({ holds: [], runs: [], shownRuns: [], cap: 2, capSetting: 2, publications: [], moteur: null })
  expect(() => parseCollected('pas du json')).toThrow()
})

test('L855 — une sortie de collecteur d’avant le retrait (avec `waves` et `ended`, ou la liste de vagues seule) se lit sans aucune vague', () => {
  const ENDED_OLD = { ...WAVE, id: 'fini', live: false, ended: '2026-10-07T19:51:25.831Z' }
  const old = parseCollected(JSON.stringify({ waves: [WAVE], ended: [ENDED_OLD], holds: [], cap: 3 }))
  expect(old).toEqual({ holds: [], runs: [], shownRuns: [], cap: 3, capSetting: 3, publications: [], moteur: null })
  expect(Object.keys(old).sort()).toEqual(['cap', 'capSetting', 'holds', 'moteur', 'publications', 'runs', 'shownRuns'])
  // le plus ancien format, la liste de vagues seule : rien, le plafond par défaut
  expect(parseCollected(JSON.stringify([WAVE]))).toEqual({ holds: [], runs: [], shownRuns: [], cap: 2, capSetting: 2, publications: [], moteur: null })
})

test('L855 — le script du collecteur ne lit plus les vagues : ni le registre `waves/`, ni `.cadence/runs/<vague>/wave.json`, ni de clé `waves` ou `ended` dans sa sortie', () => {
  expect(COLLECTOR).not.toMatch(/'waves'/)
  expect(COLLECTOR).not.toMatch(/'\.cadence',\s*'runs'/)
  expect(COLLECTOR).not.toMatch(/\.cadence\/runs/)
  expect(COLLECTOR).not.toMatch(/wave\.json/)
  expect(COLLECTOR).not.toMatch(/'ended'/)
  // ce qu'il lit encore : les sessions du lead, les runs de cadence run, le plafond
  expect(COLLECTOR).toMatch(/'holds'/)
  expect(COLLECTOR).toMatch(/'runs'/)
  expect(COLLECTOR).toMatch(/print\(json\.dumps\(\{'holds': holds, 'runs': runs, 'shownRuns': shown, 'cap': cap, 'capSetting': setting, 'publications': publications, 'moteur': moteur\}\)\)/)
})

/** Répond aux lectures d'état du mod depuis la mémoire du test (le kit n'a pas d'écriture d'état). */
const seed = (on: On, values: Record<string, unknown>, env: Record<string, string> = {}) => {
  mock.env(on, env)
  on('state.get', (_$, e, next) =>
    e.plugin === PLUGIN && e.key in values ? { value: { value: values[e.key], version: 1 } } : next(e),
  )
}

const EMPTY = { commands: [], commandOwners: {}, agents: { running: 0, names: [] }, models: { byModel: {}, usdSeen: 0 }, error: null, isHidden: false }

test('la bande dessine le contexte sur chaque surface (L855 : sans ligne de vague, même si l’état d’un mod d’avant en garde une)', async ($, on) => {
  seed(on, {
    ...EMPTY,
    usage: {
      percent: 42,
      tokens: 84_000,
      window: 200_000,
      usd: 1.23,
      limits: [{ kind: 'five_hour', percentUsed: 23, resetsAt: '2026-10-07T23:00:00Z' }],
    },
    waves: [WAVE],
    now: Date.parse('2026-10-07T19:14:11.066Z'),
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...BAND })
    expect(await ui.find({ type: 'Text', text: /42 %/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /5h/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /2026-10-07-2103|⟳|^L75$|^L110$|corrige|en attente|raf show aligne/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('masquée, la bande laisse la main', async ($, on) => {
  seed(on, { ...EMPTY, isHidden: true, usage: { percent: 42, window: 200_000, limits: [] }, now: 0 })
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text key="engine">la bande du moteur</Text>
  })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /ctx/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /moteur/ })).toBeDefined()
  await ui.unmount()
})

const ENDED: Wave = {
  ...WAVE,
  id: '2026-10-07-2131',
  status: 'interrupted',
  live: false,
  ended: '2026-10-07T19:51:25.831Z',
  budget: 2_000_000,
  consumed: 440_181,
  lots: [
    { ...WAVE.lots[0]!, lot: 'L107', status: 'ready', step: null },
    { ...WAVE.lots[0]!, lot: 'L112', status: 'ready', step: null },
    { ...WAVE.lots[0]!, lot: 'L106', status: 'failed', step: null },
    { ...WAVE.lots[1]!, lot: 'L113', status: 'suspended' },
  ],
}

test('l’ancienneté se lit', () => {
  expect(ago('2026-10-07T19:51:25.831Z', Date.parse('2026-10-07T20:03:25.831Z'))).toBe('il y a 12 min')
  expect(ago(undefined, 0)).toBe('')
  expect(ago('illisible', 0)).toBe('')
})

test('L855 — un collecteur d’avant le retrait rend encore des vagues (`waves`, `ended`) : le mod n’en garde aucune, la bande n’a aucune ligne de vague et garde ses sessions du lead', async ($, on) => {
  const hud = wired(on)
  const clock = mock.clock(on)
  mock.env(on, {})
  const hold: LeadHold = { label: 'revue-L9', since: '1970-01-01T00:00:00.000Z', expires: '2999-01-01T00:00:00.000Z' }
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('process.run', async (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    if (argv[3] === COLLECTOR) return { value: { exitCode: 0, stdout: JSON.stringify({ waves: [WAVE], ended: [ENDED], holds: [hold], cap: 2 }), stderr: '' } } as never
    return { value: { exitCode: 1, stdout: '', stderr: 'absent' } } as never
  })
  await $.session.start({ cwd: '/x', surface: 'terminal', isInteractive: true } as never)
  await settle()
  await clock.advance(5_000)
  await settle()
  expect(hud.state('waves')).toBeUndefined()
  expect(hud.state('endedWaves')).toBeUndefined()
  expect(hud.state('leadHolds')).toEqual([hold])
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...BAND })
    const t = (await ui.findAll({ type: 'Text' })).map(x => x.text ?? '').join('\n')
    expect(t).toMatch(/sessions du lead : 1 · créneaux libres : 1 sur 2/)
    expect(t).not.toMatch(/⟳|2026-10-07-2103|2026-10-07-2131|en cours|interrompue|terminée|budget|en porte|vague/)
    expect(t).not.toMatch(/^\s*L(75|110|107|112|106|113)$/m)
    await ui.unmount()
  }
})

test('la consommation par modèle se lit, du plus cher au moins cher', () => {
  expect(shortModel('claude-fable-5-1')).toBe('fable')
  expect(shortModel('claude-sonnet-5-5')).toBe('sonnet')
  expect(shortModel('us.anthropic.claude-opus-5-5-v1:0')).toBe('opus')
  expect(shortModel('gpt-x')).toBe('gpt-x')
  expect(
    modelsText({ byModel: { sonnet: { tokens: 85_300, usd: 0.12 }, fable: { tokens: 410_000, usd: 0.95 } }, usdSeen: 1.07 }),
  ).toBe('fable 410k sonnet 85k')
  expect(modelsText({ byModel: { opus: { tokens: 1_200_000, usd: 2 }, sonnet: { tokens: 800_000, usd: 1 } }, usdSeen: 3 })).toBe('opus 1.2M sonnet 800k')
  expect(modelsText({ byModel: {}, usdSeen: 0 })).toBe('')
})

test('la bande montre les tokens de chaque modèle, du plus cher au moins cher', async ($, on) => {
  seed(on, {
    ...EMPTY,
    usage: { percent: 9, tokens: 90_000, window: 1_000_000, usd: 1.07, limits: [] },
    models: { byModel: { fable: { tokens: 410_000, usd: 0.95 }, sonnet: { tokens: 85_300, usd: 0.12 } }, usdSeen: 1.07 },
    now: 0,
  })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /fable 410k sonnet 85k/ })).toBeDefined()
  await ui.unmount()
})

test('l’attribution par tour : premier tour, total inconnu, inchangé ou plus bas, et la somme des parts vaut le total', () => {
  let m = attributeTurn({ byModel: {}, usdSeen: 0 }, 'fable', 1000, 0.5)
  const of = (name: string) => m.byModel[name] ?? { tokens: NaN, usd: NaN }
  expect(of('fable').tokens).toBe(1000)
  expect(of('fable').usd).toBe(0.5)
  expect(m.usdSeen).toBe(0.5)
  m = attributeTurn(m, 'sonnet', 200, undefined) // usage() en échec : les tokens comptent, rien n'est réparti
  expect(of('sonnet').tokens).toBe(200)
  expect(of('sonnet').usd).toBe(0)
  expect(m.usdSeen).toBe(0.5)
  m = attributeTurn(m, 'sonnet', 300, 0.5) // total inchangé
  expect(of('sonnet').tokens).toBe(500)
  expect(of('sonnet').usd).toBe(0)
  m = attributeTurn(m, 'fable', 100, 0.4) // total plus bas : jamais de part négative
  expect(of('fable').usd).toBe(0.5)
  expect(m.usdSeen).toBe(0.5)
  m = attributeTurn(m, 'sonnet', 100, 0.8)
  const sum = Object.values(m.byModel).reduce((a, s) => a + s.usd, 0)
  expect(Math.abs(sum - 0.8) < 1e-9).toBe(true)
  expect(m.usdSeen).toBe(0.8)
})

test('les segments tombent par priorité jusqu’à tenir dans la largeur', () => {
  const segs = [
    { key: 'ctx', text: 'ctx 1234567890', drop: 0 },
    { key: '5h', text: ' | 5h 12 %', drop: 1 },
    { key: 'usd', text: ' | $1.31', drop: 3 },
    { key: 'models', text: ' | fable 416k $1.47', drop: 5 },
  ]
  expect(fitSegments(segs, 200).map(s => s.key)).toEqual(['ctx', '5h', 'usd', 'models'])
  expect(fitSegments(segs, 40).map(s => s.key)).toEqual(['ctx', '5h', 'usd'])
  expect(fitSegments(segs, 20).map(s => s.key)).toEqual(['ctx'])
  expect(fitSegments(segs, 5).map(s => s.key)).toEqual(['ctx'])
})

test('fitSegments reprend les petits segments qui tiennent une fois le gros tombé (cas de la capture du 08-10)', () => {
  const segs = [
    { key: 'ctx', text: 'c'.repeat(30), drop: 0 },
    { key: '5h', text: ' | 5h 12 %', drop: 1 },
    { key: '5h-reset', text: ' r 1 h 10', drop: 5, requires: '5h' },
    { key: 'usd', text: ' | $1.31', drop: 3 },
    { key: 'models', text: ` | ${'m'.repeat(40)}`, drop: 4 },
  ]
  // tout = 30 + 10 + 9 + 8 + 43 = 100 ; sans modèles = 57 : à 70 cellules, les modèles ne tiennent pas mais le reste oui
  expect(fitSegments(segs, 70).map(s => s.key)).toEqual(['ctx', '5h', '5h-reset', 'usd'])
  // 50 : ni les modèles (43) ni la remise à zéro (9) ne rentrent dans les 2 cellules qui restent avec le coût
  expect(fitSegments(segs, 50).map(s => s.key)).toEqual(['ctx', '5h', 'usd'])
  // 57 : juste de quoi reprendre la remise à zéro (48 + 9), pas les modèles
  expect(fitSegments(segs, 57).map(s => s.key)).toEqual(['ctx', '5h', '5h-reset', 'usd'])
  // un segment qui `requires` un segment tombé ne revient pas seul
  expect(fitSegments(segs, 35).map(s => s.key)).toEqual(['ctx'])
  expect(fitSegments(segs, 41).map(s => s.key)).toEqual(['ctx', '5h'])
})

test('fitSegments reprend la remise à zéro avant les modèles quand une seule place reste', () => {
  const segs = [
    { key: 'ctx', text: 'c'.repeat(39), drop: 0 },
    { key: '5h', text: 'f'.repeat(14), drop: 1 },
    { key: '5h-reset', text: 'r'.repeat(10), drop: 5, back: 3, requires: '5h' },
    { key: 'models', text: 'm'.repeat(15), drop: 4 },
    { key: 'agents', text: 'a'.repeat(16), drop: 2 },
  ]
  // 94 en tout ; à 68, heures, modèles et compteur tombent et il reste 15 cellules : la remise à zéro (10) passe avant les modèles (15)
  expect(fitSegments(segs, 68).map(s => s.key)).toEqual(['ctx', '5h', '5h-reset'])
})

test('fitSegments reprend le coût avant l\'heure de remise à zéro, puis l\'heure avant les modèles', () => {
  const segs = [
    { key: 'ctx', text: 'c'.repeat(40), drop: 0 },
    { key: '5h', text: 'f'.repeat(14), drop: 1 },
    { key: '5h-reset', text: 'r'.repeat(10), drop: 5, back: RESET_BACK, requires: '5h' },
    { key: 'usd', text: 'u'.repeat(11), drop: 3 },
    { key: 'models', text: 'm'.repeat(27), drop: 4 },
  ]
  // 102 en tout ; à 65, 11 cellules restent après ctx et 5h : le coût (11) passe avant l'heure (10)
  expect(fitSegments(segs, 65).map(s => s.key)).toEqual(['ctx', '5h', 'usd'])
  // 74 : le coût et l'heure tiennent, pas les modèles
  expect(fitSegments(segs, 75).map(s => s.key)).toEqual(['ctx', '5h', '5h-reset', 'usd'])
})

test('fitSegments ne reprend pas une heure dont la fenêtre de quota est tombée', () => {
  const segs = [
    { key: 'ctx', text: 'c'.repeat(39), drop: 0 },
    { key: '7d', text: 'f'.repeat(14), drop: 1 },
    { key: '7d-reset', text: 'r'.repeat(10), drop: 5, requires: '7d' },
  ]
  // 63 en tout ; à 52, la remise à zéro puis 7j tombent (39), il reste 13 : l'heure (10) tiendrait mais sans sa fenêtre elle ne revient pas
  expect(fitSegments(segs, 52).map(s => s.key)).toEqual(['ctx'])
})

test('cells compte en pire cas les caractères de largeur ambiguë (▰▱⚙│↻) et les larges pour 2 cellules', () => {
  expect(cells('abc')).toBe(3)
  expect(cells('▰▰▱')).toBe(6)
  expect(cells('⚙ 2')).toBe(4)
  expect(cells('  │  ')).toBe(6)
  expect(cells('↻ 2 h')).toBe(6)
  expect(cells('日本')).toBe(4)
  expect(cells('éa')).toBe(2)
})

test('la largeur des caractères ambigus vaut 1 ou 2 (défaut 2, pire cas), les larges restent à 2', () => {
  expect(parseAmbiguous(undefined)).toBe(2)
  expect(parseAmbiguous('2')).toBe(2)
  expect(parseAmbiguous('n importe quoi')).toBe(2)
  expect(parseAmbiguous('1')).toBe(1)
  expect(cells('▰▰│↻⚙')).toBe(10)
  expect(cells('▰▰│↻⚙ 日', 1)).toBe(8)
  expect(cells('  │  ', 1)).toBe(5)
  const segs = [
    { key: 'ctx', text: `ctx ${bar(50)}`, drop: 0 },
    { key: 'agents', text: '  │  ⚙ 2 agents', drop: 2 },
  ]
  // largeur 1 : 14 + 14 = 28 cellules ; largeur 2 : 44
  expect(fitSegments(segs, 30, 1).map(s => s.key)).toEqual(['ctx', 'agents'])
  expect(fitSegments(segs, 30, 2).map(s => s.key)).toEqual(['ctx'])
  expect(fitSegments(segs, 30).map(s => s.key)).toEqual(['ctx'])
})

test('CADENCE_HUD_AMBIGUOUS=1 libère les 14 cellules du pire cas sur la première ligne', async ($, on) => {
  seed(on, {
    ...EMPTY,
    agents: { running: 1, names: ['tour-maritime'] },
    usage: { percent: 9, tokens: 87_000, window: 1_000_000, usd: 1.31, limits: [] },
    now: 0,
  }, { CADENCE_HUD_AMBIGUOUS: '1' })
  const props = { ...BAND.props, bodyColumns: 50 }
  const one = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...BAND, props })
  expect(await one.find({ type: 'Text', text: /⚙ 1 agent/ })).toBeDefined()
  await one.unmount()
})

test('sans CADENCE_HUD_AMBIGUOUS, la même fenêtre de 50 colonnes lâche le compteur d\'agents (pire cas)', async ($, on) => {
  seed(on, {
    ...EMPTY,
    agents: { running: 1, names: ['tour-maritime'] },
    usage: { percent: 9, tokens: 87_000, window: 1_000_000, usd: 1.31, limits: [] },
    now: 0,
  })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...BAND, props: { ...BAND.props, bodyColumns: 50 } })
  expect(await ui.find({ type: 'Text', text: /87k\/1M/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /⚙ 1 agent/ })).toBeUndefined()
  await ui.unmount()
})

test('fitSegments mesure en cellules : une barre ▰▱ de 10 cases pèse 20 cellules', () => {
  const segs = [
    { key: 'ctx', text: `ctx ${bar(50)}`, drop: 0 },
    { key: 'agents', text: '  │  ⚙ 2 agents', drop: 2 },
  ]
  // 14 caractères de ctx + 14 d'agents = 28 en String.length, mais 24 + 20 = 44 cellules.
  expect(fitSegments(segs, 30).map(s => s.key)).toEqual(['ctx'])
  expect(fitSegments(segs, 44).map(s => s.key)).toEqual(['ctx', 'agents'])
})

test('dans une fenêtre étroite, la première ligne lâche les modèles et les agents avant les fenêtres de quota', async ($, on) => {
  seed(on, {
    ...EMPTY,
    agents: { running: 1, names: ['tour-maritime'] },
    usage: {
      percent: 9,
      tokens: 87_000,
      window: 1_000_000,
      usd: 1.31,
      limits: [
        { kind: 'five_hour', percentUsed: 0, resetsAt: '2026-10-08T05:00:00Z' },
        { kind: 'seven_day', percentUsed: 6, resetsAt: '2026-10-14T05:00:00Z' },
      ],
    },
    models: { byModel: { fable: { tokens: 416_000, usd: 1.47 }, haiku: { tokens: 190_000, usd: 0.03 } }, usdSeen: 1.5 },
    now: Date.parse('2026-10-08T00:11:00Z'),
  })
  const narrow = { ...BAND, props: { ...BAND.props, bodyColumns: 70 } }
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...narrow })
  expect(await ui.find({ type: 'Text', text: /87k\/1M/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^5h $/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^7j $/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /fable/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /tour-maritime/ })).toBeUndefined()
  await ui.unmount()

  // 140 colonnes (mesurées en cellules, ▰▱⚙│↻ comptés double) : tout tient sauf les noms d'agents
  const wide = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...BAND, props: { ...BAND.props, bodyColumns: 140 } })
  expect(await wide.find({ type: 'Text', text: /fable 416k haiku 190k/ })).toBeDefined()
  expect(await wide.find({ type: 'Text', text: /↻ 4 h 49/ })).toBeDefined()
  expect(await wide.find({ type: 'Text', text: /⚙ 1 agent/ })).toBeDefined()
  expect(await wide.find({ type: 'Text', text: /tour-maritime/ })).toBeUndefined()
  await wide.unmount()

  // 115 colonnes (cas de la capture du 08-10) : les modèles (27 cellules) ne tiennent pas, mais les heures de
  // remise à zéro et le compteur d'agents, plus petits, restent
  const mid = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...BAND, props: { ...BAND.props, bodyColumns: 115 } })
  expect(await mid.find({ type: 'Text', text: /fable/ })).toBeUndefined()
  expect(await mid.find({ type: 'Text', text: /↻ 4 h 49/ })).toBeDefined()
  expect(await mid.find({ type: 'Text', text: /↻ 6 j 4 h/ })).toBeDefined()
  expect(await mid.find({ type: 'Text', text: /⚙ 1 agent/ })).toBeDefined()
  await mid.unmount()

  const huge = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...BAND, props: { ...BAND.props, bodyColumns: 200 } })
  expect(await huge.find({ type: 'Text', text: /↻ 4 h 49/ })).toBeDefined()
  expect(await huge.find({ type: 'Text', text: /tour-maritime/ })).toBeDefined()
  await huge.unmount()
})

test('fit coupe avec trois points ASCII, sans dépasser la largeur', () => {
  expect(fit('abcdefghij', 10)).toBe('abcdefghij')
  expect(fit('abcdefghij', 8)).toBe('abcde...')
  expect(fit('abcdefghij', 3)).toBe('...')
  expect(fit('abcdefghij', 2)).toBe('')
})

test('la première ligne n\'emploie que de l\'ASCII et les symboles que cells() sait compter (▰▱⚙│↻)', async ($, on) => {
  seed(on, {
    ...EMPTY,
    agents: { running: 2, names: ['un-nom-d-agent-tres-long', 'un-autre-nom-d-agent-tres-long', 'et-encore-un-troisieme'] },
    usage: {
      percent: undefined,
      tokens: undefined,
      window: undefined,
      usd: 1.31,
      limits: [
        { kind: 'five_hour', percentUsed: undefined, resetsAt: '2026-10-08T05:00:00Z' },
        { kind: 'seven_day', percentUsed: 6, resetsAt: '2026-10-14T05:00:00Z' },
        { kind: 'spend_limit', percentUsed: 12, resetsAt: '2026-10-14T05:00:00Z' },
      ],
    },
    models: {
      byModel: {
        'un-modele-au-nom-tres-long-1': { tokens: 416_000, usd: 1.47 },
        'un-modele-au-nom-tres-long-2': { tokens: 190_000, usd: 0.03 },
      },
      usdSeen: 1.5,
    },
    now: Date.parse('2026-10-08T00:11:00Z'),
  })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', ...BAND, props: { ...BAND.props, bodyColumns: 400 } })
  expect(await ui.find({ type: 'Text', text: /↻ \d/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\.\.\./ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /EUR/ })).toBeDefined()
  // la ligne « puis-je fermer ? » (L802) est une ligne à elle, sous la première : elle n'entre pas dans la mesure de la première ligne
  const outside = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '').filter(t => !/^(▶ tourne encore|✓ rien ne tourne)/.test(t))
  expect(outside.filter(t => /[^\x00-\x7f▰▱⚙│↻]/.test(t))).toEqual([])
  await ui.unmount()
})

test('une commande d\'arrière-plan démarre par Bash (run_in_background ou mise en arrière-plan) ou Monitor, sous-agents compris', () => {
  expect(startedCommand('Bash', { backgroundTaskId: 'b1' })).toBe('b1')
  expect(startedCommand('Bash', { stdout: '', interrupted: false })).toBeNull()
  expect(startedCommand('Bash', { backgroundTaskId: 'b2', backgroundEndsWithFinalResponse: true })).toBeNull()
  expect(startedCommand('Monitor', { taskId: 'm1', timeoutMs: 300_000 })).toBe('m1')
  expect(startedCommand('Read', { taskId: 'x' })).toBeNull()
  expect(startedCommand('Bash', null)).toBeNull()
})

test('une commande d\'arrière-plan finit par sa notification', () => {
  const note = (id: string, status: string) =>
    `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>t</tool-use-id>\n<status>${status}</status>\n<summary>Background command "x" ${status}</summary>\n</task-notification>`
  expect(endedTask(note('b1', 'completed'))).toBe('b1')
  expect(endedTask(note('b1', 'failed'))).toBe('b1')
  expect(endedTask(note('b1', 'killed'))).toBe('b1')
  // l'événement d'un Monitor qui tourne encore n'est pas une fin
  expect(endedTask('<task-notification>\n<task-id>m1</task-id>\n<event>ligne</event>\n</task-notification>')).toBeNull()
  expect(endedTask(note('b1', 'running'))).toBeNull()
  expect(endedTask('bonjour')).toBeNull()
})

test('les commandes en cours ne comptent chaque tâche qu\'une fois et la perdent à sa fin', () => {
  let ids: string[] = []
  ids = trackCommand(ids, 'b1', true)
  ids = trackCommand(ids, 'b1', true)
  ids = trackCommand(ids, 'm1', true)
  expect(ids).toEqual(['b1', 'm1'])
  ids = trackCommand(ids, 'b1', false)
  expect(ids).toEqual(['m1'])
  expect(trackCommand(ids, 'inconnue', false)).toEqual(['m1'])
})

test('la bande compte les commandes d\'arrière-plan à côté des agents', async ($, on) => {
  seed(on, {
    ...EMPTY,
    agents: { running: 1, names: ['tour'] },
    commands: ['b1', 'm1'],
    commandInfo: { b1: { tool: 'Bash', label: 'x', since: 0 }, m1: { tool: 'Monitor', label: 'y', since: 0 } },
    usage: { percent: 42, tokens: 84_000, window: 200_000, limits: [] },
    now: 0,
  })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...BAND })
    expect(await ui.find({ type: 'Text', text: /⚙ 1 agent/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /2 cmd/ })).toBeDefined()
    await ui.unmount()
  }
})

test('sans commande en cours, la bande n\'affiche pas « cmd »', async ($, on) => {
  seed(on, { ...EMPTY, commands: [], usage: { percent: 42, window: 200_000, limits: [] }, now: 0 })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /42 %/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /cmd/ })).toBeUndefined()
  await ui.unmount()
})

test('une commande seule, sans agent, s\'affiche quand même', async ($, on) => {
  seed(on, { ...EMPTY, commands: ['b1'], commandInfo: { b1: { tool: 'Bash', label: 'x', since: 0 } }, usage: { percent: 42, window: 200_000, limits: [] }, now: 0 })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /^1 cmd$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /agent/ })).toBeUndefined()
  await ui.unmount()
})

test('TaskStop retire la tâche arrêtée, lue dans task_id du résultat', () => {
  expect(stoppedTask('TaskStop', { message: 'Successfully stopped task: b1', task_id: 'b1', task_type: 'local_bash' })).toBe('b1')
  expect(stoppedTask('TaskStop', { taskId: 'b1' })).toBeNull()
  expect(stoppedTask('TaskStop', { task_id: 7 })).toBeNull()
  expect(stoppedTask('TaskStop', null)).toBeNull()
  expect(stoppedTask('Bash', { task_id: 'b1' })).toBeNull()
})

test('seule une notification de tâche (origin.kind) peut terminer une commande', () => {
  const text = '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>'
  expect(notifiedEnd({ kind: 'task-notification' }, text)).toBe('b1')
  expect(notifiedEnd({ kind: 'user' }, text)).toBeNull()
  expect(notifiedEnd(undefined, text)).toBeNull()
})

/**
 * Branche l'état du mod en mémoire (`state.get` relit, `state.set` écrit en versionnant) et répond à `tool.call` par
 * le résultat que le test pose dans `answer` : les événements passent par les hooks du mod, le test lit ce qu'il a écrit.
 */
const wired = (on: On) => {
  const store = new Map<string, { value: unknown; version: number }>()
  const answer: { current: Record<string, unknown> } = { current: {} }
  /** Retient la PROCHAINE écriture de `commands` jusqu'à ce que la promesse posée là se résolve (rejouer un entrelacement). */
  const holdNextCommandsWrite: { current: Promise<void> | undefined } = { current: undefined }
  on('state.get', (_$, e) => ({ value: store.get(e.key) ?? { value: undefined, version: 0 } }) as never)
  on('state.set', async (_$, e) => {
    if (e.key === 'commands' && holdNextCommandsWrite.current) {
      const gate = holdNextCommandsWrite.current
      holdNextCommandsWrite.current = undefined
      await gate
    }
    const version = (store.get(e.key)?.version ?? 0) + 1
    store.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } } as never
  })
  on('tool.call', () => answer.current as never)
  on('prompt.submit', (_$, e) => ({ text: e.text }) as never)
  return { answer, holdNextCommandsWrite, state: (key: string) => store.get(key)?.value, commands: () => store.get('commands')?.value ?? [], owners: () => store.get('commandOwners')?.value ?? {}, info: () => store.get('commandInfo')?.value ?? {} }
}

const NOTIFICATION = (id: string) =>
  `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n<summary>Background command "x" completed</summary>\n</task-notification>`

test('un Bash lancé en arrière-plan entre dans les commandes, par le hook tool.call', async ($, on) => {
  const hud = wired(on)
  hud.answer.current = { result: { backgroundTaskId: 'b1' } }
  await $.tool.call({ tool: 'Bash', command: 'sleep 60', run_in_background: true } as never)
  expect(hud.commands()).toEqual(['b1'])
  hud.answer.current = { result: { taskId: 'm1' } }
  await $.tool.call({ tool: 'Monitor', command: 'tail -f x' } as never)
  expect(hud.commands()).toEqual(['b1', 'm1'])
})

test('un résultat en erreur ou un Bash au premier plan n\'ajoute rien', async ($, on) => {
  const hud = wired(on)
  hud.answer.current = { isError: true, result: { backgroundTaskId: 'b1' } }
  await $.tool.call({ tool: 'Bash', command: 'sleep 60', run_in_background: true } as never)
  expect(hud.commands()).toEqual([])
  hud.answer.current = { result: { stdout: 'ok', interrupted: false } }
  await $.tool.call({ tool: 'Bash', command: 'ls' } as never)
  expect(hud.commands()).toEqual([])
})

test('TaskStop retire la tâche arrêtée, par le hook tool.call', async ($, on) => {
  const hud = wired(on)
  hud.answer.current = { result: { backgroundTaskId: 'b1' } }
  await $.tool.call({ tool: 'Bash', run_in_background: true } as never)
  hud.answer.current = { result: { backgroundTaskId: 'b2' } }
  await $.tool.call({ tool: 'Bash', run_in_background: true } as never)
  expect(hud.commands()).toEqual(['b1', 'b2'])
  hud.answer.current = { result: { message: 'Successfully stopped task: b1', task_id: 'b1', task_type: 'local_bash' } }
  await $.tool.call({ tool: 'TaskStop', task_id: 'b1' } as never)
  expect(hud.commands()).toEqual(['b2'])
})

test('la notification de fin retire la commande, un prompt tapé n\'en retire aucune', async ($, on) => {
  const hud = wired(on)
  hud.answer.current = { result: { backgroundTaskId: 'b1' } }
  await $.tool.call({ tool: 'Bash', run_in_background: true } as never)
  // même texte, mais écrit par l'utilisateur : ne termine rien
  await $.prompt.submit({ origin: { kind: 'composer' }, text: NOTIFICATION('b1') } as never)
  expect(hud.commands()).toEqual(['b1'])
  await $.prompt.submit({ origin: { kind: 'task-notification' }, text: NOTIFICATION('b1') } as never)
  expect(hud.commands()).toEqual([])
})

test('tool.call et prompt.submit portent un .catch à l\'enregistrement (claude plugin validate), qui laisse la chaîne continuer', async () => {
  const caught: Record<string, unknown> = {}
  const fake = ((name: string) => ({
    catch: (handler: unknown) => {
      caught[name] = handler
    },
  })) as unknown as On
  register(fake, {} as never)
  expect(Object.keys(caught).sort()).toEqual(['prompt.submit', 'tool.call'])
  for (const name of Object.keys(caught)) {
    const handler = caught[name] as (...a: unknown[]) => unknown
    const next = Object.assign(async (e: unknown) => ({ passed: e }), { called: false, error: new Error('x') })
    expect(await handler({}, { text: 't' }, next)).toEqual({ passed: { text: 't' } })
  }
})

test('l’expiration d’un Monitor finit sa tâche, un événement ordinaire non', () => {
  const expired = '<task-notification>\n<task-id>m1</task-id>\n<summary>Monitor event: "x"</summary>\n<event>[Monitor expired after 30m with 16 events delivered. Re-arm it if you still need the watch.]</event>\n</task-notification>'
  expect(endedTask(expired)).toBe('m1')
  expect(endedTask('<task-notification>\n<task-id>m1</task-id>\n<event>Monitor expired ? non : une ligne du journal</event>\n</task-notification>')).toBeNull()
})

test('une tâche finie emporte les commandes de son sous-agent', () => {
  const owners = { b2: 'a1', m2: 'a1', b3: 'a2' }
  expect(endedCommands(['b1', 'b2', 'm2', 'b3'], owners, 'a1')).toEqual(['b1', 'b3'])
  expect(endedCommands(['b1', 'b2', 'm2', 'b3'], owners, 'b2')).toEqual(['b1', 'm2', 'b3'])
  expect(endedCommands(['b1'], {}, 'inconnue')).toEqual(['b1'])
  expect(withoutIds(owners, ['b2', 'm2'])).toEqual({ b3: 'a2' })
  expect(withoutIds({ b2: 1, b9: 2 }, ['b2', 'zz'])).toEqual({ b9: 2 })
})

test('les commandes d’un sous-agent sortent du compte quand il finit, par les hooks', async ($, on) => {
  const hud = wired(on)
  hud.answer.current = { result: { backgroundTaskId: 'b1' } }
  await $.tool.call({ tool: 'Bash', run_in_background: true } as never)
  hud.answer.current = { result: { backgroundTaskId: 'b2' } }
  await $.tool.call({ tool: 'Bash', run_in_background: true, agentId: 'a1' } as never)
  hud.answer.current = { result: { taskId: 'm1' } }
  await $.tool.call({ tool: 'Monitor', command: 'tail -f x' } as never)
  expect(hud.commands()).toEqual(['b1', 'b2', 'm1'])
  expect(hud.owners()).toEqual({ b2: 'a1' })
  // fin du sous-agent a1 : b2 part avec lui, b1 et m1 restent
  await $.prompt.submit({ text: NOTIFICATION('a1'), origin: { kind: 'task-notification' } } as never)
  expect(hud.commands()).toEqual(['b1', 'm1'])
  expect(hud.owners()).toEqual({})
  // expiration du Monitor m1
  await $.prompt.submit({ text: '<task-notification>\n<task-id>m1</task-id>\n<event>[Monitor expired after 30m with 2 events delivered. Re-arm it if you still need the watch.]</event>\n</task-notification>', origin: { kind: 'task-notification' } } as never)
  expect(hud.commands()).toEqual(['b1'])
})

test('session.start repart sans commande ni propriétaire (session neuve ou rechargement du mod)', async ($, on) => {
  const hud = wired(on)
  mock.clock(on)
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  hud.answer.current = { result: { backgroundTaskId: 'b1' } }
  await $.tool.call({ tool: 'Bash', run_in_background: true, agentId: 'a1' } as never)
  expect(hud.commands()).toEqual(['b1'])
  expect(hud.owners()).toEqual({ b1: 'a1' })
  await $.session.start({ cwd: '/x', surface: 'terminal', isInteractive: true } as never)
  expect(hud.commands()).toEqual([])
  expect(hud.owners()).toEqual({})
  // le premier rafraîchissement du hook est lancé sans être attendu (`void refresh()`) : le laisser se poser avant la fin du test
  await new Promise<void>(resolve => setTimeout(() => resolve(), 50))
})

// ── L142 : dire clairement l'état ──────────────────────────────────────────────────────────────────────────────

test('une commande se nomme par sa description, sinon sa commande, sur une ligne courte', () => {
  expect(commandLabel('Bash', { command: 'sleep 60', description: 'Attendre la CI' })).toBe('Attendre la CI')
  expect(commandLabel('Bash', { command: 'sleep 60\nls' })).toBe('sleep 60 ls')
  expect(commandLabel('Monitor', { command: 'tail -f x', description: 'suivre x' })).toBe('suivre x')
  expect(commandLabel('Bash', { command: 'x'.repeat(100) })).toBe(`${'x'.repeat(47)}...`)
  expect(commandLabel('Bash', undefined)).toBe('')
})

test('une commande sans fin vue depuis une heure, ou sans fiche, ne compte plus comme en cours', () => {
  const at = 10 * 3_600_000
  const info = {
    fresh: { tool: 'Bash', label: 'a', since: at - 5 * 60_000 },
    old: { tool: 'Monitor', label: 'b', since: at - 61 * 60_000 },
  }
  expect(splitCommands(['fresh', 'old', 'inconnue'], info, at)).toEqual({ live: ['fresh'], stale: ['old', 'inconnue'] })
  expect(splitCommands([], {}, at)).toEqual({ live: [], stale: [] })
})

test('/hud cmd liste chaque commande comptée avec son origine et son âge', () => {
  const at = 10 * 3_600_000
  const info = {
    b1: { tool: 'Bash', label: 'deliver', since: at - 3 * 60_000 },
    m1: { tool: 'Monitor', label: 'suivre la CI', since: at - 70 * 60_000 },
    b2: { tool: 'Bash', label: 'tests', since: at - 42_000 },
  }
  expect(commandsText(['b1', 'm1', 'b2', 'x9'], info, { b2: 'a1' }, at)).toEqual([
    '4 commandes comptées, 2 sans fin vue (plus d\'une heure, moniteur passé son délai, ou sans fiche : non comptée en cours) :',
    '  b1  Bash     session     3 min    deliver',
    '  m1  Monitor  session     1 h 10   suivre la CI  (sans fin vue)',
    '  b2  Bash     agent a1    42 s     tests',
    '  x9  ?        session     -        (sans fin vue)',
  ].join('\n'))
  expect(commandsText([], {}, {}, at)).toBe('Aucune commande d\'arrière-plan comptée.')
})

test('un sous-agent terminé ou disparu de la liste emporte ses commandes, un sous-agent vivant non', () => {
  const owners = { b1: 'a1', b2: 'a2', b3: 'a3' }
  const agents = [
    { id: 'a1', status: 'completed' },
    { id: 'a2', status: 'running' },
  ]
  expect(endedOwners(owners, agents)).toEqual(['a1', 'a3'])
  expect(endedOwners({}, agents)).toEqual([])
})

test('TaskStop retire la tâche même quand son résultat ne la nomme pas : repli sur task_id / shell_id de l\'appel', () => {
  expect(stoppedTask('TaskStop', { message: 'ok' }, { task_id: 'b7' })).toBe('b7')
  expect(stoppedTask('TaskStop', { message: 'ok' }, { shell_id: 'b8' })).toBe('b8')
  expect(stoppedTask('TaskStop', { task_id: 'b1' }, { task_id: 'b7' })).toBe('b1')
  expect(stoppedTask('TaskStop', { message: 'ok' }, {})).toBeNull()
})

test('la bande compte les commandes fraîches en orange et écrit « N cmd sans fin vue » en gris, après « N cmd »', async ($, on) => {
  const at = 10 * 3_600_000
  seed(on, {
    ...EMPTY,
    commands: ['b1', 'm1'],
    commandInfo: { b1: { tool: 'Bash', label: 'x', since: at - 60_000 }, m1: { tool: 'Monitor', label: 'y', since: at - 2 * 3_600_000 } },
    usage: { percent: 42, window: 200_000, limits: [] },
    now: at,
  })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /^1 cmd$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^1 cmd sans fin vue$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^1 sans fin vue$/ })).toBeUndefined()
  // l'ordre : « N cmd » d'abord, puis « N cmd sans fin vue »
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
  expect(texts.indexOf('1 cmd')).toBeGreaterThanOrEqual(0)
  expect(texts.indexOf('1 cmd sans fin vue')).toBeGreaterThan(texts.indexOf('1 cmd'))
  await ui.unmount()
})

test('Bash et Monitor enregistrent leur étiquette et leur origine, et la fin les efface', async ($, on) => {
  const hud = wired(on)
  mock.clock(on)
  hud.answer.current = { result: { backgroundTaskId: 'b1' } }
  await $.tool.call({ tool: 'Bash', command: 'sleep 60', description: 'attendre' } as never)
  hud.answer.current = { result: { taskId: 'm1' } }
  await $.tool.call({ tool: 'Monitor', command: 'tail -f x', agentId: 'a1' } as never)
  const info = hud.info() as Record<string, { tool: string; label: string; since: number }>
  expect(Object.keys(info)).toEqual(['b1', 'm1'])
  expect(info.b1).toMatchObject({ tool: 'Bash', label: 'attendre' })
  expect(info.m1).toMatchObject({ tool: 'Monitor', label: 'tail -f x' })
  await $.prompt.submit({ text: NOTIFICATION('b1'), origin: { kind: 'task-notification' } } as never)
  expect(Object.keys(hud.info())).toEqual(['m1'])
  await $.prompt.submit({ text: NOTIFICATION('a1'), origin: { kind: 'task-notification' } } as never)
  expect(hud.commands()).toEqual([])
  expect(hud.info()).toEqual({})
})

test('/hud cmd répond la liste des commandes comptées, /hud bascule la bande', async ($, on) => {
  const hud = wired(on)
  mock.clock(on)
  hud.answer.current = { result: { backgroundTaskId: 'b1' } }
  await $.tool.call({ tool: 'Bash', command: 'sleep 60', description: 'attendre' } as never)
  const listed = await $.command.run({ command: 'hud', args: 'cmd' } as never)
  expect(listed.text).toMatch(/1 commande comptée :\n {2}b1 {2}Bash {5}session .*attendre/)
  const toggled = await $.command.run({ command: 'hud', args: '' } as never)
  expect(toggled.text).toMatch(/masquée/)
})

// ── L142 : le filet « sous-agent fini ou disparu » de `refresh`, par les hooks ─────────────────────────────────

/** Laisse se poser le rafraîchissement : la minuterie le lance sans l'attendre. */
const settle = () => new Promise<void>(resolve => setTimeout(() => resolve(), 50))

/**
 * Monte le mod comme une session : `session.start` (qui lance la minuterie du rafraîchissement), un `$.agent.list()` que
 * le test pilote (`agentList` : la liste, ou une fonction qui échoue) et un collecteur qui échoue tout de suite. Rafraîchir
 * = avancer l'horloge d'un pas de minuterie.
 */
const mounted = async (
  $: Parameters<TestBody>[0],
  on: On,
  agentList: { current: () => unknown },
  collector: { current: Promise<void> | undefined } = { current: undefined },
) => {
  const hud = wired(on)
  const clock = mock.clock(on)
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => agentList.current() as never)
  on('process.run', async () => {
    await collector.current
    return { value: { exitCode: 1, stdout: '', stderr: 'absent' } } as never
  })
  await $.session.start({ cwd: '/x', surface: 'terminal', isInteractive: true } as never)
  await settle()
  const refresh = async () => {
    await clock.advance(5_000)
    await settle()
  }
  return { hud, refresh, clock }
}

test('un sous-agent terminé emporte ses commandes au rafraîchissement, un sous-agent vivant garde les siennes', async ($, on) => {
  const agentList = { current: (): unknown => ({ value: [] }) }
  const { hud, refresh } = await mounted($, on, agentList)
  hud.answer.current = { result: { backgroundTaskId: 'b1' } }
  await $.tool.call({ tool: 'Bash', run_in_background: true } as never)
  hud.answer.current = { result: { backgroundTaskId: 'b2' } }
  await $.tool.call({ tool: 'Bash', run_in_background: true, agentId: 'a1' } as never)
  hud.answer.current = { result: { backgroundTaskId: 'b3' } }
  await $.tool.call({ tool: 'Bash', run_in_background: true, agentId: 'a2' } as never)
  expect(hud.commands()).toEqual(['b1', 'b2', 'b3'])
  agentList.current = () => ({
    value: [
      { id: 'a1', status: 'completed', description: 'x', type: 'general-purpose' },
      { id: 'a2', status: 'running', description: 'y', type: 'general-purpose' },
    ],
  })
  await refresh()
  expect(hud.commands()).toEqual(['b1', 'b3'])
  expect(hud.owners()).toEqual({ b3: 'a2' })
  expect(Object.keys(hud.info())).toEqual(['b1', 'b3'])
})

test('L802 — le compteur d’agents compte ceux qui travaillent ou sont retenus (running, pending, waiting) : un agent au repos (idle) ou fini ne retient pas la fermeture', async ($, on) => {
  // AgentStatus du SDK : `waiting` = retenu (sa commande de fond, l'approbation d'un plan, un appel Agent imbriqué) ; `idle` = au repos, il attend un message
  const agentList = {
    current: (): unknown => ({
      value: [
        { id: 'a1', status: 'running', name: 'livreur', type: 'cadence:livreur' },
        { id: 'a2', status: 'pending', type: 'cadence:qa-reviewer' },
        { id: 'a3', status: 'waiting', name: 'revue-L800', type: 'cadence:code-reviewer' },
        { id: 'a5', status: 'idle', name: 'au-repos', type: 'general-purpose' },
        { id: 'a4', status: 'completed', name: 'fini', type: 'general-purpose' },
      ],
    }),
  }
  const { hud, refresh } = await mounted($, on, agentList)
  await refresh()
  expect(hud.state('agents')).toEqual({ running: 3, names: ['livreur', 'cadence:qa-reviewer', 'revue-L800'] })
})

test('L802 — un seul sous-agent retenu (waiting, sans commande vue) suffit : la bande ne dit jamais « rien ne tourne »', async ($, on) => {
  const agentList = { current: (): unknown => ({ value: [{ id: 'a3', status: 'waiting', name: 'plan-L800', type: 'Plan' }] }) }
  const { hud, refresh } = await mounted($, on, agentList)
  await refresh()
  expect(hud.state('agents')).toEqual({ running: 1, names: ['plan-L800'] })
  agentList.current = () => ({ value: [{ id: 'a3', status: 'idle', name: 'plan-L800', type: 'Plan' }] })
  await refresh()
  expect(hud.state('agents')).toEqual({ running: 0, names: [] })
})

test('si $.agent.list() échoue, le rafraîchissement ne retire aucune commande (une liste vide ne dit pas que tous les sous-agents ont fini)', async ($, on) => {
  const agentList = { current: (): unknown => ({ value: [] }) }
  const { hud, refresh } = await mounted($, on, agentList)
  hud.answer.current = { result: { backgroundTaskId: 'b2' } }
  await $.tool.call({ tool: 'Bash', run_in_background: true, agentId: 'a1' } as never)
  agentList.current = () => ({ deny: 'liste indisponible' })
  await refresh()
  expect(hud.commands()).toEqual(['b2'])
  expect(hud.owners()).toEqual({ b2: 'a1' })
  // la liste revient, sans a1 : le filet joue alors
  agentList.current = () => ({ value: [] })
  await refresh()
  expect(hud.commands()).toEqual([])
})

test('une commande comptée sans fiche est « sans fin vue » dans la bande, jamais « en cours » pour toujours', async ($, on) => {
  seed(on, { ...EMPTY, commands: ['b9'], commandInfo: {}, usage: { percent: 42, window: 200_000, limits: [] }, now: 10 * 3_600_000 })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /^1 cmd$/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^1 cmd sans fin vue$/ })).toBeDefined()
  await ui.unmount()
})

test('un sous-agent lancé pendant l\'attente du collecteur garde sa première commande (course owners / liste des agents)', async ($, on) => {
  const agentList = { current: (): unknown => ({ value: [] }) }
  const collector: { current: Promise<void> | undefined } = { current: undefined }
  const { hud, clock } = await mounted($, on, agentList, collector)
  // le collecteur python (jusqu'à 4 s) est retenu : le rafraîchissement attend, comme sur la machine lente
  let releaseCollector: () => void = () => undefined
  collector.current = new Promise<void>(resolve => {
    releaseCollector = resolve
  })
  await clock.advance(5_000)
  await settle()
  // le rafraîchissement a lu ce qu'il lit avant le collecteur et attend ; pendant l'attente : le sous-agent a2 naît, sa commande b9 est inscrite (propriétaire, fiche) mais pas encore comptée
  agentList.current = () => ({ value: [{ id: 'a2', status: 'running', description: 'y', type: 'general-purpose' }] })
  let releaseWrite: () => void = () => undefined
  hud.holdNextCommandsWrite.current = new Promise<void>(resolve => {
    releaseWrite = resolve
  })
  hud.answer.current = { result: { backgroundTaskId: 'b9' } }
  const called = $.tool.call({ tool: 'Bash', run_in_background: true, description: 'z', agentId: 'a2' } as never)
  await settle()
  expect(hud.owners()).toEqual({ b9: 'a2' })
  releaseCollector()
  await settle()
  releaseWrite()
  await called
  expect(hud.commands()).toEqual(['b9'])
  expect(hud.owners()).toEqual({ b9: 'a2' })
  expect(Object.keys(hud.info())).toEqual(['b9'])
})

test('une fin qui tombe entre le propriétaire et la fiche d\'une commande qui naît ne l\'efface pas (entrelacement tool.call / fin)', async ($, on) => {
  const hud = wired(on)
  // l'horloge est retenue : le tool.call de b9 (sous-agent a2) a écrit le propriétaire et attend la fiche, b9 n'est pas encore compté
  let releaseClock: () => void = () => undefined
  const gate = new Promise<void>(resolve => {
    releaseClock = resolve
  })
  let held = false
  on('clock.now', async () => {
    if (!held && Object.keys(hud.owners()).length > 0) {
      held = true
      await gate
    }
    return { value: 1_000 } as never
  })
  hud.answer.current = { result: { backgroundTaskId: 'b1' } }
  await $.tool.call({ tool: 'Bash', run_in_background: true } as never)
  expect(hud.commands()).toEqual(['b1'])
  hud.answer.current = { result: { backgroundTaskId: 'b9' } }
  const called = $.tool.call({ tool: 'Bash', run_in_background: true, description: 'z', agentId: 'a2' } as never)
  await settle()
  expect(hud.owners()).toEqual({ b9: 'a2' })
  // fin de b1 dans la fenêtre
  await $.prompt.submit({ text: NOTIFICATION('b1'), origin: { kind: 'task-notification' } } as never)
  expect(hud.commands()).toEqual([])
  expect(hud.owners()).toEqual({ b9: 'a2' })
  releaseClock()
  await called
  expect(hud.commands()).toEqual(['b9'])
  expect(hud.owners()).toEqual({ b9: 'a2' })
  expect(Object.keys(hud.info())).toEqual(['b9'])
  // sa propre fin, ensuite, l'efface bien
  await $.prompt.submit({ text: NOTIFICATION('a2'), origin: { kind: 'task-notification' } } as never)
  expect(hud.commands()).toEqual([])
  expect(hud.owners()).toEqual({})
  expect(hud.info()).toEqual({})
})

test('R16 — argument inconnu : la réponse cite lots (/hud avec un argument inconnu répond « argument inconnu » sans basculer la bande)', async ($, on) => {
  wired(on)
  mock.clock(on)
  for (const args of ['cmds', 'list', 'CMD']) {
    const unknown = await $.command.run({ command: 'hud', args } as never)
    expect(unknown.text).toBe(`argument inconnu : ${args} (attendu : cmd, lots, machines, panneau)`)
  }
  // rien n'a basculé : le premier « /hud » nu masque la bande, le second la réaffiche
  expect((await $.command.run({ command: 'hud', args: '' } as never)).text).toMatch(/masquée/)
  expect((await $.command.run({ command: 'hud', args: '  ' } as never)).text).toMatch(/affichée/)
})

test('les arguments de l\'outil sont à plat sur l\'événement tool.call : la fiche prend sa description, et TaskStop retire la tâche que son résultat ne nomme pas', async ($, on) => {
  const hud = wired(on)
  mock.clock(on)
  hud.answer.current = { result: { backgroundTaskId: 'b1' } }
  await $.tool.call({ tool: 'Bash', command: 'sleep 60', description: 'attendre la CI', run_in_background: true } as never)
  hud.answer.current = { result: { taskId: 'm1' } }
  await $.tool.call({ tool: 'Monitor', command: 'tail -f x' } as never)
  const info = hud.info() as Record<string, { label: string }>
  expect(info.b1?.label).toBe('attendre la CI')
  expect(info.m1?.label).toBe('tail -f x')
  hud.answer.current = { result: { message: 'stopped' } }
  await $.tool.call({ tool: 'TaskStop', task_id: 'b1' } as never)
  expect(hud.commands()).toEqual(['m1'])
  await $.tool.call({ tool: 'TaskStop', shell_id: 'm1' } as never)
  expect(hud.commands()).toEqual([])
})

test('la bande publie le contexte de la session pour `cadence session context` (L148)', async ($, on) => {
  const agentList = { current: (): unknown => ({ value: [] }) }
  const runs: string[][] = []
  wired(on)
  const clock = mock.clock(on)
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => agentList.current() as never)
  on('session.usage', () => ({ value: { context: { percent: 61, tokens: 122_000, window: 200_000 }, rateLimits: [] } }) as never)
  on('session.id', () => ({ value: 'lead-1' }) as never)
  on('process.run', async (_$, e) => {
    runs.push((e as unknown as { argv: string[] }).argv)
    return { value: { exitCode: 1, stdout: '', stderr: 'absent' } } as never
  })
  await $.session.start({ cwd: '/x', surface: 'terminal', isInteractive: true } as never)
  await settle()
  await clock.advance(5_000)
  await settle()
  const published = runs.find(a => a.some(x => x.includes('hud-context')))
  expect(published).toBeDefined()
  const body = JSON.parse(published![published!.length - 1]!)
  expect(body).toMatchObject({ session: 'lead-1', cwd: '/x', percent: 61, tokens: 122_000, window: 200_000 })
  expect(typeof body.at).toBe('number')
})

test('la fiche publiée pour `cadence session context` porte le cwd de session.start, pas le dossier de lancement résolu (L154)', async ($, on) => {
  const agentList = { current: (): unknown => ({ value: [] }) }
  const runs: string[][] = []
  wired(on)
  const clock = mock.clock(on)
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => agentList.current() as never)
  on('session.usage', () => ({ value: { context: { percent: 61, tokens: 122_000, window: 200_000 }, rateLimits: [] } }) as never)
  on('session.id', () => ({ value: 'lead-2' }) as never)
  on('process.run', async (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    runs.push(argv)
    // le résolveur répond un ancêtre : le dossier de lancement du tableau est /w, la session a démarré dans /w/ol
    if (argv.includes(LAUNCH_FOLDER)) return { value: { exitCode: 0, stdout: '/w\n', stderr: '' } } as never
    return { value: { exitCode: 1, stdout: '', stderr: 'absent' } } as never
  })
  await $.session.start({ cwd: '/w/ol', surface: 'terminal', isInteractive: true } as never)
  await settle()
  await clock.advance(5_000)
  await settle()
  const published = runs.find(a => a.some(x => x.includes('hud-context')))
  expect(published).toBeDefined()
  expect(JSON.parse(published![published!.length - 1]!)).toMatchObject({ session: 'lead-2', cwd: '/w/ol' })
})

test('la bande publie la jauge hebdo pour `cadence lead tour` (L700) ; sans limite 7 j, rien', async ($, on) => {
  const runs: string[][] = []
  const limits = { current: [{ kind: 'five_hour', percentUsed: 10, resetsAt: '2026-11-11T20:00:00Z' }, { kind: 'seven_day', percentUsed: 83, resetsAt: '2026-11-13T08:00:00Z' }] as unknown[] }
  wired(on)
  const clock = mock.clock(on)
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('session.usage', () => ({ value: { context: { percent: 61, tokens: 122_000, window: 200_000 }, rateLimits: limits.current } }) as never)
  on('session.id', () => ({ value: 'lead-3' }) as never)
  on('process.run', async (_$, e) => {
    runs.push((e as unknown as { argv: string[] }).argv)
    return { value: { exitCode: 1, stdout: '', stderr: 'absent' } } as never
  })
  await $.session.start({ cwd: '/x', surface: 'terminal', isInteractive: true } as never)
  await settle()
  await clock.advance(5_000)
  await settle()
  const published = runs.filter(a => a.some(x => x.includes('hud-quota.json')))
  expect(published.length).toBeGreaterThan(0)
  const body = JSON.parse(published[published.length - 1]![published[published.length - 1]!.length - 1]!)
  expect(body).toMatchObject({ window: 'seven_day', percent: 83, resetsAt: '2026-11-13T08:00:00Z' }) // L1064 : la fenêtre est écrite, pas devinée
  expect(typeof body.at).toBe('number')
  limits.current = [{ kind: 'five_hour', percentUsed: 10 }]
  runs.length = 0
  await clock.advance(5_000)
  await settle()
  expect(runs.filter(a => a.some(x => x.includes('hud-quota.json')))).toEqual([])
})

// ── L149 : avancement des plans par projet ────────────────────────────────────────────────────────────────────

const TOUR = [
  { project: 'ol', doing: [], drift: [], notes: [], next: null, repo: [], progress: { done: 39, doing: 0, todo: 39, added7: 3 } },
  { project: 'cadence', doing: [{ id: 'L149' }], drift: [], notes: [], next: null, repo: [], progress: { done: 10, doing: 2, todo: 8, added7: 0 } },
  { project: 'fini', doing: [], drift: [], notes: [], next: null, repo: [], progress: { done: 5, doing: 0, todo: 0, added7: 0 } },
  { project: 'cassé', error: 'plan illisible', doing: [], drift: [], notes: [], next: null, repo: [] },
]

test('la barre de projet compte les lots faits sur dix cases, au moins une case pleine dès le premier lot fait', () => {
  expect(progressBar(39, 78)).toBe('▮▮▮▮▮▯▯▯▯▯')
  expect(progressBar(0, 78)).toBe('▯▯▯▯▯▯▯▯▯▯')
  expect(progressBar(78, 78)).toBe('▮▮▮▮▮▮▮▮▮▮')
  expect(progressBar(1, 200)).toBe('▮▯▯▯▯▯▯▯▯▯')
  expect(progressBar(199, 200)).toBe('▮▮▮▮▮▮▮▮▮▯')
  expect(progressBar(0, 0)).toBe('▯▯▯▯▯▯▯▯▯▯')
})

test('la couleur de la barre d’un projet suit le taux de faits : rouge < 33 %, orange < 66 %, vert au-delà, gris sans lot', () => {
  expect(colorOfDone(0, 0)).toBe('subtle')
  expect(colorOfDone(0, 10)).toBe('error')
  expect(colorOfDone(32, 100)).toBe('error')
  expect(colorOfDone(33, 100)).toBe('warning')
  expect(colorOfDone(65, 100)).toBe('warning')
  expect(colorOfDone(66, 100)).toBe('success')
  expect(colorOfDone(10, 10)).toBe('success')
})

test('le tableau est relu quand la signature des plans change, sinon toutes les minutes', () => {
  const sig = '/p/cadence/raf.yaml=1700000100|/p/ol/raf.yaml=1700000000'
  expect(tourDue(undefined, 0, sig, 1000)).toBe(true)
  expect(tourDue(sig, 1000, sig, 1000 + TOUR_REFRESH_MS - 1)).toBe(false)
  expect(tourDue(sig, 1000, sig, 1000 + TOUR_REFRESH_MS)).toBe(true)
  expect(tourDue(sig, 1000, 'autre', 1001)).toBe(true)
  expect(tourDue('', 1000, '', 1001)).toBe(false)
  expect(TOUR_REFRESH_MS).toBe(60_000)
})

test('le dossier de lancement est le cwd ou son ancêtre qui porte la sortie du résolveur, sinon le cwd', () => {
  expect(launchFolder('/w/proj\n', '/w/proj/sub')).toBe('/w/proj')
  expect(launchFolder('/w/proj/sub\n', '/w/proj/sub')).toBe('/w/proj/sub')
  expect(launchFolder('/w/proj/sub/', '/w/proj/sub')).toBe('/w/proj/sub')
  expect(launchFolder('/ailleurs', '/w/proj/sub')).toBe('/w/proj/sub')
  expect(launchFolder('/w/pro', '/w/proj/sub')).toBe('/w/proj/sub')
  expect(launchFolder('[{"id":"w"}]', '/w/proj/sub')).toBe('/w/proj/sub')
  expect(launchFolder('', '/w/proj/sub')).toBe('/w/proj/sub')
})

test('un cd du lead dans un sous-projet ne déplace pas le dossier du tableau : il reste celui de lancement', async ($, on) => {
  const hud = wired(on)
  mock.clock(on)
  on('ui.panes', () => ({ value: [{ id: 'lots', title: 'Lots', isShown: true, isFocused: false, isPlaced: true }] }) as never) // le tour ne tourne que panneau ouvert (L719)
  const runs: string[][] = []
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('process.run', async (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    runs.push(argv)
    if (argv[0] === 'cadence') return { value: { exitCode: 0, stdout: JSON.stringify(TOUR), stderr: '' } } as never
    if (argv.includes(LAUNCH_FOLDER)) return { value: { exitCode: 0, stdout: '/w\n', stderr: '' } } as never
    return { value: { exitCode: 0, stdout: '[]', stderr: '' } } as never
  })
  await $.session.start({ cwd: '/w/ol', surface: 'terminal', isInteractive: true } as never)
  await settle()
  const tours = () => runs.filter(a => a[0] === 'cadence' && a[2] === 'tour').map(a => a[3]) // L1186 : `cadence lead jour` n'est pas un tour
  expect(tours()).toEqual(['/w'])
  // rechargement à chaud après un cd : session.start revient avec le dossier courant du shell, le dossier de lancement reste
  await $.session.start({ cwd: '/w/ol/sub', surface: 'terminal', isInteractive: true } as never)
  await settle()
  expect(tours().every(f => f === '/w')).toBe(true)
  expect(hud.state('lotsBoard')).toBeDefined()
})

// D-1, suite de L716 (règle de Sylvain du 13-11) : la bande ne montre que le travail en cours ; l'avancement des projets est dans le panneau des lots seulement.
test('la bande ne montre jamais l’avancement des projets, panneau des lots ouvert ou fermé, sur chaque surface', async ($, on) => {
  const values: Record<string, unknown> = { ...EMPTY, usage: { percent: 42, window: 200_000, limits: [] }, now: 0, lotsBoard: { outdated: false, rows: TOUR }, lotsOpen: false }
  seed(on, values)
  for (const open of [false, true]) {
    values.lotsOpen = open
    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...BAND })
      const t = (await ui.findAll({ type: 'Text' })).map(x => x.text ?? '').join('\n')
      expect(t).toMatch(/ctx/)
      expect(t).not.toMatch(/[▮▯]{10}/)
      expect(t).not.toMatch(/39\/78|10\/20/)
      expect(t).not.toMatch(/^(ol|cadence)$/m)
      expect(t).not.toMatch(/\/hud projets/)
      await ui.unmount()
    }
  }
})

test('/hud projets ne replie plus rien : il dit où est passé l’avancement des projets, sans toucher la bande', async ($, on) => {
  const hud = wired(on)
  mock.clock(on)
  const r = await $.command.run({ command: 'hud', args: 'projets' } as never)
  expect(r.text).toMatch(/panneau des lots.*\/hud lots/)
  expect(hud.state('isHidden')).toBeUndefined()
})

test('le tableau est demandé à cadence lead tour --json dans le dossier de la session, relu quand un plan change, sinon à la minute ; une vague d’un collecteur d’avant n’y change rien', async ($, on) => {
  const hud = wired(on)
  const clock = mock.clock(on)
  on('ui.panes', () => ({ value: [{ id: 'lots', title: 'Lots', isShown: true, isFocused: false, isPlaced: true }] }) as never) // le tour ne tourne que panneau ouvert (L719)
  const runs: string[][] = []
  const stamps = { current: JSON.stringify({ '/p/ol/raf.yaml': 1 }) }
  const wave = { current: [{ ...WAVE, cwd: '/ailleurs' }] }
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('process.run', async (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    runs.push(argv)
    if (argv[0] === 'cadence') return { value: { exitCode: 0, stdout: JSON.stringify(TOUR), stderr: '' } } as never
    if (argv.includes(PLAN_STAMPS)) return { value: { exitCode: 0, stdout: stamps.current, stderr: '' } } as never
    if (argv[3] === COLLECTOR) return { value: { exitCode: 0, stdout: JSON.stringify({ waves: wave.current, holds: [], cap: 2 }), stderr: '' } } as never
    return { value: { exitCode: 0, stdout: '[]', stderr: '' } } as never
  })
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true } as never)
  await settle()
  const tours = () => runs.filter(a => a[0] === 'cadence' && a[1] === 'lead' && a[2] === 'tour') // L1186 : `cadence lead jour` n'est pas un tour
  expect(tours()).toEqual([['cadence', 'lead', 'tour', '/p', '--json', '--panneau']])
  expect((hud.state('lotsBoard') as LotsBoard).rows.map(r => r.project)).toEqual(['ol', 'cadence', 'fini', 'cassé'])
  // 5 s plus tard, rien n'a changé : pas de nouvelle lecture
  await clock.advance(5_000)
  await settle()
  expect(tours()).toHaveLength(1)
  // une « transition » de la vague que rendrait un collecteur d'avant : rien n'est relu
  wave.current = [{ ...WAVE, cwd: '/ailleurs', lots: WAVE.lots.map(l => ({ ...l, status: 'ready', step: null })) }]
  await clock.advance(5_000)
  await settle()
  expect(tours()).toHaveLength(1)
  // un plan modifié relit le tableau sans attendre la minute
  stamps.current = JSON.stringify({ '/p/ol/raf.yaml': 2 })
  await clock.advance(5_000)
  await settle()
  expect(tours()).toHaveLength(2)
  // sinon à la minute
  await clock.advance(60_000)
  await settle()
  expect(tours()).toHaveLength(3)
  expect(tours().every(a => a[3] === '/p')).toBe(true)
})

// L719 : panneau fermé, le tour (7 à 9 s) ne tourne pas. L855 : il nourrissait aussi le repli des lots clos des vagues de la bande (L609), parti avec elles.
test('L719 — panneau fermé, cadence lead tour n’est pas lancé ; l’ouverture du panneau le relance ; L855 : une vague que rend un collecteur d’avant ne le relance plus', async ($, on) => {
  const hud = wired(on)
  const clock = mock.clock(on)
  const runs: string[][] = []
  const wave: { current: Wave[] } = { current: [] }
  const open = new Set<string>()
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('ui.panes', () => ({ value: [...open].map(id => ({ id, title: 'Lots', isShown: true, isFocused: false, isPlaced: true })) }) as never)
  on('ui.open', (_$, e) => {
    open.add((e as unknown as { id: string }).id)
    return { value: { isPlaced: true } } as never
  })
  on('ui.close', (_$, e) => {
    open.delete((e as unknown as { id: string }).id)
    return { value: {} } as never
  })
  on('process.run', async (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    runs.push(argv)
    if (argv[0] === 'cadence') return { value: { exitCode: 0, stdout: JSON.stringify(TOUR), stderr: '' } } as never
    return { value: { exitCode: 0, stdout: JSON.stringify({ waves: wave.current, holds: [], cap: 2 }), stderr: '' } } as never
  })
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true } as never)
  await settle()
  const tours = () => runs.filter(a => a[0] === 'cadence' && a[1] === 'lead' && a[2] === 'tour') // L1186 : `cadence lead jour` n'est pas un tour
  // panneau fermé : aucun tour, ni au départ ni aux minutes suivantes (le tour est dû chaque minute, TOUR_REFRESH_MS)
  for (let i = 0; i < 2; i++) {
    await clock.advance(TOUR_REFRESH_MS + 5_000)
    await settle()
  }
  expect(tours()).toHaveLength(0)
  expect(hud.state('lotsBoard')).toBeUndefined()
  // /hud lots <projet> sans tableau lu : la demande lance le tour
  expect((await $.command.run({ command: 'hud', args: 'lots ol' } as never)).text).toMatch(/réessayez/)
  await settle()
  expect(tours()).toHaveLength(1)
  // l'ouverture du panneau lit tout de suite, puis le tour suit la minute tant qu'il est ouvert
  await $.command.run({ command: 'hud', args: 'lots' } as never)
  await settle()
  expect(tours()).toHaveLength(2)
  await clock.advance(60_000)
  await settle()
  expect(tours()).toHaveLength(3)
  // refermé : plus de tour, même passé la minute
  await $.command.run({ command: 'hud', args: 'lots' } as never)
  await clock.advance(TOUR_REFRESH_MS + 5_000)
  await settle()
  expect(tours()).toHaveLength(3)
  // une vague que rend un collecteur d'avant le retrait, panneau fermé : le tour ne revient pas (plus de repli des lots clos dans la bande)
  wave.current = [{ ...WAVE, cwd: '/p' }]
  await clock.advance(TOUR_REFRESH_MS + 5_000)
  await settle()
  expect(tours()).toHaveLength(3)
})

test('un cadence absent ou en échec garde le dernier tableau lu et ne met pas la bande en erreur', async ($, on) => {
  const hud = wired(on)
  const clock = mock.clock(on)
  on('ui.panes', () => ({ value: [{ id: 'lots', title: 'Lots', isShown: true, isFocused: false, isPlaced: true }] }) as never) // le tour ne tourne que panneau ouvert (L719)
  const ok = { current: true }
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('process.run', async (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    if (argv[0] !== 'cadence') return { value: { exitCode: 0, stdout: '[]', stderr: '' } } as never
    return ok.current ? ({ value: { exitCode: 0, stdout: JSON.stringify(TOUR), stderr: '' } } as never) : ({ value: { exitCode: 127, stdout: '', stderr: 'cadence: not found' } } as never)
  })
  await $.session.start({ cwd: '/x', surface: 'terminal', isInteractive: true } as never)
  await settle()
  expect((hud.state('lotsBoard') as LotsBoard).rows.map(r => r.project)).toEqual(['ol', 'cadence', 'fini', 'cassé'])
  ok.current = false
  await clock.advance(60_000)
  await settle()
  expect((hud.state('lotsBoard') as LotsBoard).rows.map(r => r.project)).toEqual(['ol', 'cadence', 'fini', 'cassé'])
  expect(hud.state('error')).toBeNull()
})

// ── L276 : les sessions du lead (cadence lead hold) et les créneaux libres dans la bande ───────────────────────

const T0 = Date.parse('2026-10-23T10:00:00.000Z')
const HOLD: LeadHold = { label: 'correctif-L12', since: '2026-10-23T09:56:00.000Z', expires: '2026-10-23T10:56:00.000Z' }

test('R1 — les sessions du lead dont l’échéance est passée disparaissent', () => {
  const expired: LeadHold = { label: 'revue-L3', since: '2026-10-23T08:00:00.000Z', expires: '2026-10-23T09:00:00.000Z' }
  expect(liveHolds([HOLD, expired], T0)).toEqual([HOLD])
  // à l'échéance exacte la session ne compte plus (comme cadence lead hold)
  expect(liveHolds([HOLD], Date.parse(HOLD.expires))).toEqual([])
})

test('R2 — une session du lead se lit : étiquette, âge, TTL restant', () => {
  expect(holdText(HOLD, T0)).toBe('correctif-L12  depuis 4 min · reste 56 min')
  expect(holdText({ ...HOLD, since: 'illisible' }, T0)).toBe('correctif-L12  reste 56 min')
})

test('R3 — les créneaux libres se calculent comme le registre : le plafond moins les sessions du lead et les runs vivants', () => {
  expect(freeSlots(3, 0)).toBe(3)
  expect(freeSlots(3, 1)).toBe(2)
  expect(freeSlots(3, 2)).toBe(1)
})

test('L855 — freeSlots et slotsLine aux bornes : plafond atteint, 0 ; dépassé, jamais négatif ; plafond du lead sous le réglage, la ligne dit l’écart ; aucune vague ne compte', () => {
  expect(freeSlots(3, 3)).toBe(0)
  expect(freeSlots(3, 5)).toBe(0)
  expect(freeSlots(1, 0)).toBe(1)
  // l'ancienne signature (vagues, plafond, sessions du lead) : il n'en reste que deux entrées
  expect(freeSlots.length).toBe(2)
  const run = { id: 'r1', repo: '/p/cadence' }
  expect(slotsLine([HOLD, { ...HOLD, label: 'qa' }], 2, [run])).toBe('runs cadence run : 1 · sessions du lead : 2 · créneaux libres : 0 sur 2')
  expect(slotsLine([HOLD], 3, [], 5)).toBe('sessions du lead : 1 · créneaux libres : 2 sur 3 (plafond du lead, réglage 5)')
  expect(slotsLine([HOLD, HOLD, HOLD], 2, [run], 4)).toBe('runs cadence run : 1 · sessions du lead : 3 · créneaux libres : 0 sur 2 (plafond du lead, réglage 4)')
  // un réglage égal ou plus bas que le plafond appliqué ne dit rien
  expect(slotsLine([HOLD], 3, [], 3)).toBe('sessions du lead : 1 · créneaux libres : 2 sur 3')
  expect(slotsLine([HOLD], 3, [], 2)).toBe('sessions du lead : 1 · créneaux libres : 2 sur 3')
  // jamais de segment « en porte » (les lots de vague en porte, L589)
  expect(slotsLine([HOLD], 3, [run], 5)).not.toMatch(/en porte/)
})

test('R4 — la ligne des créneaux suit le registre, et se tait sans session du lead ni run', () => {
  expect(slotsLine([HOLD], 3)).toBe('sessions du lead : 1 · créneaux libres : 2 sur 3')
  expect(slotsLine([HOLD, { ...HOLD, label: 'qa' }], 3)).toBe('sessions du lead : 2 · créneaux libres : 1 sur 3')
  expect(slotsLine([], 2)).toBeNull()
  expect(slotsLine([], 2, [])).toBeNull()
})

test('L710 — un run de cadence run vivant prend un créneau (L687 : la ligne le compte sans le nommer, sa propre ligne le nomme) ; le collecteur le rend, une entrée étrange est sautée', () => {
  const run = { id: '20261112141141-2253545', repo: '/p/cadence' }
  expect(slotsLine([], 3, [run])).toBe('runs cadence run : 1 · créneaux libres : 2 sur 3')
  expect(slotsLine([HOLD], 3, [run])).toBe('runs cadence run : 1 · sessions du lead : 1 · créneaux libres : 1 sur 3')
  expect(parseCollected(JSON.stringify({ runs: [run, { id: 3 }, null] })).runs).toEqual([run])
  expect(parseCollected(JSON.stringify({})).runs).toEqual([])
})

test('R5 — le collecteur rend les sessions du lead et le plafond ; une entrée étrange est sautée, un plafond invalide vaut le défaut', () => {
  const out = parseCollected(JSON.stringify({ holds: [HOLD, { label: 3 }, null], cap: 3 }))
  expect(out.holds).toEqual([HOLD])
  expect(out.cap).toBe(3)
  expect(parseCollected(JSON.stringify({ holds: [], cap: 0 })).cap).toBe(2)
  expect(parseCollected(JSON.stringify({ cap: 1.5 })).cap).toBe(2)
  expect(parseCollected('{}')).toEqual({ holds: [], runs: [], shownRuns: [], cap: 2, capSetting: 2, publications: [], moteur: null })
})

test('R6 — la bande affiche les sessions du lead et les créneaux sans aucune vague', async ($, on) => {
  seed(on, { ...EMPTY, usage: { percent: 42, window: 200_000, limits: [] }, leadHolds: [HOLD], slotCap: 3, now: T0 })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...BAND })
    expect(await ui.find({ type: 'Text', text: /sessions du lead : 1 · créneaux libres : 2 sur 3/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /correctif-L12/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /depuis 4 min · reste 56 min/ })).toBeDefined()
    await ui.unmount()
  }
})

test('R7 — la bande affiche les sessions du lead même sans contexte de session', async ($, on) => {
  seed(on, { ...EMPTY, usage: null, leadHolds: [HOLD], slotCap: 2, now: T0 })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /correctif-L12/ })).toBeDefined()
  await ui.unmount()
})

test('R8 — une session du lead échue ne compte plus dans les créneaux et n’a plus sa ligne de TTL', async ($, on) => {
  seed(on, { ...EMPTY, usage: { percent: 42, window: 200_000, limits: [] }, leadHolds: [HOLD], slotCap: 3, now: Date.parse(HOLD.expires) + 1_000 })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /reste/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /créneaux libres/ })).toBeUndefined()
  await ui.unmount()
})

// ── L278 : une session du lead dont le TTL est échu est signalée en ⚠ ────────────────────────────────────────

test('L278 R1 — les sessions échues se séparent des vivantes, et se lisent avec leur échéance dépassée', () => {
  const expired: LeadHold = { label: 'correctif-B28', since: '2026-10-23T05:00:00.000Z', expires: '2026-10-23T08:00:00.000Z' }
  expect(expiredHolds([HOLD, expired], T0)).toEqual([expired])
  expect(expiredHolds([HOLD], Date.parse(HOLD.expires))).toEqual([HOLD]) // à l'échéance exacte
  expect(expiredHoldText(expired, T0)).toBe('⚠ session du lead échue : correctif-B28  depuis 5 h 00 · échue depuis 2 h 00')
  expect(expiredHoldText({ ...expired, since: 'illisible' }, T0)).toBe('⚠ session du lead échue : correctif-B28  échue depuis 2 h 00')
})

test('L278 R2 — la bande dessine une session échue, même sans vague ni session vivante ; L802 : sans rien de vivant qui la porte, une réservation oubliée en gris', async ($, on) => {
  seed(on, { ...EMPTY, usage: { percent: 42, window: 200_000, limits: [] }, leadHolds: [HOLD], slotCap: 3, now: Date.parse(HOLD.expires) + 3_600_000 })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface, ...BAND })
    expect(await ui.find({ type: 'Text', text: /⚠ session du lead échue/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /réservation échue, rien ne tourne : correctif-L12  échue depuis 1 h 00 · cadence lead release correctif-L12/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^✓ rien ne tourne : tu peux fermer$/ })).toBeDefined()
    await ui.unmount()
  }
})

test('L802 R2 — une session échue que porte un sous-agent qui travaille reste le ⚠ rouge du travail en cours', async ($, on) => {
  seed(on, { ...EMPTY, agents: { running: 1, names: ['correctif-L12'] }, usage: { percent: 42, window: 200_000, limits: [] }, leadHolds: [HOLD], slotCap: 3, now: Date.parse(HOLD.expires) + 3_600_000 })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /⚠ session du lead échue : correctif-L12 .* · tourne encore$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /réservation échue/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /^▶ tourne encore : 1 agent$/ })).toBeDefined()
  await ui.unmount()
})

test('L278 R3 — une session encore vivante n’a pas de ⚠', async ($, on) => {
  seed(on, { ...EMPTY, usage: { percent: 42, window: 200_000, limits: [] }, leadHolds: [HOLD], slotCap: 3, now: T0 })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /⚠ session du lead/ })).toBeUndefined()
  await ui.unmount()
})

test('R9 — avec un run en cours et aucune session du lead, la ligne ne garde que les runs et les créneaux libres', async ($, on) => {
  seed(on, { ...EMPTY, usage: { percent: 42, window: 200_000, limits: [] }, liveRuns: [{ id: 'r1', repo: '/p/cadence' }], leadHolds: [], slotCap: 2, now: T0 })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /^runs cadence run : 1 · créneaux libres : 1 sur 2$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /sessions du lead/ })).toBeUndefined()
  await ui.unmount()
})

test('R10 — le rafraîchissement lit les sessions du lead et le plafond dans la sortie du collecteur', async ($, on) => {
  const hud = wired(on)
  mock.clock(on)
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('process.run', async (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    if (argv[0] === 'cadence') return { value: { exitCode: 1, stdout: '', stderr: 'absent' } } as never
    return { value: { exitCode: 0, stdout: JSON.stringify({ holds: [HOLD], cap: 3 }), stderr: '' } } as never
  })
  await $.session.start({ cwd: '/x', surface: 'terminal', isInteractive: true } as never)
  await settle()
  expect(hud.state('leadHolds')).toEqual([HOLD])
  expect(hud.state('slotCap')).toBe(3)
})

// L956 (D-49) : le 29-11, cadence est resté 35 min sans run, tenu par la publication 2.0.20, sans que la bande le dise.
test('L956 — un dépôt tenu par une publication ou le banc a sa ligne ⏸ dans la bande, avec ce qui reste bloqué et ce qui tourne ; rien sans tenue', async ($, on) => {
  const PUB = { projet: 'cadence', version: '2.0.20', since: '2026-11-29T14:19:00Z', etape: 'porte a1b2c3d', runs: [{ id: 'r1', lot: 'L9' }], portes: ['cadence verify --gate a1b2c3d'] }
  const BANC = { run: '2026-11-29-1311', debut: '2026-11-29T12:11:00Z', candidat: 'c', reference: 'A', bancs_total: 3, banc: 'b1', repetition: 1, phase: 'juges', phase_debut: '2026-11-29T12:30:00Z', termines: 0 }
  seed(on, { ...EMPTY, usage: { percent: 42, window: 200_000, limits: [] }, publications: [PUB], enCours: BANC, now: Date.parse('2026-11-29T14:30:00Z') })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: '⏸ cadence tenu par la publication 2.0.20 (depuis 15:19, porte a1b2c3d) · bloqué : aucun run neuf · en cours : run r1 (L9), cadence verify --gate a1b2c3d' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '⏸ cadence tenu par le banc 2026-11-29-1311 (depuis 13:11, juges) · bloqué : aucun run neuf' })).toBeDefined()
  await ui.unmount()
})

test('L956 — sans publication ni banc, aucune ligne ⏸', async ($, on) => {
  seed(on, { ...EMPTY, usage: { percent: 42, window: 200_000, limits: [] }, publications: [], enCours: null, now: Date.parse('2026-11-29T14:30:00Z') })
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  expect(await ui.find({ type: 'Text', text: /⏸/ })).toBeUndefined()
  await ui.unmount()
})
