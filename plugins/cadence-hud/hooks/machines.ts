import type { ThemeKey } from 'claude-code'

import type { MachineRun, MachinesConfig, MachineSource, MachineView, ShownRun } from '../types'
import { duration, fit } from './format'

// L996 : le panneau des machines (`/hud machines`). Ce module est pur : la lecture de la clé `hud:` de cadence.yaml, la lecture d'une sortie
// de `cadence run --liste` (commande ou fichier d'état d'une autre machine) et les lignes du panneau. Rien n'y nomme une machine ni un dossier :
// tout vient de cadence.yaml (cadence sert aussi au compte pro).

/** Une valeur scalaire YAML : entre guillemets doubles (échappements `\"` et `\\`), simples (`''`), ou nue (sans son commentaire de fin de ligne). */
export const scalar = (raw: string): string => {
  const s = raw.trim()
  if (s.startsWith('"')) {
    const m = /^"((?:[^"\\]|\\.)*)"/.exec(s)
    return m ? m[1]!.replace(/\\(.)/g, '$1') : s.slice(1)
  }
  if (s.startsWith("'")) {
    const m = /^'((?:[^']|'')*)'/.exec(s)
    return m ? m[1]!.replace(/''/g, "'") : s.slice(1)
  }
  const comment = s.search(/\s#/)
  return (comment < 0 ? s : s.slice(0, comment)).trim()
}

