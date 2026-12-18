import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import type { Mounted, TestBody } from 'claude-code/testing'
import { test } from './kit'

import { BANC_READER, DELIVERIES, LAST_DELIVERIES, PLAN_STAMPS } from '../hooks/collect'
import { VERSIONS } from '../hooks/versions'
import type { LotsRow, TourLot, Wave } from '../types'

/** Minuterie du moteur de test (absente des types du module) : laisse se poser un travail lancé sans être attendu. */
declare function setTimeout(fn: () => void, ms?: number): unknown

const PLUGIN = 'cadence-hud'
const settle = () => new Promise<void>(resolve => setTimeout(() => resolve(), 50))
const lot = (id: string, status: 'todo' | 'doing' = 'todo', extra: Partial<TourLot> = {}): TourLot => ({ id, title: `Titre ${id}`, status, after: [], ...extra })
const row = (project: string, lots: TourLot[]) => ({ project, doing: [], drift: [], notes: [], next: null, repo: [], progress: { done: 0, doing: 1, todo: 1, added7: 0 }, lots })
const TOUR = [row('cadence', [lot('L401', 'doing'), lot('L401/1', 'doing', { parent: 'L401' }), lot('L401/2', 'todo', { parent: 'L401' }), lot('L402', 'todo', { after: ['L400', 'L401'] })]), row('ol', [lot('L80')])]

/** Une vague telle que la rendait le collecteur d'avant L855 (retrait des vagues R6) : le mod ne la lit plus, les cas qui la passent le prouvent. */
const WAVE: Wave = {
  id: 'w1', pid: 1, cwd: '/p', cap: 2, started: '2026-10-07T19:03:10.939Z', status: 'running', live: true, budget: 1_000_000, consumed: 1,
  lots: [{ project: 'ol', repo: '/p/ol', lot: 'L80', title: 't', status: 'reviewing', pass: 0, model: 'sonnet', next: null, steps: 1, step: null }],
}

/** La réponse du tour : un code et une sortie (stderr facultatif), ou un rejet de process.run (`deny` : commande non lancée, ou délai dépassé). */
type Cadence = { exitCode: number; stdout: string; stderr?: string } | { deny: string }

/** Monte le mod comme une session, avec un moteur simulé : état en mémoire, panneaux ouverts, processus pilotés par le test. */
const session = async ($: Parameters<TestBody>[0], on: On, setup: { tour?: (argv: string[]) => Cadence | Promise<Cadence>; /** les vagues que rendrait un collecteur d'avant L855 (`waves`, `ended`) */ waves?: Wave[]; stamps?: () => string; deliveries?: () => string; last?: () => string; perf?: () => Cadence; refuse?: string; kv?: [string, unknown][]; raf?: (argv: string[], cwd: string | undefined) => { exitCode: number; stderr: string }; priority?: (argv: string[], cwd: string | undefined) => { exitCode: number; stdout: string; stderr: string }; banc?: string[]; /** la réponse de `git rev-parse --is-inside-work-tree` (L687) ; absente, un dépôt */ git?: (argv: string[]) => { exitCode: number; stdout: string; stderr: string }; /** L1171 : la sortie du lecteur des versions (VERSIONS) ; absente, cadence 3.2.1 servi par 64f1bb51fd30 */ versions?: () => Cadence; /** L1171 : le plugin.json du mod, ou l'échec de sa lecture */ manifest?: () => string | Error } = {}) => {
  const versions = { current: setup.versions ?? ((): Cadence => ({ exitCode: 0, stdout: JSON.stringify({ version: '3.2.1', service: '64f1bb51fd30', enService: true }) })) }
  const manifest = { current: setup.manifest ?? ((): string | Error => '{"name":"cadence-hud","version":"0.9.1"}') }
  on('fs.read', (_$, e) => {
    const path = (e as unknown as { path: string }).path
    const m = path.endsWith('/.claude-plugin/plugin.json') ? manifest.current() : new Error(`ENOENT ${path}`)
    if (m instanceof Error) return { deny: m.message } as never
    return { value: m } as never
  })
  const store = new Map<string, { value: unknown; version: number }>()
  const open = new Set<string>()
  const opened: unknown[] = []
  const runs: string[][] = []
  const clock = mock.clock(on)
  const tour = { current: setup.tour ?? ((_argv: string[]): Cadence => ({ exitCode: 0, stdout: JSON.stringify(TOUR) })) }
  const stamps = { current: setup.stamps ?? ((): string => '{}') }
  const waves = { current: setup.waves ?? [] }
  on('state.get', (_$, e) => ({ value: store.get(e.key) ?? { value: undefined, version: 0 } }) as never)
  on('state.set', (_$, e) => {
    const version = (store.get(e.key)?.version ?? 0) + 1
    store.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } } as never
  })
  const kv = new Map<string, unknown>(setup.kv ?? [])
  on('store.get', (_$, e) => ({ value: kv.get(e.key) }) as never)
  on('store.set', (_$, e) => {
    kv.set(e.key, e.value)
    return { value: undefined } as never
  })
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('ui.open', (_$, e) => {
    opened.push(e)
    if (setup.refuse !== undefined) return { value: { isPlaced: false, reason: setup.refuse } } as never
    open.add(e.id)
    return { value: { isPlaced: true } } as never
  })
  on('ui.close', (_$, e) => {
    open.delete(e.id)
    return { value: undefined } as never
  })
  on('ui.panes', () => ({ value: [...open].map(id => ({ id, title: 'Lots', isShown: true, isFocused: false, isPlaced: true })) }) as never)
  on('process.run', async (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    runs.push(argv)
    if (argv[0] === 'git') return { value: (setup.git ?? (() => ({ exitCode: 0, stdout: 'true\n', stderr: '' })))(argv) } as never
    if (argv[0] === 'raf') {
      const r = (setup.raf ?? (() => ({ exitCode: 0, stderr: '' })))(argv, (e as unknown as { init?: { cwd?: string } }).init?.cwd)
      return { value: { exitCode: r.exitCode, stdout: '', stderr: r.stderr } } as never
    }
    if (argv[0] === 'cadence' && argv[1] === 'lead' && argv[2] === 'priority') {
      const r = (setup.priority ?? (() => ({ exitCode: 0, stdout: 'placé', stderr: '' })))(argv, (e as unknown as { init?: { cwd?: string } }).init?.cwd)
      return { value: r } as never
    }
    if (argv[0] === 'cadence' && argv[1] === 'perf') {
      const r = (setup.perf ?? (() => ({ exitCode: 1, stdout: '' })))()
      return { value: { ...r, stderr: '' } } as never
    }
    if (argv[0] === 'cadence') {
      const r = await tour.current(argv)
      if ('deny' in r) return { deny: r.deny } as never
      return { value: { stderr: '', ...r } } as never
    }
    if (argv[3] === VERSIONS) {
      const r = versions.current()
      if ('deny' in r) return { deny: r.deny } as never
      return { value: { stderr: '', ...r } } as never
    }
    if (argv[3] === BANC_READER) return { value: { exitCode: 0, stdout: JSON.stringify({ h: setup.banc ?? null, c: null }), stderr: '' } } as never
    if (argv[3] === LAST_DELIVERIES) return { value: { exitCode: 0, stdout: (setup.last ?? (() => '[]'))(), stderr: '' } } as never
    if (argv[3] === DELIVERIES) return { value: { exitCode: 0, stdout: (setup.deliveries ?? (() => '[]'))(), stderr: '' } } as never
    if (argv[3] === PLAN_STAMPS) return { value: { exitCode: 0, stdout: stamps.current(), stderr: '' } } as never
    return { value: { exitCode: 0, stdout: JSON.stringify({ waves: waves.current, ended: waves.current.map(w => ({ ...w, live: false })), holds: [], cap: 2 }), stderr: '' } } as never
  })
  await $.session.start({ cwd: '/x', surface: 'terminal', isInteractive: true } as never)
  await settle()
  const tours = () => runs.filter(a => a[0] === 'cadence' && a[1] === 'lead' && a[2] === 'tour')
  const priorities = () => runs.filter(a => a[0] === 'cadence' && a[1] === 'lead' && a[2] === 'priority')
  const perfs = () => runs.filter(a => a[0] === 'cadence' && a[1] === 'perf')
  // laisse finir la lecture que l'ouverture lance sans l'attendre : un test qui s'arrête avant la verrait aboutir après le déchargement du mod
  const hud = async (args: string, columns = 140) => {
    const answer = await $.command.run({ command: 'hud', args, presentation: { columns, isFullscreen: true } } as never)
    await settle()
    return answer
  }
  const advance = async (ms: number) => {
    await clock.advance(ms)
    await settle()
  }
  /** Monte le panneau des lots : le seul endroit qui appelle `$.ui.mount`. */
  const mountPane = (surface: 'terminal' | 'desktop' | 'mobile' | 'vscode', isFocused: boolean, bodyColumns: number, bodyRows: number): Promise<Mounted<'desktop' | 'terminal', 'Pane'>> =>
    $.ui.mount({
      plugin: PLUGIN,
      surface,
      component: 'Pane',
      requestId: 'lots',
      props: { title: 'Lots', isFocused, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows }, view: {} },
    } as never) as never
  /** Les textes du panneau monté, ceux que dessinent les régions Client (un projet chacune) comprises. */
  const textsOf = async (ui: Pick<Mounted<'desktop' | 'terminal', 'Pane'>, 'drawn' | 'findAll'>) => {
    await ui.drawn() // le dessin suit les écritures d'état avant la lecture
    const own = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const regions = await Promise.all((await ui.findAll({ type: 'Client' })).map(async c => (await ui.findAll({ type: 'Text', in: c.key } as never)).map(t => t.text ?? '')))
    return [...own, ...regions.flat()]
  }
  const draw = async (bodyColumns = 70, bodyRows = 30, surface: 'terminal' | 'desktop' | 'mobile' | 'vscode' = 'terminal') => {
    const ui = await mountPane(surface, false, bodyColumns, bodyRows)
    const texts = await textsOf(ui)
    const buttons = await ui.findAll({ type: 'Button' })
    await ui.unmount()
    return { texts, text: [...buttons.map(b => b.text ?? ''), ...texts].join('\n'), buttons }
  }
  /** Appuie sur un Button du panneau par sa clé, puis laisse se poser le travail lancé (la bascule d'un lot à sous-lots n'est un Button que sur une surface sans région Client : `mobile`). */
  const pressKey = async (key: string, surface: 'terminal' | 'desktop' | 'mobile' | 'vscode' = 'terminal') => {
    const ui = await mountPane(surface, false, 70, 60)
    await ui.press({ key })
    await ui.unmount()
    await settle()
  }
  /** Appuie sur le Button du projet (clic, ou Entrée sous le focus : même appui). */
  const press = async (project: string) => {
    const ui = await mountPane('terminal', false, 70, 60)
    await ui.press({ key: `fold:${project}` })
    await ui.unmount()
    await settle()
  }
  /** Les boîtes du nom de chaque projet dans la région des projets : celles de clé `name:<projet>`. */
  const projectBoxes = async (bodyColumns: number, bodyRows: number, surface: 'terminal' | 'desktop') => {
    const ui = await mountPane(surface, false, bodyColumns, bodyRows)
    await ui.drawn()
    const region = (await ui.findAll({ type: 'Client' })).find(c => c.key === 'projects')
    const boxes = (await ui.findAll({ type: 'Box', in: region?.key } as never)) as unknown as { key?: string; props?: { width?: unknown; flexShrink?: unknown }; text?: string }[]
    await ui.unmount()
    return boxes.filter(b => b.key?.startsWith('name:')).map(b => ({ text: b.text ?? '', width: b.props!.width, flexShrink: b.props!.flexShrink }))
  }
  const rafs = () => runs.filter(a => a[0] === 'raf')
  /** Le dernier mot du panneau sur un déplacement, lu sur un montage neuf (le texte de `gestures` porte aussi celui d'avant, sur le montage des gestes). */
  const notice = async () => (await draw()).texts.find(t => /^[✔•✖] /.test(t))
  /** Joue des gestes sur le panneau monté, comme la personne : chaque région Client reçoit sa taille (`rows` : les lignes du projet « cadence »), puis `act` ; rend le texte dessiné à la fin. */
  const gestures = async (act: (ui: Mounted<'desktop' | 'terminal', 'Pane'>) => Promise<void>, surface: 'terminal' | 'desktop' | 'mobile' | 'vscode' = 'desktop', rows = 4, region = 'lots:cadence') => {
    // sans Client (mobile, éditeur) le montage n'a ni pointeur, ni clavier, ni taille : `act` n'y est pas joué, seul le dessin est lu
    const hasClient = surface === 'desktop' || surface === 'terminal'
    const ui = await mountPane(surface, true, 70, 60)
    if (hasClient) {
      await ui.resize({ columns: 70, rows, in: region })
      await act(ui)
    }
    await settle()
    // le montage ne suit pas les écritures d'état (comme `press`, qui remonte pour relire) : le résultat est lu sur un montage neuf, les régions Client sur celui des gestes
    const live = await textsOf(ui)
    await ui.unmount()
    const fresh = await mountPane(surface, true, 70, 60)
    const text = [...live, ...(await textsOf(fresh))].join('\n')
    await fresh.unmount()
    return text
  }
  return { rafs, priorities, gestures, notice, kv, press, pressKey, store, open, opened, runs, tours, perfs, tour, stamps, hud, advance, draw, projectBoxes, clock, versions, manifest }
}

const CLOSE_HELP = '/hud lots pour fermer'

test('R16 — /hud lots ouvre puis ferme le panneau', async ($, on) => {
  const s = await session($, on)
  const first = await s.hud('lots')
  expect(first.text).toMatch(/ouvert/)
  expect(s.opened).toMatchObject([{ id: 'lots', title: 'Lots' }])
  expect(s.open.has('lots')).toBe(true)
  const second = await s.hud('lots')
  expect(second.text).toMatch(/fermé/)
  expect(s.open.has('lots')).toBe(false)
})

test('R16 — le panneau n’est jamais ouvert de lui-même', async ($, on) => {
  const s = await session($, on)
  await s.advance(5_000)
  expect(s.opened).toEqual([])
})

test('R16 — argument inconnu : la réponse cite lots', async ($, on) => {
  const s = await session($, on)
  expect((await s.hud('lot')).text).toBe('argument inconnu : lot (attendu : cmd, lots, machines, panneau)')
  expect(s.opened).toEqual([])
})

test('R19 — à 60 colonnes la commande ouvre quand même le panneau : le moteur le place', async ($, on) => {
  const s = await session($, on)
  expect((await s.hud('lots', 60)).text).toMatch(/ouvert/)
  expect(s.opened).toMatchObject([{ id: 'lots', title: 'Lots' }])
  expect(s.open.has('lots')).toBe(true)
})

test('R19 — le moteur ne place pas le panneau : la commande donne sa raison, rien n’est ouvert', async ($, on) => {
  const s = await session($, on, { refuse: 'pas de place' })
  expect((await s.hud('lots', 140)).text).toBe('panneau des lots non placé : pas de place')
  expect(s.open.has('lots')).toBe(false)
})

test('R19 — un panneau déjà ouvert se ferme même si le terminal s’est rétréci', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots', 140)
  expect((await s.hud('lots', 80)).text).toMatch(/fermé/)
  expect(s.open.has('lots')).toBe(false)
})

test('R2 — avant la première lecture : message de lecture, pas de liste', async ($, on) => {
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => (release = resolve))
  const s = await session($, on, { tour: async () => (await gate, { exitCode: 0, stdout: JSON.stringify(TOUR) }) })
  await s.hud('lots')
  await settle()
  const d = await s.draw()
  expect(d.text).toContain('Lecture des plans…')
  expect(d.text).not.toContain('L401')
  expect(d.text).toContain(CLOSE_HELP)
  release()
  await settle()
})

test('R3 — cadence absent : message d’erreur, pas de liste', async ($, on) => {
  const s = await session($, on, { tour: () => ({ exitCode: 127, stdout: '' }) })
  await s.hud('lots')
  await settle()
  const d = await s.draw()
  expect(d.text).toContain('Lots illisibles : cadence lead tour, code 127. Nouvelle lecture dans une minute.')
  expect(d.text).not.toContain('L401')
  expect(d.text).toContain(CLOSE_HELP)
})

test('R3 — sortie illisible : message d’erreur', async ($, on) => {
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: 'pas du json' }) })
  await s.hud('lots')
  await settle()
  expect((await s.draw()).text).toContain('Lots illisibles : cadence lead tour, sortie illisible.')
})

test('R3 — elle relit au cycle suivant, sans bouton', async ($, on) => {
  const ok = { current: false }
  const s = await session($, on, { tour: () => (ok.current ? { exitCode: 0, stdout: JSON.stringify(TOUR) } : { exitCode: 127, stdout: '' }) })
  await s.hud('lots')
  await settle()
  expect((await s.draw()).buttons).toEqual([])
  ok.current = true
  await s.advance(60_000)
  expect((await s.draw()).text).toContain('L401')
})

test('R1 — aucun lot non clos : le message d’état vide s’affiche, pas de liste', async ($, on) => {
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify([row('cadence', [])]) }) })
  await s.hud('lots')
  await settle()
  const d = await s.draw()
  expect(d.text).toContain('Aucun lot non clos dans les projets de ce dossier.')
  // L1171 (D-65) : chaque projet du tour garde sa ligne et sa barre, même sans lot non clos ; aucune ligne de lot
  expect(d.texts.filter(t => t === 'cadence')).toHaveLength(1)
  expect(d.text).toMatch(/^ {2}[▮▯]{10} 0\/2 · 0 lot non clos$/m)
  expect(d.text).not.toMatch(/L\d+/)
  expect(d.text).toContain(CLOSE_HELP)
})

