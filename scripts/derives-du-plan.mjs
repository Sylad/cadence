// L868 : les fichiers dérivés du plan qu'un projet déclare dans cadence.yaml, et les commandes qui les régénèrent, lus pour cadence run
// (v2/src/run/derives.ts : intégration malgré un dérivé modifié dans l'arbre principal, commit d'un `raf start` laissé non commité).
// L923 ne lisait que `plan.onWrite` ; L868 (ol-companion L121 le 25-11, L278 le 02-12) y ajoute `plan.files` et `plan.generated` (un dossier couvre
// son contenu, ex. frontend/public/nouveautes-data), régénérés par `plan.regenerate` après `plan.onWrite`. JavaScript, comme scripts/cle-porte.mjs :
// v2 l'importe hors de son rootDir (budget de lignes de v2/src, R29), sa déclaration est derives-du-plan.d.mts.
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, posix } from 'node:path';
import { parse } from 'yaml';

/** La clé `plan` du cadence.yaml de l'arbre de `repo` ; vide sans fichier, sans clé ou illisible. */
function clePlan(repo) {
  try {
    const conf = existsSync(join(repo, 'cadence.yaml')) ? parse(readFileSync(join(repo, 'cadence.yaml'), 'utf8')) : null;
    return conf?.plan && typeof conf.plan === 'object' ? conf.plan : {};
  } catch {
    return {};
  }
}

const texte = (v) => (typeof v === 'string' && v.trim() ? v : undefined);

/** Les chemins déclarés normalisés comme src/config-onwrite.ts (« / » final retiré) ; un chemin hors du dépôt, ou le dépôt, est écarté. */
function fichiersDeclares(brut) {
  const liste = Array.isArray(brut) ? brut : [brut];
  return liste.filter((f) => !!texte(f))
    .map((f) => posix.normalize(f.trim().replace(/\\/g, '/')).replace(/\/$/, ''))
    .filter((f) => f && f !== '.' && f !== '..' && !f.startsWith('../') && !isAbsolute(f));
}

/** `plan.onWrite.command` puis `plan.regenerate`, celles déclarées, chacune avec le nom de sa clé. */
function commandes(p) {
  const declarees = [['plan.onWrite', p.onWrite?.command], ['plan.regenerate', p.regenerate]];
  return declarees.filter(([, c]) => !!texte(c)).map(([cle, commande]) => ({ cle, commande }));
}

/**
 * Le plan, le modèle de son commit, les commandes qui régénèrent ses dérivés et les chemins dérivés (fichiers, ou dossiers de `plan.generated`),
 * lus dans le cadence.yaml de l'arbre de `repo`.
 */
export function derivesDuPlan(repo) {
  const p = clePlan(repo);
  const plan = texte(p.path)?.trim() ?? '.cadence/raf.yaml';
  const fichiers = [...new Set([p.onWrite?.files, p.files, p.generated].flatMap(fichiersDeclares))].filter((f) => f !== plan);
  return { plan, commit: texte(p.commit) ?? 'plan: {lot} {action}', commandes: commandes(p), fichiers };
}

/** `f` est un chemin dérivé déclaré, ou dans un dossier déclaré. */
export const estDerive = (d, f) => d.fichiers.some((g) => f === g || f.startsWith(`${g}/`));
