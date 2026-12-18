import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { RafError, type Lot, type Plan } from '../plan/plan.js';
import { readPorteConfig } from '../porte/porte-config.js';
import { fichesDuDossier } from '../spec.js';
import { checkInventaire, readInventaire } from './check.js';
import { computeCoverage, lotIds, nonPris } from './coverage.js';
import { referencesDir } from './store.js';

type Obj = Record<string, unknown>;

/**
 * L1251 (issue #96) : un lot de maquette — `screen: page`, `spec: true`, ou dont la fiche dessine une maquette (`ecran.maquette`).
 * `fiches` : les fiches du dossier des specs, lues une fois par l'appelant.
 */
export function isMaquetteLot(lot: Pick<Lot, 'id' | 'screen' | 'spec'>, fiches: { doc: Obj }[]): boolean {
  if (lot.screen === 'page' || lot.spec === true) return true;
  return fiches.some(({ doc }) => {
    const ecran = doc.ecran as Obj | undefined;
    return ecran?.lot === lot.id && typeof ecran.maquette === 'string' && ecran.maquette.trim() !== '';
  });
}

/** Les documents qu'un lot cite : le slug de chaque id `<slug>#<type>-<n>` de son titre, son objectif et ses notes du lead. */
export const slugsCites = (lot: Pick<Lot, 'title' | 'goal' | 'notes'>): string[] =>
  [...new Set(lotIds(lot).map((id) => id.slice(0, id.indexOf('#'))))];

/** L'inventaire d'un document : `inventaire.json` (double lecture), sinon la lecture `lectures/a.json` ; null si aucun. */
function inventaireDe(refsDir: string, slug: string): string | null {
  for (const f of [join(refsDir, slug, 'inventaire.json'), join(refsDir, slug, 'lectures', 'a.json')]) if (existsSync(f)) return f;
  return null;
}

type Justifies = (lotId: string) => Map<string, string>;

/** Les écarts d'un document cité : son inventaire absent, illisible ou invalide, ses exclusions refusées, ses éléments sans lot. */
function ecartsDuDocument(refsDir: string, slug: string, lots: Lot[], justifies: Justifies): { lignes: string[]; fichier?: string } {
  const path = inventaireDe(refsDir, slug);
  if (path === null) {
    const attendu = join(refsDir, slug, 'inventaire.json');
    return { lignes: [`${slug} : aucun inventaire (${attendu} ni lectures/a.json) — cadence ref analyse le document, ou retirer l'id du lot s'il ne désigne pas un document`] };
  }
  let inventaire: unknown;
  try {
    inventaire = readInventaire(path);
  } catch (e) {
    if (!(e instanceof RafError)) throw e;
    return { lignes: [`${slug} : ${e.message}`], fichier: path };
  }
  const invalid = checkInventaire(inventaire);
  if (invalid.length > 0) {
    return { lignes: [`${slug} : ${path} n'est ni un inventaire ni une lecture valide (${invalid.length} écart(s), voir cadence ref check) : ${invalid[0]}`], fichier: path };
  }
  const cov = computeCoverage(inventaire as Obj, lots, justifies, 'prevu');
  return { lignes: [...cov.problems.map((p) => `${path} : ${p}`), ...cov.gaps.map((g) => g.text)], fichier: path };
}

/** Le dossier des specs de cadence.yaml, ou null s'il est illisible : screen/spec du plan jugent alors seuls, sans les fiches (cadence check en parle). */
function specDirOf(configPath: string): string | null {
  try {
    return readPorteConfig(configPath).spec.dir;
  } catch {
    return null;
  }
}

type Contexte = { root: string; configPath: string; plan: Plan; lot: string; env: NodeJS.ProcessEnv };

/**
 * Ce qui empêche de clore le lot de maquette `lotId` : une ligne par élément d'un document qu'il cite sans lot de construction
 * (un lot non abandonné qui cite l'id, sans que sa fiche le justifie non pris) ni exclusion écrite, une par exclusion refusée,
 * une par document qu'on ne peut pas lire. Vide : rien à refuser (lot qui n'est pas de maquette, ou qui ne cite aucun document).
 * Le plan passé est celui que `raf done` sauvera : un lot abandonné ailleurs entre-temps fait refuser la sauvegarde (plan changé).
 */
export function maquetteSansLots(c: Contexte): { lignes: string[]; fichiers: string[] } {
  const rien = { lignes: [], fichiers: [] };
  const lot = c.plan.lots().find((l) => l.id === c.lot);
  const specDir = specDirOf(c.configPath);
  if (!lot || !isMaquetteLot(lot, specDir === null ? [] : fichesDuDossier(c.root, specDir))) return rien;
  const slugs = slugsCites(lot);
  if (slugs.length === 0) return rien;
  let refsDir: string;
  try {
    refsDir = referencesDir(c.root, c.configPath, c.env);
  } catch (e) {
    if (!(e instanceof RafError)) throw e;
    return { lignes: slugs.map((s) => `${s} : inventaire illisible, ${e.message}`), fichiers: [] };
  }
  const cache = new Map<string, Map<string, string>>();
  const justifies: Justifies = (id) => {
    if (!cache.has(id)) cache.set(id, specDir === null ? new Map() : nonPris(c.root, specDir, id));
    return cache.get(id)!;
  };
  const lots = c.plan.lots();
  const parDocument = slugs.map((slug) => ecartsDuDocument(refsDir, slug, lots, justifies));
  return { lignes: parDocument.flatMap((d) => d.lignes), fichiers: parDocument.flatMap((d) => (d.fichier ? [d.fichier] : [])) };
}

/**
 * `raf done` d'un lot de maquette : refusé tant qu'un élément d'un document qu'il cite n'a ni lot de construction ni exclusion
 * écrite (`maquetteSansLots`) ; `--force` n'en fait qu'un avertissement. Le refus vient avant toute écriture du plan.
 */
export function refuseMaquetteSansLots(c: Contexte & { force: boolean; warn: (line: string) => void }): void {
  const { lignes, fichiers } = maquetteSansLots(c);
  if (lignes.length === 0) return;
  const ou = fichiers.length ? ` dans ${fichiers.join(', ')}` : '';
  const text = [
    `${c.lot} : lot de maquette, ${lignes.length} écart(s) sans lot de construction ni exclusion écrite — le lot n'est pas clos :`,
    ...lignes.map((l) => `  ✗ ${l}`),
    `  → un lot par élément qui cite son id (raf add "… <id>"), ou l'exclusion avec sa raison (exclusions: [{ id, raison }])${ou}`
      + ', puis relancer raf done',
  ].join('\n');
  if (!c.force) throw new RafError(`${text} (--force pour passer outre)`);
  c.warn(`avertissement : ${text}`);
}
