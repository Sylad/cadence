import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import type { Mounted, TestBody } from 'claude-code/testing'
import { test } from './kit'

import { COLLECTOR } from '../hooks/collect'

// L996 : le panneau des machines monté dans le mod : `/hud machines` l'ouvre, lit la clé hud: du cadence.yaml, lance la commande de chaque autre machine
// (et relit son fichier), puis dessine cette machine (runs du collecteur, agents) et les autres. Revue L1120 : fermé, la bande les relit toutes les 60 s.

declare function setTimeout(fn: () => void, ms?: number): unknown
const settle = () => new Promise<void>(resolve => setTimeout(() => resolve(), 50))

const NOW = Date.UTC(2026, 11, 2, 9, 0, 0)
const YAML = [
  'priority: [cadence]',
  'hud:',
  '  local: Big-Blue',
  '  machines:',
  "    - { name: mini-blue, command: \"ssh mini-blue-wsl 'cd ~/dev/cadence && cadence run --liste'\" }",
  '    - name: portable',
  '      file: ~/partage/runs.txt',
].join('\n')
const MINI_BLUE = '20261202083000-77  en-cours  Lot L12 (aether) : carte des pressions\n20261202070000-78  attente  Lot L13 : export\n'
const PORTABLE = '# pro\n20261202084000-5  en-cours  Lot P4 : facture\n'
const SHOWN = [{ id: '20261202083140-1503460', repo: '/srv/dev/cadence', lot: 'L996', etat: 'attente', role: null, debut: '2026-12-02T08:31:40.000Z', titre: 'Lot L996 (cadence) : panneau', vu: '2026-12-02T08:59:00Z', question: 'Quel nom pour la machine du compte pro ?' }]

const session = async ($: Parameters<TestBody>[0], on: On, setup: { ssh?: { exitCode: number; stdout: string; stderr: string } | Error; portable?: string | Error } = {}) => {
  const store = new Map<string, { value: unknown; version: number }>()
  const open = new Set<string>()
  const runs: string[][] = []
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
  on('session.cwd', () => ({ value: '/srv/dev/cadence' }) as never)
  on('env.get', (_$, e) => ({ value: (e as unknown as { name: string }).name === 'HOME' ? '/home/s' : undefined }) as never)
  on('agent.list', () => ({ value: [{ id: 'a1', name: 'revue', type: 'general', status: 'running' }] }) as never)
  on('fs.read', (_$, e) => {
    const path = (e as unknown as { path: string }).path
    if (path === '/srv/dev/cadence.yaml') return { value: YAML } as never
    if (path === '/home/s/partage/runs.txt') {
      if (setup.portable instanceof Error) return { deny: setup.portable.message } as never
      return { value: setup.portable ?? PORTABLE } as never
    }
    throw new Error(`ENOENT ${path}`)
  })
  on('fs.stat', () => {
    if (setup.portable instanceof Error) return { deny: setup.portable.message } as never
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
    runs.push(argv)
    if (argv[0] === 'sh') {
      // process.run rejette une commande encore en vie au bout de son timeoutMs (ou qui ne se lance pas) : le refus d'un hook fait rejeter l'appel de même
      if (setup.ssh instanceof Error) return { deny: setup.ssh.message } as never
      return { value: setup.ssh ?? { exitCode: 0, stdout: MINI_BLUE, stderr: '' } } as never
    }
    if (argv[3] === COLLECTOR) return { value: { exitCode: 0, stdout: JSON.stringify({ holds: [], runs: [], shownRuns: SHOWN, cap: 2, capSetting: 2 }), stderr: '' } } as never
    return { value: { exitCode: 1, stdout: '', stderr: '' } } as never
  })
  await $.session.start({ cwd: '/srv/dev/cadence', surface: 'terminal', isInteractive: true } as never)
  await settle()
  const hud = async (args: string) => {
    const answer = await $.command.run({ command: 'hud', args, presentation: { columns: 140, isFullscreen: true } } as never)
    await settle()
    return answer
  }
  const draw = async () => {
    const ui = (await $.ui.mount({ plugin: 'cadence-hud', surface: 'terminal', component: 'Pane', requestId: 'machines', props: { title: 'Machines', isFocused: false, bodyColumns: 120, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } } as never)) as Mounted<'terminal', 'Pane'>
    await ui.drawn()
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    await ui.unmount()
    return texts.join('\n')
  }
  const advance = async (ms: number) => {
    await clock.advance(ms)
    await settle()
  }
  const band = async () => {
    const ui = (await $.ui.mount({ plugin: 'cadence-hud', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 18, bodyColumns: 200, scroll: { offset: 0, bodyRows: 18 }, view: {} } } as never)) as Mounted<'terminal', 'AbovePrompt'>
    await ui.drawn()
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '')
    await ui.unmount()
    return texts
  }
  return { hud, draw, band, advance, ssh: () => runs.filter(a => a[0] === 'sh') }
}

