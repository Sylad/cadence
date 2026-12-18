import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import { test } from './kit'

import { projetOf, withMachines } from '../hooks/ailleurs'
import { closeLine, engineRunRows } from '../hooks/format'
import { parseListe } from '../hooks/machines'
import { engineOf } from '../hooks/moteur'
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
  // la lecture liste le run fini, rien d'autre n'y tourne : la ligne verte, le vieux relevé ne retient plus
  expect(LINE(withMachines(engine, BOARD(VIEW('dark-blue', [RUN('L1003', 'integre')])), NOW))).toBe('✓ rien ne tourne : tu peux fermer')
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

// 2e revue L1120 (18-12) : une lecture de hud.machines n'efface un run du relevé que si elle le liste elle-même, et pas avant le relevé.
const RELEVE = (projet: string, lot: string, at: number, run?: string): EngineSeen =>
  ENGINE([{ machine: 'dark-blue', projet, lot, ...(run ? { run } : {}) }], { at, releves: [{ machine: 'dark-blue', projet, lot, at, ...(run ? { run } : {}) }] })
const ENCORE = '▶ tourne encore : 1 run du moteur (dark-blue 1)'
const VERT = '✓ rien ne tourne : tu peux fermer'

test('2e revue L1120 (majeur 1, les trois cas du premier avis) — une lecture plus vieille que le relevé, ou qui ne lit pas le dépôt du run, ne l’efface pas', () => {
  // (a) lecture de 55 s, relevé de 30 s : le relevé a vu le run après la lecture
  expect(LINE(withMachines(RELEVE('cadence', 'L1003', NOW - 30_000), BOARD(VIEW('dark-blue', [], { readAt: NOW - 55_000 })), NOW))).toBe(ENCORE)
  // (b) source file: vieille de 10 min, relevé d'une minute
  expect(LINE(withMachines(RELEVE('cadence', 'L1003', NOW - 60_000), BOARD(VIEW('dark-blue', [], { readAt: NOW - 600_000 })), NOW))).toBe(ENCORE)
  // (c) lecture plus récente que le relevé, mais d'une commande qui ne lit qu'un autre dépôt : eywa:L5 n'y est pas, il n'a pas fini pour autant
  expect(LINE(withMachines(RELEVE('eywa', 'L5', NOW - 60_000), BOARD(VIEW('dark-blue', [], { readAt: NOW - 10_000 })), NOW))).toBe(ENCORE)
  expect(LINE(withMachines(RELEVE('eywa', 'L5', NOW - 60_000), BOARD(VIEW('dark-blue', [RUN('L5', 'integre')], { readAt: NOW - 10_000 })), NOW))).toBe(ENCORE) // cadence:L5 fini : un autre run
  // témoin : sans hud.machines, le collecteur seul le compte
  expect(LINE(RELEVE('cadence', 'L1003', NOW - 30_000))).toBe(ENCORE)
})

test('2e revue L1120 (majeur 1, second avis) — relevé à 540000 (dark-blue cadence:L997), lecture à 300000 sans run, maintenant 600000 : le run reste', () => {
  const engine: EngineSeen = { runs: [{ machine: 'dark-blue', projet: 'cadence', lot: 'L997' }], revues: 0, actif: false, at: 540_000, illisible: false, releves: [{ machine: 'dark-blue', projet: 'cadence', lot: 'L997', at: 540_000 }] }
  const fini = { ...RUN('L997', 'integre') }
  const e = withMachines(engine, BOARD(VIEW('dark-blue', [fini], { readAt: 300_000 })), 600_000)
  expect(e?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: 'L997' }])
  expect(e?.releves).toEqual(engine.releves)
  expect(closeLine({ session: false, runs: 0, agents: 0, commands: 0, holds: 0, bench: false, engine: e }, 0, 600_000).text).toBe(ENCORE)
})

test('2e revue L1120 — la borne : la lecture qui liste le run fini l’efface dès l’instant du relevé, pas une milliseconde avant', () => {
  const at = NOW - 60_000
  const lue = (readAt: number) => LINE(withMachines(RELEVE('cadence', 'L1003', at), BOARD(VIEW('dark-blue', [RUN('L1003', 'integre')], { readAt })), NOW))
  expect(lue(at)).toBe(VERT)
  expect(lue(at - 1)).toBe(ENCORE)
  // le run encore vivant à une lecture plus vieille que le relevé : compté une fois, daté du relevé (la plus vieille source qui le donne encore)
  const e = withMachines(RELEVE('cadence', 'L1003', NOW - 20 * 60_000), BOARD(VIEW('dark-blue', [RUN('L1003')], { readAt: NOW - 21 * 60_000 + 30_000 })), NOW + 0)
  expect(e?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: 'L1003' }])
  expect(e?.at).toBe(NOW - 20 * 60_000)
})

