// L1044 : l'avis de `raf start` sur un lot à critère ouvert — sans liste finie de cas (clé `cas:` du lot ou section `cas:` de sa fiche),
// ou sur plusieurs outils. Séparé de la lecture de `cas:` (critere-ouvert.ts) : le plan ne dépend pas de la porte ni des fiches.
import { statSync } from 'node:fs';
import { join } from 'node:path';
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
 * Les commandes qu'une aide documente, avec leur outil : « cadence <cmd> » ou « raf <a>|<b> » en début de ligne indentée ou après une colonne
 * (deux espaces ou plus, « raf start <id>        raf done <id> ») ou après « | » (« raf migrate … | cadence migrate … ») — la prose de l'aide n'en compte pas. Un « cadence <x> » ou « raf <x> » d'un lot
 * n'est un outil que s'il est documenté sous ce nom-là : « cadence list » n'en est pas un (seul « raf list » l'est), « cadence peut lire » non plus.
 */
export function commandesDocumentees(aide: string): Set<string> {
  return new Set([...aide.matchAll(/(?:^|\s{2}|\| )(cadence|raf) ([a-z][a-z-]*(?:\|[a-z][a-z-]*)*)/gm)].flatMap((m) => m[2]!.split('|').map((c) => `${m[1]} ${c}`)));
}

/** Le début de chaque ligne d'avis : l'attente (raf attente) la reconnaît pour la montrer à la mise en attente et à l'application. */
export const estAvisCritereOuvert = (ligne: string): boolean => ligne.startsWith('raf: ') && / : critère ouvert /.test(ligne);

/**
 * Les marqueurs d'un critère ouvert, cherchés sans casse dans le titre, le `goal:` et les notes du lot. Liste finie et
 * documentée (docs/raf.md#open-criterion-a-finite-list-of-cases-l1044) : un critère qui ne s'y trouve pas n'est pas signalé.
 */
const MARQUEURS_OUVERTS = [
  'tout changement', 'toute modification', 'tous les cas', 'toutes les commandes', 'chaque commande',
  'jamais un faux', 'jamais de faux', 'aucun faux',
  'any change', 'every command', 'all commands', 'never a false',
] as const;

/**
 * Les locutions qui contiennent un marqueur sans porter de critère : « retiré dans tous les cas » dit « toujours », pas « une liste de cas ».
 * Elles sont effacées du texte avant la recherche ; le reste du texte garde ses marqueurs.
 */
const LOCUTIONS_EXCLUES = ['dans tous les cas', 'en tous les cas'] as const;

