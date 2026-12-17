import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import { test } from './kit'

import { COLLECTOR, parseCollected } from '../hooks/collect'
import { engineOf, engineOfRun } from '../hooks/moteur'
import { register } from '../hooks/register'
import { closeLine, ENGINE_STALE_MS, liveKinds, MONITOR_GRACE_MS, monitorLife, PERSISTENT_SILENCE_MS, slotsLine, splitCommands } from '../hooks/format'
import { commandRecord, engineShows, liveRunIds, nothingLive, verdictOf, withRegisteredLive } from '../hooks/fermer'
import type { CommandInfo, EngineSeen, ShownRun } from '../types'

// L1193 : le 16-12 à 17 h 42 (capture de Sylvain), « ✓ rien ne tourne : tu peux fermer » juste sous « runs cadence run : 2 », alors que 7 runs du moteur
// tournaient sur les 3 machines et qu'un Monitor vivait. La ligne ne comptait que les runs affichés vivants de ce dossier ; elle compte désormais les runs de
// la ligne des créneaux, ceux du moteur sur toutes ses machines, le moteur lui-même, et les moniteurs.

const PLUGIN = 'cadence-hud'
const BAND = {
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 18, bodyColumns: 200, scroll: { offset: 0, bodyRows: 18 }, view: {} },
} as const
const NOW = Date.parse('2026-12-16T16:42:00.000Z')

const run = (id: string, lot: string, etat: string, role: string | null, repo = '/d/cadence'): ShownRun => ({
  id,
  repo,
  lot,
  etat,
  role,
  debut: '2026-12-16T16:30:00.000Z',
  modele: 'opus',
  cout: 0.5,
  titre: `${lot} — un titre`,
  vu: '2026-12-16T16:40:00.000Z',
})

const seed = (on: On, values: Record<string, unknown>) => {
  mock.env(on, {})
  on('state.get', (_$, e, next) => (e.plugin === PLUGIN && e.key in values ? { value: { value: values[e.key], version: 1 } } : next(e)))
}
const EMPTY = {
  commands: [],
  commandOwners: {},
  commandInfo: {},
  agents: { running: 0, names: [] },
  models: { byModel: {}, usdSeen: 0 },
  error: null,
  isHidden: false,
  leadHolds: [],
  liveRuns: [],
  shownRuns: [],
  engine: null,
  slotCap: 3,
  slotSetting: 3,
  lotsOpen: false,
  banc: null,
  enCours: null,
  usage: { percent: 42, tokens: 84_000, window: 200_000, limits: [] },
  now: NOW,
}

type Ui = { findAll: (q: { type: 'Text' }) => Promise<{ text?: string }[]>; unmount: () => Promise<void> }
const band = async ($: { ui: { mount: (o: never) => Promise<unknown> } }) => {
  const ui = (await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND } as never)) as Ui
  const t = (await ui.findAll({ type: 'Text' })).map(x => x.text ?? '')
  await ui.unmount()
  return { t, all: t.join('\n') }
}

const ENGINE = (runs: EngineSeen['runs'], more: Partial<EngineSeen> = {}): EngineSeen => ({ runs, revues: 0, actif: false, at: NOW - 60_000, illisible: false, ...more })
const SEPT = ENGINE([
  { machine: 'dark-blue', projet: 'cadence', lot: 'L1190' },
  { machine: 'dark-blue', projet: 'cadence', lot: 'L1191' },
  { machine: 'mini-blue', projet: 'eywa', lot: 'L40' },
  { machine: 'mini-blue', projet: 'eywa', lot: 'L41' },
  { machine: 'mini-blue', projet: 'eywa', lot: 'L42' },
])

// ── la capture du 16-12 ────────────────────────────────────────────────────────

test('L1193 — le cas du 16-12 : 2 runs au registre sans état affiché vivant, 5 runs du moteur ailleurs, un moniteur : jamais « tu peux fermer »', async ($, on) => {
  seed(on, {
    ...EMPTY,
    liveRuns: [{ id: 'a', repo: '/d/cadence', lot: 'L1193' }, { id: 'b', repo: '/d/cadence', lot: 'L1192' }],
    engine: { ...SEPT, actif: true },
    commands: ['m1'],
    commandInfo: { m1: { tool: 'Monitor', label: 'suivre le moteur', since: NOW - 3 * 3600_000, persistent: true } },
  })
  const { t, all } = await band($)
  expect(all).toMatch(/runs cadence run : 2 · créneaux libres : 1 sur 3/)
  expect(all).not.toMatch(/rien ne tourne/)
  expect(t).toContain('▶ tourne encore : 2 runs · 5 runs du moteur (dark-blue 2, mini-blue 3) · moteur · 1 moniteur')
})

