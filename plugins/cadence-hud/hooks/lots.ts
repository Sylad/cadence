import type { ThemeKey } from 'claude-code'

import type { Issue, LotsBoard, LotsRow, MoveAsk, TourLot } from '../types'
import { cycleOf, cycleSegments } from './cycle'
import type { CycleSeg } from './cycle'
import { estLeDossier } from './projets'

// ── L401 : le panneau des lots (/hud lots) — lecture de `cadence lead tour --json`, arbre et mise en page ───────────

/** Sous cette largeur de corps, la liste after: passe sur une ligne à part. */
export const NARROW_BODY = 60

const isProgress = (p: unknown): p is NonNullable<LotsRow['progress']> =>
  typeof p === 'object' && p !== null && ['done', 'doing', 'todo', 'added7'].every(k => Number.isFinite((p as Record<string, unknown>)[k]))

/** L888 : une issue de revue, de verdict UX ou de QA lisible. */
const isIssue = (v: unknown): v is Issue => typeof v === 'object' && v !== null && typeof (v as Issue).date === 'string' && typeof (v as Issue).ok === 'boolean'
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string')
const isUnpublished = (v: unknown): v is { tag: string; lots: string[] } =>
  typeof v === 'object' && v !== null && typeof (v as { tag?: unknown }).tag === 'string' && isStrings((v as { lots?: unknown }).lots)

type RawClosed = { id: string; finished: string; delivered?: unknown; deliveredOn?: unknown; qa?: unknown; visible?: unknown }
/** Les lots clos lisibles d'une ligne du tableau (id, date de fin), avec ce qu'ils disent de leur livraison, de leur QA et de leur visibilité. */
const closedOf = (list: readonly unknown[]) =>
  list
    .filter((c): c is RawClosed => typeof (c as RawClosed | null | undefined)?.id === 'string' && typeof (c as RawClosed | null | undefined)?.finished === 'string')
    .map(c => ({
      id: c.id, finished: c.finished,
      ...(c.delivered === true ? { delivered: true as const } : {}), ...(typeof c.deliveredOn === 'string' ? { deliveredOn: c.deliveredOn } : {}),
      ...(isIssue(c.qa) ? { qa: c.qa } : {}), ...(c.visible === true ? { visible: true as const } : {}),
    }))

/** Les lots lisibles d'une ligne du tableau (un id), chacun avec sa liste after: (vide quand elle manque). */
const lotsOfRow = (list: readonly unknown[]): TourLot[] =>
  list.filter((l): l is TourLot => typeof (l as TourLot | null | undefined)?.id === 'string').map(l => ({ ...l, after: Array.isArray(l.after) ? l.after : [] }))

/** Lit la sortie de `cadence lead tour --json` pour le panneau : toutes les lignes, celles en erreur comprises. `outdated` : aucune ligne lisible ne porte `lots` (cadence plus ancien que le mod) ; une ligne en erreur n'en a jamais et ne le dit donc pas. */
export const parseLotsBoard = (stdout: string): LotsBoard => {
  const raw: unknown = JSON.parse(stdout)
  const rows: LotsRow[] = (Array.isArray(raw) ? raw : [])
    .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null && typeof (r as { project?: unknown }).project === 'string')
    .map(r => ({
      project: r.project as string,
      ...(typeof r.error === 'string' && r.error ? { error: r.error } : {}),
      ...(isProgress(r.progress) ? { progress: r.progress } : {}),
      ...(Array.isArray(r.doing) ? { doing: r.doing.filter((d): d is { id: string } => typeof d?.id === 'string').map(d => ({ id: d.id })) } : {}),
      ...(Array.isArray(r.closed) ? { closed: closedOf(r.closed) } : {}),
      // L888 : les lots clos non publiés (bloquants du panneau cadence : ce que retient un banc)
      ...(isUnpublished(r.unpublished) ? { unpublished: { tag: r.unpublished.tag, lots: r.unpublished.lots } } : {}),
      ...(Array.isArray(r.lots) ? { lots: lotsOfRow(r.lots) } : {}),
    }))
  const readable = rows.filter(r => !r.error)
  return { rows, outdated: readable.length > 0 && readable.every(r => r.lots === undefined) }
}

/** La signature des dates de plans lues par PLAN_STAMPS : change dès qu'un plan est modifié, ajouté ou retiré ; vide quand la sortie est illisible (la surveillance est alors sans effet, la minute reste). */
export const stampsSignature = (stdout: string): string => {
  try {
    const raw: unknown = JSON.parse(stdout)
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? Object.entries(raw).map(([path, mtime]) => `${path}=${String(mtime)}`).sort().join('|') : ''
  } catch {
    return ''
  }
}

/** Une sous-tâche native : son id est `<lot>/<n>` et son parent est ce lot (un sous-lot à plat, `parent:` posé par `raf add --under` ou par un autre outil, a un id propre). */
export const isTask = (l: TourLot): boolean => l.parent !== undefined && l.id.startsWith(`${l.parent}/`)

/** Le nombre de lots non clos d'un projet : les sous-lots de Lot.parent comptent, les sous-tâches natives non. */
export const openCount = (lots: readonly TourLot[]): number => lots.filter(l => !isTask(l)).length

/** Le groupe de frères d'un lot : les lots du projet (''), ou les sous-tâches d'un même lot (le lot) ; `raf move` ne place un lot que par rapport à un frère. */
export const groupOf = (l: TourLot): string => (isTask(l) ? l.parent! : '')

/** Ce que le panneau demande à raf, ou pourquoi il ne le demande pas. */
export type MovePlan =
  | { kind: 'move'; argv: string[] }
  | { kind: 'unchanged'; /** Le lot est déjà à cette place parmi les lots de son groupe d'affichage : `raf move` ne changerait rien, on ne le lance pas et on le dit. */ text: string }
  | { kind: 'refused'; reason: string }

