import type { ThemeKey } from 'claude-code'

import type { CommandInfo, EngineSeen, LeadHold, LiveRun, ModelsSummary, ShownRun } from '../types'
import { isMute, PERSISTENT_SILENCE_MS, splitCommands } from './commandes'
import { capNote, engineSlotsLine } from './places-moteur'

export { MONITOR_GRACE_MS, monitorLife, muteMonitors, PERSISTENT_SILENCE_MS, splitCommands, STALE_COMMAND_MS } from './commandes'

/** Couleur d'un taux d'occupation (contexte, fenêtre, budget) : vert, puis orange, puis rouge. */
export const colorOfPercent = (percent: number | undefined, warn = 60, bad = 85): ThemeKey =>
  percent === undefined ? 'subtle' : percent >= bad ? 'error' : percent >= warn ? 'warning' : 'success'

/** 1234 → "1k", 85 300 → "85k", 1 000 000 → "1M". */
export const k = (n: number | undefined): string => {
  if (n === undefined || !Number.isFinite(n)) return '-'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`
  return String(n)
}

/** Une barre de `cells` cases, pleine à `percent`. */
export const bar = (percent: number | undefined, cells = 10): string => {
  const full = percent === undefined ? 0 : Math.max(0, Math.min(cells, Math.round((percent / 100) * cells)))
  return '▰'.repeat(full) + '▱'.repeat(cells - full)
}

/** Durée courte : 42 s, 3 min, 1 h 05, puis en jours dès 24 h : 6 j 15 h, 3 j. */
export const duration = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ${String(m % 60).padStart(2, '0')}`
  const d = Math.floor(h / 24)
  return h % 24 === 0 ? `${d} j` : `${d} j ${h % 24} h`
}


/** Temps avant une date ISO ("↻ 2 h 10"), ou vide si inconnue ou passée. */
export const untilReset = (iso: string | undefined, now: number): string => {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (!Number.isFinite(t) || t <= now) return ''
  return `↻ ${duration(t - now)}`
}

export const limitLabel = (kind: string): string =>
  kind === 'five_hour' ? '5h' : kind === 'seven_day' ? '7j' : kind === 'spend_limit' ? 'EUR' : kind

/** Couleur d'un lot orchestré selon son statut. */
export const colorOfLot = (status: string): ThemeKey => {
  switch (status) {
    case 'ready':
      return 'success'
    case 'failed':
    case 'handed-back':
      return 'error'
    case 'question':
    case 'suspended':
      return 'warning'
    case 'queued':
      return 'subtle'
    default:
      return 'claude'
  }
}

const STATUS_FR: Record<string, string> = {
  queued: 'en attente',
  implementing: 'implémente',
  reviewing: 'relit',
  fixing: 'corrige',
  question: 'QUESTION',
  ready: 'prêt',
  'handed-back': 'rendu',
  failed: 'échec',
  suspended: 'suspendu',
}

export const lotStatusFr = (status: string): string => STATUS_FR[status] ?? status

/** "il y a 12 min" depuis une date ISO, ou vide si inconnue. */
export const ago = (iso: string | undefined, now: number): string => {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  return `il y a ${duration(Math.max(0, now - t))}`
}

/** Tronque à `width` caractères, avec trois points ASCII (« … » est de largeur ambiguë, que cells() ne couvre pas). */
export const fit = (text: string, width: number): string =>
  width <= 2 ? '' : text.length <= width ? text : `${text.slice(0, Math.max(0, width - 3))}...`

/** Le nom court d'un identifiant de modèle : `claude-fable-5-1` → `fable`, `claude-sonnet-5-5` → `sonnet`, autre → l'identifiant. */
export const shortModel = (id: string): string => {
  const m = /^(?:[a-z0-9]+\.)?(?:anthropic\.)?claude-([a-z]+)/i.exec(id)
  return m ? m[1]!.toLowerCase() : id
}

/** "fable 410k sonnet 85k", du plus cher au moins cher (le coût ordonne, il ne s'affiche pas) ; vide sans modèle. */
export const modelsText = (models: ModelsSummary): string =>
  Object.entries(models.byModel)
    .sort(([, a], [, b]) => b.usd - a.usd || b.tokens - a.tokens)
    .map(([name, m]) => `${name} ${k(m.tokens)}`)
    .join(' ')

/** Un tour fini attribue ses tokens au modèle `name` et la part du coût de session apparue depuis le dernier tour :
 *  `total` est le coût courant de /cost (undefined quand il n'a pu être lu) ; un total absent, inchangé ou plus bas
 *  ne répartit rien, jamais de part négative, et la somme des parts reste égale au dernier total vu. */
