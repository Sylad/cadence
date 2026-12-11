// L1073 (revue) : l'identité du code de cadence qui tourne, pas seulement son numéro de version. Deux copies au même numéro (3.1.1) peuvent jouer
// des portes différentes : le moteur compare donc `cadence --version --empreinte` de la machine à celle du lead, le numéro puis l'empreinte.
// Revue du 10-12 : l'empreinte porte sur les SOURCES suivies par git (src/, v2/src/, bin/, les scripts publiés, le verrou des dépendances), jamais
// sur des fichiers produits : `tsc` ne vide pas dist/, deux copies au même commit n'y ont pas les mêmes fichiers périmés, et le paquet publié n'a
// qu'une partie de scripts/. Un commit de plan, une doc, un test, un outil de test de scripts/ ne la changent pas.
// - Copie git qui tourne compilée : une source plus récente que son dist/ (git pull sans `npm run prepare`) est une erreur qui le dit, pas une
//   empreinte que le code exécuté n'a pas. Seules les dates sont lues dans dist/, jamais un contenu.
// - Paquet publié (pas de .git) : pas de sources suivies, donc pas d'empreinte ; le numéro seul, et la commande dit pourquoi.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Les sources exécutées, toujours : le reste vient de `files` du package.json (les scripts publiés, pas les outils de test de scripts/). */
const SOURCES = ['bin', 'src', 'v2/src', 'package-lock.json'];
/** Arbre de sources compilé → un fichier que chaque build réécrit (tsc réémet tout : sa date est celle du dernier build). */
const BUILDS: [string, string][] = [['src/', 'dist/empreinte-du-code.js'], ['v2/src/', 'v2/dist/cli.js']];
/** Caractères hexadécimaux gardés de l'empreinte (48 bits : deux codes différents ne se confondent pas par hasard). */
const LONGUEUR = 12;

/** La racine du paquet qui tourne : un niveau au-dessus du dossier de ce fichier (src/ ou dist/). */
const racineDuPaquet = (): string => dirname(dirname(fileURLToPath(import.meta.url)));
/** Vrai quand ce module tourne compilé (dist/) : sous les tests et en TypeScript effacé, les sources sont le code exécuté. */
const compile = (): boolean => basename(dirname(fileURLToPath(import.meta.url))) === 'dist';

/** Les variables GIT_* (un hook git en pose) ne désignent pas le dépôt du paquet : elles ne sont pas transmises. */
const envSansGit = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));

/**
 * Les sources suivies par git dans la copie `racine` (chemins triés), ou null quand `racine` n'est pas la racine d'une copie git (paquet publié) :
 * chaque fichier suivi de bin/, src/, v2/src/, des scripts de `files` et le verrou des dépendances. Un fichier de dist/, suivi par personne, n'y
 * entre jamais. Erreur quand git ne répond pas : jamais une liste partielle.
 */
function sourcesSuivies(racine: string): string[] | null {
  if (!existsSync(join(racine, '.git'))) return null;
  const pkg = JSON.parse(readFileSync(join(racine, 'package.json'), 'utf8')) as { files?: string[] };
  const chemins = [...SOURCES, ...(pkg.files ?? []).filter((f) => f.startsWith('scripts/'))];
  try {
    const sortie = execFileSync('git', ['ls-files', '-z', '--', ...chemins], {
      cwd: racine, encoding: 'utf8', env: envSansGit(), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
    });
    return sortie.split('\0').filter(Boolean).sort();
  } catch (e) {
    throw new Error(`empreinte du code : git ls-files en échec dans ${racine} (${(e as Error).message.split('\n')[0]})`);
  }
}

/**
 * L'empreinte (12 hex) de `sources` dans `racine`, dans l'ordre des chemins : chemin, taille, contenu du dossier (un changement non commité compte ;
 * deux arbres qui ne diffèrent que par la frontière entre deux fichiers ne se confondent pas). Un fichier suivi supprimé du dossier compte comme tel.
 */
function empreinte(racine: string, sources: string[]): string {
  const h = createHash('sha256');
  for (const f of sources) {
    const chemin = join(racine, f);
    if (!existsSync(chemin)) { h.update(`absent\0${f}\0`); continue; }
    const contenu = readFileSync(chemin);
    h.update(`fichier\0${f}\0${contenu.length}\0`);
    h.update(contenu);
  }
  return h.digest('hex').slice(0, LONGUEUR);
}