test('L1193 — avant le correctif, les runs du registre seuls : « 2 runs », la ligne ne dit jamais moins que la ligne des créneaux', async ($, on) => {
  seed(on, { ...EMPTY, liveRuns: [{ id: 'a', repo: '/d/cadence' }, { id: 'b', repo: '/d/cadence' }] })
  const { t } = await band($)
  expect(t).toContain('▶ tourne encore : 2 runs')
})

declare function setTimeout(fn: () => void, ms?: number): unknown
const settle = () => new Promise<void>(resolve => setTimeout(() => resolve(), 50))

/** Le mod branché sur un état en mémoire et un collecteur que le test fait répondre : le rafraîchissement réel écrit les atomes. */
const live = (on: On, collector: { current: { exitCode: number; stdout: string } }) => {
  const store = new Map<string, { value: unknown; version: number }>()
  on('state.get', (_$, e) => ({ value: store.get(e.key) ?? { value: undefined, version: 0 } }) as never)
  on('state.set', (_$, e) => {
    const version = (store.get(e.key)?.version ?? 0) + 1
    store.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } } as never
  })
  mock.env(on, {})
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('process.run', (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    if (argv[3] === COLLECTOR) return { value: { ...collector.current, stderr: collector.current.exitCode === 0 ? '' : 'boom' } } as never
    return { value: { exitCode: 1, stdout: '', stderr: 'absent' } } as never
  })
  return (key: string) => store.get(key)?.value
}

test('L1193 — le rafraîchissement : un run du registre sans rôle affiché est vivant pour toute la bande ; le moteur est lu ; un collecteur en échec l’efface', async ($, on) => {
  const collector = { current: { exitCode: 0, stdout: '' } }
  collector.current.stdout = JSON.stringify({
    holds: [],
    runs: [{ id: 'a', repo: '/d/cadence', lot: 'L1193' }],
    shownRuns: [run('a', 'L1193', 'en-cours', null)],
    cap: 3,
    moteur: SEPT,
  })
  const state = live(on, collector)
  const clock = mock.clock(on)
  await $.session.start({ cwd: '/x', surface: 'terminal', isInteractive: true } as never)
  await settle()
  await clock.advance(5_000)
  await settle()
  expect((state('shownRuns') as ShownRun[]).map(r => r.role)).toEqual(['session'])
  expect(state('engine')).toEqual(SEPT)
  const { t, all } = await band($)
  expect(all).not.toMatch(/ne tourne plus/)
  expect(t.some(x => x.startsWith('▶ tourne encore : 1 run · 5 runs du moteur'))).toBe(true)
  // donnée périmée : un collecteur en échec ne laisse pas l'ancien moteur passer pour frais, et la bande ne dit pas « tu peux fermer »
  collector.current = { exitCode: 1, stdout: JSON.stringify({ moteur: SEPT }) }
  await clock.advance(60_000)
  await settle()
  expect(state('engine')).toBeNull()
  const after = await band($)
  expect(after.all).not.toMatch(/tu peux fermer/)
})

test('L1193 — les deux lignes ne se contredisent jamais : toute combinaison de registre et de runs affichés, la réponse compte au moins le registre', () => {
  const ids = ['a', 'b', 'c']
  for (let reg = 0; reg < 8; reg++) {
    for (let sh = 0; sh < 27; sh++) {
      const registered = ids.filter((_, i) => reg & (1 << i)).map(id => ({ id, repo: '/d/x' }))
      // chaque id : absent, affiché vivant, affiché sans rôle
      const shown = ids.flatMap((id, i) => {
        const k = Math.floor(sh / 3 ** i) % 3
        return k === 0 ? [] : [run(id, 'L1', 'en-cours', k === 1 ? 'session' : null)]
      })
      const n = liveRunIds(registered, withRegisteredLive(shown, registered)).length
      const slots = slotsLine([], 3, registered)
      const verdict = closeLine({ session: false, runs: n, agents: 0, commands: 0, holds: 0, bench: false })
      if (slots !== null && /runs cadence run : [1-9]/.test(slots)) expect(verdict.live).toBe(true)
      expect(n).toBeGreaterThanOrEqual(registered.length)
      // un run affiché sans rôle et hors registre reste fini ; un affiché vivant compte
      expect(n).toBe(new Set([...registered.map(r => r.id), ...shown.filter(r => r.role !== null).map(r => r.id)]).size)
    }
  }
})