export const attributeTurn = (m: ModelsSummary, name: string, tokens: number, total: number | undefined): ModelsSummary => {
  const seen = total !== undefined && total > m.usdSeen ? total : m.usdSeen
  const usd = seen - m.usdSeen
  const before = m.byModel[name] ?? { tokens: 0, usd: 0 }
  return { byModel: { ...m.byModel, [name]: { tokens: before.tokens + tokens, usd: before.usd + usd } }, usdSeen: seen }
}

/** Largeur des caractères de largeur ambiguë d'après `CADENCE_HUD_AMBIGUOUS` (le module n'a pas de `process` : la valeur vient de `$.env`) : 1 ou 2, et 2 (le pire cas) sans variable ni valeur valide. */
export const parseAmbiguous = (value: string | undefined): 1 | 2 => (value?.trim() === '1' ? 1 : 2)

/**
 * Largeur en cellules terminal (la première ligne de la bande n'emploie que de l'ASCII et ces symboles) : les caractères de largeur ambiguë (formes géométriques ▰▱, symboles ⚙,
 * traits │, flèches ↻) comptent pour `ambiguous` (2 par défaut : le pire cas, comme dans un terminal réglé en
 * ambiguous-width=2), et les caractères larges (CJK, emoji) toujours pour 2. Au défaut, un terminal en largeur 1 n'affiche jamais plus que ce que la mesure a prévu.
 */
export const cells = (text: string, ambiguous: 1 | 2 = 2): number => {
  let n = 0
  for (const ch of text) {
    const c = ch.codePointAt(0)!
    const isAmbiguous =
      (c >= 0x2190 && c <= 0x21ff) || // flèches
      (c >= 0x2500 && c <= 0x27bf) // traits, blocs, formes géométriques, symboles, dingbats
    const isWide =
      (c >= 0x1100 && c <= 0x115f) ||
      (c >= 0x2e80 && c <= 0xa4cf) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe30 && c <= 0xfe6f) ||
      (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) ||
      c >= 0x1f300
    n += isWide ? 2 : isAmbiguous ? ambiguous : 1
  }
  return n
}

/** Rang de reprise des heures de remise à zéro : après le coût (`drop` 3), avant les modèles (`drop` 4). */
export const RESET_BACK = 3.5

/**
 * Garde les segments d'une ligne qui tiennent dans `width` cellules : tant que la somme des textes dépasse, le
 * segment au `drop` le plus haut tombe (0 = ne tombe jamais). Puis, une fois le compte bon, les segments tombés
 * qui tiendraient dans la place restante reviennent, du plus utile au moins utile (`back` le plus bas, `drop` à défaut) : un gros
 * segment tombé ne prive pas la ligne des petits qui entrent. Un segment qui `requires` la clé d'un autre ne
 * revient que si celui-là est gardé. Les textes sont mesurés par `cells` avec la même largeur ambiguë. Rend les segments gardés, dans leur ordre.
 */
export const fitSegments = <S extends { key?: string; text: string; drop: number; back?: number; requires?: string }>(
  segments: readonly S[],
  width: number,
  ambiguous: 1 | 2 = 2,
): S[] => {
  const kept = new Set(segments)
  const length = () => [...kept].reduce((n, s) => n + cells(s.text, ambiguous), 0)
  while (length() > width) {
    let idx: S | undefined
    for (const s of segments) if (kept.has(s) && s.drop > 0 && (!idx || s.drop > idx.drop)) idx = s
    if (!idx) break
    kept.delete(idx)
  }
  let free = width - length()
  const dropped = segments.filter(s => !kept.has(s)).sort((a, b) => (a.back ?? a.drop) - (b.back ?? b.drop))
  for (const s of dropped) {
    const needed = cells(s.text, ambiguous)
    const parent = s.requires === undefined || segments.some(o => kept.has(o) && o.key === s.requires)
    if (parent && needed <= free) {
      kept.add(s)
      free -= needed
    }
  }
  return segments.filter(s => kept.has(s))
}

/**
 * L'identifiant de la tâche d'arrière-plan qu'un appel d'outil vient de lancer, ou null : `backgroundTaskId` d'un
 * Bash (`run_in_background`, Ctrl+B ou délai dépassé), `taskId` d'un Monitor. Une commande qui meurt avec la réponse
 * finale de son appelant (`backgroundEndsWithFinalResponse`) ne notifiera jamais sa fin : on ne la compte pas.
 */
export const startedCommand = (tool: string, result: unknown): string | null => {
  if (typeof result !== 'object' || result === null) return null
  const r = result as Record<string, unknown>
  if (tool === 'Bash') return typeof r.backgroundTaskId === 'string' && !r.backgroundEndsWithFinalResponse ? r.backgroundTaskId : null
  if (tool === 'Monitor') return typeof r.taskId === 'string' ? r.taskId : null
  return null
}