/** La date de modification de `f`, ou null (absent). */
const dateDe = (f: string): number | null => {
  try {
    return statSync(f).mtimeMs;
  } catch {
    return null;
  }
};

/**
 * La première source compilée de `sources` modifiée après le build de son arbre (src/ → dist/, v2/src/ → v2/dist/), ou null : dist/ n'a pas été
 * reconstruit depuis (git pull sans `npm run prepare`). Un arbre jamais construit n'est pas jugé. Seules des dates sont lues dans dist/ : un
 * fichier périmé qui y reste ne change rien.
 */
function sourcePlusRecenteQueLeBuild(racine: string, sources: string[]): string | null {
  for (const [arbre, repere] of BUILDS) {
    const build = dateDe(join(racine, repere));
    if (build === null) continue;
    const f = sources.find((s) => s.startsWith(arbre) && (dateDe(join(racine, s)) ?? 0) > build);
    if (f) return f;
  }
  return null;
}

/**
 * `<version>+<empreinte>` du paquet de `racine` (3.1.1+0a1b2c3d4e5f), relue à chaque appel. `execute` : ce que node exécute, `dist` (défaut d'un
 * paquet nommé, et de ce paquet quand il tourne compilé) ou `src` (ce paquet sous les tests).
 * - Copie git : l'empreinte des sources suivies du dossier. Avec `dist`, une source modifiée après le build lève : la copie n'exécute pas ce que
 *   son empreinte dirait (`npm run prepare`).
 * - Paquet publié (pas de .git) : le numéro seul, que le moteur ne prend jamais pour le même code.
 */
export function identiteDuCode(o: { racine?: string; execute?: 'dist' | 'src' } = {}): string {
  const racine = o.racine ?? racineDuPaquet();
  const execute = o.execute ?? (o.racine !== undefined || compile() ? 'dist' : 'src');
  const { version } = JSON.parse(readFileSync(join(racine, 'package.json'), 'utf8')) as { version: string };
  const sources = sourcesSuivies(racine);
  if (sources === null) return version;
  const perimee = execute === 'dist' ? sourcePlusRecenteQueLeBuild(racine, sources) : null;
  if (perimee) throw new Error(`empreinte du code : dist/ pas reconstruit dans ${racine} (${perimee} modifié après le dernier build) — y lancer npm run prepare`);
  return `${version}+${empreinte(racine, sources)}`;
}

/**
 * `cadence --version --empreinte` : imprime l'identité, code 0. Code 1 et la raison quand elle ne se calcule pas (dist/ pas reconstruit, git muet) :
 * le moteur lit « version de cadence en échec », jamais une empreinte fausse. Paquet publié : le numéro seul, et pourquoi sur la sortie d'erreur.
 */
export function imprimerIdentite(io: { out: (l: string) => void; err: (l: string) => void }, identite: () => string = () => identiteDuCode()): number {
  let i: string;
  try {
    i = identite();
  } catch (e) {
    io.err((e as Error).message);
    return 1;
  }
  io.out(i);
  if (!i.includes('+')) io.err('empreinte du code : ce paquet n\'est pas une copie git, ses sources ne sont pas suivies — numéro seul (pour comparer deux machines : une copie git au même commit sur chacune)');
  return 0;
}

/** Une identité lue (`3.1.1+0a1b2c3d4e5f`, ou `3.1.1` seule d'une cadence sans --empreinte) : sa version et son empreinte (null sans). */
interface IdentiteLue {
  version: string;
  empreinte: string | null;
}

/**
 * L'identité imprimée par une commande (pur) : sa dernière ligne non vide, une version x.y.z (pré-version comprise, « v » initial retiré), suivie ou non
 * de `+<12 hex>`, et rien d'autre ; null sinon. Jamais un nombre pris au milieu d'un texte : « node v22.1.0 » n'est pas une version de cadence.
 */
export function identiteLue(stdout: string): IdentiteLue | null {
  const derniere = stdout.trim().split('\n').pop()?.trim() ?? '';
  const m = new RegExp(`^v?(\\d+\\.\\d+\\.\\d+(?:-[\\w.-]+)?)(?:\\+([0-9a-f]{${LONGUEUR}}))?$`).exec(derniere);
  return m ? { version: m[1]!, empreinte: m[2] ?? null } : null;
}
