import { expect } from 'claude-code/testing'
import { test } from './kit'

import { attenteOf, buildCadence, chainOfLot, depuis, dollars, lotsVivants, parseRunStates } from '../hooks/cadence'
import type { LotVivant } from '../hooks/cadence'
import { chainOf } from '../hooks/cycle'
import type { ChainInput, ChainRun } from '../hooks/cycle'
import { aToiOf } from '../hooks/decisions'
import { parseFondConfig, parseMachinesConfig } from '../hooks/machines'
import type { CadenceBoard, LotsBoard, RunEtat } from '../types'

// L888 : les règles du panneau cadence, hors montage : la chaîne des 6 étapes (cycle.ts), les lots vivants, ce qu'un lot attend, « À toi », les formats, hud.fond.

const states = (input: ChainInput) => chainOf(input).map(s => `${s.name}:${s.state}`).join(' ')
const r = (over: Partial<ChainRun> = {}): ChainRun => ({ etat: 'integre', live: false, role: null, portes: [true], correction: false, debut: '2026-12-02T09:00:00Z', ...over })

test('chaîne — run : en cours (vivant, en cours, question), fait (intégré ou arrêté par la porte), rouge (échec, conflit…) ; sans run, le plan décide', () => {
  expect(states({ runs: [r({ etat: 'en-cours', live: true, portes: [] })] })).toMatch(/^Run:current Porte:todo /)
  expect(states({ runs: [r({ etat: 'attente', portes: [] })] })).toMatch(/^Run:current /)
  expect(states({ runs: [r({ etat: 'quota', live: true, role: 'attente', portes: [] })] })).toMatch(/^Run:current /)
  expect(states({ runs: [r()] })).toMatch(/^Run:done Porte:done /)
  expect(states({ runs: [r({ etat: 'echec', portes: [] })] })).toMatch(/^Run:red Porte:todo /)
  expect(states({ runs: [r({ etat: 'conflit', portes: [true] })] })).toMatch(/^Run:red Porte:done /)
  expect(states({ runs: [r({ etat: 'porte-rouge', portes: [false] })] })).toMatch(/^Run:done Porte:red /)
  expect(states({ runs: [] })).toMatch(/^Run:current Porte:todo /)
  expect(states({ runs: [], plan: { review: { date: '2026-12-01', ok: true } } })).toMatch(/^Run:done Porte:done Code:done /)
})

test('chaîne — porte : une porte rouge rejouée pendant le run est en cours ; verte, faite ; le dernier run fait foi', () => {
  expect(states({ runs: [r({ etat: 'en-cours', live: true, portes: [false] })] })).toMatch(/Porte:current/)
  expect(states({ runs: [r({ etat: 'en-cours', live: true, portes: [false, true] })] })).toMatch(/Porte:done/)
  expect(states({ runs: [r(), r({ etat: 'en-cours', live: true, portes: [] })] })).toMatch(/^Run:current Porte:todo Code:todo/)
})

test('chaîne — revues : code et UX en cours ensemble une fois intégré ; non conforme rouge jusqu’à une correction lancée le jour du verdict ou après', () => {
  const plan = { visible: true }
  expect(states({ runs: [r()], plan })).toMatch(/Code:current UX:current Livraison:todo QA:todo$/)
  expect(states({ runs: [r({ etat: 'en-cours', live: true, portes: [] })], plan })).toMatch(/Code:todo UX:todo/)
  const ko = { ...plan, review: { date: '2026-12-02', ok: false }, ux: { date: '2026-12-02', ok: false } }
  expect(states({ runs: [r()], plan: ko })).toMatch(/Code:red UX:red/)
  expect(states({ runs: [r({ correction: true, debut: '2026-12-02T15:00:00Z' })], plan: ko })).toMatch(/Code:current UX:current/)
  // une correction lancée la veille du verdict ne le dépasse pas
  expect(states({ runs: [r({ correction: true, debut: '2026-12-01T15:00:00Z' })], plan: ko })).toMatch(/Code:red UX:red/)
  expect(states({ runs: [r()], plan: { ...plan, review: { date: '2026-12-02', ok: true }, ux: { date: '2026-12-02', ok: true } } })).toMatch(/Code:done UX:done/)
})

