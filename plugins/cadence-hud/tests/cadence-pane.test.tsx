import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import type { FoundElement, Mounted, TestBody } from 'claude-code/testing'
import { test } from './kit'

import { BANC_READER, COLLECTOR, DELIVERIES, LAST_DELIVERIES, LAUNCH_FOLDER, PLAN_STAMPS } from '../hooks/collect'
import { RUN_STATES } from '../hooks/cadence'

// L888 (D-37), partie A : le panneau cadence monté dans le mod. `/hud panneau` l'ouvre ; il lit les états de cadence run, le tour, les journaux de livraison et
// la clé hud.fond, puis dessine « À toi », « En cours » (la chaîne des 6 étapes), « Bloquants », « En fond » et « Livré aujourd'hui ». Un test par critère A1-A9.

declare function setTimeout(fn: () => void, ms?: number): unknown
const settle = () => new Promise<void>(resolve => setTimeout(() => resolve(), 50))

/** 2 décembre 2026, 11 h 25, heure locale. */
const NOW = new Date(2026, 11, 2, 11, 25).getTime()
const at = (h: number, m: number, day = 2) => new Date(2026, 11, day, h, m).toISOString()

type Run = Record<string, unknown>
const run = (over: Run): Run => ({ id: 'r', repo: '/srv/p/x', lot: null, etat: 'integre', live: false, role: null, debut: at(9, 0), modele: 'opus', cout: 0, integre: null, portes: [true], correction: false, visible: null, question: null, detail: '', reprise: null, vu: at(9, 30), ...over })

/** Les runs de la journée : UXW-41 (maritime) relu après sa correction, L888 (cadence) qui pose une question. */
const RUNS: Run[] = [
  run({ id: '1', repo: '/srv/p/maritime', lot: 'UXW-41', debut: at(7, 55), cout: 8, integre: 'aaaaaaa11', portes: [true], vu: at(8, 40), visible: true }),
  run({ id: '2', repo: '/srv/p/maritime', lot: 'UXW-41', debut: at(9, 0), cout: 4.78, integre: '7108df7aa', portes: [false, true], correction: true, vu: at(11, 5), visible: true }),
  run({ id: '3', repo: '/srv/p/cadence', lot: 'L888', etat: 'attente', debut: at(10, 0), cout: 1.5, integre: null, portes: [], question: "Quel nom pour l'onglet ?", vu: at(10, 50) }),
]

const TOUR = [
  { project: 'maritime', lots: [{ id: 'UXW-41', title: 'Carte', status: 'doing', after: [], reviewed: true, review: { date: '2026-12-01', ok: false }, visible: true }] },
  { project: 'cadence', lots: [{ id: 'L888', title: 'Panneau', status: 'doing', after: [] }], unpublished: { tag: 'v2.0.18', lots: Array.from({ length: 15 }, (_, i) => `L${i}`) } },
  { project: 'ol-companion', lots: [{ id: 'L122', title: 'Garder la carte hors ligne (à décider)', status: 'todo', after: [], decide: { since: '2026-11-22' } }] },
  { project: 'codex', lots: [], closed: [{ id: 'L103', finished: '2026-12-02', delivered: true, deliveredOn: '2026-12-02', qa: { date: '2026-12-02', ok: true } }] },
  { project: 'warhammer', lots: [], closed: [{ id: 'L264', finished: '2026-12-01', delivered: true, deliveredOn: '2026-12-02' }, { id: 'L250', finished: '2026-11-30', delivered: true, deliveredOn: '2026-12-01' }] },
]
const LAST = [
  { project: 'maritime', day: '2026-11-30', sha: 'abc', status: 'verte', green: '2026-11-30' },
  { project: 'cadence', day: '2026-11-30', sha: 'abc', status: 'verte', green: '2026-11-30' },
]
const EN_COURS = { run: 'b', debut: at(10, 40), candidat: '2.0.19', reference: '2.0.18', bancs_total: 6, banc: 'b3', repetition: 1, phase: 'juge', phase_debut: at(11, 0), termines: 2 }
const YAML = ['priority: [cadence]', 'hud:', '  fond:', '    - { name: "Veille outils", command: "veille --etat" }', '    - name: Boîte du compte pro', '      file: ~/boite/etat.txt'].join('\n')

