// L1100 : les demandes ouvertes du registre (.cadence/demandes/D-<n>.json, du dossier du tour et de chaque projet) qu'aucun lot vivant du plan ne
// porte. Le moteur et cadence suivant ne lisent que les plans : une demande sans lot n'est jamais tirée (07-12 : 14 demandes ouvertes, aucune
// au plan). Le tour les signale, chacune avec la commande qui lui donne un lot ; il n'écrit rien, ni dans le registre ni dans le plan.
import { realpathSync } from 'node:fs';
import { basename, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { OPTIONS_RAF } from '../../scripts/options-raf.mjs';
import { refusArguments } from '../plan/arguments-raf.js';
import { isOpenDemande, readRegistre } from '../plan/demandes-registre.js';
import { planLoader } from '../plan/plan-config.js';
import { pause } from '../plan/plan-lock.js';
import { holderHere, pendingBusy, readPending, type PendingWrite } from '../repo/repo-held.js';
import { truncate } from './lead.js';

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
  /** Les entrées du registre lues dans le même instantané que l'attente et le plan. */
  entries: Demande[];
  /** Le dossier .cadence/demandes existe mais ne se lit pas. */
  registryError?: string;
  /** À chaque essai, l'attente était en cours d'application (verrou posé) ou avait changé : aucun instantané sûr, ses demandes ne sont pas jugées. */
  unstable?: 'verrou' | 'attente';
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
  /** Entrée du registre dont le D-n est aussi réservé par un `new` en attente : une écriture qui la vise, mise en attente, irait à la réservée. */
  convoitee?: true;
  illisible?: string;
}

/** Les entrées D-<n>.json d'un registre, par numéro (lecture commune de plan/demandes-registre.ts) ; une entrée illisible est gardée, avec son erreur. */
function readEntries(dir: string): { entries: Demande[]; error?: string } {
  const { files, error } = readRegistre(dir);
  const entries = files.map(({ id, entry, error: bad }): Demande => {
    if (!entry) return { id, texte: '', etat: '', lots: [], illisible: bad };
    const lots = Array.isArray(entry.lots) ? entry.lots.filter((l): l is string => typeof l === 'string' && l.trim() !== '').map((l) => l.trim()) : [];
    return { id, texte: typeof entry.texte === 'string' ? entry.texte : '', etat: typeof entry.etat === 'string' ? entry.etat : '', lots };
  });
  return error === undefined ? { entries } : { entries, error };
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
    // l'argv tel que raf l'a reçu : une option avant la commande (`raf --json demande …`) ne la cache pas
    const p = w.argv.includes('demande') ? parsed(w.argv) : null;
    if (p?.pos[0] !== 'demande') continue;
    if (p.pos[1] === 'new') {
      const e = reserved(w.argv, p.values, entries);
      if (e) {
        const taken = entries.find((x) => x.id === e.id);
        if (taken) taken.convoitee = true;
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
    const all: unknown = readPending(root);
    // une attente illisible ou qui n'est pas une liste d'écritures : raf la refuse à l'application, le tour juge sur le registre seul
    return Array.isArray(all) && all.every(isWrite) ? all : [];
  } catch {
    return [];
  }
};

const isWrite = (w: unknown): w is PendingWrite =>
  typeof w === 'object' && w !== null && Array.isArray((w as PendingWrite).argv) && (w as PendingWrite).argv.every((a) => typeof a === 'string');

/** Les lots du plan de `root` (archives comprises), puis ce que l'attente en fait, dans l'ordre : `raf add`, `raf drop`, `raf todo`. */
function planLots(root: string, pending: PendingWrite[]): Map<string, LotState> {
  const lots = new Map<string, LotState>(planLoader(root)().lots().map((l) => [l.id, l.status === 'dropped' ? 'abandonné' : 'plan']));
  for (const w of pending) pendingLot(lots, w);
  return lots;
}

/**
 * Un `raf add` en attente met son lot (id donné ou prévu) en attente ; `raf drop` abandonne le sien ; `raf todo` rouvre le sien (la seule façon de
 * rouvrir un lot abandonné : sans lui, le tour dirait encore « abandonné » et le lead créerait un second lot). `raf status` ne franchit jamais
 * dropped (rebase de plan-states.ts renvoie à raf drop ou raf todo) : il ne change rien ici. Un lot inconnu du plan n'est pas créé par todo ou drop.
 */
function pendingLot(lots: Map<string, LotState>, w: PendingWrite): void {
  const p = parsed(w.argv);
  const [cmd, ...args] = p?.pos ?? [];
  // Une écriture que raf refuse (un abandon sans raison, un mot en trop) sera écartée à l'application : elle ne change aucun lot.
  if (!p || !cmd || refusArguments(cmd, args, p.values) !== null) return;
  const [lot = ''] = args;
  if (cmd === 'add') {
    const id = typeof p.values.id === 'string' ? p.values.id : w.prevu;
    if (id && !lots.has(id)) lots.set(id, 'attente');
  } else if (cmd === 'drop' && lots.has(lot)) lots.set(lot, 'abandonné');
  else if (cmd === 'todo' && lots.get(lot) === 'abandonné') lots.set(lot, 'plan');
}

/** Combien de fois l'instantané est lu quand l'attente est en cours d'application ou change pendant la lecture, et la pause entre deux essais. */
const SNAPSHOT_TRIES = 3;
const SNAPSHOT_PAUSE_MS = 150;

/** Ce que le tour lit du dépôt d'un registre : son attente, et si une écriture de l'attente y est en cours (le verrou de l'attente est posé). */
interface PendingReads { read: (dir: string) => PendingWrite[]; busy: (dir: string) => boolean; pauseMs?: number }

const busyOf = (root: string): boolean => {
  try {
    return pendingBusy(root);
  } catch {
    return false; // hors d'un dépôt git : aucune attente, rien ne s'y applique
  }
};

/** Le chemin réel d'un dossier (`git rev-parse --show-toplevel` rend celui des racines : un lien vers un projet est ce projet), sinon son chemin absolu. */
function real(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return resolve(dir);
  }
}

