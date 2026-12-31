import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import { test } from './kit'

import { jourDe, jourDue, JOUR_REFRESH_MS, parseJour, texteJour } from '../hooks/jour'
import { register } from '../hooks/register'

// L1186 (D-69) : la bande montre le compteur du jour du dossier lead, lu de `cadence lead jour <dossier> --json` à la minute, hors du rafraîchissement.
// Une réponse en retard (lancée avant un session.start dans un autre dossier) n'écrase pas la plus récente ; un échec garde la dernière valeur avec son heure ;
// cadence absent : aucune ligne. Le compteur d'un autre jour ou d'un autre dossier n'est jamais montré.

/** Minuterie du moteur de test (absente des types du module) : pour laisser se poser un travail lancé sans être attendu. */
declare function setTimeout(fn: () => void, ms?: number): unknown
const settle = () => new Promise<void>(resolve => setTimeout(() => resolve(), 50))

const PLUGIN = 'cadence-hud'
const BAND = {
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 160, scroll: { offset: 0, bodyRows: 12 }, view: {} },
} as const
const NOW = new Date(2026, 11, 16, 14, 5, 0).getTime() // 16-12, 14:05 locales
const JOUR = jourDe(NOW)
const LIGNE = 'aujourd\'hui, en lots : livrés au plan 2 · clos au plan 3 · poussés sur le distant 1 · en correction 1 · conformes en attente de push : 2'
const sortie = (ligne = LIGNE, jour = JOUR) => JSON.stringify({ jour, dossier: '/p', livres: 2, clos: 3, pousses: 1, enCorrection: 1, aPousser: 2, illisibles: 0, projets: [], ligne })

const wired = (on: On) => {
  const store = new Map<string, { value: unknown; version: number }>()
  mock.env(on, {})
  on('state.get', (_$, e) => ({ value: store.get(e.key) ?? { value: undefined, version: 0 } }) as never)
  on('state.set', async (_$, e) => {
    const version = (store.get(e.key)?.version ?? 0) + 1
    store.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } } as never
  })
  on('command.register', () => ({ value: {} }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('session.usage', () => ({ value: { context: { percent: 10, tokens: 20_000, window: 200_000 }, rateLimits: [] } }) as never)
  return { state: (key: string) => store.get(key)?.value }
}

type Reponse = { exitCode: number; stdout: string; stderr: string } | Error
/** `process.run` : chaque appel `cadence lead jour` est noté et reçoit `jour(argv)` (une promesse : le test la retient pour jouer un retard). */
const processus = (on: On, jour: (argv: string[]) => Promise<Reponse> | Reponse) => {
  const appels: string[][] = []
  on('process.run', async (_$, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    if (argv[0] === 'cadence' && argv[2] === 'jour') {
      appels.push(argv)
      const r = await jour(argv)
      return (r instanceof Error ? { deny: r.message } : { value: r }) as never
    }
    return { value: { exitCode: 1, stdout: '', stderr: '' } } as never
  })
  return appels
}
const texts = async (ui: { findAll: (q: { type: 'Text' }) => Promise<{ text?: string }[]> }) => (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '').join('\n')
const bande = async ($: Parameters<TestBody>[0]) => {
  const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND })
  const t = await texts(ui)
  await ui.unmount()
  return t
}

test('L1186 — parseJour : la sortie de lead jour --json ; un tableau (lead tour), une ligne absente ou un jour faux lèvent', () => {
  expect(parseJour(sortie(), '/p', NOW)).toEqual({ ligne: LIGNE, jour: JOUR, dossier: '/p', at: NOW })
  expect(() => parseJour('[]', '/p', NOW)).toThrow()
  expect(() => parseJour('{"jour":"2026-12-16"}', '/p', NOW)).toThrow()
  expect(() => parseJour(sortie(LIGNE, '16-12'), '/p', NOW)).toThrow()
  expect(() => parseJour(sortie('autre chose'), '/p', NOW)).toThrow()
  expect(() => parseJour('pas du json', '/p', NOW)).toThrow()
  // une seule ligne dans la bande, quoi que dise la commande
  expect(parseJour(sortie(`${LIGNE}\nsuite`), '/p', NOW).ligne).toBe(LIGNE)
})

test('L1186 — texteJour : rien sans lecture, pour un autre dossier ou un autre jour ; un échec garde la valeur avec l’heure de sa lecture', () => {
  const lu = { ligne: LIGNE, jour: JOUR, dossier: '/p', at: NOW }
  expect(texteJour(null, false, '/p', NOW)).toBeNull()
  expect(texteJour(null, true, '/p', NOW)).toBeNull()
  expect(texteJour(lu, false, '/p', NOW + 60_000)).toBe(LIGNE)
  expect(texteJour(lu, true, '/p', NOW + 600_000)).toBe(`${LIGNE} · lu à 14:05`)
  expect(texteJour(lu, false, '/q', NOW)).toBeNull()
  expect(texteJour(lu, false, undefined, NOW)).toBeNull()
  // passé minuit : les chiffres d'hier ne sont pas ceux d'aujourd'hui
  expect(texteJour(lu, true, '/p', new Date(2026, 11, 17, 0, 1).getTime())).toBeNull()
  expect(jourDue(undefined, NOW)).toBe(true)
  expect(jourDue(NOW, NOW + JOUR_REFRESH_MS - 1)).toBe(false)
  expect(jourDue(NOW, NOW + JOUR_REFRESH_MS)).toBe(true)
})