/** L'identifiant de la tâche dont une notification annonce la fin (`completed`, `failed`, `killed`), ou l'expiration
 *  d'un Monitor (« [Monitor expired after … ] » : un événement sans statut, la tâche est finie quand même), sinon null. */
export const endedTask = (text: string): string | null => {
  const id = /<task-id>([^<\s]+)<\/task-id>/.exec(text)?.[1]
  if (!id) return null
  const status = /<status>\s*([a-z_]+)\s*<\/status>/.exec(text)?.[1]
  if (status === 'completed' || status === 'failed' || status === 'killed') return id
  return !status && /\[Monitor expired\b/.test(text) ? id : null
}

/** Retire une tâche finie et celles qu'elle possédait : une commande lancée par un sous-agent finit avec lui, sa
 *  propre notification de fin revient au sous-agent, jamais à la session (vu 08-10 : « 3 cmd » après la fin de tout). */
export const endedCommands = (ids: readonly string[], owners: Readonly<Record<string, string>>, ended: string): string[] =>
  ids.filter(i => i !== ended && owners[i] !== ended)

/** Une table (propriétaires, fiches) privée des identifiants retirés, et d'eux seuls : une entrée inscrite pour une
 *  commande qui naît (pas encore comptée) n'est pas à retirer parce qu'elle n'est pas encore dans la liste. */
export const withoutIds = <T>(table: Readonly<Record<string, T>>, removed: readonly string[]): Record<string, T> =>
  Object.fromEntries(Object.entries(table).filter(([id]) => !removed.includes(id)))

/** L'identifiant de la tâche qu'un TaskStop réussi vient d'arrêter : `task_id` du résultat, à défaut `task_id` ou
 *  `shell_id` de l'appel lui-même (un résultat qui ne nomme pas la tâche ne doit pas la laisser dans le compte), sinon null. */
export const stoppedTask = (tool: string, result: unknown, input?: unknown): string | null => {
  if (tool !== 'TaskStop') return null
  const pick = (o: unknown, ...keys: string[]): string | null => {
    if (typeof o !== 'object' || o === null) return null
    for (const key of keys) {
      const v = (o as Record<string, unknown>)[key]
      if (typeof v === 'string') return v
    }
    return null
  }
  return pick(result, 'task_id') ?? pick(input, 'task_id', 'shell_id')
}

/** Comme `endedTask`, mais seulement pour un message d'origine `task-notification` : un prompt tapé ne termine rien. */
export const notifiedEnd = (origin: { kind?: string } | undefined, text: string): string | null =>
  origin?.kind === 'task-notification' ? endedTask(text) : null

/**
 * Revue L1193 (17-12, défaut 2) : la tâche nommée par une notification d'origine `task-notification` qui n'en annonce pas la fin (un événement d'un
 * Monitor) : un signe de vie ; null pour un prompt tapé, une fin, ou une notification sans `<task-id>`.
 */
export const notifiedLife = (origin: { kind?: string } | undefined, text: string): string | null => {
  if (origin?.kind !== 'task-notification' || endedTask(text) !== null) return null
  return /<task-id>([^<\s]+)<\/task-id>/.exec(text)?.[1] ?? null
}

/** Revue L1193 : la fiche d'une commande qui vient de donner signe de vie à `at` ; les fiches sans cette commande ne changent pas (rien n'est créé). */
export const withSeen = (info: Readonly<Record<string, CommandInfo>>, id: string, at: number): Record<string, CommandInfo> => {
  const c = info[id]
  return c === undefined ? { ...info } : { ...info, [id]: { ...c, seen: Math.max(at, c.seen ?? at) } }
}

/** Ajoute ou retire une tâche de la liste des commandes en cours, sans doublon. */
export const trackCommand = (ids: readonly string[], id: string, isRunning: boolean): string[] =>
  isRunning ? (ids.includes(id) ? [...ids] : [...ids, id]) : ids.filter(i => i !== id)

/** Le nom d'une commande d'arrière-plan sur une ligne : sa description, sinon sa commande, 50 caractères au plus. */
export const commandLabel = (_tool: string, input: unknown): string => {
  if (typeof input !== 'object' || input === null) return ''
  const i = input as Record<string, unknown>
  const text = [i.description, i.command].find((v): v is string => typeof v === 'string' && v.trim() !== '') ?? ''
  return fit(text.replace(/\s+/g, ' ').trim(), 50)
}

/** L1193 : les commandes en cours séparées en Bash d'arrière-plan et moniteurs (Monitor), pour la ligne « puis-je fermer ? ». */
export const liveKinds = (live: readonly string[], info: Readonly<Record<string, CommandInfo>>): { commands: number; monitors: number } => {
  const monitors = live.filter(i => info[i]?.tool === 'Monitor').length
  return { commands: live.length - monitors, monitors }
}

/** La table de ce que `/hud cmd` répond : chaque commande comptée, son outil, son origine, son âge et son nom. */
export const commandsText = (
  ids: readonly string[],
  info: Readonly<Record<string, CommandInfo>>,
  owners: Readonly<Record<string, string>>,
  now: number,
): string => {
  if (ids.length === 0) return "Aucune commande d'arrière-plan comptée."
  const { stale } = splitCommands(ids, info, now)
  const head =
    `${ids.length} commande${ids.length > 1 ? 's' : ''} comptée${ids.length > 1 ? 's' : ''}` +
    (stale.length > 0 ? `, ${stale.length} sans fin vue (plus d'une heure, moniteur passé son délai, ou sans fiche : non comptée en cours)` : '') +
    ' :'
  const idWidth = Math.max(...ids.map(i => i.length))
  const rows = ids.map(id => {
    const c = info[id]
    const origin = owners[id] ? `agent ${owners[id]}` : 'session'
    const age = c ? duration(now - c.since) : '-'
    const mute = isMute(c, now) ? `(sans fin vue : persistant muet depuis plus de ${PERSISTENT_SILENCE_MS / 3600_000} h, peut-être vivant)` : '(sans fin vue)'
    const label = [c?.label, stale.includes(id) ? mute : ''].filter(Boolean).join('  ')
    return `  ${id.padEnd(idWidth)}  ${(c?.tool ?? '?').padEnd(7)}  ${origin.padEnd(10)}  ${age.padEnd(8)} ${label}`.trimEnd()
  })
  return [head, ...rows].join('\n')
}

/** Les sous-agents propriétaires de commandes qui ne tournent plus (statut terminé, ou absents de la liste) : leurs commandes finissent avec eux. */
export const endedOwners = (owners: Readonly<Record<string, string>>, agents: readonly { id: string; status: string }[]): string[] => {
  const status = new Map(agents.map(a => [a.id, a.status]))
  const gone = (id: string) => {
    const s = status.get(id)
    return s === undefined || s === 'completed' || s === 'failed' || s === 'killed'
  }
  return [...new Set(Object.values(owners))].filter(gone)
}

// ── L149 : avancement des plans par projet (D-1, suite de L716 : dessiné dans l'ordre des projets du panneau seulement) ──────────────────────────────────────────────────────────────────

/** Le tableau des projets est relu au plus toutes les minutes (et à chaque transition de vague). */
export const TOUR_REFRESH_MS = 60_000

/** Dix cases : pleines pour la part de lots faits ; dès le premier lot fait une case est pleine, tant qu'un reste est à faire la dernière reste vide. */
export const progressBar = (done: number, total: number, cellCount = 10): string => {
  if (total <= 0 || done <= 0) return '▯'.repeat(cellCount)
  const full = Math.max(1, Math.min(done >= total ? cellCount : cellCount - 1, Math.round((done / total) * cellCount)))
  return '▮'.repeat(full) + '▯'.repeat(cellCount - full)
}

/** Couleur de la barre d'un projet selon sa part de lots faits : rouge sous 33 %, orange sous 66 %, vert au-delà (seuils propres à la barre : ceux de la consommation sont 60/85, aucun ne dérive de l'autre) ; gris sans lot. */
export const colorOfDone = (done: number, total: number): ThemeKey =>
  total <= 0 ? 'subtle' : (done / total) * 100 < 33 ? 'error' : (done / total) * 100 < 66 ? 'warning' : 'success'

/** Vrai quand le tableau doit être relu : jamais lu, vague passée à une autre étape, ou une minute écoulée. */
export const tourDue = (lastSignature: string | undefined, lastAt: number, signature: string, now: number): boolean =>
  lastSignature === undefined || signature !== lastSignature || now - lastAt >= TOUR_REFRESH_MS

/**
 * Lit la sortie du résolveur de dossier de lancement : le cwd lui-même ou l'un de ses ancêtres ; toute autre sortie
 * (vide, illisible, hors de l'arborescence) vaut le cwd, jamais un dossier étranger à la session.
 */
export const launchFolder = (stdout: string, cwd: string): string => {
  const found = stdout.trim().replace(/(.)\/+$/, '$1')
  return found === cwd || (found.startsWith('/') && cwd.startsWith(found === '/' ? '/' : `${found}/`)) ? found : cwd
}

/** Vrai quand `cwd` est le dossier de lancement ou l'un de ses descendants (un cd dans un sous-projet). */
export const isInside = (cwd: string, folder: string): boolean => cwd === folder || cwd.startsWith(folder === '/' ? '/' : `${folder}/`)

// ── L276 : sessions du lead et créneaux libres ──────────────────────────────────────────────────────────────

/** Les sessions du lead dont l'échéance n'est pas passée à `now` (à l'échéance exacte, elle ne compte plus : comme `cadence lead hold`). */
export const liveHolds = (holds: readonly LeadHold[], now: number): LeadHold[] => holds.filter(h => Date.parse(h.expires) > now)

/** Les sessions du lead dont le TTL est échu à `now` (à l'échéance exacte, déjà) : rien ne les arrête, la bande les signale (L278). */
export const expiredHolds = (holds: readonly LeadHold[], now: number): LeadHold[] => holds.filter(h => Date.parse(h.expires) <= now)

/**
 * Les créneaux que le lead peut encore donner : le plafond moins les sessions en cours, sessions du lead et runs vivants de `cadence run` (`outside`, L710), jamais
 * moins de zéro. C'est la formule du registre (`freeSlots` de src/registre/registry.ts, dite en mots dans docs/concepts.md, « Slots and holds »), réécrite ici parce
 * que la bande ne dépend pas de la CLI ; test/creneaux-libres-contrat-l598.test.ts les joue sur le même registre. Modifier l'une, c'est modifier l'autre.
 * L855 (retrait des vagues R6) : les vagues n'y comptent plus (le collecteur ne lit plus `waves/`), comme dans le registre depuis L853.
 */
export const freeSlots = (cap: number, outside: number): number => Math.max(0, cap - outside)

/**
 * « runs cadence run : 1 · sessions du lead : 1 · créneaux libres : 1 sur 3 » (sans segment à zéro) ; null sans session du lead ni run (L710) : rien à dire.
 * Les runs ne sont plus nommés ici (L687) : chacun a sa ligne au-dessus (runRows), la ligne ne les répète pas. L855 : plus de lots de vague « en porte ».
 * L1329 : un moteur de lots vit (`seen`) : ses places par machine à la place des créneaux de cette seule machine (vécu 31-12 : « 2 sur 5 » pour 7 runs).
 */
export const slotsLine = (holds: readonly LeadHold[], cap: number, runs: readonly LiveRun[] = [], setting = cap, seen?: EngineSeen | null): string | null => {
  const places = engineSlotsLine(seen, runs.length, holds.length)
  if (places || (holds.length === 0 && runs.length === 0)) return places
  const run = runs.length > 0 ? `runs cadence run : ${runs.length} · ` : '', lead = holds.length > 0 ? `sessions du lead : ${holds.length} · ` : ''
  return `${run}${lead}créneaux libres : ${freeSlots(cap, holds.length + runs.length)} sur ${cap}${capNote(cap, setting, seen)}`
}

/** « correctif-L12  depuis 4 min · reste 56 min » : l'étiquette, l'âge (omis si la date est illisible) et le TTL restant. */
export const holdText = (hold: LeadHold, now: number): string => {
  const since = Date.parse(hold.since)
  const age = Number.isFinite(since) ? `depuis ${duration(now - since)} · ` : ''
  return `${hold.label}  ${age}reste ${duration(Date.parse(hold.expires) - now)}`
}

/** « ⚠ session du lead échue : correctif-B28  depuis 5 h 00 · échue depuis 2 h 00 » : l'étiquette, l'âge (omis si la date est illisible) et le temps passé depuis l'échéance. */
export const expiredHoldText = (hold: LeadHold, now: number): string => {
  const since = Date.parse(hold.since)
  const age = Number.isFinite(since) ? `depuis ${duration(now - since)} · ` : ''
  return `⚠ session du lead échue : ${hold.label}  ${age}échue depuis ${duration(now - Date.parse(hold.expires))}`
}

/** `word` est cité dans `label` comme un mot entier (le `cites` de src/registre/registry.ts) : « run-L32 » cite L32, « L320 » non. */
const cites = (label: string, word: string): boolean =>
  word !== '' && new RegExp(`(^|[^A-Za-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9])`).test(label)

/**
 * L802 (D-30) : une session du lead échue tourne-t-elle encore ? Un hold ne porte aucun processus ; la bande ne peut le dire vivant que s'il nomme
 * ce qu'elle voit vivre : un sous-agent de cette session qui travaille (même nom, ou nom qui cite l'étiquette) ou un run vivant (son id ou son lot cité).
 */
export const holdAlive = (hold: LeadHold, agentNames: readonly string[], runs: readonly Pick<ShownRun, 'id' | 'repo' | 'lot' | 'lots' | 'role'>[]): boolean =>
  agentNames.some(n => n === hold.label || cites(n, hold.label)) ||
  runs.some(r => isRunLive(r) && (cites(hold.label, r.id) || (r.lot !== null && cites(hold.label, r.lot)) || nommePassager(hold.label, r)))

/**
 * L1346 : un passager ne tient la réservation que si elle nomme aussi le dépôt du run, ou finit par le lot sans « projet: » :
 * « revue-L304-autre » et « autre:L304 » sont le L304 d'un autre projet.
 */
const nommePassager = (label: string, r: Pick<ShownRun, 'repo' | 'lot' | 'lots'>): boolean => {
  const depot = r.repo.split('/').filter(Boolean).pop() ?? ''
  return (r.lots ?? []).some(l => l !== r.lot && cites(label, l) && (cites(label, depot) || (label.endsWith(l) && !label.includes(':'))))
}

/**
 * Une session du lead échue que rien de vivant ne porte (L802, D-30) : ce n'est plus du travail, c'est une réservation oubliée. Grise, sous l'historique :
 * « réservation échue, rien ne tourne : ux-L32  échue depuis 2 h 00 · cadence lead release ux-L32 ».
 */
export const staleHoldText = (hold: LeadHold, now: number): string =>
  `réservation échue, rien ne tourne : ${hold.label}  échue depuis ${duration(now - Date.parse(hold.expires))} · cadence lead release ${hold.label}`

// ── L687 (D-1) : les runs de cadence run et leur état ──────────────────────────────────────────────────────────────

/** Les mots de l'état d'un run, ceux de `cadence run --liste` dits en français de la bande. */
const RUN_STATE_FR: Record<string, string> = {
  'en-cours': 'en cours',
  interrompu: 'interrompu',
  attente: 'question',
  quota: 'quota',
  'sans-commit': 'sans commit',
  echec: 'échec',
  conflit: 'conflit',
  'porte-rouge': 'porte rouge',
  'sans-porte': 'sans porte',
  'refus-integration': 'intégration refusée',
  integre: 'intégré',
}

/** L888 : l'état d'un run en mots (« porte rouge », « intégré ») ; un état inconnu tel quel. */
export const runStateFr = (etat: string): string => RUN_STATE_FR[etat] ?? etat

/** Couleur de l'état d'un run : il joue (accent), il est intégré (vert), il attend un geste (orange) ou il a échoué (rouge). */
export const colorOfRun = (run: Pick<ShownRun, 'etat'>): ThemeKey => {
  switch (run.etat) {
    case 'en-cours':
      return 'claude'
    case 'integre':
      return 'success'
    case 'attente':
    case 'quota':
    case 'interrompu':
    case 'sans-porte':
      return 'warning'
    default:
      return 'error'
  }
}

/** L1346 : les lots d'une fournée lus dans un état (porteur en premier) ; rien pour un run d'un seul lot ou une liste mal formée. */
export const lotsOf = (v: unknown): { lots?: string[] } => {
  const lots = Array.isArray(v) ? v.filter((l): l is string => typeof l === 'string' && l !== '') : []
  return lots.length > 1 ? { lots } : {}
}

/** Le lot d'un run, « L1 + 2 » pour une fournée ; null sans lot. */
export const lotLabel = (run: { lot?: string | null; lots?: string[] }): string | null =>
  run.lot ? `${run.lot}${run.lots ? ` + ${run.lots.length - 1}` : ''}` : null

/** Le run est-il tenu par un processus vivant (il joue, ou il attend le quota pour reprendre seul) ? */
export const isRunLive = (run: Pick<ShownRun, 'role'>): boolean => run.role !== null

/** « 14:05 » : l'heure locale d'une date ISO, '' si illisible. */
const hourOf = (iso: string | null | undefined): string => {
  const t = Date.parse(iso ?? '')
  if (!Number.isFinite(t)) return ''
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * Les quatre colonnes d'un run : « cadence:L687 » · « en cours » · « opus 12 min · $1.20 » · « HUD 2.0 (D-1) : … ».
 * L'étiquette est le dossier du dépôt et le lot (l'id du run sans lot ; « cadence:L1 + 2 » pour une fournée, L1346) ; le détail dit, pour un run vivant, le modèle et le temps depuis son début
 * (« attend le quota · reprise 14:05 » pour celui qui attend), pour un run fini depuis quand il l'est ; puis son coût. Le titre est la première ligne
 * de la demande, sans l'id du lot qui la commence (il est déjà dans l'étiquette).
 */