test('L1193 — liveRunIds : un run à la fois au registre et affiché vivant compte une fois', () => {
  expect(liveRunIds([{ id: 'a' }], [{ id: 'a', role: 'session' }, { id: 'b', role: null }])).toEqual(['a'])
  expect(liveRunIds([], [{ id: 'a', role: 'attente' }])).toEqual(['a'])
})

// ── le moteur ──────────────────────────────────────────────────────────────────

test('L1193 — runs du moteur : comptés par machine ; un état plus vieux que 15 min est daté, pour ne pas passer pour frais', () => {
  const none = { session: false, runs: 0, agents: 0, commands: 0, holds: 0, bench: false }
  expect(closeLine({ ...none, engine: SEPT }, 0, NOW).text).toBe('▶ tourne encore : 5 runs du moteur (dark-blue 2, mini-blue 3)')
  const vieux = { ...SEPT, runs: SEPT.runs.slice(0, 1), at: NOW - ENGINE_STALE_MS - 5 * 60_000 }
  expect(closeLine({ ...none, engine: vieux }, 0, NOW).text).toBe("▶ tourne encore : 1 run du moteur (dark-blue 1, état d'il y a 20 min)")
  expect(closeLine({ ...none, engine: ENGINE([], { revues: 2 }) }).text).toBe('▶ tourne encore : 2 revues du moteur')
  expect(closeLine({ ...none, engine: ENGINE([], { actif: true }) }).text).toBe('▶ tourne encore : moteur')
  // un moteur sans run, sans revue, à l'arrêt ne retient rien
  expect(closeLine({ ...none, engine: ENGINE([]) })).toEqual({ text: '✓ rien ne tourne : tu peux fermer', live: false })
})

test('L1193 — un état du moteur illisible, ou un collecteur en échec, ne vaut jamais « tu peux fermer »', () => {
  const none = { session: false, runs: 0, agents: 0, commands: 0, holds: 0, bench: false }
  const illisible = ENGINE([], { illisible: true })
  expect(closeLine({ ...none, engine: illisible })).toEqual({ text: '? état du moteur illisible : rien ne tourne ici, mais le moteur peut avoir des runs en cours', live: true })
  expect(closeLine({ ...none, runs: 1, engine: illisible }).text).toBe('▶ tourne encore : 1 run (état du moteur illisible)')
  expect(closeLine({ ...none, blind: true })).toEqual({ text: '? collecteur en échec : les runs ne se lisent pas, on ne sait pas ce qui tourne', live: true })
  expect(closeLine({ ...none, session: true, blind: true }).text).toBe('▶ tourne encore : cette session (collecteur en échec : runs non lus)')
})

test('L1193 — la bande : un collecteur en échec ne dit pas « tu peux fermer »', async ($, on) => {
  seed(on, { ...EMPTY, error: 'collecteur : code 1' })
  const { all } = await band($)
  expect(all).not.toMatch(/tu peux fermer/)
  expect(all).toMatch(/\? collecteur en échec/)
})

test('L1193 — la bande se dessine pour le moteur seul (sans contexte, sans run local), et pour un état illisible', async ($, on) => {
  seed(on, { ...EMPTY, usage: null, engine: SEPT })
  expect((await band($)).t).toContain('▶ tourne encore : 5 runs du moteur (dark-blue 2, mini-blue 3)')
})

test('L1193 — la bande se dessine pour un état du moteur illisible seul', async ($, on) => {
  seed(on, { ...EMPTY, usage: null, engine: ENGINE([], { illisible: true }) })
  expect((await band($)).all).toMatch(/\? état du moteur illisible/)
})

