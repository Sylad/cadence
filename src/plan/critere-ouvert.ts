// L1044 : un lot à critère ouvert (« tout changement », « jamais un faux zéro ») porte une liste finie de cas d'acceptation
// (clé `cas:`) avant le code, et un lot ne couvre qu'un outil. `raf start` le signale, sans refuser.
import type { Lot, Plan, Status } from './plan.js';

/**
 * Les marqueurs d'un critère ouvert, cherchés sans casse dans le titre, le `goal:` et les notes du lot. Liste finie et
 * documentée (docs/raf.md#open-criterion-a-finite-list-of-cases-l1044) : un critère qui ne s'y trouve pas n'est pas signalé.
 */
const MARQUEURS_OUVERTS = [
  'tout changement', 'toute modification', 'tous les cas', 'toutes les commandes', 'chaque commande',
  'jamais un faux', 'jamais de faux', 'aucun faux',
  'any change', 'every command', 'all commands', 'never a false',
] as const;

const CAS_INVALIDE = 'cas : une liste de cas d\'acceptation attendue (textes non vides)';

/** Lit `cas:` : une liste de textes non vides ; toute autre forme est un problème du lot (remonté par `raf check`) et vaut pas de liste. */
export function readCas(raw: unknown, problems: string[]): { cas?: string[] } {
  if (raw == null) return {};
  if (!Array.isArray(raw) || raw.length === 0 || !raw.every((c) => typeof c === 'string' && c.trim() !== '')) {
    problems.push(CAS_INVALIDE);
    return {};
  }
  return { cas: (raw as string[]).map((c) => c.trim()) };
}

const norm = (s: string) => s.toLowerCase().replace(/[’`]/g, '\'').replace(/\s+/g, ' ');

/** Le premier marqueur de critère ouvert du lot (titre, goal, notes), ou null. */
function critereOuvert(lot: Lot): string | null {
  const texte = norm([lot.title, lot.goal ?? '', ...lot.notes.map((n) => n.text)].join('\n'));
  return MARQUEURS_OUVERTS.find((m) => texte.includes(m)) ?? null;
}

/** Les outils distincts que le titre, le goal et les cas nomment (`cadence run`, `raf start`), dans l'ordre de première mention. */
function outilsCites(lot: Lot): string[] {
  const texte = [lot.title, lot.goal ?? '', ...(lot.cas ?? [])].join('\n');
  const vus = [...texte.matchAll(/(?<![\w/.-])(cadence|raf) ([a-z][a-z-]*)\b/g)].map((m) => `${m[1]} ${m[2]}`);
  return [...new Set(vus)];
}

/** Les avertissements du passage de `id` à `status` : seulement au démarrage (`doing`) d'un lot de premier niveau. */
export function avisDeDemarrage(plan: Plan, id: string, status: Status): string[] {
  return status === 'doing' && !id.includes('/') ? avisCritereOuvert(plan.lot(id)) : [];
}

/**
 * Les avertissements de `raf start` pour un lot à critère ouvert : sans `cas:`, et s'il nomme plusieurs outils. Aucun pour un lot
 * sans marqueur : un critère fermé n'a pas besoin de liste.
 */
function avisCritereOuvert(lot: Lot): string[] {
  const marqueur = critereOuvert(lot);
  if (!marqueur) return [];
  const avis: string[] = [];
  const doc = 'docs/raf.md#open-criterion-a-finite-list-of-cases-l1044';
  if (!lot.cas) {
    avis.push(`raf: ${lot.id} : critère ouvert (« ${marqueur} ») sans liste finie de cas d'acceptation — écrire la clé cas: du lot (un cas par entrée) avant le code (${doc})`);
  }
  const outils = outilsCites(lot);
  if (outils.length > 1) avis.push(`raf: ${lot.id} : critère ouvert sur plusieurs outils (${outils.join(', ')}) — couper un lot par outil (${doc})`);
  return avis;
}
