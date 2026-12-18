import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import { test } from './kit'

import { projetOf, withMachines } from '../hooks/ailleurs'
import { closeLine, engineRunRows } from '../hooks/format'
import { register } from '../hooks/register'
import type { EngineSeen, MachineRun, MachinesBoard, MachineView } from '../types'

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

// Revue L1120 : la bande lit elle-même les machines de hud.machines (pollMachines) ; withMachines mêle cette lecture au moteur vu du collecteur.
const VIEW = (name: string, runs: MachineRun[], more: Partial<MachineView> = {}): MachineView => ({ name, local: false, runs, agents: [], readAt: NOW - 30_000, error: null, ...more })
const RUN = (lot: string, etat = 'en-cours', repo: string | null = '/home/s/dev/cadence'): MachineRun =>
  ({ id: '20261209150000-1', repo, lot, etat, live: etat === 'en-cours', since: null, titre: `Lot ${lot}`, question: null, notes: [] })
const BOARD = (...remote: MachineView[]): MachinesBoard => ({ config: '/srv/dev/cadence.yaml', local: 'big-blue', remote })
const LINE = (engine: EngineSeen | null) => closeLine({ session: false, runs: 0, agents: 0, commands: 0, holds: 0, bench: false, engine }, 0, NOW).text

test('revue L1120 (premier avis, majeur 1) — sans clé moteur:, aucun relevé : le run lancé à la main sur dark-blue est lu par la bande, compté et nommé', () => {
  // le collecteur ne voit rien (engine null : ni état, ni journal, ni relevé) ; la bande a lu dark-blue (hud.machines)
  const e = withMachines(null, BOARD(VIEW('dark-blue', [RUN('L1003'), RUN('L990', 'integre')])), NOW)
  expect(e?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: 'L1003' }])
  expect(LINE(e)).toBe('▶ tourne encore : 1 run du moteur (dark-blue 1)')
  expect(engineRunRows(e)).toEqual(['▶ sur dark-blue : cadence:L1003'])
  // témoin : la machine lue, rien n'y tourne ; sans hud.machines, rien ne change
  expect(LINE(withMachines(null, BOARD(VIEW('dark-blue', [RUN('L990', 'integre')])), NOW))).toBe('✓ rien ne tourne : tu peux fermer')
  expect(withMachines(null, BOARD(), NOW)).toBeNull()
  expect(withMachines(null, null, NOW)).toBeNull()
})

test('revue L1120 (second avis, majeur 2) — donnée périmée : une lecture fraîche de la machine remplace son relevé gardé (fini depuis : plus compté ; lancé depuis : compté)', () => {
  const engine = ENGINE([{ machine: 'dark-blue', projet: 'cadence', lot: 'L1003' }], { at: NOW - 40 * 60_000, releves: [{ machine: 'dark-blue', projet: 'cadence', lot: 'L1003', at: NOW - 40 * 60_000 }] })
  // L1003 a fini après le dernier tirage ; L1004 a été lancé depuis
  const e = withMachines(engine, BOARD(VIEW('Dark-Blue', [RUN('L1003', 'integre'), RUN('L1004')])), NOW)
  expect(e?.runs).toEqual([{ machine: 'Dark-Blue', projet: 'cadence', lot: 'L1004' }])
  expect(LINE(e)).toBe('▶ tourne encore : 1 run du moteur (Dark-Blue 1)') // daté de la lecture (30 s), plus du relevé de 40 min
  // plus rien n'y tourne : la ligne verte, le vieux relevé ne retient plus
  expect(LINE(withMachines(engine, BOARD(VIEW('dark-blue', [])), NOW))).toBe('✓ rien ne tourne : tu peux fermer')
  // une autre machine lue ne remplace pas le relevé de dark-blue
  expect(withMachines(engine, BOARD(VIEW('mini-blue', [])), NOW)?.runs).toEqual(engine.runs)
})