/** Les lots tels que le plan les porterait après le déplacement : `lot` retiré, puis remis juste avant ou après `target` (les autres gardent leur ordre, comme `raf move`). */
const movedLots = (lots: readonly TourLot[], lot: TourLot, target: TourLot, place: 'before' | 'after'): TourLot[] => {
  const without = lots.filter(l => l !== lot)
  const at = without.indexOf(target) + (place === 'after' ? 1 : 0)
  return [...without.slice(0, at), lot, ...without.slice(at)]
}

const sameOrder = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, i) => id === b[i])

/** Le groupe d'affichage (L410) de chaque lot lu : son rang dans l'arbre rangé de buildPanel — un parent dont un descendant est en cours est dans le groupe « en cours ». */
const displayRanks = (lots: readonly TourLot[], rankOf: (lot: TourLot) => number): Map<TourLot, number> => {
  const ranks = new Map<TourLot, number>()
  const walk = (nodes: readonly LotNode[]) => {
    for (const n of nodes) {
      ranks.set(n.lot, hasInProgress(n, rankOf) ? 0 : rankOf(n.lot))
      walk(n.children)
    }
  }
  walk(lotTree(lots))
  return ranks
}

/** Le groupe d'un lot en un mot, pour dire où le lâcher est refusé : en cours, libre, bloqué. */
const GROUP_STATE = ['en cours', 'libre', 'bloqué']
/** Les lots d'un groupe, au pluriel : « les lots en cours », « les libres », « les bloqués » (avec `noun`, « lots » ou « sous-tâches »). */
const groupPlural = (rank: number, noun: string): string => (rank === 0 ? `les ${noun} en cours` : rank === 1 ? 'les libres' : 'les bloqués')

/**
 * Contrôle une demande de déplacement contre les lots lus du projet (dans l'ordre du plan, celui que `cadence lead tour` émet) : les ids sont ceux du tableau (la demande vient
 * du dessin, donc à vérifier), les deux lots ont le même parent et le même groupe d'affichage. Le reste (vague, plan en lecture seule, lot archivé) est dit par `raf move` lui-même.
 * L'écran est trié par état (L410 : en cours, libres, le reste) : un lot ne se réordonne qu'à l'intérieur de son groupe d'affichage, un lâcher sur un lot d'un autre groupe est refusé
 * sans appeler raf. Dans un groupe l'écran suit l'ordre du plan ; une demande qui laisse l'ordre du groupe tel qu'il est n'appelle pas raf (`unchanged`). `rankOf` : le rang d'affichage de chaque lot, celui de buildPanel ([rankerOf]).
 * `stale` : le tableau lu est périmé (un `raf move` a réussi depuis sa lecture et la relecture n'est pas finie) — on ne juge alors plus « déjà » sur un ordre qui n'est plus celui du plan :
 * raf est appelé et tranche. Les refus, qui ne tiennent qu'à l'état des lots, restent.
 * `undefined` : rien à faire (un lot lâché sur lui-même).
 */
export const planMove = (lots: readonly TourLot[], ask: MoveAsk, rankOf: (lot: TourLot) => number, stale = false): MovePlan | undefined => {
  const lot = lots.find(l => l.id === ask.id)
  const target = lots.find(l => l.id === ask.target)
  if (!lot || !target || (ask.place !== 'before' && ask.place !== 'after')) return { kind: 'refused', reason: `lot inconnu : ${!lot ? ask.id : ask.target}` }
  if (lot === target) return undefined
  if (groupOf(lot) !== groupOf(target)) return { kind: 'refused', reason: `${lot.id} et ${target.id} n'ont pas le même parent : un lot se réordonne parmi les lots de son projet, une sous-tâche parmi celles de son lot` }
  const ranks = displayRanks(lots, rankOf)
  const fromRank = ranks.get(lot)!
  const targetRank = ranks.get(target)!
  if (fromRank !== targetRank) {
    const [unLot, desLots] = isTask(lot) ? ['une sous-tâche', 'sous-tâches'] : ['un lot', 'lots']
    return { kind: 'refused', reason: `${target.id} est ${GROUP_STATE[targetRank]} : ${unLot} ${GROUP_STATE[fromRank]} se range parmi ${groupPlural(fromRank, desLots)}` }
  }
  const argv = ['raf', 'move', lot.id, `--${ask.place}`, target.id]
  if (stale) return { kind: 'move', argv }
  const moved = movedLots(lots, lot, target, ask.place)
  const siblings = (all: readonly TourLot[]) => all.filter(l => groupOf(l) === groupOf(lot) && ranks.get(l) === fromRank).map(l => l.id)
  if (sameOrder(siblings(lots), siblings(moved))) return { kind: 'unchanged', text: `${lot.id} est déjà ${ask.place === 'before' ? 'avant' : 'après'} ${target.id} dans le plan : rien à déplacer` }
  return { kind: 'move', argv }
}

/** La raison d'un refus d'une commande : la première ligne de son erreur, sans le préfixe « raf: » ; le code de sortie, avec `command`, si elle est vide. */
export const refusalReason = (stderr: string, exitCode: number, command = 'raf move'): string =>
  stderr.split('\n').map(l => l.trim()).find(l => l !== '')?.replace(/^raf\s*:\s*/, '') ?? `${command} : code ${exitCode}`

/** Le dossier d'un projet du tour : le dossier interrogé lui-même quand le tour n'a qu'une ligne portant son nom (un projet sans sous-projet), sinon `<dossier>/<projet>` ; `raf` s'y lance. */
export const projectDir = (folder: string, project: string, rows: readonly LotsRow[]): string =>
  rows.length === 1 && folder.replace(/\/+$/, '').split('/').pop() === project ? folder : `${folder.replace(/\/+$/, '')}/${project}`

