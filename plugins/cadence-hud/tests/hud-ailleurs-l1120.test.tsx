import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import { test } from './kit'

import { closeLine, engineRunRows } from '../hooks/format'
import { register } from '../hooks/register'
import type { EngineSeen } from '../types'

// L1120 : le 09-12 (capture de Sylvain : « la barre du bas a perdu la liste des tâches en cours »), cadence L1003, L997 et L1002 tournaient sur dark-blue
// et mini-blue, lancés par dark-blue.sh et mini-blue-run.sh ; la bande disait « rien ne tourne : tu peux fermer ». Les runs délégués sont comptés dans
// « tourne encore » et nommés, une ligne par machine, sous les runs d'ici.

// le mod est chargé par le kit ; l'import garde son module dans la suite
void register

const PLUGIN = 'cadence-hud'
const BAND = {
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 18, bodyColumns: 200, scroll: { offset: 0, bodyRows: 18 }, view: {} },
} as const
const NOW = Date.parse('2026-12-09T16:42:00.000Z')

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
const DU_09_12 = ENGINE([
  { machine: 'mini-blue', projet: 'cadence', lot: 'L1003' },
  { machine: 'dark-blue', projet: 'cadence', lot: 'L997' },
  { machine: 'dark-blue', projet: 'cadence', lot: 'L1002' },
])

test('L1120 — le cas du 09-12 : trois runs délégués, comptés dans « tourne encore » et nommés avec leur machine, jamais « tu peux fermer »', async ($, on) => {
  seed(on, { ...EMPTY, engine: DU_09_12 })
  const { t, all } = await band($)
  expect(all).not.toMatch(/tu peux fermer/)
  expect(t).toContain('▶ sur dark-blue : cadence:L997 · cadence:L1002')
  expect(t).toContain('▶ sur mini-blue : cadence:L1003')
  expect(t).toContain('▶ tourne encore : 3 runs du moteur (dark-blue 2, mini-blue 1)')
  // les runs nommés viennent avant la réponse « puis-je fermer ? »
  expect(t.indexOf('▶ sur dark-blue : cadence:L997 · cadence:L1002')).toBeLessThan(t.indexOf('▶ tourne encore : 3 runs du moteur (dark-blue 2, mini-blue 1)'))
})

test('L1120 — rien de délégué nulle part : aucune ligne de machine, « tu peux fermer »', async ($, on) => {
  seed(on, { ...EMPTY, engine: ENGINE([]) })
  const { t, all } = await band($)
  expect(all).not.toMatch(/▶ sur /)
  expect(t).toContain('✓ rien ne tourne : tu peux fermer')
})

test('L1120 — les lignes par machine : machine sans la casse (le nom du premier run lu), lot seul sans projet, rien sans moteur', () => {
  const e = ENGINE([
    { machine: 'Dark-Blue', projet: 'cadence', lot: 'L1' },
    { machine: 'mini-blue', projet: '', lot: 'L2' },
    { machine: 'dark-blue', projet: 'eywa', lot: 'L3' },
  ])
  expect(engineRunRows(e)).toEqual(['▶ sur Dark-Blue : cadence:L1 · eywa:L3', '▶ sur mini-blue : L2'])
  expect(closeLine({ session: false, runs: 0, agents: 0, commands: 0, holds: 0, bench: false, engine: e }, 0, NOW).text)
    .toBe('▶ tourne encore : 3 runs du moteur (Dark-Blue 2, mini-blue 1)')
  expect(engineRunRows(null)).toEqual([])
  expect(engineRunRows(ENGINE([]))).toEqual([])
})
