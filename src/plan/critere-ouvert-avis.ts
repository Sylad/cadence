// L1044 : l'avis de `raf start` sur un lot à critère ouvert — sans liste finie de cas (clé `cas:` du lot ou section `cas:` de sa fiche),
// ou sur plusieurs outils. Séparé de la lecture de `cas:` (critere-ouvert.ts) : le plan ne dépend pas de la porte ni des fiches.
import { readPorteConfig } from '../porte/porte-config.js';
import { fichesDuDossier } from '../spec.js';
import type { Lot, Plan, Status } from './plan.js';

/** Ce que l'avis lit hors du plan : la racine du dépôt, son cadence.yaml (porte.spec.dir) et les commandes documentées (`cadence run`, `raf start`). */
interface ContexteAvis {
  root: string;
  configPath: string;
  commandes: ReadonlySet<string>;
}

/**
 * Les commandes qu'une aide documente : « cadence <cmd> » ou « raf <a>|<b> » en début de ligne indentée ou après une colonne (deux espaces
 * ou plus, « raf start <id>        raf done <id> ») — la prose de l'aide n'en compte pas. Un mot qui suit `cadence` ou `raf` dans un lot
 * n'est un outil que s'il en est une (« cadence peut lire » n'en nomme aucun).
 */
export function commandesDocumentees(aide: string): Set<string> {
  return new Set([...aide.matchAll(/(?:^|\s{2})(?:cadence|raf) ([a-z][a-z-]*(?:\|[a-z][a-z-]*)*)/gm)].flatMap((m) => m[1]!.split('|')));
}

/**
 * Les marqueurs d'un critère ouvert, cherchés sans casse dans le titre, le `goal:` et les notes du lot. Liste finie et
 * documentée (docs/raf.md#open-criterion-a-finite-list-of-cases-l1044) : un critère qui ne s'y trouve pas n'est pas signalé.
 */
const MARQUEURS_OUVERTS = [
  'tout changement', 'toute modification', 'tous les cas', 'toutes les commandes', 'chaque commande',
  'jamais un faux', 'jamais de faux', 'aucun faux',
  'any change', 'every command', 'all commands', 'never a false',
] as const;

const norm = (s: string) => s.toLowerCase().replace(/[’`]/g, '\'').replace(/\s+/g, ' ');

/** Le premier marqueur de critère ouvert du lot (titre, goal, notes), ou null. */
function critereOuvert(lot: Lot): string | null {
  const texte = norm([lot.title, lot.goal ?? '', ...lot.notes.map((n) => n.text)].join('\n'));
  return MARQUEURS_OUVERTS.find((m) => texte.includes(m)) ?? null;
}

/** Les outils distincts que le titre, le goal et les cas nomment (`cadence run`, `raf start`, commandes documentées seulement), dans l'ordre de première mention. */
function outilsCites(lot: Lot, commandes: ReadonlySet<string>): string[] {
  const texte = [lot.title, lot.goal ?? '', ...(lot.cas ?? [])].join('\n');
  const vus = [...texte.matchAll(/(?<![\w/.-])(cadence|raf) ([a-z][a-z-]*)(?![\w-])/g)].filter((m) => commandes.has(m[2]!)).map((m) => `${m[1]} ${m[2]}`);
  return [...new Set(vus)];
}

/**
 * Le nombre de cas des fiches du lot (`<porte.spec.dir>/<écran>/fiche.yaml` reliée par `ecran.lot` ou `sujet.lot`, section `cas:` non vide) :
 * la fiche porte la liste finie, le plan n'a pas à la recopier. Un cadence.yaml illisible laisse le dossier par défaut.
 */
function casDesFiches(lot: string, { root, configPath }: ContexteAvis): number {
  let dir = 'docs/specs';
  try {
    dir = readPorteConfig(configPath).spec.dir;
  } catch {
    // dossier par défaut : la porte dira elle-même ce qui ne va pas dans cadence.yaml
  }
  const lien = (v: unknown) => (v && typeof v === 'object' ? (v as { lot?: unknown }).lot : undefined);
  return fichesDuDossier(root, dir)
    .filter(({ doc }) => lien(doc.ecran) === lot || lien(doc.sujet) === lot)
    .reduce((n, { doc }) => n + (Array.isArray(doc.cas) ? doc.cas.length : 0), 0);
}

/** Les avertissements du passage de `id` à `status` : seulement au démarrage (`doing`) d'un lot de premier niveau. */
export function avisDeDemarrage(plan: Plan, id: string, status: Status, ctx: ContexteAvis): string[] {
  return status === 'doing' && !id.includes('/') ? avisCritereOuvert(plan.lot(id), ctx) : [];
}

/**
 * Les avertissements de `raf start` pour un lot à critère ouvert : sans `cas:`, et s'il nomme plusieurs outils. Aucun pour un lot
 * sans marqueur : un critère fermé n'a pas besoin de liste.
 */
function avisCritereOuvert(lot: Lot, ctx: ContexteAvis): string[] {
  const marqueur = critereOuvert(lot);
  if (!marqueur) return [];
  const avis: string[] = [];
  const doc = 'docs/raf.md#open-criterion-a-finite-list-of-cases-l1044';
  if (!lot.cas && casDesFiches(lot.id, ctx) === 0) {
    avis.push(`raf: ${lot.id} : critère ouvert (« ${marqueur} ») sans liste finie de cas d'acceptation — écrire la section cas: de sa fiche (ecran.lot: ${lot.id}) ou la clé cas: du lot (un cas par entrée) avant le code (${doc})`);
  }
  const outils = outilsCites(lot, ctx.commandes);
  if (outils.length > 1) avis.push(`raf: ${lot.id} : critère ouvert sur plusieurs outils (${outils.join(', ')}) — couper un lot par outil (${doc})`);
  return avis;
}
