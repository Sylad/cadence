import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, Timer } from 'claude-code'

import type { EngineSeen, MachinesBoard, MachinesConfig, MachineSource, MachineView } from '../types'
import { withMachines } from './ailleurs'
import { listeOf, localRuns, machineLines, parseMachinesConfig } from './machines'

// L996 : le panneau des machines. Un mod n'a qu'un module de hooks, et un événement sans filtre ne s'y inscrit qu'une fois : register.tsx inscrit le dessin
// du panneau (registerMachines) et son `/hud` appelle toggleMachines pour l'argument `machines`. La machine locale se dessine avec ce que la bande lit déjà toutes les 5 s (runs du collecteur, agents de la session) ;
// les autres sont lues par la commande ou le fichier que déclare la clé `hud.machines` de cadence.yaml, toutes les 30 s panneau ouvert. Revue L1120 :
// panneau fermé, la bande les relit aussi, toutes les 60 s (pollMachines) : ce qui y tourne compte dans « puis-je fermer ? » (ailleurs.ts).

const PANE = 'machines'
const TICK_MS = 5_000
/** Les autres machines sont relues au plus toutes les 30 s (une commande ssh par machine). */
export const REMOTE_MS = 30_000
/** Revue L1120 : panneau fermé, la bande relit les autres machines au plus toutes les 60 s. */
export const BAND_REMOTE_MS = 60_000
const COMMAND_TIMEOUT_MS = 20_000

const board = atom({ plugin: 'cadence-hud', key: 'machinesBoard' } as const, null)
// les atomes que la bande écrit (register.tsx), lus ici sous la même clé
const shownRuns = atom({ plugin: 'cadence-hud', key: 'shownRuns' } as const, [])
const agents = atom({ plugin: 'cadence-hud', key: 'agents' } as const, { running: 0, names: [] })
const now = atom({ plugin: 'cadence-hud', key: 'now' } as const, 0)

function isOpen($: EngineInterface): Promise<boolean> {
  return $.ui.panes().then(
    list => list.some(p => p.id === PANE),
    () => false,
  )
}

const parentOf = (dir: string): string => dir.replace(/\/[^/]*\/?$/, '') || '/'

/** Le cadence.yaml le plus proche du dossier (lui compris, puis ses parents) que `parse` lit (par défaut : qui déclare la clé `hud:`) ; null sans. */
export const findConfig = async <T = MachinesConfig>(
  readFile: (path: string) => Promise<string>,
  cwd: string,
  parse: (text: string) => T | null = parseMachinesConfig as unknown as (text: string) => T | null,
): Promise<{ path: string; config: T } | null> => {
  for (let dir = cwd; ; dir = parentOf(dir)) {
    const path = `${dir === '/' ? '' : dir}/cadence.yaml`
    const config = await readFile(path).then(parse, () => null)
    if (config) return { path, config }
    if (dir === '/' || dir === '') return null
  }
}

export const lastLine = (text: string): string => text.trim().split('\n').pop()?.trim() ?? ''

/** Le message d'une erreur, sans le « Error: » de String(err). */
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** La vue d'une machine dont la sortie (code 0 ou fichier) est lue : ses runs, ou « sortie illisible » quand elle n'est pas celle de `--liste` (listeOf). */
const withListe = (view: MachineView, text: string): MachineView => {
  const runs = listeOf(text)
  return runs ? { ...view, runs } : { ...view, error: `sortie illisible : ${lastLine(text).slice(0, 80) || 'sortie vide'}` }
}

/**
 * Lit une source déclarée dans cadence.yaml : sa commande (`sh -c`, 20 s au plus) ou son fichier (`~/` est le dossier personnel ; la lecture date du fichier, pas de l'appel).
 * Chaque échec a son texte : la commande sortie en erreur (injoignable), celle qui ne rend rien dans le délai (process.run rejette alors, et quand
 * `sh` ne se lance pas), le fichier absent ou illisible. L888 : la section « En fond » du panneau cadence lit ses sources de même.
 */
