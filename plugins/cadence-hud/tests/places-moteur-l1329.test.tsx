import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import { test } from './kit'

import { buildCadence } from '../hooks/cadence'
import { slotsLine } from '../hooks/format'
import { engineOf } from '../hooks/moteur'
import { engineSlotsLine, placesUnknown } from '../hooks/places-moteur'
import { register } from '../hooks/register'
import type { EngineSeen } from '../types'

// L1329, C3 (D-143) : constat du 31-12 à 09 h 35, moteur actif, 7 runs (big-blue 2, dark-blue 3, mini-blue 2), places 3/3/2 ; la bande disait « 2 sur 5 » de
// cette seule machine. Quand le moteur vit, la ligne des créneaux et l'en-tête du panneau donnent ses places par machine ; sans moteur, rien ne change.

const NOW = new Date(2026, 11, 31, 9, 35).getTime()
const runs = (machine: string, n: number) => Array.from({ length: n }, (_, i) => ({ machine, projet: 'cadence', lot: `L${machine.length}${i}` }))
/** Ce que le moteur a noté à son passage de 09 h 33. */
const PLACES = [['big-blue', 2, 3], ['dark-blue', 3, 3], ['mini-blue', 2, 2]].map(([machine, prises, places]) => ({ machine: machine as string, prises: prises as number, places: places as number, at: NOW - 120_000 }))
/** Les 3 runs de dark-blue (ici) sont au registre local, le collecteur ne les compte pas deux fois. */
const MOTEUR: EngineSeen = { runs: [...runs('big-blue', 2), ...runs('mini-blue', 2)], revues: 0, actif: true, at: NOW - 60_000, illisible: false, places: PLACES }
const ICI = [1, 2, 3].map(n => ({ id: `r${n}`, repo: '/d/cadence', lot: `L${n}` }))
const VECU = 'places du moteur relevées à 9 h 33, avant ses lancements : big-blue 2 sur 3 · dark-blue 3 sur 3 · mini-blue 2 sur 2'

const band = async ($: { ui: { mount: (o: never) => Promise<unknown> } }, on: On, engine: EngineSeen | null) => {
  const values: Record<string, unknown> = {
    commands: [], commandOwners: {}, commandInfo: {}, agents: { running: 0, names: [] }, models: { byModel: {}, usdSeen: 0 }, error: null, isHidden: false,
    leadHolds: [], liveRuns: ICI, shownRuns: [], engine, slotCap: 5, slotSetting: 5, lotsOpen: false, banc: null, enCours: null, usage: null, now: NOW,
  }
  mock.env(on, {})
  on('state.get', (_$, e, next) => (e.plugin === 'cadence-hud' && e.key in values ? { value: { value: values[e.key], version: 1 } } : next(e)))
  const ui = (await $.ui.mount({
    plugin: 'cadence-hud', surface: 'terminal', component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 18, bodyColumns: 200, scroll: { offset: 0, bodyRows: 18 }, view: {} },
  } as never)) as { findAll: (q: { type: 'Text' }) => Promise<{ text?: string }[]>; unmount: () => Promise<void> }
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '').join('\n')
  await ui.unmount()
  return texts
}

test('L1329 — vécu 31-12 : la bande montée dit les places du moteur par machine, plus « 2 sur 5 »', async ($, on) => {
  const all = await band($, on, MOTEUR)
  expect(all).toContain(`${VECU} · runs cadence run : 3`)
  expect(all).not.toContain('créneaux libres')
})

test('L1329 — relevé de la veille (moteur suspendu) : la bande montée dit son jour', async ($, on) => {
  const veille = { ...MOTEUR, places: PLACES.map(p => ({ ...p, at: p.at - 24 * 3600_000 })) }
  expect(await band($, on, veille)).toContain('places du moteur relevées le 30-12 à 9 h 33, avant ses lancements : big-blue 2 sur 3')
})

test('L1329 — sans moteur, la bande montée garde ses créneaux', async ($, on) => {
  expect(await band($, on, null)).toContain('runs cadence run : 3 · créneaux libres : 2 sur 5')
})

test('L1329 — moteur arrêté : créneaux d’ici ; moteur sans relevé : dit inconnu, jamais un chiffre inventé', () => {
  expect(slotsLine([], 5, ICI, 5, { ...MOTEUR, actif: false })).toBe('runs cadence run : 3 · créneaux libres : 2 sur 5')
  const { places: _p, ...sans } = MOTEUR
  expect(slotsLine([], 5, ICI, 5, sans)).toBe('runs cadence run : 3 · créneaux libres : 2 sur 5 (cette machine seule ; pas de relevé des places du moteur)')
  expect(slotsLine([], 5, [], 5, sans)).toBeNull()
})

test('L1329 — les sessions du lead et les runs d’ici restent dits ; sans run ni session, les places seules', () => {
  const hold = { label: 'revue', since: '2026-12-31T08:00:00.000Z', expires: '2026-12-31T12:00:00.000Z' }
  expect(slotsLine([hold] as never, 5, ICI, 5, MOTEUR)).toBe(`${VECU} · runs cadence run : 3 · sessions du lead : 1`)
  expect(slotsLine([], 5, [], 5, MOTEUR)).toBe(VECU)
})