export type LotNode = { lot: TourLot; children: LotNode[] }

/**
 * L'arbre des lots d'un projet. Un lot dont `parent` est un lot du tableau est rangé sous lui ; un parent clos ou inconnu, un
 * parent de lui-même, une chaîne de parents qui revient au lot laissent le lot au premier niveau. Pour un id présent plusieurs fois,
 * la première occurrence reçoit les sous-lots et les autres restent au premier niveau.
 */
export const lotTree = (lots: readonly TourLot[]): LotNode[] => {
  const nodes = lots.map(lot => ({ lot, children: [] as LotNode[] }))
  const first = new Map<string, LotNode>()
  for (const n of nodes) if (!first.has(n.lot.id)) first.set(n.lot.id, n)
  const returnsTo = (start: LotNode, parent: string): boolean => {
    const seen = new Set<string>()
    for (let at: string | undefined = parent; at !== undefined && !seen.has(at); at = first.get(at)?.lot.parent) {
      if (at === start.lot.id) return true
      seen.add(at)
    }
    return false
  }
  const top: LotNode[] = []
  for (const n of nodes) {
    const parent = n.lot.parent !== undefined && first.get(n.lot.id) === n ? first.get(n.lot.parent) : undefined
    if (parent && !returnsTo(n, n.lot.parent!)) parent.children.push(n)
    else top.push(n)
  }
  return top
}

/** Le rang d'un lot dans son projet (L410) : 0 en cours (doing), 1 prêt (à faire, aucun after: ouvert), 2 le reste. */
export const lotRank = (lot: TourLot, openIds: ReadonlySet<string>): 0 | 1 | 2 => {
  if (lot.status === 'doing') return 0
  return isTask(lot) || !lot.after.some(id => openIds.has(id)) ? 1 : 2
}

/**
 * L'arbre rangé par rang : en cours, prêts, reste ; l'ordre du plan est gardé dans un même rang. Un sous-lot reste sous son parent
 * (le tri se fait entre frères) et un parent dont un descendant est en cours (rang 0) passe au rang 0 et remonte avec lui ; un sous-lot seulement prêt ne change pas le rang de son parent.
 */
export const sortTree = (nodes: readonly LotNode[], rankOf: (lot: TourLot) => number): LotNode[] => {
  const ranked = nodes.map(n => {
    const children = sortTree(n.children, rankOf)
    return { node: { lot: n.lot, children }, rank: children.some(c => hasInProgress(c, rankOf)) ? 0 : rankOf(n.lot) }
  })
  return ranked.map((r, i) => ({ ...r, i })).sort((a, b) => a.rank - b.rank || a.i - b.i).map(r => r.node)
}

const hasInProgress = (n: LotNode, rankOf: (lot: TourLot) => number): boolean => rankOf(n.lot) === 0 || n.children.some(c => hasInProgress(c, rankOf))

export type FlatLot = { lot: TourLot; depth: number; branch: '' | '├' | '└'; /** ses sous-lots directs, montrés ou non */ children: number; /** tous ses descendants, à toute profondeur : ce que cache le lot replié */ descendants: number }

/** Le nombre de lots sous un nœud, à toute profondeur (sous-lots `parent:` et sous-tâches natives) ; 0 pour une feuille. */
export const descendantCount = (n: LotNode): number => n.children.reduce((s, c) => s + 1 + descendantCount(c), 0)

/** L'arbre à plat, dans l'ordre d'affichage ; chaque sous-lot porte ├ (suivi d'un frère) ou └ (le dernier). `isOpen` : les sous-lots d'un lot ne sont mis à plat que s'il dit oui (tous, par défaut). */
const branchOf = (depth: number, last: boolean): FlatLot['branch'] => (depth === 0 ? '' : last ? '└' : '├')
export const flattenTree = (nodes: readonly LotNode[], isOpen: (lot: TourLot) => boolean = () => true, depth = 0): FlatLot[] =>
  nodes.flatMap((n, i) => [
    { lot: n.lot, depth, branch: branchOf(depth, i === nodes.length - 1), children: n.children.length, descendants: descendantCount(n) },
    ...(isOpen(n.lot) ? flattenTree(n.children, isOpen, depth + 1) : []),
  ])

export type LotState = { text: string; color: ThemeKey }

/** L'état d'un lot en mots, glyphe et couleur : celui de son run vivant s'il en a un, sinon celui du plan (un lot doing sans run est « en sommeil »). Une sous-tâche n'a que son statut. `openIds` : les lots non clos du projet. */
export const lotState = (lot: TourLot, openIds: ReadonlySet<string>, runState?: string): LotState => {
  if (isTask(lot)) return lot.status === 'doing' ? { text: '▶ en cours', color: 'claude' } : { text: '○ à faire', color: 'text' }
  // L687 : un lot qu'un run de cadence run vivant joue n'est pas en sommeil ; il dit son run, dans ses mots (« ⟳ run », « ⏸ run en quota »)
  if (runState !== undefined) return runState === 'quota' ? { text: '⏸ run en quota', color: 'warning' } : { text: '⟳ run', color: 'claude' }
  // doing au plan sans run : rien ne tourne (L659), « en cours » serait faux
  if (lot.status === 'doing') return { text: '◌ en sommeil', color: 'subtle' }
  return lot.after.some(id => openIds.has(id)) ? { text: '⊘ bloqué', color: 'subtle' } : { text: '○ libre', color: 'text' }
}

