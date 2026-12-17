import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import { test } from './kit'

import { COLLECTOR, CONTEXT_WRITER } from '../hooks/collect'
import { register } from '../hooks/register'
import { STALE_MS, STUCK_MS } from '../hooks/rafraichir'

// L1223 (issue #86, compte pro, 17-12) : vers 14:48 le mod a cessé de publier hud-context/<session>.json en pleine session (appli de bureau,
// après un compactage) ; à 17:25 `cadence session context` lisait « périmé (9446 s) » et `/hud` était inconnue ; `/reload-plugins` a tout
// rétabli. Un `$.clock.every` s'arrête pour de bon dès qu'une période est refusée : le mod se réarme désormais après chaque compactage, et
// au premier événement venu quand rien n'a abouti depuis STALE_MS.

void register // le kit charge le mod ; l'import garde le lien explicite avec le code testé

declare function setTimeout(fn: () => void, ms?: number): unknown
const settle = () => new Promise<void>(resolve => setTimeout(() => resolve(), 50))

type Wiring = {
  /** Les chiffres publiés pour `cadence session context`, dans l'ordre d'écriture. */
  published: { percent: number; at: number }[]
  /** Les rafraîchissements commencés (un appel du collecteur chacun). */
  collects: () => number
  /** Les inscriptions de `/hud`. */
  registers: () => number
  /** Refuse les prochaines périodes du minuteur tant que vrai. */
  refuse: { current: boolean }
  state: (key: string) => unknown
}

const wire = (on: On, usage: () => unknown = () => ({ value: { context: { percent: 42, tokens: 84_000, window: 200_000 }, rateLimits: [] } })): Wiring => {
  const store = new Map<string, { value: unknown; version: number }>()
  on('state.get', (_$, e) => ({ value: store.get(e.key) ?? { value: undefined, version: 0 } }) as never)
  on('state.set', (_$, e) => {
    const version = (store.get(e.key)?.version ?? 0) + 1
    store.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } } as never
  })
  mock.env(on, {})
  let registers = 0
  let collects = 0
  const published: Wiring['published'] = []
  on('command.register', () => {
    registers++
    return { value: {} } as never
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'résumé', toolUses: [] }] }) as never)
  on('session.id', () => ({ value: 'lead-1223' }) as never)
  on('session.usage', () => usage() as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('tool.call', () => ({ result: 'ok' }) as never)
  on('prompt.submit', (_$, e) => ({ text: e.text }) as never)
  on('process.run', (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    if (argv[3] === COLLECTOR) collects++
    if (argv[3] === CONTEXT_WRITER) {
      const body = JSON.parse(argv[4]!) as { percent: number; at: number }
      published.push({ percent: body.percent, at: body.at })
    }
    return { value: { exitCode: 1, stdout: '', stderr: 'absent' } } as never
  })
  const refuse = { current: false }
  return { published, collects: () => collects, registers: () => registers, refuse, state: (key: string) => store.get(key)?.value }
}

/**
 * Une horloge en mémoire dont le test refuse des périodes de minuteur : vu de l'hôte, « a refused period ends the interval ». `mock.clock`
 * tient déjà `clock.every` (un seul hook par événement) : celle-ci répond `clock.now`, `clock.sleep` et `clock.every`, et n'avance qu'à la main.
 */
const refusableClock = (on: On, w: Wiring, start = 1_000_000) => {
  let t = start
  let waits: { due: number; resolve: () => void }[] = []
  const hold = (ms: number) => new Promise(resolve => waits.push({ due: t + ms, resolve: () => resolve({ value: undefined }) }))
  on('clock.now', () => ({ value: t }) as never)
  on('clock.sleep', (_$, e) => hold(e.ms) as never)
  on('clock.every', (_$, e) => (w.refuse.current ? ({ deny: 'période refusée (compactage)' } as never) : (hold(e.ms) as never)))
  return {
    now: () => t,
    advance: async (ms: number) => {
      const target = t + ms
      for (;;) {
        const due = waits.filter(x => x.due <= target).sort((a, b) => a.due - b.due)[0]
        if (!due) break
        waits = waits.filter(x => x !== due)
        t = due.due
        due.resolve()
        await settle()
      }
      t = target
    },
  }
}

test('L1223 — le cas du 17-12 : une période refusée tue le minuteur ; au prompt suivant, au-delà de STALE_MS, le mod se réarme et republie', async ($, on) => {
  const w = wire(on)
  const clock = refusableClock(on, w)
  await $.session.start({ cwd: '/lead', surface: 'terminal', isInteractive: true } as never)
  await settle()
  await clock.advance(5_000)
  await settle()
  expect(w.published.length).toBeGreaterThanOrEqual(2)
  expect(w.registers()).toBe(1)

  // une période refusée : l'intervalle finit, plus rien n'est publié (le constat de l'issue)
  w.refuse.current = true
  await clock.advance(5_000)
  await settle()
  w.refuse.current = false
  const before = w.published.length
  await clock.advance(STALE_MS + 10_000)
  await settle()
  expect(w.published.length).toBe(before)

  // un événement parvient au mod : il se réarme, `/hud` réinscrite, publication immédiate puis toutes les 5 s
  await $.prompt.submit({ origin: { kind: 'composer' }, text: 'on continue' } as never)
  await settle()
  expect(w.registers()).toBe(2)
  expect(w.published.length).toBe(before + 1)
  await clock.advance(10_000)
  await settle()
  expect(w.published.length).toBe(before + 3)
  expect(w.published.at(-1)!.at).toBe(clock.now())
})