export async function readSource($: EngineInterface, src: MachineSource, at: number, home: string): Promise<{ text: string; readAt: number } | { error: string; readAt: number | null }> {
  if (src.command) {
    let r: { exitCode: number; stdout: string; stderr: string }
    try {
      r = await $.process.run(['sh', '-c', src.command], { timeoutMs: COMMAND_TIMEOUT_MS })
    } catch (err) {
      return { error: `pas de réponse en ${COMMAND_TIMEOUT_MS / 1000} s (délai dépassé ou commande non lancée) : ${lastLine(messageOf(err)).slice(0, 160)}`, readAt: at }
    }
    if (r.exitCode !== 0) return { error: `injoignable (code ${r.exitCode}) : ${lastLine(r.stderr) || lastLine(r.stdout)}`, readAt: at }
    return { text: r.stdout, readAt: at }
  }
  const path = (src.file ?? '').replace(/^~(?=\/)/, home)
  try {
    const [stat, text] = await Promise.all([$.fs.stat(path), $.fs.read(path)])
    return { text: text as string, readAt: stat.mtimeMs }
  } catch (err) {
    const message = messageOf(err)
    // fs.stat et fs.read rejettent « … failed: ENOENT » pour un chemin absent
    if (/ENOENT/.test(message)) return { error: `fichier absent : ${path}`, readAt: null }
    return { error: `fichier illisible : ${path} (${message.slice(0, 160)})`, readAt: null }
  }
}

/** Lit une autre machine (readSource) : ses runs, ou « sortie illisible » quand la sortie n'est pas celle de `--liste` (listeOf). */
export async function readMachine($: EngineInterface, src: MachineSource, at: number, home: string): Promise<MachineView> {
  const view: MachineView = { name: src.name, local: false, runs: [], agents: [], readAt: at, error: null }
  const read = await readSource($, src, at, home)
  if ('error' in read) return { ...view, readAt: read.readAt, error: read.error }
  return withListe({ ...view, readAt: read.readAt }, read.text)
}

async function hostname($: EngineInterface): Promise<string> {
  const r = await $.process.run(['hostname'], { timeoutMs: 4_000 }).catch(() => undefined)
  return (r?.exitCode === 0 && r.stdout.trim()) || 'cette machine'
}

/**
 * Relit la clé `hud:` et les autres machines, l'une à côté de l'autre. Revue L1120 : à la première lecture, chaque machine est d'abord posée « pas encore
 * lue » (sans heure de lecture) : pendant que ses commandes tournent, la bande ne dit pas « rien ne tourne » d'une machine qu'elle n'a pas lue.
 */
async function readBoard($: EngineInterface, at: number): Promise<MachinesBoard> {
  const cwd = await $.session.cwd()
  const found = await findConfig(path => $.fs.read(path) as Promise<string>, cwd)
  const home = (await $.env.get('HOME')) ?? ''
  const sources = found?.config.machines ?? []
  const local = found?.config.local ?? (await hostname($))
  if (sources.length > 0 && (await read($, board)) === null) {
    const pending = sources.map((src): MachineView => ({ name: src.name, local: false, runs: [], agents: [], readAt: null, error: null }))
    await update($, board, cur => cur ?? { config: found?.path ?? null, local, remote: pending }).catch(() => undefined)
  }
  const remote = await Promise.all(sources.map(src => readMachine($, src, at, home)))
  return { config: found?.path ?? null, local, remote }
}

let timer: Timer | undefined
let busy = false
let readAt = 0

/**
 * Relit les autres machines si la dernière lecture a plus de `every` ms (ou `force`). Une seule lecture à la fois (le panneau et la bande partagent
 * celle-ci) ; revue L1120 : une lecture n'écrit jamais par-dessus une lecture commencée plus tard (une réponse en retard ne l'emporte pas).
 */
async function readNow($: EngineInterface, every: number, force: boolean): Promise<void> {
  const at = await $.clock.now()
  if (busy || (!force && at - readAt < every)) return
  busy = true
  readAt = at
  try {
    const next = await readBoard($, at)
    // le délai d'une commande peut tomber après le déchargement du module : l'écriture est alors refusée, il n'y a plus rien à dire
    await update($, board, cur => (cur && cur.readAt !== undefined && cur.readAt > at ? cur : { ...next, readAt: at })).catch(() => undefined)
  } finally {
    busy = false
  }
}