/** « 15:05 » : l'heure locale de la dernière lecture. */
export const readTime = (at: number): string => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** La date de l'en-tête du panneau des lots : rien avant la première lecture ; après, l'heure de la dernière réussie, et l'échec de la relecture qui a suivi (L1164). */
export const readStamp = (board: LotsBoard | null, at: number, failure: string | null): string =>
  board ? `  lu à ${readTime(at)}${failure ? ' · relecture en échec' : ''}` : ''

/** Tronque à `max` caractères avec « … » (une cellule, comme le Text du moteur) ; jamais plus long que `max`, vide à zéro. */
export const ellipsize = (text: string, max: number): string => (max <= 0 ? '' : text.length <= max ? text : max === 1 ? '…' : `${text.slice(0, max - 1)}…`)

/** Au-delà de ce nombre de lots ouverts, un projet est replié tant que la personne n'a pas choisi. */
export const FOLD_ABOVE = 20

/** Le projet est-il replié : le choix de la personne (`folds`, vrai = replié) l'emporte sur le défaut (plus de FOLD_ABOVE lots ouverts). */
export const isFolded = (project: string, lots: readonly TourLot[], folds: Readonly<Record<string, boolean>>): boolean =>
  folds[project] ?? openCount(lots) > FOLD_ABOVE

/** Le nombre de lots du premier niveau qu'un projet montre tant que la personne n'a pas demandé le reste (L411). */
export const LOTS_PER_PROJECT = 5

/** La clé du choix « le reste du projet est déplié » dans les états du panneau (vrai = déplié). */
export const moreKey = (project: string): string => `more:${project}`

/** La clé du choix « les sous-lots de ce lot sont dépliés » dans les états du panneau (vrai = déplié) ; par projet, un même id pouvant se trouver dans deux. */
export const openKey = (project: string, id: string): string => `open:${project}#${id}`

/**
 * Les lignes visibles d'un projet : les LOTS_PER_PROJECT premiers lots du premier niveau (ou tous, si la personne a déplié le reste), et les sous-lots des seuls lots dépliés.
 * `hidden` : les lots du premier niveau que le plafond cache (le N du bouton) ; `behind` : tous les lots du reste, leurs sous-lots à toute profondeur compris (ce qu'un bouton replié cache vraiment).
 */
type Visible = { flat: FlatLot[]; hidden: number; behind: number }
const visibleLots = (project: string, tree: readonly LotNode[], views: Readonly<Record<string, boolean>>): Visible => ({
  flat: flattenTree(views[moreKey(project)] === true ? tree : tree.slice(0, LOTS_PER_PROJECT), lot => views[openKey(project, lot.id)] === true),
  hidden: Math.max(0, tree.length - LOTS_PER_PROJECT),
  behind: tree.slice(LOTS_PER_PROJECT).reduce((n, node) => n + 1 + descendantCount(node), 0),
})

/** Le compte des sous-lots d'un lot, tel qu'il s'affiche après son titre. */
export const subsText = (count: number): string => `${count} sous-lot${count > 1 ? 's' : ''}`

/** Le texte du bouton du reste d'un projet : « + N lots » replié, « moins » déplié. */
export const moreText = (hidden: number, expanded: boolean): string => (expanded ? 'moins' : `+ ${hidden} lot${hidden > 1 ? 's' : ''}`)

export type PanelLine =
  | { kind: 'project'; name: string; count: number; error?: string; /** lots en cours (hors sous-tâches) */ doing: number; /** absent d'un projet illisible, qui ne se replie pas */ folded?: boolean
      /** L1171 : un projet sans lot non clos (PanelInput.finis), qui n'a que sa ligne et sa barre */ clos?: boolean }
  | {
      kind: 'lot'
      id: string
      /** Retrait et branche (« ␣␣├␣ ») qui précèdent l'id. */
      lead: string
      title: string
      state: LotState
      after: { id: string; struck: boolean }[]
      afterOwnLine: boolean
      /** Le groupe de frères (groupOf) : on ne réordonne qu'à l'intérieur. */
      group: string
      /** Le groupe d'affichage (L410 : 0 en cours, 1 libres, 2 le reste) : on ne réordonne pas non plus d'un groupe à l'autre. */
      rank: number
      /** Largeurs communes à toutes les lignes, pour l'alignement. */
      idWidth: number
      stateWidth: number
      /** Présent quand le lot a des sous-lots : sa bascule (clé de ses états), leur nombre (`count`, les directs, affiché), tous ses descendants (`total`, ce que cache le lot replié) et s'ils sont montrés. */
      subs?: { key: string; count: number; total: number; open: boolean }
      /** La frise du cycle du lot (L413), sur une ligne sous lui : présente pour un lot que le plan tient en cours, revue posée, absente sinon. */
      cycle?: CycleSeg[]
    }
  /** Le bouton « + N lots » / « moins » du reste d'un projet de plus de LOTS_PER_PROJECT lots : `hidden`, les lots du premier niveau du reste (le N affiché) ; `behind`, tous les lots du reste, sous-lots compris (ce que le bouton cache tant qu'il est replié). */
  | { kind: 'more'; project: string; hidden: number; behind: number; expanded: boolean }

export type Panel = {
  lines: PanelLine[]
  /** lots non affichés faute de hauteur */ more: number
  /** ceux d'entre eux qui sont en cours (L712) : la ligne horsVue les nomme */ enCours: number
  /** L1171 : les lignes de projets sans lot non clos (finis) qui n'ont pas tenu : la ligne horsVue les compte */ closHors: number
  /** L1119 : sans l'ordre des projets (`finis`), les lignes de projets à lots non clos (`ouverts`) ou illisibles qui n'ont pas tenu : la ligne horsVue les compte aussi ;
   *  avec l'ordre, toujours 0 (chaque projet y a sa ligne) */ projetsHors: { ouverts: number; illisibles: number }
  /** 2e revue L1119 : 1 quand la ligne d'erreur du cadence.yaml du dossier n'a pas tenu (elle n'est pas un projet, l'ordre des projets ne la montre pas non plus) */ dossierHors: number
}