type Out = { exitCode: number; stdout: string; stderr: string } | Error
type Setup = {
  runs?: Out
  leadUx?: 'human' | 'lead'
  tour?: Out
  failed?: Out
  last?: Out
  bench?: { h: string[] | null; c: string | null }
  /** La réponse du lecteur du banc quand ce n'est pas une lecture réussie (code non nul, délai, sortie illisible). */
  benchOut?: Out
  yaml?: string | null
  fondCommand?: Out
  fondFile?: string | Error
  collector?: { holds: unknown[]; runs: unknown[]; cap: number; publications?: unknown[] }
}
const ok = (value: unknown): Out => ({ exitCode: 0, stdout: JSON.stringify(value), stderr: '' })
const answer = (o: Out) => (o instanceof Error ? ({ deny: o.message } as never) : ({ value: o } as never))

const session = async ($: Parameters<TestBody>[0], on: On, setup: Setup = {}) => {
  const store = new Map<string, { value: unknown; version: number }>()
  const open = new Set<string>()
  const calls: string[] = []
  const filled: string[] = []
  const clock = mock.clock(on, { now: NOW } as never)
  on('state.get', (_$, e) => ({ value: store.get(e.key) ?? { value: undefined, version: 0 } }) as never)
  on('state.set', (_$, e) => {
    const version = (store.get(e.key)?.version ?? 0) + 1
    store.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } } as never
  })
  on('store.get', () => ({ value: undefined }) as never)
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('session.cwd', () => ({ value: '/srv/p' }) as never)
  on('session.usage', () => ({ deny: 'sans usage' }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('env.get', (_$, e) => ({ value: (e as unknown as { name: string }).name === 'HOME' ? '/home/s' : undefined }) as never)
  on('prompt.fill', (_$, e) => {
    filled.push((e as unknown as { text: string }).text)
    return { isFilled: true } as never
  })
  on('fs.read', (_$, e) => {
    const path = (e as unknown as { path: string }).path
    if (path === '/srv/p/cadence.yaml' && setup.yaml !== null) return { value: setup.yaml ?? YAML } as never
    if (path === '/home/s/boite/etat.txt') return setup.fondFile instanceof Error ? ({ deny: setup.fondFile.message } as never) : ({ value: setup.fondFile ?? 'vérifiée à 11 h 00\nrien de nouveau\n' } as never)
    throw new Error(`ENOENT ${path}`)
  })
  on('fs.stat', (_$, e) => {
    const path = (e as unknown as { path: string }).path
    if (path === '/home/s/boite/etat.txt' && setup.fondFile instanceof Error) return { deny: setup.fondFile.message } as never
    return { value: { kind: 'file', size: 10, mtimeMs: NOW - 60_000, isLink: false } } as never
  })
  on('ui.open', (_$, e) => {
    open.add(e.id)
    return { value: { isPlaced: true } } as never
  })
  on('ui.close', (_$, e) => {
    open.delete(e.id)
    return { value: undefined } as never
  })
  on('ui.panes', () => ({ value: [...open].map(id => ({ id, title: id, isShown: true, isFocused: false, isPlaced: true })) }) as never)
  on('process.run', (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    if (argv[0] === 'cadence' && argv[2] === 'jour') return answer({ exitCode: 1, stdout: '', stderr: '' }) // L1186 : le compteur du jour de la bande
    if (argv[0] === 'cadence') {
      calls.push('tour')
      return answer(setup.tour ?? ok(TOUR))
    }
    if (argv[0] === 'sh') return answer(setup.fondCommand ?? { exitCode: 0, stdout: 'édition 2 en cours\n', stderr: '' })
    const code = argv[3]
    if (code === RUN_STATES) {
      calls.push('runs')
      return answer(setup.runs ?? ok({ runs: RUNS, leadUx: setup.leadUx ?? 'human' }))
    }
    if (code === DELIVERIES) return answer(setup.failed ?? ok([]))
    if (code === LAST_DELIVERIES) return answer(setup.last ?? ok(LAST))
    if (code === PLAN_STAMPS) return answer(ok({}))
    if (code === LAUNCH_FOLDER) return answer({ exitCode: 0, stdout: '/srv/p\n', stderr: '' })
    if (code === COLLECTOR) {
      const c = setup.collector ?? { holds: [{ label: 'revue', since: at(10, 0), expires: at(12, 0) }, { label: 'vieille', since: at(6, 0), expires: at(7, 0) }], runs: [{ id: '3', repo: '/srv/p/cadence' }], cap: 3 }
      return answer(ok({ holds: c.holds, runs: c.runs, shownRuns: [], cap: c.cap, capSetting: c.cap, publications: c.publications ?? [] }))
    }
    if (code === BANC_READER) return answer(setup.benchOut ?? ok(setup.bench ?? { h: null, c: JSON.stringify(EN_COURS) }))
    return answer({ exitCode: 1, stdout: '', stderr: '' })
  })
  await $.session.start({ cwd: '/srv/p', surface: 'desktop', isInteractive: true } as never)
  await settle()
  const hud = async (args: string) => {
    const r = await $.command.run({ command: 'hud', args, presentation: { columns: 140, isFullscreen: true } } as never)
    await settle()
    return r
  }
  const mount = async (bodyColumns = 46) =>
    (await $.ui.mount({ plugin: 'cadence-hud', surface: 'desktop', component: 'Pane', requestId: 'cadence', props: { title: 'Cadence', isFocused: false, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 80 }, view: {} } } as never)) as Mounted<'desktop', 'Pane'>
  const draw = async (bodyColumns?: number) => {
    const ui = await mount(bodyColumns)
    await ui.drawn()
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    await ui.unmount()
    return texts
  }
  const advance = async (ms: number) => {
    await clock.advance(ms)
    await settle()
  }
  /** La croix du panneau : l'application le ferme sans passer par le mod. */
  const closeByHand = () => open.delete('cadence')
  return { hud, draw, mount, advance, calls, filled, closeByHand }
}

