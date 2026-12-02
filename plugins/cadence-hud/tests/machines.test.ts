import { expect } from 'claude-code/testing'
import { test } from './kit'

import { findConfig } from '../hooks/machines-pane'
import { DONE_KEPT_MS, listeOf, localRuns, lotOfDemande, machineLines, parseListe, parseMachinesConfig, runsToShow, RUNS_PER_MACHINE, STALE_MS, startOfId } from '../hooks/machines'
import type { MachineRun, MachineView, ShownRun } from '../types'

// L996 : le collecteur du panneau des machines. Les sorties ci-dessous sont celles de `cadence run --liste` (cmdRun de v2/src/run/cli.ts) :
// `<id>  <état>  <demande>[  · note]…`, la ligne en retrait des commits absents, « aucun run », et les lignes `# <dépôt>` qu'écrit une commande
// qui joue --liste dans plusieurs dépôts. test/hud-machines-liste-l996.test.ts rejoue parseListe sur la sortie du vrai cmdRun.

/** mini-blue, deux dépôts, le 02-12 à 9 h UTC. */
const LISTE_MINI_BLUE = [
  '# cadence',
  '20261202083140-1503460  en-cours  Lot L996 (cadence) : un panneau (mod Claude Code, dans le plugin cadence-hud du dépôt, plugins/cadence-hud) qui',
  '20261202071502-88213  attente  Lot L990 (cadence) : fiche des écrans du banc',
  '20261201220011-77120  interrompu (reprendre : cadence run --reponse 20261201220011-77120 "reprends")  Lot L985 : banc mini-blue  · cause : la session claude s\'est arrêtée sur SIGTERM (code 143)',
  '20261202060000-4410  porte-rouge  L970 — revue d\'exhaustivité  · rapport marqué, tour 2',
  '    commits absents de la cible : 3 — main ; clore en archivant son travail : cadence run --clore 20261202060000-4410',
  '20261202080500-4420  integre  Lot L989 (cadence) : retouche du README',
  '20261130100000-4000  integre a la main (main = 1a2b3c4), clos le 2026-11-30 (était conflit)  Lot L960 : vieux run',
  '# ol-companion',
  '20261202080000-9001  quota  Lot L44 : export PDF  · limite hebdo, reprise seule après 14:05 (processus 9001 en attente)',
  '20261202070000-9002  quota  TYPO-1 : coquilles  · limite de 5 h, attente arrêtée (aucun processus n\'attend ; reprise prévue 12:30) : reprendre : cadence run --reponse 20261202070000-9002 "reprends"',
  '# vide',
  'aucun run',
  '',
].join('\n')

const NOW = Date.UTC(2026, 11, 2, 9, 0, 0)

test('L996 R1 — parseListe lit chaque run de --liste : id, dépôt de la ligne # qui précède, état (premier mot), lot cité, notes et commits absents', () => {
  const runs = parseListe(LISTE_MINI_BLUE)
  expect(runs.map(r => [r.id, r.repo, r.etat, r.lot])).toEqual([
    ['20261202083140-1503460', 'cadence', 'en-cours', 'L996'],
    ['20261202071502-88213', 'cadence', 'attente', 'L990'],
    ['20261201220011-77120', 'cadence', 'interrompu', 'L985'],
    ['20261202060000-4410', 'cadence', 'porte-rouge', 'L970'],
    ['20261202080500-4420', 'cadence', 'integre', 'L989'],
    ['20261130100000-4000', 'cadence', 'integre', 'L960'],
    ['20261202080000-9001', 'ol-companion', 'quota', 'L44'],
    ['20261202070000-9002', 'ol-companion', 'quota', 'TYPO-1'],
  ])
  const rouge = runs.find(r => r.etat === 'porte-rouge')!
  expect(rouge.titre).toBe("L970 — revue d'exhaustivité")
  expect(rouge.notes).toEqual(['rapport marqué, tour 2', 'commits absents de la cible : 3 — main ; clore en archivant son travail : cadence run --clore 20261202060000-4410'])
  expect(runs.find(r => r.etat === 'interrompu')!.titre).toBe('Lot L985 : banc mini-blue')
})

