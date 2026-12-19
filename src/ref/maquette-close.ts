import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { RafError, type Lot, type Plan } from '../plan/plan.js';
import { readPorteConfig } from '../porte/porte-config.js';
import { fichesDuDossier } from '../spec.js';
import { checkInventaire, readInventaire } from './check.js';
import { computeCoverage, lotIds, nonPris } from './coverage.js';
import { isProgramNote } from '../plan/notes-programme.js';
import { referencesDir } from './store.js';

type Obj = Record<string, unknown>;
type Fiches = { name: string; doc: Obj }[];

/**
 * L1251 (issue #96) : ce qui fait d'un lot un lot de maquette, lu dans des champs fixes — `screen: page`, `spec: true`, ou la fiche
 * qui dessine sa maquette (`ecran.lot`, `ecran.maquette`) ; null sinon. Dit dans le refus : le lead voit pourquoi son lot est jugé.
 */
function raisonMaquette(lot: Pick<Lot, 'id' | 'screen' | 'spec'>, fiches: { name?: string; doc: Obj }[]): string | null {
  if (lot.screen === 'page') return 'screen: page';
  if (lot.spec === true) return 'spec: true';
  const fiche = fiches.find(({ doc }) => {
    const ecran = doc.ecran as Obj | undefined;
    return ecran?.lot === lot.id && typeof ecran.maquette === 'string' && ecran.maquette.trim() !== '';
  });
  return fiche ? `fiche ${fiche.name ?? ''} : ecran.maquette`.replace('  ', ' ') : null;
}

/** `fiches` : les fiches du dossier des specs, lues une fois par l'appelant. */
export const isMaquetteLot = (lot: Pick<Lot, 'id' | 'screen' | 'spec'>, fiches: { name?: string; doc: Obj }[]): boolean => raisonMaquette(lot, fiches) !== null;

/** Les documents qu'un lot cite : le slug de chaque id `<slug>#<type>-<n>` de son titre, son objectif et ses notes du lead. */
export const slugsCites = (lot: Pick<Lot, 'title' | 'goal' | 'notes'>): string[] =>
  [...new Set(lotIds(lot).map((id) => id.slice(0, id.indexOf('#'))))];

/**
 * Un chemin de fichier `.json` dans un texte : ni `x.jsonl`, ni `x.json5`, ni `x.json.bak` ; le point final d'une phrase n'en fait pas
 * partie. Le préfixe d'une URL (`https://`, `file://`) ou d'un lecteur (`C:\`) reste dans la citation : `ecartsDuChemin` dit ce qu'il en lit.
 */
const CHEMIN_JSON = /(?<![\p{L}\p{N}_.\/~\\:-])(?:[a-z][a-z0-9+.-]*:\/\/|[a-z]:(?=\\))?[\p{L}\p{N}_.~\/\\-]+\.json(?![\p{L}\p{N}_-])(?!\.[\p{L}\p{N}])/giu;
/** Un chemin écrit en code en ligne : pris en entier, espaces compris (« `mes docs/inventaire.json` »). */
const CHEMIN_EN_CODE = /`([^`\n]+\.json)`/giu;

/**
 * Revue du 18-12 : les fichiers `.json` qu'un lot cite par leur chemin (titre, objectif, notes du lead — les mêmes textes que `lotIds`) :
 * une maquette qui nomme son inventaire sans recopier un seul id se fermait sans contrôle.
 */
export function cheminsCites(lot: Pick<Lot, 'title' | 'goal' | 'notes'>): string[] {
  const texte = [lot.title, lot.goal ?? '', ...lot.notes.map((n) => n.text).filter((t) => !isProgramNote(t))].join('\n');
  const enCode = [...texte.matchAll(CHEMIN_EN_CODE)].map((m) => m[1].trim());
  return [...new Set([...enCode, ...(texte.replace(CHEMIN_EN_CODE, ' ').match(CHEMIN_JSON) ?? [])])];
}

/** L'inventaire d'un document : `inventaire.json` (double lecture), sinon la lecture `lectures/a.json` ; null si aucun. */
function inventaireDe(refsDir: string, slug: string): string | null {
  for (const f of [join(refsDir, slug, 'inventaire.json'), join(refsDir, slug, 'lectures', 'a.json')]) if (existsSync(f)) return f;
  return null;
}

type Justifies = (lotId: string) => Map<string, string>;
type Juge = { lots: Lot[]; justifies: Justifies; maquette: string };
/** `ecarts` : les ids des éléments sans lot ; `slug` : le document d'un inventaire valide. */
type Ecarts = { lignes: string[]; fichier?: string; ecarts?: string[]; slug?: string };

/** Les écarts d'un fichier d'inventaire : illisible ou invalide, ses exclusions refusées, ses éléments sans lot de construction. */
function ecartsDuFichier(path: string, nom: string, j: Juge, lu?: unknown): Ecarts {
  let inventaire = lu;
  try {
    inventaire ??= readInventaire(path);
  } catch (e) {
    if (!(e instanceof RafError)) throw e;
    return { lignes: [`${nom} : ${e.message}`], fichier: path };
  }
  const invalid = checkInventaire(inventaire);
  if (invalid.length > 0) {
    return { lignes: [`${nom} : ${path} n'est ni un inventaire ni une lecture valide (${invalid.length} écart(s), voir cadence ref check) : ${invalid[0]}`], fichier: path };
  }
  const cov = computeCoverage(inventaire as Obj, j.lots, j.justifies, { mode: 'prevu', maquette: j.maquette });
  const slug = ((inventaire as Obj).document as { slug?: unknown } | undefined)?.slug;
  return {
    lignes: [...cov.problems.map((p) => `${path} : ${p}`), ...cov.gaps.map((g) => g.text)], fichier: path, ecarts: cov.gaps.map((g) => g.id),
    ...(typeof slug === 'string' ? { slug } : {}),
  };
}