export const runCells = (run: ShownRun, now: number): { label: string; status: string; detail: string; title: string } => {
  const repo = run.repo.split('/').filter(Boolean).pop() ?? ''
  const label = `${repo}${repo ? ':' : ''}${lotLabel(run) ?? run.id}`
  const status = run.role === 'attente' ? 'attend le quota' : (RUN_STATE_FR[run.etat] ?? run.etat)
  const detail: string[] = []
  if (run.role === 'attente') {
    const at = hourOf(run.reprise)
    if (at) detail.push(`reprise ${at}`)
  } else if (isRunLive(run)) {
    const since = Date.parse(run.debut ?? '')
    detail.push([run.modele ?? '', Number.isFinite(since) ? duration(now - since) : ''].filter(Boolean).join(' '))
  } else {
    detail.push(ago(run.vu, now))
  }
  if (typeof run.cout === 'number' && run.cout > 0) detail.push(`$${run.cout.toFixed(2)}`)
  const title = run.lot && run.titre.startsWith(run.lot) ? run.titre.slice(run.lot.length).replace(/^\s*[—–:-]\s*/, '') : run.titre
  return { label, status, detail: detail.filter(Boolean).join(' · '), title }
}

/** Au-delà de ce nombre, les runs VIVANTS de la bande se comptent sur une ligne (« … +N runs ») ; les finis vont dans la ligne d'historique (L802). */
export const RUNS_SHOWN = 4

