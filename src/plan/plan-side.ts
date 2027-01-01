// Les fichiers d'un commit de plan seul vus par le hook pre-push : le plan, tout ce qui vit sous `.cadence/` (registre des demandes, archives,
// notes), ce que `plan.onWrite` régénère (`plan.onWrite.files` de cadence.yaml) et les chemins générés de `plan.generated` ; jamais la configuration,
// dont les commandes de porte changent ce qui est jugé.
// Sans cela, un commit qui ne régénère que les Nouveautés et la copie publiée du plan après le verdict de revue fait refuser le push ;
// un commit de plan (création d'un lot, d'une demande sous .cadence/demandes/) qui cite des lots ouverts compte comme du code de ces lots sans revue,
// et le sha qu'un run vient d'intégrer perd son verdict de porte sous un tel commit.
// Une seule définition pour la revue (src/plan/audit.ts) et la porte (src/push/push-guard.ts), et `plan.onWrite.files` lu dans le cadence.yaml du
// commit jugé, jamais dans l'arbre courant : une sortie déclarée après coup ne fait pas hériter du code d'un verdict rendu sans elle.
import { parse } from 'yaml';
import { FICHIER_CONNAISSANCES } from '../../scripts/connaissances-run.mjs';
import { lireDerives } from '../../scripts/derives-du-plan.mjs';
import { DOCS_RELEASE_FILE } from '../docsync/docs-release-file.js';
import { fileAt } from '../git.js';

/** Le dossier de cadence à la racine du dépôt : rien n'y est du code d'un lot. */
const CADENCE_DIR = '.cadence/';

/**
 * Un document du registre des demandes (`.cadence/demandes/D-<n>.json`, jamais un autre JSON de ce dossier, L806) : comme le plan, aucun test de la porte
 * n'est censé le lire, et un commit qui ne touche que lui et le plan se pousse sans porte, même quand `porte.gate.readsPlan` déclare qu'un test lit le
 * plan (sinon toute la porte se rejoue pour un JSON).
 */
export function isRequestFile(file: string): boolean {
  return /^\.cadence\/demandes\/D-\d+\.json$/.test(file);
}

/**
 * Le fichier des connaissances du projet (`.cadence/connaissances.md`, L1016) : le lead y ajoute le piège « Pitfall: » d'une revue et le commite avec
 * le plan, après `raf done`. Ce commit cite le lot sans en être le travail : il ne rouvre pas la revue du lot (isPlanOnly), comme au hook pre-push.
 */
export function isKnowledgeFile(file: string): boolean {
  return file === FICHIER_CONNAISSANCES.replaceAll('\\', '/'); // git nomme ses chemins avec des /
}

/** Les documents relus avant une version (`.cadence/docs-release.yaml`, L1364) : écrits par `cadence docs confirm` et commités seuls, sans être le travail d'un lot. */
export const isDocsReleaseFile = (file: string): boolean => file === DOCS_RELEASE_FILE;

/** Le plan et la configuration, chemins relatifs à la racine du dépôt. */
export interface PlanSideRefs {
  planFile: string;
  config: string;
}

/**
 * Le prédicat « fichier du plan » : chemins relatifs à la racine du dépôt (`planFile`, `config`, `produced`, `generated`). Un chemin de `generated` désigne
 * ce fichier ou, s'il est un dossier, tout ce qu'il contient.
 */
function planSide(o: PlanSideRefs & { produced: readonly string[]; generated: readonly string[] }): (file: string) => boolean {
  const produced = new Set(o.produced);
  const inGenerated = (f: string) => o.generated.some((g) => f === g || f.startsWith(`${g}/`));
  return (f) => f !== o.config && (f === o.planFile || f.startsWith(CADENCE_DIR) || produced.has(f) || inGenerated(f));
}

/** `plan.onWrite.files` et `plan.generated` du cadence.yaml de `rev` ; vides sans la clé, hors du dépôt ou illisibles. */
function sideKeysAt(root: string, rev: string, config: string): { produced: string[]; generated: string[] } {
  try {
    const d = lireDerives((parse(fileAt(root, rev, config) ?? '') as { plan?: unknown } | null)?.plan);
    return { produced: d.produits, generated: d.generes };
  } catch {
    return { produced: [], generated: [] };
  }
}

/**
 * « Fichier du plan » au commit `rev` : le plan, `.cadence/**`, les sorties de `plan.onWrite` et les chemins générés de `plan.generated` (Nouveautés et
 * copie publiée du plan régénérées après le verdict) déclarés dans le cadence.yaml de ce commit, jamais la configuration.
 */
export function planSideAt(root: string, rev: string, refs: PlanSideRefs): (file: string) => boolean {
  return planSide({ ...refs, ...sideKeysAt(root, rev, refs.config) });
}