/** Le lot d'un run : le projet du run est le nom du dossier du projet du tour (« apps/ol » ↔ « ol »). */
const sameProject = (row: string, run: string): boolean => row === run || row.split('/').pop() === run

/** Le rang d'affichage (L410) des lots d'un projet lu, celui que buildPanel applique : en cours, prêts, le reste, d'après le plan. */
export const rankerOf = (row: LotsRow): ((lot: TourLot) => 0 | 1 | 2) => {
  const open = new Set((row.lots ?? []).map(l => l.id))
  return lot => lotRank(lot, open)
}

/** Ce que le panneau dessine : le tableau lu, la largeur et la hauteur du corps et les choix de la personne. */
export type PanelInput = {
  rows: readonly LotsRow[]
  columns: number
  height: number
  /** Le choix de la personne par projet (vrai = replié) ; absent, le défaut de isFolded. */
  folds?: Readonly<Record<string, boolean>>
  /** Les dépliages choisis (moreKey, openKey ; vrai = déplié) ; absent, tout est replié. */
  views?: Readonly<Record<string, boolean>>
  /** Les lots joués par un run vivant de `cadence run` (L687) : le dossier de son dépôt, le lot et son état (`quota` quand il attend la remise à zéro). */
  runs?: readonly { project: string; lot: string; state: string }[]
  /** L1171 (D-65) : chaque projet du tour a sa ligne, ceux sans lot non clos compris (`clos`), quand l'ordre des projets n'est pas dessiné pour les montrer. */
  finis?: boolean
}

/** Ce que la coupe sait d'une ligne du panneau (L712), en plus de sa hauteur. */
type Meta = {
  /** L'indice de la ligne de son projet (le sien, pour une ligne de projet). */
  head: number
  /** La ligne sans laquelle elle ne se montre pas : le lot parent d'un sous-lot. */
  up?: number
  /** Elle passe avant les autres quand la hauteur manque : un lot du groupe « en cours » (L410), un projet replié qui a des lots en cours, un projet illisible. */
  prio: boolean
  /** Les lots en cours qu'elle montre ou cache derrière elle : ceux qui manquent au panneau quand elle n'y est pas. */
  enCours: number
}

type Ligne = PanelLine & { height: number }

/** Tous les lots d'un sous-arbre, à toute profondeur. */
const lotsOf = (nodes: readonly LotNode[]): TourLot[] => nodes.flatMap(n => [n.lot, ...lotsOf(n.children)])

/** Les projets qui ont une ligne : un projet illisible, un projet à lots non clos, et tout projet quand `finis` (L1171) demande aussi les projets finis. */
const aSaLigne = (r: LotsRow, finis?: boolean): boolean => !!finis || !!r.error || (r.lots ?? []).length > 0

/**
 * La ligne d'un projet qui n'a qu'elle : l'erreur d'un projet illisible (prioritaire : elle ne se coupe pas), ou (L1171) celle d'un projet sans lot non clos, sa barre
 * dessinée par le panneau, qui passe après les lots comme un projet replié.
 */
const ligneSeule = (r: LotsRow, ouverts: number): { line: Ligne; prio: boolean } | undefined => {
  if (r.error) return { line: { kind: 'project', name: r.project, count: 0, doing: 0, error: `illisible : ${r.error}`, height: 1 }, prio: true }
  return ouverts === 0 ? { line: { kind: 'project', name: r.project, count: 0, doing: 0, clos: true, height: 1 }, prio: false } : undefined
}