/** Les paires `clé: valeur` d'une table en ligne `{ name: a, command: "x, y" }` : les virgules entre guillemets ne coupent pas. */
const flowMap = (body: string): Record<string, string> => {
  const parts: string[] = []
  let cur = ''
  let quote = ''
  for (const ch of body) {
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === ',') {
      parts.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  parts.push(cur)
  const out: Record<string, string> = {}
  for (const p of parts) {
    const i = p.indexOf(':')
    if (i > 0) out[p.slice(0, i).trim()] = scalar(p.slice(i + 1))
  }
  return out
}

const indentOf = (line: string): number => line.length - line.trimStart().length

/** La clé d'une ligne `clé: valeur` et sa valeur lue. */
const keyOf = (line: string): { name: string; value: string } => {
  const t = line.trim()
  const i = t.indexOf(':')
  return i > 0 ? { name: t.slice(0, i).trim(), value: scalar(t.slice(i + 1)) } : { name: '', value: '' }
}
const isBlank = (line: string): boolean => line.trim() === '' || line.trim().startsWith('#')

/** Les lignes du bloc `hud:` (au premier niveau du fichier), sans les lignes vides ni les commentaires ; null sans clé `hud:`. */
const hudBlock = (text: string): string[] | null => {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex(l => /^hud\s*:\s*(#.*)?$/.test(l))
  if (start < 0) return null
  const block: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (isBlank(line)) continue
    if (indentOf(line) === 0) break
    block.push(line)
  }
  return block
}

/** Une machine de la liste : un nom et sa source, `command` (lancée par `sh -c`) ou `file` (lu tel quel) ; une entrée sans nom ou sans source est écartée. */
const toSource = (fields: Record<string, string>): MachineSource | null => {
  const name = fields.name?.trim()
  if (!name) return null
  if (fields.command) return { name, command: fields.command }
  if (fields.file) return { name, file: fields.file }
  return null
}

/** Les entrées de la liste `machines:` (chaque `- ` ouvre une entrée, en ligne `- { … }` ou en bloc `- name: …` suivi de ses clés). */
const machineEntries = (lines: string[]): Record<string, string>[] => {
  const entries: Record<string, string>[] = []
  for (const line of lines) {
    const t = line.trim()
    const item = t.startsWith('- ') || t === '-'
    const body = item ? t.slice(1).trim() : t
    if (item) entries.push({})
    const cur = entries[entries.length - 1]
    if (!cur) continue
    if (body.startsWith('{')) Object.assign(cur, flowMap(body.replace(/^\{|\}\s*(#.*)?$/g, '')))
    else {
      const i = body.indexOf(':')
      if (i > 0) cur[body.slice(0, i).trim()] = scalar(body.slice(i + 1))
    }
  }
  return entries
}

/**
 * La clé `hud:` d'un cadence.yaml : `local` (le nom de cette machine) et `machines` (les autres, chacune `name` et `command` ou `file`).
 * null quand le fichier n'a pas de clé `hud:` ; `machines` vide quand elle n'en déclare aucune. Lecteur restreint à cette forme (le mod ne charge
 * aucune bibliothèque YAML) : tables en bloc ou en ligne, valeurs nues ou entre guillemets.
 */
export const parseMachinesConfig = (text: string): MachinesConfig | null => {
  const block = hudBlock(text)
  if (!block) return null
  const { local, lists } = hudLists(block)
  const machines = (lists.get('machines') ?? []).flatMap(machineEntries).map(toSource).filter((m): m is MachineSource => m !== null)
  return { local, machines }
}

/** Les listes du bloc `hud:` par clé (`machines`, `fond`…), chacune ses lignes, et la valeur de `local`. */
const hudLists = (block: string[]): { local: string | null; lists: Map<string, string[][]> } => {
  const child = block.length > 0 ? indentOf(block[0]!) : 0
  let local: string | null = null
  let list: string[] | null = null
  const lists = new Map<string, string[][]>()
  for (const line of block) {
    const key = indentOf(line) === child && !line.trim().startsWith('-') ? keyOf(line) : null
    if (key === null) {
      list?.push(line)
      continue
    }
    if (key.name === 'local') local = key.value || null
    list = []
    lists.set(key.name, [...(lists.get(key.name) ?? []), list])
  }
  return { local, lists }
}

/**
 * L888 : la liste `hud.fond` d'un cadence.yaml, les sources de la section « En fond » du panneau cadence (routines, veille, boîte…) : chacune `name` et `command`
 * (lancée par `sh -c`) ou `file` (lu tel quel), même forme que `hud.machines` ; le panneau en montre la dernière ligne. null sans clé `hud.fond`.
 */
export const parseFondConfig = (text: string): MachineSource[] | null => {
  const block = hudBlock(text)
  const lists = block ? hudLists(block).lists.get('fond') : undefined
  return lists ? lists.flatMap(machineEntries).map(toSource).filter((m): m is MachineSource => m !== null) : null
}

/** Le début d'un run d'après son id (`AAAAMMJJhhmmss-pid`, heure UTC, nouvelIdRun de v2/src/run/run.ts) ; null pour un id d'une autre forme. */
export const startOfId = (id: string): number | null => {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)-\d+$/.exec(id)
  if (!m) return null
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
  return Number.isFinite(t) ? t : null
}

/** Un id de lot : lettres capitales, un tiret possible, des chiffres (`L996`, `TYPO-1`), sans la ponctuation qui le suit. */
const asLot = (word: string | undefined): string | null => {
  let w = word ?? ''
  while (w && ':,.;)'.includes(w[w.length - 1]!)) w = w.slice(0, -1)
  // 2e revue L1120 : le lot d'une sous-tâche (« Q4/accueil-4 ») est un lot
  return /^[A-Z]+-?\d+(\/[A-Za-z0-9][\w-]*)?$/.test(w) ? w : null
}

/** Le lot qu'une demande cite : « Lot L996 … » n'importe où, sinon l'id qui ouvre sa première ligne (« L687 — … », « TYPO-1 : … ») ; null sans. */
export const lotOfDemande = (demande: string): string | null => {
  const words = demande.trim().split(/\s+/)
  for (let i = 0; i < words.length - 1; i++) {
    const lot = /^lot$/i.test(words[i]!) ? asLot(words[i + 1]) : null
    if (lot) return lot
  }
  return asLot(words[0])
}

/** Coupe une ligne à la première double espace : ce qui précède, ce qui suit (vide sans). */
const cut = (line: string): [string, string] => {
  const i = line.indexOf('  ')
  return i < 0 ? [line, ''] : [line.slice(0, i), line.slice(i + 2)]
}

/** Une ligne de run de `--liste` : `<id>  <état>[ (reprendre : …)]  <demande, 80 car.>[  · note]…` (cmdRun de v2/src/run/cli.ts). */
const runOfLine = (line: string, repo: string | null): MachineRun | null => {
  const [id, after] = cut(line)
  if (!/^\d{14}-\d+$/.test(id) || !after.trim()) return null
  const [rawState, rest] = cut(after)
  const [demande = '', ...notes] = rest.split('  · ')
  // « integre a la main (…) », « attente, sa tête est sur main … », « plafond-cout (L971 : …) » : le premier mot fait l'état
  const etat = /^[a-z-]+/.exec(rawState)?.[0] ?? rawState
  const quotaHeld = etat === 'quota' && notes.some(n => /processus \d+ en attente/.test(n))
  return { id, repo, lot: lotOfDemande(demande), etat, live: etat === 'en-cours' || quotaHeld, since: startOfId(id), titre: demande.trim(), question: null, notes }
}

/**
 * Lit la sortie de `cadence run --liste` d'une machine : une ligne par run, ses notes après `  · `, la ligne en retrait des commits absents
 * jointe aux notes du run qu'elle suit, « aucun run » pour un dépôt vide. Une ligne `# <dépôt>` (écrite par la commande qui joue `--liste`
 * dans plusieurs dépôts) nomme le dépôt des runs qui la suivent. Toute autre ligne est ignorée.
 */
export const parseListe = (stdout: string): MachineRun[] => {
  const runs: MachineRun[] = []
  let repo: string | null = null
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith('#') && line.slice(1).trim()) {
      repo = line.slice(1).trim()
      continue
    }
    if (/^ {4}\S/.test(line)) {
      runs[runs.length - 1]?.notes.push(line.trim())
      continue
    }
    const run = runOfLine(line, repo)
    if (run) runs.push(run)
  }
  return runs
}

/**
 * La sortie d'une autre machine lue comme `--liste` : ses runs, ou null quand elle n'en a aucun sans dire « aucun run » (sortie vide, bannière,
 * erreur écrite en code 0, `--liste` d'une autre forme). Le panneau dit alors « sortie illisible » : un échec se voit, il ne ressemble jamais
 * à une machine où rien ne tourne (L996/t2).
 */
export const listeOf = (text: string): MachineRun[] | null => {
  const runs = parseListe(text)
  if (runs.length > 0 || text.split(/\r?\n/).some(l => l.trim() === 'aucun run')) return runs
  return null
}

/** Les runs que la bande lit sur cette machine (collecteur, L687) dans la forme du panneau : la question en attente y a son texte. */
export const localRuns = (shown: ShownRun[]): MachineRun[] =>
  shown.map(r => {
    const since = Date.parse(r.debut ?? '')
    return {
      id: r.id,
      repo: r.repo.split('/').filter(Boolean).pop() ?? null,
      lot: r.lot,
      etat: r.etat,
      live: r.role !== null,
      since: Number.isFinite(since) ? since : startOfId(r.id),
      titre: r.titre,
      question: r.etat === 'attente' ? (r.question ?? null) : null,
      notes: [],
    }
  })

/** Un run intégré ou clos lancé depuis plus longtemps ne se montre plus (--liste garde les runs jusqu'à leur purge). */
export const DONE_KEPT_MS = 2 * 3600_000
/** Un run qui attend un geste (question, porte rouge, interrompu…) lancé depuis plus longtemps ne se montre plus. */
export const WAITING_KEPT_MS = 7 * 24 * 3600_000
/** Une source plus vieille (fichier d'état non réécrit) est dite périmée. */
export const STALE_MS = 10 * 60_000
/** Au plus tant de runs par machine, puis « … +N runs ». */
export const RUNS_PER_MACHINE = 6

const isDone = (r: MachineRun): boolean => r.etat === 'integre' || r.etat === 'clos'

/** Les runs à montrer d'une machine : les vivants d'abord, puis ceux qui attendent un geste, puis les intégrés récents ; chacun le plus récent d'abord. */
export const runsToShow = (runs: MachineRun[], now: number): MachineRun[] => {
  const age = (r: MachineRun) => (r.since === null ? 0 : now - r.since)
  const kept = runs.filter(r => r.live || age(r) <= (isDone(r) ? DONE_KEPT_MS : WAITING_KEPT_MS))
  const rank = (r: MachineRun) => (r.live ? 0 : isDone(r) ? 2 : 1)
  return kept.sort((a, b) => rank(a) - rank(b) || (b.since ?? 0) - (a.since ?? 0))
}

const STATE_FR: Record<string, string> = {
  'en-cours': 'en cours',
  attente: 'question',
  'sans-commit': 'sans commit',
  echec: 'échec',
  'porte-rouge': 'porte rouge',
  'sans-porte': 'sans porte',
  'refus-integration': 'intégration refusée',
  'environnement-perime': 'environnement périmé',
  'plafond-cout': 'plafond de coût',
  integre: 'intégré',
}

export type MachineLine = { text: string; tone: ThemeKey; bold?: boolean }

const toneOf = (r: MachineRun): ThemeKey =>
  r.live ? 'claude' : isDone(r) ? 'success' : ['attente', 'quota', 'interrompu', 'sans-porte'].includes(r.etat) ? 'warning' : 'error'

const glyphOf = (r: MachineRun): string => (r.live ? '▶' : r.etat === 'attente' ? '?' : isDone(r) ? '✓' : '·')

const timeOf = (r: MachineRun, now: number): string => (r.since === null ? '' : `${r.live ? 'depuis' : 'lancé il y a'} ${duration(now - r.since)}`)

/** La demande sans le « Lot L996 (cadence) : » qui l'ouvre (le lot est déjà dans l'étiquette). */
export const withoutLot = (titre: string, lot: string | null): string => {
  const head = `Lot ${lot} `
  if (!lot || !titre.startsWith(head)) return titre
  let rest = titre.slice(head.length).trimStart()
  if (rest.startsWith('(') && rest.includes(')')) rest = rest.slice(rest.indexOf(')') + 1).trimStart()
  return rest.replace(/^[:—–-]\s*/, '')
}

/** Ce que dit la ligne après la durée : la question en attente (son texte quand on l'a), sinon la demande. */
const sayOf = (r: MachineRun): string => {
  if (r.etat !== 'attente') return withoutLot(r.titre, r.lot)
  return r.question ? `« ${r.question.trim().split('\n')[0]} »` : 'question en attente (texte sur la machine)'
}

/** La ligne d'un run : `▶ cadence:L996  en cours  depuis 12 min  <demande>` ; une question en attente dit sa première ligne. */
export const runLine = (r: MachineRun, now: number, width: number): MachineLine => {
  const label = `${r.repo ? `${r.repo}:` : ''}${r.lot ?? r.id}`
  const state = r.etat === 'quota' && r.live ? 'attend le quota' : (STATE_FR[r.etat] ?? r.etat)
  const text = ['  ' + glyphOf(r), label, state, timeOf(r, now), sayOf(r)].filter(Boolean).join('  ')
  return { text: fit(text, width), tone: toneOf(r) }
}

const plural = (n: number, word: string): string => `${word}${n > 1 ? 's' : ''}`

/** Ce qui tourne sur une machine : runs vivants, questions, agents de cette session. */
const countsOf = (v: MachineView): string => {
  const live = v.runs.filter(r => r.live).length
  const questions = v.runs.filter(r => r.etat === 'attente').length
  return [
    `${live} ${plural(live, 'run')} ${plural(live, 'vivant')}`,
    questions > 0 ? `${questions} ${plural(questions, 'question')}` : '',
    v.agents.length > 0 ? `⚙ ${v.agents.length} ${plural(v.agents.length, 'agent')} : ${v.agents.slice(0, 4).join(', ')}` : '',
  ].filter(Boolean).join(' · ')
}

const isStale = (v: MachineView, now: number): boolean => v.readAt !== null && now - v.readAt > STALE_MS

/** L'âge de la lecture d'une autre machine, « périmé » au-delà de STALE_MS ; rien pour celle-ci (lue toutes les 5 s par la bande). */
const ageOf = (v: MachineView, now: number): string => {
  if (v.readAt === null) return ''
  if (isStale(v, now)) return `périmé : lu il y a ${duration(now - v.readAt)}`
  return v.local ? '' : `lu il y a ${duration(now - v.readAt)}`
}

/** L'en-tête d'une machine : son nom, ce qui y tourne, puis l'âge de la lecture ; orange quand elle a une erreur, une lecture périmée ou une question. */
export const machineHeader = (v: MachineView, now: number, width: number): MachineLine => {
  const text = [`${v.name}${v.local ? ' (ici)' : ''}`, v.error ? '' : countsOf(v), ageOf(v, now)].filter(Boolean).join('  ·  ')
  const warn = v.error !== null || isStale(v, now) || v.runs.some(r => r.etat === 'attente')
  return { text: fit(text, width), tone: warn ? 'warning' : 'text', bold: true }
}

/** Les lignes d'une machine : l'en-tête, l'erreur de lecture s'il y en a une, puis ses runs à montrer (RUNS_PER_MACHINE au plus). */
export const machineLines = (v: MachineView, now: number, width: number): MachineLine[] => {
  const lines = [machineHeader(v, now, width)]
  if (v.error) lines.push({ text: fit(`  ✗ ${v.error}`, width), tone: 'error' })
  const shown = runsToShow(v.runs, now)
  for (const r of shown.slice(0, RUNS_PER_MACHINE)) lines.push(runLine(r, now, width))
  if (shown.length > RUNS_PER_MACHINE) lines.push({ text: `  … +${shown.length - RUNS_PER_MACHINE} runs`, tone: 'subtle' })
  if (!v.error && shown.length === 0) lines.push({ text: '  aucun run à montrer', tone: 'subtle' })
  return lines
}