test('L1193 — engineOf : null sans moteur ; une forme étrange est un état illisible, jamais un moteur sans run', () => {
  expect(engineOf(undefined)).toBeNull()
  expect(engineOf(null)).toBeNull()
  expect(engineOf({ runs: [{ machine: 'm', projet: 'p', lot: 'L1' }], revues: 1, actif: true, at: 5, illisible: false })).toEqual({
    runs: [{ machine: 'm', projet: 'p', lot: 'L1' }], revues: 1, actif: true, at: 5, illisible: false,
  })
  for (const odd of ['x', 3, [], {}, { runs: 'x' }]) expect(engineOf(odd)).toMatchObject({ illisible: true, runs: [] })
  // un run mal formé n'est pas compté, mais l'état le dit : il n'est pas lu comme « un run de moins »
  expect(engineOf({ runs: [{ machine: 'm', lot: 'L1' }, { lot: 3 }] })).toMatchObject({ runs: [{ machine: 'm', projet: '', lot: 'L1' }], illisible: true })
  expect(engineOf({ runs: [], revues: -2, actif: 'oui', at: 'hier' })).toEqual({ runs: [], revues: 0, actif: false, at: null, illisible: false })
  expect(parseCollected(JSON.stringify({ moteur: { runs: [], revues: 0, actif: true, at: null, illisible: false } })).moteur).toMatchObject({ actif: true })
})

// ── les moniteurs ──────────────────────────────────────────────────────────────

test('L1193 — monitorLife : persistant (appel ou résultat), sinon l’expiration ; rien pour Bash ni pour un délai illisible', () => {
  expect(monitorLife('Monitor', { persistent: true }, { taskId: 'm' }, 100)).toEqual({ persistent: true })
  expect(monitorLife('Monitor', {}, { taskId: 'm', persistent: true }, 100)).toEqual({ persistent: true })
  expect(monitorLife('Monitor', { timeout_ms: 500 }, { taskId: 'm', timeoutMs: 900 }, 100)).toEqual({ until: 1000 })
  expect(monitorLife('Monitor', { timeout_ms: 500 }, { taskId: 'm' }, 100)).toEqual({ until: 600 })
  expect(monitorLife('Monitor', { timeout_ms: 'x' }, { timeoutMs: -1 }, 100)).toEqual({})
  expect(monitorLife('Bash', { persistent: true, timeout_ms: 5 }, {}, 100)).toEqual({})
})

test('L1193 — un moniteur persistant reste en cours passé une heure ; un moniteur à délai l’est jusqu’à son expiration et une minute', () => {
  const info: Record<string, CommandInfo> = {
    p: { tool: 'Monitor', label: 'p', since: NOW - 5 * 3600_000, persistent: true },
    d: { tool: 'Monitor', label: 'd', since: NOW - 10 * 60_000, until: NOW - 30_000 },
    x: { tool: 'Monitor', label: 'x', since: NOW - 10 * 60_000, until: NOW - MONITOR_GRACE_MS },
    b: { tool: 'Bash', label: 'b', since: NOW - 3600_000 },
  }
  expect(splitCommands(['p', 'd', 'x', 'b'], info, NOW)).toEqual({ live: ['p', 'd'], stale: ['x', 'b'] })
  expect(liveKinds(['p', 'd', 'b'], info)).toEqual({ commands: 1, monitors: 2 })
})

test('L1193 — la bande : un moniteur persistant de 3 h retient la fermeture, un moniteur à délai expiré est « sans fin vue »', async ($, on) => {
  seed(on, {
    ...EMPTY,
    commands: ['p', 'x', 'b'],
    commandInfo: {
      p: { tool: 'Monitor', label: 'p', since: NOW - 3 * 3600_000, persistent: true },
      x: { tool: 'Monitor', label: 'x', since: NOW - 20 * 60_000, until: NOW - 5 * 60_000 },
      b: { tool: 'Bash', label: 'b', since: NOW - 60_000 },
    },
  })
  expect((await band($)).t).toContain('▶ tourne encore : 1 cmd · 1 moniteur')
})

test('L1193 — le hook tool.call écrit dans la fiche d’un Monitor sa durée de vie', async ($, on) => {
  const store = new Map<string, { value: unknown; version: number }>()
  on('state.get', (_$, e) => ({ value: store.get(e.key) ?? { value: undefined, version: 0 } }) as never)
  on('state.set', async (_$, e) => {
    const version = (store.get(e.key)?.version ?? 0) + 1
    store.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } } as never
  })
  const answer: { current: unknown } = { current: {} }
  on('tool.call', () => answer.current as never)
  mock.clock(on)
  answer.current = { result: { taskId: 'p1' } }
  await $.tool.call({ tool: 'Monitor', command: 'tail -f x', persistent: true } as never)
  answer.current = { result: { taskId: 'd1', timeoutMs: 600_000 } }
  await $.tool.call({ tool: 'Monitor', command: 'tail -f y' } as never)
  answer.current = { result: { backgroundTaskId: 'b1' } }
  await $.tool.call({ tool: 'Bash', command: 'sleep 9', run_in_background: true, persistent: true } as never)
  const info = store.get('commandInfo')?.value as Record<string, CommandInfo>
  expect(info.p1).toMatchObject({ tool: 'Monitor', persistent: true })
  expect(info.d1?.until).toBe((info.d1?.since ?? 0) + 600_000)
  expect(info.b1?.persistent).toBeUndefined()
  expect(info.b1?.until).toBeUndefined()
})

