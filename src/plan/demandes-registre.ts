// Le registre des demandes (.cadence/demandes/D-<n>.json) lu en un seul endroit (revue L1100) : raf demande (la liste), le hook de compactage et
// lead tour s'en servent. Le filtre des noms, l'ordre par numéro, la lecture JSON et la règle « ouverte » sont ici, pour qu'un changement du format
// ne se reporte pas trois fois.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEMANDES = join('.cadence', 'demandes');

/** Une entrée telle que raf demande et cadence run l'écrivent ; les autres clés sont gardées telles quelles. */
export interface DemandeEntry {
  id: string; texte: string; date?: string; etat: string; preuve?: string | null; lots?: string[];
  precisions?: { date: string; texte: string }[]; [k: string]: unknown;
}

/** Un fichier du registre : son D-n (le nom du fichier), son entrée lue, ou l'erreur qui l'a rendue illisible. */
type RegistreFile = { id: string; entry: DemandeEntry; error?: undefined } | { id: string; entry?: undefined; error: string };

/** Le registre d'un dossier : ses fichiers par numéro ; `error` quand le dossier existe mais ne se lit pas (droits, fichier à sa place). */
interface RegistreLu { files: RegistreFile[]; error?: string }

const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0]!;

/** « livree » est « livrée », « Ouverte » est « ouverte » : l'état se compare sans accents ni casse, comme raf demande l'accepte. */
export const sansAccent = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** L'entrée est-elle ouverte ? Un état absent ou d'un autre type ne l'est pas. */
export const isOpenDemande = (etat: unknown) => typeof etat === 'string' && sansAccent(etat.trim()) === 'ouverte';

/**
 * Ce qui rend une entrée JSON illisible pour ses lecteurs, ou null : un objet dont `id`, `texte` et `etat` sont des textes (ou absents) et `lots` une
 * liste de textes (ou absent). `lots: "L1"` passait la lecture puis faisait tomber toute la liste de raf demande sur `.join()` (revue L1100).
 */
export function entryProblem(entry: unknown): string | null {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return 'pas un objet JSON';
  const e = entry as Record<string, unknown>;
  for (const k of ['id', 'texte', 'etat']) if (e[k] !== undefined && typeof e[k] !== 'string') return `${k} n'est pas un texte`;
  if (e.lots !== undefined && !(Array.isArray(e.lots) && e.lots.every((l) => typeof l === 'string'))) return 'lots n\'est pas une liste de lots';
  return null;
}

/** Les entrées `D-<n>.json` du registre de `dir`, dans l'ordre de leur numéro ; une entrée illisible est rendue avec son erreur, jamais tue. */
export function readRegistre(dir: string): RegistreLu {
  const reg = join(dir, DEMANDES);
  if (!existsSync(reg)) return { files: [] };
  let names: string[];
  try {
    names = readdirSync(reg).filter((f) => /^D-\d+\.json$/.test(f));
  } catch (e) {
    return { files: [], error: firstLine(e) };
  }
  const files = names.sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).map((f): RegistreFile => {
    const id = f.slice(0, -5);
    try {
      const entry = JSON.parse(readFileSync(join(reg, f), 'utf8')) as unknown;
      const bad = entryProblem(entry);
      return bad === null ? { id, entry: entry as DemandeEntry } : { id, error: bad };
    } catch (e) {
      return { id, error: firstLine(e) };
    }
  });
  return { files };
}