interface Target { dir: string; name: string; project: boolean }

/**
 * Les registres lus en un instantané. Pour chacun : l'attente, puis ses entrées ; ensuite seulement les plans (un `raf add` suivi de
 * `raf demande D-1 lot L5`, joués entre les deux lectures, ne fait plus dire « L5 : absent du plan » — le registre lu est le plus ancien, pour un lot
 * du projet comme pour `autre:L5`) ; enfin le verrou de l'attente, puis l'attente relue. `raf attente appliquer` garde ce verrou pendant toute
 * l'application et ne réécrit l'attente qu'à la fin, sous lui : un `new` qu'il a déjà joué est au registre ET encore dans l'attente, la même aux
 * deux lectures. Verrou libre et attente inchangée : aucune application n'a joué une écriture lue ici. Sinon tout est relu, après une pause ; au
 * dernier essai, le registre resté instable est marqué et ses demandes ne sont pas jugées (elles compteraient deux fois).
 */
function snapshot(targets: Target[], parent: string, io: PendingReads): Registre[] {
  let regs: Registre[] = [];
  for (let i = 0; i < SNAPSHOT_TRIES; i++) {
    if (i > 0) pause(io.pauseMs ?? SNAPSHOT_PAUSE_MS);
    const first = targets.map((t) => {
      const pending = io.read(t.dir);
      return { t, pending, ...registryOf(t.dir) };
    });
    const withLots = first.map((f) => ({ ...f, ...lotsOf(f.t.dir, f.t.project, f.pending) }));
    regs = withLots.map(({ t, ...r }): Registre => {
      // le verrou d'abord, l'attente ensuite : une application finie entre les deux a déjà réécrit l'attente
      // le verrou est commun aux arbres du dépôt, l'attente propre à chacun : sans écriture lue ici, aucune application ne peut en avoir joué une
      const busy = r.pending.length > 0 && io.busy(t.dir);
      const unstable = busy ? 'verrou' as const : JSON.stringify(io.read(t.dir)) === JSON.stringify(r.pending) ? null : 'attente' as const;
      return { ...r, name: t.name, dir: t.dir, cd: cdTo(parent, t.dir), ...(unstable ? { unstable } : {}) };
    });
    if (!regs.some((r) => r.unstable)) break;
  }
  return regs;
}

/**
 * Le chemin à donner à `cd` depuis le dossier du tour : celui que le tour a suivi (le `cd` du shell est logique, il résout `..` contre le lien et non
 * contre le chemin réel), sinon celui des chemins réels (dossier du tour atteint par un lien, racine git rendue réelle), sinon le chemin absolu.
 */
