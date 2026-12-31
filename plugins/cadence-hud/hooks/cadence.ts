import type { BancPassage, CadenceBoard, ClosedLot, EnCours, LotsBoard, LotsRow, Lu, PublicationTenue, RunEtat, TourLot } from '../types'
import { duree } from './banc'
import { chainOf } from './cycle'
import type { ChainStage, ChainStageName } from './cycle'
import { aToiOf } from './decisions'
import type { AToi, AToiInput } from './decisions'
import { lotsOf, runStateFr } from './format'
import { isTask } from './lots'
import { tenues } from './tenue'

// ── L888 : le panneau cadence (`/hud panneau`), partie A — module pur : lecture des états de cadence run, lots vivants et sections du panneau ─────────
// Rien n'y nomme un dossier, un projet ni une personne : tout vient des états de run, du plan (lead tour --json), du journal des livraisons et de cadence.yaml.

/**
 * Les états de `cadence run` d'un dossier de projets (python3 -I, argv[1] = le dossier de lancement de la session). cadence run écrit l'état d'un run à côté du
 * dépôt (`dirname(dépôt)/.cadence-run/<dépôt>-<id>.json`) : le dossier lui-même, son parent, et le dossier de chaque run inscrit au registre (`<foyer>/runs/`).
 * Un run clos par `--clore` est écarté ; un run non tenu par un processus vivant et sans écriture depuis 7 jours aussi. `leadUx` : la clé `lead.ux` du
 * cadence.yaml du dossier (`human` par défaut : le verdict UX attend la personne). Sortie : `{runs, leadUx}`. Lecture seule.
 */
export const RUN_STATES = `
import json, os, glob, re, sys, time, datetime

folder = os.path.abspath(sys.argv[1])
home = os.environ.get('CADENCE_HOME') or os.path.join(os.path.expanduser('~'), '.cadence', 'orchestrate')
KEEP = 7 * 24 * 3600

def read_json(path):
    try:
        with open(path, encoding='utf-8') as fh:
            return json.load(fh)
    except Exception:
        return None

def held_by(lock):
    # le verrou d'un run : un pid vivant, et le même processus quand son heure de démarrage est connue
    if not isinstance(lock, dict) or not isinstance(lock.get('pid'), int):
        return False
    try:
        os.kill(lock['pid'], 0)
    except Exception:
        return False
    start = lock.get('start')
    if start is None:
        return True
    try:
        with open('/proc/%d/stat' % lock['pid']) as fh:
            stat = fh.read()
        return stat[stat.rindex(')') + 2:].split()[19] == str(start)
    except Exception:
        return True

dirs = [os.path.join(folder, '.cadence-run'), os.path.join(os.path.dirname(folder), '.cadence-run')]
for entry in sorted(glob.glob(os.path.join(home, 'runs', '*.json'))):
    inscrit = read_json(entry)
    if isinstance(inscrit, dict) and isinstance(inscrit.get('fichier'), str):
        dirs.append(os.path.dirname(inscrit['fichier']))

runs, seen = [], set()
for d in dirs:
    if os.path.realpath(d) in seen:
        continue
    seen.add(os.path.realpath(d))
    # pas glob : il passe les noms qui commencent par un point, ceux des runs lancés d'un worktree .bb-… (L1139)
    for path in sorted(os.path.join(d, n) for n in (os.listdir(d) if os.path.isdir(d) else []) if n.endswith('.json')):
        st = read_json(path)
        if not isinstance(st, dict) or not isinstance(st.get('id'), str) or not isinstance(st.get('etat'), str) or st.get('clos'):
            continue
        try:
            mtime = os.stat(path).st_mtime
        except OSError:
            continue
        lock = read_json(path[:-5] + '.verrou')
        live = held_by(lock)
        if not live and time.time() - mtime > KEEP:
            continue
        etat = st['etat']
        if etat == 'en-cours' and not live:
            etat = 'interrompu'
        gates = st.get('portes') if isinstance(st.get('portes'), list) else []
        quota = st.get('quota') if isinstance(st.get('quota'), dict) else {}
        detail = str(st.get('detail') or '')
        runs.append({
            'id': st['id'], 'repo': str(st.get('depot') or st.get('repo') or ''), 'lot': st['lot'] if isinstance(st.get('lot'), str) else None,
            'lots': st['lots'] if isinstance(st.get('lots'), list) else None,
            'lots_sans_commit': st['lots_sans_commit'] if isinstance(st.get('lots_sans_commit'), list) else None,
            'etat': etat, 'live': live, 'role': lock.get('role') if live else None,
            'debut': st.get('debut') if isinstance(st.get('debut'), str) else None,
            'modele': st.get('modele') if isinstance(st.get('modele'), str) else None,
            'cout': st['cout_usd'] if isinstance(st.get('cout_usd'), (int, float)) else 0,
            'integre': st['integre'] if isinstance(st.get('integre'), str) else None,
            'portes': [g.get('ok') is True for g in gates if isinstance(g, dict)],
            'correction': st.get('correction_revue') is True,
            'visible': st['lot_visible'] if isinstance(st.get('lot_visible'), bool) else None,
            'question': detail[:600] if etat == 'attente' else None,
            'detail': detail.strip().split('\\n')[0][:240],
            'reprise': quota.get('reprise') if isinstance(quota.get('reprise'), str) else None,
            'vu': datetime.datetime.fromtimestamp(mtime, datetime.timezone.utc).isoformat(),
        })

lead_ux = 'human'
try:
    with open(os.path.join(folder, 'cadence.yaml'), encoding='utf-8') as fh:
        text = fh.read()
    block = re.search(r'^lead\\s*:[^\\n]*\\n((?:[ \\t]+[^\\n]*\\n?|[ \\t]*\\n)*)', text, re.M)
    found = re.search(r'^[ \\t]+ux\\s*:\\s*["\\']?(lead|human)\\b', block.group(1), re.M) if block else None
    if found:
        lead_ux = found.group(1)
except OSError:
    pass
print(json.dumps({'runs': runs, 'leadUx': lead_ux}))
`

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const isRunRecord = (r: unknown): r is Record<string, unknown> & { id: string; etat: string; vu: string } =>
  typeof r === 'object' && r !== null && ['id', 'etat', 'vu'].every(k => typeof (r as Record<string, unknown>)[k] === 'string')