/**
 * L802 (D-30) : les runs qui ne tournent plus (intégrés, interrompus, en attente d'un geste) sur UNE ligne grise, groupés par état, chaque lot nommé une fois
 * avec son nombre : « ne tourne plus : interrompu eywa:TYPO-1 ×2 · intégré eywa:TYPO-1 ». null sans run fini. Ils ne sont plus listés à égalité des runs vivants.
 */
export const historyLine = (runs: readonly ShownRun[], now: number): string | null => {
  const ended = runs.filter(r => !isRunLive(r))
  if (ended.length === 0) return null
  const byState = new Map<string, Map<string, number>>()
  for (const r of ended) {
    const { label, status } = runCells(r, now)
    const labels = byState.get(status) ?? new Map<string, number>()
    labels.set(label, (labels.get(label) ?? 0) + 1)
    byState.set(status, labels)
  }
  const groups = [...byState].map(([status, labels]) => `${status} ${[...labels].map(([l, n]) => (n > 1 ? `${l} ×${n}` : l)).join(', ')}`)
  return `ne tourne plus : ${groups.join(' · ')}`
}

/**
 * Ce qui tourne à l'instant (L802, D-30) : ce que la ligne « puis-je fermer ? » compte. L1193 : `monitors`, les Monitor en cours (à part des `commands`) ;
 * `engine`, ce que la bande lit du moteur de lots (null sans moteur).
 */
