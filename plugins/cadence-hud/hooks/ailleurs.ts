import type { EngineSeen, MachineRun, MachinesBoard, MachineView } from '../types'
import { duration, ENGINE_STALE_MS } from './format'

// Revue L1120 (majeurs) : ce que la bande dit des autres machines ne vient plus seulement des relevés gardés par les tirages (runs-vus, lus par le
// collecteur) : sans clé `moteur:`, aucun tirage n'en écrit (premier avis, défaut 1), et entre deux tirages un run lancé ou fini ne s'y voit pas (second
// avis, défaut 2). La bande lit elle-même les machines de `hud.machines` (machines-pane.tsx, pollMachines) ; ce module, pur, mêle cette lecture à ce
// que le collecteur a vu du moteur.

/** Le projet d'un run lu par `--liste` : le dossier de son dépôt, sans le préfixe d'un clone de machine (« .bb-cadence-L1193 » : cadence) ; '' sans dépôt. */
export const projetOf = (repo: string | null, lot: string | null): string => {
  const name = repo?.split('/').filter(Boolean).pop() ?? ''
  const clone = /^\.[A-Za-z0-9]+-(.+)$/.exec(name)
  if (!clone) return name
  const rest = clone[1]!
  const suffix = lot ? `-${lot.replace(/\//g, '_')}` : ''
  return suffix && rest.endsWith(suffix) ? rest.slice(0, -suffix.length) : rest
}

/** Une lecture de machine fraîche : sans erreur, datée, de moins d'ENGINE_STALE_MS. */
const isFresh = (v: MachineView, now: number): boolean => v.error === null && v.readAt !== null && now - v.readAt <= ENGINE_STALE_MS

/** Ce que la bande dit d'une machine non lue : son nom et pourquoi (son erreur, ou l'âge de sa lecture). */
const unreadOf = (v: MachineView, now: number): string => {
  if (v.error !== null) {
    const e = v.error.split('\n')[0] ?? ''
    return `${v.name} (${e.length > 120 ? `${e.slice(0, 119)}…` : e})`
  }
  return v.readAt === null ? `${v.name} (pas encore lue)` : `${v.name} (lue il y a ${duration(now - v.readAt)})`
}

const sameMachine = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** Le même run, vu de deux sources : même machine sans la casse, même lot, et même projet quand les deux le nomment. */
const sameRun = (a: EngineSeen['runs'][number], b: EngineSeen['runs'][number]): boolean =>
  sameMachine(a.machine, b.machine) && a.lot === b.lot && (a.projet === '' || b.projet === '' || a.projet === b.projet)

/** Les runs vivants d'une machine lue (en cours, ou en quota tenu ; une question attend, elle ne tourne pas) ; un run sans lot est nommé par son id. */
const liveRunsOf = (v: MachineView): EngineSeen['runs'] =>
  v.runs.filter((r: MachineRun) => r.live).map(r => ({ machine: v.name, projet: projetOf(r.repo, r.lot), lot: r.lot ?? r.id }))

/**
 * Revue L1120 : le moteur vu par le collecteur (`engine`), mêlé aux autres machines lues par la bande (`board`, hud.machines). Une machine lue et fraîche
 * dit ce qui y tourne : ses runs vivants comptent, et les runs que le collecteur a pris à son relevé gardé (plus vieux) sont remplacés — un run fini
 * depuis ne compte plus, un run lancé depuis compte. L'état et le journal du moteur gardent leurs runs (un même run n'est compté qu'une fois). Une
 * machine non lue (pas encore, injoignable, lecture trop vieille) est dite (`nonLues`) : la ligne « puis-je fermer ? » ne dit pas « rien ne tourne ».
 */
export const withMachines = (engine: EngineSeen | null, board: MachinesBoard | null, now: number): EngineSeen | null => {
  const views = board?.remote ?? []
  if (views.length === 0) return engine
  const base: EngineSeen = engine ?? { runs: [], revues: 0, actif: false, at: null, illisible: false }
  const fresh = views.filter(v => isFresh(v, now))
  const replaced = (r: { machine: string }) => fresh.some(v => sameMachine(v.name, r.machine))
  const releves = base.releves ?? []
  const runs = base.runs.filter(r => !(replaced(r) && releves.some(x => sameRun(x, r) && x.projet === r.projet)))
  const keptReleves = releves.filter(x => !replaced(x))
  const live = fresh.flatMap(liveRunsOf).filter(l => !runs.some(r => sameRun(r, l)))
  const nonLues = views.filter(v => !isFresh(v, now)).map(v => unreadOf(v, now))
  if (engine === null && live.length === 0 && nonLues.length === 0) return null
  // la date dite : la plus vieille source qui donne un run (l'état et le journal, un relevé gardé, une lecture de machine)
  const fromEngine = runs.length > keptReleves.length ? [base.atHorsReleves ?? base.at] : []
  const fromLive = fresh.filter(v => live.some(l => sameMachine(l.machine, v.name))).map(v => v.readAt)
  const dates = [...fromEngine, ...keptReleves.map(x => x.at), ...fromLive].filter((t): t is number => t !== null && t !== undefined)
  const at = dates.length > 0 ? Math.min(...dates) : base.at
  return { ...base, runs: [...runs, ...live], releves: keptReleves, at, ...(nonLues.length > 0 ? { nonLues } : {}) }
}
