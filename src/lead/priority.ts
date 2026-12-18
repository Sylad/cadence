import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { Document, isMap, isScalar, isSeq, parseDocument, type Node, type Scalar, type YAMLMap } from 'yaml';
import { findProjects, readDepth } from './lead.js';
import { isPaused, PAUSE, priorityEntriesOf, priorityRank, type PriorityEntry } from './tirage.js';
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
}

/**
 * L1117 : `cadence lead pause <projet> [dossier]` (`paused` vrai) ou `cadence lead reprendre <projet> [dossier]` : met en pause ou reprend un projet
 * dans la liste `priority:` du cadence.yaml du dossier (créé s'il manque). L'entrée à son nom devient `- <projet>: pause`, ou `- <projet>` :
 * cadence suivant et le moteur de lots n'y lancent plus rien, le tour et le panneau le disent. Un projet sans entrée à
 * son nom en reçoit une, à la place du nom qui le couvre (`maritime` pour `maritime-atlas`), sinon en fin de liste : les autres projets de ce nom
 * ne changent pas d'état. Un projet que le nom écrit couvrirait (`shop-web` sous `- shop: pause`) reçoit son entrée à lui, juste après, active :
 * la pause de `shop` ne s'étend pas à `shop-web`. Le reste du fichier, commentaires compris, est gardé ; la liste est lue dans le texte même qui
 * est réécrit, et le fichier qui a changé entre-temps n'est pas écrit (`writeList`).
 */
export function setPause(parent: string, project: string, paused: boolean, depth?: number): PauseChange {
  const file = join(parent, 'cadence.yaml');
  const projects = findProjects(parent, depth ?? readDepth(parent)).map((dir) => ({ key: basename(dir), name: relative(parent, dir).split(sep).join('/') }));
  const p = projects.find((x) => x.name === project);
  if (!p) throw new RafError(`projet inconnu : ${project} (projets de ${parent} : ${projects.map((x) => x.name).join(', ') || 'aucun'})`);
  const twice = projects.filter((x) => x.key === p.key);
  if (twice.length > 1) throw new RafError(`deux projets s'appellent ${p.key} (${twice.map((x) => x.name).join(', ')}) : la liste priority: les nomme par leur dossier, la pause les toucherait tous les deux`);
  const text = readList(file);
  const entries = entriesOf(text, file); // refuse une liste illisible : la réécrire effacerait ce qu'elle dit
  if (isPaused(p.key, entries) === paused) return { changed: false, name: p.key };
  const old = parseDocument(text).get('priority', true);
  const value = new Document(entries.map((e) => e.name));
  if (!isSeq(value.contents)) throw new RafError(`${file} : priority n'est pas une liste`);
  // une entrée par nœud : readPriorityEntries refuse toute autre forme, l'indice d'une entrée est celui de son nœud
  const list: { e: PriorityEntry; node: Node }[] = entries.map((e, i) => ({ e, node: (old as { items: Node[] }).items[i]! }));
  const entry = (name: string, pause: boolean) => ({ e: { name, paused: pause }, node: value.createNode(pause ? { [name]: PAUSE } : name) as Node });
  const exact = list.filter((x) => x.e.name === p.key);
  if (exact.length) {
    for (const x of exact) {
      x.node = withPause(value, x.node, p.key, paused);
      x.e = { name: p.key, paused };
    }
  } else {
    const at = list.findIndex((x) => p.key.startsWith(`${x.e.name}-`));
    list.splice(at < 0 ? list.length : at, 0, entry(p.key, paused));
  }
  // la pause d'un nom couvre `nom-…` sans entrée à lui : chacun d'eux reçoit la sienne, dans l'état qu'il avait, juste après celle du projet
  if (paused) {
    const after = list.findIndex((x) => x.e.name === p.key) + 1;
    const shielded = projects
      .filter((x) => x.key.startsWith(`${p.key}-`) && !entries.some((e) => e.name === x.key))
      .map((x) => entry(x.key, isPaused(x.key, entries)))
      .sort((a, b) => a.e.name.localeCompare(b.e.name));
    list.splice(after, 0, ...shielded);
  }
  value.contents.items = list.map((x) => x.node);
  value.contents.flow = isSeq(old) && old.flow === true;
  if (isSeq(old)) {
    value.contents.commentBefore = old.commentBefore;
    value.contents.comment = old.comment;
  }
  const next = setKey(text, 'priority', value);
  if (next !== null) writeList(file, text, next);
  return { changed: next !== null, name: p.key };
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
 */
export function writeList(file: string, before: string, next: string): void {
  if (readList(file) !== before) throw new RafError(`${file} a changé pendant le geste (un autre geste l'a écrit) : rien n'est écrit, relancer la commande`);
  const real = existsSync(file) ? realpathSync(file) : file; // un cadence.yaml lien symbolique reste un lien : sa cible est remplacée
  const tmp = `${real}.${process.pid}.tmp`;
  writeFileSync(tmp, next);
  renameSync(tmp, real);
}