test('R14 — lignes sans champ lots : message « cadence trop ancien », pas l’état vide', async ($, on) => {
  const old = [{ project: 'cadence', progress: { done: 1, doing: 1, todo: 1, added7: 0 } }]
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(old) }) })
  await s.hud('lots')
  await settle()
  const d = await s.draw()
  expect(d.text).toContain('Lots indisponibles : cadence est trop ancien, mettez-le à jour.')
  expect(d.text).not.toContain('Aucun lot non clos')
  expect(d.text).toContain(CLOSE_HELP)
})

test('R4 — le panneau dessine un bloc par projet, ses lots en arbre et les after:', async ($, on) => {
  const s = await session($, on, { kv: [['lotsViews', { 'open:cadence#L401': true }]] })
  await s.hud('lots')
  await settle()
  const d = await s.draw()
  expect(d.buttons.map(b => b.text)).toEqual(['▾ cadence', '▾ ol']) // dans la région Client (terminal), la bascule ▾ d'un lot n'est pas un Button : la région reçoit l'appui (L402 × L411)
  expect(d.text).toContain(' ▾L401')
  expect(d.text).toContain('2 sous-lots')
  const mobile = await s.draw(70, 30, 'mobile')
  expect(mobile.buttons.map(b => b.text)).toEqual(['▾ cadence', ' ▾L401', '▾ ol']) // sans région Client, la bascule est un Button
  expect(d.texts.some(t => /^\s*2 lots non clos$/.test(t))).toBe(true)
  expect(d.texts.some(t => /^\s*1 lot non clos$/.test(t))).toBe(true)
  expect(d.text).toContain('├')
  expect(d.text).toContain('└')
  expect(d.text).toContain('after: L400 L401')
  expect(d.text).toContain('L401/1')
  expect(d.text).toContain('◌ en sommeil')
  expect(d.text).toContain(CLOSE_HELP)
})

test('R8 — les lots n’ont pas de bouton (leur région Client réordonne), seuls les noms de projet se replient (L409, L402)', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  await settle()
  const d = await s.draw()
  expect(d.buttons.map(b => b.key)).toEqual(['fold:cadence', 'fold:ol'])
  expect(d.text).toContain('glisser un lot, ou Alt+↑ / Alt+↓')
})

test('R8 — l’heure de dernière lecture est affichée', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  await settle()
  expect((await s.draw()).text).toMatch(/lu à \d\d:\d\d/)
})

test('R9 — relecture en échec : le dernier tableau reste affiché', async ($, on) => {
  const ok = { current: true }
  const s = await session($, on, { tour: () => (ok.current ? { exitCode: 0, stdout: JSON.stringify(TOUR) } : { exitCode: 1, stdout: '' }) })
  await s.hud('lots')
  await settle()
  ok.current = false
  await s.advance(60_000)
  expect(s.tours().length).toBeGreaterThan(1)
  const d = await s.draw()
  expect(d.text).toContain('L401')
  expect(d.text).not.toContain('Lots illisibles')
  expect(d.text).toMatch(/lu à \d\d:\d\d · relecture en échec/) // L1164 : le dernier tableau reste, daté, et l'échec de la relecture est dit
})

const PANNEAU = ['cadence', 'lead', 'tour', '/x', '--json', '--panneau']
const COMPLET = ['cadence', 'lead', 'tour', '/x', '--json']
/** Ce que répond un cadence d'avant L1164 (parseArgs strict, cli.ts) à une option qu'il ne connaît pas. */
const inconnue = (option: string): Cadence => ({ exitCode: 2, stdout: '', stderr: `raf: Unknown option '${option}'. To specify a positional argument starting with a '-', place it at the end of the command after '--'. (un texte qui commence par « - » se passe après « -- »)\n` })

test('L1164 — le tour est lu en mode panneau ; un cadence qui ne connaît pas --panneau est relancé sans, et retenté en mode panneau à la lecture suivante', async ($, on) => {
  const s = await session($, on, { tour: argv => (argv.includes('--panneau') ? inconnue('--panneau') : { exitCode: 0, stdout: JSON.stringify(TOUR) }) })
  await s.hud('lots')
  await settle()
  expect(s.tours()).toEqual([PANNEAU, COMPLET])
  const d = await s.draw()
  expect(d.text).toContain('L401')
  expect(d.text).not.toContain('relecture en échec')
  s.tour.current = () => ({ exitCode: 0, stdout: JSON.stringify(TOUR) }) // cadence mis à jour pendant la session
  await s.advance(60_000)
  expect(s.tours().slice(2)).toEqual([PANNEAU]) // rien n'est retenu du refus : le mode panneau sert dès la lecture suivante
})

for (const [cas, answer, why] of [
  ['un autre refus en code 2', { exitCode: 2, stdout: '', stderr: 'raf: --panneau ne va qu\'avec --json\n' }, "code 2 : raf: --panneau ne va qu'avec --json"],
  ['une autre option inconnue', inconnue('--panneaux'), "code 2 : raf: Unknown option '--panneaux'."],
  ['le même texte en code 1', { exitCode: 1, stdout: '', stderr: "Unknown option '--panneau'\n" }, "code 1 : Unknown option '--panneau'"],
] as const) {
  test(`L1164 — pas de repli sans le refus exact de --panneau (${cas}) : la cause est dite, le tour n'est pas relancé`, async ($, on) => {
    const s = await session($, on, { tour: () => answer })
    await s.hud('lots')
    await settle()
    expect(s.tours()).toEqual([PANNEAU])
    expect((await s.draw()).text).toContain(`Lots illisibles : cadence lead tour, ${why}`)
  })
}

test('L1164 — le délai dépassé se dit « pas de réponse en 60 s », une commande qui ne démarre pas « lancement impossible »', async ($, on) => {
  const s = await session($, on, { tour: () => ({ deny: 'spawn cadence ENOENT' }) })
  await s.hud('lots')
  await settle()
  expect((await s.draw()).text).toMatch(/Lots illisibles : cadence lead tour, lancement impossible : .*spawn cadence ENOENT\. Nouvelle lecture dans une minute\./)
  s.tour.current = async () => {
    await s.clock.advance(60_000) // le moteur coupe la commande au délai : 60 s ont passé quand le rejet arrive
    return { deny: 'timed out after 60000 ms' }
  }
  await s.advance(60_000)
  const d = await s.draw()
  expect(d.text).toContain('Lots illisibles : cadence lead tour, pas de réponse en 60 s. Nouvelle lecture dans une minute.')
  expect(d.text).not.toContain('lancement impossible')
})

test('L1164 — invariant 5 : un délai dépassé après une lecture réussie garde le tableau, daté, et dit l’échec ; la lecture réussie suivante efface l’échec', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  await settle()
  const first = (await s.draw()).text.match(/lu à (\d\d:\d\d)/)?.[1]
  expect(first).toBeDefined()
  s.tour.current = async () => {
    await s.clock.advance(60_000)
    return { deny: 'timed out after 60000 ms' }
  }
  await s.advance(60_000)
  const failed = await s.draw()
  expect(failed.text).toContain('L401')
  expect(failed.text).toContain(`lu à ${first} · relecture en échec`) // l'heure reste celle de la lecture réussie, pas celle de l'échec
  expect(failed.text).not.toContain('Lots illisibles')
  s.tour.current = () => ({ exitCode: 0, stdout: JSON.stringify([row('ol', [lot('L81')])]) })
  await s.advance(60_000)
  const again = await s.draw()
  expect(again.text).toContain('L81')
  expect(again.text).not.toContain('L401')
  expect(again.text).not.toContain('relecture en échec')
  expect(again.text.match(/lu à (\d\d:\d\d)/)?.[1]).not.toBe(first)
})

test('R7 — un projet en erreur dans le panneau : son message, les autres projets présents', async ($, on) => {
  const rows = [{ project: 'cassé', error: 'raf.yaml ligne 12 : YAML invalide', doing: [], drift: [], notes: [], next: null, repo: [], progress: { done: 0, doing: 0, todo: 0, added7: 0 } }, ...TOUR]
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(rows) }) })
  await s.hud('lots')
  await settle()
  const d = await s.draw()
  expect(d.text).toContain('illisible : raf.yaml ligne 12 : YAML invalide')
  expect(d.text).toContain('L401')
})

const FOOTER_STATES: [string, () => Cadence][] = [
  ['vide', () => ({ exitCode: 0, stdout: '[]' })],
  ['erreur', () => ({ exitCode: 127, stdout: '' })],
  ['cadence trop ancien', () => ({ exitCode: 0, stdout: JSON.stringify([{ project: 'a', progress: {} }]) })],
  ['chargé', () => ({ exitCode: 0, stdout: JSON.stringify(TOUR) })],
]
for (const [state, tour] of FOOTER_STATES) {
  test(`R16 — le pied rappelle la commande dans l’état ${state}`, async ($, on) => {
    const s = await session($, on, { tour })
    await s.hud('lots')
    await settle()
    expect((await s.draw()).text).toContain(CLOSE_HELP)
  })
}

test('R17 — le panneau coupe l’arbre à la hauteur du corps : « … +N lots de plus »', async ($, on) => {
  const many = row('p', Array.from({ length: 12 }, (_, i) => lot(`L${i + 1}`)))
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify([many]) }), kv: [['lotsViews', { 'more:p': true }]] })
  await s.hud('lots')
  await settle()
  const d = await s.draw(70, 6)
  expect(d.text).toContain('… +11 lots de plus')
  expect(d.text).toContain(CLOSE_HELP)
})

test('R13 — le dossier de la session', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  await settle()
  expect(s.tours()[0]).toEqual(['cadence', 'lead', 'tour', '/x', '--json', '--panneau'])
})

test('R12 — plan modifié : relecture avant la minute', async ($, on) => {
  const mtime = { current: 1 }
  const s = await session($, on, { stamps: () => JSON.stringify({ '/x/a/.cadence/raf.yaml': mtime.current }) })
  await s.hud('lots')
  await settle()
  const before = s.tours().length
  mtime.current = 2
  await s.advance(5_000)
  expect(s.tours().length).toBe(before + 1)
})

test('R12 — rien de changé : pas de relecture', async ($, on) => {
  const s = await session($, on, { stamps: () => JSON.stringify({ '/x/a/.cadence/raf.yaml': 1 }) })
  await s.hud('lots')
  await settle()
  const before = s.tours().length
  await s.advance(5_000)
  await s.advance(5_000)
  expect(s.tours().length).toBe(before)
  await s.advance(60_000)
  expect(s.tours().length).toBe(before + 1)
})

test('R12 — panneau fermé : aucune date de plan n’est lue', async ($, on) => {
  const s = await session($, on)
  await s.advance(5_000)
  expect(s.runs.filter(a => a[3] === PLAN_STAMPS)).toEqual([])
})

// ── L409 : replier / déplier un projet ─────────────────────────────────────────────────────────────────────────────

const big = row('maritime', Array.from({ length: 25 }, (_, i) => lot(`M${i + 1}`, i === 0 ? 'doing' : 'todo')))
const OPEN_BIG: [string, unknown][] = [['lotsViews', { 'more:maritime': true }]]
const BIG_TOUR = () => ({ exitCode: 0, stdout: JSON.stringify([big, ...TOUR]) })

test('R1 — le panneau montre maritime (25 lots) replié, les autres projets déployés', async ($, on) => {
  const s = await session($, on, { tour: BIG_TOUR })
  await s.hud('lots')
  const { text } = await s.draw()
  expect(text).toMatch(/▸ maritime/)
  expect(text).toMatch(/25 lots non clos · 1 en cours/)
  expect(text).not.toMatch(/M2\b/)
  expect(text).toMatch(/▾ ol/)
  expect(text).toMatch(/L80/)
})

test('R5 — l’appui sur le nom du projet le déplie, un second le replie', async ($, on) => {
  const s = await session($, on, { tour: BIG_TOUR, kv: OPEN_BIG })
  await s.hud('lots')
  expect((await s.draw()).buttons.map(b => b.key)).toContain('fold:maritime')
  await s.press('maritime')
  const open = await s.draw(70, 80)
  expect(open.text).toMatch(/▾ maritime/)
  expect(open.text).toMatch(/M25/)
  await s.press('maritime')
  expect((await s.draw()).text).not.toMatch(/M25/)
})

test('R6 — l’état est gardé : fermer puis rouvrir le panneau, et une nouvelle session, le retrouvent', async ($, on) => {
  const s = await session($, on, { tour: BIG_TOUR, kv: OPEN_BIG })
  await s.hud('lots')
  await s.draw()
  await s.press('maritime')
  expect(s.kv.get('lotsFolds')).toEqual({ maritime: false })
  await s.hud('lots')
  await s.hud('lots')
  expect((await s.draw(70, 80)).text).toMatch(/M25/)
})

test('R6 — une nouvelle session relit le choix gardé', async ($, on) => {
  const s = await session($, on, { tour: BIG_TOUR, kv: [['lotsFolds', { maritime: false, ol: true }], ...OPEN_BIG] })
  await s.hud('lots')
  const { text } = await s.draw(70, 80)
  expect(text).toMatch(/M25/)
  expect(text).toMatch(/▸ ol/)
  expect(text).not.toMatch(/L80/)
})

test('R7 — /hud lots <projet> bascule le projet au clavier ; un nom inconnu est dit', async ($, on) => {
  const s = await session($, on, { tour: BIG_TOUR, kv: OPEN_BIG })
  await s.hud('lots')
  await s.draw()
  expect((await s.hud('lots maritime')).text).toBe('maritime déplié.')
  expect((await s.draw(70, 80)).text).toMatch(/M25/)
  expect((await s.hud('lots maritime')).text).toBe('maritime replié.')
  expect((await s.hud('lots nimporte')).text).toBe('projet inconnu : nimporte (projets : maritime, cadence, ol)')
})

test('R7 — /hud lots <projet> avant la première lecture : « pas encore lu », pas « projet inconnu »', async ($, on) => {
  // le tour est retenu, pas abandonné : un tour qui ne répond jamais reviendrait au délai du mod (20 s), après le déchargement du module, et le fichier de tests finirait sur un rejet sans preneur dès qu'il dure plus de 20 s (sous charge)
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => (release = resolve))
  const s = await session($, on, { tour: async () => (await gate, { exitCode: 0, stdout: JSON.stringify(TOUR) }) })
  const text = (await s.hud('lots maritime')).text
  expect(text).toMatch(/pas encore lus/)
  expect(text).not.toMatch(/inconnu/)
  release()
  await settle()
})

// ── L411 : cinq lots par projet, sous-lots repliés, états gardés ───────────────────────────────────────────────────

const ten = row('dix', Array.from({ length: 10 }, (_, i) => lot(`D${i + 1}`)))
const TEN_TOUR = () => ({ exitCode: 0, stdout: JSON.stringify([ten, ...TOUR]) })

test('R1 — le panneau montre cinq lots d’un projet de dix et le bouton « + 5 lots »', async ($, on) => {
  const s = await session($, on, { tour: TEN_TOUR })
  await s.hud('lots')
  const { text, buttons } = await s.draw(70, 80)
  expect(text).toMatch(/D5\b/)
  expect(text).not.toMatch(/D6\b/)
  expect(text).toMatch(/\+ 5 lots/)
  expect(buttons.map(b => b.key)).toContain('more:dix')
})

test('R2 — l’appui sur « + 5 lots » montre le reste, « moins » le replie', async ($, on) => {
  const s = await session($, on, { tour: TEN_TOUR })
  await s.hud('lots')
  await s.draw()
  await s.pressKey('more:dix')
  const open = await s.draw(70, 80)
  expect(open.text).toMatch(/D10\b/)
  expect(open.text).toMatch(/moins/)
  expect(open.text).not.toMatch(/\+ 5 lots/)
  await s.pressKey('more:dix')
  expect((await s.draw(70, 80)).text).not.toMatch(/D10\b/)
})

test('R3 — un lot à sous-lots : replié avec son compte, un appui le déplie, un second le replie (Button sans région Client : mobile)', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  const closed = await s.draw(70, 30, 'mobile')
  expect(closed.buttons.map(b => b.key)).toContain('open:cadence#L401')
  expect(closed.text).toMatch(/ ▸L401/)
  expect(closed.text).toMatch(/2 sous-lots/)
  expect(closed.text).not.toMatch(/L401\/2/)
  await s.pressKey('open:cadence#L401', 'mobile')
  const open = await s.draw(70, 30, 'mobile')
  expect(open.text).toMatch(/ ▾L401/)
  expect(open.text).toMatch(/L401\/2/)
  await s.pressKey('open:cadence#L401', 'mobile')
  expect((await s.draw(70, 30, 'mobile')).text).not.toMatch(/L401\/2/)
})