/** L1346 : les passagers d'une fournée restés sans commit, tels que l'état les dit ; rien sinon. */
const sansCommitOf = (v: unknown): { lots_sans_commit?: string[] } => (Array.isArray(v) ? { lots_sans_commit: v.filter((l): l is string => typeof l === 'string') } : {})

/** Un état lu, chaque champ mal formé ramené à son défaut. */
const toRun = (x: Record<string, unknown> & { id: string; etat: string; vu: string }): RunEtat => ({
  id: x.id, repo: str(x.repo) ?? '', lot: str(x.lot), ...lotsOf(x.lots), ...sansCommitOf(x.lots_sans_commit), etat: x.etat, live: x.live === true, role: str(x.role), debut: str(x.debut), modele: str(x.modele),
  cout: num(x.cout), integre: str(x.integre), portes: Array.isArray(x.portes) ? x.portes.map(p => p === true) : [], correction: x.correction === true,
  visible: typeof x.visible === 'boolean' ? x.visible : null, question: str(x.question), detail: str(x.detail) ?? '', reprise: str(x.reprise), vu: x.vu,
})

/** La sortie de RUN_STATES ; une sortie illisible lève (le panneau dit « lecture impossible »), un état mal formé est sauté. */
export const parseRunStates = (stdout: string): { runs: RunEtat[]; leadUx: 'human' | 'lead' } => {
  const raw: unknown = JSON.parse(stdout)
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { runs?: unknown }).runs)) throw new Error('sortie sans runs')
  const o = raw as { runs: unknown[]; leadUx?: unknown }
  return { runs: o.runs.filter(isRunRecord).map(toRun), leadUx: o.leadUx === 'lead' ? 'lead' : 'human' }
}

// ── formats ─────────────────────────────────────────────────────────────────────────────────────────────────────

