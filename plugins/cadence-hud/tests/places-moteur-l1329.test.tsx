import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import { test } from './kit'

import { buildCadence } from '../hooks/cadence'
import { slotsLine } from '../hooks/format'
import { engineOf } from '../hooks/moteur'
import { enginePlacesText, placesUnknown } from '../hooks/places-moteur'
import { register } from '../hooks/register'
import type { EngineSeen } from '../types'

// L1329, C3 (D-143) : constat du 31-12 à 09 h 35, moteur actif, 7 runs (big-blue 2, dark-blue 3, mini-blue 2), places 3/3/2 ; la bande disait « 2 sur 5 » de
// cette seule machine. Quand le moteur vit, la ligne des créneaux et l'en-tête du panneau donnent ses places par machine ; sans moteur, rien ne change.

const NOW = new Date(2026, 11, 31, 9, 35).getTime()
const runs = (machine: string, n: number) => Array.from({ length: n }, (_, i) => ({ machine, projet: 'cadence', lot: `L${machine.length}${i}` }))
const PLACES = [{ machine: 'big-blue', places: 3 }, { machine: 'dark-blue', places: 3 }, { machine: 'mini-blue', places: 2 }]
/** Les 3 runs de dark-blue (ici) sont au registre local, le collecteur ne les compte pas deux fois. */
const MOTEUR: EngineSeen = { runs: [...runs('big-blue', 2), ...runs('mini-blue', 2)], revues: 0, actif: true, at: NOW - 60_000, illisible: false, places: PLACES, ici: 'dark-blue' }
const ICI = [1, 2, 3].map(n => ({ id: `r${n}`, repo: '/d/cadence', lot: `L${n}` }))
const VECU = 'places du moteur : big-blue 2 sur 3 · dark-blue 3 sur 3 · mini-blue 2 sur 2'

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
  expect(all).toContain(VECU)
  expect(all).not.toContain('créneaux libres')
})

test('L1329 — sans moteur, la bande montée garde ses créneaux', async ($, on) => {
  expect(await band($, on, null)).toContain('runs cadence run : 3 · créneaux libres : 2 sur 5')
})

test('L1329 — moteur arrêté : créneaux d’ici ; moteur sans relevé ou état illisible : dit inconnu, jamais un chiffre inventé', () => {
  expect(slotsLine([], 5, ICI, 5, { ...MOTEUR, actif: false })).toBe('runs cadence run : 3 · créneaux libres : 2 sur 5')
  const { places: _p, ici: _i, ...sans } = MOTEUR
  expect(slotsLine([], 5, ICI, 5, sans)).toBe('runs cadence run : 3 · créneaux libres : 2 sur 5 (cette machine seule ; pas de relevé des places du moteur)')
  expect(slotsLine([], 5, [], 5, sans)).toBeNull()
  expect(enginePlacesText({ ...MOTEUR, illisible: true }, 3)).toBe('places du moteur : big-blue ? sur 3 · dark-blue ? sur 3 · mini-blue ? sur 2')
})

test('L1329 — les sessions du lead restent dites ; une machine hors du relevé garde ses runs nommés à part', () => {
  const hold = { label: 'revue', since: '2026-12-31T08:00:00.000Z', expires: '2026-12-31T12:00:00.000Z' }
  expect(slotsLine([hold] as never, 5, ICI, 5, MOTEUR)).toBe(`${VECU} · sessions du lead : 1`)
  expect(slotsLine([], 5, ICI, 5, { ...MOTEUR, ici: 'portable' })).toBe('places du moteur : big-blue 2 sur 3 · dark-blue 0 sur 3 · mini-blue 2 sur 2 · runs cadence run : 3')
})

test('L1329 — engineOf : une place mal formée est ignorée, les autres restent', () => {
  const brut = { runs: [], revues: 0, actif: true, at: NOW, illisible: false, ici: 'dark-blue', places: [{ machine: 'big-blue', places: 3 }, { machine: 7, places: 1 }, null, { machine: 'x', places: '2' }] }
  expect(engineOf(brut)?.places).toEqual([{ machine: 'big-blue', places: 3 }])
  expect(engineOf({ ...brut, places: 'non' })?.places).toBeUndefined()
})

test('L1329 — /hud panneau : les places du moteur sur leur ligne quand il vit, les créneaux pris sinon', () => {
  const board = { at: NOW, runs: null, tour: null, failed: null, last: null, fond: [], errors: {} }
  const head = (e: EngineSeen | null) => {
    const slots = { taken: 3, cap: 5, engine: enginePlacesText(e, 3), unknown: placesUnknown(e) }
    const v = buildCadence({ board, slots, banc: null, enCours: null, now: NOW } as never)
    return [v.header, v.places]
  }
  const { places: _p, ...sans } = MOTEUR
  expect(head(MOTEUR)).toEqual(['9 h 35', VECU])
  expect(head(null)).toEqual(['9 h 35 · 3 créneaux pris sur 5', null])
  expect(head(sans)).toEqual(['9 h 35 · 3 créneaux pris sur 5', 'cette machine seule ; pas de relevé des places du moteur'])
})