test('R3 — dans la région Client (terminal, desktop) : un appui sur la cellule ▸ du lot déplie ses sous-lots, un second la replie ; l’appui sur l’id sélectionne sans déplier', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  const closed = await s.draw()
  expect(closed.buttons.map(b => b.key)).toEqual(['fold:cadence', 'fold:ol'])
  expect(closed.text).toMatch(/ ▸L401/)
  expect(closed.text).not.toMatch(/L401\/2/)
  // la région « cadence » replié : L401 (y 0), L402 (1) ; la bascule de L401 est la cellule x 1 (« ␣▸L401 »)
  await s.gestures(async ui => {
    await ui.pointer({ type: 'down', x: 1, y: 0, button: 'left', in: 'lots:cadence' } as never)
    await ui.pointer({ type: 'up', x: 1, y: 0, button: 'left', in: 'lots:cadence' } as never)
  }, 'terminal', 2)
  const open = await s.draw()
  expect(open.text).toMatch(/ ▾L401/)
  expect(open.text).toMatch(/L401\/2/)
  expect(s.kv.get('lotsViews')).toEqual({ 'open:cadence#L401': true })
  // un appui sur l'id (x 4) sélectionne la ligne, ne replie rien ; un relâché sur place ne déplace rien
  await s.gestures(async ui => {
    await ui.pointer(down(0))
    await ui.pointer(up(0))
  }, 'terminal', 4)
  expect((await s.draw()).text).toMatch(/L401\/2/)
  expect(s.rafs()).toEqual([])
  // ré-appui sur la bascule : replié
  await s.gestures(async ui => {
    await ui.pointer({ type: 'down', x: 1, y: 0, button: 'left', in: 'lots:cadence' } as never)
    await ui.pointer({ type: 'up', x: 1, y: 0, button: 'left', in: 'lots:cadence' } as never)
  }, 'terminal', 4)
  expect((await s.draw()).text).not.toMatch(/L401\/2/)
  expect(s.kv.get('lotsViews')).toEqual({ 'open:cadence#L401': false })
})

test('R3 — dans la région Client : Entrée sur la ligne sélectionnée bascule ses sous-lots ; rien sur un lot sans sous-lot ; une bascule forgée est ignorée', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  await s.gestures(async ui => {
    await ui.pointer(down(0)) // L401, sélectionné
    await ui.pointer(up(0))
    await ui.key({ key: 'return', in: 'lots:cadence' } as never)
  }, 'desktop', 2)
  expect((await s.draw()).text).toMatch(/L401\/2/)
  await s.gestures(async ui => {
    await ui.pointer(down(3)) // L402, sans sous-lot
    await ui.pointer(up(3))
    await ui.key({ key: 'return', in: 'lots:cadence' } as never)
    await ui.post({ kind: 'toggle', project: 'cadence', key: 'open:cadence#L999' }, { in: 'lots:cadence' } as never)
    await ui.post({ kind: 'toggle', project: 'zzz', key: 'open:cadence#L401' }, { in: 'lots:cadence' } as never)
  }, 'desktop', 4)
  expect(s.kv.get('lotsViews')).toEqual({ 'open:cadence#L401': true })
  expect(s.rafs()).toEqual([])
})

test('R4 — les états sont gardés : dans le magasin, après fermeture/réouverture et dans une nouvelle session', async ($, on) => {
  const s = await session($, on, { tour: TEN_TOUR })
  await s.hud('lots')
  await s.draw()
  await s.pressKey('more:dix') // le bouton « + N lots » est hors de la région : un Button sur toute surface
  await s.pressKey('open:cadence#L401', 'mobile')
  expect(s.kv.get('lotsViews')).toEqual({ 'more:dix': true, 'open:cadence#L401': true })
  await s.hud('lots')
  await s.hud('lots')
  const text = (await s.draw(70, 80)).text
  expect(text).toMatch(/D10\b/)
  expect(text).toMatch(/L401\/2/)
})

test('R4 — une nouvelle session relit les états gardés ; un magasin illisible laisse les défauts', async ($, on) => {
  const kept = await session($, on, { tour: TEN_TOUR, kv: [['lotsViews', { 'more:dix': true, 'open:cadence#L401': 'oui' }]] })
  await kept.hud('lots')
  const text = (await kept.draw(70, 80)).text
  expect(text).toMatch(/D10\b/)
  expect(text).not.toMatch(/L401\/2/)
})

// ── L402 : réordonner dans le panneau ─────────────────────────────────────────────────────────────────────────

// lignes du projet « cadence » de TOUR, dans la région Client, L401 déplié (L411 replie les sous-lots par défaut) : L401 (y 0), L401/1 (1), L401/2 (2), L402 (3)
/** Les sous-lots de L401 (TOUR) et de L11 (L410_TOUR) dépliés : les sous-tâches sont des lignes de la région. */
const SUBS_OPEN: [string, unknown][] = [['lotsViews', { 'open:cadence#L401': true, 'open:cadence#L11': true }]]
const down = (y: number) => ({ type: 'down', x: 4, y, button: 'left', in: 'lots:cadence' }) as never
const move = (y: number) => ({ type: 'move', x: 4, y, button: 'left', in: 'lots:cadence' }) as never
const up = (y: number) => ({ type: 'up', x: 4, y, button: 'left', in: 'lots:cadence' }) as never
const altKey = (key: 'up' | 'down') => ({ key, meta: true, in: 'lots:cadence' }) as never
/** Le tableau des gestes qui doivent partir : les lots et sous-tâches de TOUR tous EN COURS, donc d'un même groupe d'affichage (L410) ; mêmes lignes que TOUR (L401 y 0, L401/1 y 1, L401/2 y 2, L402 y 3). */
const MOVE_TOUR = JSON.stringify([row('cadence', [lot('L401', 'doing'), lot('L401/1', 'doing', { parent: 'L401' }), lot('L401/2', 'doing', { parent: 'L401' }), lot('L402', 'doing')]), TOUR[1]])
const moves = ($: Parameters<TestBody>[0], on: On, setup: Parameters<typeof session>[2] = {}) => session($, on, { kv: SUBS_OPEN, tour: () => ({ exitCode: 0, stdout: MOVE_TOUR }), ...setup })

test('R22 — glisser un lot sur un autre : raf move dans le projet, puis le panneau se relit et dit que le plan est à commiter', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  const before = s.tours().length
  const text = await s.gestures(async ui => {
    await ui.pointer(down(3))
    await ui.pointer(move(0))
    await ui.pointer(up(0))
  })
  expect(s.rafs()).toEqual([['raf', 'move', 'L402', '--before', 'L401']])
  expect(s.tours().length).toBe(before + 1)
  expect(text).toMatch(/✔ L402 placé avant L401 — le plan est modifié, à commiter \(raf move ne commite pas\)$/m)
  expect(text).not.toMatch(/rien ne bouge/) // le message « à l'écran rien ne bouge » n'existe plus : un geste ne part que dans un groupe, où l'écran suit le plan
})

test('R22 — le dossier de raf est celui du projet', async ($, on) => {
  const cwds: (string | undefined)[] = []
  const s = await moves($, on, { raf: (_argv, cwd) => (cwds.push(cwd), { exitCode: 0, stderr: '' }) })
  await s.hud('lots')
  await s.gestures(async ui => {
    await ui.pointer(down(3))
    await ui.pointer(up(0))
  })
  expect(cwds).toEqual(['/x/cadence'])
})

test('R22 — glisser vers le bas place après la cible', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  await s.gestures(async ui => {
    await ui.pointer(down(0))
    await ui.pointer(up(3))
  })
  expect(s.rafs()).toEqual([['raf', 'move', 'L401', '--after', 'L402']])
})

test('R22 — pendant le glisser, un repère marque la position d’arrivée ; relâché au même endroit, rien ne bouge', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  const during = await s.gestures(async ui => {
    await ui.pointer(down(3))
    await ui.pointer(move(0))
  })
  expect(during).toMatch(/⇡/)
  const still = await s.gestures(async ui => {
    await ui.pointer(down(3))
    await ui.pointer(move(0))
    await ui.pointer(move(3))
    await ui.pointer(up(3))
  })
  expect(still).not.toMatch(/⇡/)
  expect(s.rafs()).toEqual([])
})

test('R22 — au clavier : sélection, puis Alt+↑ / Alt+↓ place le lot avant le précédent / après le suivant (les sous-tâches du lot voisin ne comptent pas)', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  await s.gestures(async ui => {
    await ui.pointer(down(3))
    await ui.pointer(up(3))
    await ui.key(altKey('up'))
  })
  await s.gestures(async ui => {
    await ui.pointer(down(0))
    await ui.pointer(up(0))
    await ui.key(altKey('down'))
  })
  expect(s.rafs()).toEqual([['raf', 'move', 'L402', '--before', 'L401'], ['raf', 'move', 'L401', '--after', 'L402']])
})

test('R22 — au clavier, ↑ / ↓ seuls changent la sélection ; rien sans sélection ; aux bords rien ne part', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  await s.gestures(async ui => {
    await ui.key(altKey('up'))
    await ui.key({ key: 'down', in: 'lots:cadence' } as never)
    await ui.key({ key: 'down', in: 'lots:cadence' } as never)
    await ui.key({ key: 'down', in: 'lots:cadence' } as never)
    await ui.key({ key: 'down', in: 'lots:cadence' } as never)
    await ui.key(altKey('down'))
  })
  expect(s.rafs()).toEqual([])
})

test('R22 — une sous-tâche se réordonne par glisser parmi celles de son lot', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  const text = await s.gestures(async ui => {
    await ui.pointer(down(2))
    await ui.pointer(up(1))
  })
  expect(s.rafs()).toEqual([['raf', 'move', 'L401/2', '--before', 'L401/1']])
  expect(text).toMatch(/L401\/2 placé avant L401\/1 — le plan est modifié, à commiter/)
})

test('R23 — parents différents : refusé avec sa raison, raf n’est pas appelé et le tableau n’est pas relu', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  const before = s.tours().length
  const text = await s.gestures(async ui => {
    await ui.pointer(down(3))
    await ui.pointer(up(2))
  })
  expect(s.rafs()).toEqual([])
  expect(text).toMatch(/L402 et L401\/2 n'ont pas le même parent/)
  expect(s.tours().length).toBe(before)
})

for (const reason of ['move : orchestration en cours (vague w1, pid 3) — attendre', 'plan en lecture seule : /repo/plan-maritime.json est tenu par un autre outil (cadence.yaml : plan) — le modifier avec l’outil du projet', 'move : L402 est archivé']) {
  test(`R23 — un refus de raf est montré avec sa raison, sans relecture : ${reason.split(' — ')[0]}`, async ($, on) => {
    const s = await moves($, on, { raf: () => ({ exitCode: 2, stderr: `raf: ${reason}\n` }) })
    await s.hud('lots')
    const before = s.tours().length
    const text = await s.gestures(async ui => {
      await ui.pointer(down(3))
      await ui.pointer(up(0))
    })
    expect(text).toContain(reason)
    expect(text).not.toMatch(/à commiter/)
    expect(s.tours().length).toBe(before)
  })
}

test('R23 — raf introuvable : le panneau le dit', async ($, on) => {
  const s = await moves($, on, { raf: () => { throw new Error('ENOENT') } })
  await s.hud('lots')
  const text = await s.gestures(async ui => {
    await ui.pointer(down(3))
    await ui.pointer(up(0))
  })
  expect(text).toMatch(/raf move n’a pas pu être lancé/)
})

test('R22 — une demande forgée (projet ou lot inconnu) est ignorée', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  await s.gestures(async ui => {
    await ui.post({ kind: 'move', project: 'zzz', id: 'L402', target: 'L401', place: 'before' }, { in: 'lots:cadence' } as never)
    await ui.post({ kind: 'move', project: 'cadence', id: 'L402', target: 'L9', place: 'before' }, { in: 'lots:cadence' } as never)
    await ui.post('n’importe quoi', { in: 'lots:cadence' } as never)
  })
  expect(s.rafs()).toEqual([])
})

test('R22 — sur une surface sans Client (mobile, éditeur) le panneau se dessine, sans glisser', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  for (const surface of ['mobile', 'vscode'] as const) expect(await s.gestures(async () => undefined, surface)).toContain('L402')
})

test('R22 — le clavier fonctionne aussi dans le terminal', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  await s.gestures(async ui => {
    await ui.pointer(down(3))
    await ui.pointer(up(3))
    await ui.key(altKey('up'))
  }, 'terminal')
  expect(s.rafs()).toEqual([['raf', 'move', 'L402', '--before', 'L401']])
})

test('R23 — pendant le glisser, un repère dit qu’une arrivée chez un autre parent sera refusée', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  const during = await s.gestures(async ui => {
    await ui.pointer(down(3))
    await ui.pointer(move(2))
  })
  expect(during).toMatch(/⊘/)
  expect(during).not.toMatch(/⇡/)
})

// ── L402 : les props arrivent pendant un glisser (relecture du tableau, minuteur de 5 s) ─────────────────────

/** Le tableau de TOUR, un lot EN COURS de plus en tête du projet « cadence » : l'ordre d'affichage (L410) met les lots en cours d'abord, dans l'ordre du plan ; L400 prend donc la ligne 0 à l'écran, et L402, saisi à la ligne 3, passe à la ligne 4. (Un lot seulement « à faire » se rangerait après L401, en cours, et la ligne 0 resterait L401.) */
const TOUR_WITH_L400_FIRST = JSON.stringify([row('cadence', [lot('L400', 'doing'), ...JSON.parse(MOVE_TOUR)[0].lots]), TOUR[1]])
/** Le tableau de TOUR sans L402 : le lot saisi à la ligne 3 a disparu. */
const TOUR_WITHOUT_L402 = JSON.stringify([row('cadence', JSON.parse(MOVE_TOUR)[0].lots.filter((l: { id: string }) => l.id !== 'L402')), TOUR[1]])

test('R22 — de nouvelles props pendant un glisser : c’est le lot saisi qui part, pas celui qui prend sa ligne', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  const before = s.tours().length
  await s.gestures(async ui => {
    await ui.pointer(down(3)) // L402
    s.tour.current = () => ({ exitCode: 0, stdout: TOUR_WITH_L400_FIRST })
    s.stamps.current = () => JSON.stringify({ '/x/cadence/.cadence/raf.yaml': 2 }) // le plan a changé : le prochain tour du minuteur relit le tableau
    await s.advance(5_000) // L400 prend la tête, L402 passe à la ligne 4, la ligne 3 est maintenant L401/2
    await ui.redraw() // le panneau monté reçoit les nouvelles lignes (comme le moteur, quand les props changent)
    await ui.pointer(move(0))
    await ui.pointer(up(0))
  })
  expect(s.tours().length).toBeGreaterThan(before) // le tableau a bien été relu pendant le glisser
  expect(s.rafs()).toEqual([['raf', 'move', 'L402', '--before', 'L400']])
})

test('R22 — le lot saisi disparaît pendant le glisser : rien n’est demandé, ni refus ni relecture', async ($, on) => {
  const s = await moves($, on)
  await s.hud('lots')
  const before = s.tours().length
  const text = await s.gestures(async ui => {
    await ui.pointer(down(3)) // L402, encore là
    s.tour.current = () => ({ exitCode: 0, stdout: TOUR_WITHOUT_L402 })
    s.stamps.current = () => JSON.stringify({ '/x/cadence/.cadence/raf.yaml': 2 })
    await s.advance(5_000)
    await ui.redraw()
    await ui.pointer(move(0))
    await ui.pointer(up(0))
  })
  expect(s.tours().length).toBeGreaterThan(before)
  expect(s.rafs()).toEqual([])
  expect(text).not.toMatch(/placé|n'ont pas le même parent|raf move/)
})

// ── L402 : un lot ne se réordonne qu'à l'intérieur de son groupe d'affichage (L410 : en cours, libres, bloqués) ──────────────────

// TOUR : L401 est en cours (y 0), L402 bloqué par L400/L401 (y 3) ; leurs sous-tâches entre les deux.
test('R24 — lâcher un lot sur un lot d’un autre groupe est refusé sans appeler raf, avec la raison par groupe', async ($, on) => {
  const s = await session($, on, { kv: SUBS_OPEN })
  await s.hud('lots')
  const before = s.tours().length
  const text = await s.gestures(async ui => {
    await ui.pointer(down(3)) // L402 (bloqué)
    await ui.pointer(up(0)) // L401 (en cours)
  })
  expect(s.rafs()).toEqual([])
  expect(text).toMatch(/✖ L401 est en cours : un lot bloqué se range parmi les bloqués/)
  expect(s.tours().length).toBe(before)
})

test('R24 — pendant le glisser, le repère ⊘ rouge marque la cible d’un autre groupe, comme celle d’un autre parent', async ($, on) => {
  const s = await session($, on, { kv: SUBS_OPEN })
  await s.hud('lots')
  const during = await s.gestures(async ui => {
    await ui.pointer(down(3))
    await ui.pointer(move(0))
  })
  expect(during).toMatch(/⊘/)
  expect(during).not.toMatch(/⇡/)
})

test('R24 — Alt+↑ vers le voisin affiché d’un autre groupe : même refus, sans appeler raf', async ($, on) => {
  const s = await session($, on, { kv: SUBS_OPEN })
  await s.hud('lots')
  const text = await s.gestures(async ui => {
    await ui.pointer(down(3)) // L402 (bloqué) ; son voisin du dessus affiché, L401 (en cours), saute ses sous-tâches
    await ui.pointer(up(3))
    await ui.key(altKey('up'))
  })
  expect(s.rafs()).toEqual([])
  expect(text).toMatch(/✖ L401 est en cours : un lot bloqué se range parmi les bloqués/)
})

// Le cas vécu (29-10) : le plan L402 L403 L407 L411 (+ trois autres libres), L402 et L411 en cours. À l'écran : L402 (y 0), L411 (1), L403 (2), L407 (3), L420 (4), puis « + 2 lots ».
const LIVED_TOUR = JSON.stringify([row('cadence', [lot('L402', 'doing'), lot('L403'), lot('L407'), lot('L411', 'doing'), lot('L420'), lot('L421'), lot('L422')])])
test('R24 — cas vécu : L403 (libre) lâché sur L411 (en cours) est refusé ; il ne descend pas sous L407 et ne se cache pas derrière « + N lots »', async ($, on) => {
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: LIVED_TOUR }) })
  await s.hud('lots')
  const before = s.tours().length
  const text = await s.gestures(async ui => {
    await ui.pointer(down(2)) // L403
    await ui.pointer(up(1)) // L411
  }, 'desktop', 6)
  expect(s.rafs()).toEqual([])
  expect(text).toMatch(/✖ L411 est en cours : un lot libre se range parmi les libres/)
  const last = (id: string) => text.lastIndexOf(id) // le dernier dessin : L403 est toujours avant L407, lui-même avant L420 (rien ne descend derrière « + N lots »)
  expect(last('L403')).toBeGreaterThan(text.lastIndexOf('Lots  glisser'))
  expect(last('L403')).toBeLessThan(last('L407'))
  expect(last('L407')).toBeLessThan(last('L420'))
  expect(s.tours().length).toBe(before)
})