const joined = (texts: string[]) => texts.join('\n')

test('A1 — en-tête : « Cadence », l’heure de la dernière lecture et les créneaux pris sur le plafond lus du registre (une session échue ne compte pas)', async ($, on) => {
  const s = await session($, on)
  await s.hud('panneau')
  const texts = await s.draw()
  expect(texts[0]).toBe('Cadence')
  expect(texts[1]).toBe('◷ 11 h 25 · 2 créneaux pris sur 3')
  // la lecture suivante a son heure : 1 min plus tard, 11 h 26
  await s.advance(60_000)
  expect((await s.draw())[1]).toBe('◷ 11 h 26 · 2 créneaux pris sur 3')
})

test('A1 — un seul créneau pris, plafond 2 : au singulier, et le plafond lu change le compte', async ($, on) => {
  const s = await session($, on, { collector: { holds: [], runs: [{ id: '3', repo: '/srv/p/cadence' }], cap: 2 } })
  await s.hud('panneau')
  expect((await s.draw())[1]).toBe('◷ 11 h 25 · 1 créneau pris sur 2')
})

test('A2 — « À toi » vient en premier : la question du run, le verdict UX, le lot à décider, chacun avec projet, lot et depuis quand, encadré avec la main', async ($, on) => {
  const s = await session($, on)
  await s.hud('panneau')
  const texts = await s.draw()
  const t = joined(texts)
  expect(texts.indexOf('À toi · 3')).toBeGreaterThan(-1)
  expect(texts.indexOf('À toi · 3')).toBeLessThan(texts.indexOf('En cours · 2 lots'))
  expect(t).toContain('✋ Répondre à la question du run · cadence L888')
  expect(t).toContain("Quel nom pour l'onglet ?")
  expect(t).toContain('En attente depuis 10 h 50')
  expect(t).toContain('✋ Poser le verdict UX · maritime UXW-41')
  expect(t).toContain('En attente depuis 11 h 05')
  expect(texts).toContain('✋ Décider de L122 · ol-companion') // le lot n'est pas répété après le projet
  expect(t).toContain('En attente depuis le 22-11')
  // repère non coloré : une bordure et l'icône main, pas la couleur seule
  const ui = await s.mount()
  const cards = (await ui.findAll({ type: 'Box' })).filter(b => b.props.borderStyle !== undefined)
  expect(cards).toHaveLength(3)
  await ui.unmount()
})