test('L996 R2 — vivant : en cours, ou en quota avec un processus qui attend ; une attente arrêtée, une question, un interrompu ne vivent pas', () => {
  const live = Object.fromEntries(parseListe(LISTE_MINI_BLUE).map(r => [r.id, r.live]))
  expect(live['20261202083140-1503460']).toBe(true)
  expect(live['20261202080000-9001']).toBe(true)
  expect(live['20261202070000-9002']).toBe(false)
  expect(live['20261202071502-88213']).toBe(false)
  expect(live['20261201220011-77120']).toBe(false)
})

test('L996 R3 — « aucun run », une sortie vide, une ligne étrangère (bannière ssh, erreur) ne font aucun run', () => {
  expect(parseListe('aucun run\n')).toEqual([])
  expect(parseListe('')).toEqual([])
  expect(parseListe('Welcome to Ubuntu\nfatal: not a git repository\n20261202  en-cours  id trop court\n')).toEqual([])
  // une ligne en retrait avant tout run n'est rattachée à rien
  expect(parseListe('    commits absents de la cible : 1\n')).toEqual([])
})

test('L996/t2 — listeOf : « aucun run » (seul, ou par dépôt après # <dépôt>) est une liste vide ; une sortie sans run ni « aucun run » est illisible (null)', () => {
  expect(listeOf('aucun run\n')).toEqual([])
  expect(listeOf('# cadence\naucun run\n# ol\naucun run\n')).toEqual([])
  expect(listeOf(LISTE_MINI_BLUE)).toHaveLength(parseListe(LISTE_MINI_BLUE).length)
  expect(listeOf('')).toBeNull()
  expect(listeOf('Welcome to Ubuntu\nbash: cadence: command not found\n')).toBeNull()
  // « aucun run » dans une phrase n'est pas la ligne de --liste
  expect(listeOf('erreur : aucun run lisible\n')).toBeNull()
})

test('L996 R4 — le début vient de l’id (UTC) ; un id d’une autre forme n’en a pas', () => {
  expect(startOfId('20261202083140-1503460')).toBe(Date.UTC(2026, 11, 2, 8, 31, 40))
  expect(startOfId('joue')).toBeNull()
  expect(parseListe(LISTE_MINI_BLUE)[0]!.since).toBe(Date.UTC(2026, 11, 2, 8, 31, 40))
})

test('L996 R5 — le lot : « Lot X » où qu’il soit, sinon l’id qui ouvre la demande ; un D-12 au milieu ou « HUD 2.0 » n’en sont pas', () => {
  expect(lotOfDemande('Lot L996 (cadence) : un panneau')).toBe('L996')
  expect(lotOfDemande('Correction après revue du lot L12 : …')).toBe('L12')
  expect(lotOfDemande('L687 — HUD 2.0')).toBe('L687')
  expect(lotOfDemande('TYPO-1 : coquilles')).toBe('TYPO-1')
  expect(lotOfDemande('HUD 2.0 (D-1) : la bande')).toBeNull()
  expect(lotOfDemande('voir D-12 et L5')).toBeNull()
})

test('L996 R6 — la clé hud: en bloc : local, machines avec command ou file, valeurs entre guillemets ou nues, commentaires ignorés', () => {
  const yaml = [
    'docs:',
    '  machines: [pas-celle-ci]',
    'hud:',
    '  # le nom de cette machine',
    '  local: Big-Blue   # commentaire',
    '  machines:',
    '    - name: mini-blue',
    `      command: "ssh mini-blue-wsl 'for d in ~/dev/*/; do echo \\"# $(basename $d)\\"; (cd $d && cadence run --liste); done'"`,
    '    - name: portable',
    "      file: '~/partage/runs-portable.txt'",
    '    - name: sans-source',
    '    - command: sans nom',
    'run:',
    '  regenerate: []',
  ].join('\n')
  expect(parseMachinesConfig(yaml)).toEqual({
    local: 'Big-Blue',
    machines: [
      { name: 'mini-blue', command: `ssh mini-blue-wsl 'for d in ~/dev/*/; do echo "# $(basename $d)"; (cd $d && cadence run --liste); done'` },
      { name: 'portable', file: '~/partage/runs-portable.txt' },
    ],
  })
})