test('chaîne — UX : sans objet pour un lot non visible (plan) ; sans plan, le run le dit ; inconnu : comme une revue', () => {
  expect(states({ runs: [r()], plan: { visible: false } })).toMatch(/UX:skipped/)
  expect(states({ runs: [r()], runVisible: false })).toMatch(/UX:skipped/)
  expect(states({ runs: [r()], runVisible: true })).toMatch(/UX:current/)
  expect(states({ runs: [r()], runVisible: null })).toMatch(/UX:current/)
  expect(states({ runs: [r({ etat: 'en-cours', live: true })], runVisible: null })).toMatch(/UX:todo/)
  // le plan connu l'emporte sur le run
  expect(states({ runs: [r()], plan: { visible: false }, runVisible: true })).toMatch(/UX:skipped/)
})

test('chaîne — livraison et QA : clos = livraison en cours (rouge si la dernière livraison l’est) ; livré = QA à faire ; note QA : faite ou rouge ; projet qui ne livre pas : sans objet', () => {
  const closed = { closed: true, review: { date: '2026-12-01', ok: true } }
  expect(states({ runs: [r()], plan: closed, delivering: true })).toMatch(/Livraison:current QA:todo$/)
  expect(states({ runs: [r()], plan: closed, delivering: true, deliveryRed: true })).toMatch(/Livraison:red QA:todo$/)
  expect(states({ runs: [r()], plan: { ...closed, delivered: true }, delivering: true })).toMatch(/Livraison:done QA:current$/)
  expect(states({ runs: [r()], plan: { ...closed, delivered: true, qa: { date: '2026-12-02', ok: true } } })).toMatch(/QA:done$/)
  expect(states({ runs: [r()], plan: { ...closed, delivered: true, qa: { date: '2026-12-02', ok: false } } })).toMatch(/QA:red$/)
  expect(states({ runs: [r()], plan: closed, delivering: false })).toMatch(/Livraison:skipped QA:skipped$/)
  // un lot clos sans revue posée a passé ses revues (le plan l'a clos)
  expect(states({ runs: [r()], plan: { closed: true, visible: true }, delivering: true })).toMatch(/Code:done UX:done/)
})

// ── lots vivants ────────────────────────────────────────────────────────────────────────────────────────────────

const etat = (over: Partial<RunEtat>): RunEtat => ({ id: 'x', repo: '/p/a', lot: 'L1', etat: 'integre', live: false, role: null, debut: '2026-12-02T09:00:00Z', modele: null, cout: 1, integre: 'abcdef012', portes: [true], correction: false, visible: null, question: null, detail: '', reprise: null, vu: '2026-12-02T10:00:00Z', ...over })
const tour = (rows: LotsBoard['rows']): LotsBoard => ({ rows, outdated: false })
const ids = (v: LotVivant[]) => v.map(x => `${x.project}:${x.lot}`)

test('lots vivants — un lot par projet et lot, ses runs dans l’ordre ; un run sans lot n’en fait pas ; vivants d’abord, puis le plus récent', () => {
  const runs = [
    etat({ id: '2', lot: 'L1', debut: '2026-12-02T10:00:00Z', vu: '2026-12-02T10:30:00Z' }),
    etat({ id: '1', lot: 'L1', debut: '2026-12-02T08:00:00Z', vu: '2026-12-02T08:30:00Z' }),
    etat({ id: '3', repo: '/p/b', lot: 'L1', vu: '2026-12-02T11:00:00Z' }),
    etat({ id: '4', repo: '/p/c', lot: 'L9', live: true, etat: 'en-cours', vu: '2026-12-02T07:00:00Z' }),
    etat({ id: '5', lot: null }),
  ]
  const v = lotsVivants(runs, null, null)
  expect(ids(v)).toEqual(['c:L9', 'b:L1', 'a:L1'])
  expect(v[2]!.runs.map(x => x.id)).toEqual(['1', '2'])
})

test('lots vivants — sortent : livré, clos d’un projet qui ne livre pas, abandonné (ni ouvert ni clos), remis à faire sans run vivant ; restent sinon', () => {
  const runs = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7'].map(lot => etat({ lot, id: lot }))
  const board = tour([
    {
      project: 'a',
      lots: [
        { id: 'L5', title: '', status: 'todo', after: [] },
        { id: 'L6', title: '', status: 'doing', after: [] },
      ],
      closed: [{ id: 'L1', finished: '2026-12-02', delivered: true }, { id: 'L2', finished: '2026-12-02' }],
    },
  ])
  expect(ids(lotsVivants(runs, board, new Set(['a']))).sort()).toEqual(['a:L2', 'a:L6'])
  // le projet ne livre pas : le lot clos sort ; on ne sait pas (journal illisible) : il reste
  expect(ids(lotsVivants(runs, board, new Set())).sort()).toEqual(['a:L6'])
  expect(ids(lotsVivants(runs, board, null)).sort()).toEqual(['a:L2', 'a:L6'])
  // remis à faire mais un run vivant le joue : il reste
  expect(ids(lotsVivants([etat({ lot: 'L5', live: true, etat: 'en-cours' })], board, null))).toEqual(['a:L5'])
  // sans plan lisible, chaque lot de run reste
  expect(ids(lotsVivants(runs, null, null)).length).toBe(7)
})

