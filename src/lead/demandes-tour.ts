// L1100 : les demandes ouvertes du registre (.cadence/demandes/D-<n>.json, du dossier du tour et de chaque projet) qu'aucun lot vivant du plan ne
// porte. Le moteur et cadence suivant ne lisent que les plans : une demande sans lot n'est jamais tirée (07-12 : 14 demandes ouvertes, aucune
// au plan). Le tour les signale, chacune avec la commande qui lui donne un lot ; il n'écrit rien, ni dans le registre ni dans le plan.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { OPTIONS_RAF } from '../../scripts/options-raf.mjs';
import { planLoader } from '../plan/plan-config.js';
import { readPending, type PendingWrite } from '../repo/repo-held.js';
import { truncate } from './lead.js';

const DEMANDES = join('.cadence', 'demandes');
const TEXT_MAX = 80;

/** L'état d'un lot vu par le tour : au plan, mis en attente (`raf add` sur une branche tenue), abandonné. */
type LotState = 'plan' | 'attente' | 'abandonné';

/** Un registre lu : son nom dans les lignes, son dossier, le chemin pour y aller depuis le dossier du tour, les lots de son plan (null : pas de plan). */
interface Registre {
  name: string;
  dir: string;
  cd: string;
  lots: Map<string, LotState> | null;
  pending: PendingWrite[];
  planError?: string;
}

/** Une demande du registre telle que le tour la juge : ouverte, ses lots (fichier, puis écritures en attente rejouées), réservée si elle n'existe qu'en attente. */
interface Demande {
  id: string;
  texte: string;
  etat: string;
  lots: string[];
  reservee?: true;
  /** Réservée par un `new` en attente alors que son D-n est déjà au registre : raf lui donnera le numéro suivant à l'application. */
  renumerotee?: true;
  illisible?: string;
}

/** « livree » est « livrée » (comme raf demande) : l'état comparé sans accents ni casse. */
const sansAccent = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const isOpen = (etat: string) => sansAccent(etat) === 'ouverte';

/** Les entrées D-<n>.json d'un registre, par numéro ; une entrée illisible est gardée, avec son erreur (son état n'est pas connu). */
function readEntries(dir: string): Demande[] {
  const reg = join(dir, DEMANDES);
  if (!existsSync(reg)) return [];
  let files: string[];
  try {
    files = readdirSync(reg).filter((f) => /^D-\d+\.json$/.test(f));
  } catch {
    return [];
  }
  return files.sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).map((f) => {
    const id = f.slice(0, -5);
    try {
      const e = JSON.parse(readFileSync(join(reg, f), 'utf8')) as { texte?: unknown; etat?: unknown; lots?: unknown };
      const lots = Array.isArray(e.lots) ? e.lots.filter((l): l is string => typeof l === 'string' && l.trim() !== '').map((l) => l.trim()) : [];
      return { id, texte: typeof e.texte === 'string' ? e.texte : '', etat: typeof e.etat === 'string' ? e.etat : '', lots };
    } catch (err) {
      return { id, texte: '', etat: '', lots: [], illisible: (err as Error).message.split('\n')[0]! };
    }
  });
}

/** L'écriture en attente lue avec la table d'options de raf : ses positionnels (commande d'abord) et ses options. */
function parsed(argv: string[]): { pos: string[]; values: Record<string, unknown> } | null {
  try {
    const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS_RAF, strict: false });
    return { pos: positionals, values: values as Record<string, unknown> };
  } catch {
    return null;
  }
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]).filter((x): x is string => typeof x === 'string');

/**
 * Rejoue sur les entrées lues les écritures du registre mises en attente (dans l'ordre) : `raf demande <D-n> lot|etat`, et `raf demande new` qui
 * réserve un D-n. Sans cela, une demande à qui le lead vient de donner un lot sur une branche tenue serait signalée « sans lot » jusqu'à l'application,
 * et le lead en créerait un second. Un `new` dont le D-n réservé est déjà pris dans le registre sera renuméroté à l'application : les écritures qui
 * le suivent et visent ce D-n vont à lui (comme carryRenumbered de raf demande).
 */
function withPending(entries: Demande[], pending: PendingWrite[]): Demande[] {
  const all = [...entries];
  const target = new Map(entries.map((e) => [e.id, e]));
  for (const w of pending) {
    const p = w.argv[0] === 'demande' ? parsed(w.argv) : null;
    if (p?.pos[0] !== 'demande') continue;
    if (p.pos[1] === 'new') {
      const e = reserved(w.argv, p.values, entries);
      if (e) {
        all.push(e);
        target.set(e.id, e);
      }
    } else applyWrite(target.get(p.pos[1] ?? ''), p.pos);
  }
  return all;
}