test('L996 R7 — la clé hud: en ligne ({ name, command }) : une virgule entre guillemets ne coupe pas ; sans clé hud:, null ; hud: sans machines, liste vide', () => {
  const yaml = 'hud:\n  machines:\n    - { name: pro, command: "cat /tmp/a, /tmp/b" }\n    - { name: \'nas\', file: /srv/etat.txt }\n'
  expect(parseMachinesConfig(yaml)).toEqual({ local: null, machines: [{ name: 'pro', command: 'cat /tmp/a, /tmp/b' }, { name: 'nas', file: '/srv/etat.txt' }] })
  expect(parseMachinesConfig('docs:\n  hud: oui\n')).toBeNull()
  expect(parseMachinesConfig('hud:\n  local: ici\n')).toEqual({ local: 'ici', machines: [] })
})

test('L996 R8 — findConfig prend le cadence.yaml le plus proche qui déclare hud:, en remontant ; aucun : null', async () => {
  const files: Record<string, string> = { '/p/proj/cadence.yaml': 'docs:\n  since: x\n', '/p/cadence.yaml': 'priority: [proj]\nhud:\n  local: Big-Blue\n' }
  const readFile = (path: string) => (path in files ? Promise.resolve(files[path]!) : Promise.reject(new Error('ENOENT')))
  expect(await findConfig(readFile, '/p/proj/src')).toEqual({ path: '/p/cadence.yaml', config: { local: 'Big-Blue', machines: [] } })
  expect(await findConfig(readFile, '/ailleurs/x')).toBeNull()
})

const run = (extra: Partial<MachineRun>): MachineRun => ({ id: 'r', repo: 'cadence', lot: 'L1', etat: 'en-cours', live: false, since: NOW - 60_000, titre: 'Lot L1 : titre', question: null, notes: [], ...extra })

test('L996 R9 — à montrer : les vivants d’abord, puis ceux qui attendent un geste, puis les intégrés de moins de 2 h ; un intégré plus vieux disparaît', () => {
  const runs = [
    run({ id: 'vieux-integre', etat: 'integre', since: NOW - DONE_KEPT_MS - 1 }),
    run({ id: 'integre', etat: 'integre', since: NOW - 30 * 60_000 }),
    run({ id: 'question', etat: 'attente', since: NOW - 3 * 3600_000 }),
    run({ id: 'vivant-vieux', live: true, since: NOW - 30 * 24 * 3600_000 }),
    run({ id: 'vivant', live: true, since: NOW - 60_000 }),
  ]
  expect(runsToShow(runs, NOW).map(r => r.id)).toEqual(['vivant', 'vivant-vieux', 'question', 'integre'])
})

test('L996 R10 — les lignes d’une machine : en-tête (runs vivants, questions, âge de la lecture), puis chaque run avec état, durée et demande', () => {
  const view: MachineView = { name: 'mini-blue', local: false, runs: parseListe(LISTE_MINI_BLUE), agents: [], readAt: NOW - 20_000, error: null }
  const lines = machineLines(view, NOW, 200)
  expect(lines[0]).toEqual({ text: 'mini-blue  ·  2 runs vivants · 1 question  ·  lu il y a 20 s', tone: 'warning', bold: true })
  expect(lines.slice(1).map(l => l.text)).toEqual([
    '  ▶  cadence:L996  en cours  depuis 28 min  un panneau (mod Claude Code, dans le plugin cadence-hud du dépôt, plugins/cadence-hud) qui',
    '  ▶  ol-companion:L44  attend le quota  depuis 1 h 00  export PDF',
    '  ?  cadence:L990  question  lancé il y a 1 h 44  question en attente (texte sur la machine)',
    '  ·  ol-companion:TYPO-1  quota  lancé il y a 2 h 00  TYPO-1 : coquilles',
    '  ·  cadence:L970  porte rouge  lancé il y a 3 h 00  L970 — revue d\'exhaustivité',
    '  ·  cadence:L985  interrompu  lancé il y a 10 h 59  banc mini-blue',
    `  … +1 runs`,
  ])
  expect(lines.length).toBe(1 + RUNS_PER_MACHINE + 1)
  expect(lines[1]!.tone).toBe('claude')
  expect(lines[3]!.tone).toBe('warning')
  expect(lines[5]!.tone).toBe('error')
})

