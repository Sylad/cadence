import { chmodSync, existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmSync, statfsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { hostname } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

/**
 * Chemin RÉEL de `path` s'il est prouvé DANS `root` (strictement, sauf `allowRoot`) ; erreur levée sinon, rien de supprimé.
 * La preuve porte sur les chemins réels, pas sur le texte : le dossier parent de la cible est résolu (liens compris)
 * et doit être dans la racine résolue — un lien entre la racine et la cible ne peut donc pas faire sortir.
 * La cible elle-même n'est pas résolue : si c'est un lien, c'est le lien qu'on supprimera, jamais ce qu'il désigne.
 * Rend `null` quand le parent n'existe pas (rien à supprimer), après le même refus textuel.
 */
function provenInside(path: string, root: string | undefined, allowRoot = false): string | null {
  if (!root) throw new Error(`Suppression refusée : pas de racine temporaire privée définie (${path}).`);
  const refuse = (): Error => new Error(`Suppression refusée : ${path} est hors de la racine temporaire privée ${root}.`);
  const inside = (r: string, p: string): boolean => {
    const rel = relative(r, p);
    return rel !== '' ? !rel.startsWith('..') && !isAbsolute(rel) : allowRoot;
  };
  const abs = resolve(path);
  if (!inside(resolve(root), abs)) throw refuse();
  let realRoot: string;
  let realParent: string;
  try {
    realRoot = realpathSync(root);
    realParent = realpathSync(dirname(abs));
  } catch {
    return null; // la racine ou le parent n'existe pas : il n'y a rien à supprimer
  }
  const real = join(realParent, basename(abs));
  if (!inside(realRoot, real)) throw refuse();
  return real;
}

/** Refuse (erreur levée, rien de supprimé) tout chemin qui n'est pas prouvé DANS `root` (voir provenInside). */
export function assertInside(path: string, root: string | undefined, allowRoot = false): void {
  provenInside(path, root, allowRoot);
}

/**
 * Supprime un arbre prouvé dans `root`, même quand un test y a laissé un dossier sans droits (chmod 000/311) :
 * on rend les droits de haut en bas avant de lire un dossier, puis on supprime. Aucun lien n'est jamais suivi :
 * la cible est un chemin réel (provenInside), la descente ne lit que des dossiers vus par lstat (un lien n'est
 * pas un dossier pour lstat), et rmSync supprime un lien comme un lien, sans descendre dedans.
 */
export function removeTree(path: string, root: string | undefined = process.env.CADENCE_TEST_TMP_ROOT): void {
  const real = provenInside(path, root, true);
  if (real === null) return;
  restoreRights(real);
  rmSync(real, { recursive: true, force: true });
}

function restoreRights(dir: string): void {
  try {
    if (!lstatSync(dir).isDirectory()) return; // fichier, ou lien : jamais suivi
    chmodSync(dir, 0o755);
    for (const name of readdirSync(dir)) restoreRights(join(dir, name));
  } catch {
    // Déjà disparu, ou illisible malgré tout : rmSync dit ce qu'il reste à dire.
  }
}

/**
 * Fichier qui fournit « yaml » à un module placé dans `dir` par les node_modules de `dir` et de ses dossiers parents,
 * ou undefined s'il ne s'y trouve pas. Les chemins globaux (NODE_PATH, ~/.node_modules…) sont figés au démarrage du processus
 * et ne dépendent pas de `dir` : on ne les teste pas.
 */
function yamlResolvedFrom(dir: string): string | undefined {
  for (let d = resolve(dir); ; d = dirname(d)) {
    const modules = join(d, 'node_modules');
    if (basename(d) !== 'node_modules' && existsSync(join(modules, 'yaml'))) {
      try {
        return createRequire(join(modules, 'x.json')).resolve('yaml');
      } catch {
        // dossier yaml inutilisable : pas un fournisseur
      }
    }
    if (dirname(d) === d) return undefined;
  }
}

/**
 * Première entrée `.git` (dossier, même vide, ou fichier) de `dir` ou d'un de ses dossiers parents, ou undefined. scanStale (src/session/clean.ts) tient
 * tout ce qui est sous une telle entrée pour un dépôt qu'il ne peut pas lire : vécu le 03-12, un /tmp/.git vide, point de montage laissé par un bac
 * à sable avec /tmp/.codex, /tmp/.agents et /tmp/.aws, a donné 23 rouges dans clean, clean-io et session.
 */
function gitEntryAbove(dir: string): string | undefined {
  for (let d = resolve(dir); ; d = dirname(d)) {
    const entry = join(d, '.git');
    if (existsSync(entry)) return entry;
    if (dirname(d) === d) return undefined;
  }
}

/**
 * Premier dossier de `candidates` où la racine privée de la suite peut vivre : il existe, « yaml » ne s'y résout pas, et ni lui ni un de ses
 * parents n'a d'entrée `.git` (gitEntryAbove).
 * Node remonte les dossiers parents en cherchant node_modules : un TMPDIR sous un dossier qui a node_modules/yaml fait résoudre « yaml »
 * depuis tout paquet jetable et donne exactement les trois rouges « yaml introuvable » de paquet-jetable-hermetique vus en session de vague le 26-10
 * (reproduit hors vague, seul mécanisme qui donne cette signature : docs/mesures/orchestrate-snapshot-session-2026-10-26.md). Le TMPDIR
 * sale de ces sessions n'a pas été vu lui-même (supprimé avec la vague) : la garde couvre le mécanisme au départ de la suite, pas un
 * node_modules écrit dans TMPDIR pendant le run ; le test « R2 » de test/paquet-jetable-hermetique.test.ts nomme alors le fichier fautif.
 * L960 (porte du 09-12 : quatre ENOSPC dans mise-en-service, /tmp en tmpfs à 89 % de ses inodes, 550 000 fichiers de node-compile-cache) :
 * un candidat propre qui n'a pas `PLACE_MIN` libre (inodes et octets, `libre`) est écarté au profit du suivant, et `avertir` le dit ; si aucun
 * candidat propre n'a cette place, le plus libre en inodes sert quand même (la suite part, et l'avertissement dit pourquoi elle peut tomber).
 * Aucun candidat propre : erreur qui les nomme.
 */
export function pickRootBase(candidates: string[], o: { libre?: (dir: string) => Place | null; avertir?: (ligne: string) => void } = {}): string {
  const seen: string[] = [];
  const propres: { dir: string; place: Place | null }[] = [];
  const libre = o.libre ?? placeLibre;
  for (const dir of candidates) {
    try {
      if (!statSync(dir).isDirectory()) continue;
    } catch {
      continue; // absent : sauté
    }
    const found = yamlResolvedFrom(dir);
    const git = gitEntryAbove(dir);
    if (found === undefined && git === undefined) {
      const place = libre(dir);
      if (!place || (place.inodes >= PLACE_MIN.inodes && place.octets >= PLACE_MIN.octets)) {
        for (const p of propres) o.avertir?.(`[tests] ${p.dir} écarté pour la racine temporaire : ${decrire(p.place!)} libres, il en faut ${decrire(PLACE_MIN)} ; racine sous ${dir}`);
        return dir;
      }
      propres.push({ dir, place });
      continue;
    }
    seen.push(found !== undefined ? `${dir} (« yaml » s'y résout : ${found})` : `${dir} (sous une entrée .git : ${git})`);
  }
  if (propres.length) {
    const p = propres.reduce((a, b) => (b.place!.inodes > a.place!.inodes ? b : a));
    o.avertir?.(`[tests] aucun dossier temporaire n'a ${decrire(PLACE_MIN)} libres (${propres.map((x) => `${x.dir} : ${decrire(x.place!)}`).join(' ; ')}) : racine sous ${p.dir}, des ENOSPC sont possibles`);
    return p.dir;
  }
  throw new Error(
    `Aucun dossier temporaire propre : d'où « yaml » se résout, les tests « yaml introuvable » seraient faussés ; sous une entrée .git, les tests du nettoyage (scanStale). Écartés : ${seen.join(' ; ') || 'aucun dossier existant'}.`,
  );
}

/** Place libre d'un système de fichiers : inodes et octets disponibles pour l'utilisateur. */
export interface Place { inodes: number; octets: number }
/** Ce que la racine privée de la suite doit trouver de libre (L960) : la suite complète crée des centaines de milliers de fichiers en parallèle. */
const PLACE_MIN: Place = { inodes: 300_000, octets: 2 * 1024 ** 3 };
/** Place libre du système de fichiers de `dir` (statfs), ou null quand elle ne se lit pas (alors le dossier n'est pas écarté pour la place). */
export function placeLibre(dir: string): Place | null {
  try {
    const s = statfsSync(dir);
    // un système sans compte d'inodes (files = 0 : btrfs, certains montages) n'est jamais à court d'inodes
    return { inodes: s.files === 0 ? Number.MAX_SAFE_INTEGER : s.ffree, octets: s.bavail * s.bsize };
  } catch {
    return null;
  }
}
const decrire = (p: Place) => `${p.inodes >= Number.MAX_SAFE_INTEGER ? '∞' : p.inodes.toLocaleString('fr-FR')} inodes et ${(p.octets / 1024 ** 3).toFixed(1)} Gio`;

/** Préfixe des racines privées de la suite, et fichier qui y note le pid du run qui l'a créée. */
export const ROOT_PREFIX = 'cadence-tests-root-';
export const PID_FILE = '.cadence-tests.pid';

/**
 * Contenu du fichier pid : le pid PUIS le nom de la machine, une ligne chacun. Un /tmp partagé (conteneurs, NFS)
 * montre des racines d'autres machines, dont le pid ne veut rien dire ici : on ne touche qu'aux nôtres.
 */
export function pidFileText(pid: number = process.pid, host: string = hostname()): string {
  return `${pid}\n${host}\n`;
}

/** Le processus `pid` existe-t-il ? EPERM = il existe (à un autre utilisateur) ; ESRCH = mort. */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Ce qui décide qu'une racine est périmée ; injectable pour les tests. */
interface StaleCheck {
  /** Le processus existe-t-il ? */
  alive?: (pid: number) => boolean;
  /** Nom de cette machine (défaut os.hostname()) : le fichier pid doit le porter. */
  host?: string;
  /** uid de l'utilisateur courant ; `undefined` (win32, pas de getuid) saute la vérification du propriétaire. */
  uid?: () => number | undefined;
}

/**
 * `dir` est-il une racine d'un run interrompu (Ctrl-C, kill, OOM) que nous pouvons prouver nôtre ? Un vrai dossier
 * (pas un lien) au bon préfixe, appartenant à l'utilisateur courant, portant NOTRE fichier pid (fichier ordinaire,
 * pidFileText) écrit sur CETTE machine, dont le pid désigne un processus mort. Au moindre doute (illisible, absent, autre propriétaire) : non.
 */
export function isStaleRoot(dir: string, check: StaleCheck = {}): boolean {
  const { alive = isProcessAlive, uid = () => process.getuid?.(), host = hostname() } = check;
  if (!basename(dir).startsWith(ROOT_PREFIX)) return false;
  try {
    const st = lstatSync(dir);
    if (!st.isDirectory()) return false; // un lien n'est pas un dossier pour lstat
    const me = uid();
    if (me !== undefined && st.uid !== me) return false;
    const pidFile = join(dir, PID_FILE);
    if (!lstatSync(pidFile).isFile()) return false;
    const [pid, from, ...rest] = readFileSync(pidFile, 'utf8').split('\n');
    if (!/^\d+$/.test(pid ?? '') || from !== host || rest.join('') !== '') return false;
    return !alive(Number(pid));
  } catch {
    return false; // pas de fichier pid (ou illisible) : pas une racine que nous pouvons prouver nôtre
  }
}

/** Racines périmées (isStaleRoot) directement dans `realTmp`. */
export function findStaleRoots(realTmp: string, check: StaleCheck = {}): string[] {
  let names: string[];
  try {
    names = readdirSync(realTmp);
  } catch {
    return [];
  }
  return names
    .sort()
    .map((name) => join(realTmp, name))
    .filter((dir) => isStaleRoot(dir, check));
}

/**
 * Supprime les racines périmées de findStaleRoots et rend la liste de celles supprimées. Chaque racine est revérifiée
 * juste avant sa suppression, et n'est autorisée que pour elle-même (removeTree(dir, dir)).
 */
export function removeStaleRoots(realTmp: string, check: StaleCheck = {}): string[] {
  const removed: string[] = [];
  for (const dir of findStaleRoots(realTmp, check)) {
    if (!isStaleRoot(dir, check)) continue;
    removeTree(dir, dir);
    removed.push(dir);
  }
  return removed;
}

/** Ce qui reste dans la racine temporaire privée de la suite : doit être vide en fin de run (hors notre fichier pid). */
export function leftovers(root: string): string[] {
  try {
    return readdirSync(root).filter((n) => n !== PID_FILE).sort();
  } catch {
    return [];
  }
}