test('revue L1120 — les runs de l’état et du journal du moteur restent (une lecture n’efface que les relevés) ; un même run n’est compté qu’une fois', () => {
  const engine = ENGINE([{ machine: 'dark-blue', projet: 'cadence', lot: 'L997' }], { at: NOW - 20 * 60_000, atHorsReleves: NOW - 20 * 60_000 })
  // le même run lu sur la machine (un clone « .db-cadence-L997 ») : compté une fois ; même lot d'un autre projet : un autre run
  const e = withMachines(engine, BOARD(VIEW('dark-blue', [RUN('L997', 'en-cours', '/home/s/dev/.db-cadence-L997'), RUN('L997', 'en-cours', '/home/s/dev/eywa')])), NOW)
  expect(e?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: 'L997' }, { machine: 'dark-blue', projet: 'eywa', lot: 'L997' }])
  expect(LINE(e)).toBe("▶ tourne encore : 2 runs du moteur (dark-blue 2, état d'il y a 20 min)")
})

test('revue L1120 — un run arrêté sur une question attend, il ne tourne pas ; un run sans lot est nommé par son id', () => {
  const sansLot = { ...RUN('L1'), lot: null, id: '20261209150000-9' }
  const e = withMachines(null, BOARD(VIEW('dark-blue', [RUN('L5', 'attente'), sansLot])), NOW)
  expect(e?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: '20261209150000-9' }])
})

test('revue L1120 — une machine non lue (injoignable, pas encore lue, lecture trop vieille) ne vaut jamais « tu peux fermer » ; le relevé gardé reste', () => {
  const down = VIEW('dark-blue', [], { error: 'injoignable (code 255) : ssh: connect to host dark-blue port 22: No route to host' })
  expect(LINE(withMachines(null, BOARD(down), NOW))).toBe(
    '? machine non lue : dark-blue (injoignable (code 255) : ssh: connect to host dark-blue port 22: No route to host) : rien ne tourne ici, on ne sait pas ce qui y tourne',
  )
  expect(LINE(withMachines(null, BOARD(VIEW('dark-blue', [], { readAt: null })), NOW))).toBe(
    '? machine non lue : dark-blue (pas encore lue) : rien ne tourne ici, on ne sait pas ce qui y tourne',
  )
  expect(LINE(withMachines(null, BOARD(VIEW('dark-blue', [RUN('L1')], { readAt: NOW - 20 * 60_000 }), VIEW('mini-blue', [], { readAt: null })), NOW))).toBe(
    '? machines non lues : dark-blue (lue il y a 20 min), mini-blue (pas encore lue) : rien ne tourne ici, on ne sait pas ce qui y tourne',
  )
  // le réseau tombe après un tirage : le relevé gardé compte encore, la machine non lue est dite
  const engine = ENGINE([{ machine: 'dark-blue', projet: 'cadence', lot: 'L1003' }], { releves: [{ machine: 'dark-blue', projet: 'cadence', lot: 'L1003', at: NOW - 60_000 }] })
  const e = withMachines(engine, BOARD(down), NOW)
  expect(e?.runs).toEqual(engine.runs)
  expect(LINE(e)).toMatch(/^▶ tourne encore : 1 run du moteur \(dark-blue 1\) \(non lue : dark-blue \(injoignable \(code 255\)/)
})

test('revue L1120 — projetOf : le dossier du dépôt, sans le préfixe d’un clone de machine ni son lot ; un projet à tiret garde son nom', () => {
  expect(projetOf('/srv/dev/cadence', 'L1')).toBe('cadence')
  expect(projetOf('/home/s/dev/.bb-cadence-L1193', 'L1193')).toBe('cadence')
  expect(projetOf('/home/s/dev/.bb-maritime-atlas-Q4_accueil-4', 'Q4/accueil-4')).toBe('maritime-atlas')
  expect(projetOf('/home/s/dev/maritime-atlas', 'L1')).toBe('maritime-atlas')
  expect(projetOf(null, 'L1')).toBe('')
})