/** Les lignes du panneau dans l'ordre d'affichage, avant toute coupe, avec ce que la coupe en sait (`meta`, même indice). */
const panelLines = (input: Omit<PanelInput, 'height'>): { lines: Ligne[]; meta: Meta[] } => {
  const { rows, columns } = input
  const folds = input.folds ?? {}
  const views = input.views ?? {}
  const narrow = columns < NARROW_BODY
  type Block = Visible & { project: LotsRow; tree: LotNode[]; rankOf: (lot: TourLot) => 0 | 1 | 2 }
    & { open: Set<string>; folded: boolean; ranks: Map<TourLot, number> }
  const blocks: Block[] = rows
    .filter(r => aSaLigne(r, input.finis))
    .map(r => {
      const rankOf = rankerOf(r)
      const tree = sortTree(lotTree(r.lots ?? []), rankOf)
      const { flat, hidden, behind } = visibleLots(r.project, tree, views)
      const lots = r.lots ?? []
      const folded = !r.error && isFolded(r.project, lots, folds)
      return { project: r, tree, rankOf, flat, hidden, behind, open: new Set(lots.map(l => l.id)), folded, ranks: displayRanks(lots, rankOf) }
    })
  const baseLead = (f: FlatLot) => (f.depth === 0 ? '  ' : `  ${'  '.repeat(f.depth - 1)}${f.branch} `)
  const isOpen = (b: Block, f: FlatLot) => views[openKey(b.project.project, f.lot.id)] === true
  // un lot à sous-lots porte sa bascule (▸ replié, ▾ déplié) dans la dernière cellule de son retrait, collée à l'id à tous les niveaux (au premier : « ␣▸L401 », sous la colonne du glyphe du projet)
  const leadOf = (b: Block, f: FlatLot) => {
    const lead = baseLead(f)
    if (f.children === 0) return lead
    const glyph = isOpen(b, f) ? '▾' : '▸'
    return `${lead.slice(0, -1)}${glyph}`
  }
  const shown = blocks.filter(b => !b.folded)
  const idWidth = Math.max(0, ...shown.flatMap(b => b.flat.map(f => leadOf(b, f).length + f.lot.id.length)))
  const runOf = (b: Block, f: FlatLot) => input.runs?.find(r => r.lot === f.lot.id && sameProject(b.project.project, r.project))
  const stateOf = (b: Block, f: FlatLot) => lotState(f.lot, b.open, runOf(b, f)?.state)
  const stateWidth = Math.max(0, ...shown.flatMap(b => b.flat.map(f => stateOf(b, f).text.length)))

  const lines: Ligne[] = []
  const meta: Meta[] = []
  for (const b of blocks) {
    const head = lines.length
    const seule = ligneSeule(b.project, b.open.size)
    if (seule) {
      lines.push(seule.line)
      meta.push({ head, prio: seule.prio, enCours: 0 })
      continue
    }
    const top = (b.project.lots ?? []).filter(l => !isTask(l))
    const doing = top.filter(l => l.status === 'doing').length
    lines.push({ kind: 'project', name: b.project.project, count: top.length, doing, folded: b.folded, height: 1 })
    meta.push({ head, prio: b.folded && doing > 0, enCours: b.folded ? doing : 0 })
    if (b.folded) continue
    const nodeOf = new Map<TourLot, LotNode>()
    const walk = (nodes: readonly LotNode[]): void => nodes.forEach(n => (nodeOf.set(n.lot, n), walk(n.children)))
    walk(b.tree)
    const parents: number[] = [] // l'indice du dernier lot montré à chaque profondeur
    for (const f of b.flat) {
      const after = f.lot.after.map(id => ({ id, struck: !b.open.has(id) }))
      const afterText = after.length ? `after: ${after.map(a => a.id).join(' ')}` : ''
      const afterOwnLine = narrow && after.length > 0
      const subs = f.children > 0 ? { key: openKey(b.project.project, f.lot.id), count: f.children, total: f.descendants, open: isOpen(b, f) } : undefined
      const room = columns - idWidth - 2 - stateWidth - 2 - (afterText && !narrow ? afterText.length + 2 : 0) - (subs ? subsText(subs.count).length + 2 : 0)
      // la frise (L413) : les lots que le plan tient en cours ; jamais une sous-tâche. Elle tient sous le titre : le corps moins le retrait de l'id
      const cycle = isTask(f.lot) ? [] : cycleSegments(cycleOf({ reviewed: f.lot.reviewed === true, doing: f.lot.status === 'doing' }), columns - idWidth - 2)
      lines.push({
        kind: 'lot', id: f.lot.id, lead: leadOf(b, f), title: ellipsize(f.lot.title, Math.max(1, room)), state: stateOf(b, f), after, afterOwnLine,
        group: groupOf(f.lot), rank: b.ranks.get(f.lot)!, idWidth, stateWidth, ...(subs ? { subs } : {}), ...(cycle.length > 0 ? { cycle } : {}),
        height: (afterOwnLine ? 2 : 1) + (cycle.length > 0 ? 1 : 0),
      })
      // un lot replié cache ses descendants : leurs lots en cours manquent avec lui
      const caches = subs && !subs.open ? lotsOf(nodeOf.get(f.lot)?.children ?? []) : []
      const enCours = [f.lot, ...caches].filter(l => b.rankOf(l) === 0).length
      meta.push({ head, ...(f.depth > 0 ? { up: parents[f.depth - 1] } : {}), prio: b.ranks.get(f.lot) === 0, enCours })
      parents[f.depth] = lines.length - 1
    }
    if (b.hidden > 0) {
      const expanded = views[moreKey(b.project.project)] === true
      lines.push({ kind: 'more', project: b.project.project, hidden: b.hidden, behind: b.behind, expanded, height: 1 })
      meta.push({ head, prio: false, enCours: expanded ? 0 : lotsOf(b.tree.slice(LOTS_PER_PROJECT)).filter(l => b.rankOf(l) === 0).length })
    }
  }
  return { lines, meta }
}

/** Les lots qu'une ligne cache et qu'aucune autre ligne ne porte : les descendants d'un lot replié (à toute profondeur), le reste d'un projet derrière un bouton replié. */
const hides = (l: PanelLine): number => (l.kind === 'lot' ? (l.subs && !l.subs.open ? l.subs.total : 0) : l.kind === 'more' && !l.expanded ? l.behind : 0)

/** Les lignes à ajouter à `pris` pour montrer la ligne `i` : elle, ses parents (sous-lot) et le nom de son projet. */
const chaine = (meta: readonly Meta[], pris: ReadonlySet<number>, i: number): number[] => {
  const out: number[] = []
  for (let at: number | undefined = i; at !== undefined && !pris.has(at); at = meta[at]!.up) out.push(at)
  if (!pris.has(meta[i]!.head) && !out.includes(meta[i]!.head)) out.push(meta[i]!.head)
  return out
}

/**
 * La coupe « en cours d'abord » (L712), dans `budget` lignes : chaque ligne prioritaire (Meta.prio), dans l'ordre d'affichage et avec le nom de son projet, avant toute autre ligne de n'importe quel projet ;
 * puis, seulement si toutes ont tenu, le reste dans l'ordre, tant qu'il tient. Un nom de projet sans aucune de ses lignes n'apprend rien ; un bouton « + N lots » suit un lot gardé de son projet. `seulPrio` : s'arrêter après les prioritaires.
 */