test('R24 — une demande forgée entre deux groupes est refusée aussi : le contrôle est celui du module, pas du dessin', async ($, on) => {
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: LIVED_TOUR }) })
  await s.hud('lots')
  const text = await s.gestures(async ui => {
    await ui.post({ kind: 'move', project: 'cadence', id: 'L403', target: 'L411', place: 'after' }, { in: 'lots:cadence' } as never)
  }, 'desktop', 6)
  expect(s.rafs()).toEqual([])
  expect(text).toMatch(/✖ L411 est en cours : un lot libre se range parmi les libres/)
})

// ── L402 × L410 : le lot visé est celui de l'ÉCRAN, pas le voisin du plan ; le panneau dit ce que le geste fait au plan et à l'écran ──

// Le plan : L10 (libre), L11 (en cours ; sous-tâches L11/1 à faire, L11/2 en cours, L11/3 à faire), L12 (bloqué par L10), L13 (libre).
// À l'écran (L410, par état) : L11 (y 0), L11/2 (1), L11/1 (2), L11/3 (3), L10 (4), L13 (5), L12 (6).
// L10, premier du plan, est donc affiché sous L11, qui le suit dans le plan ; L11/2 au-dessus de L11/1, qui la précède dans le plan.
const L410_TOUR = JSON.stringify([row('cadence', [lot('L10'), lot('L11', 'doing'), lot('L11/1', 'todo', { parent: 'L11' }), lot('L11/2', 'doing', { parent: 'L11' }), lot('L11/3', 'todo', { parent: 'L11' }), lot('L12', 'todo', { after: ['L10'] }), lot('L13')])])
const L410_ROWS = 7
const l410 = ($: Parameters<TestBody>[0], on: On) => session($, on, { kv: SUBS_OPEN, tour: () => ({ exitCode: 0, stdout: L410_TOUR }) })

test('R22 — L410 : « déjà » — un lot que le plan place déjà ainsi parmi les lots de son groupe n’appelle pas raf (L11, en cours, sépare L10 et L12 dans le plan)', async ($, on) => {
  const s = await l410($, on)
  await s.hud('lots')
  const before = s.tours().length
  // aucun geste ne mène là (dans un groupe, l'écran suit le plan) : la demande vient d'un dessin forgé
  const text = await s.gestures(async ui => {
    await ui.post({ kind: 'move', project: 'cadence', id: 'L10', target: 'L13', place: 'before' }, { in: 'lots:cadence' } as never)
  }, 'desktop', L410_ROWS)
  expect(s.rafs()).toEqual([])
  expect(text).toMatch(/• L10 est déjà avant L13 dans le plan : rien à déplacer/)
  expect(text).not.toMatch(/à commiter/)
  expect(s.tours().length).toBe(before)
})

test('R22 — L410 : glisser un lot sur un lot du même groupe d’affichage : raf move, et l’écran bouge', async ($, on) => {
  const s = await l410($, on)
  await s.hud('lots')
  const text = await s.gestures(async ui => {
    await ui.pointer(down(5)) // L13 (libre)
    await ui.pointer(up(4)) // L10 (libre) : même groupe, l'écran suivra le plan
  }, 'desktop', L410_ROWS)
  expect(s.rafs()).toEqual([['raf', 'move', 'L13', '--before', 'L10']])
  expect(text).toMatch(/✔ L13 placé avant L10 — le plan est modifié, à commiter \(raf move ne commite pas\)/)
})

test('R24 — L410 : glisser un lot en cours sur un lot bloqué, ou un lot libre sur un lot en cours : refusé, le plan ne bouge pas', async ($, on) => {
  const s = await l410($, on)
  await s.hud('lots')
  const down6 = await s.gestures(async ui => {
    await ui.pointer(down(0)) // L11 (en cours)
    await ui.pointer(up(6)) // L12 (bloqué)
  }, 'desktop', L410_ROWS)
  expect(down6).toMatch(/✖ L12 est bloqué : un lot en cours se range parmi les lots en cours/)
  const up0 = await s.gestures(async ui => {
    await ui.pointer(down(4)) // L10 (libre)
    await ui.pointer(up(0)) // L11 (en cours)
  }, 'desktop', L410_ROWS)
  expect(up0).toMatch(/✖ L11 est en cours : un lot libre se range parmi les libres/)
  expect(s.rafs()).toEqual([])
})

test('R24 — L410 : Alt+↑ / Alt+↓ vont vers le voisin affiché (les sous-tâches du lot voisin ne comptent pas) ; d’un autre groupe, c’est refusé', async ($, on) => {
  const s = await l410($, on)
  await s.hud('lots')
  const moved = await s.gestures(async ui => {
    await ui.pointer(down(5)) // L13 : son voisin du dessus à l'écran est L10, libre comme lui
    await ui.pointer(up(5))
    await ui.key(altKey('up'))
  }, 'desktop', L410_ROWS)
  expect(moved).toMatch(/✔ L13 placé avant L10/)
  const above = await s.gestures(async ui => {
    await ui.pointer(down(4)) // L10 : à l'écran, son voisin du dessus est L11 (sous-tâches sautées), en cours
    await ui.pointer(up(4))
    await ui.key(altKey('up'))
  }, 'desktop', L410_ROWS)
  expect(above).toMatch(/✖ L11 est en cours : un lot libre se range parmi les libres/)
  const below = await s.gestures(async ui => {
    await ui.pointer(down(0)) // L11 : à l'écran, son voisin du dessous est L10 (sous-tâches sautées), libre
    await ui.pointer(up(0))
    await ui.key(altKey('down'))
  }, 'desktop', L410_ROWS)
  expect(below).toMatch(/✖ L10 est libre : un lot en cours se range parmi les lots en cours/)
  expect(s.rafs()).toEqual([['raf', 'move', 'L13', '--before', 'L10']])
})

test('R24 — L410 : entre sous-tâches aussi — dans le groupe, ça part ; d’un groupe à l’autre, refusé avec « sous-tâche »', async ($, on) => {
  const s = await l410($, on)
  await s.hud('lots')
  const crossed = await s.gestures(async ui => {
    await ui.pointer(down(2)) // L11/1 (à faire, affichée sous L11/2 en cours)
    await ui.pointer(up(1)) // L11/2 (en cours)
  }, 'desktop', L410_ROWS)
  expect(crossed).toMatch(/✖ L11\/2 est en cours : une sous-tâche libre se range parmi les libres/)
  const crossedDown = await s.gestures(async ui => {
    await ui.pointer(down(1)) // L11/2 (en cours)
    await ui.pointer(up(3)) // L11/3 (à faire)
  }, 'desktop', L410_ROWS)
  expect(crossedDown).toMatch(/✖ L11\/3 est libre : une sous-tâche en cours se range parmi les sous-tâches en cours/)
  expect(s.rafs()).toEqual([])
  const visible = await s.gestures(async ui => {
    await ui.pointer(down(3)) // L11/3 (à faire)
    await ui.pointer(up(2)) // L11/1 (à faire) : même groupe, l'écran suivra
  }, 'desktop', L410_ROWS)
  expect(visible).toMatch(/✔ L11\/3 placé avant L11\/1 — le plan est modifié, à commiter/)
  expect(s.rafs()).toEqual([['raf', 'move', 'L11/3', '--before', 'L11/1']])
})

// ── L402 : le tableau lu est périmé entre un raf move réussi et la fin de la relecture commencée après lui ──────────

// Le plan : L10 (libre), L11 (en cours), L12 (libre) ; à l'écran (L410) : L11 (y 0), L10 (1), L12 (2).
const STALE_TOUR = JSON.stringify([row('cadence', [lot('L10'), lot('L11', 'doing'), lot('L12')])])
/** Un tour que le test relâche à la main, appel par appel : `release()` répond au plus ancien en attente (vrai s'il y en avait un). */
const gatedTour = () => {
  const waiting: ((c: Cadence) => void)[] = []
  const tour = () => new Promise<Cadence>(resolve => waiting.push(resolve))
  const release = (stdout = STALE_TOUR) => {
    const r = waiting.shift()
    r?.({ exitCode: 0, stdout })
    return r !== undefined
  }
  return { tour, release, waiting }
}
const STALE_ROWS = 3
const DONE_L10_BEFORE_L12 = '✔ L10 placé avant L12 — le plan est modifié, à commiter (raf move ne commite pas)'
const ALREADY_L10_BEFORE_L12 = '• L10 est déjà avant L12 dans le plan : rien à déplacer'
/** « L10 avant L12 » : l'ancien tableau (L10, L11, L12) le dit déjà vrai parmi les libres ; aucun geste n'y mène (l'écran suit le plan dans un groupe), la demande est forgée. */
const forgeL10BeforeL12 = (ui: Parameters<Parameters<Awaited<ReturnType<typeof session>>['gestures']>[0]>[0]) => ui.post({ kind: 'move', project: 'cadence', id: 'L10', target: 'L12', place: 'before' }, { in: 'lots:cadence' } as never)

test('R22 — deux gestes avant la relecture : après un raf move réussi, pas de « déjà » sur l’ancien tableau, raf tranche ; la relecture finie, le court-circuit reprend', async ($, on) => {
  const s = await session($, on, { kv: SUBS_OPEN, tour: () => ({ exitCode: 0, stdout: STALE_TOUR }) })
  await s.hud('lots')
  const g = gatedTour()
  s.tour.current = g.tour // les relectures qui suivent attendent le test
  const before = s.tours().length
  await s.gestures(async ui => {
    await ui.pointer(down(1)) // L10
    await ui.pointer(up(1))
    await ui.key(altKey('down')) // voisin du dessous à l'écran : L12 → raf move L10 --after L12 (plan L11, L12, L10)
  }, 'desktop', STALE_ROWS)
  expect(await s.notice()).toBe('✔ L10 placé après L12 — le plan est modifié, à commiter (raf move ne commite pas)')
  expect(s.tours().length).toBe(before + 1) // la relecture est partie et attend : le tableau est périmé
  await s.gestures(forgeL10BeforeL12, 'desktop', STALE_ROWS) // l'ancien tableau dirait « déjà », le plan réel (L11, L12, L10) non — raf est appelé
  expect(s.rafs()).toEqual([['raf', 'move', 'L10', '--after', 'L12'], ['raf', 'move', 'L10', '--before', 'L12']])
  expect(await s.notice()).toBe(DONE_L10_BEFORE_L12) // succès simple : pas de « déjà »
  // la relecture en vol avait lu le plan avant le second move : elle ne rattrape pas, une autre part à sa fin
  expect(g.release()).toBe(true) // (le tour simulé répond toujours le plan de départ)
  await settle()
  expect(s.tours().length).toBe(before + 2)
  await s.gestures(forgeL10BeforeL12, 'desktop', STALE_ROWS) // la relecture lancée par le 1er move est finie mais pas celle d'après le 2e : encore périmé, raf tranche
  expect(s.rafs().length).toBe(3)
  expect(await s.notice()).toBe(DONE_L10_BEFORE_L12)
  expect(g.release()).toBe(true) // la relecture lancée par le 2e move finit, mais le 3e move l'a précédée : encore une
  await settle()
  expect(s.tours().length).toBe(before + 3)
  expect(g.release()).toBe(true) // celle commencée après le dernier move finit : le tableau est à jour
  await settle()
  await s.gestures(forgeL10BeforeL12, 'desktop', STALE_ROWS) // le plan relu le dit déjà : le court-circuit reprend
  expect(s.rafs().length).toBe(3)
  expect(await s.notice()).toBe(ALREADY_L10_BEFORE_L12)
  expect(g.waiting.length).toBe(0) // aucune relecture de plus que nécessaire
})

test('R22 — un tour déjà en vol au moment du move ne rattrape pas : un autre suit à sa fin, le tableau reste périmé jusque-là', async ($, on) => {
  const s = await session($, on, { kv: SUBS_OPEN, tour: () => ({ exitCode: 0, stdout: STALE_TOUR }) })
  await s.hud('lots')
  const g = gatedTour()
  s.tour.current = g.tour
  s.stamps.current = () => JSON.stringify({ '/x/cadence/.cadence/raf.yaml': 2 }) // le plan a changé : le minuteur relit, et ce tour attend
  await s.advance(5_000)
  const before = s.tours().length
  expect(g.waiting.length).toBe(1)
  await s.gestures(async ui => {
    await ui.pointer(down(1)) // L10
    await ui.pointer(up(1))
    await ui.key(altKey('down')) // raf move L10 --after L12, réussi pendant que le tour est en vol
  }, 'desktop', STALE_ROWS)
  expect(s.rafs()).toEqual([['raf', 'move', 'L10', '--after', 'L12']])
  expect(s.tours().length).toBe(before) // pas de second tour tant que le premier vole
  expect(g.release()).toBe(true) // le tour en vol revient : il avait lu le plan avant le move
  await settle()
  expect(s.tours().length).toBe(before + 1) // un autre est parti à sa fin
  await s.gestures(forgeL10BeforeL12, 'desktop', STALE_ROWS) // toujours périmé : raf est appelé
  expect(s.rafs().length).toBe(2)
  expect(await s.notice()).toBe(DONE_L10_BEFORE_L12)
  expect(g.release()).toBe(true) // ce tour avait lu le plan avant le 2e move : encore un
  await settle()
  expect(s.tours().length).toBe(before + 2)
  expect(g.release()).toBe(true)
  await settle()
  await s.gestures(forgeL10BeforeL12, 'desktop', STALE_ROWS) // relu : « déjà » reprend
  expect(s.rafs().length).toBe(2)
  expect(await s.notice()).toBe(ALREADY_L10_BEFORE_L12)
  expect(g.waiting.length).toBe(0)
})

// ── L402 × L411 : derrière « + N lots », les lots cachés ne sont pas des lignes ; au bord des lignes affichées, rien ne part ────

// Le projet « sept » : D1 … D7, tous libres ; replié (L411) la région « lots:sept » n'a que D1 (y 0) … D5 (y 4), puis le bouton « + 2 lots » hors de la région.
const SEVEN_TOUR = () => ({ exitCode: 0, stdout: JSON.stringify([row('sept', Array.from({ length: 7 }, (_, i) => lot(`D${i + 1}`)))]) })
const inSept = (e: Record<string, unknown>) => ({ ...e, in: 'lots:sept' }) as never

test('R22 — L411 : Alt+↓ sur le 5e lot, dernière ligne avant « + 2 lots », ne vise pas le lot caché : rien ne part ; Alt+↑ vise bien le 4e, affiché', async ($, on) => {
  const s = await session($, on, { tour: SEVEN_TOUR })
  await s.hud('lots')
  const d = await s.draw()
  expect(d.buttons.map(b => b.key)).toEqual(['fold:sept', 'more:sept']) // le bouton du reste est un Button du panneau, hors de la région
  expect(d.text).toMatch(/D5\b/)
  expect(d.text).not.toMatch(/D6\b/)
  await s.gestures(async ui => {
    await ui.pointer(inSept({ type: 'down', x: 4, y: 4, button: 'left' })) // D5
    await ui.pointer(inSept({ type: 'up', x: 4, y: 4, button: 'left' }))
    await ui.key(inSept({ key: 'down', meta: true })) // son voisin du dessous, D6, est caché : pas une ligne, rien ne part
  }, 'desktop', 5, 'lots:sept')
  expect(s.rafs()).toEqual([])
  expect(await s.notice()).toBeUndefined()
  await s.gestures(async ui => {
    await ui.pointer(inSept({ type: 'down', x: 4, y: 4, button: 'left' }))
    await ui.pointer(inSept({ type: 'up', x: 4, y: 4, button: 'left' }))
    await ui.key(inSept({ key: 'up', meta: true })) // D4, affiché
  }, 'desktop', 5, 'lots:sept')
  expect(s.rafs()).toEqual([['raf', 'move', 'D5', '--before', 'D4']])
})

test('R22 — L411 : le reste déplié (« + 2 lots »), D6 est une ligne : Alt+↓ sur D5 le vise, et un glisser l’atteint', async ($, on) => {
  const s = await session($, on, { tour: SEVEN_TOUR })
  await s.hud('lots')
  await s.pressKey('more:sept')
  expect((await s.draw()).text).toMatch(/D7\b/)
  await s.gestures(async ui => {
    await ui.pointer(inSept({ type: 'down', x: 4, y: 4, button: 'left' })) // D5
    await ui.pointer(inSept({ type: 'up', x: 4, y: 4, button: 'left' }))
    await ui.key(inSept({ key: 'down', meta: true }))
  }, 'desktop', 7, 'lots:sept')
  await s.gestures(async ui => {
    await ui.pointer(inSept({ type: 'down', x: 4, y: 6, button: 'left' })) // D7
    await ui.pointer(inSept({ type: 'up', x: 4, y: 4, button: 'left' })) // sur D5
  }, 'desktop', 7, 'lots:sept')
  expect(s.rafs()).toEqual([['raf', 'move', 'D5', '--after', 'D6'], ['raf', 'move', 'D7', '--before', 'D5']])
})