const norm = (s: string) => s.toLowerCase().replace(/[’`]/g, '\'').replace(/\s+/g, ' ');

/** Un marqueur en mots entiers : ni lettre ni chiffre collé avant ou après (« many changes » ne contient pas « any change »). */
const enMotsEntiers = (m: string) => new RegExp(`(?<![\\p{L}\\p{N}_])${m}(?![\\p{L}\\p{N}_])`, 'u');
const MOTIFS = MARQUEURS_OUVERTS.map((m) => [m, enMotsEntiers(m)] as const);
const SANS_LOCUTIONS = new RegExp(LOCUTIONS_EXCLUES.map((l) => enMotsEntiers(l).source).join('|'), 'gu');

/** Le premier marqueur de critère ouvert d'un texte, en mots entiers et hors locutions exclues ; null s'il n'en porte pas. */
export function marqueurOuvert(texte: string): string | null {
  const t = norm(texte).replace(SANS_LOCUTIONS, ' ');
  return MOTIFS.find(([, re]) => re.test(t))?.[0] ?? null;
}

/** Le premier marqueur de critère ouvert du lot, cherché dans chaque texte à part (titre, goal, chaque note) : deux textes voisins n'en fabriquent pas un. */
function critereOuvert(lot: Lot): string | null {
  const trouves = [lot.title, lot.goal ?? '', ...lot.notes.map((n) => n.text)].map(marqueurOuvert);
  return MARQUEURS_OUVERTS.find((m) => trouves.includes(m)) ?? null;
}

/** Les outils distincts que des textes nomment (`cadence run`, `raf start`, commandes documentées sous cet outil seulement), dans l'ordre de première mention. */
function outilsCites(textes: string[], commandes: ReadonlySet<string>): string[] {
  const vus = textes.flatMap((t) => [...t.matchAll(/(?<![\w/.-])(cadence|raf) ([a-z][a-z-]*)(?![\w-])/g)].map((m) => `${m[1]} ${m[2]}`)).filter((c) => commandes.has(c));
  return [...new Set(vus)];
}

/** Les textes d'un cas de fiche (titre, déclencheur, étapes, alternatives…), à toute profondeur. */
const textesDe = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(textesDe) : v && typeof v === 'object' ? Object.values(v).flatMap(textesDe) : [];

/** Un cas de fiche compte s'il est un objet titré, comme `cadence spec check` l'exige : `cas: [null]` ou `[{}]` n'en est pas une liste. */
const casValide = (c: unknown): boolean => {
  const titre = c && typeof c === 'object' && !Array.isArray(c) ? (c as { titre?: unknown }).titre : undefined;
  return typeof titre === 'string' && titre.trim() !== '';
};

/**
 * Les cas des fiches du lot (`<porte.spec.dir>/<écran>/fiche.yaml` reliée par `ecran.lot` ou `sujet.lot`, section `cas:`), seulement les cas
 * titrés : la fiche porte la liste finie, le plan n'a pas à la recopier. Un cadence.yaml illisible laisse le dossier par défaut ; un chemin
 * qui n'est pas un dossier n'a pas de fiche.
 */
function casDesFiches(lot: string, { root, configPath }: ContexteAvis): unknown[] {
  let dir = 'docs/specs';
  try {
    dir = readPorteConfig(configPath).spec.dir;
  } catch {
    // dossier par défaut : la porte dira elle-même ce qui ne va pas dans cadence.yaml
  }
  if (!statSync(join(root, dir), { throwIfNoEntry: false })?.isDirectory()) return [];
  const lien = (v: unknown) => (v && typeof v === 'object' ? (v as { lot?: unknown }).lot : undefined);
  return fichesDuDossier(root, dir)
    .filter(({ doc }) => lien(doc.ecran) === lot || lien(doc.sujet) === lot)
    .flatMap(({ doc }) => (Array.isArray(doc.cas) ? doc.cas.filter(casValide) : []));
}

/** La fin de l'avis « non vérifié » quand le start est joué : le lot est démarré. */
export const LOT_DEMARRE = 'le lot est bien passé à doing';
/** La même fin quand le start n'est que mis en attente (raf attente) : le lot n'est pas encore démarré. */
export const LOT_EN_ATTENTE = 'le start reste en attente, le lot n\'est pas encore démarré';

/**
 * Les avertissements du passage de `id` à `status` : seulement au démarrage (`doing`) d'un lot de premier niveau. Lus après l'écriture du
 * plan, ils ne la font jamais échouer : une lecture qui casse (fiche, dossier) se dit en une ligne, le lot reste démarré.
 */
export function avisDeDemarrage(plan: Plan, id: string, status: Status, ctx: ContexteAvis): string[] {
  if (status !== 'doing' || id.includes('/')) return [];
  try {
    return avisCritereOuvert(plan.lot(id), ctx);
  } catch (e) {
    return [`raf: ${id} : critère ouvert non vérifié (${e instanceof Error ? e.message : String(e)}) — ${LOT_DEMARRE}`];
  }
}

/**
 * Les avertissements de `raf start` pour un lot à critère ouvert : sans `cas:`, et s'il nomme plusieurs outils (titre, goal, cas du lot et
 * cas de ses fiches). Aucun pour un lot sans marqueur : un critère fermé n'a pas besoin de liste.
 */
function avisCritereOuvert(lot: Lot, ctx: ContexteAvis): string[] {
  const marqueur = critereOuvert(lot);
  if (!marqueur) return [];
  const avis: string[] = [];
  const doc = 'docs/raf.md#open-criterion-a-finite-list-of-cases-l1044';
  const fiches = casDesFiches(lot.id, ctx);
  if (!lot.cas && fiches.length === 0) {
    avis.push(`raf: ${lot.id} : critère ouvert (« ${marqueur} ») sans liste finie de cas d'acceptation — écrire la section cas: de sa fiche (ecran.lot: ${lot.id}) ou la clé cas: du lot (un cas par entrée) avant le code (${doc})`);
  }
  const outils = outilsCites([lot.title, lot.goal ?? '', ...(lot.cas ?? []), ...fiches.flatMap(textesDe)], ctx.commandes);
  if (outils.length > 1) avis.push(`raf: ${lot.id} : critère ouvert sur plusieurs outils (${outils.join(', ')}) — couper un lot par outil (${doc})`);
  return avis;
}