test('L1188 — question de plus de 48 h dont le lot est clos au plan : hors de « À toi », la ligne du lot dit la clôture ; à 48 h, lot ouvert ou plan illisible, elle reste', async ($, on) => {
  const q = (vu: string) => ok({ runs: [run({ id: '3', repo: '/srv/p/cadence', lot: 'L888', etat: 'attente', portes: [], question: 'Quel nom ?', debut: at(8, 0, 1), vu })], leadUx: 'lead' })
  const clos = ok([{ project: 'cadence', lots: [], closed: [{ id: 'L888', finished: '2026-12-02' }] }])
  const ouvert = ok([{ project: 'cadence', lots: [{ id: 'L888', title: 'Panneau', status: 'doing', after: [] }] }])
  const vieille = new Date(NOW - 48 * 3600_000 - 60_000).toISOString(), jeune = new Date(NOW - 48 * 3600_000 + 60_000).toISOString()
  const setup: Setup = { runs: q(vieille), tour: clos }
  const s = await session($, on, setup)
  await s.hud('panneau')
  const lu = async (over: Setup) => {
    Object.assign(setup, over)
    await s.advance(60_000)
    return joined(await s.draw())
  }
  const t = joined(await s.draw())
  expect(t).toContain("✋ Rien ne t'attend")
  expect(t).not.toContain('Répondre à la question')
  expect(t).toContain('Attend : la clôture du run (question périmée : lot clos) depuis le 30-11')
  for (const over of [{ runs: q(vieille), tour: ouvert }, { runs: q(vieille), tour: { exitCode: 1, stdout: '', stderr: 'illisible' } }]) {
    const reste = await lu(over)
    expect(reste).toContain('✋ Répondre à la question du run · cadence L888')
    expect(reste).toContain('Attend : ta réponse à la question du run')
  }
  // la lecture suivante est 1 min plus tard à chaque fois : la question « jeune » a encore moins de 48 h
  expect(await lu({ runs: q(new Date(Date.parse(jeune) + 5 * 60_000).toISOString()), tour: clos })).toContain('✋ Répondre à la question du run · cadence L888')
})

test('A2 — les boutons posent un brouillon dans la saisie, rien n’est envoyé', async ($, on) => {
  const s = await session($, on)
  await s.hud('panneau')
  const ui = await s.mount()
  await ui.drawn()
  await ui.press({ key: 'ux-valider:maritime:UXW-41' })
  await ui.press({ key: 'decider-commenter:ol-companion:L122' })
  await ui.press({ key: 'repondre:cadence:L888' })
  await ui.unmount()
  expect(s.filled).toEqual(['Verdict UX de UXW-41 (maritime) : conforme', 'L122 (ol-companion) : ', 'Réponse à la question du run 3 de L888 (cadence) : '])
})

test('A2 — rien n’attend : une ligne « Rien ne t’attend », pas de section vide ; lead.ux à lead : le verdict UX n’est pas à la personne', async ($, on) => {
  const s = await session($, on, { leadUx: 'lead', runs: ok({ runs: RUNS.slice(0, 2), leadUx: 'lead' }), tour: ok(TOUR.filter(r => r.project !== 'ol-companion')) })
  await s.hud('panneau')
  const texts = await s.draw()
  expect(texts).toContain("✋ Rien ne t'attend")
  expect(texts.some(x => x.startsWith('À toi'))).toBe(false)
})

test('A3 — « En cours » : id, projet, coût et durée ; la chaîne Run, Porte, Code, UX, Livraison, QA par icône et mot ; ce qu’il attend, depuis quand, le sha livrable', async ($, on) => {
  const s = await session($, on)
  await s.hud('panneau')
  const t = joined(await s.draw())
  expect(t).toContain('UXW-41 · maritime')
  expect(t).toContain('12,78 $ · 3 h 30')
  expect(t).toContain('Attend : 2 revues (passe 2) depuis 11 h 05 · livrable 7108df7')
  expect(t).toContain('Attend : ta réponse à la question du run depuis 10 h 50')
  const ui = await s.mount()
  const chain = (await ui.findAll({ type: 'Box' })).filter(b => b.key?.startsWith('st-0-'))
  expect(chain.map(b => b.text)).toEqual(['✓Runfait', '✓Portefait', '⟳Codeen cours', '⟳UXen cours', '◌Livraisonà venir', '◌QAà venir'])
  // en cours : fond d'accent ; fait et à venir : sans fond
  expect(chain.map(b => b.props.backgroundColor ?? null)).toEqual([null, null, 'suggestion', 'suggestion', null, null])
  await ui.unmount()
})