test('L1329 — une machine relevée à une autre minute que l’en-tête porte sa propre heure, son jour s’il a changé', () => {
  const vieille = (min: number) => slotsLine([], 5, [], 5, { ...MOTEUR, places: PLACES.map(p => (p.machine === 'mini-blue' ? { ...p, at: p.at - min * 60_000 } : p)) })
  expect(vieille(0)).toBe(VECU)
  expect(vieille(1)).toBe(`${VECU} (à 9 h 32)`)
  expect(vieille(11)).toBe(`${VECU} (à 9 h 22)`)
  expect(vieille(24 * 60)).toBe(`${VECU} (le 30-12 à 9 h 33)`)
})

test('L1329 — engineOf : une place mal formée est ignorée, les autres restent', () => {
  const brut = { runs: [], revues: 0, actif: true, at: NOW, illisible: false, places: [PLACES[0], { ...PLACES[1], machine: 7 }, null, { ...PLACES[1], places: '2' }, { machine: 'x', places: 2 }] }
  expect(engineOf(brut)?.places).toEqual([PLACES[0]!])
  expect(engineOf({ ...brut, places: 'non' })?.places).toBeUndefined()
})

test('L1329 — /hud panneau : les places du moteur sur leur ligne quand il vit, les créneaux pris sinon', () => {
  const board = { at: NOW, runs: null, tour: null, failed: null, last: null, fond: [], errors: {} }
  const head = (e: EngineSeen | null) => {
    const slots = { taken: 3, cap: 5, engine: engineSlotsLine(e, 2, 1), unknown: placesUnknown(e) }
    const v = buildCadence({ board, slots, banc: null, enCours: null, now: NOW } as never)
    return [v.header, v.places]
  }
  const { places: _p, ...sans } = MOTEUR
  expect(head(MOTEUR)).toEqual(['9 h 35', `${VECU} · runs cadence run : 2 · sessions du lead : 1`])
  expect(head(null)).toEqual(['9 h 35 · 3 créneaux pris sur 5', null])
  expect(head(sans)).toEqual(['9 h 35 · 3 créneaux pris sur 5', 'cette machine seule ; pas de relevé des places du moteur'])
})

test('L1329 — /hud panneau monté dit la même ligne que la bande : ses runs d’ici et les sessions du lead compris (relecture)', async ($, on) => {
  const hold = { label: 'revue', since: '2026-12-31T00:00:00.000Z', expires: '2027-01-02T00:00:00.000Z' }
  const values: Record<string, unknown> = {
    cadenceBoard: { at: NOW, runs: [], tour: null, failed: null, last: null, fond: [], errors: {} },
    leadHolds: [hold], liveRuns: ICI, slotCap: 5, engine: MOTEUR, banc: null, bancErreur: null, enCours: null, publications: [], now: NOW,
  }
  mock.env(on, {})
  on('state.get', (_$, e, next) => (e.plugin === 'cadence-hud' && e.key in values ? { value: { value: values[e.key], version: 1 } } : next(e)))
  const ui = (await $.ui.mount({
    plugin: 'cadence-hud', surface: 'desktop', component: 'Pane', requestId: 'cadence',
    props: { title: 'Cadence', isFocused: false, bodyColumns: 200, placement: 'dock', scroll: { offset: 0, bodyRows: 80 }, view: {} },
  } as never)) as unknown as { findAll: (q: { type: 'Text' }) => Promise<{ text?: string }[]>; unmount: () => Promise<void> }
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
  await ui.unmount()
  expect(texts).toContain(slotsLine([hold] as never, 5, ICI, 5, MOTEUR))
  expect(texts).toContain(`${VECU} · runs cadence run : 3 · sessions du lead : 1`)
})

test('L1329 — /hud panneau monté, relevé de la veille (moteur suspendu) : il dit son jour, comme la bande', async ($, on) => {
  const veille = { ...MOTEUR, places: PLACES.map(p => ({ ...p, at: p.at - 24 * 3600_000 })) }
  const values: Record<string, unknown> = {
    cadenceBoard: { at: NOW, runs: [], tour: null, failed: null, last: null, fond: [], errors: {} },
    leadHolds: [], liveRuns: ICI, slotCap: 5, engine: veille, banc: null, bancErreur: null, enCours: null, publications: [], now: NOW,
  }
  mock.env(on, {})
  on('state.get', (_$, e, next) => (e.plugin === 'cadence-hud' && e.key in values ? { value: { value: values[e.key], version: 1 } } : next(e)))
  const ui = (await $.ui.mount({
    plugin: 'cadence-hud', surface: 'desktop', component: 'Pane', requestId: 'cadence',
    props: { title: 'Cadence', isFocused: false, bodyColumns: 200, placement: 'dock', scroll: { offset: 0, bodyRows: 80 }, view: {} },
  } as never)) as unknown as { findAll: (q: { type: 'Text' }) => Promise<{ text?: string }[]>; unmount: () => Promise<void> }
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
  await ui.unmount()
  expect(texts).toContain(`places du moteur relevées le 30-12 à 9 h 33, avant ses lancements : big-blue 2 sur 3 · dark-blue 3 sur 3 · mini-blue 2 sur 2 · runs cadence run : 3`)
})
