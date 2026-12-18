import type { CommandInfo, EngineSeen, LiveRun, ShownRun } from '../types'
import { closeLine, commandLabel, isRunLive, liveKinds, monitorLife, muteMonitors, notifiedLife, splitCommands, withSeen } from './format'
import type { Running } from './format'

// L1193 : ce que la ligne « puis-je fermer ? » compte, pris à toute la bande : runs du registre, moteur de lots, moniteurs.

/**
 * L1193 : les runs de cadence run vivants de cette machine, un par id : ceux que compte la ligne des créneaux (`runs` du collecteur, le registre) ET ceux
 * que la bande affiche vivants (`shownRuns` tenus par un processus). Le 16-12 à 17 h 42, « runs cadence run : 2 » surmontait « ✓ rien ne tourne » : la
 * ligne ne comptait que les seconds. Compter l'union, c'est ne jamais dire moins que la ligne des créneaux.
 */
export const liveRunIds = (registered: readonly Pick<LiveRun, 'id'>[], shown: readonly Pick<ShownRun, 'id' | 'role'>[]): string[] =>
  [...new Set([...registered.map(r => r.id), ...shown.filter(isRunLive).map(r => r.id)])]

/**
 * L1193 : un run que le registre dit vivant l'est aussi pour la bande, même quand son état affiché n'a pas de rôle (verrou sans rôle) : il n'a pas sa place
 * dans l'historique « ne tourne plus » pendant que la ligne des créneaux le compte.
 */
export const withRegisteredLive = <R extends Pick<ShownRun, 'id' | 'role'>>(shown: readonly R[], registered: readonly Pick<LiveRun, 'id'>[]): R[] => {
  const ids = new Set(registered.map(r => r.id))
  return shown.map(r => (r.role === null && ids.has(r.id) ? { ...r, role: 'session' } : r))
}

/** L1193 : la fiche d'une commande d'arrière-plan qui naît : son outil, son nom, son début et, pour un Monitor, sa durée de vie (`monitorLife`). */
export const commandRecord = (tool: string, input: unknown, result: unknown, since: number): CommandInfo => ({
  tool,
  label: commandLabel(tool, input),
  since,
  ...monitorLife(tool, input, result, since),
})

/** L1193 : le moteur a-t-il quelque chose à montrer (des runs, des revues, sa boucle ou son passage, un état illisible ; revue L1120 : une machine non lue) ? */
export const engineShows = (engine: EngineSeen | null): boolean =>
  engine !== null && (engine.runs.length > 0 || engine.revues > 0 || engine.actif || engine.illisible || (engine.nonLues?.length ?? 0) > 0)

/** L1193 : ni run du registre, ni commande en cours, ni moteur à montrer : la bande peut se taire (si rien d'autre ne se voit). */
export const nothingLive = (runs: readonly unknown[], cmds: readonly string[], engine: EngineSeen | null): boolean =>
  runs.length === 0 && cmds.length === 0 && !engineShows(engine)

/**
 * L1193 : la ligne « puis-je fermer ? » de la bande. Ses runs sont ceux de la ligne des créneaux ET ceux affichés vivants (`liveRunIds` : jamais moins que
 * « runs cadence run : N ») ; ses commandes, les Bash d'arrière-plan en cours, ses moniteurs, les Monitor en cours ; les commandes sans fin vue à part,
 * et parmi elles les Monitor persistants muets (2e revue : on ne les sait ni vivants ni finis, ils ne donnent pas la ligne verte).
 */
export const verdictOf = (
  seen: Omit<Running, 'runs' | 'commands' | 'monitors' | 'mute'>,
  live: { registered: readonly LiveRun[]; shown: readonly ShownRun[]; cmds: readonly string[]; info: Readonly<Record<string, CommandInfo>>; at: number },
): { text: string; live: boolean } => {
  const { live: liveCmds, stale } = splitCommands(live.cmds, live.info, live.at)
  const kinds = liveKinds(liveCmds, live.info)
  // 2e revue L1193 : les moniteurs persistants muets, parmi les commandes sans fin vue, retiennent la ligne verte
  const mute = muteMonitors(stale, live.info, live.at).length
  return closeLine({ ...seen, runs: liveRunIds(live.registered, live.shown).length, ...kinds, mute }, stale.length, live.at)
}

/** Les fiches des commandes d'arrière-plan, par identifiant. */
export type Infos = Record<string, CommandInfo>

/**
 * Revue L1193 (17-12, défaut 2) : note le signe de vie d'une commande quand la notification est un événement (pas une fin) : `seen` de sa fiche, à
 * l'heure lue. Sans horloge, ou pour un prompt tapé, rien n'est écrit ; une fiche absente n'est pas créée (`withSeen`). Rend l'id noté, sinon null.
 */
export const signOfLife = async (
  origin: { kind?: string } | undefined,
  text: string,
  clock: () => Promise<number>,
  write: (f: (cur: Infos) => Infos) => Promise<unknown>,
): Promise<string | null> => {
  const life = notifiedLife(origin, text)
  if (life === null) return null
  const at = await clock().catch(() => undefined)
  if (at === undefined) return null
  await write(cur => withSeen(cur, life, at))
  return life
}
