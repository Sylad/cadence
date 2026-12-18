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
const sameRun = (a: { machine: string; projet: string; lot: string }, b: { machine: string; projet: string; lot: string }): boolean =>
  sameMachine(a.machine, b.machine) && a.lot === b.lot && (a.projet === '' || b.projet === '' || a.projet === b.projet)

type Run = EngineSeen['runs'][number]
type Releve = NonNullable<EngineSeen['releves']>[number]

/** Deux projets qui ne se contredisent pas : le même, ou l'un des deux inconnu. */
const projetsCompatibles = (a: string, b: string): boolean => a === '' || b === '' || a === b

/** 2e revue L1120 : le même run par son id (même machine, projets qui ne se contredisent pas : deux dépôts peuvent lancer un run à la même seconde). */
const sameId = (a: Run, b: Run): boolean =>
  a.run !== undefined && a.run === b.run && sameMachine(a.machine, b.machine) && projetsCompatibles(a.projet, b.projet)

/** Un run listé par une machine lue, vivant ou non ; un run sans lot est nommé par son id. */
const listedOf = (v: MachineView, r: MachineRun): Run => ({ machine: v.name, projet: projetOf(r.repo, r.lot), lot: r.lot ?? r.id, run: r.id })

/** Les runs vivants d'une machine lue (en cours, ou en quota tenu ; une question attend, elle ne tourne pas). */
const liveRunsOf = (v: MachineView): Run[] => v.runs.filter((r: MachineRun) => r.live).map(r => listedOf(v, r))

/**
 * 2e revue L1120 (majeur 1) : la lecture `v` dit-elle où en est le run `x` d'un relevé ? Seulement si elle n'est pas plus vieille que le relevé (lue
 * avant, elle ne sait rien de ce que le relevé a vu après elle : 55 s d'écart entre deux tirages, 15 min pour une source `file:`) ET si elle liste ce
 * run : même id ; ou, sans id au relevé, même lot dans le même projet, nommé des deux côtés. Une lecture qui ne liste pas le run ne prouve rien (sa
 * commande ne lit peut-être qu'un autre dépôt) ; le lot seul non plus (L5 fini dans un autre projet). Dans le doute le run reste (compté trop longtemps,
 * jamais trop peu) : le prochain relevé, ou ses 12 h, le retirent.
 */
const tells = (v: MachineView, x: Releve): boolean => {
  if (!sameMachine(v.name, x.machine) || v.readAt === null || v.readAt < x.at) return false
  return v.runs.some(r => {
    const l = listedOf(v, r)
    if (x.run !== undefined) return sameId(x, l)
    return r.lot === x.lot && x.projet !== '' && l.projet === x.projet
  })
}

/**
 * Revue L1120 : le moteur vu par le collecteur (`engine`), mêlé aux autres machines lues par la bande (`board`, hud.machines). Une machine lue et fraîche
 * dit ce qui y tourne : ses runs vivants comptent (une fois : même id, ou même lot et projet qu'un run déjà compté), et un run que le collecteur a pris
 * à son relevé gardé est remplacé par ce qu'elle en dit quand elle le liste sans être plus vieille que lui (`tells`) — fini depuis, il ne compte plus.
 * L'état et le journal du moteur gardent leurs runs. Une machine non lue (pas encore, injoignable, lecture trop vieille) est dite (`nonLues`) : la ligne
 * « puis-je fermer ? » ne dit pas « rien ne tourne ».
 */
export const withMachines = (engine: EngineSeen | null, board: MachinesBoard | null, now: number): EngineSeen | null => {
  const views = board?.remote ?? []
  if (views.length === 0) return engine
  const base: EngineSeen = engine ?? { runs: [], revues: 0, actif: false, at: null, illisible: false }
  const fresh = views.filter(v => isFresh(v, now))
  const releves = base.releves ?? []
  const told = (x: Releve) => fresh.some(v => tells(v, x))
  const duReleve = (r: Run, x: Releve) => sameMachine(x.machine, r.machine) && x.lot === r.lot && x.projet === r.projet
  const keptReleves = releves.filter(x => !told(x))
  const runs = base.runs.filter(r => !releves.some(x => duReleve(r, x) && told(x)))
  const counted = (l: Run) => runs.some(r => sameRun(r, l) || sameId(r, l))
  const live = fresh.flatMap(liveRunsOf).filter(l => !counted(l)).map(l => ({ machine: l.machine, projet: l.projet, lot: l.lot }))
  const nonLues = views.filter(v => !isFresh(v, now)).map(v => unreadOf(v, now))
  if (engine === null && live.length === 0 && nonLues.length === 0) return null
  // la date dite : la plus vieille source qui donne un run (l'état et le journal, un relevé gardé, une lecture de machine)
  const horsReleves = runs.filter(r => !keptReleves.some(x => duReleve(r, x))).length
  const fromEngine = horsReleves > 0 ? [base.atHorsReleves ?? base.at] : []
  const fromLive = fresh.filter(v => live.some(l => sameMachine(l.machine, v.name))).map(v => v.readAt)
  const dates = [...fromEngine, ...keptReleves.map(x => x.at), ...fromLive].filter((t): t is number => t !== null && t !== undefined)
  const at = dates.length > 0 ? Math.min(...dates) : base.at
  return { ...base, runs: [...runs, ...live], releves: keptReleves, at, ...(nonLues.length > 0 ? { nonLues } : {}) }
}