export type Running = {
  session: boolean
  runs: number
  agents: number
  commands: number
  holds: number
  bench: boolean
  monitors?: number
  engine?: EngineSeen | null
  /** L1193 : le collecteur a échoué, ses runs ne sont pas lus */
  blind?: boolean
  /** 2e revue L1193 : les Monitor persistants muets depuis `PERSISTENT_SILENCE_MS` (comptés aussi dans les commandes sans fin vue) */
  mute?: number
}

/** L1193 : au-delà de cet âge, l'état du moteur lu est daté dans la ligne « tourne encore » (ses runs peuvent avoir fini depuis). */
export const ENGINE_STALE_MS = 15 * 60_000

/**
 * L1120 : les runs du moteur par machine (nom sans la casse : « Dark-Blue » et « dark-blue » sont la même, nommée comme au premier run lu), dans l'ordre
 * des noms ; chaque machine avec ses runs dans l'ordre lu.
 */
const runsByMachine = (engine: EngineSeen): [string, EngineSeen['runs']][] => {
  const byMachine = new Map<string, [string, EngineSeen['runs']]>()
  for (const r of engine.runs) {
    const key = r.machine.toLowerCase()
    const cur = byMachine.get(key)
    if (cur) cur[1].push(r)
    else byMachine.set(key, [r.machine, [r]])
  }
  return [...byMachine].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v)
}