const pad = (n: number): string => String(n).padStart(2, '0')
/** « 11 h 25 » : l'heure locale. */
export const heure = (at: number): string => {
  const d = new Date(at)
  return `${d.getHours()} h ${pad(d.getMinutes())}`
}
/** Le jour local AAAA-MM-JJ. */
export const jourDe = (at: number): string => {
  const d = new Date(at)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
/** « 12,78 $ » */
export const dollars = (usd: number): string => `${usd.toFixed(2).replace('.', ',')} $`

/** « depuis 11 h 05 » (aujourd'hui), « depuis le 22-11 » (un autre jour) ; un jour seul (AAAA-MM-JJ) d'aujourd'hui : « depuis aujourd'hui ». '' si illisible. */
export const depuis = (since: string | null | undefined, now: number): string => {
  if (!since) return ''
  const dayOnly = /^\d{4}-\d\d-\d\d$/.test(since)
  const t = dayOnly ? Date.parse(`${since}T12:00:00`) : Date.parse(since)
  if (!Number.isFinite(t)) return ''
  const day = dayOnly ? since : jourDe(t)
  if (day === jourDe(now)) return dayOnly ? "depuis aujourd'hui" : `depuis ${heure(t)}`
  return `depuis le ${day.slice(8, 10)}-${day.slice(5, 7)}`
}

const projectOf = (repo: string): string => repo.split('/').filter(Boolean).pop() ?? ''
const plural = (n: number, word: string): string => `${n} ${word}${n > 1 ? 's' : ''}`

// ── lots vivants et leur chaîne ─────────────────────────────────────────────────────────────────────────────────

/** Un lot vivant : un lot qu'au moins un cadence run récent a joué et que le parcours n'a pas fini (pas encore livré). */
export type LotVivant = { project: string; lot: string; runs: RunEtat[]; plan?: TourLot; closed?: ClosedLot; row?: LotsRow }

const byStart = (a: RunEtat, b: RunEtat): number => (a.debut ?? a.vu).localeCompare(b.debut ?? b.vu)

/** Les états d'un run qui n'est pas fini (« interrompu » : un « en-cours » sans processus, qui se reprend). */
const REPRENABLES = new Set(['en-cours', 'interrompu', 'attente', 'quota'])

/** Les lots qu'un run a joués (la règle de `lotsJoues`, scripts/fournee-run.mjs) : le porteur et les passagers, sauf ceux qu'un run fini a laissés sans commit. */
const lotsJoues = (r: RunEtat): (string | null)[] => {
  const sans = REPRENABLES.has(r.etat) ? [] : r.lots_sans_commit ?? []
  return (r.lots ?? [r.lot]).filter(l => l === r.lot || !sans.includes(l!))
}

/**
 * Les lots vivants, les runs joués d'abord puis le plus récent : les runs du même projet (dossier du dépôt) et du même lot, rapprochés du plan quand le tour le connaît.
 * Sortent : un lot livré (il passe dans « Livré aujourd'hui »), un lot clos d'un projet qui ne livre pas (`delivering` connu), un lot que le plan ne tient plus ouvert
 * ni clos (abandonné), un lot remis à faire sans run vivant. Sans plan lisible, chaque lot de run reste.
 */
export const lotsVivants = (runs: readonly RunEtat[], board: LotsBoard | null, delivering: ReadonlySet<string> | null): LotVivant[] => {
  const groups = new Map<string, RunEtat[]>()
  for (const r of runs.filter(x => x.lot)) {
    for (const lot of lotsJoues(r)) {
      const key = `${projectOf(r.repo)}\u0000${lot}`
      groups.set(key, [...(groups.get(key) ?? []), r])
    }
  }
  const out = [...groups].flatMap(([key, list]) => {
    const [project, lot] = key.split('\u0000') as [string, string]
    return vivant(project, lot, [...list].sort(byStart), board, delivering)
  })
  const lastSeen = (v: LotVivant): string => v.runs.at(-1)!.vu
  return out.sort((a, b) => Number(b.runs.at(-1)!.live) - Number(a.runs.at(-1)!.live) || lastSeen(b).localeCompare(lastSeen(a)))
}

/** Le lot vivant de ces runs, rapproché du plan ; aucun quand le parcours l'a fini ou abandonné (lotsVivants). */
const vivant = (project: string, lot: string, runs: RunEtat[], board: LotsBoard | null, delivering: ReadonlySet<string> | null): LotVivant[] => {
  const row = board?.rows.find(r => r.project === project && !r.error)
  const plan = row?.lots?.find(l => l.id === lot && !isTask(l))
  const closed = row?.closed?.find(c => c.id === lot)
  if (isGone({ project, runs, row, plan, closed }, delivering)) return []
  return [{ project, lot, runs, ...(plan ? { plan } : {}), ...(closed ? { closed } : {}), ...(row ? { row } : {}) }]
}

/** Livré, clos d'un projet qui ne livre pas, ni ouvert ni clos au plan (abandonné), remis à faire sans run vivant. */
const isGone = ({ project, runs, row, plan, closed }: { project: string; runs: RunEtat[]; row?: LotsRow | undefined; plan?: TourLot | undefined; closed?: ClosedLot | undefined }, delivering: ReadonlySet<string> | null): boolean => {
  if (closed) return closed.delivered === true || (delivering !== null && !delivering.has(project))
  if (!row) return false
  return !plan || (plan.status === 'todo' && !runs.at(-1)!.live)
}

/** La chaîne d'un lot vivant (cycle.ts) à partir de ses runs, du plan (quand le tour connaît le projet) et du journal des livraisons. */
export const chainOfLot = (v: LotVivant, delivering: ReadonlySet<string> | null, redDeliveries: ReadonlySet<string>): ChainStage[] => {
  const p = v.plan ?? v.closed
  const plan = v.row
    ? {
        ...(v.plan?.review ? { review: v.plan.review } : {}),
        ...(v.plan?.ux ? { ux: v.plan.ux } : {}),
        visible: p?.visible === true,
        ...(p?.qa ? { qa: p.qa } : {}),
        ...(v.closed ? { closed: true } : {}),
      }
    : undefined
  return chainOf({
    runs: v.runs,
    ...(plan ? { plan } : {}),
    runVisible: v.runs.at(-1)!.visible,
    ...(delivering ? { delivering: delivering.has(v.project) } : {}),
    deliveryRed: redDeliveries.has(v.project),
  })
}

type Wait = [what: string, since: string | null]

/** L1188 : une question plus ancienne, sur un lot que le plan dit clos (done), n'est plus à la personne : c'est le run qui reste à clore. */
export const QUESTION_PERIMEE_MS = 48 * 3600_000
/** Le plan non lu, ou le lot encore ouvert : `closed` est absent et la question reste. */
const questionPerimee = (v: LotVivant, now: number): boolean =>
  v.closed !== undefined && v.runs.at(-1)!.etat === 'attente' && now - Date.parse(v.runs.at(-1)!.vu) > QUESTION_PERIMEE_MS

/** Ce qu'attend un lot dont une étape est rouge : la personne (run ou porte), une correction, une nouvelle livraison. */
const RED_WAIT: Record<ChainStageName, (v: LotVivant, last: RunEtat) => Wait> = {
  Run: (_v, last) => [`ta décision (run ${runStateFr(last.etat)})`, last.vu],
  Porte: (_v, last) => [`ta décision (${runStateFr(last.etat)})`, last.vu],
  Code: v => ['une correction (revue de code non conforme)', v.plan?.review?.date ?? null],
  UX: v => ['une correction (verdict UX non conforme)', v.plan?.ux?.date ?? null],
  Livraison: v => ['une nouvelle livraison (livraison rouge)', v.closed?.finished ?? null],
  QA: v => ['une correction (QA non conforme)', v.closed?.qa?.date ?? null],
}

/** Le run en cours : une question, le quota, une porte rouge rendue à la session, ou le travail. */
const runWait = (last: RunEtat, porteCurrent: boolean): Wait => {
  if (last.etat === 'attente') return ['ta réponse à la question du run', last.vu]
  if (last.role === 'attente') return [`le quota${last.reprise ? ` (reprise ${heure(Date.parse(last.reprise))})` : ''}`, last.vu]
  if (porteCurrent) return [`la porte (correction ${last.portes.filter(ok => !ok).length})`, last.debut]
  return [`le run${last.modele ? ` (${last.modele})` : ''}`, last.debut]
}

/** Les revues en cours : la passe est le nombre de runs intégrés du lot ; depuis l'intégration du dernier. */
const reviewWait = (v: LotVivant, code: boolean, ux: boolean): Wait => {
  const integrated = v.runs.filter(r => r.etat === 'integre')
  const what = code && ux ? '2 revues' : code ? 'la revue de code' : 'le verdict UX'
  return [`${what} (passe ${Math.max(1, integrated.length)})`, integrated.at(-1)?.vu ?? null]
}

const waitOf = (v: LotVivant, chain: readonly ChainStage[], now: number): Wait => {
  const last = v.runs.at(-1)!
  if (questionPerimee(v, now)) return ['la clôture du run (question périmée : lot clos)', last.vu]
  const red = chain.find(s => s.state === 'red')
  if (red) return RED_WAIT[red.name](v, last)
  const current = (name: ChainStageName) => chain.find(s => s.name === name)?.state === 'current'
  if (current('Run')) return runWait(last, current('Porte'))
  if (current('Code') || current('UX')) return reviewWait(v, current('Code'), current('UX'))
  if (current('Livraison')) return ['la livraison', v.closed?.finished ?? null]
  if (current('QA')) return ['la QA', v.closed?.deliveredOn ?? null]
  return ['la suite du parcours', null]
}

/** Ce que le lot attend et depuis quand, son sha livrable : « Attend : 2 revues (passe 2) depuis 11 h 05 · livrable 7108df7 ». */
export const attenteOf = (v: LotVivant, chain: readonly ChainStage[], now: number): string => {
  const [what, since] = waitOf(v, chain, now)
  const when = depuis(since, now)
  const sha = v.runs.filter(r => r.etat === 'integre').at(-1)?.integre
  return `Attend : ${what}${when ? ` ${when}` : ''}${sha ? ` · livrable ${sha.slice(0, 7)}` : ''}`
}

// ── les sections du panneau ─────────────────────────────────────────────────────────────────────────────────────

export type LotView = { project: string; lot: string; cost: string; duration: string; chain: ChainStage[]; attente: string }
export type Section<T> = { items: T[]; errors: string[] }
export type Bloquant = { kind: 'banc' | 'tenue'; title: string; project: string | null; detail: string }
export type Livre = { project: string; lot: string; qa: string; ok: boolean | null }
export type Fond = { name: string; text: string }

export type CadenceView = {
  /** « 11 h 25 · 2 créneaux pris sur 3 » : l'heure de la dernière lecture, puis les créneaux pris (null avant la première lecture ; L1329 : l'heure seule quand `places` les remplace). */
  header: string | null
  /** L1329 : la ligne des places du moteur de lots, par machine, quand il vit ; ou que ses places sont inconnues ; null sans moteur. */
  places: string | null
  aToi: Section<AToi>
  enCours: Section<LotView>
  bloquants: Section<Bloquant>
  /** null : aucune source déclarée (clé hud.fond). */
  fond: Section<Fond> & { declared: boolean }
  livres: Section<Livre>
}

export type CadenceInput = {
  board: CadenceBoard | null
  /** Les créneaux pris et le plafond appliqué, lus du registre comme lead tour (runs vivants, sessions du lead, plafond-lead.json) par le collecteur de la bande. */
  slots: { taken: number; cap: number; /** L1329 : les places du moteur de lots quand il vit (engineSlotsLine), à la place des créneaux d'ici ; `unknown` : ce qui les suit sans relevé (placesUnknown). */ engine?: string | null; unknown?: string }
  banc: BancPassage[] | null
  /** L888/t1 (A8) : pourquoi la dernière lecture du banc a échoué ; null (ou absent) quand elle a réussi. */
  bancError?: string | null
  enCours: EnCours | null
  /** L956 : les publications ouvertes lues par le collecteur de la bande ; absentes, aucune. */
  publications?: PublicationTenue[]
  now: number
}

const impossible = (what: string, error: string): string => `lecture impossible : ${what} (${error})`
const failure = (what: string, read: Lu<unknown> | null | undefined): string | null => (read && !read.ok ? impossible(what, read.error) : null)
const only = (...e: (string | null)[]): string[] => e.filter((x): x is string => x !== null)
const value = <T,>(read: Lu<T> | null | undefined): T | null => (read?.ok ? read.value : null)

/** Les lots non publiés que retient un banc, d'après les plans : « 2.0.19 et 15 lots », avec le projet qui publie. */
const retenus = (candidat: string, rows: readonly LotsRow[]): { text: string; project: string | null } => {
  const publishing = rows.filter(r => r.unpublished && r.unpublished.lots.length > 0)
  const lots = publishing.reduce((n, r) => n + r.unpublished!.lots.length, 0)
  return { text: `Retient ${candidat}${lots > 0 ? ` et ${plural(lots, 'lot')}` : ''}`, project: publishing.map(r => r.project).join(', ') || null }
}

const jjmm = (day: string): string => `${day.slice(8, 10)}-${day.slice(5, 7)}`

/** L956 : d'abord les dépôts tenus (publication ouverte, banc en cours), avec ce qui reste bloqué ; puis le banc. */
const bloquantsOf = (input: CadenceInput, rows: readonly LotsRow[]): Bloquant[] => [
  ...tenues(input.publications ?? [], null).map((t): Bloquant => ({ kind: 'tenue', title: t.titre, project: null, detail: t.detail })),
  ...bancBloquants(input, rows),
]

/** Le banc en cours (« cadence tenu par le banc … », ce qu'il bloque et ce qu'il retient), sinon le dernier passage s'il est rouge. */
const bancBloquants = (input: CadenceInput, rows: readonly LotsRow[]): Bloquant[] => {
  const e = input.enCours
  if (e) {
    const r = retenus(e.candidat, rows)
    const t = tenues([], e)[0]!
    return [{ kind: 'tenue', title: t.titre, project: r.project, detail: `${t.detail} · ${r.text} · lancé à ${heure(Date.parse(e.debut))}` }]
  }
  const last = input.banc?.at(-1)
  if (!last || last.vert) return []
  const r = retenus(last.candidat, rows)
  const t = Date.parse(last.date)
  const rouges = last.rouges.length > 0 ? ` : ${last.rouges.slice(0, 3).join(', ')}` : ''
  const quand = jourDe(t) === jourDe(input.now) ? `à ${heure(t)}` : `le ${jjmm(jourDe(t))} à ${heure(t)}`
  return [{ kind: 'banc', title: `Banc rouge${rouges}`, project: r.project, detail: `${r.text} · lancé ${quand}` }]
}

/** Les lots que le plan dit livrés ce jour, avec leur QA. */
const livresOf = (rows: readonly LotsRow[], now: number): Livre[] => {
  const today = jourDe(now)
  return rows.flatMap(r =>
    (r.closed ?? [])
      .filter(c => c.delivered && (c.deliveredOn ?? c.finished) === today)
      .map(c => ({ project: r.project, lot: c.id, qa: !c.qa ? 'QA à faire' : c.qa.ok ? 'QA conforme' : 'QA non conforme', ok: c.qa ? c.qa.ok : null })),
  )
}

const fondOf = (fond: CadenceBoard['fond'] | undefined): CadenceView['fond'] => {
  const sources = fond?.sources ?? []
  return {
    declared: fond != null,
    items: sources.filter(s => s.error === null).map(s => ({ name: s.name, text: s.text ?? '' })),
    errors: sources.filter(s => s.error !== null).map(s => `${s.name} · lecture impossible : ${s.error!}`),
  }
}

/** La vue d'un lot vivant : coût de ses runs, temps depuis le premier, chaîne et attente. Le coût d'une fournée est au porteur seul (L1346). */
const lotView = (v: LotVivant, chain: ChainStage[], now: number): LotView => {
  const first = v.runs[0]!
  const start = Date.parse(first.debut ?? first.vu)
  const duration = Number.isFinite(start) ? duree(now - start) : ''
  const siens = v.runs.filter(r => r.lot === v.lot)
  const cost = siens.length ? dollars(siens.reduce((n, r) => n + r.cout, 0)) : `compté sur ${lastOf(v).lot}`
  return { project: v.project, lot: v.lot, cost, duration, chain, attente: attenteOf(v, chain, now) }
}

type Chained = { v: LotVivant; chain: ChainStage[] }
const lastOf = (v: LotVivant): RunEtat => v.runs.at(-1)!

type Boards = { leadUx: 'human' | 'lead'; board: CadenceBoard | null; tour: LotsBoard | null }

/** Une seule chaîne par run (L1346) : la question ou la décision d'une fournée se dit une fois, au porteur s'il est encore là. */
const uneParRun = (chains: readonly Chained[]): Chained[] => {
  const parRun = new Map<string, Chained>()
  for (const c of chains) {
    const r = lastOf(c.v), key = `${c.v.project}\u0000${r.id}`
    if (!parRun.has(key) || r.lot === c.v.lot) parRun.set(key, c)
  }
  return [...parRun.values()]
}

/** « À toi » : les questions (sauf périmées) et les runs rendus des lots vivants, les verdicts UX qui attendent la personne, les livraisons en échec,
 * les lots à décider. */
const aToiInputOf = (chains: readonly Chained[], { leadUx, board, tour }: Boards, now: number): AToiInput => ({
  questions: uneParRun(chains.filter(({ v }) => lastOf(v).etat === 'attente' && !questionPerimee(v, now)))
    .map(({ v }) => ({ project: v.project, lot: v.lot, run: lastOf(v).id, question: lastOf(v).question, since: lastOf(v).vu })),
  rendus: uneParRun(chains.filter(({ v, chain }) => lastOf(v).etat !== 'attente' && !lastOf(v).live && chain.slice(0, 2).some(s => s.state === 'red')))
    .map(({ v }) => ({ project: v.project, lot: v.lot, run: lastOf(v).id, etat: lastOf(v).etat, detail: lastOf(v).detail, since: lastOf(v).vu })),
  ux: leadUx === 'human' ? chains.filter(({ v, chain }) => v.plan?.visible && chain[3]!.state === 'current').map(({ v }) => ({ project: v.project, lot: v.lot, since: v.runs.filter(r => r.etat === 'integre').at(-1)?.vu ?? null })) : [],
  failed: value(board?.failed) ?? [],
  decider: (tour?.rows ?? []).flatMap(r => (r.lots ?? []).filter(l => l.decide && !isTask(l)).map(l => ({ project: r.project, lot: l.id, title: l.title, since: l.decide!.since ?? null }))),
})

/** Les projets qui livrent (un journal de livraison ; null : journal illisible, on ne sait pas) et ceux dont la dernière livraison est rouge. */
const deliveriesOf = (last: readonly { project: string; status: string }[] | null): { delivering: Set<string> | null; red: Set<string> } => ({
  delivering: last ? new Set(last.map(d => d.project)) : null,
  red: new Set((last ?? []).filter(d => d.status === 'rouge').map(d => d.project)),
})

const errorsOf = (board: CadenceBoard | null) => ({
  runs: failure('états des cadence run', board?.runs),
  tour: failure('plans (cadence lead tour)', board?.tour),
  failed: failure('livraisons en échec', board?.failed),
  last: failure('journal des livraisons', board?.last),
})

/** Le panneau entier, à partir de ce qui a été lu. Une source illisible se dit sur chaque section qu'elle nourrit (A8), jamais une section vide. */
/** L'heure de la lecture et les créneaux d'ici ; L1329 : quand le moteur vit, ses places les remplacent, sur leur propre ligne (46 colonnes ne les tiennent pas). */
const headOf = (at: number, { taken, cap, engine, unknown }: CadenceInput['slots']): Pick<CadenceView, 'header' | 'places'> => ({
  header: engine ? heure(at) : `${heure(at)} · ${taken} créneau${taken > 1 ? 'x' : ''} pris sur ${cap}`,
  places: engine || unknown || null,
})

export const buildCadence = (input: CadenceInput): CadenceView => {
  const { board, now } = input
  const runsRead = value(board?.runs)
  const tour = value(board?.tour)
  const { delivering, red } = deliveriesOf(value(board?.last))
  const errors = errorsOf(board)
  const chains: Chained[] = lotsVivants(runsRead?.runs ?? [], tour, delivering).map(v => ({ v, chain: chainOfLot(v, delivering, red) }))
  const rows = tour?.rows ?? []
  return {
    ...(board ? headOf(board.at, input.slots) : { header: null, places: null }),
    aToi: { items: aToiOf(aToiInputOf(chains, { leadUx: runsRead?.leadUx ?? 'human', board, tour }, now)), errors: only(errors.runs, errors.tour, errors.failed) },
    enCours: { items: chains.map(({ v, chain }) => lotView(v, chain, now)), errors: only(errors.runs, errors.tour, errors.last) },
    bloquants: { items: bloquantsOf(input, rows), errors: only(input.bancError ? impossible('banc', input.bancError) : null, errors.tour) },
    fond: fondOf(board?.fond),
    livres: { items: livresOf(rows, now), errors: only(errors.tour) },
  }
}

/** Le titre d'une section et son compte : « À toi · 2 », « En cours · 1 lot ». */
export const sectionTitle = (name: 'À toi' | 'En cours' | 'Bloquants' | 'En fond' | "Livré aujourd'hui", n: number): string => (name === 'En cours' ? `En cours · ${plural(n, 'lot')}` : `${name} · ${n}`)
