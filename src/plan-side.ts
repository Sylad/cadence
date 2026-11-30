// Les fichiers d'un commit de plan seul vus par le hook pre-push (L784, L786) : le plan, tout ce qui vit sous `.cadence/` (registre des demandes, archives,
// notes), ce que `plan.onWrite` régénère (`plan.onWrite.files` de cadence.yaml) et les chemins générés de `plan.generated` (L974) ; jamais la configuration,
// dont les commandes de porte changent ce qui est jugé.
// Le 30-11, deux commits qui ne régénéraient que les Nouveautés et la copie publiée du plan (frontend/public/nouveautes-data, plan-data) après le verdict de
// revue faisaient refuser le push de finance-tracker (L203, L204).
// Le 19-11, deux commits de plan (création d'un lot et d'une demande sous .cadence/demandes/) citant des lots ouverts étaient comptés comme du code de ces
// lots sans revue, et le sha qu'un run venait d'intégrer perdait son verdict de porte sous un tel commit.
// Revue r1 (m1, m3) : une seule définition pour la revue (src/audit.ts) et la porte (src/push-guard.ts), et `plan.onWrite.files` lu dans le cadence.yaml du
// commit jugé, jamais dans l'arbre courant : une sortie déclarée après coup ne fait pas hériter du code d'un verdict rendu sans elle.
import { isAbsolute } from 'node:path';
import { parse } from 'yaml';
import { repoPath } from './config-onwrite.js';
import { fileAt } from './git.js';

/** Le dossier de cadence à la racine du dépôt : rien n'y est du code d'un lot. */
const CADENCE_DIR = '.cadence/';

/**
 * Un document du registre des demandes (`.cadence/demandes/<id>.json`, L920) : comme le plan, aucun test de la porte n'est censé le lire, et un commit qui ne
 * touche que lui et le plan se pousse sans porte, même quand `orchestrate.gate.readsPlan` déclare qu'un test lit le plan (vécu 27-11 : « registre: D-4 livrée »
 * refusé au push dans ol-companion, toute la porte à rejouer pour un JSON).
 */
export function isRequestFile(file: string): boolean {
  return /^\.cadence\/demandes\/[^/]+\.json$/.test(file);
}

/** Le plan et la configuration, chemins relatifs à la racine du dépôt. */
export interface PlanSideRefs {
  planFile: string;
  config: string;
}

/**
 * Le prédicat « fichier du plan » : chemins relatifs à la racine du dépôt (`planFile`, `config`, `produced`, `generated`). Un chemin de `generated` désigne
 * ce fichier ou, s'il est un dossier, tout ce qu'il contient (L974).
 */
function planSide(o: PlanSideRefs & { produced: readonly string[]; generated: readonly string[] }): (file: string) => boolean {
  const produced = new Set(o.produced);
  const inGenerated = (f: string) => o.generated.some((g) => f === g || f.startsWith(`${g}/`));
  return (f) => f !== o.config && (f === o.planFile || f.startsWith(CADENCE_DIR) || produced.has(f) || inGenerated(f));
}

/** Une liste de chemins du dépôt (normalisés par `repoPath`) ; les chemins hors du dépôt, la racine et les non-chaînes sont écartés. */
function repoPaths(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return list.filter((f): f is string => typeof f === 'string' && !!f.trim()).map(repoPath)
    .filter((f) => f !== '.' && f !== '..' && !f.startsWith('../') && !isAbsolute(f));
}

/** `plan.onWrite.files` et `plan.generated` (L974) du cadence.yaml de `rev` ; vides sans la clé, hors du dépôt ou illisibles. */
function sideKeysAt(root: string, rev: string, config: string): { produced: string[]; generated: string[] } {
  try {
    const plan = (parse(fileAt(root, rev, config) ?? '') as { plan?: { onWrite?: { files?: unknown }; generated?: unknown } } | null)?.plan;
    return { produced: repoPaths(plan?.onWrite?.files), generated: repoPaths(plan?.generated) };
  } catch {
    return { produced: [], generated: [] };
  }
}

/**
 * « Fichier du plan » au commit `rev` : le plan, `.cadence/**`, les sorties de `plan.onWrite` et les chemins générés de `plan.generated` (L974 : Nouveautés et
 * copie publiée du plan régénérées après le verdict) déclarés dans le cadence.yaml de ce commit, jamais la configuration.
 */
export function planSideAt(root: string, rev: string, refs: PlanSideRefs): (file: string) => boolean {
  return planSide({ ...refs, ...sideKeysAt(root, rev, refs.config) });
}