test('A3 — rouge = triangle, sautée = barrée « sans objet » : porte rouge d’un lot non visible d’un projet qui ne livre pas', async ($, on) => {
  const runs = [run({ id: '9', repo: '/srv/p/eywa', lot: 'E7', etat: 'porte-rouge', portes: [false], debut: at(10, 0), vu: at(10, 30), cout: 2 })]
  const s = await session($, on, { runs: ok({ runs, leadUx: 'human' }), tour: ok([{ project: 'eywa', lots: [{ id: 'E7', title: 'x', status: 'doing', after: [] }] }]) })
  await s.hud('panneau')
  const ui = await s.mount()
  const chain = (await ui.findAll({ type: 'Box' })).filter(b => b.key?.startsWith('st-0-'))
  expect(chain.map(b => b.text)).toEqual(['✓Runfait', '▲Porterouge', '◌Codeà venir', '⊘UXsans objet', '⊘Livraisonsans objet', '⊘QAsans objet'])
  const struck = (await ui.findAll({ type: 'Text' })).filter(x => x.props.strikethrough === true).map(x => x.text)
  expect(struck).toEqual(['UX', 'Livraison', 'QA'])
  const t = joined((await ui.findAll({ type: 'Text' })).map(x => x.text ?? ''))
  expect(t).toContain('Attend : ta décision (porte rouge) depuis 10 h 30')
  // le run rendu est aussi une décision à prendre
  expect(t).toContain('✋ Décider de la suite du run (porte rouge) · eywa E7')
  await ui.unmount()
})

test('A4 — « Bloquants » : le banc en cours, ce qu’il retient (version, lots non publiés) et son heure de début ; sans banc en cours, le dernier rouge ; ni l’un ni l’autre : « Rien ne bloque »', async ($, on) => {
  const s = await session($, on)
  await s.hud('panneau')
  const t = joined(await s.draw())
  expect(t).toContain('Bloquants · 1')
  // L956 : le banc en cours tient le dépôt de cadence ; la ligne le dit (heure de Paris), avec ce qui reste bloqué
  expect(t).toMatch(/⏸ cadence tenu par le banc b \(depuis \d\d:\d\d, juge\) · cadence/)
  expect(t).toContain('bloqué : aucun run neuf · Retient 2.0.19 et 15 lots · lancé à 10 h 40')
})

test('A4 — sans banc en cours, le dernier passage rouge : ses critères rouges, ce qu’il retient, son heure de début', async ($, on) => {
  const red = JSON.stringify({ date: at(8, 15), candidat: '2.0.19', bancs: ['1-x'], vert: false, rouges: ['tests 3'] })
  const s = await session($, on, { bench: { h: [red], c: null } })
  await s.hud('panneau')
  const t = joined(await s.draw())
  expect(t).toContain('⚗ Banc rouge : tests 3 · cadence')
  expect(t).toContain('Retient 2.0.19 et 15 lots · lancé à 8 h 15')
})

test('A4 — aucun banc : « Rien ne bloque » sous « Bloquants · 0 »', async ($, on) => {
  const s = await session($, on, { bench: { h: [JSON.stringify({ date: at(8, 0), candidat: '2.0.19', bancs: [], vert: true, rouges: [] })], c: null } })
  await s.hud('panneau')
  const texts = await s.draw()
  expect(texts).toContain('Bloquants · 0')
  expect(texts).toContain('Rien ne bloque')
})

test('A5 — « En fond » : chaque source de hud.fond et sa dernière ligne, en texte secondaire (taille footnote, couleur atténuée)', async ($, on) => {
  const s = await session($, on)
  await s.hud('panneau')
  const ui = await s.mount()
  const fond = (await ui.findAll({ type: 'Text' })).filter(x => (x.text ?? '').startsWith('◎'))
  expect(fond.map(x => x.text)).toEqual(['◎ Veille outils · édition 2 en cours', '◎ Boîte du compte pro · rien de nouveau'])
  for (const f of fond) expect(f.props).toMatchObject({ size: 'footnote', color: 'subtle' })
  await ui.unmount()
})

test('A5 — sans clé hud.fond : la section le dit', async ($, on) => {
  const s = await session($, on, { yaml: null })
  await s.hud('panneau')
  expect(await s.draw()).toContain('Aucune source déclarée (clé hud.fond de cadence.yaml)')
})