test('L1223 — un appel d’outil réarme aussi un mod muet', async ($, on) => {
  const w = wire(on)
  const clock = refusableClock(on, w)
  await $.session.start({ cwd: '/lead', surface: 'terminal', isInteractive: true } as never)
  await settle()
  w.refuse.current = true
  await clock.advance(5_000)
  await settle()
  w.refuse.current = false
  await clock.advance(STALE_MS + 1_000)
  await settle()
  const before = w.published.length
  await $.tool.call({ tool: 'Read', input: { file_path: '/x' } } as never).catch(() => undefined)
  await settle()
  expect(w.registers()).toBe(2)
  expect(w.published.length).toBe(before + 1)
})

test('L1223 — après un compactage, le mod se réarme d’office ; jamais deux minuteurs (une collecte par période)', async ($, on) => {
  const w = wire(on)
  const clock = mock.clock(on, { now: 1_000_000 })
  await $.session.start({ cwd: '/lead', surface: 'terminal', isInteractive: true } as never)
  await settle()
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'avant', toolUses: [] }] } as never)
  await settle()
  expect(w.registers()).toBe(2)
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'avant', toolUses: [] }] } as never)
  await settle()
  expect(w.registers()).toBe(3)
  // trois armements (départ, deux compactages) : un seul minuteur vit, 10 périodes = 10 collectes
  const before = w.collects()
  for (let i = 0; i < 10; i++) {
    await clock.advance(5_000)
    await settle()
  }
  expect(w.collects() - before).toBe(10)
})

test('L1223 — un mod qui publie ne se réarme pas aux événements (pas de /hud réinscrite à chaque prompt)', async ($, on) => {
  const w = wire(on)
  const clock = mock.clock(on, { now: 1_000_000 })
  await $.session.start({ cwd: '/lead', surface: 'terminal', isInteractive: true } as never)
  await settle()
  for (let i = 0; i < 8; i++) {
    await clock.advance(5_000)
    await settle()
    await $.prompt.submit({ origin: { kind: 'composer' }, text: `p${i}` } as never)
    await $.tool.call({ tool: 'Read', input: { file_path: '/x' } } as never).catch(() => undefined)
    await settle()
  }
  expect(w.registers()).toBe(1)
})

test('L1223 — avant session.start, un événement ne réarme rien', async ($, on) => {
  const w = wire(on)
  const clock = mock.clock(on, { now: 1_000_000 })
  await clock.advance(STALE_MS * 3)
  await $.prompt.submit({ origin: { kind: 'composer' }, text: 'tôt' } as never)
  await settle()
  expect(w.registers()).toBe(0)
  expect(w.published).toEqual([])
})

test('L1223 — la cause persiste (rien n’aboutit) : un réarmement par STALE_MS au plus, pas un à chaque événement', async ($, on) => {
  // le minuteur meurt à chaque armement (toutes ses périodes refusées) : le filet ne réarme qu'une fois par STALE_MS, quel que soit le nombre d'événements
  const w = wire(on)
  const clock = refusableClock(on, w)
  await $.session.start({ cwd: '/lead', surface: 'terminal', isInteractive: true } as never)
  await settle()
  w.refuse.current = true // chaque nouveau minuteur meurt à sa première période ; la période déjà demandée aboutit encore (à +5 s)
  await clock.advance(STALE_MS + 6_000)
  await settle()
  for (let i = 0; i < 5; i++) {
    await $.prompt.submit({ origin: { kind: 'composer' }, text: `p${i}` } as never)
    await settle()
  }
  expect(w.registers()).toBe(2)
  await clock.advance(STALE_MS + 1_000)
  await $.prompt.submit({ origin: { kind: 'composer' }, text: 'encore' } as never)
  await settle()
  expect(w.registers()).toBe(3)
})

test('L1223 — un rafraîchissement bloqué ne retient plus les suivants au-delà de STUCK_MS ; sa réponse en retard n’écrase pas le chiffre plus récent', async ($, on) => {
  let release: (() => void) | undefined
  let calls = 0
  const w = wire(on, () => {
    calls++
    if (calls === 1) {
      // le premier relevé ne répond qu'à la demande du test, avec un chiffre plus ancien
      return new Promise(resolve => {
        release = () => resolve({ value: { context: { percent: 10, tokens: 20_000, window: 200_000 }, rateLimits: [] } })
      })
    }
    return { value: { context: { percent: 70, tokens: 140_000, window: 200_000 }, rateLimits: [] } }
  })
  const clock = mock.clock(on, { now: 1_000_000 })
  await $.session.start({ cwd: '/lead', surface: 'terminal', isInteractive: true } as never)
  await settle()
  // en vol et bloqué : les périodes avant STUCK_MS ne lancent rien
  await clock.advance(STUCK_MS - 5_000)
  await settle()
  expect(w.published).toEqual([])
  // au-delà, un nouveau rafraîchissement prend la main et publie
  await clock.advance(10_000)
  await settle()
  expect(w.published.map(p => p.percent)).toContain(70)
  const count = w.published.length
  // la réponse en retard arrive : ni publication, ni état écrasé
  release?.()
  await settle()
  expect(w.published.length).toBe(count)
  expect(w.published.some(p => p.percent === 10)).toBe(false)
  expect((w.state('usage') as { percent: number }).percent).toBe(70)
})