void register

// ── revue L1193 du 17-12, défaut 2 : l'avis de fin d'un Monitor persistant se perd ──────────────────────────────

test('2e revue L1193, défaut 2 — la bande : un moniteur persistant muet depuis 6 h n’est plus « 1 moniteur », mais ne donne pas la ligne verte : « ? … on ne sait pas »', async ($, on) => {
  const muet: CommandInfo = { tool: 'Monitor', label: 'p', since: NOW - PERSISTENT_SILENCE_MS, persistent: true }
  seed(on, { ...EMPTY, commands: ['p'], commandInfo: { p: muet } })
  const t = (await band($)).t
  expect(t).toContain('? 1 moniteur muet depuis plus de 6 h : vivant ou fin non vue, on ne sait pas (/hud cmd)')
  expect(t).not.toMatch(/rien ne tourne|tourne encore/)
})

test('2e revue L1193, défaut 2 — la bande : une minute avant les 6 h, le même moniteur est encore « 1 moniteur »', async ($, on) => {
  const jeune: CommandInfo = { tool: 'Monitor', label: 'p', since: NOW - PERSISTENT_SILENCE_MS + 60_000, persistent: true }
  seed(on, { ...EMPTY, commands: ['p'], commandInfo: { p: jeune } })
  expect((await band($)).t).toContain('▶ tourne encore : 1 moniteur')
})

test('revue L1193, défaut 2 — la bande : le même moniteur, avec un événement il y a 10 min, retient la fermeture', async ($, on) => {
  const parle: CommandInfo = { tool: 'Monitor', label: 'p', since: NOW - 30 * 3600_000, persistent: true, seen: NOW - 10 * 60_000 }
  seed(on, { ...EMPTY, commands: ['p'], commandInfo: { p: parle } })
  expect((await band($)).t).toContain('▶ tourne encore : 1 moniteur')
})

test('revue L1193, défaut 2 — prompt.submit : un événement du Monitor note son signe de vie ; un prompt tapé ou une fin non ; une fin retire la fiche', async ($, on) => {
  const store = new Map<string, { value: unknown; version: number }>()
  on('state.get', (_$, e) => ({ value: store.get(e.key) ?? { value: undefined, version: 0 } }) as never)
  on('state.set', async (_$, e) => {
    const version = (store.get(e.key)?.version ?? 0) + 1
    store.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } } as never
  })
  const answer: { current: unknown } = { current: {} }
  on('tool.call', () => answer.current as never)
  on('prompt.submit', (_$, e) => ({ text: e.text }) as never)
  const clock = mock.clock(on, { now: NOW } as never)
  answer.current = { result: { taskId: 'p1' } }
  await $.tool.call({ tool: 'Monitor', command: 'tail -f x', persistent: true } as never)
  const info = () => store.get('commandInfo')?.value as Record<string, CommandInfo>
  expect(info().p1?.seen).toBeUndefined()
  const event = '<task-notification>\n<task-id>p1</task-id>\n<event>LANCÉ dark-blue cadence:L1</event>\n</task-notification>'
  await clock.advance(5 * 3600_000)
  await $.prompt.submit({ origin: { kind: 'composer' }, text: event } as never)
  expect(info().p1?.seen).toBeUndefined()
  await $.prompt.submit({ origin: { kind: 'task-notification' }, text: event } as never)
  const vu = info().p1?.seen
  expect(vu).toBe((info().p1?.since ?? 0) + 5 * 3600_000)
  // 5 h après sa naissance et 2 h après son dernier événement : en cours (muet depuis moins de 6 h)
  await clock.advance(2 * 3600_000)
  expect(splitCommands(['p1'], info(), (vu ?? 0) + 2 * 3600_000).live).toEqual(['p1'])
  await $.prompt.submit({ origin: { kind: 'task-notification' }, text: '<task-notification>\n<task-id>p1</task-id>\n<status>completed</status>\n</task-notification>' } as never)
  expect(store.get('commands')?.value).toEqual([])
  expect(info().p1).toBeUndefined()
  // un événement en retard, après la fin : la fiche n'est pas recréée
  await $.prompt.submit({ origin: { kind: 'task-notification' }, text: event } as never)
  expect(info().p1).toBeUndefined()
})