/** La demande que réserve un `raf demande new` en attente (D-n donné par `--id`), renumérotée si son D-n est déjà au registre. */
function reserved(argv: string[], values: Record<string, unknown>, entries: Demande[]): Demande | null {
  const id = typeof values.id === 'string' ? values.id : null;
  if (!id || !/^D-\d+$/.test(id)) return null;
  const at = argv.indexOf('--');
  return { id, texte: at >= 0 ? argv.slice(at + 1).join(' ') : '', etat: 'ouverte', lots: [...new Set(asList(values.lot))], reservee: true,
    ...(entries.some((x) => x.id === id) ? { renumerotee: true as const } : {}) };
}

/** `raf demande <D-n> lot <id>` ou `etat <état>` en attente, appliqué à sa demande. */
function applyWrite(e: Demande | undefined, pos: string[]): void {
  const [, , verb, arg] = pos;
  if (!e || e.illisible || !arg) return;
  if (verb === 'lot' && !e.lots.includes(arg)) e.lots.push(arg);
  else if (verb === 'etat' || verb === 'état') e.etat = arg;
}

const pendingOf = (root: string): PendingWrite[] => {
  try {
    return readPending(root);
  } catch {
    return []; // une attente illisible : raf la refuse à l'application, le tour juge sur le registre seul
  }
};

/** Les lots du plan de `root` (archives comprises), puis ceux que l'attente ajoute (`raf add`, id donné ou prévu) ou abandonne (`raf drop`). */
function planLots(root: string, pending: PendingWrite[]): Map<string, LotState> {
  const lots = new Map<string, LotState>(planLoader(root)().lots().map((l) => [l.id, l.status === 'dropped' ? 'abandonné' : 'plan']));
  for (const w of pending) pendingLot(lots, w);
  return lots;
}

/** Un `raf add` en attente met son lot (id donné ou prévu) en attente ; un `raf drop` en attente abandonne les siens. */
function pendingLot(lots: Map<string, LotState>, w: PendingWrite): void {
  const p = parsed(w.argv);
  if (p?.pos[0] === 'add') {
    const id = typeof p.values.id === 'string' ? p.values.id : w.prevu;
    if (id && !lots.has(id)) lots.set(id, 'attente');
  } else if (p?.pos[0] === 'drop') {
    for (const id of p.pos.slice(1)) if (lots.has(id)) lots.set(id, 'abandonné');
  }
}

/** Un registre : les lots de son plan s'il est un projet (`project`), son erreur de plan s'il ne se lit pas. */
function registre(dir: string, parent: string, name: string, project: boolean, pending: PendingWrite[]): Registre {
  const cd = relative(parent, dir).split(sep).join('/') || '.';
  if (!project) return { name, dir, cd, lots: null, pending };
  try {
    return { name, dir, cd, lots: planLots(dir, pending), pending };
  } catch (e) {
    return { name, dir, cd, lots: null, pending, planError: (e instanceof Error ? e.message : String(e)).split('\n')[0]! };
  }
}

/**
 * Le projet que nomme `name` dans `projet:Lnn` : le nom de sa ligne du tour (chemin depuis le dossier, `a/b` pour un projet imbriqué), sinon le nom
 * de son dossier quand un seul projet le porte ; deux projets imbriqués de même nom ne se devinent pas.
 */
function projectNamed(name: string, projects: Registre[]): Registre | null {
  const exact = projects.find((p) => p.name === name);
  if (exact) return exact;
  const byBase = projects.filter((p) => basename(p.dir) === name);
  return byBase.length === 1 ? byBase[0]! : null;
}

/** Ce que vaut un lot cité par une demande de `reg` : null quand il est un lot vivant (au plan ou en attente), sinon pourquoi il ne compte pas. */
function lotProblem(ref: string, reg: Registre, projects: Registre[]): string | null {
  const colon = ref.lastIndexOf(':');
  let where: Registre | null = reg;
  let id = ref;
  if (colon > 0) {
    where = projectNamed(ref.slice(0, colon), projects);
    id = ref.slice(colon + 1);
    if (!where) return `${ref} : projet inconnu du tour`;
  }
  if (!where.lots) {
    if (where.planError) return `${ref} : plan illisible (${where.planError})`;
    return `${ref} : sans projet (écrire <projet>:${id})`;
  }
  const state = where.lots.get(id);
  if (state === undefined) return `${ref} : absent du plan`;
  return state === 'abandonné' ? `${ref} : abandonné` : null;
}

/**
 * La commande qui donne un lot à la demande : créer le lot dans le projet s'il n'existe pas (raf add rend son id), puis le rattacher dans le registre de
 * la demande ; ou, déjà réglée ou à laisser, la clore. Le registre du dossier rattache un lot d'un projet sous la forme `projet:Lnn`.
 */