type Pris = { pris: Set<number>; used: number }
const enCoursDAbord = (lines: readonly Ligne[], meta: readonly Meta[], budget: number, seulPrio = false, finis = false): Pris => {
  const pris = new Set<number>()
  let used = 0
  const prendre = (i: number) => {
    const c = chaine(meta, pris, i)
    const cout = c.reduce((n, j) => n + lines[j]!.height, 0)
    if (used + cout > budget) return
    c.forEach(j => pris.add(j))
    used += cout
  }
  meta.forEach((m, i) => m.prio && prendre(i))
  // tant qu'une ligne prioritaire manque, aucune autre ne prend la place, pas même une ligne plus courte qui tiendrait
  if (seulPrio || meta.some((m, i) => m.prio && !pris.has(i))) return { pris, used }
  // L1171 (D-65) : puis la ligne de chaque projet fini (sa barre), avant les autres lots ; L1205 : sans l'ordre des projets (`finis`), la ligne de chaque projet,
  // qui porte sa barre et son compte de lots non clos
  lines.forEach((l, i) => l.kind === 'project' && (l.clos || finis) && prendre(i))
  lines.forEach((l, i) => {
    if (pris.has(i) || (l.kind === 'project' && !l.folded && !l.error && !l.clos)) return
    if (l.kind === 'more' && !lines.some((o, j) => o.kind === 'lot' && pris.has(j) && meta[j]!.head === meta[i]!.head)) return
    prendre(i)
  })
  return { pris, used }
}

/** Les lots en cours que les lignes absentes de `montrees` portent ou cachent : ceux que le pied du panneau compte (L712). */
const enCoursHors = (meta: readonly Meta[], montrees: ReadonlySet<number>): number => meta.reduce((n, m, i) => n + (montrees.has(i) ? 0 : m.enCours), 0)

/**
 * Les lignes du panneau pour `columns` colonnes de corps et `height` lignes de corps : le titre et le pied en prennent deux ; si l'arbre est plus haut, une ligne de plus dit ce qui manque (horsVue).
 * Les premières lignes restent tant qu'elles montrent tous les lots en cours : un projet replié placé après la coupure garde sa ligne, de même que le bouton « + N lots » / « moins »
 * du projet que la coupure traverse. Sinon (L712), chaque lot en cours de chaque projet garde sa ligne, avec le nom de son projet, avant tout autre lot (enCoursDAbord).
 * `more` compte les lots non affichés, `enCours` ceux d'entre eux qui sont en cours.
 */
export const buildPanel = (input: PanelInput): Panel => {
  const { lines, meta } = panelLines(input)
  const strip = (ls: readonly Ligne[]): PanelLine[] => ls.map((x) => {
    const l: Partial<Ligne> = { ...x }
    delete l.height
    return l as PanelLine
  })

  const room = Math.max(1, input.height - 2)
  const total = lines.reduce((n, l) => n + l.height, 0)
  if (total <= room) return { lines: strip(lines), more: 0, enCours: 0, closHors: 0, projetsHors: { ouverts: 0, illisibles: 0 }, dossierHors: 0 }
  // L1205 : sans l'ordre des projets (`finis`), toute ligne de projet porte sa barre ; un projet déplié que la coupure traverse la garde, ses lots comptés dans « … +N »
  const isFoldedLine = (l: PanelLine) => l.kind === 'project' && (!!l.folded || !!l.clos || !!input.finis)
  const tail = (from: number) => lines.slice(from).filter(isFoldedLine) // les projets repliés (et finis, L1171) après la coupure gardent leur ligne
  const closHors = (montrees: ReadonlySet<number>) => lines.filter((l, i) => l.kind === 'project' && l.clos && !montrees.has(i)).length
  // L1119 : sans l'ordre des projets, l'arbre est le seul endroit où un projet se voit ; un projet à lots dont la ligne n'a pas tenu est compté, comme un projet fini
  const projetsHors = (montrees: ReadonlySet<number>) => {
    const absents = input.finis ? lines.filter((l, i): l is Extract<Ligne, { kind: 'project' }> => l.kind === 'project' && !l.clos && !montrees.has(i)) : []
    // l'erreur du cadence.yaml du dossier a une ligne d'erreur dans l'arbre sans être un projet (projectsOf) : jamais comptée comme un projet illisible (revue L1119, Codex 2)
    return { ouverts: absents.filter(l => !l.error).length, illisibles: absents.filter(l => !!l.error && !estLeDossier(l)).length }
  }
  const dossierHors = (montrees: ReadonlySet<number>) => lines.filter((l, i) => l.kind === 'project' && estLeDossier(l) && !montrees.has(i)).length
  const hors = (vues: ReadonlySet<number>) => ({ closHors: closHors(vues), projetsHors: projetsHors(vues), dossierHors: dossierHors(vues) })
  // la ligne qui garde sa place quand la coupure traverse un projet, jamais coupée avec ses lots : le bouton « + N lots » / « moins » (après un lot gardé)
  const reserved = (n: number) => {
    const last = lines[n - 1]
    const rest = lines.slice(n)
    const end = rest.findIndex(l => l.kind === 'project')
    return !last ? [] : (end < 0 ? rest : rest.slice(0, end)).filter(l => l.kind === 'more' && last.kind === 'lot')
  }
  const cost = (n: number) => lines.slice(0, n).reduce((s, l) => s + l.height, 0) + reserved(n).length + tail(n).length
  let kept = 0
  while (kept < lines.length && cost(kept + 1) <= room - 1) kept++
  while (kept > 0 && (cost(kept) > room - 1 || (lines[kept - 1]!.kind === 'project' && !isFoldedLine(lines[kept - 1]!) && reserved(kept).length === 0))) kept-- // un nom de projet sans aucun de ses lots n'apprend rien
  const keptBack = reserved(kept)
  const shownLines = [...lines.slice(0, kept), ...keptBack, ...tail(kept)]
  // des projets repliés plus nombreux que la place : on garde ce qui tient avec le pied, les lots des lignes retirées passent dans « … +N »
  const fits = shownLines.slice(0, Math.max(0, room - 1))
  const dropped = shownLines.slice(fits.length)
  // seuls les lots d'un projet replié ne sont pas des lignes : ceux d'un projet déplié retiré (L1205) sont déjà comptés avec les lignes coupées (cutLots)
  const droppedLots = dropped.reduce((n, l) => n + (l.kind === 'project' && l.folded ? l.count : 0), 0)
  // un bouton coupé avec son projet cachait des lots qu'aucune ligne ne compte, sous-lots compris : ils passent dans « … +N » comme les autres
  const cutButtons = lines.slice(kept).filter(l => l.kind === 'more' && !keptBack.includes(l)).reduce((n, l) => n + hides(l), 0)
  // un lot replié que la coupure retire emporte ses descendants à toute profondeur, qui ne sont plus des lignes : ils passent dans « … +N » avec lui
  const cutLots = lines.slice(kept).reduce((n, l) => n + (l.kind === 'lot' ? 1 + hides(l) : 0), 0)
  const montrees = new Set(fits.map(l => lines.indexOf(l)))
  const coupes = cutLots + droppedLots + cutButtons
  if (meta.every((m, i) => !m.prio || montrees.has(i))) {
    return { lines: strip(fits), more: coupes, enCours: enCoursHors(meta, montrees), ...hors(montrees) }
  }

  // la coupe laisserait un lot en cours sans ligne (L712, D-20) : les lots en cours d'abord, puis le reste ; ce qui manque est compté
  const { pris } = enCoursDAbord(lines, meta, room - 1, false, input.finis)
  const absents = lines.filter((_, i) => !pris.has(i))
  const more = absents.reduce((n, l) => n + (l.kind === 'lot' ? 1 + hides(l) : l.kind === 'project' ? (l.folded ? l.count : 0) : hides(l)), 0)
  return { lines: strip(lines.filter((_, i) => pris.has(i))), more, enCours: enCoursHors(meta, pris), ...hors(pris) }
}