test('L1193 — verdictOf : runs du registre et affichés comptés une fois, Bash et moniteurs séparés, commandes sans fin vue à part', () => {
  const info: Record<string, CommandInfo> = {
    b: { tool: 'Bash', label: 'b', since: NOW - 60_000 },
    m: { tool: 'Monitor', label: 'm', since: NOW - 3 * 3_600_000, persistent: true },
    old: { tool: 'Bash', label: 'old', since: NOW - 2 * 3_600_000 },
  }
  const seen = { session: false, agents: 0, holds: 0, bench: false, engine: null, blind: false }
  const v = verdictOf(seen, { registered: [{ id: 'r1' }] as never, shown: [run('r1', 'L1', 'en-cours', 'session'), run('r2', 'L2', 'en-cours', 'session')], cmds: ['b', 'm', 'old'], info, at: NOW })
  expect(v).toEqual({ text: '▶ tourne encore : 2 runs · 1 cmd · 1 moniteur', live: true })
  const rien = verdictOf(seen, { registered: [], shown: [run('r3', 'L3', 'integre', null)], cmds: ['old'], info, at: NOW })
  expect(rien).toEqual({ text: '✓ rien ne tourne : tu peux fermer (1 cmd sans fin vue : /hud cmd)', live: false })
  expect(verdictOf({ ...seen, blind: true }, { registered: [], shown: [], cmds: [], info, at: NOW }).live).toBe(true)
})

test('L1193 — commandRecord : la fiche porte la durée de vie d’un Monitor, rien de plus pour un Bash', () => {
  expect(commandRecord('Bash', { command: 'sleep 9', persistent: true }, {}, NOW)).toEqual({ tool: 'Bash', label: 'sleep 9', since: NOW })
  expect(commandRecord('Monitor', { description: 'suivi', persistent: true }, {}, NOW)).toEqual({ tool: 'Monitor', label: 'suivi', since: NOW, persistent: true })
  expect(commandRecord('Monitor', { description: 'suivi', timeout_ms: 1000 }, {}, NOW)).toEqual({ tool: 'Monitor', label: 'suivi', since: NOW, until: NOW + 1000 })
})

test('L1193 — engineShows et nothingLive : un moteur sans rien à dire ne montre pas la bande ; ses runs, revues, boucle ou un état illisible, si', () => {
  const vide: EngineSeen = { runs: [], revues: 0, actif: false, at: null, illisible: false }
  expect(engineShows(null)).toBe(false)
  expect(engineShows(vide)).toBe(false)
  expect(engineShows({ ...vide, runs: [{ machine: 'm', projet: 'p', lot: 'L1' }] })).toBe(true)
  expect(engineShows({ ...vide, revues: 1 })).toBe(true)
  expect(engineShows({ ...vide, actif: true })).toBe(true)
  expect(engineShows({ ...vide, illisible: true })).toBe(true)
  expect(nothingLive([], [], vide)).toBe(true)
  expect(nothingLive([{}], [], null)).toBe(false)
  expect(nothingLive([], ['t1'], null)).toBe(false)
  expect(nothingLive([], [], { ...vide, actif: true })).toBe(false)
})

test('L1193 — engineOfRun : un collecteur en échec ou une sortie illisible ne donne aucun moteur (la bande dit l’échec, pas « moteur vide »)', () => {
  const moteur = { runs: [], revues: 2, actif: true, at: 5, illisible: false }
  expect(engineOfRun({ exitCode: 0, stdout: JSON.stringify({ moteur }) })).toEqual(moteur)
  expect(engineOfRun({ exitCode: 1, stdout: JSON.stringify({ moteur }) })).toBeNull()
  expect(engineOfRun({ exitCode: 0, stdout: '{pas du json' })).toBeNull()
  expect(engineOfRun({ exitCode: 0, stdout: 'null' })).toBeNull()
  expect(engineOfRun({ exitCode: 0, stdout: JSON.stringify({ moteur: 'x' }) })?.illisible).toBe(true)
})