test('L996 — /hud machines ouvre le panneau : cette machine (question en attente, agents), mini-blue par sa commande, le portable par son fichier', async ($, on) => {
  const s = await session($, on)
  const MINI = ['sh', '-c', "ssh mini-blue-wsl 'cd ~/dev/cadence && cadence run --liste'"]
  // revue L1120 (changé) : panneau fermé, la bande lit déjà les autres machines (ce qui y tourne compte dans « puis-je fermer ? ») ; l'ouverture les relit
  expect(s.ssh()).toEqual([MINI])
  expect((await s.hud('machines')).text).toBe('panneau des machines ouvert (/hud machines pour le fermer).')
  expect(s.ssh()).toEqual([MINI, MINI])
  const text = await s.draw()
  expect(text).toContain('Big-Blue (ici)  ·  0 run vivant · 1 question · ⚙ 1 agent : revue')
  expect(text).toContain('?  cadence:L996  question  lancé il y a 28 min  « Quel nom pour la machine du compte pro ? »')
  expect(text).toContain('mini-blue  ·  1 run vivant · 1 question  ·  lu il y a 0 s')
  expect(text).toContain('▶  L12  en cours  depuis 30 min  carte des pressions')
  expect(text).toContain('portable  ·  1 run vivant  ·  lu il y a 1 min')
  expect(text).toContain('▶  pro:P4  en cours  depuis 20 min  facture')
  expect(text).toContain('machines de /srv/dev/cadence.yaml (clé hud.machines)')
})

test('L996 — relu toutes les 30 s panneau ouvert, toutes les 60 s une fois fermé (revue L1120) ; une machine injoignable dit son erreur', async ($, on) => {
  const s = await session($, on, { ssh: { exitCode: 255, stdout: '', stderr: 'ssh: connect to host mini-blue-wsl port 22: No route to host\n' } })
  expect(s.ssh().length).toBe(1) // la bande, panneau fermé
  await s.hud('machines')
  expect(s.ssh().length).toBe(2) // l'ouverture relit
  expect(await s.draw()).toContain('✗ injoignable (code 255) : ssh: connect to host mini-blue-wsl port 22: No route to host')
  await s.advance(10_000)
  expect(s.ssh().length).toBe(2)
  await s.advance(25_000)
  expect(s.ssh().length).toBe(3)
  // revue L1120 (changé : avant, plus rien une fois fermé) : la bande relit au plus toutes les 60 s
  expect((await s.hud('machines')).text).toBe('panneau des machines fermé.')
  await s.advance(20_000)
  expect(s.ssh().length).toBe(3)
  await s.advance(45_000)
  expect(s.ssh().length).toBe(4)
  await s.advance(30_000)
  expect(s.ssh().length).toBe(4)
})

test('L996/t1 — une commande qui dépasse son délai et un fichier d\'état absent ont chacun leur ligne d\'erreur, jamais « aucun run à montrer »', async ($, on) => {
  const s = await session($, on, {
    ssh: new Error('timed out after 20000 ms'),
    portable: new Error('fs.stat x failed: ENOENT'),
  })
  await s.hud('machines')
  const text = await s.draw()
  expect(text).toMatch(/✗ pas de réponse en 20 s \(délai dépassé ou commande non lancée\) : .*timed out after 20000 ms/)
  expect(text).not.toContain('injoignable (code -1)')
  expect(text).toContain('✗ fichier absent : /home/s/partage/runs.txt')
  // l'en-tête d'une machine en erreur ne compte pas de runs, et aucune machine ne dit « aucun run à montrer » (Big-Blue a sa question)
  expect(text).toContain('mini-blue  ·  lu il y a 0 s')
  expect(text.split('\n').filter(l => l.includes('aucun run à montrer')).length).toBe(0)
})