test('R23 — L410 : le contrôle « même parent » porte sur la ligne visée à l’écran', async ($, on) => {
  const s = await l410($, on)
  await s.hud('lots')
  const text = await s.gestures(async ui => {
    await ui.pointer(down(4)) // L10
    await ui.pointer(up(2)) // L11/1, sous-tâche de L11 : voisine à l'écran, pas dans le plan
  }, 'desktop', L410_ROWS)
  expect(s.rafs()).toEqual([])
  expect(text).toMatch(/✖ L10 et L11\/1 n'ont pas le même parent/)
})

// ── L412 : « ce qui attend une décision », en tête du panneau ───────────────────────────────────────────────────────

test('L412 R14 — rien à décider : le bloc n’apparaît pas, même si un collecteur d’avant L855 rend une vague avec une question', async ($, on) => {
  const s = await session($, on, { waves: [{ ...WAVE, lots: [{ ...WAVE.lots[0]!, lot: 'L80', status: 'question', questions: ['Quel format ?'] }] }] })
  await s.advance(5_000)
  await s.hud('lots')
  const { text } = await s.draw()
  expect(text).not.toMatch(/Ce qui attend/)
  expect(text).not.toMatch(/orchestrate|--answer|Quel format/)
})

test('L412 R15 — une livraison en échec se lit sur le journal des livraisons, panneau ouvert seulement', async ($, on) => {
  const failed = JSON.stringify([{ project: 'maritime', day: '2026-10-29', sha: 'abc1234', reason: 'CI en échec' }])
  const s = await session($, on, { deliveries: () => failed })
  await s.advance(5_000)
  expect(s.runs.filter(a => a[3] === DELIVERIES)).toEqual([])
  await s.hud('lots')
  await s.advance(5_000)
  expect((await s.draw()).text).toMatch(/✖ maritime +livraison : abc1234 · CI en échec \(2026-10-29\)/)
})

test('L412 R16 — le bloc ne prend jamais plus de la moitié du corps : l’arbre garde sa place', async ($, on) => {
  const failed = JSON.stringify(Array.from({ length: 8 }, (_, i) => ({ project: `p${i}`, day: '2026-10-29', sha: 'abc1234', reason: 'CI en échec' })))
  const s = await session($, on, { deliveries: () => failed })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(5_000)
  const { text } = await s.draw(70, 12)
  expect(text).toMatch(/Ce qui attend une décision \(8\)/)
  expect(text).toMatch(/… \+\d+ décisions? de plus/)
  expect(text).toMatch(/▾ cadence/)
})

test('L855 — le bloc des décisions ne porte que les livraisons en échec : aucune ligne « orchestrate », aucune question ni verdict de vague, même rendus par un collecteur d’avant', async ($, on) => {
  const failed = JSON.stringify([{ project: 'maritime', day: '2026-10-29', sha: 'abc1234', reason: 'CI en échec' }])
  const old = [
    { ...WAVE.lots[0]!, lot: 'L80', status: 'question', questions: ['Quel format ?'] },
    { ...WAVE.lots[0]!, lot: 'L81', status: 'handed-back', outcome: 'revue non conforme' },
    { ...WAVE.lots[0]!, lot: 'L82', status: 'ready', visible: true, uxVerdict: 'conforme' },
  ]
  const s = await session($, on, { deliveries: () => failed, waves: [{ ...WAVE, lots: old }] })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(5_000)
  const { texts, text } = await s.draw(100, 30)
  expect(texts[texts.findIndex(t => /Ce qui attend une décision/.test(t))]).toBe('Ce qui attend une décision (1)')
  expect(text).toMatch(/✖ maritime +livraison : abc1234 · CI en échec \(2026-10-29\)/)
  expect(text).not.toMatch(/orchestrate|--answer|raf ux|verdict UX|Quel format|revue non conforme/)
})

// ── L414 : « lots en cours : budget et durée », en tête du panneau ──────────────────────────────────────────────────

const PERF = JSON.stringify({ lotMinutes: { '0.5': { current: 30, previous: null, lots: { current: 5, previous: 0 } } } })
/** `since` : 53 minutes avant l'instant 0 de l'horloge simulée, que le panneau lit comme « maintenant » (à quelques secondes près). */
const spending = (extra: Record<string, unknown>): Wave => ({ ...WAVE, lots: [{ ...WAVE.lots[0]!, lot: 'L80', status: 'implementing', budget: 750_000, consumed: 786_000, estimate: 0.5, since: new Date(-53 * 60_000).toISOString(), ...extra } as Wave['lots'][number]] })

test('L414 R13 — ni bloc des lots en cours, ni lecture de `cadence perf` ; L855 : même quand un collecteur d’avant rend une vague vivante en dépassement', async ($, on) => {
  const s = await session($, on, { waves: [spending({})], perf: () => ({ exitCode: 0, stdout: PERF }) })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(60_000)
  const { text } = await s.draw()
  expect(text).not.toMatch(/Lots en cours|ol:L80 .*tokens/)
  expect(s.perfs()).toEqual([])
})

const LAST = JSON.stringify([
  { project: 'ol', day: '1970-01-01', sha: 'abcdef0123456789', status: 'verte', green: '1970-01-01' },
  { project: 'cadence', day: '1970-01-01', sha: '1234567fedcba', status: 'rouge', green: '1969-12-30' },
])
const closedTour = JSON.stringify([{ ...TOUR[0], closed: [{ id: 'L390', finished: '1969-12-31' }, { id: 'L395', finished: '1970-01-01' }] }, { ...TOUR[1], closed: [{ id: 'L70', finished: '1969-12-01' }] }])

test('L415 R12 — le panneau montre, sous les décisions, la dernière livraison de chaque projet : sha, âge, verte ou rouge, lots clos non livrés (rouge d’abord)', async ($, on) => {
  const s = await session($, on, { last: () => LAST, tour: () => ({ exitCode: 0, stdout: closedTour }) })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(5_000)
  const { texts } = await s.draw(100, 30)
  const at = (re: RegExp) => texts.findIndex(t => re.test(t))
  expect(texts[at(/Dernière livraison par projet/)]).toBe('Dernière livraison par projet (2)')
  expect(texts.find(t => /^✖ cadence/.test(t))).toBe('✖ cadence  1234567 · aujourd’hui · rouge · 2 lots clos non livrés : L390, L395')
  expect(texts.find(t => /^✔ ol/.test(t))).toBe('✔ ol  abcdef0 · aujourd’hui · verte · rien à livrer')
  expect(at(/^✖ cadence/)).toBeLessThan(at(/^✔ ol/))
  expect(at(/L401/)).toBeGreaterThan(at(/^✔ ol/))
})

test('L415 R13 — aucune livraison lue (aucun journal) : pas de bloc ; panneau fermé : le script n’est pas lancé', async ($, on) => {
  const s = await session($, on)
  await s.advance(5_000)
  expect(s.runs.filter(a => a[3] === LAST_DELIVERIES)).toEqual([])
  await s.hud('lots')
  await s.advance(5_000)
  expect((await s.draw()).text).not.toMatch(/Dernière livraison/)
  expect(s.runs.filter(a => a[3] === LAST_DELIVERIES).length).toBeGreaterThan(0)
})

test('L415 R14 — un corps de 12 lignes : le bloc se coupe à ce que la moitié du corps laisse, l’arbre garde le reste', async ($, on) => {
  const many = JSON.stringify(Array.from({ length: 6 }, (_, i) => ({ project: `p${i}`, day: '1970-01-01', sha: 'abcdef0', status: 'verte', green: '1970-01-01' })))
  // un seul projet au tour : pas d'ordre des projets, qui passe avant le détail des livraisons depuis L1171 (test plus bas)
  const s = await session($, on, { last: () => many, tour: () => ({ exitCode: 0, stdout: JSON.stringify([TOUR[0]]) }) })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(5_000)
  const { texts } = await s.draw(100, 12)
  expect(texts.filter(t => /^✔ p\d/.test(t))).toHaveLength(4)
  expect(texts).toContain('… +2 projets')
  expect(texts.some(t => /L401/.test(t))).toBe(true)
})

// ── L449 : réordonner les projets dans le panneau ─────────────────────────────────────────────────────────────

// la région des projets : « cadence » (y 0), « ol » (y 1) ; TOUR a deux projets
const pdown = (y: number) => ({ type: 'down', x: 4, y, button: 'left', in: 'projects' }) as never
const pmove = (y: number) => ({ type: 'move', x: 4, y, button: 'left', in: 'projects' }) as never
const pup = (y: number) => ({ type: 'up', x: 4, y, button: 'left', in: 'projects' }) as never
const pkey = (key: 'up' | 'down', meta = true) => ({ key, ...(meta ? { meta } : {}), in: 'projects' }) as never
const projectGestures = (s: Awaited<ReturnType<typeof session>>, act: Parameters<Awaited<ReturnType<typeof session>>['gestures']>[0], surface: 'desktop' | 'terminal' = 'desktop') => s.gestures(act, surface, 2, 'projects')

test('L449 — glisser un projet sur un autre : cadence lead priority dans le dossier du tour, puis le panneau se relit et dit que le cadence.yaml est à commiter', async ($, on) => {
  const cwds: (string | undefined)[] = []
  const s = await session($, on, { priority: (_a, cwd) => (cwds.push(cwd), { exitCode: 0, stdout: 'ol placé avant cadence', stderr: '' }) })
  await s.hud('lots')
  const before = s.tours().length
  const text = await projectGestures(s, async ui => {
    await ui.pointer(pdown(1))
    await ui.pointer(pmove(0))
    await ui.pointer(pup(0))
  })
  expect(s.priorities()).toEqual([['cadence', 'lead', 'priority', 'ol', '--before', 'cadence', '/x']])
  expect(cwds).toEqual(['/x'])
  expect(s.tours().length).toBe(before + 1)
  expect(text).toMatch(/✔ ol placé avant cadence — priority: du cadence.yaml est modifiée, à commiter$/m)
})

test('L449 — glisser vers le bas place après la cible ; lâcher sur la ligne saisie ne demande rien', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  await projectGestures(s, async ui => {
    await ui.pointer(pdown(0))
    await ui.pointer(pup(1))
    await ui.pointer(pdown(1))
    await ui.pointer(pup(1))
  })
  expect(s.priorities()).toEqual([['cadence', 'lead', 'priority', 'cadence', '--after', 'ol', '/x']])
})

test('L449 — Alt+↓ / Alt+↑ sur le projet sélectionné le range d’un cran ; au bord, ou sans sélection, rien ne part ; sans Alt, la flèche sélectionne seulement', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  await projectGestures(s, async ui => {
    await ui.key(pkey('down', true)) // rien de sélectionné : rien
    await ui.key(pkey('down', false)) // sélectionne cadence
    await ui.key(pkey('up', true)) // au bord haut : rien
    await ui.key(pkey('down', true)) // cadence après ol
  })
  expect(s.priorities()).toEqual([['cadence', 'lead', 'priority', 'cadence', '--after', 'ol', '/x']])
  await projectGestures(s, async ui => {
    await ui.key(pkey('down', false))
    await ui.key(pkey('down', false)) // ol
    await ui.key(pkey('down', true)) // au bord bas : rien
    await ui.key(pkey('up', true)) // ol avant cadence
  })
  expect(s.priorities()[1]).toEqual(['cadence', 'lead', 'priority', 'ol', '--before', 'cadence', '/x'])
  expect(s.priorities()).toHaveLength(2)
})