test('attente — ce que le lot attend et depuis quand, le sha livrable du dernier run intégré ; rouge d’abord', () => {
  const now = new Date(2026, 11, 2, 12, 0).getTime()
  const v = (runs: RunEtat[], extra: Partial<LotVivant> = {}): LotVivant => ({ project: 'a', lot: 'L1', runs, ...extra })
  const say = (x: LotVivant) => attenteOf(x, chainOfLot(x, null, new Set()), now)
  const local = (h: number, m: number) => new Date(2026, 11, 2, h, m).toISOString()
  expect(say(v([etat({ etat: 'en-cours', live: true, modele: 'opus', debut: local(10, 5), integre: null, portes: [] })]))).toBe('Attend : le run (opus) depuis 10 h 05')
  expect(say(v([etat({ etat: 'quota', live: true, role: 'attente', reprise: local(14, 0), vu: local(11, 0), integre: null, portes: [] })]))).toBe('Attend : le quota (reprise 14 h 00) depuis 11 h 00')
  expect(say(v([etat({ etat: 'en-cours', live: true, debut: local(9, 0), integre: null, portes: [false, false] })]))).toBe('Attend : la porte (correction 2) depuis 9 h 00')
  expect(say(v([etat({ id: '1', vu: local(9, 0), integre: '1111111aa' }), etat({ id: '2', debut: local(10, 0), vu: local(11, 30), integre: '2222222bb' })]))).toBe('Attend : 2 revues (passe 2) depuis 11 h 30 · livrable 2222222')
  const row = { project: 'a', lots: [{ id: 'L1', title: '', status: 'doing' as const, after: [], review: { date: '2026-12-01', ok: true } }] }
  const uxSeul = { project: 'a', lots: [{ id: 'L1', title: '', status: 'doing' as const, after: [], visible: true as const, review: { date: '2026-12-01', ok: true } }] }
  expect(say(v([etat({ vu: local(11, 0) })], { plan: uxSeul.lots[0], row: uxSeul }))).toBe('Attend : le verdict UX (passe 1) depuis 11 h 00 · livrable abcdef0')
  const codeSeul = { project: 'a', lots: [{ id: 'L1', title: '', status: 'doing' as const, after: [], visible: true as const, ux: { date: '2026-12-01', ok: true } }] }
  expect(say(v([etat({ vu: local(11, 0) })], { plan: codeSeul.lots[0], row: codeSeul }))).toBe('Attend : la revue de code (passe 1) depuis 11 h 00 · livrable abcdef0')
  // lot non visible, revue posée : plus rien ne court avant la livraison
  expect(say(v([etat({ vu: local(11, 0) })], { plan: row.lots[0], row }))).toBe('Attend : la suite du parcours · livrable abcdef0')
  expect(say(v([etat({ etat: 'echec', vu: local(11, 15), integre: null })]))).toBe('Attend : ta décision (run échec) depuis 11 h 15')
  const closedRow = { project: 'a', lots: [], closed: [{ id: 'L1', finished: '2026-11-30' }] }
  expect(say(v([etat({})], { closed: closedRow.closed[0], row: closedRow }))).toBe('Attend : la livraison depuis le 30-11 · livrable abcdef0')
})

test('depuis — l’heure aujourd’hui, le jour sinon ; un jour seul d’aujourd’hui ; illisible : rien', () => {
  const now = new Date(2026, 11, 2, 12, 0).getTime()
  expect(depuis(new Date(2026, 11, 2, 8, 7).toISOString(), now)).toBe('depuis 8 h 07')
  expect(depuis(new Date(2026, 10, 22, 8, 7).toISOString(), now)).toBe('depuis le 22-11')
  expect(depuis('2026-12-02', now)).toBe("depuis aujourd'hui")
  expect(depuis('2026-12-01', now)).toBe('depuis le 01-12')
  expect(depuis('pas une date', now)).toBe('')
  expect(depuis(null, now)).toBe('')
  expect(dollars(12.775)).toMatch(/^12,7[78] \$$/)
  expect(dollars(0)).toBe('0,00 $')
})