test('L1186 — la bande montre la ligne lue dans le dossier de la session, relue à la minute, pas à chaque rafraîchissement', async ($, on) => {
  const hud = wired(on)
  const clock = mock.clock(on, { now: NOW } as never)
  const appels = processus(on, () => ({ exitCode: 0, stdout: sortie(), stderr: '' }))
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true } as never)
  await settle()
  expect(appels).toEqual([['cadence', 'lead', 'jour', '/p', '--json']])
  expect(hud.state('jourLu')).toMatchObject({ ligne: LIGNE, dossier: '/p' })
  expect(await bande($)).toContain(LIGNE)
  for (let i = 0; i < 3; i++) {
    await clock.advance(5_000)
    await settle()
  }
  expect(appels).toHaveLength(1)
  await clock.advance(JOUR_REFRESH_MS)
  await settle()
  expect(appels).toHaveLength(2)
})

test('L1186 — une lecture en vol n’en lance pas une deuxième ; sa réponse, arrivée après un session.start dans un autre dossier, n’écrase rien', async ($, on) => {
  const hud = wired(on)
  const clock = mock.clock(on, { now: NOW } as never)
  let lacher: ((r: Reponse) => void) | undefined
  const appels = processus(on, argv => (argv[3] === '/p'
    ? new Promise<Reponse>(resolve => { lacher = resolve })
    : { exitCode: 0, stdout: sortie(LIGNE.replace('livrés au plan 2', 'livrés au plan 9')), stderr: '' }))
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true } as never)
  await settle()
  // la lecture de /p tarde : une minute plus tard, aucune seconde lecture ne part
  await clock.advance(JOUR_REFRESH_MS + 5_000)
  await settle()
  expect(appels.map(a => a[3])).toEqual(['/p'])
  // la session repart dans /q (rechargement) ; puis /p répond : sa réponse est jetée
  await $.session.start({ cwd: '/q', surface: 'terminal', isInteractive: true } as never)
  lacher!({ exitCode: 0, stdout: sortie(), stderr: '' })
  await settle()
  // jamais le compteur de /p : rien encore, ou déjà celui de /q (sa lecture part dès que celle de /p a rendu la main)
  expect((hud.state('jourLu') as { dossier?: string } | undefined)?.dossier).not.toBe('/p')
  await clock.advance(5_000)
  await settle()
  expect(appels.map(a => a[3])).toEqual(['/p', '/q'])
  expect(hud.state('jourLu')).toMatchObject({ dossier: '/q', ligne: LIGNE.replace('livrés au plan 2', 'livrés au plan 9') })
  const t = await bande($)
  expect(t).toContain('livrés au plan 9')
  expect(t).not.toContain('livrés au plan 2')
})

test('L1186 — une lecture en échec (code, sortie illisible) garde la dernière ligne avec l’heure de sa lecture ; la suivante réussie l’efface', async ($, on) => {
  const hud = wired(on)
  const clock = mock.clock(on, { now: NOW } as never)
  const reponse: { current: Reponse } = { current: { exitCode: 0, stdout: sortie(), stderr: '' } }
  processus(on, () => reponse.current)
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true } as never)
  await settle()
  for (const echec of [{ exitCode: 2, stdout: '', stderr: 'usage' }, { exitCode: 0, stdout: '[]', stderr: '' }, new Error('délai dépassé')]) {
    reponse.current = echec
    await clock.advance(JOUR_REFRESH_MS)
    await settle()
    expect(hud.state('jourEchec')).toBe(true)
    expect(await bande($)).toContain(`${LIGNE} · lu à 14:05`)
  }
  reponse.current = { exitCode: 0, stdout: sortie(), stderr: '' }
  await clock.advance(JOUR_REFRESH_MS)
  await settle()
  const t = await bande($)
  expect(t).toContain(LIGNE)
  expect(t).not.toContain('lu à')
})

// relecture de L1329 : la ligne dit désormais son unité, elle est plus longue ; coupée en bout, à 80 colonnes les poussés et les corrections
// disparaissaient, à 120 l'attente de push, à 100 l'avertissement des projets illisibles
test('L1329 — à 80, 100 et 120 colonnes, la ligne du jour passe à la ligne : aucun chiffre n’en est coupé', async ($, on) => {
  const longue = 'aujourd\'hui, en lots : livrés au plan 2 · clos au plan 5 · poussés sur le distant 4 · en correction 1 · conformes en attente de push : 7 · 3 projets illisibles'
  wired(on)
  mock.clock(on, { now: NOW } as never)
  processus(on, () => ({ exitCode: 0, stdout: sortie(longue), stderr: '' }))
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true } as never)
  await settle()
  for (const bodyColumns of [80, 100, 120]) {
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', ...BAND, props: { ...BAND.props, bodyColumns } } as never)
    const ligne = (await ui.findAll({ type: 'Text' })).find(t => t.text === longue)
    await ui.unmount()
    expect([bodyColumns, ligne?.props.wrap]).toEqual([bodyColumns, 'wrap'])
  }
})

test('L1186 — cadence absent du PATH ou trop ancien pour lead jour : aucune ligne du jour, et la bande n’est pas en erreur', async ($, on) => {
  const hud = wired(on)
  const clock = mock.clock(on, { now: NOW } as never)
  const reponses: Reponse[] = [new Error('spawn cadence ENOENT'), { exitCode: 1, stdout: '', stderr: 'raf: usage : cadence lead tour' }]
  processus(on, () => reponses.shift() ?? new Error('ENOENT'))
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true } as never)
  await settle()
  await clock.advance(JOUR_REFRESH_MS)
  await settle()
  const t = await bande($)
  expect(t).not.toContain('aujourd')
  expect(t).not.toContain('lead jour')
  expect(hud.state('jourLu') ?? null).toBeNull()
})

void register