/** Relit les autres machines (au plus toutes les REMOTE_MS, sauf `force`) tant que le panneau est ouvert ; fermé (par sa croix aussi), le minuteur s'arrête. */
async function refresh($: EngineInterface, force: boolean): Promise<void> {
  if (!(await isOpen($))) {
    timer?.cancel()
    timer = undefined
    return
  }
  await readNow($, REMOTE_MS, force)
}

/**
 * Revue L1120 : appelé à chaque tour de la bande (register.tsx). Panneau fermé, relit les autres machines au plus toutes les BAND_REMOTE_MS (le minuteur
 * du panneau les relit ouvert) : la ligne « puis-je fermer ? » compte ce qui y tourne (ailleurs.ts). Sans clé `hud.machines`, aucune commande.
 */
export async function pollMachines($: EngineInterface): Promise<void> {
  if (await isOpen($)) return
  await readNow($, BAND_REMOTE_MS, false)
}

/** Revue L1120 : le moteur vu par le collecteur (`engine`), mêlé aux autres machines que la bande a lues (withMachines). */
export async function seenWithMachines($: EngineInterface, engine: EngineSeen | null): Promise<EngineSeen | null> {
  const [b, at] = await Promise.all([read($, board), read($, now)])
  return withMachines(engine, b, at)
}

/** `/hud machines` (appelé par le `/hud` de la bande) : ouvre le panneau et lance sa lecture, ou le ferme. Le minuteur ne vit que panneau ouvert. */
export async function toggleMachines($: EngineInterface): Promise<{ text: string }> {
  if (await isOpen($)) {
    await $.ui.close({ id: PANE })
    timer?.cancel()
    timer = undefined
    return { text: 'panneau des machines fermé.' }
  }
  const opened = await $.ui.open({ id: PANE, title: 'Machines' })
  if (!opened.isPlaced) return { text: `panneau des machines non placé : ${opened.reason}` }
  timer?.cancel()
  timer = $.clock.every(TICK_MS, () => void refresh($, false))
  void refresh($, true)
  return { text: 'panneau des machines ouvert (/hud machines pour le fermer).' }
}

/**
 * Les arguments de `/hud` que la bande délègue (une branche de moins dans son hook) : `machines` ouvre ou ferme ce panneau ; `projets`, l'ancien argument
 * (D-1, suite de L716 : la bande ne montre plus l'avancement des projets, il n'y a plus de liste à replier), dit où il est passé. null pour tout autre.
 */
export async function hudArgument($: EngineInterface, arg: string): Promise<{ text: string } | null> {
  if (arg === 'machines') return toggleMachines($)
  if (arg === 'projets') return { text: "l'avancement des projets est dans le panneau des lots, à côté de chaque projet de l'ordre des projets (/hud lots)." }
  return null
}

/** Inscrit le dessin du panneau des machines (appelé par `register`, register.tsx : un mod n'a qu'un module de hooks). */
export function registerMachines(on: On): void {
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const [b, runs, a, at] = await Promise.all([read($, board), read($, shownRuns), read($, agents), read($, now)])
    const { Box, Text } = $.ui.resolve(e)
    const columns = Math.max(20, e.props.bodyColumns)
    const local: MachineView = { name: b?.local ?? 'cette machine', local: true, runs: localRuns(runs), agents: a.names, readAt: null, error: null }
    const lines = [local, ...(b?.remote ?? [])].flatMap(v => [...machineLines(v, at, columns), { text: '', tone: 'text' as const }])
    const foot = b === null ? 'lecture des autres machines…' : b.config ? `machines de ${b.config} (clé hud.machines) · /hud machines pour fermer` : 'aucune clé hud: dans un cadence.yaml du dossier ou de ses parents : cette machine seule · /hud machines pour fermer'
    return (
      <Box flexDirection="column">
        {lines.map((l, i) => (
          <Text key={`m-${i}`} color={l.tone} bold={l.bold} wrap="truncate-end">
            {l.text || ' '}
          </Text>
        ))}
        <Text key="foot" dimColor wrap="truncate-end">
          {foot}
        </Text>
      </Box>
    )
  })
}