test('2e revue L1120 — deux runs différents ne passent pas pour le même : l’id d’abord, sinon le lot avec le projet connu des deux côtés', () => {
  const B = (...runs: MachineRun[]) => BOARD(VIEW('dark-blue', runs, { readAt: NOW - 10_000 }))
  const idDe = (id: string, lot: string, etat: string, repo: string | null = '/home/s/dev/cadence'): MachineRun => ({ ...RUN(lot, etat, repo), id })
  // le run du relevé a un id : la lecture qui liste cet id fini l'efface, même sans dépôt nommé ; un autre id du même lot (relancé) ne l'efface pas
  expect(LINE(withMachines(RELEVE('cadence', 'L1003', NOW - 60_000, 'r1'), B(idDe('r1', 'L1003', 'integre', null)), NOW))).toBe(VERT)
  expect(LINE(withMachines(RELEVE('cadence', 'L1003', NOW - 60_000, 'r1'), B(idDe('r2', 'L1003', 'integre')), NOW))).toBe(ENCORE)
  // même id, deux dépôts nommés différents (deux dépôts lancés à la même seconde) : deux runs
  expect(LINE(withMachines(RELEVE('eywa', 'L5', NOW - 60_000, 'r1'), B(idDe('r1', 'L5', 'integre')), NOW))).toBe(ENCORE)
  // relevé sans id, lecture sans dépôt nommé : L5 fini peut être celui d'un autre projet, le run reste
  expect(LINE(withMachines(RELEVE('eywa', 'L5', NOW - 60_000), B(idDe('r9', 'L5', 'integre', null)), NOW))).toBe(ENCORE)
  expect(LINE(withMachines(RELEVE('eywa', 'L5', NOW - 60_000), B(idDe('r9', 'L5', 'integre', '/home/s/dev/eywa')), NOW))).toBe(VERT)
  // seul le run listé est effacé : son voisin du même relevé reste, la date dite est la sienne
  const deux: EngineSeen = ENGINE([{ machine: 'dark-blue', projet: 'cadence', lot: 'L1' }, { machine: 'dark-blue', projet: 'cadence', lot: 'L2' }], {
    at: NOW - 30 * 60_000,
    releves: [{ machine: 'dark-blue', projet: 'cadence', lot: 'L1', at: NOW - 30 * 60_000 }, { machine: 'dark-blue', projet: 'cadence', lot: 'L2', at: NOW - 30 * 60_000 }],
  })
  const e = withMachines(deux, B(idDe('r1', 'L1', 'integre')), NOW)
  expect(e?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: 'L2' }])
  expect(LINE(e)).toBe("▶ tourne encore : 1 run du moteur (dark-blue 1, état d'il y a 30 min)")
})

test('2e revue L1120 (majeur 2, second avis) — une sous-tâche Q4/accueil-4 déléguée sur mini-blue : un seul run, pas un sous son lot et un sous son id', () => {
  const e = engineOf({ runs: [{ machine: 'mini-blue', projet: 'maritime-atlas', lot: 'Q4/accueil-4', run: '20261209150000-1' }], revues: 0, actif: false, at: 1000, illisible: false })
  const runs = parseListe('# maritime-atlas\n20261209150000-1  en-cours  Lot Q4/accueil-4')
  const vu = withMachines(e, { config: 'c', local: 'big-blue', remote: [{ name: 'mini-blue', local: false, agents: [], error: null, readAt: 1000, runs }] }, 1000)
  expect(engineRunRows(vu)).toEqual(['▶ sur mini-blue : maritime-atlas:Q4/accueil-4'])
  expect(closeLine({ session: false, runs: 0, agents: 0, commands: 0, holds: 0, bench: false, engine: vu }, 0, 1000).text).toBe('▶ tourne encore : 1 run du moteur (mini-blue 1)')
  // témoins : un autre id sans ce lot, ou le même id dans un autre dépôt nommé, est un autre run
  const autre = parseListe('# maritime-atlas\n20261209150000-2  en-cours  une demande sans lot')
  expect(withMachines(e, { config: 'c', local: 'big-blue', remote: [{ name: 'mini-blue', local: false, agents: [], error: null, readAt: 1000, runs: autre }] }, 1000)?.runs).toHaveLength(2)
  const ailleurs = parseListe('# eywa\n20261209150000-1  en-cours  Lot Q4/accueil-4')
  expect(withMachines(e, { config: 'c', local: 'big-blue', remote: [{ name: 'mini-blue', local: false, agents: [], error: null, readAt: 1000, runs: ailleurs }] }, 1000)?.runs).toHaveLength(2)
  // le lot d'une sous-tâche est lu dans la demande : sans id côté moteur, le run est encore reconnu par son lot ; par son id seul quand la demande ne le cite pas
  expect(runs[0]?.lot).toBe('Q4/accueil-4')
  const sansId = engineOf({ runs: [{ machine: 'mini-blue', projet: 'maritime-atlas', lot: 'Q4/accueil-4' }], revues: 0, actif: false, at: 1000, illisible: false })
  expect(withMachines(sansId, { config: 'c', local: 'big-blue', remote: [{ name: 'mini-blue', local: false, agents: [], error: null, readAt: 1000, runs }] }, 1000)?.runs).toHaveLength(1)
  const sansLot = parseListe('# maritime-atlas\n20261209150000-1  en-cours  une demande sans lot')
  expect(withMachines(e, { config: 'c', local: 'big-blue', remote: [{ name: 'mini-blue', local: false, agents: [], error: null, readAt: 1000, runs: sansLot }] }, 1000)?.runs).toHaveLength(1)
  expect(withMachines(sansId, { config: 'c', local: 'big-blue', remote: [{ name: 'mini-blue', local: false, agents: [], error: null, readAt: 1000, runs: sansLot }] }, 1000)?.runs).toHaveLength(2)
})

test('revue L1120 — projetOf : le dossier du dépôt, sans le préfixe d’un clone de machine ni son lot ; un projet à tiret garde son nom', () => {
  expect(projetOf('/srv/dev/cadence', 'L1')).toBe('cadence')
  expect(projetOf('/home/s/dev/.bb-cadence-L1193', 'L1193')).toBe('cadence')
  expect(projetOf('/home/s/dev/.bb-maritime-atlas-Q4_accueil-4', 'Q4/accueil-4')).toBe('maritime-atlas')
  expect(projetOf('/home/s/dev/maritime-atlas', 'L1')).toBe('maritime-atlas')
  expect(projetOf(null, 'L1')).toBe('')
})