test('A6 — « Livré aujourd’hui » : les lots livrés ce jour avec leur QA (conforme / à faire) ; un lot livré hier n’y est pas', async ($, on) => {
  const s = await session($, on)
  await s.hud('panneau')
  const t = joined(await s.draw())
  expect(t).toContain("Livré aujourd'hui · 2")
  expect(t).toContain('✓ L103 · codex · QA conforme')
  expect(t).toContain('✓ L264 · warhammer · QA à faire')
  expect(t).not.toContain('L250')
})

test('A7 — aucun texte sous la taille footnote, des boutons à part entière, des titres en sentence case ; à 38 colonnes les 6 étapes tiennent sur une ligne, chaque texte coupé plutôt que débordant', async ($, on) => {
  const s = await session($, on)
  await s.hud('panneau')
  const ui = await s.mount(38)
  const texts: FoundElement[] = await ui.findAll({ type: 'Text' })
  expect(texts.filter(x => x.props.size === 'caption')).toEqual([])
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.length).toBe(5)
  expect(buttons.filter(b => b.props.plain === true)).toEqual([])
  const titles = texts.map(x => x.text ?? '').filter(x => /^[^·]+ · \d+( lots?)?$/.test(x))
  expect(titles).toEqual(['À toi · 3', 'En cours · 2 lots', 'Bloquants · 1', 'En fond · 2', "Livré aujourd'hui · 2"])
  // sentence case : une capitale au début, puis des minuscules
  for (const title of titles) expect(title).toMatch(/^[A-ZÀ][^A-Z]*$/)
  const rows = (await ui.findAll({ type: 'Box' })).filter(b => b.key?.startsWith('chaine-'))
  expect(rows.length).toBe(2)
  for (const r of rows) {
    expect(r.props).toMatchObject({ flexDirection: 'row', flexWrap: 'nowrap' })
    expect(r.children.length).toBe(6)
  }
  const cells = (await ui.findAll({ type: 'Box' })).filter(b => /^st-\d-\d$/.test(b.key ?? ''))
  for (const c of cells) expect(c.props).toMatchObject({ flexShrink: 1, minWidth: 0 })
  await ui.unmount()
})

test('A8 — une source illisible se dit sur sa section : états de run, tour, journaux, source « En fond » ; jamais « aucun lot » ni « rien ne t’attend »', async ($, on) => {
  const s = await session($, on, {
    runs: { exitCode: 1, stdout: '', stderr: 'Traceback\nPermissionError: /srv/.cadence-run\n' },
    tour: new Error('spawn cadence ENOENT'), // L1164 : rejeté aussitôt, la commande n'a pas démarré (le délai, lui, se dit « pas de réponse en 60 s », tour.ts)
    last: ok({ pas: 'un tableau' }),
    fondCommand: { exitCode: 2, stdout: '', stderr: 'veille: commande introuvable\n' },
  })
  await s.hud('panneau')
  const texts = await s.draw()
  const t = joined(texts)
  expect(t).toContain('⚠ lecture impossible : états des cadence run (code 1 : PermissionError: /srv/.cadence-run)')
  expect(t).toMatch(/⚠ lecture impossible : plans \(cadence lead tour\) \(lancement impossible : .*spawn cadence ENOENT\)/)
  expect(t).toContain('⚠ lecture impossible : journal des livraisons (sortie illisible)')
  expect(t).toContain('⚠ Veille outils · lecture impossible : injoignable (code 2) : veille: commande introuvable')
  expect(t).not.toContain('Aucun lot en cours')
  expect(t).not.toContain("Rien ne t'attend")
  expect(t).not.toContain("Rien de livré aujourd'hui")
  // chaque section que la source nourrit le dit
  const idx = (x: string) => texts.indexOf(x)
  const tourErr = texts.map((x, i) => (x.includes('plans (cadence lead tour)') ? i : -1)).filter(i => i >= 0)
  expect(tourErr.some(i => i > idx("Livré aujourd'hui · 0"))).toBe(true)
  expect(tourErr.some(i => i > idx('Bloquants · 1') && i < idx('En fond · 1'))).toBe(true)
})