test('L996/t1 — un fichier d\'état présent mais illisible (droits) dit « fichier illisible », pas « absent »', async ($, on) => {
  const s = await session($, on, { portable: new Error('fs.read x failed: EACCES') })
  await s.hud('machines')
  const text = await s.draw()
  expect(text).toMatch(/✗ fichier illisible : \/home\/s\/partage\/runs\.txt \(.*failed: EACCES\)/)
  expect(text).not.toContain('fichier absent')
})

test('L996/t2 — une sortie en code 0 sans run ni « aucun run » est « sortie illisible », pas une machine où rien ne tourne ; « aucun run » reste « aucun run à montrer »', async ($, on) => {
  const s = await session($, on, { ssh: { exitCode: 0, stdout: 'Welcome to Ubuntu\nbash: cadence: command not found\n', stderr: '' }, portable: '' })
  await s.hud('machines')
  const text = await s.draw()
  expect(text).toContain('✗ sortie illisible : bash: cadence: command not found')
  expect(text).toContain('✗ sortie illisible : sortie vide')
  expect(text).not.toContain('aucun run à montrer')
})

test('L996/t2 — « aucun run » (seul ou après une ligne # dépôt) reste « aucun run à montrer », sans erreur', async ($, on) => {
  const s = await session($, on, { ssh: { exitCode: 0, stdout: 'aucun run\n', stderr: '' }, portable: '# pro\naucun run\n' })
  await s.hud('machines')
  const ok = await s.draw()
  expect(ok).not.toContain('sortie illisible')
  expect(ok.split('\n').filter(l => l.includes('aucun run à montrer')).length).toBe(2)
})

test('L996 — un argument inconnu de /hud le dit et nomme cmd, lots, machines et panneau (L888)', async ($, on) => {
  const s = await session($, on)
  expect((await s.hud('machine')).text).toBe('argument inconnu : machine (attendu : cmd, lots, machines, panneau)')
})

// Revue L1120 (majeurs) : sans clé moteur:, ou entre deux tirages, la bande ne savait rien des runs des autres machines (« tu peux fermer » pendant que
// L12 tournait sur mini-blue). Elle les lit elle-même (hud.machines), panneau fermé, toutes les 60 s.
test('revue L1120 — panneau fermé, la bande compte et nomme les runs des autres machines ; fini là-bas, il ne compte plus à la lecture suivante', async ($, on) => {
  const setup: { ssh?: { exitCode: number; stdout: string; stderr: string }; portable?: string } = { portable: '# pro\naucun run\n' }
  const s = await session($, on, setup)
  let t = await s.band()
  expect(t).toContain('▶ sur mini-blue : L12')
  expect(t.join('\n')).toMatch(/▶ tourne encore : (cette session · )?1 run du moteur \(mini-blue 1\)/)
  expect(t.join('\n')).not.toContain('tu peux fermer')
  // L12 finit là-bas : à la lecture suivante (60 s au plus), il ne compte plus
  setup.ssh = { exitCode: 0, stdout: '20261202083000-77  integre  Lot L12 (aether) : carte des pressions\n', stderr: '' }
  await s.advance(30_000)
  expect((await s.band()).join('\n')).toContain('▶ sur mini-blue : L12') // pas encore relue
  await s.advance(35_000)
  t = await s.band()
  expect(t.join('\n')).not.toContain('▶ sur mini-blue')
  expect(t.join('\n')).not.toMatch(/run du moteur/)
  // le réseau tombe : la machine n'est pas lue, la bande ne dit pas « tu peux fermer »
  setup.ssh = { exitCode: 255, stdout: '', stderr: 'ssh: connect to host mini-blue-wsl port 22: No route to host\n' }
  await s.advance(65_000)
  t = await s.band()
  expect(t.join('\n')).not.toContain('tu peux fermer')
  expect(t.join('\n')).toMatch(/non lue : mini-blue \(injoignable \(code 255\) : ssh: connect to host mini-blue-wsl port 22: No route to host\)/)
})
