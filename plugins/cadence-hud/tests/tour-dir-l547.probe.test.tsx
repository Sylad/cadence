import { expect, mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import { test } from './kit'

import { COLLECTOR, LAUNCH_FOLDER } from '../hooks/collect'

declare function setTimeout(fn: () => void, ms?: number): unknown

const settle = () => new Promise<void>(resolve => setTimeout(() => resolve(), 50))
// L855 (retrait des vagues R6) : le tour ne se lance plus dans le dossier d'une vague (tourDir, L547), mais toujours dans le dossier de lancement de la
// session, résolu par LAUNCH_FOLDER à session.start. Les sondes du résolveur portent désormais sur le cwd de la session ; une vague que rend encore un
// collecteur d'avant le retrait (`waves`, `ended`) ne déplace rien.
const WAVE = { id: 'w', pid: 1, cwd: '/x', cap: 2, started: '2026-10-07T19:03:10.939Z', status: 'running', live: true, lots: [] }
const TOUR = [{ project: 'ol', doing: [], drift: [], notes: [], next: null, repo: [], progress: { done: 3, doing: 0, todo: 3, added7: 0 } }]

type Resolver = (cwd: string) => { exitCode: number; stdout: string } | 'throw'

/** Une session lancée dans `shell`, panneau des lots ouvert (L719 : fermé, le tour ne tourne pas) ; `oldWaveCwd` : la vague que rendrait un collecteur d'avant L855. */
const run = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], shell: string, resolver: Resolver, oldWaveCwd?: string) => {
  const clock = mock.clock(on)
  on('ui.panes', () => ({ value: [{ id: 'lots', title: 'Lots', isShown: true, isFocused: false, isPlaced: true }] }) as never)
  const runs: string[][] = []
  on('state.get', () => ({ value: { value: undefined, version: 0 } }) as never)
  on('state.set', () => ({ value: { isSet: true, version: 1 } }) as never)
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('process.run', async (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    runs.push(argv)
    if (argv[0] === 'cadence') return { value: { exitCode: 0, stdout: JSON.stringify(TOUR), stderr: '' } } as never
    if (argv[3] === COLLECTOR) {
      const waves = oldWaveCwd === undefined ? [] : [{ ...WAVE, cwd: oldWaveCwd }]
      return { value: { exitCode: 0, stdout: JSON.stringify({ waves, ended: waves.map(w => ({ ...w, live: false })), holds: [], cap: 2 }), stderr: '' } } as never
    }
    if (argv.includes(LAUNCH_FOLDER)) {
      const r = resolver(argv[argv.length - 1]!)
      if (r === 'throw') throw new Error('boom')
      return { value: { ...r, stderr: '' } } as never
    }
    return { value: { exitCode: 0, stdout: '[]', stderr: '' } } as never
  })
  await $.session.start({ cwd: shell, surface: 'terminal', isInteractive: true } as never)
  await settle()
  await clock.advance(5_000)
  await settle()
  const tours = [...new Set(runs.filter(a => a[0] === 'cadence' && a[2] === 'tour').map(a => a[3]))]
  const resolverCallsFor = (cwd: string) => runs.filter(a => a.includes(LAUNCH_FOLDER) && a[a.length - 1] === cwd).length
  return { tours, resolverCallsFor, clock }
}

const ok = (stdout: string): Resolver => () => ({ exitCode: 0, stdout })
const PRIORITY_ABOVE: Resolver = c => ({ exitCode: 0, stdout: c.startsWith('/w/') ? '/w\n' : c })

test('L547 probe — le résolveur lève une exception : le tour retombe sur le cwd de la session, sans planter', async ($, on) => {
  const r = await run($, on, '/solo/p', c => (c === '/solo/p' ? 'throw' : { exitCode: 0, stdout: '/w/ol\n' }))
  expect(r.tours).toEqual(['/solo/p'])
})

test('L547 probe — le résolveur répond un dossier étranger à l’arborescence : le cwd de la session, jamais ce dossier', async ($, on) => {
  const r = await run($, on, '/w/ol', ok('/etc\n'))
  expect(r.tours).toEqual(['/w/ol'])
})

test('L547 probe — le résolveur répond du bruit (JSON, vide) : le cwd de la session', async ($, on) => {
  expect((await run($, on, '/w/ol', ok(''))).tours).toEqual(['/w/ol'])
})

test('L547 probe — le résolveur répond la racine « / » : accepté comme ancêtre', async ($, on) => {
  expect((await run($, on, '/w/ol', ok('/\n'))).tours).toEqual(['/'])
})

test('L547 probe — cwd de session avec barre finale : le tour se lance dans le dossier à priority:', async ($, on) => {
  expect((await run($, on, '/w/ol/', PRIORITY_ABOVE)).tours).toEqual(['/w'])
})

test('L547 probe — un résolveur sorti en code non nul : le cwd de la session même si stdout nomme un ancêtre', async ($, on) => {
  const r = await run($, on, '/w/ol', () => ({ exitCode: 2, stdout: '/w\n' }))
  expect(r.tours).toEqual(['/w/ol'])
})

test('L547 probe — le résolveur n’est lancé qu’une fois par session malgré plusieurs minuteurs', async ($, on) => {
  const r = await run($, on, '/w/ol', PRIORITY_ABOVE)
  await r.clock.advance(70_000)
  await settle()
  expect(r.resolverCallsFor('/w/ol')).toBe(1)
})

test('L547 probe — sans vague du tout, panneau des lots ouvert : le dossier de la session (dossier de lancement)', async ($, on) => {
  expect((await run($, on, '/w/ol', PRIORITY_ABOVE)).tours).toEqual(['/w'])
})

test('L855 — une vague que rend encore un collecteur d’avant le retrait ne déplace pas le tour : le dossier de la session, aucun résolveur sur le cwd de la vague', async ($, on) => {
  const r = await run($, on, '/w/ol', PRIORITY_ABOVE, '/autre/projet')
  await r.clock.advance(70_000)
  await settle()
  expect(r.tours).toEqual(['/w'])
  expect(r.resolverCallsFor('/autre/projet')).toBe(0)
})
