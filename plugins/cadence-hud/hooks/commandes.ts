import type { CommandInfo } from '../types'

// La durée de vie des commandes d'arrière-plan et des Monitor (L1193), sortie de format.ts (borne de lignes) ; format.ts la réexporte.

/** Une commande sans fin vue depuis cette durée n'est plus comptée « en cours » : son avis de fin s'est sans doute perdu. */
export const STALE_COMMAND_MS = 60 * 60_000

/** L1193 : un Monitor à délai passé son expiration de plus que cette marge sans fin vue : son avis « [Monitor expired …] » s'est perdu. */
export const MONITOR_GRACE_MS = 60_000

/**
 * L1193 : ce qu'un appel Monitor dit de sa durée de vie, pour sa fiche : `persistent` (l'appel ou son résultat le dit : il vit jusqu'à sa fin vue),
 * sinon `until`, l'heure d'expiration (`timeoutMs` du résultat, à défaut `timeout_ms` de l'appel). Rien pour un autre outil ou un délai illisible.
 */
export const monitorLife = (tool: string, input: unknown, result: unknown, since: number): Pick<CommandInfo, 'persistent' | 'until'> => {
  if (tool !== 'Monitor') return {}
  const field = (o: unknown, key: string): unknown => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[key] : undefined)
  if (field(input, 'persistent') === true || field(result, 'persistent') === true) return { persistent: true }
  const timeout = [field(result, 'timeoutMs'), field(input, 'timeout_ms')].find((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0)
  return timeout === undefined ? {} : { until: since + timeout }
}

/**
 * Revue L1193 (17-12, défaut 2) : un Monitor persistant sans signe de vie (ni sa naissance, ni un de ses événements) depuis cette durée est « sans fin
 * vue » : son avis de fin s'est peut-être perdu (le « 3 cmd » du 08-10), la bande ne doit pas garder « 1 moniteur » jusqu'au redémarrage de la session.
 * Un moniteur qui parle (un événement par passage du moteur, par exemple) reste en cours aussi longtemps qu'il parle.
 * 2e revue du 17-12 (défaut 2) : il vit peut-être encore (la lecture d'un journal calme) : il ne donne pas non plus la ligne verte (`muteMonitors`).
 */
export const PERSISTENT_SILENCE_MS = 6 * 3600_000

/** Un Monitor persistant muet depuis `PERSISTENT_SILENCE_MS` (`seen`, sinon `since`). */
export const isMute = (c: CommandInfo | undefined, now: number): boolean =>
  c?.persistent === true && now - Math.max(c.since, c.seen ?? c.since) >= PERSISTENT_SILENCE_MS

/**
 * 2e revue L1193 (17-12, défaut 2) : parmi les commandes comptées, les Monitor persistants muets depuis `PERSISTENT_SILENCE_MS`. On ne les sait ni
 * vivants ni finis : ils ne sont pas comptés en cours (« 1 moniteur »), et la bande ne dit pas « rien ne tourne » tant qu'ils sont là (`closeLine`).
 */
export const muteMonitors = (ids: readonly string[], info: Readonly<Record<string, CommandInfo>>, now: number): string[] =>
  ids.filter(i => isMute(info[i], now))

/**
 * Sépare les commandes comptées en cours de celles sans fin vue : sans fiche (ni âge ni nom : on ne sait pas depuis quand elle tourne, elle ne doit
 * pas rester « en cours » pour toujours), ou depuis `STALE_COMMAND_MS`. L1193 : un Monitor persistant reste en cours jusqu'à sa fin vue (il est fait
 * pour durer plus d'une heure : le 16-12, un moniteur vivait sous « rien ne tourne ») tant qu'il a donné signe de vie depuis moins de
 * `PERSISTENT_SILENCE_MS` (`seen`, sinon `since`) ; un Monitor à délai, jusqu'à son expiration et `MONITOR_GRACE_MS`.
 */
export const splitCommands = (
  ids: readonly string[],
  info: Readonly<Record<string, CommandInfo>>,
  now: number,
): { live: string[]; stale: string[] } => {
  const isStale = (i: string): boolean => {
    const c = info[i]
    if (c === undefined) return true
    if (c.persistent === true) return isMute(c, now)
    if (typeof c.until === 'number') return now >= c.until + MONITOR_GRACE_MS
    return now - c.since >= STALE_COMMAND_MS
  }
  const stale = ids.filter(isStale)
  return { live: ids.filter(i => !stale.includes(i)), stale }
}