test('À toi — l’ordre : questions, runs rendus, verdicts UX, livraisons en échec, lots à décider ; chaque décision a ses boutons', () => {
  const list = aToiOf({
    questions: [{ project: 'a', lot: 'L1', run: 'r1', question: 'Q ?', since: 's' }],
    rendus: [{ project: 'a', lot: 'L2', run: 'r2', etat: 'conflit', detail: 'fichiers', since: 's' }],
    ux: [{ project: 'b', lot: 'L3', since: null }],
    failed: [{ project: 'c', day: '2026-12-01', sha: 'abcdef0123', reason: 'CI rouge' }],
    decider: [{ project: 'd', lot: 'L4', title: 'Choix (à décider)', since: '2026-11-22' }],
  })
  expect(list.map(d => `${d.kind}:${d.text}`)).toEqual(['question:Répondre à la question du run', 'rendu:Décider de la suite du run (conflit)', 'ux:Poser le verdict UX', 'livraison:Livraison en échec', 'decider:Décider de L4'])
  expect(list[3]).toMatchObject({ project: 'c', lot: null, since: '2026-12-01', detail: 'abcdef0 · CI rouge (2026-12-01)' })
  expect(list.map(d => d.actions.map(a => a.label).join('+'))).toEqual(['Répondre', 'Décider', 'Valider+Commenter', 'Décider', 'Valider+Commenter'])
})

test('buildCadence — une livraison en échec est dans « À toi » ; lead.ux à lead : pas de verdict UX ; avant toute lecture, pas d’en-tête', () => {
  const now = new Date(2026, 11, 2, 12, 0).getTime()
  const runs = [etat({ repo: '/p/a', lot: 'L1', visible: true })]
  const tourRows = tour([{ project: 'a', lots: [{ id: 'L1', title: '', status: 'doing', after: [], visible: true }] }])
  const board = (leadUx: 'human' | 'lead'): CadenceBoard => ({ at: now, runs: { ok: true, value: { runs, leadUx } }, tour: { ok: true, value: tourRows }, failed: { ok: true, value: [{ project: 'z', day: '2026-12-02', sha: 'abc', reason: 'r' }] }, last: { ok: true, value: [] }, fond: null })
  const slots = { taken: 0, cap: 2 }
  const human = buildCadence({ board: board('human'), slots, banc: null, enCours: null, now })
  expect(human.aToi.items.map(d => d.kind)).toEqual(['ux', 'livraison'])
  expect(buildCadence({ board: board('lead'), slots, banc: null, enCours: null, now }).aToi.items.map(d => d.kind)).toEqual(['livraison'])
  expect(human.header).toBe('12 h 00 · 0 créneau pris sur 2')
  expect(buildCadence({ board: null, slots, banc: null, enCours: null, now }).header).toBeNull()
})

test('parseRunStates — les états lisibles, les champs mal formés ramenés à leur défaut ; une sortie sans runs lève', () => {
  const out = parseRunStates(JSON.stringify({ runs: [{ id: 'a', etat: 'integre', vu: 'v', cout: 'x', portes: [true, 1], visible: 'oui' }, { id: 3 }], leadUx: 'lead' }))
  expect(out.leadUx).toBe('lead')
  expect(out.runs).toHaveLength(1)
  expect(out.runs[0]).toMatchObject({ cout: 0, portes: [true, false], visible: null, lot: null, live: false })
  expect(parseRunStates(JSON.stringify({ runs: [], leadUx: 'autre' })).leadUx).toBe('human')
  expect(() => parseRunStates('{}')).toThrow()
  expect(() => parseRunStates('pas du json')).toThrow()
})

test('hud.fond — les sources en ligne ou en bloc, command ou file ; sans clé fond : null ; hud.machines inchangé à côté', () => {
  const yaml = ['hud:', '  local: Big', '  machines:', '    - { name: m, command: "ssh m" }', '  fond:', '    - { name: "Veille, outils", command: "veille --etat" }', '    - name: Boîte', '      file: ~/b.txt', '    - { name: sans source }', 'autre: 1'].join('\n')
  expect(parseFondConfig(yaml)).toEqual([{ name: 'Veille, outils', command: 'veille --etat' }, { name: 'Boîte', file: '~/b.txt' }])
  expect(parseMachinesConfig(yaml)).toEqual({ local: 'Big', machines: [{ name: 'm', command: 'ssh m' }] })
  expect(parseFondConfig('hud:\n  local: Big\n')).toBeNull()
  expect(parseFondConfig('priority: [a]\n')).toBeNull()
  expect(parseFondConfig('hud:\n  fond:\n')).toEqual([])
})