test('L996 R11 — une machine injoignable dit l’erreur, sans compte ; un fichier d’état plus vieux que 10 min est dit périmé', () => {
  const down = machineLines({ name: 'mini-blue', local: false, runs: [], agents: [], readAt: NOW, error: 'injoignable (code 255) : ssh: connect to host mini-blue-wsl port 22: No route to host' }, NOW, 200)
  expect(down.map(l => [l.text, l.tone])).toEqual([
    ['mini-blue  ·  lu il y a 0 s', 'warning'],
    ['  ✗ injoignable (code 255) : ssh: connect to host mini-blue-wsl port 22: No route to host', 'error'],
  ])
  const stale = machineLines({ name: 'portable', local: false, runs: [], agents: [], readAt: NOW - STALE_MS - 60_000, error: null }, NOW, 200)
  expect(stale[0]).toEqual({ text: 'portable  ·  0 run vivant  ·  périmé : lu il y a 11 min', tone: 'warning', bold: true })
  expect(stale[1]!.text).toBe('  aucun run à montrer')
  const fresh = machineLines({ name: 'portable', local: false, runs: [], agents: [], readAt: NOW - STALE_MS + 60_000, error: null }, NOW, 200)
  expect(fresh[0]!.tone).toBe('text')
})

test('L996 R12 — la machine locale : runs du collecteur, la question en attente avec son texte, les agents de la session nommés dans l’en-tête', () => {
  const shown: ShownRun[] = [
    { id: '20261202083140-1503460', repo: '/srv/dev/projets/cadence', lot: 'L996', etat: 'en-cours', role: 'session', debut: '2026-12-02T08:31:40.000Z', titre: 'Lot L996 (cadence) : panneau', vu: '2026-12-02T08:59:00Z' },
    { id: '20261202080000-1', repo: '/srv/dev/projets/ol', lot: 'L7', etat: 'attente', role: null, debut: '2026-12-02T08:00:00.000Z', titre: 'L7 — export', vu: '2026-12-02T08:30:00Z', question: 'Faut-il garder le format A4 ?\nDétail…' },
    { id: '20261202070000-2', repo: '/srv/dev/projets/ol', lot: 'L8', etat: 'porte-rouge', role: null, debut: null, titre: 'L8', vu: '2026-12-02T08:30:00Z', question: 'ignorée hors attente' },
  ]
  const runs = localRuns(shown)
  expect(runs.map(r => [r.repo, r.live, r.question, r.since])).toEqual([
    ['cadence', true, null, Date.UTC(2026, 11, 2, 8, 31, 40)],
    ['ol', false, 'Faut-il garder le format A4 ?\nDétail…', Date.UTC(2026, 11, 2, 8, 0, 0)],
    ['ol', false, null, Date.UTC(2026, 11, 2, 7, 0, 0)],
  ])
  const lines = machineLines({ name: 'Big-Blue', local: true, runs, agents: ['revue', 'sonde'], readAt: null, error: null }, NOW, 200)
  expect(lines.map(l => l.text)).toEqual([
    'Big-Blue (ici)  ·  1 run vivant · 1 question · ⚙ 2 agents : revue, sonde',
    '  ▶  cadence:L996  en cours  depuis 28 min  panneau',
    '  ?  ol:L7  question  lancé il y a 1 h 00  « Faut-il garder le format A4 ? »',
    '  ·  ol:L8  porte rouge  lancé il y a 2 h 00  L8',
  ])
})

test('L996 R13 — une ligne trop longue est coupée à la largeur du panneau', () => {
  const lines = machineLines({ name: 'mini-blue', local: false, runs: parseListe(LISTE_MINI_BLUE), agents: [], readAt: NOW, error: null }, NOW, 40)
  for (const l of lines) expect(l.text.length).toBeLessThanOrEqual(40)
  expect(lines[1]!.text.endsWith('...')).toBe(true)
})
