import { randomBytes } from 'node:crypto';
import { chmodSync, chownSync, existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { Document, isMap, isScalar, isSeq, parseDocument, type Node, type Scalar, type YAMLMap } from 'yaml';
import { findProjects, isProject, readDepth } from './lead.js';
import { isPaused, nommeParPause, PAUSE, priorityEntriesOf, priorityRank, type PriorityEntry } from './tirage.js';
import { RafError } from '../plan/plan.js';
import { setKey } from '../config/config-set.js';

interface PriorityMove {
  /** Les projets dans l'ordre où `lead tour`, `cadence suivant` et le panneau les rangent après le déplacement. */
  order: string[];
  /** Faux quand le projet était déjà à cette place : le fichier n'est pas touché. */
  changed: boolean;
}

/**
 * `cadence lead priority <projet> --before|--after <projet>` : place `project` juste avant ou après `target` dans
 * l'ordre des projets du dossier, en réécrivant la liste `priority:` de son cadence.yaml (créé s'il manque). Les
 * projets sont nommés comme `lead tour` les nomme. La liste écrite nomme tous les projets du dossier, dans l'ordre
 * affiché : un nom qui en couvrait plusieurs par préfixe (`maritime` pour `maritime-atlas`) devient explicite (le
 * commentaire de sa ligne passe sur le premier projet qu'il couvrait), et un nom qui ne couvre aucun projet reste en
 * fin de liste. Le reste du fichier, commentaires compris, est gardé (setKey). Un fichier illisible, ou une clé qui
 * n'est pas une liste, est refusé sans rien écrire.
 */
export function movePriority(parent: string, project: string, place: 'before' | 'after', target: string, depth?: number): PriorityMove {
  const file = join(parent, 'cadence.yaml');
  const text = readList(file);
  const entries = entriesOf(text, file); // refuse un yaml illisible ou une clé qui n'est pas une liste de noms
  const declared = entries.map((e) => e.name);
  const projects = findProjects(parent, depth ?? readDepth(parent)).map((dir) => ({ key: basename(dir), name: relative(parent, dir).split(sep).join('/') }));
  const byName = new Map(projects.map((p) => [p.name, p]));
  for (const n of [project, target]) if (!byName.has(n)) throw new RafError(`projet inconnu : ${n} (projets de ${parent} : ${projects.map((p) => p.name).join(', ') || 'aucun'})`);
  if (project === target) throw new RafError(`${project} : le même projet des deux côtés`);
  const keys = projects.map((p) => p.key);
  const twice = keys.find((k, i) => keys.indexOf(k) !== i);
  if (twice) throw new RafError(`deux projets s'appellent ${twice} : la liste priority: les nomme par leur dossier et ne peut pas les distinguer`);
  const ranked = [...projects].sort((a, b) => priorityRank(a.key, declared) - priorityRank(b.key, declared)
    || a.key.localeCompare(b.key)
    || a.name.localeCompare(b.name));
  const without = ranked.filter((p) => p.name !== project);
  const at = without.findIndex((p) => p.name === target) + (place === 'after' ? 1 : 0);
  const moved = [...without.slice(0, at), byName.get(project)!, ...without.slice(at)];
  const order = moved.map((p) => p.name);
  if (order.every((n, i) => n === ranked[i]!.name)) return { order, changed: false };
  const unmatched = declared.filter((n) => !keys.some((k) => k === n || k.startsWith(`${n}-`)));
  const list = [...moved.map((p) => p.key), ...unmatched];
  // la liste écrite doit restituer l'ordre voulu : un nom qui en préfixe un autre (`shop` et `shop-web`) les rangerait ensemble
  const back = [...projects]
    .sort((a, b) => priorityRank(a.key, list) - priorityRank(b.key, list) || a.key.localeCompare(b.key) || a.name.localeCompare(b.name))
    .map((p) => p.name);
  if (back.some((n, i) => n !== order[i])) {
    const clash = keys.find((k) => keys.some((o) => o !== k && o.startsWith(`${k}-`)));
    throw new RafError(`${project} ne peut pas être placé ${place === 'before' ? 'avant' : 'après'} ${target} : la liste priority: nomme un projet par son dossier, et ${clash ?? 'un nom'} est le début du nom d'un autre projet (« ${clash ?? 'x'}- »), qui le suit toujours — rien n'est écrit`);
  }
  const old = parseDocument(text).get('priority', true);
  // les noms déjà dans la liste gardent leur nœud, donc le commentaire de leur ligne ; un nom qui couvrait des projets par préfixe (`maritime`)
  // donne le sien au premier projet qu'il couvre, dans l'ordre écrit, sous le nom explicite ; les autres sont des nœuds neufs
  const kept = new Map<string, Node>();
  // L1117 : une entrée en pause (`- nom: pause`) est un nœud comme un nom seul ; son nom est sa clé
  const named = isSeq(old) ? old.items.flatMap((item) => { const n = nameOf(item); return n === null ? [] : [{ item: item as Node, n }]; }) : [];
  for (const { item, n } of named) if (!kept.has(n)) kept.set(n, item); // deux fois le même nom : le premier nœud compte, comme pour le rang
  for (const { item, n } of named) {
    if (kept.get(n) !== item || keys.includes(n)) continue; // un nom qui est déjà un projet garde son nœud et n'en donne pas une copie à `nom-…`
    const covered = list.find((k) => !kept.has(k) && k.startsWith(`${n}-`));
    if (covered === undefined) continue;
    kept.set(covered, renamed(item, covered));
  }
  const value = new Document(list);
  if (isSeq(value.contents)) {
    // L1117 : chaque projet garde sa pause, même quand elle venait d'un nom qui en couvrait plusieurs (`- maritime: pause`) devenu explicite ;
    // un nom qui ne couvre aucun projet garde son entrée telle quelle
    const paused = (n: string): boolean => (keys.includes(n) ? isPaused(n, entries) : entries.find((e) => e.name === n)?.paused ?? false);
    value.contents.items = list.map((n) => withPause(value, kept.get(n) ?? value.createNode(n), n, paused(n)));
    value.contents.flow = isSeq(old) && old.flow === true; // la liste en ligne reste en ligne
    // la séquence porte le commentaire de la ligne de la clé et celui écrit avant son premier nom : la nouvelle les reprend
    if (isSeq(old)) {
      value.contents.commentBefore = old.commentBefore;
      value.contents.comment = old.comment;
    }
  }
  const next = setKey(text, 'priority', value);
  if (next !== null) writeList(file, text, next);
  return { order, changed: next !== null };
}

/** Le nom d'une entrée de la liste : un nom seul, ou la clé d'une entrée en pause (`- nom: pause`) ; null pour toute autre forme. */
function nameOf(item: unknown): string | null {
  if (isScalar(item)) return typeof item.value === 'string' ? item.value.trim() : null;
  if (isMap(item) && item.items.length === 1 && isScalar(item.items[0]!.key)) {
    const k = (item.items[0]!.key as Scalar).value;
    return typeof k === 'string' ? k.trim() : null;
  }
  return null;
}

/** Une copie du nœud `item` qui nomme `name` (son commentaire suit). */
function renamed(item: Node, name: string): Node {
  const copy = item.clone() as Node;
  if (isScalar(copy)) copy.value = name;
  else if (isMap(copy)) (copy.items[0]!.key as Scalar).value = name;
  return copy;
}

/** Le nœud d'un nom, en pause (`nom: pause`) ou non (`nom`), avec les commentaires du nœud d'origine ; le même nœud quand il a déjà la bonne forme. */
function withPause(doc: Document, item: Node, name: string, paused: boolean): Node {
  if (paused === isMap(item)) return item;
  // le commentaire de fin de ligne d'une entrée en pause est porté par sa valeur (`pause # …`) : sur la carte, yaml l'écrirait à la ligne
  const valueOf = (n: Node): Scalar | undefined => {
    const v = isMap(n) ? (n as YAMLMap).items[0]?.value : undefined;
    return isScalar(v) ? v : undefined;
  };
  const comment = item.comment ?? valueOf(item)?.comment;
  const next = (paused ? doc.createNode({ [name]: PAUSE }) : doc.createNode(name)) as Node;
  next.commentBefore = item.commentBefore;
  if (paused) valueOf(next)!.comment = comment;
  else next.comment = comment;
  return next;
}

/** Ce que `cadence lead pause|reprendre` a fait. */
interface PauseChange {
  /** Faux quand le projet était déjà dans cet état : le fichier n'est pas touché. */
  changed: boolean;
  /** Le nom écrit dans la liste (celui du dossier du projet). */
  name: string;
  /** L1118 : le projet était déjà en pause par la clé `pause:` du fichier (rien n'est écrit) ; absent sinon. */
  parCle?: true;
  /** Vrai quand la liste a dû nommer chaque projet du dossier pour garder l'ordre et les autres pauses (un nom qui en couvrait plusieurs est devenu explicite). */
  explicite?: boolean;
}

/** Un projet du dossier tel que la liste le voit : `key` le nom de son dossier (celui de priority:), `name` son nom du tour. */
interface Proj {
  key: string;
  name: string;
}

/** Une entrée de la liste en construction, avec le nœud yaml qui l'écrit (ses commentaires suivent). */
type Item = { e: PriorityEntry; node: Node };

/** L'ordre du tour que donne la liste `entries` : rang de priority:, puis nom du dossier, puis nom du tour (le tri de `tourProjects`). */
function orderOf(projects: Proj[], entries: PriorityEntry[]): string[] {
  const names = entries.map((e) => e.name);
  return [...projects]
    .sort((a, b) => priorityRank(a.key, names) - priorityRank(b.key, names) || a.key.localeCompare(b.key) || a.name.localeCompare(b.name))
    .map((x) => x.name);
}

/**
 * L1117 : `cadence lead pause <projet> [dossier]` (`paused` vrai) ou `cadence lead reprendre <projet> [dossier]` : met en pause ou reprend un projet
 * dans la liste `priority:` du cadence.yaml du dossier (créé s'il manque). L'entrée à son nom devient `- <projet>: pause`, ou `- <projet>` :
 * cadence suivant et le moteur de lots n'y lancent plus rien, le tour et le panneau le disent.
 *
 * Le geste ne change que l'état de ce projet : ni l'ordre du tour, ni l'état d'un autre projet. Chaque liste candidate est vérifiée contre les deux
 * avant d'être écrite, de la plus petite retouche à la plus large : l'entrée à son nom retouchée ; sinon une entrée à son nom, juste avant ou juste
 * après celle qui le range (`maritime` pour `maritime-atlas`), ou en fin de liste ; une entrée qui change l'état d'un projet qu'elle couvre
 * (`shop` pour `shop-web`, en pause par `- shop: pause` sans entrée à lui) lui donne la sienne, dans l'état qu'il avait, juste après. Quand aucune
 * ne garde l'ordre (un projet que la liste ne nomme pas, rangé après les déclarés par nom), la liste nomme chaque projet du dossier dans l'ordre
 * affiché, chacun dans son état, comme `cadence lead priority` ; les noms qui ne couvrent aucun projet restent en fin de liste.
 * L1118 : un projet que nomme la clé `pause:` est déjà en pause (rien n'est écrit) et ne se reprend pas ici (refus : la clé l'arrêterait encore).
 * Le reste du fichier, commentaires compris, est gardé ; la liste est lue dans le texte même qui est réécrit, et le fichier qui a changé
 * entre-temps n'est pas écrit (`writeList`).
 */
export function setPause(parent: string, project: string, paused: boolean, depth?: number): PauseChange {
  const file = join(parent, 'cadence.yaml');
  const projects = pauseProjects(parent, depth);
  const p = pauseTarget(parent, project, projects);
  const text = readList(file);
  const entries = entriesOf(text, file); // refuse une liste illisible : la réécrire effacerait ce qu'elle dit
  if (pausedByKey(p, project, paused, pauseNamesOf(text, file), file)) return { changed: false, name: p.key, parCle: true };
  if (isPaused(p.key, entries) === paused) return { changed: false, name: p.key };
  const old = parseDocument(text).get('priority', true);
  const value = new Document(entries.map((e) => e.name));
  if (!isSeq(value.contents)) throw new RafError(`${file} : priority n'est pas une liste`);
  // une entrée par nœud : readPriorityEntries refuse toute autre forme, l'indice d'une entrée est celui de son nœud
  const original: Item[] = entries.map((e, i) => ({ e, node: (old as { items: Node[] }).items[i]! }));
  const chosen = keepingList(value, original, projects, p.key, paused);
  if (!chosen) throw new RafError(`${project} : la liste priority: ne peut pas changer son état sans changer l'ordre des projets (un nom de dossier qui en préfixe un autre) : rien n'est écrit`);
  value.contents.items = chosen.list.map((x) => x.node);
  value.contents.flow = isSeq(old) && old.flow === true;
  if (isSeq(old)) {
    value.contents.commentBefore = old.commentBefore;
    value.contents.comment = old.comment;
  }
  const next = setKey(text, 'priority', value);
  if (next !== null) writeList(file, text, next);
  return { changed: next !== null, name: p.key, explicite: chosen.explicite };
}

/** Les projets du dossier comme le tour les nomme ; un dossier sans sous-projet qui est lui-même un projet est le projet seul du tour (tourProjects). */
function pauseProjects(parent: string, depth: number | undefined): Proj[] {
  const found = findProjects(parent, depth ?? readDepth(parent));
  const dirs = found.length === 0 && isProject(parent) ? [parent] : found;
  return dirs.map((dir) => ({ key: basename(dir), name: relative(parent, dir).split(sep).join('/') || basename(dir) }));
}

/** Le projet visé ; refus d'un nom inconnu, et de deux projets au même nom de dossier (la liste ne les distingue pas). */
function pauseTarget(parent: string, project: string, projects: Proj[]): Proj {
  const p = projects.find((x) => x.name === project);
  if (!p) throw new RafError(`projet inconnu : ${project} (projets de ${parent} : ${projects.map((x) => x.name).join(', ') || 'aucun'})`);
  const twice = projects.filter((x) => x.key === p.key).map((x) => x.name);
  if (twice.length > 1) {
    throw new RafError(`deux projets s'appellent ${p.key} (${twice.join(', ')}) : la liste priority: les nomme par leur dossier, la pause les toucherait tous les deux`);
  }
  return p;
}

/** L1118 : vrai quand `pause:` nomme déjà le projet et qu'on le met en pause ; refus de le reprendre (la clé l'arrêterait encore) ; faux sinon. */
function pausedByKey(p: Proj, project: string, paused: boolean, noms: string[], file: string): boolean {
  if (!nommeParPause(p.name, noms)) return false;
  if (paused) return true;
  const par = noms.filter((n) => nommeParPause(p.name, [n])).join(', ');
  throw new RafError(`${project} est en pause par la clé pause: de ${file} (${par}) : l'y retirer à la main — reprendre son entrée de priority: ne le relancerait pas ; rien n'est écrit`);
}

/**
 * La première liste qui met `key` dans l'état `paused` sans changer ni l'ordre du tour ni l'état d'un autre projet (voir `setPause`), de la plus
 * petite retouche à la liste explicite ; `explicite` quand c'est la dernière ; null quand aucune ne le peut.
 */
function keepingList(doc: Document, original: Item[], projects: Proj[], key: string, paused: boolean): { list: Item[]; explicite: boolean } | null {
  const entries = original.map((x) => x.e);
  const order = orderOf(projects, entries);
  const voulu = new Map(projects.map((x) => [x.key, x.key === key ? paused : isPaused(x.key, entries)]));
  const entry = (name: string, pause: boolean): Item => ({ e: { name, paused: pause }, node: doc.createNode(pause ? { [name]: PAUSE } : name) as Node });
  const garde = (list: Item[]): boolean => {
    const es = list.map((x) => x.e);
    return orderOf(projects, es).every((n, i) => n === order[i]) && projects.every((x) => isPaused(x.key, es) === voulu.get(x.key));
  };
  // une retouche qui change l'état d'un projet couvert (`shop-web` sous `shop`) lui donne son entrée à lui, dans l'état voulu, juste après `at`
  const abrite = (list: Item[], at: number): Item[] => {
    const es = list.map((x) => x.e);
    const changes = projects
      .filter((x) => x.key !== key && isPaused(x.key, es) !== voulu.get(x.key))
      .map((x) => entry(x.key, voulu.get(x.key)!))
      .sort((a, b) => a.e.name.localeCompare(b.e.name));
    return changes.length ? [...list.slice(0, at + 1), ...changes, ...list.slice(at + 1)] : list;
  };
  const candidats: (() => Item[])[] = [];
  if (original.some((x) => x.e.name === key)) {
    candidats.push(() => {
      const list = original.map((x) => (x.e.name === key ? { e: { name: key, paused }, node: withPause(doc, x.node, key, paused) } : x));
      return abrite(list, list.findIndex((x) => x.e.name === key));
    });
  } else {
    const cover = coveringIndexOf(key, entries);
    for (const at of cover < 0 ? [original.length] : [cover, cover + 1]) {
      candidats.push(() => abrite([...original.slice(0, at), entry(key, paused), ...original.slice(at)], at));
    }
  }
  candidats.push(() => explicitList(doc, original, projects, order, (k) => voulu.get(k)!));
  for (const [i, c] of candidats.entries()) {
    const list = c();
    if (garde(list)) return { list, explicite: i === candidats.length - 1 };
  }
  return null;
}

/** L'indice de l'entrée qui range `key` (la première qui le nomme ou le préfixe d'un « - »), -1 sans. */
const coveringIndexOf = (key: string, entries: PriorityEntry[]): number => entries.findIndex((e) => key === e.name || key.startsWith(`${e.name}-`));

/**
 * La liste qui nomme chaque projet dans l'ordre `order`, chacun dans l'état `etat` ; un nom déjà écrit garde son nœud (et son commentaire), un nom
 * qui en couvrait plusieurs par préfixe donne le sien au premier qu'il couvre ; les noms qui ne couvrent aucun projet restent, tels quels, à la fin.
 */
function explicitList(doc: Document, original: Item[], projects: Proj[], order: string[], etat: (key: string) => boolean): Item[] {
  const keys = projects.map((x) => x.key);
  const keyOf = new Map(projects.map((x) => [x.name, x.key]));
  const ordered = order.map((n) => keyOf.get(n)!);
  const kept = new Map<string, Node>();
  for (const x of original) if (keys.includes(x.e.name) && !kept.has(x.e.name)) kept.set(x.e.name, x.node);
  for (const x of original) {
    if (keys.includes(x.e.name)) continue;
    const covered = ordered.find((k) => !kept.has(k) && k.startsWith(`${x.e.name}-`));
    if (covered !== undefined) kept.set(covered, renamed(x.node, covered));
  }
  const unmatched = original.filter((x) => !keys.some((k) => k === x.e.name || k.startsWith(`${x.e.name}-`)));
  return [
    ...ordered.map((k) => ({ e: { name: k, paused: etat(k) }, node: withPause(doc, kept.get(k) ?? (doc.createNode(k) as Node), k, etat(k)) })),
    ...unmatched,
  ];
}

/** L1118 : les noms de la clé `pause:` lus dans `text` (le texte même du geste) ; une clé mal formée est refusée, comme une liste illisible. */
function pauseNamesOf(text: string, file: string): string[] {
  const js: unknown = parseDocument(text).toJS();
  const v = js && typeof js === 'object' && !Array.isArray(js) ? (js as Record<string, unknown>).pause : undefined;
  if (v == null) return [];
  if (!Array.isArray(v) || v.some((n) => typeof n !== 'string' || !n.trim())) throw new RafError(`${file} : pause doit être une liste de noms de projets`);
  return v.map((n: string) => n.trim());
}

/** Le texte du cadence.yaml du dossier, vide quand il manque. */
const readList = (file: string): string => (existsSync(file) ? readFileSync(file, 'utf8') : '');

/** Les entrées de `priority:` lues dans `text`, le texte même qui sera réécrit (jamais une seconde lecture du fichier, qui a pu changer entre deux). */
function entriesOf(text: string, file: string): PriorityEntry[] {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new RafError(`${file} illisible : ${doc.errors[0]!.message.split('\n')[0]}`);
  const js: unknown = doc.toJS();
  return priorityEntriesOf(js && typeof js === 'object' && !Array.isArray(js) ? (js as Record<string, unknown>).priority : undefined, file);
}

/**
 * Écrit `next` à la place de `before`, lu au début du geste. L1117 : un autre geste a pu écrire le fichier entre-temps (le panneau range un projet
 * pendant qu'une pause est posée) ; réécrire depuis une lecture périmée effacerait son changement, une pause comprise : refus, rien n'est écrit.
 * L'écriture passe par un fichier voisin renommé : le moteur ou cadence suivant ne lisent jamais un fichier à moitié écrit, à qui manquerait une pause.
 * Le voisin prend le mode du fichier (un cadence.yaml en 0600 le reste) et son propriétaire quand on le peut ; il est créé en exclusif et retiré
 * si l'écriture échoue. Le fichier est relu juste avant le renommage : il ne reste qu'une fenêtre de quelques microsecondes entre cette relecture et
 * le renommage, où une écriture concurrente serait perdue (sans verrou commun aux éditeurs, on ne peut pas la fermer). `entreDeux` est joué entre
 * l'écriture du voisin et la relecture (les tests y écrivent le fichier à la place d'un autre geste).
 */
export function writeList(file: string, before: string, next: string, entreDeux?: () => void): void {
  const stale = (): RafError => new RafError(`${file} a changé pendant le geste (un autre geste l'a écrit) : rien n'est écrit, relancer la commande`);
  if (readList(file) !== before) throw stale();
  const real = existsSync(file) ? realpathSync(file) : file; // un cadence.yaml lien symbolique reste un lien : sa cible est remplacée
  const st = existsSync(real) ? statSync(real) : null;
  const tmp = `${real}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, next, { flag: 'wx', mode: st ? st.mode & 0o7777 : 0o666 });
    if (st) {
      chmodSync(tmp, st.mode & 0o7777); // le umask a pu retirer des droits à la création
      try {
        chownSync(tmp, st.uid, st.gid);
      } catch {
        // pas le droit de donner le fichier à un autre : il reste à celui qui l'écrit, le mode est gardé
      }
    }
    entreDeux?.();
    if (readList(file) !== before) throw stale();
    renameSync(tmp, real);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}