function gesture(d: Demande, reg: Registre): string {
  // son D-n visé maintenant serait celui de l'autre demande : la rattacher une fois l'attente appliquée, sous le numéro que raf dira
  if (d.renumerotee) return `${d.id} est déjà pris au registre, elle aura le numéro suivant : raf attente appliquer, puis raf demande <son D-n> lot <id>`;
  const quoted = (p: string) => (/^[\w./-]+$/.test(p) ? p : JSON.stringify(p));
  const close = `réglée ou à laisser : raf demande ${d.id} etat livrée "<preuve>" | abandonnée "<raison>"`;
  if (reg.lots || reg.planError) {
    return `lui donner un lot : ${reg.cd === '.' ? '' : `cd ${quoted(reg.cd)} && `}raf add "<titre>" (s'il n'existe pas), puis raf demande ${d.id} lot <id> ; ${close}`;
  }
  const back = reg.cd === '.' ? 'le dossier du tour' : quoted(reg.cd);
  return `lui donner un lot : cd <projet> && raf add "<titre>" (s'il n'existe pas), puis depuis ${back} : raf demande ${d.id} lot <projet>:<id> ; ${close}`;
}

/** La ligne d'une demande ouverte sans lot vivant (ou d'une entrée illisible), ou null quand un de ses lots la porte. */
function demandeLine(d: Demande, reg: Registre, projects: Registre[]): { line: string; illisible: boolean } | null {
  const head = `  ${reg.name} · ${d.id}${d.renumerotee ? ' (réservée en attente, renumérotée à l\'application)' : d.reservee ? ' (réservée, en attente)' : ''}`;
  if (d.illisible) return { line: `${head} illisible (${d.illisible}) : son état n'est pas connu — raf demande ${d.id}`, illisible: true };
  if (!isOpen(d.etat)) return null;
  const problems: string[] = [];
  for (const ref of d.lots) {
    const p = lotProblem(ref, reg, projects);
    if (p === null) return null;
    problems.push(p);
  }
  const why = problems.length ? problems.join(', ') : 'aucun lot';
  return { line: `${head} « ${truncate(d.texte.split('\n')[0]!.trim(), TEXT_MAX)} » : ${why} — ${gesture(d, reg)}`, illisible: false };
}

/**
 * Les lignes du tour (L1100) : un titre, puis une ligne par demande ouverte du registre du dossier `parent` et de celui de chaque projet (`projects`,
 * leurs racines git et leurs noms de ligne) dont aucun lot n'est vivant : aucun lot, ou chacun absent du plan, abandonné, d'un projet inconnu
 * ou d'un plan illisible. Un lot cité `Lnn` se cherche dans le plan du registre, `projet:Lnn` dans celui du projet nommé ; un lot mis en attente
 * (`raf add` sur une branche tenue) compte. Une entrée illisible a sa ligne. Rien quand toutes ont un lot.
 */
export function tourDemandeLines(parent: string, projects: { root: string; name: string }[], parentIsProject: boolean): string[] {
  const seen = new Set<string>();
  const regs: Registre[] = [];
  const add = (dir: string, name: string, project: boolean) => {
    const key = resolve(dir);
    if (seen.has(key)) return;
    seen.add(key);
    regs.push(registre(dir, parent, name, project, pendingOf(dir)));
  };
  // Le dossier du tour d'abord : son registre porte les demandes de plusieurs projets ; seul projet du tour, il garde le nom de sa ligne.
  const own = projects.find((p) => resolve(p.root) === resolve(parent));
  add(parent, own?.name ?? `${basename(resolve(parent))} (dossier)`, parentIsProject || own !== undefined);
  for (const p of projects) add(p.root, p.name, true);
  const withPlan = regs.filter((r) => r.lots || r.planError);
  const found = regs.flatMap((reg) => withPending(readEntries(reg.dir), reg.pending).flatMap((d) => demandeLine(d, reg, withPlan) ?? []));
  if (found.length === 0) return [];
  const n = found.filter((f) => !f.illisible).length, bad = found.length - n;
  const counts = [
    ...(n ? [`${n} demande${n > 1 ? 's' : ''} ouverte${n > 1 ? 's' : ''} sans lot au plan`] : []),
    ...(bad ? [`${bad} entrée${bad > 1 ? 's' : ''} illisible${bad > 1 ? 's' : ''}`] : []),
  ];
  return [`⚠ registre des demandes (.cadence/demandes) : ${counts.join(', ')} — le moteur et cadence suivant ne lisent que les plans`, ...found.map((f) => f.line)];
}