export { horsVue } from './hors-vue' // L1119 : la ligne de pied vit dans son module (borne max-lines de lots.ts)

/**
 * La hauteur que l'arbre des lots demande dans le partage du panneau (L712), au plus `max` : celle qui montre chaque lot en cours de chaque projet avec le nom de son projet, plus la ligne
 * qui compte le reste ; sans lot en cours, celle qui montre une première ligne ; tout tient : la hauteur de tout l'arbre. Calculée sur la coupe elle-même (enCoursDAbord), qui garde ces lignes
 * à toute hauteur au moins égale : rien ne suppose que buildPanel montre davantage quand la hauteur grandit. Sans projet à montrer : 1, la ligne qui le dit.
 */
export const besoinArbre = (input: Omit<PanelInput, 'height'>, max: number): number => {
  const { lines, meta } = panelLines(input)
  if (lines.length === 0) return 1
  const total = lines.reduce((n, l) => n + l.height, 0)
  let { pris, used } = enCoursDAbord(lines, meta, Infinity, true)
  if (used === 0) {
    const premiere = lines.findIndex(l => l.kind !== 'project' || l.folded || l.error)
    pris = new Set(premiere < 0 ? [] : chaine(meta, new Set(), premiere))
    used = [...pris].reduce((n, j) => n + lines[j]!.height, 0)
  }
  // L1171 : la ligne de chaque projet fini, que la coupe prend juste après les lots en cours ; L1205 : sans l'ordre (`finis`), celle de chaque projet
  used += lines.filter((l, i) => l.kind === 'project' && (l.clos || input.finis) && !pris.has(i)).length
  return Math.min(max, total + 2, used + 3)
}

/** Une ligne de lot du panneau, telle que le dessin la porte ; le projet la date. */
export type PanelLot = Extract<PanelLine, { kind: 'lot' }>

/** Les rangées qu'une ligne de lot prend à l'écran : le lot, sa liste after: si elle passe à part, sa frise (L413). */
export const rowsOf = (l: Pick<PanelLot, 'afterOwnLine' | 'cycle'>): number => 1 + (l.afterOwnLine ? 1 : 0) + (l.cycle ? 1 : 0)

/** Lit une bascule de sous-lots postée par la région Client (L411 dans la région L402) : `key` doit être la clé openKey d'un lot du projet lu, sinon rien (la donnée vient du dessin, elle n'est pas crue). */
export const parseToggleAsk = (data: unknown, rows: readonly LotsRow[]): { project: string; key: string } | undefined => {
  if (typeof data !== 'object' || data === null) return undefined
  const d = data as Record<string, unknown>
  if (d.kind !== 'toggle' || typeof d.project !== 'string' || typeof d.key !== 'string') return undefined
  const row = rows.find(r => r.project === d.project && !r.error)
  return row && (row.lots ?? []).some(l => openKey(d.project as string, l.id) === d.key) ? { project: d.project, key: d.key } : undefined
}

/** Lit ce que la région Client a posté : un déplacement d'un projet, ou rien (la donnée vient du dessin, elle n'est pas crue). Les ids sont vérifiés plus loin, contre le tableau lu. */
export const parseMoveAsk = (data: unknown): (MoveAsk & { project: string }) | undefined => {
  if (typeof data !== 'object' || data === null) return undefined
  const d = data as Record<string, unknown>
  if (d.kind !== 'move' || typeof d.project !== 'string' || typeof d.id !== 'string' || typeof d.target !== 'string') return undefined
  return d.place === 'before' || d.place === 'after' ? { project: d.project, id: d.id, target: d.target, place: d.place } : undefined
}

// L449 : l'ordre des projets est dans projets.ts (sorti de ce fichier par L1171) ; ses noms restent exportés d'ici
export { movedText, parseProjectMoveAsk, priorityArgv, projectDetail, projectProgress, projectsOf } from './projets'