test('L449 — un refus de cadence (cadence.yaml illisible) est montré avec sa raison, sans relecture ni message de réussite', async ($, on) => {
  const reason = '/x/cadence.yaml illisible : Flow sequence in block collection must be sufficiently indented'
  const s = await session($, on, { priority: () => ({ exitCode: 2, stdout: '', stderr: `raf: ${reason}\n` }) })
  await s.hud('lots')
  const before = s.tours().length
  const text = await projectGestures(s, async ui => {
    await ui.pointer(pdown(1))
    await ui.pointer(pup(0))
  })
  expect(text).toMatch(new RegExp(`✖ ${reason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  expect(text).not.toMatch(/à commiter/)
  expect(s.tours().length).toBe(before)
})

test('L449 — un refus de cadence sans message donne la commande et le code', async ($, on) => {
  const s = await session($, on, { priority: () => ({ exitCode: 3, stdout: '', stderr: '' }) })
  await s.hud('lots')
  expect(await projectGestures(s, async ui => {
    await ui.pointer(pdown(1))
    await ui.pointer(pup(0))
  })).toMatch(/✖ cadence lead priority : code 3/)
})

test('L449 — cadence introuvable : le panneau le dit et l’ordre n’a pas changé', async ($, on) => {
  const s = await session($, on, { priority: () => { throw new Error('ENOENT') } })
  await s.hud('lots')
  expect(await projectGestures(s, async ui => {
    await ui.pointer(pdown(1))
    await ui.pointer(pup(0))
  })).toMatch(/cadence n’a pas pu être lancé.*l’ordre des projets n’a pas changé/)
})

test('L449 — le projet déjà à cette place : la commande le dit, le panneau l’affiche sans « à commiter » et sans relecture', async ($, on) => {
  const s = await session($, on, { priority: () => ({ exitCode: 0, stdout: 'ol est déjà avant cadence : rien à changer', stderr: '' }) })
  await s.hud('lots')
  const before = s.tours().length
  const text = await projectGestures(s, async ui => {
    await ui.pointer(pdown(1))
    await ui.pointer(pup(0))
  })
  expect(text).toMatch(/• ol est déjà avant cadence/)
  expect(text).not.toMatch(/à commiter/)
  expect(s.tours().length).toBe(before)
})

test('L449 — une demande forgée (projet inconnu, même projet, place inconnue, dossier) est ignorée', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  await projectGestures(s, async ui => {
    for (const data of [
      { kind: 'project-move', id: 'zzz', target: 'ol', place: 'before' },
      { kind: 'project-move', id: 'ol', target: 'zzz', place: 'before' },
      { kind: 'project-move', id: 'ol', target: 'ol', place: 'before' },
      { kind: 'project-move', id: 'ol', target: 'cadence', place: 'dessus' },
      { kind: 'project-move', id: 'ol', target: 3, place: 'before' },
    ]) await ui.post(data, { in: 'projects' } as never)
  })
  expect(s.priorities()).toEqual([])
})

test('L449 — sans région Client (mobile), pas de liste ni de libellé de l’ordre des projets ; avec elle (terminal), le libellé', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  expect((await s.draw(70, 30, 'mobile')).text).not.toMatch(/ordre des projets/)
  expect((await s.draw(70, 30, 'terminal')).text).toMatch(/ordre des projets \(priority:\)/)
})

test('L449 — un seul projet : rien à ranger, ni liste ni libellé', async ($, on) => {
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify([TOUR[1]]) }) })
  await s.hud('lots')
  expect((await s.draw(70, 30, 'terminal')).text).not.toMatch(/ordre des projets/)
})

test('L449 — la ligne « cadence.yaml » du tour (fichier illisible) n’est pas un projet : ni rangée, ni cible', async ($, on) => {
  const broken = { project: 'cadence.yaml', error: 'cadence.yaml illisible : x', doing: [], drift: [], notes: [], next: null, repo: [], progress: { done: 0, doing: 0, todo: 0, added7: 0 } }
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify([broken, ...TOUR]) }) })
  await s.hud('lots')
  await projectGestures(s, async ui => {
    await ui.post({ kind: 'project-move', id: 'cadence.yaml', target: 'ol', place: 'before' }, { in: 'projects' } as never)
    await ui.post({ kind: 'project-move', id: 'ol', target: 'cadence.yaml', place: 'after' }, { in: 'projects' } as never)
  })
  expect(s.priorities()).toEqual([])
})

test('L449 — trop peu de place : la région des projets cède sa place à l’arbre des lots', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  const small = await s.draw(70, 6, 'terminal')
  expect(small.text).not.toMatch(/ordre des projets/)
  expect(small.text).toMatch(/L401/)
})

test('D-1, suite de L716 — la région des projets montre la barre colorée de chaque projet, fait/total et ses lots non clos : le seul endroit où l’avancement est dessiné', async ($, on) => {
  const withProgress = [
    { ...row('cadence', TOUR[0]!.lots), doing: [{ id: 'L401' }], progress: { done: 3, doing: 1, todo: 6, added7: 2 } },
    { ...row('ol', TOUR[1]!.lots), progress: { done: 9, doing: 0, todo: 1, added7: 0 } },
  ]
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(withProgress) }) })
  await s.hud('lots')
  const text = (await s.draw(70, 30, 'terminal')).text
  expect(text).toMatch(/ordre des projets/)
  expect(text).toMatch(/^▮▮▮▯▯▯▯▯▯▯ 3\/10  2 lots non clos$/m)
  expect(text).toMatch(/^▮{9}▯ 9\/10  1 lot non clos$/m)
})

test('L481 — un cadence qui ne donne pas progress : la ligne du projet garde le nombre de lots non clos, sans barre', async ($, on) => {
  const old = TOUR.map(r => ({ ...r, progress: undefined }))
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(old) }) })
  await s.hud('lots')
  const text = (await s.draw(70, 30, 'terminal')).text
  expect(text).toMatch(/cadence {2}2 lots non clos/)
  expect(text).toMatch(/ol {2}1 lot non clos/)
})

test('L495 — le nom de chaque projet est dans une boîte de largeur fixe, celle du plus long nom : l’alignement ne dépend pas des espaces (police proportionnelle)', async ($, on) => {
  const withProgress = [
    { ...row('cadence', TOUR[0]!.lots), progress: { done: 3, doing: 0, todo: 7, added7: 0 } },
    { ...row('jobmail-assistant', TOUR[1]!.lots), progress: { done: 5, doing: 0, todo: 5, added7: 0 } },
    { ...row('ol', TOUR[1]!.lots), progress: { done: 9, doing: 0, todo: 1, added7: 0 } },
  ]
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(withProgress) }) })
  await s.hud('lots')
  const found = await s.projectBoxes(70, 30, 'desktop')
  expect(found.map(b => b.text)).toEqual(['cadence', 'jobmail-assistant', 'ol']) // le nom seul, aucune espace de bourrage
  // L1171 : deux cellules de marge, qu'une police proportionnelle plus large que la métrique ne coupe pas le plus long nom
  expect(found.map(b => b.width)).toEqual(Array(3).fill('jobmail-assistant'.length + 2))
  expect(found.every(b => b.flexShrink === 0)).toBe(true)
})

// ── L592 : lots prêts, livrés et clos repliés ; colonne id jamais tronquée ─────────────────────────────────────────

/** Les lots d'un projet « cadence » : L584 (id de 4, colonne id de 6) et douze autres ids plus courts ; aucun n'est travaillé dans une vague. */
const FOURTEEN = [lot('L584'), ...Array.from({ length: 13 }, (_, i) => lot(`L${10 + i}`))]

/**
 * La cause de « L5… » (R8) n'est pas une largeur de colonne : idWidth est déjà le maximum. La colonne id était une Box de largeur FIXE de `idWidth` cellules de la métrique monospace de la surface,
 * et son Text est en police proportionnelle dans l'app de bureau (celle des captures de Sylvain, cf. L495, L134) : « L584 » y déborde de ses quatre cellules et `truncate-end` le rend « L5… ».
 * Le harnais ne dessine pas de police : il lit la mécanique qui l'empêche — une largeur MINIMALE (`minWidth`, la Box grandit de la fraction au lieu de couper) et aucune largeur fixe. Rouge avec `width`.
 */
const ID_TEXT = /^[\s▸▾├└]*L\d+(\/\d+)*$/

/** Les colonnes id et état du projet « cadence » : la Box (largeur minimale, aucune largeur fixe, jamais rétrécie) et le Text qu'elle porte (son texte entier, son repli). */
const idColumns = async ($: Parameters<TestBody>[0], bodyColumns: number, surface: 'terminal' | 'desktop' = 'desktop') => {
  const ui = (await $.ui.mount({ plugin: PLUGIN, surface, component: 'Pane', requestId: 'lots', props: { title: 'Lots', isFocused: false, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } } as never)) as Mounted<'desktop' | 'terminal', 'Pane'>
  await ui.drawn()
  // les lots qui jouent sont dans la région Client du projet ; les lots d'une ligne repliée dépliée (L592) sont des lignes de l'arbre du mod lui-même : on lit les deux
  const region = (await ui.findAll({ type: 'Client' })).find(c => c.key === 'lots:cadence')
  const found = async <P,>(type: string) => [...(await ui.findAll({ type })), ...(region ? await ui.findAll({ type, in: region.key } as never) : [])] as unknown as { props?: P; text?: string }[]
  const boxes = await found<{ width?: unknown; minWidth?: unknown; flexShrink?: unknown }>('Box')
  const texts = await found<{ wrap?: unknown }>('Text')
  await ui.unmount()
  const column = (b: (typeof boxes)[number]) => ({ text: b.text ?? '', minWidth: b.props?.minWidth, width: b.props?.width, flexShrink: b.props?.flexShrink })
  const STATE = /^(○ (à faire|libre)|▶ en cours|◌ en sommeil|⊘ bloqué|✔ (prêt|livré|clos))$/
  return {
    boxes: boxes.filter(b => ID_TEXT.test(b.text ?? '')).map(column),
    states: boxes.filter(b => STATE.test(b.text ?? '')).map(column),
    ids: texts.filter(t => ID_TEXT.test(t.text ?? '')).map(t => ({ text: t.text ?? '', wrap: t.props?.wrap })),
  }
}

test('R8 — rendu monté (bureau) à 49 colonnes, 14 lots dont L584 (le reste déplié) : chaque colonne id est une Box de largeur minimale 6 (retrait 2 + id 4), sans largeur fixe, jamais rétrécie — une largeur fixe de 6 cellules tronquait « L584 » en « L5… » dans l’app de bureau', async ($, on) => {
  const s = await session($, on, { kv: [['lotsViews', { 'more:cadence': true }]], tour: () => ({ exitCode: 0, stdout: JSON.stringify([row('cadence', FOURTEEN)]) }) })
  await s.hud('lots')
  const { boxes, ids, states } = await idColumns($, 49)
  expect(boxes).toHaveLength(14)
  expect(boxes.map(b => b.text)).toContain('  L584')
  // la mécanique anti-troncature : un minimum de 6 cellules monospace, aucune largeur fixe (la Box grandit si la police rend le texte plus large), et la Box ne cède rien à la ligne
  expect(boxes.filter(b => b.minWidth !== 6 || b.width !== undefined || b.flexShrink !== 0).map(b => b.text)).toEqual([])
  expect(ids).toHaveLength(14)
  expect(ids.every(t => t.wrap === 'truncate-end')).toBe(true) // ce qui dépasserait serait tronqué par « … » : c'est bien ce Text qui a rendu « L5… »
  // la colonne d'état (fiche mère R15 : jamais tronquée non plus) est mesurée de la même façon : « ○ libre » (7) + 2
  expect(states).toHaveLength(14)
  expect(states.filter(b => b.minWidth !== 9 || b.width !== undefined || b.flexShrink !== 0)).toEqual([])
})

test('R8 — rendu monté (terminal) : la même colonne, le terminal étant monospace, garde « L584 » entier dans son minimum de 6', async ($, on) => {
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify([row('cadence', FOURTEEN)]) }) })
  await s.hud('lots')
  const { boxes } = await idColumns($, 49, 'terminal')
  expect(boxes.find(b => b.text.includes('L584'))).toEqual({ text: '  L584', minWidth: 6, width: undefined, flexShrink: 0 })
  const d = await s.draw(49, 60, 'terminal')
  expect(d.texts.find(t => t.includes('L58'))).toContain('L584')
  expect(d.text).not.toContain('L5…')
})

test('R8 — rendu monté (bureau), sous-lot ├ L594/2 : colonne id de largeur minimale 10, « ├ L594/2 » entier, titre tronqué par « … »', async ($, on) => {
  const long = 'Un titre bien trop long pour tenir sur un corps de quarante-neuf colonnes'
  const lots = [lot('L594', 'doing', { title: long }), lot('L594/2', 'doing', { parent: 'L594', title: long }), lot('L594/1', 'todo', { parent: 'L594' })]
  const s = await session($, on, { kv: [['lotsViews', { 'open:cadence#L594': true }]], tour: () => ({ exitCode: 0, stdout: JSON.stringify([row('cadence', lots)]) }) })
  await s.hud('lots')
  const { boxes } = await idColumns($, 49)
  expect(boxes.find(b => b.text.includes('L594/2'))).toEqual({ text: '  ├ L594/2', minWidth: 10, width: undefined, flexShrink: 0 })
  expect(boxes.filter(b => b.minWidth !== 10 || b.width !== undefined)).toEqual([])
  const d = await s.draw(49, 60, 'desktop')
  expect(d.texts.some(t => t.includes('├') && t.includes('L594/2'))).toBe(true)
  expect(d.texts.find(t => t.includes('Un titre bien'))).toMatch(/…$/)
})

const CLOSED_TOUR = () => ({ exitCode: 0, stdout: JSON.stringify([{ ...row('cadence', [lot('L1'), lot('L2')]), closed: [{ id: 'L9', finished: '2026-11-04', delivered: true }, { id: 'L8', finished: '2026-11-04' }] }]) })

test('R1 — seuls des lots livrés : message d’état vide', async ($, on) => {
  const only = () => ({ exitCode: 0, stdout: JSON.stringify([{ ...row('cadence', []), closed: [{ id: 'L9', finished: '2026-11-04', delivered: true }] }]) })
  const s = await session($, on, { tour: only })
  await s.hud('lots')
  expect((await s.draw()).text).toContain('Aucun lot non clos dans les projets de ce dossier.')
})

// ── L712 (D-20) : l'arbre des lots d'abord dans le partage de la hauteur ──

const passage = (j: number) => JSON.stringify({ date: `2026-11-0${j}T09:00:00.000Z`, candidat: 'eq', bancs: ['1-a', '3-b', '6-c'], hebdo: false, vert: true, rouges: [] })
const BANC5 = [3, 4, 5, 6, 7].map(passage)
/** Les livraisons en échec qui font le bloc des décisions (L855 : la question de vague de la capture est partie avec les vagues). */
const FAILED_L712 = JSON.stringify(['ol', 'maritime', 'eywa', 'atlas'].map(project => ({ project, day: '1970-01-01', sha: 'abc1234', reason: 'CI en échec' })))
/** La répartition de la capture du 12-11, sans vague (L855 : plus de bloc des dépenses) : décisions, livraisons et un banc de 5 passages au-dessus de l'arbre. */
const crowded = async ($: Parameters<TestBody>[0], on: On, tour: unknown[] = TOUR) => {
  const s = await session($, on, { deliveries: () => FAILED_L712, last: () => LAST, banc: BANC5, tour: () => ({ exitCode: 0, stdout: JSON.stringify(tour) }) })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(5_000)
  return s
}
/** Ce que l'arbre montre des lots en cours : le compte de ceux qu'il cache, et « Pas la place » s'il n'en montre aucun. */
const vue = (text: string) => ({ caches: Number(text.match(/\+(\d+) lots? en cours non affichés?/)?.[1] ?? 0), place: text.includes('Pas la place de montrer un lot') })

test('L712 — la répartition de la capture (corps de 16 lignes) : le lot en cours reste visible, le banc se replie, jamais « Aucun lot non clos »', async ($, on) => {
  const s = await crowded($, on)
  const { text } = await s.draw(70, 16)
  expect(text).toContain('L401')
  expect(text).not.toContain('Aucun lot non clos')
  expect(text).not.toContain('Banc : 5 derniers passages')
})

test('L712 — haut assez : tous les blocs entiers, le banc avec ses 5 passages, et l’arbre', async ($, on) => {
  const s = await crowded($, on)
  const { text } = await s.draw(70, 60)
  expect(text).toContain('Banc : 5 derniers passages')
  expect(text).toContain('Dernière livraison par projet (2)')
  expect(text).toContain('Ce qui attend une décision')
  expect(text).toContain('L401')
  expect(text).toContain('L80')
})

test('L712 — les blocs cèdent dans l’ordre : le banc d’abord, puis les livraisons, les décisions en dernier ; le banc garde sa ligne repliée tant que l’arbre a sa part (L717)', async ($, on) => {
  const s = await crowded($, on)
  const at = async (rows: number) => (await s.draw(70, rows)).text
  const tall = await at(60)
  expect(tall).toContain('07-11 10:00') // le passage le plus récent, entier
  for (let rows = 30; rows >= 6; rows--) {
    const t = await at(rows)
    // un bloc ne perd sa dernière ligne qu'avant les décisions (l'ordre fin : tests/partage-l712.test.ts)
    if (!t.includes('Ce qui attend une décision')) expect({ rows, livraisons: t.includes('Dernière livraison') }).toEqual({ rows, livraisons: false })
    // le banc replié garde son dernier verdict, jamais au prix d'un lot en cours de l'arbre (suite de revue de L717)
    if (!t.includes('Banc : 5 derniers passages') && /^Banc/m.test(t)) expect({ rows, banc: t.match(/^Banc : 07-11 10:00 {2}court {2}✓ vert$/gm)?.length, ...vue(t) }).toEqual({ rows, banc: 1, caches: 0, place: false })
  }
})

test('L712 — un panneau trop petit pour un seul lot le dit, sans prétendre qu’il n’y a aucun lot', async ($, on) => {
  const s = await crowded($, on)
  const { text } = await s.draw(70, 3)
  // les lots en cours du plan : L401 et sa sous-tâche L401/1 (L855 : la question de vague de L80 n'en fait plus un troisième)
  expect(text).toContain('Pas la place de montrer un lot (+2 lots en cours non affichés · +2 projets ouverts non affichés) : agrandir le panneau.')
  expect(text).not.toContain('Aucun lot non clos')
})

test('L712 — un projet à lot en cours placé après un autre reste visible quand la hauteur le permet', async ($, on) => {
  const many = row('ol', ['L80', 'L81', 'L82', 'L83', 'L84', 'L85'].map(id => lot(id)))
  const s = await crowded($, on, [many, TOUR[0]])
  const { text } = await s.draw(70, 18)
  expect(text).toContain('L401')
  expect(text).not.toContain('Aucun lot non clos')
})

// ── L712, suite de revue : 13 projets, le projet en cours loin dans priority: ──

/** 13 projets de `n` lots ; au rang `rang`, cadence, dont L679 est en cours. */
const TREIZE = (rang: number, n: number) =>
  Array.from({ length: 13 }, (_, i) =>
    i + 1 === rang ? row('cadence', [lot('L679', 'doing'), ...Array.from({ length: n - 1 }, (_, j) => lot(`L${700 + j}`))]) : row(`p${i + 1}`, Array.from({ length: n }, (_, j) => lot(`P${i + 1}x${j + 1}`))),
  )

for (const [rang, n] of [[7, 3], [7, 12], [13, 3], [13, 12]] as const)
  test(`L712 — 13 projets, cadence ${rang}e de priority:, ${n} lots chacun : de 16 à 50 lignes, L679 est à l’écran, jamais un panneau sans lui ni sans le compter`, async ($, on) => {
    const s = await crowded($, on, TREIZE(rang, n))
    for (let rows = 16; rows <= 50; rows++) {
      const { text } = await s.draw(70, rows)
      expect({ rows, L679: text.includes('L679'), cadence: text.includes('cadence') }).toEqual({ rows, L679: true, cadence: true })
      expect(text).not.toContain('Aucun lot non clos')
      expect(text).not.toContain('en cours non affiché')
    }
  })

test('L712 — un corps où même les lots en cours ne tiennent pas : le pied les compte à part', async ($, on) => {
  const tour = Array.from({ length: 13 }, (_, i) => row(`p${i + 1}`, [lot(`A${i + 1}`, 'doing'), lot(`B${i + 1}`)]))
  const s = await crowded($, on, tour)
  const { text } = await s.draw(70, 12)
  // L1119 : la forme longue (avec « +9 projets ouverts non affichés ») déborde de 70 colonnes : la forme courte, les lots en cours toujours en tête
  expect(text).toMatch(/^… hors vue : \d+ lots en cours · \d+ autres lots · projets : \d+ ouverts$/m)
  expect(text).not.toMatch(/B\d+/) // aucun lot à faire tant qu'un lot en cours manque
})

// L687 (D-1) : « à commiter » seulement dans un dépôt git. Le dossier parent qui porte le priority: de dix projets n'en est pas un : le panneau y disait « à commiter ».
const NOT_GIT = () => ({ exitCode: 128, stdout: '', stderr: 'fatal: not a git repository (or any of the parent directories): .git\n' })

test('L687 — dossier des plans hors dépôt git : l’ordre des projets est écrit, le panneau ne dit pas « à commiter »', async ($, on) => {
  const s = await session($, on, { priority: () => ({ exitCode: 0, stdout: 'ol placé avant cadence', stderr: '' }), git: NOT_GIT })
  await s.hud('lots')
  const text = await projectGestures(s, async ui => {
    await ui.pointer(pdown(1))
    await ui.pointer(pmove(0))
    await ui.pointer(pup(0))
  })
  expect(s.runs.filter(a => a[0] === 'git')).toContainEqual(['git', '-C', '/x', 'rev-parse', '--is-inside-work-tree'])
  expect(text).toMatch(/✔ ol placé avant cadence — priority: du cadence.yaml est modifiée \(dossier hors dépôt git : rien à commiter\)$/m)
  expect(text).not.toMatch(/, à commiter/)
})

test('L687 — projet hors dépôt git : raf move passe, le panneau ne dit pas « à commiter »', async ($, on) => {
  const s = await moves($, on, { git: NOT_GIT })
  await s.hud('lots')
  const text = await s.gestures(async ui => {
    await ui.pointer(down(3))
    await ui.pointer(move(0))
    await ui.pointer(up(0))
  })
  expect(s.rafs()).toEqual([['raf', 'move', 'L402', '--before', 'L401']])
  expect(text).toMatch(/✔ L402 placé avant L401 — le plan est modifié \(dossier hors dépôt git : rien à commiter\)$/m)
  expect(text).not.toMatch(/à commiter \(raf move/)
})

test('D-1, suite de L716 — treize projets, panneau de 95 ou 200 colonnes : chaque projet de l’ordre a sa barre et fait/total, une seule fois', async ($, on) => {
  const thirteen = Array.from({ length: 13 }, (_, i) => ({ ...row(i === 0 ? 'cadence' : `projet-${i}`, [lot(`L${i + 1}`)]), progress: { done: i + 1, doing: 0, todo: 13 - i, added7: 0 } }))
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(thirteen) }) })
  await s.hud('lots')
  for (const columns of [95, 200])
    for (const surface of ['terminal', 'desktop'] as const) {
      const { text } = await s.draw(columns, 60, surface)
      expect(text).toMatch(/ordre des projets/)
      // chaque projet a fait i+1 lots sur 14 : un fait/total distinct par projet, présent une fois et une seule
      for (const [i, r] of thirteen.entries()) expect([r.project, text.match(new RegExp(`^[▮▯]{10} ${i + 1}/14 {2}1 lot non clos$`, 'gm'))?.length]).toEqual([r.project, 1])
      // l'arbre ne répète pas la barre que porte l'ordre des projets
      expect(text).not.toMatch(/\/14 · /)
    }
})

test('D-1, suite de L716 — panneau trop court pour l’ordre des projets : la barre passe sur la ligne de chaque projet de l’arbre, une seule fois', async ($, on) => {
  const thirteen = Array.from({ length: 13 }, (_, i) => ({ ...row(i === 0 ? 'cadence' : `projet-${i}`, [lot(`L${i + 1}`)]), progress: { done: i + 1, doing: 0, todo: 13 - i, added7: 0 } }))
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(thirteen) }) })
  await s.hud('lots')
  for (const surface of ['terminal', 'desktop'] as const) {
    const { text } = await s.draw(95, 16, surface)
    expect(text).not.toMatch(/ordre des projets/)
    expect(text).toMatch(/^ {2}▮▯{9} 1\/14 · 1 lot non clos$/m) // cadence, premier projet de l'arbre
    expect(text.match(/ 1\/14 /g)).toHaveLength(1)
  }
})

// ── L717 : panneau ouvert sur un plan long, sans banc en cours, le dernier verdict du banc reste dessiné, sur une ligne ──

/** 13 projets dont chacun a un lot en cours : l'arbre réclame toute la hauteur jusqu'à une trentaine de lignes. */
const EN_COURS_13 = Array.from({ length: 13 }, (_, i) => row(`p${i + 1}`, [lot(`A${i + 1}`, 'doing'), lot(`B${i + 1}`)]))
const rouge = JSON.stringify({ date: '2026-11-12T17:00:00.000Z', candidat: 'eq', bancs: ['1-a', '3-b', '6-c'], hebdo: false, vert: false, rouges: ['tokens', 'durée'] })
for (const [verdict, banc, attendu] of [
  ['vert', BANC5, /^Banc : 07-11 10:00 {2}court {2}✓ vert$/gm],
  ['rouge', [...BANC5, rouge], /^Banc : 12-11 18:00 {2}court {2}✗ rouge : tokens, durée$/gm],
] as const)
  test(`L717 — 13 projets de 12 lots, 95 colonnes, aucun banc en cours, dernier passage ${verdict} : de 6 à 50 lignes, le verdict est dans le panneau, une seule ligne, tant que l’arbre a sa part`, async ($, on) => {
    const s = await session($, on, { deliveries: () => FAILED_L712, last: () => LAST, banc: [...banc], tour: () => ({ exitCode: 0, stdout: JSON.stringify(TREIZE(7, 12)) }) })
    await s.advance(5_000)
    await s.hud('lots')
    await s.advance(5_000)
    for (let rows = 6; rows <= 50; rows++) {
      const { text } = await s.draw(95, rows)
      const entier = text.includes('Banc : 6 derniers passages') || text.includes('Banc : 5 derniers passages')
      expect(text.match(/^Banc/gm)?.length ?? 0).toBeLessThanOrEqual(1)
      // le banc ne cède sa ligne repliée qu'à un arbre qui n'a pas sa part (L712, suite de revue de L717) : ici, de 6 à 50 lignes, l'arbre l'a toujours
      expect({ rows, ...vue(text) }).toEqual({ rows, caches: 0, place: false })
      // 2e revue L1119 (Claude 1) : à 17 lignes, la ligne du banc prenait seule celle du treizième projet (« +1 projet ouvert non affiché ») ; elle la lui cède,
      // à cette hauteur seulement (à 16 il en manquerait un même sans elle, à 18 les deux tiennent)
      const absents = text.match(/\+(\d+) projets? ouverts? non affichés?/)?.[1] ?? '0'
      expect({ rows, verdict: entier || text.match(attendu)?.length === 1, absents: rows <= 17 ? absents : '0' }).toEqual({ rows, verdict: rows !== 17, absents: rows === 17 ? '0' : absents })
      if (rows === 16) expect(absents).toBe('2') // sans la ligne du banc il en manquerait encore un : le verdict reste
    }
  })

// ── L717, suite de revue : la ligne du banc ne prend jamais la place d'un lot en cours (L712) ──

for (const [nom, tour] of [['13 projets en cours', EN_COURS_13], ['TOUR', TOUR], ['TREIZE(7, 12)', TREIZE(7, 12)]] as const)
  test(`L717 — ${nom}, 95 colonnes, de 3 à 45 lignes : avec un banc, l’arbre cache autant de lots en cours que sans banc ; le verdict n’est là que si l’arbre a sa part`, async ($, on) => {
    const banc = [...BANC5]
    const s = await session($, on, { deliveries: () => FAILED_L712, last: () => LAST, banc, tour: () => ({ exitCode: 0, stdout: JSON.stringify(tour) }) })
    await s.advance(5_000)
    await s.hud('lots')
    await s.advance(5_000)
    const hauteurs = Array.from({ length: 43 }, (_, i) => i + 3)
    const avec: { text: string }[] = []
    for (const rows of hauteurs) avec.push(await s.draw(95, rows))
    banc.splice(0) // le même panneau, l'historique du banc vidé
    await s.advance(5_000)
    const { text: sansBanc } = await s.draw(95, 40)
    expect(sansBanc).not.toMatch(/^Banc/m)
    for (const [i, rows] of hauteurs.entries()) {
      const { text } = await s.draw(95, rows)
      expect({ rows, ...vue(avec[i]!.text) }).toEqual({ rows, ...vue(text) })
      if (/^Banc : 07-11/m.test(avec[i]!.text)) expect({ rows, ...vue(avec[i]!.text) }).toEqual({ rows, caches: 0, place: false })
    }
  })

test('L717 — 13 projets en cours, 95 colonnes : à 29 lignes aucun lot en cours caché, à 6 lignes un lot montré, avec le banc comme sans', async ($, on) => {
  const banc = [...BANC5]
  const s = await session($, on, { deliveries: () => FAILED_L712, last: () => LAST, banc, tour: () => ({ exitCode: 0, stdout: JSON.stringify(EN_COURS_13) }) })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(5_000)
  for (const pass of ['banc', 'sans banc']) {
    const { text: t29 } = await s.draw(95, 29)
    expect({ pass, ...vue(t29) }).toEqual({ pass, caches: 0, place: false })
    const { text: t6 } = await s.draw(95, 6)
    expect({ pass, place: vue(t6).place, lot: /A\d+/.test(t6) }).toEqual({ pass, place: false, lot: true })
    banc.splice(0)
    await s.advance(5_000)
  }
})
// ── L1171 (D-65) : chaque projet du tour a sa barre, ceux dont tous les lots sont clos compris ; toutes les barres commencent à la même colonne ──

/** Le dossier de la capture du 16-12 : seize projets, six aux lots tous clos (sous « Dernière livraison » mais sans barre avant L1171), dix avec des lots ouverts, deux en cours. */
const FINIS = ['blue-fleet', 'evatosorus', 'finance-tracker', 'ol-companion', 'jobmail-assistant', 'expertise-gis']
const OUVERTS = ['cadence', 'alfred', 'maritime-atlas', 'salon', 'eywa', 'atlas', 'ol', 'mini', 'pro', 'veille']
const SEIZE = [
  ...OUVERTS.map((p, i) => ({ ...row(p, [lot(`${p.toUpperCase()}1`, i < 2 ? 'doing' : 'todo'), lot(`${p.toUpperCase()}2`)]), progress: { done: i + 1, doing: i < 2 ? 1 : 0, todo: i < 2 ? 1 : 2, added7: 0 } })),
  ...FINIS.map((p, i) => ({ ...row(p, []), progress: { done: i + 3, doing: 0, todo: 0, added7: 0 } })),
]
const LAST_SEIZE = JSON.stringify(SEIZE.map(r => ({ project: r.project, day: '1970-01-01', sha: 'abcdef0', status: 'verte', green: '1970-01-01' })))
/** La ligne de barre d'un projet dans l'ordre des projets : sa barre, fait/total, puis ce qu'il tient. */
const barLine = (r: (typeof SEIZE)[number]) => {
  const total = r.progress.done + r.progress.doing + r.progress.todo
  return new RegExp(`^[▮▯]{10} ${r.progress.done}/${total} {2}${r.lots.length === 0 ? 'tous clos' : '\\d+ lots? non clos'}$`, 'gm')
}
/** La même barre sur la ligne d'un projet de l'arbre, sans l'ordre des projets : « ␣␣▮▮▮▯… fait/total · ce qu'il tient ». */
const treeBar = (r: (typeof SEIZE)[number]) => {
  const total = r.progress.done + r.progress.doing + r.progress.todo
  return new RegExp(`^ {2}[▮▯]{10} ${r.progress.done}/${total} · ${r.lots.length === 0 ? 'tous clos' : '\\d+ lots? non clos'}`, 'gm')
}
/** Les projets finis dont la ligne n'a pas tenu, que la ligne de ce qui manque compte (« +N projets tous clos non affichés »), ou le message « Pas la place ». */
const closComptes = (text: string) => Number(text.match(/\+(\d+) projets? tous clos non affichés?/)?.[1] ?? 0)

test('L1171 — seize projets dont six finis, livraisons des seize, 45 lignes : l’ordre des projets est là, chaque projet a sa ligne, les finis barre pleine « tous clos »', async ($, on) => {
  const s = await session($, on, { last: () => LAST_SEIZE, banc: BANC5, tour: () => ({ exitCode: 0, stdout: JSON.stringify(SEIZE) }) })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(5_000)
  for (const surface of ['terminal', 'desktop'] as const) {
    // avant L1171, l'ordre demandait 17 lignes plus deux par projet à l'arbre (50 au moins) : à 45, jamais dessiné, et les six finis sans barre nulle part
    const { text } = await s.draw(100, 45, surface)
    expect(text).toMatch(/ordre des projets/)
    for (const r of SEIZE) expect([surface, r.project, text.match(barLine(r))?.length]).toEqual([surface, r.project, 1])
    for (const [i, p] of FINIS.entries()) expect(text).toMatch(new RegExp(`^▮{10} ${i + 3}/${i + 3} {2}tous clos$`, 'm'))
    expect(vue(text)).toEqual({ caches: 0, place: false }) // l'arbre garde ses lots en cours
    expect(text).toMatch(/^Dernière livraison/m) // le bloc des livraisons replié en une ligne, pas retiré
    expect(text).toMatch(/^Banc/m) // le dernier verdict du banc garde sa ligne (L717)
    const boxes = await s.projectBoxes(100, 45, surface)
    expect(boxes.map(b => b.text)).toEqual(SEIZE.map(r => r.project))
    expect(new Set(boxes.map(b => b.width))).toEqual(new Set(['jobmail-assistant'.length + 2]))
  }
})

test('L1171 — de 20 à 60 lignes : quand l’ordre des projets est dessiné, chaque projet du tour y a sa ligne et l’arbre ne cache aucun lot en cours de plus que sans lui', async ($, on) => {
  const s = await session($, on, { last: () => LAST_SEIZE, tour: () => ({ exitCode: 0, stdout: JSON.stringify(SEIZE) }) })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(5_000)
  let shown = 0
  for (let rows = 20; rows <= 60; rows++) {
    const { text } = await s.draw(100, rows, 'terminal')
    const mobile = (await s.draw(100, rows, 'mobile')).text // sans région Client : jamais d'ordre, l'arbre seul
    if (!/ordre des projets/.test(text)) continue
    shown++
    for (const r of SEIZE) expect([rows, r.project, text.match(barLine(r))?.length]).toEqual([rows, r.project, 1])
    expect({ rows, ...vue(text) }).toEqual({ rows, ...vue(mobile) })
  }
  expect(shown).toBeGreaterThan(30)
})

test('L1171 — panneau trop court pour l’ordre : la barre de chaque ligne de projet de l’arbre commence après une boîte de même largeur (nom et bascule), terminal et bureau', async ($, on) => {
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(SEIZE) }) })
  await s.hud('lots')
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await (async () => {
      const m = (await $.ui.mount({ plugin: PLUGIN, surface, component: 'Pane', requestId: 'lots', props: { title: 'Lots', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 18 }, view: {} } } as never)) as Mounted<'desktop' | 'terminal', 'Pane'>
      await m.drawn()
      return m
    })()
    const boxes = (await ui.findAll({ type: 'Box' })) as unknown as { key?: string; text?: string; props?: { width?: unknown; flexShrink?: unknown } }[]
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    await ui.unmount()
    expect(texts.join('\n')).not.toMatch(/ordre des projets/)
    const labels = boxes.filter(b => b.key?.startsWith('label:'))
    expect(labels.length).toBeGreaterThanOrEqual(2)
    // « alfred » et « maritime-atlas » (capture du 12-12) : la même boîte, celle du plus long libellé de l'arbre et de sa marge
    const longest = Math.max(...labels.map(b => (b.text ?? '').length))
    expect(labels.map(b => [b.key, b.props?.width, b.props?.flexShrink])).toEqual(labels.map(b => [b.key, longest + 2, 0]))
    expect(labels.map(b => b.key)).toEqual(expect.arrayContaining(['label:alfred', 'label:maritime-atlas']))
  }
})

test('L1171 — tous les projets finis : l’ordre des projets montre leurs barres pleines au-dessus de « Aucun lot non clos »', async ($, on) => {
  const finis = FINIS.slice(0, 3).map((p, i) => ({ ...row(p, []), progress: { done: i + 1, doing: 0, todo: 0, added7: 0 } }))
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(finis) }) })
  await s.hud('lots')
  const { text } = await s.draw(70, 30, 'terminal')
  expect(text).toMatch(/ordre des projets/)
  for (const [i] of finis.entries()) expect(text).toMatch(new RegExp(`^▮{10} ${i + 1}/${i + 1} {2}tous clos$`, 'm'))
  expect(text).toContain('Aucun lot non clos dans les projets de ce dossier.')
})

test('L1171 — un projet dont le dernier lot se ferme entre deux lectures garde sa ligne, barre pleine ; rouvert, il redit ses lots non clos', async ($, on) => {
  const ouvert = [SEIZE[0]!, { ...row('ol-companion', [lot('OC9')]), progress: { done: 4, doing: 0, todo: 1, added7: 0 } }]
  const ferme = [SEIZE[0]!, { ...row('ol-companion', []), progress: { done: 5, doing: 0, todo: 0, added7: 0 } }]
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(ouvert) }) })
  await s.hud('lots')
  expect((await s.draw(70, 30, 'terminal')).text).toMatch(/^[▮▯]{10} 4\/5 {2}1 lot non clos$/m)
  s.tour.current = () => ({ exitCode: 0, stdout: JSON.stringify(ferme) })
  await s.advance(61_000)
  const closed = (await s.draw(70, 30, 'terminal')).text
  expect(closed).toMatch(/^▮{10} 5\/5 {2}tous clos$/m)
  expect(closed).not.toMatch(/4\/5/) // la lecture d'avant ne reste pas à côté de la nouvelle
  s.tour.current = () => ({ exitCode: 0, stdout: JSON.stringify(ouvert) })
  await s.advance(61_000)
  const reopened = (await s.draw(70, 30, 'terminal')).text
  expect(reopened).toMatch(/^[▮▯]{10} 4\/5 {2}1 lot non clos$/m)
  expect(reopened).not.toMatch(/tous clos/)
})

test('L1171 — « tous clos » ne se dit que d’un projet sans aucun lot ouvert au tour et sans reste à l’avancement : une sous-tâche ouverte, un avancement qui a un reste, un plan vide ne le disent pas', async ($, on) => {
  const cas = [
    { ...row('taches', [lot('T1/1', 'todo', { parent: 'T1' })]), progress: { done: 1, doing: 0, todo: 0, added7: 0 } }, // sous-tâche ouverte d'un lot clos
    { ...row('reste', []), progress: { done: 2, doing: 0, todo: 1, added7: 0 } }, // avancement qui dit un reste (tour incohérent)
    { ...row('vide', []), progress: { done: 0, doing: 0, todo: 0, added7: 0 } }, // plan sans lot
  ]
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(cas) }) })
  await s.hud('lots')
  const { text } = await s.draw(70, 30, 'terminal')
  expect(text).toMatch(/ordre des projets/)
  expect(text).not.toMatch(/tous clos/)
  for (const figures of ['1/1', '2/3', '0/0']) expect(text).toMatch(new RegExp(`^[▮▯]{10} ${figures} {2}0 lot non clos$`, 'm'))
})

test('L1171 — deux projets, 12 lignes, six livraisons : l’ordre des projets passe avant le détail des livraisons, replié en une ligne ; l’arbre garde son lot en cours', async ($, on) => {
  const many = JSON.stringify(Array.from({ length: 6 }, (_, i) => ({ project: `p${i}`, day: '1970-01-01', sha: 'abcdef0', status: 'verte', green: '1970-01-01' })))
  const s = await session($, on, { last: () => many })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(5_000)
  const { texts, text } = await s.draw(100, 12)
  expect(text).toMatch(/ordre des projets/)
  expect(texts.filter(t => /^✔ p\d/.test(t))).toHaveLength(0)
  expect(text).toMatch(/^Dernière livraison/m)
  expect(texts.some(t => /L401/.test(t))).toBe(true)
})

test('L1171 (revue, Codex 1) — dix projets de 21 lots repliés, 20 lignes : déplier p0 ne le fait pas disparaître derrière l’ordre des projets ; son nom et un de ses lots restent', async ($, on) => {
  const dix = Array.from({ length: 10 }, (_, p) => row(`p${p}`, Array.from({ length: 21 }, (_, i) => lot(`P${p}L${i + 1}`))))
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(dix) }) })
  await s.hud('lots')
  // tout replié, l'ordre des projets a sa place : la règle ne le retire pas sans raison
  for (const surface of ['terminal', 'desktop'] as const) expect([surface, /ordre des projets/.test((await s.draw(100, 20, surface)).text)]).toEqual([surface, true])
  await s.press('p0')
  for (const surface of ['terminal', 'desktop'] as const) {
    const { text } = await s.draw(100, 20, surface)
    expect([surface, /^▾ p0$/m.test(text)]).toEqual([surface, true])
    expect([surface, /P0L\d+/.test(text)]).toEqual([surface, true])
  }
})

test('L1205 (Codex 1) — six projets de 21 lots, 19 lignes : déplier p0 puis p1 ne fait pas disparaître p1 ; chacun garde un lot, terminal et bureau', async ($, on) => {
  const six = Array.from({ length: 6 }, (_, p) => row(`p${p}`, Array.from({ length: 21 }, (_, i) => lot(`P${p}L${i + 1}`))))
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(six) }) })
  await s.hud('lots')
  await s.press('p0')
  // p0 seul déplié : l'ordre des projets garde sa place (p1 replié n'a pas de lot à perdre)
  for (const surface of ['terminal', 'desktop'] as const) expect([surface, /ordre des projets/.test((await s.draw(100, 19, surface)).text)]).toEqual([surface, true])
  await s.press('p1')
  for (const surface of ['terminal', 'desktop'] as const) {
    const { text } = await s.draw(100, 19, surface)
    expect([surface, /^▾ p1\b/m.test(text), /P1L\d+/.test(text), /P0L\d+/.test(text)]).toEqual([surface, true, true, true])
    for (const p of ['p2', 'p3', 'p4', 'p5']) expect([surface, p, new RegExp(`^▸ ${p}\\b`, 'm').test(text)]).toEqual([surface, p, true])
  }
})

const FINI_L1205 = (p: string) => ({ ...row(p, []), progress: { done: 3, doing: 0, todo: 0, added7: 0 } })
const A_L1205 = { ...row('a', [lot('A1'), lot('A2'), lot('A3')]), progress: { done: 1, doing: 0, todo: 3, added7: 0 } }
const QUATORZE_L1205 = Array.from({ length: 14 }, (_, i) => FINI_L1205(`f${i}`))

test('L1205 (Codex 2) — 18 lignes, quatorze projets clos et un projet à trois lots libres : les quatorze barres et celle du projet, jamais « Pas la place »', async ($, on) => {
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify([A_L1205, ...QUATORZE_L1205]) }) })
  await s.hud('lots')
  for (const surface of ['terminal', 'mobile'] as const) {
    const { text } = await s.draw(100, 18, surface)
    expect([surface, text.includes('Pas la place')]).toEqual([surface, false])
    expect([surface, text.match(/^ {2}▮{10} 3\/3 · tous clos$/gm)?.length]).toEqual([surface, 14])
    expect([surface, /^▾ a$/m.test(text) && /^ {2}[▮▯]{10} 1\/4 · 3 lots non clos$/m.test(text), /… \+3 lots de plus/.test(text)]).toEqual([surface, true, true])
  }
})

test('L1205 (Codex 2) — quinze projets clos puis le projet à lots, 18 lignes : les barres qui tiennent restent, « Pas la place » se dit sous elles, la seizième comptée', async ($, on) => {
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify([...QUATORZE_L1205, FINI_L1205('f14'), A_L1205]) }) })
  await s.hud('lots')
  const { text } = await s.draw(100, 18, 'terminal')
  expect(text.match(/^ {2}▮{10} 3\/3 · tous clos$/gm)?.length).toBe(15)
  expect(text).toMatch(/^Pas la place de montrer un lot \(\+1 projet ouvert non affiché\) : agrandir le panneau\.$/m)
  // trop court pour une seule ligne : le message seul, qui compte les quinze projets clos et le projet à lots
  const court = (await s.draw(100, 3, 'terminal')).text
  expect(court).toContain('Pas la place de montrer un lot (+1 projet ouvert non affiché · +15 projets tous clos non affichés) : agrandir le panneau.')
  expect(court).not.toMatch(/tous clos$/m)
})

test('L1171 (revue) — sans l’ordre des projets (terminal trop court, mobile) : chaque projet fini a sa ligne et sa barre pleine, ou il est compté ; jamais perdu sans un mot', async ($, on) => {
  const s = await session($, on, { last: () => LAST_SEIZE, banc: BANC5, tour: () => ({ exitCode: 0, stdout: JSON.stringify(SEIZE) }) })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(5_000)
  const finis = SEIZE.filter(r => r.lots.length === 0)
  const cas: [number, 'terminal' | 'mobile'][] = [[25, 'terminal'], [45, 'mobile'], ...Array.from({ length: 51 }, (_, i): [number, 'terminal' | 'mobile'] => [10 + i, i % 2 ? 'terminal' : 'mobile'])]
  for (const [rows, surface] of cas) {
    const { text } = await s.draw(100, rows, surface)
    if (/ordre des projets/.test(text)) continue
    const montres = finis.filter(r => (text.match(treeBar(r))?.length ?? 0) === 1).length
    expect({ rows, surface, n: montres + closComptes(text) }).toEqual({ rows, surface, n: finis.length })
    // une barre pleine : chaque projet fini montré a « ▮▮▮▮▮▮▮▮▮▮ n/n · tous clos »
    for (const r of finis) if (text.match(treeBar(r))) expect(text).toMatch(new RegExp(`^ {2}▮{10} ${r.progress.done}/${r.progress.done} · tous clos$`, 'm'))
  }
  // à 25 lignes (scénario de la revue) et sur mobile à 45, chacun a sa barre : dans l'ordre des projets s'il est dessiné, sinon dans l'arbre
  for (const [rows, surface] of [[25, 'terminal'], [45, 'mobile']] as const) {
    const { text } = await s.draw(100, rows, surface)
    expect({ rows, surface, montres: finis.filter(r => text.match(treeBar(r)) || text.match(barLine(r))).length }).toEqual({ rows, surface, montres: finis.length })
  }
  expect(/ordre des projets/.test((await s.draw(100, 45, 'mobile')).text)).toBe(false) // mobile : sans région Client, l'arbre seul
})

test('L1171 (revue) — trois livraisons rouges, 25 lignes : les décisions gardent leurs lignes et les projets finis la leur ou leur compte', async ($, on) => {
  const rouges = JSON.stringify(SEIZE.slice(0, 3).map(r => ({ project: r.project, day: '1970-01-01', sha: 'abcdef0', status: 'rouge', green: null })))
  const s = await session($, on, { last: () => rouges, tour: () => ({ exitCode: 0, stdout: JSON.stringify(SEIZE) }) })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(5_000)
  for (const surface of ['terminal', 'mobile'] as const) {
    const { text } = await s.draw(100, 25, surface)
    if (/ordre des projets/.test(text)) continue
    const finis = SEIZE.filter(r => r.lots.length === 0)
    expect({ surface, n: finis.filter(r => text.match(treeBar(r))).length + closComptes(text) }).toEqual({ surface, n: finis.length })
  }
})

test('L1171 (D-67) — le titre dit la version du mod (son plugin.json) et celle du cadence en service avec le sha court de sa copie', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  for (const surface of ['terminal', 'desktop', 'mobile'] as const) {
    const { texts } = await s.draw(140, 30, surface)
    expect([surface, texts.some(t => /^Lots .*cadence-hud 0\.9\.1 · cadence 3\.2\.1 \(64f1bb5\)$/.test(t))]).toEqual([surface, true])
  }
})

test('L1171 (D-67) — version relue avec le tour : une mise en service pendant la session se voit au tour suivant ; une lecture en échec ne laisse pas l’ancienne', async ($, on) => {
  const s = await session($, on)
  await s.hud('lots')
  expect((await s.draw(140, 30)).text).toContain('cadence 3.2.1 (64f1bb5)')
  s.versions.current = () => ({ exitCode: 0, stdout: JSON.stringify({ version: '3.3.0', service: 'abcdef012345', enService: true }) })
  s.tour.current = () => ({ exitCode: 0, stdout: JSON.stringify([...TOUR, row('neuf', [lot('N1')])]) }) // un plan qui change : le tour relit
  await s.advance(61_000)
  const apres = (await s.draw(140, 30)).text
  expect(apres).toContain('cadence 3.3.0 (abcdef0)')
  expect(apres).not.toContain('64f1bb5')
  s.versions.current = () => ({ exitCode: 1, stdout: '' })
  s.tour.current = () => ({ exitCode: 0, stdout: JSON.stringify(TOUR) })
  await s.advance(61_000)
  const echec = (await s.draw(140, 30)).text
  expect(echec).toContain('cadence-hud 0.9.1 · cadence ?')
  expect(echec).not.toContain('3.3.0')
  s.versions.current = () => ({ deny: 'délai dépassé' })
  s.tour.current = () => ({ exitCode: 0, stdout: JSON.stringify([...TOUR, row('neuf', [lot('N1')])]) })
  await s.advance(61_000)
  expect((await s.draw(140, 30)).text).toContain('cadence-hud 0.9.1 · cadence ?')
})

test('L1171 (D-67) — le cadence du PATH n’est pas la copie en service : le titre le dit au lieu d’un sha ; plugin.json illisible : « cadence-hud ? »', async ($, on) => {
  const s = await session($, on, {
    versions: () => ({ exitCode: 0, stdout: JSON.stringify({ version: '3.2.1', service: '64f1bb51fd30', enService: false }) }),
    manifest: () => new Error('EACCES'),
  })
  await s.hud('lots')
  const { text } = await s.draw(140, 30)
  expect(text).toContain('cadence-hud ? · cadence 3.2.1 (hors service)')
  expect(text).not.toContain('64f1bb5')
})

test('L1171 (D-67) — un plugin.json sans version : « cadence-hud ? », jamais une version recopiée', async ($, on) => {
  const s = await session($, on, { manifest: () => '{"name":"cadence-hud"}' })
  await s.hud('lots')
  expect((await s.draw(140, 30)).text).toContain('cadence-hud ? · cadence 3.2.1 (64f1bb5)')
})

// ── L1119 (D-60) : décisions, livraisons et banc au-dessus de l'arbre, à toutes les hauteurs sur l'app de bureau : chaque projet a sa ligne et son état, barres alignées ──

test('L1119 — bureau, quatre décisions, seize livraisons et le banc, de 8 à 70 lignes : chaque projet montre son état (barre, « tous clos » ou ses lots) ou il est compté dans son état ; dès 21 lignes, les seize ; les barres commencent à la même colonne', async ($, on) => {
  // vécu 09-12 (capture de Sylvain) : l'ordre des projets disparaissait dès que ces trois blocs prenaient la hauteur, l'arbre restait sans les projets finis et aux barres décalées
  const s = await session($, on, { deliveries: () => FAILED_L712, last: () => LAST_SEIZE, banc: BANC5, tour: () => ({ exitCode: 0, stdout: JSON.stringify(SEIZE) }) })
  await s.advance(5_000)
  await s.hud('lots')
  await s.advance(5_000)
  const ouverts = SEIZE.filter(r => r.lots.length > 0)
  let avecOrdre = 0
  let sansOrdre = 0
  for (let rows = 8; rows <= 70; rows++) {
    const ui = (await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'Pane', requestId: 'lots', props: { title: 'Lots', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: rows }, view: {} } } as never)) as Mounted<'desktop', 'Pane'>
    await ui.drawn()
    const own = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    const clients = await ui.findAll({ type: 'Client' })
    const inRegions = await Promise.all(clients.map(async c => (await ui.findAll({ type: 'Text', in: c.key } as never)).map(t => t.text ?? '')))
    const projectRegion = clients.find(c => c.key === 'projects')
    const boxes = (await ui.findAll({ type: 'Box', ...(projectRegion ? { in: projectRegion.key } : {}) } as never)) as unknown as { key?: string; text?: string; props?: { width?: unknown; flexShrink?: unknown } }[]
    await ui.unmount()
    const text = [...own, ...inRegions.flat()].join('\n')
    const ordre = /ordre des projets/.test(text)
    // l'état de chaque projet : sa ligne de l'ordre des projets, ou celle de l'arbre ; jamais les deux
    const montres = SEIZE.filter(r => (text.match(barLine(r))?.length ?? 0) + (text.match(treeBar(r))?.length ?? 0) === 1)
    // un projet dont la ligne n'a pas tenu est compté dans son état : « tous clos » (L1171) ou « ouvert » (L1119, avant : perdu sans un mot sous 16 lignes)
    const comptes = closComptes(text)
    const enCours = Number(text.match(/\+(\d+) projets? ouverts? non affichés?/)?.[1] ?? 0)
    expect({ rows, n: montres.length + comptes + enCours }).toEqual({ rows, n: SEIZE.length })
    expect({ rows, enCours }).toEqual({ rows, enCours: ouverts.filter(r => !montres.includes(r)).length })
    if (rows >= 21) expect({ rows, comptes, enCours }).toEqual({ rows, comptes: 0, enCours: 0 })
    // l'alignement : une boîte de même largeur, jamais rétrécie, avant chaque barre (police proportionnelle de l'app de bureau, L495)
    const prefixe = ordre ? 'name:' : 'label:'
    const tenues = boxes.filter(b => b.key?.startsWith(prefixe))
    expect({ rows, n: tenues.length }).toEqual({ rows, n: ordre ? SEIZE.length : montres.length })
    const largeur = Math.max(...tenues.map(b => (b.text ?? '').length)) + 2
    expect({ rows, boites: tenues.map(b => [b.props?.width, b.props?.flexShrink]) }).toEqual({ rows, boites: tenues.map(() => [largeur, 0]) })
    if (ordre) avecOrdre++
    else sansOrdre++
  }
  // les deux dessins sont joués : l'ordre des projets quand il tient, l'arbre avec ses barres sinon
  expect(avecOrdre).toBeGreaterThan(30)
  expect(sansOrdre).toBeGreaterThan(10)
})

// ── Revue L1119 (second avis Codex, défaut 1) : 86 colonnes, 11 lignes, seize projets dont six finis et six en cours : le pied dessiné tient dans la largeur ──

test('L1119 (Codex 1) — terminal de 86 colonnes et 11 lignes, seize projets : le pied tient dans 86 colonnes et compte les lots en cours, les projets ouverts et les six tous clos', async ($, on) => {
  const seize = Array.from({ length: 16 }, (_, i) => (i < 10 ? row(`p${i}`, [lot(`L${i}`, i < 6 ? 'doing' : 'todo')]) : FINI_L1205(`p${i}`)))
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(seize) }) })
  await s.hud('lots')
  const dessin = async (columns: number) => {
    const { text } = await s.draw(columns, 11, 'terminal')
    const pied = text.split('\n').find(l => l.startsWith('… '))
    expect(pied).toBeDefined()
    return pied!
  }
  // avant : « … +2 lots en cours non affichés · +4 lots de plus · +6 projets ouverts non affichés · +6 projets tous clos non affichés », le compte des projets clos
  // en colonne 87, coupé par truncate-end
  const pied = await dessin(86)
  expect(pied.length).toBeLessThanOrEqual(86)
  expect(pied).toMatch(/^… hors vue : \d+ lots? en cours · \d+ autres? lots? · projets : \d+ ouverts, 6 tous clos$/)
  // assez large : la forme longue, la même que dans les tests d'avant
  expect(await dessin(140)).toMatch(/^… \+\d+ lots? en cours non affichés? · \+\d+ lots? de plus · \+\d+ projets ouverts non affichés · \+6 projets tous clos non affichés$/)
})

// ── 2e revue L1119 (Claude 2) : l'erreur du cadence.yaml du dossier ne disparaît pas sans un mot ──

test('L1119 (2e revue, Claude 2) — cadence.yaml du dossier en erreur et un projet à un lot, de 1 à 14 lignes : l’erreur est dessinée, ou la ligne qui manque la compte', async ($, on) => {
  const tour = [{ project: 'cadence.yaml', error: 'priority invalide' }, row('app', [lot('A1')])]
  const s = await session($, on, { tour: () => ({ exitCode: 0, stdout: JSON.stringify(tour) }) })
  await s.hud('lots')
  const vus = new Set<string>()
  for (let rows = 1; rows <= 14; rows++) {
    const { text } = await s.draw(95, rows)
    const dessinee = /priority invalide/.test(text)
    const comptee = /\+1 erreur de cadence\.yaml non affichée/.test(text)
    // l'une ou l'autre, jamais les deux (comptée seulement quand elle manque)
    expect({ rows, dessinee, comptee }).toEqual({ rows, dessinee: !comptee, comptee: !dessinee })
    vus.add(dessinee ? 'dessinee' : 'comptee')
  }
  expect([...vus].sort()).toEqual(['comptee', 'dessinee'])
})