/** Les écarts d'un document cité par un id : son inventaire absent, sinon ceux de son fichier. */
function ecartsDuDocument(refsDir: string, slug: string, j: Juge): Ecarts {
  const path = inventaireDe(refsDir, slug);
  if (path !== null) return ecartsDuFichier(path, slug, j);
  const attendu = join(refsDir, slug, 'inventaire.json');
  return { lignes: [`${slug} : aucun inventaire (${attendu} ni lectures/a.json) — cadence ref analyse <document.pdf> --slug ${slug} lit le document, ou retirer l'id du lot s'il ne désigne pas un document`] };
}

const genreDe = (path: string): unknown => {
  try {
    return (readInventaire(path) as Obj | null)?.genre;
  } catch {
    return undefined;
  }
};

/**
 * Les écarts d'un fichier `.json` cité par son chemin (relatif au dépôt, sinon au dossier des documents ; absolu ; `~/…`), ou null s'il
 * n'est pas un inventaire : on ne juge que le fichier nommé `inventaire.json` (présent ou non) et celui dont le champ `genre` dit
 * `inventaire` ou `lecture`. Un `package.json` cité, un fichier absent sous un autre nom : inconnus, jamais devinés.
 */
function ecartsDuChemin(cite: string, bases: string[], home: string, j: Juge): Ecarts | null {
  const nomme = cite.split(/[\\/]/).pop()!.toLowerCase() === 'inventaire.json';
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(cite) && !/^file:\/\//i.test(cite);
  if (url) return nomme ? { lignes: [`${cite} : une URL n'est pas lue — citer le chemin du fichier d'inventaire`] } : null;
  const brut = cite.replace(/^file:\/\//i, '').replace(/^~(?=\/)/, () => home);
  const candidats = isAbsolute(brut) ? [brut] : bases.map((b) => resolve(b, brut));
  const path = candidats.find((p) => existsSync(p));
  if (path === undefined) {
    return nomme ? { lignes: [`${cite} : fichier introuvable (${candidats[0]}) — corriger le chemin cité par le lot (un chemin avec espace s'écrit entre accents graves)`] } : null;
  }
  if (nomme) return ecartsDuFichier(path, cite, j);
  const genre = genreDe(path);
  return genre === 'inventaire' || genre === 'lecture' ? ecartsDuFichier(path, cite, j) : null;
}

/** Le dossier des specs de cadence.yaml, ou null s'il est illisible : screen/spec du plan jugent alors seuls, sans les fiches (cadence check en parle). */
function specDirOf(configPath: string): string | null {
  try {
    return readPorteConfig(configPath).spec.dir;
  } catch {
    return null;
  }
}

const reel = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

type Contexte = { root: string; configPath: string; plan: Plan; lot: string; env: NodeJS.ProcessEnv };
type Jugement = { lignes: string[]; fichiers: string[]; raison: string; ecarts: string[] };

/** Les fiches et les justifications « non pris » du dépôt, lues une fois pour tous les lots jugés d'un appel. */
function lecteur(c: Pick<Contexte, 'root' | 'configPath'>): { fiches: Fiches; justifies: Justifies } {
  const specDir = specDirOf(c.configPath);
  const cache = new Map<string, Map<string, string>>();
  const justifies: Justifies = (id) => {
    if (!cache.has(id)) cache.set(id, specDir === null ? new Map() : nonPris(c.root, specDir, id));
    return cache.get(id)!;
  };
  return { fiches: specDir === null ? [] : fichesDuDossier(c.root, specDir), justifies };
}

function juger(c: Contexte, l: ReturnType<typeof lecteur>): Jugement {
  const rien = { lignes: [], fichiers: [], raison: '', ecarts: [] };
  const lot = c.plan.lots().find((x) => x.id === c.lot);
  const raison = lot ? raisonMaquette(lot, l.fiches) : null;
  if (!lot || raison === null) return rien;
  const slugs = slugsCites(lot);
  const chemins = cheminsCites(lot);
  if (slugs.length === 0 && chemins.length === 0) return rien;
  let refsDir: string | null = null;
  let illisible = '';
  try {
    refsDir = referencesDir(c.root, c.configPath, c.env);
  } catch (e) {
    if (!(e instanceof RafError)) throw e;
    illisible = e.message;
  }
  const j: Juge = { lots: c.plan.lots(), justifies: l.justifies, maquette: lot.id };
  const home = c.env.HOME || homedir();
  const parChemin = chemins.flatMap((p) => ecartsDuChemin(p, refsDir === null ? [c.root] : [c.root, refsDir], home, j) ?? []);
  // Un document déjà jugé par son fichier cité ne l'est pas une seconde fois par ses ids ; un AUTRE fichier du même slug, sous le
  // dossier des documents, l'est : c'est celui que les ids désignent.
  const vus = new Set(parChemin.flatMap((d) => (d.slug ? [d.slug] : [])));
  const lus = new Set(parChemin.flatMap((d) => (d.fichier ? [reel(d.fichier)] : [])));
  const dejaJuge = (s: string): boolean => {
    const f = refsDir === null ? null : inventaireDe(refsDir, s);
    return vus.has(s) && (f === null || lus.has(reel(f)));
  };
  const restants = slugs.filter((s) => !dejaJuge(s));
  const parSlug = refsDir === null
    ? restants.map((s): Ecarts => ({ lignes: [`${s} : inventaire illisible, ${illisible}`] }))
    : restants.map((s) => ecartsDuDocument(refsDir, s, j));
  const tous = [...parChemin, ...parSlug];
  return {
    lignes: tous.flatMap((d) => d.lignes), fichiers: [...new Set(tous.flatMap((d) => (d.fichier ? [d.fichier] : [])))], raison,
    ecarts: tous.flatMap((d) => d.ecarts ?? []),
  };
}

/**
 * Ce qui empêche de clore le lot de maquette `lotId` : une ligne par élément d'un document qu'il cite (par un id, ou par le chemin
 * de son inventaire) sans lot de construction — un AUTRE lot non abandonné qui cite l'id, sans que sa fiche le justifie non pris —
 * ni exclusion écrite, une par exclusion refusée, une par document qu'on ne peut pas lire. Vide : rien à refuser (lot qui n'est pas
 * de maquette, ou qui ne cite aucun document).
 * Le plan passé est celui que `raf done` sauvera : un lot abandonné ailleurs entre-temps fait refuser la sauvegarde (plan changé).
 */
export function maquetteSansLots(c: Contexte): Jugement {
  return juger(c, lecteur(c));
}

const REMEDE = 'un lot de construction par élément, autre que la maquette, qui cite son id (raf add "… <id>"), ou l\'exclusion avec sa raison (exclusions: [{ id, raison }])';

/**
 * `raf done` d'un lot de maquette : refusé tant qu'un élément d'un document qu'il cite n'a ni lot de construction ni exclusion
 * écrite (`maquetteSansLots`) ; `--force` n'en fait qu'un avertissement, qui dit le lot clos. Le refus vient avant toute écriture du plan.
 */
export function refuseMaquetteSansLots(c: Contexte & { force: boolean; warn: (line: string) => void }): void {
  const { lignes, fichiers, raison, ecarts } = maquetteSansLots(c);
  if (lignes.length === 0) return;
  const ou = fichiers.length ? ` dans ${fichiers.join(', ')}` : '';
  // Ce qui n'est pas un élément sans lot (fichier introuvable, inventaire illisible, exclusion refusée) n'est pas compté comme tel.
  const autres = lignes.length - ecarts.length;
  const quoi = [
    ...(ecarts.length ? [`${ecarts.length} écart(s) sans lot de construction ni exclusion écrite`] : []),
    ...(autres ? [`${autres} ligne(s) à corriger avant de pouvoir le juger`] : []),
  ].join(', ');
  const lot = c.plan.lots().find((x) => x.id === c.lot);
  const siens = lot ? lotIds(lot).filter((id) => ecarts.includes(id)) : [];
  const text = (suite: string, fin: string, refus: boolean): string => [
    `${c.lot} : lot de maquette (${raison}), ${quoi} — ${suite} :`,
    ...lignes.map((l) => `  ✗ ${l}`),
    ...(ecarts.length ? [`  → ${REMEDE}${ou}${fin}`] : refus ? [`  → corriger${fin}`] : []),
    // Revue du 19-12 : un lot de construction lui-même `screen: page` ou `spec: true` est jugé comme une maquette ; le dire, avec l'issue.
    ...(refus && siens.length ? [`  → si ${c.lot} construit lui-même ${siens.join(', ')} : le plan ne distingue pas ce lot d'une maquette (${raison}) — raf done ${c.lot} --force le clôt malgré l'écart`] : []),
  ].join('\n');
  if (!c.force) throw new RafError(text('le lot n\'est pas clos', ', puis relancer raf done (--force pour passer outre)', true));
  c.warn(`avertissement : ${text('clos quand même (--force)', '', false)}`);
}

/**
 * `raf drop` d'un lot de construction (revue du 18-12 : on clôt la maquette avec des lots à faire, puis on les abandonne, et rien ne le
 * signalait), ou `raf title` qui lui retire un id (`avant` : les ids qu'il citait) : rien si le lot ne lâche aucun id, sinon une ligne
 * par maquette déjà close dont un élément lâché reste sans lot ni exclusion — ou qu'on ne peut plus juger. `plan` porte déjà le
 * changement. Une maquette encore ouverte ne dit rien ici : son `raf done` jugera.
 */
export function avisAbandonConstruction(c: Contexte, avant: string[] = []): string[] {
  const lot = c.plan.lots().find((x) => x.id === c.lot); // une sous-tâche n'est pas un lot : rien
  if (!lot) return [];
  const abandonne = lot.status === 'dropped';
  const cite = new Set(lotIds(lot));
  const ids = new Set(abandonne ? cite : avant.filter((id) => !cite.has(id)));
  if (ids.size === 0) return [];
  const fait = abandonne ? `${c.lot} abandonné` : `${c.lot} ne cite plus ${[...ids].join(', ')}`;
  const slugs = new Set([...ids].map((id) => id.slice(0, id.indexOf('#'))));
  const l = lecteur(c);
  return c.plan.lots().filter((m) => m.status === 'done' && m.id !== c.lot).flatMap((m) => {
    const j = juger({ ...c, lot: m.id }, l);
    const perdus = [...new Set(j.ecarts.filter((id) => ids.has(id)))];
    if (perdus.length === 0) {
      // L'inventaire de la maquette close a disparu ou ne se lit plus : on ne sait pas, et on le dit plutôt que de se taire.
      const injugeable = j.ecarts.length === 0 && j.lignes.length > 0 && (cheminsCites(m).length > 0 || slugsCites(m).some((s) => slugs.has(s)));
      return injugeable ? [`avertissement : ${fait} : la maquette close ${m.id} ne peut plus être jugée — ${j.lignes[0]}`] : [];
    }
    const [verbe, sa] = perdus.length === 1 ? ['n\'a', 'sa'] : ['n\'ont', 'leur'];
    const ou = j.fichiers.length ? ` dans ${j.fichiers.join(', ')}` : '';
    return [`avertissement : ${fait} : ${perdus.join(', ')} ${verbe} plus de lot de construction ni d'exclusion écrite, et ${sa} maquette ${m.id} est close`
      + ` — raf add "… ${perdus[0]}" pour un nouveau lot de construction, ou l'exclusion avec sa raison (exclusions: [{ id, raison }])${ou}`];
  });
}