/**
 * L1120 : une ligne par machine qui nomme ses runs délégués (moteur, ou lancés à la main et vus au relevé de la machine), sous les runs d'ici :
 * « ▶ sur dark-blue : cadence:L1003 · cadence:L997 ». Le 09-12, la bande ne les comptait ni ne les nommait (« la barre du bas a perdu la liste des tâches
 * en cours »). [] sans moteur ou sans run.
 */
export const engineRunRows = (engine: EngineSeen | null | undefined): string[] =>
  engine ? runsByMachine(engine).map(([m, runs]) => `▶ sur ${m} : ${runs.map(r => (r.projet ? `${r.projet}:${r.lot}` : r.lot)).join(' · ')}`) : []

/** « 5 runs du moteur (dark-blue 2, mini-blue 3) », daté quand l'état a plus d'ENGINE_STALE_MS ; '' sans run du moteur. */
const engineRunsText = (engine: EngineSeen, now: number | undefined): string => {
  if (engine.runs.length === 0) return ''
  const machines = runsByMachine(engine).map(([m, runs]) => `${m} ${runs.length}`).join(', ')
  const n = engine.runs.length
  const old = now !== undefined && engine.at !== null && now - engine.at > ENGINE_STALE_MS ? `, état d'il y a ${duration(now - engine.at)}` : ''
  return `${n} run${n > 1 ? 's' : ''} du moteur (${machines}${old})`
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

/** L1193 : ce que la ligne « tourne encore » dit du moteur : ses runs, ses revues, sa boucle ou son passage. */
const engineParts = (engine: EngineSeen | null, now: number | undefined): string[] =>
  engine
    ? [engineRunsText(engine, now), engine.revues > 0 ? plural(engine.revues, 'revue du moteur', 'revues du moteur') : '', engine.actif ? 'moteur' : '']
    : []

/** L1193 : ce que la bande n'a pas pu lire, dit à côté de « tourne encore ». */
const unreadNote = (r: Running): string => {
  if (r.blind) return ' (collecteur en échec : runs non lus)'
  if (r.engine?.illisible) return ' (état du moteur illisible)'
  // revue L1120 : une machine de hud.machines non lue (injoignable, pas encore lue, lecture trop vieille)
  const unread = r.engine?.nonLues ?? []
  return unread.length > 0 ? ` (non ${unread.length > 1 ? 'lues' : 'lue'} : ${unread.join(', ')})` : ''
}

/**
 * L1193 : à la place de « rien ne tourne » quand la bande ne sait pas ; null quand elle sait. Elle n'a pas tout lu (collecteur, état du moteur), ou
 * (2e revue, défaut 2) un Monitor persistant muet depuis 6 h vit peut-être encore : ni « 1 moniteur » pour toujours, ni la ligne verte.
 */
const unknownLine = (r: Running, staleCommands: number): string | null => {
  if (r.blind) return '? collecteur en échec : les runs ne se lisent pas, on ne sait pas ce qui tourne'
  if (r.engine?.illisible) return '? état du moteur illisible : rien ne tourne ici, mais le moteur peut avoir des runs en cours'
  // revue L1120 : une machine de hud.machines non lue, quand rien d'autre ne tourne
  const unread = r.engine?.nonLues ?? []
  if (unread.length > 0) return `? machine${unread.length > 1 ? 's non lues' : ' non lue'} : ${unread.join(', ')} : rien ne tourne ici, on ne sait pas ce qui y tourne`
  const mute = Math.min(r.mute ?? 0, staleCommands)
  if (mute === 0) return null
  const others = staleCommands - mute
  const hint = others > 0 ? `${others} cmd sans fin vue : /hud cmd` : '/hud cmd'
  const who = mute > 1 ? `${mute} moniteurs muets` : '1 moniteur muet'
  return `? ${who} depuis plus de ${PERSISTENT_SILENCE_MS / 3600_000} h : vivant ou fin non vue, on ne sait pas (${hint})`
}

/**
 * La réponse à « puis-je fermer ? » (L802, D-30) : « ✓ rien ne tourne : tu peux fermer », ou « ▶ tourne encore : 1 run · 2 agents · … » qui nomme ce qui vit.
 * Seul le vivant compte (L855 : plus de vague, retirées) : un run fini, une commande sans fin vue (2e revue L1193 : sauf un Monitor persistant muet, `mute`, qui donne une ligne « ? »), une réservation échue sans session ne retiennent pas.
 * `staleCommands` : les commandes sans fin vue, dites en clair à côté de « rien ne tourne » (on ne les sait ni vivantes ni mortes).
 */
export const closeLine = (r: Running, staleCommands = 0, now?: number): { text: string; live: boolean } => {
  const engine = r.engine ?? null
  const monitors = r.monitors ?? 0
  const parts = [
    r.session ? 'cette session' : '',
    r.runs > 0 ? plural(r.runs, 'run', 'runs') : '',
    ...engineParts(engine, now),
    r.agents > 0 ? plural(r.agents, 'agent', 'agents') : '',
    r.commands > 0 ? `${r.commands} cmd` : '',
    monitors > 0 ? plural(monitors, 'moniteur', 'moniteurs') : '',
    r.holds > 0 ? plural(r.holds, 'session du lead', 'sessions du lead') : '',
    r.bench ? 'banc' : '',
  ].filter(Boolean)
  if (parts.length > 0) return { text: `▶ tourne encore : ${parts.join(' · ')}${unreadNote(r)}`, live: true }
  // L1193 : un collecteur en échec, un état du moteur illisible ou un Monitor persistant muet ne valent jamais « rien ne tourne » : on ne sait pas
  const unknown = unknownLine(r, staleCommands)
  if (unknown) return { text: unknown, live: true }
  // L1193 : « sans fin vue » ne dit plus « depuis plus d'une heure » : un Monitor à délai l'est dès son expiration passée
  const stale = staleCommands > 0 ? ` (${staleCommands} cmd sans fin vue : /hud cmd)` : ''
  return { text: `✓ rien ne tourne : tu peux fermer${stale}`, live: false }
}