/** L888/t1 (A8) : le lecteur du banc échoue ; « Bloquants » le dit entre son titre et « En fond », jamais « Rien ne bloque » ; relu sans faute, l'erreur s'efface. */
const bancIllisible = async ($: Parameters<TestBody>[0], on: On, benchOut: Out, said: RegExp) => {
  const setup: Setup = { benchOut }
  const s = await session($, on, setup)
  await s.hud('panneau')
  const texts = await s.draw()
  expect(texts).not.toContain('Rien ne bloque')
  const err = texts.findIndex(x => said.test(x))
  expect(texts.indexOf('Bloquants · 0')).toBeGreaterThan(-1)
  expect(err).toBeGreaterThan(texts.indexOf('Bloquants · 0'))
  expect(err).toBeLessThan(texts.findIndex(x => x.startsWith('En fond ·')))
  setup.benchOut = undefined
  setup.bench = { h: [JSON.stringify({ date: at(8, 0), candidat: '2.0.19', bancs: [], vert: true, rouges: [] })], c: null }
  await s.advance(5_000)
  const again = await s.draw()
  expect(again.some(x => x.includes('lecture impossible : banc'))).toBe(false)
  expect(again).toContain('Rien ne bloque')
}

test('A8 (L888/t1) — lecteur du banc en échec (code non nul) : « Bloquants » le dit, pas « Rien ne bloque »', ($, on) =>
  bancIllisible($, on, { exitCode: 1, stdout: '', stderr: 'Traceback\nPermissionError: historique.jsonl\n' }, /^⚠ lecture impossible : banc \(code 1 : PermissionError: historique\.jsonl\)$/))

test('A8 (L888/t1) — lecteur du banc hors délai : « Bloquants » le dit, pas « Rien ne bloque »', ($, on) =>
  bancIllisible($, on, new Error('timed out after 4000 ms'), /^⚠ lecture impossible : banc \(.*timed out after 4000 ms\)$/))

test('A8 (L888/t1) — sortie du banc illisible : « Bloquants » le dit, pas « Rien ne bloque »', ($, on) =>
  bancIllisible($, on, { exitCode: 0, stdout: '{"h": 3}', stderr: '' }, /^⚠ lecture impossible : banc \(historique du banc : sortie illisible\)$/))

test('A9 — lu toutes les 5 s panneau ouvert ; aucune lecture panneau fermé ; le tour au plus toutes les minutes', async ($, on) => {
  const s = await session($, on)
  await s.advance(20_000)
  expect(s.calls).toEqual([]) // jamais ouvert : rien
  await s.hud('panneau')
  expect(s.calls.filter(c => c === 'runs').length).toBe(1)
  await s.advance(5_000)
  expect(s.calls.filter(c => c === 'runs').length).toBe(2)
  await s.advance(10_000)
  expect(s.calls.filter(c => c === 'runs').length).toBe(4)
  expect(s.calls.filter(c => c === 'tour').length).toBe(1)
  await s.advance(50_000)
  expect(s.calls.filter(c => c === 'tour').length).toBe(2)
  expect((await s.hud('panneau')).text).toBe('panneau cadence fermé.')
  const before = s.calls.length
  await s.advance(120_000)
  expect(s.calls.length).toBe(before)
})

test('A9 — fermé par sa croix (sans /hud panneau) : la lecture suivante voit le panneau fermé, arrête le minuteur et ne lit rien', async ($, on) => {
  const s = await session($, on)
  await s.hud('panneau')
  await s.advance(5_000)
  const reads = s.calls.filter(c => c === 'runs').length
  expect(reads).toBe(2)
  s.closeByHand()
  await s.advance(60_000)
  expect(s.calls.filter(c => c === 'runs').length).toBe(reads)
})

test('L956 — « Bloquants » : une publication ouverte tient son dépôt ; la ligne ⏸ dit sa version, depuis quand, son étape, ce qui reste bloqué et ce qui tourne', async ($, on) => {
  const PUB = { projet: 'cadence', version: '2.0.20', since: '2026-11-29T14:19:00Z', etape: 'cadence release refusé : banc vert exigé', runs: [], portes: [] }
  const s = await session($, on, { bench: { h: [], c: null }, collector: { holds: [], runs: [], cap: 3, publications: [PUB] } })
  await s.hud('panneau')
  const t = joined(await s.draw())
  expect(t).toContain('Bloquants · 1')
  expect(t).toContain('⏸ cadence tenu par la publication 2.0.20 (depuis 15:19, cadence release refusé : banc vert exigé)')
  expect(t).toContain('bloqué : aucun run neuf')
})