function cdTo(parent: string, dir: string): string {
  if (real(parent) === real(dir)) return '.';
  const inside = [relative(resolve(parent), resolve(dir)), relative(real(parent), real(dir))].find((r) => r !== '' && r.split(sep)[0] !== '..');
  return (inside ?? real(dir)).split(sep).join('/');
}

function lotsOf(dir: string, project: boolean, pending: PendingWrite[]): Pick<Registre, 'lots' | 'planError'> {
  if (!project) return { lots: null };
  try {
    return { lots: planLots(dir, pending) };
  } catch (e) {
    return { lots: null, planError: (e instanceof Error ? e.message : String(e)).split('\n')[0]! };
  }
}

function registryOf(dir: string): Pick<Registre, 'entries' | 'registryError'> {
  const { entries, error } = readEntries(dir);
  return error === undefined ? { entries } : { entries, registryError: error };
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
 * Quand une écriture visant ce D-n ira à la bonne demande : après l'application de l'attente. Tenue par un programme, `raf attente appliquer` est
 * refusé (il l'appliquera en rendant la branche) ; rendue, c'est le geste.
 */
function afterApply(reg: Registre, here: string): string {
  let h: ReturnType<typeof holderHere> = null;
  try {
    h = holderHere(reg.dir);
  } catch {
    h = null;
  }
  return h ? `quand ${h.label} aura rendu la branche et l'attente appliquée (raf attente appliquer est refusé d'ici là), ${here}` : `${here}raf attente appliquer, puis ${here ? 'au même endroit ' : ''}`;
}

/**
 * La commande qui donne un lot à la demande : créer le lot dans le projet s'il n'existe pas (raf add rend son id), puis le rattacher dans le registre de
 * la demande ; ou, déjà réglée ou à laisser, la clore. Le registre du dossier rattache un lot d'un projet sous la forme `projet:Lnn`. Quand le D-n
 * est aussi réservé par un `raf demande new` en attente, toute écriture qui le vise attend l'application : mise en attente derrière le new, elle
 * suivrait la demande réservée renumérotée (carryRenumbered), pas celle-ci. Chaque commande d'un registre qui n'est pas celui du dossier du tour
 * porte son `cd` (une seule fois pour deux commandes à jouer à la suite au même endroit) : jouée depuis le dossier du tour, `raf demande D-2 lot …` écrirait la D-2 d'un autre registre (revue L1100).
 */
function gesture(d: Demande, reg: Registre): string {
  // son D-n visé maintenant serait celui de l'autre demande : la rattacher une fois l'attente appliquée, sous le numéro que raf dira
  const here = reg.cd === '.' ? '' : `cd ${quoted(reg.cd)} && `;
  if (d.renumerotee) return `${d.id} est déjà pris au registre, elle aura le numéro suivant : ${afterApply(reg, here)}raf demande <son D-n> lot <id>`;
  if (d.convoitee) {
    return `${d.id} est aussi réservé par un raf demande new en attente, qui sera renuméroté : une écriture sur ${d.id} mise en attente irait à la réservée ; ${afterApply(reg, here)}raf demande ${d.id} lot <id> (ou etat livrée | abandonnée)`;
  }
  const close = `réglée ou à laisser : ${here}raf demande ${d.id} etat livrée "<preuve>" | abandonnée "<raison>"`;
  if (reg.lots || reg.planError) {
    return `lui donner un lot : ${here}raf add "<titre>" (s'il n'existe pas), puis raf demande ${d.id} lot <id> ; ${close}`;
  }
  const back = reg.cd === '.' ? 'le dossier du tour' : quoted(reg.cd);
  return `lui donner un lot : cd <projet> && raf add "<titre>" (s'il n'existe pas), puis depuis ${back} : raf demande ${d.id} lot <projet>:<id> ; ${close}`;
}

/** Un chemin tel qu'il se colle après `cd` : nu s'il est simple, sinon entre apostrophes (rien n'y est interprété par le shell, ni `$(…)` ni espace). */
function quoted(p: string): string {
  const path = p.startsWith('-') ? `./${p}` : p;
  return /^[\w./-]+$/.test(path) ? path : `'${path.replaceAll('\'', '\'\\\'\'')}'`;
}

/** La ligne d'une demande ouverte sans lot vivant (ou d'une entrée illisible), ou null quand un de ses lots la porte. */
function demandeLine(d: Demande, reg: Registre, projects: Registre[]): { line: string; kind: 'demande' | 'entrée' } | null {
  const head = `  ${reg.name} · ${d.id}${d.renumerotee ? ' (réservée en attente, renumérotée à l\'application)' : d.reservee ? ' (réservée, en attente)' : ''}`;
  if (d.illisible) return { line: `${head} illisible (${d.illisible}) : son état n'est pas connu — ${reg.cd === '.' ? '' : `cd ${quoted(reg.cd)} && `}raf demande ${d.id}`, kind: 'entrée' };
  if (!isOpenDemande(d.etat)) return null;
  const problems: string[] = [];
  for (const ref of d.lots) {
    const p = lotProblem(ref, reg, projects);
    if (p === null) return null;
    problems.push(p);
  }
  const why = problems.length ? problems.join(', ') : 'aucun lot';
  return { line: `${head} « ${truncate(d.texte.split('\n')[0]!.trim(), TEXT_MAX)} » : ${why} — ${gesture(d, reg)}`, kind: 'demande' };
}

/**
 * Les lignes du tour (L1100) : un titre, puis une ligne par demande ouverte du registre du dossier `parent` et de celui de chaque projet (`projects`,
 * leurs racines git et leurs noms de ligne) dont aucun lot n'est vivant : aucun lot, ou chacun absent du plan, abandonné, d'un projet inconnu
 * ou d'un plan illisible. Un lot cité `Lnn` se cherche dans le plan du registre, `projet:Lnn` dans celui du projet nommé ; un lot mis en attente
 * (`raf add` sur une branche tenue) compte. Une entrée illisible a sa ligne. Rien quand toutes ont un lot.
 */
export function tourDemandeLines(
  parent: string, projects: { root: string; name: string }[], parentIsProject: boolean, io: Partial<PendingReads> = {},
): string[] {
  // Par chemin réel : `cadence lead tour ~/lien-vers-un-projet` donne le lien pour dossier et la racine git (réelle) pour projet, le même registre.
  const seen = new Set<string>();
  const targets: Target[] = [];
  const add = (dir: string, name: string, project: boolean) => {
    const key = real(dir);
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({ dir, name, project });
  };
  // Le dossier du tour d'abord : son registre porte les demandes de plusieurs projets ; seul projet du tour, il garde le nom de sa ligne.
  const own = projects.find((p) => real(p.root) === real(parent));
  add(parent, own?.name ?? `${basename(resolve(parent))} (dossier)`, parentIsProject || own !== undefined);
  for (const p of projects) add(p.root, p.name, true);
  const regs = snapshot(targets, parent, { read: pendingOf, busy: busyOf, ...io });
  const withPlan = regs.filter((r) => r.lots || r.planError);
  const found: { line: string; kind: 'demande' | 'entrée' | 'lecture' }[] = regs.flatMap((reg) => [
    ...(reg.registryError ? [{ line: `  ${reg.name} · registre .cadence/demandes illisible (${reg.registryError}) : ses demandes ne sont pas lues`, kind: 'lecture' as const }] : []),
    ...(reg.unstable && !reg.registryError ? [{ line: `  ${reg.name} · ${reg.unstable === 'verrou' ? 'une écriture de l\'attente est en cours (raf attente appliquer, ici ou dans un autre arbre du dépôt : verrou de l\'attente posé)' : 'l\'attente a changé pendant la lecture (raf attente appliquer en cours ?)'} : ses demandes ne sont pas jugées, une demande déjà créée compterait deux fois — relancer cadence lead tour`, kind: 'lecture' as const }] : []),
    ...(reg.unstable ? [] : withPending(reg.entries, reg.pending).flatMap((d) => demandeLine(d, reg, withPlan) ?? [])),
  ]);
  if (found.length === 0) return [];
  const count = (k: string) => found.filter((f) => f.kind === k).length;
  const s = (n: number) => (n > 1 ? 's' : '');
  const n = count('demande'), bad = count('entrée'), lecture = count('lecture');
  const counts = [
    ...(n ? [`${n} demande${s(n)} ouverte${s(n)} sans lot au plan`] : []),
    ...(bad ? [`${bad} entrée${s(bad)} illisible${s(bad)}`] : []),
    ...(lecture ? [`${lecture} registre${s(lecture)} non lu${s(lecture)}`] : []),
  ];
  return [`⚠ registre des demandes (.cadence/demandes) : ${counts.join(', ')} — le moteur et cadence suivant ne lisent que les plans`, ...found.map((f) => f.line)];
}
