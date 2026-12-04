// La seule lecture des fichiers dérivés du plan qu'un projet déclare dans cadence.yaml (`plan.onWrite`,
// `plan.generated`, `plan.regenerate`) et le seul lanceur des commandes qui les régénèrent, pour raf et cadence deliver
// (src/config/config-onwrite.ts, src/plan/plan-side.ts, src/plan/plan-derived.ts) comme pour cadence run
// (v2/src/run/derives.ts : intégration malgré un dérivé modifié dans l'arbre principal, commit d'un `raf start` laissé
// non commité). Un seul module, car une règle de chemin corrigée d'un seul côté ferait diverger raf et cadence run.
// JavaScript, comme scripts/cle-porte.mjs : v2 l'importe hors de son rootDir (budget de lignes de v2/src, R29), sa
// déclaration est derives-du-plan.d.mts. Un fichier de `plan.files` (un journal) n'est pas un dérivé pour cadence run —
// aucune commande ne le reproduit, le remettre au commit effacerait les ajouts non commités du lead. Seuls les fichiers
// que produit une commande (`plan.onWrite.files`, `plan.generated`) le sont.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, posix } from 'node:path';
import { parse } from 'yaml';

/** Délai d'une commande de régénération (`plan.onWrite`, `plan.regenerate`) : une republication du plan, pas un build. */
export const DELAI_REGENERATION_MS = 120_000;

/** Un chemin relatif au dépôt normalisé : séparateurs « / », « ./ » et « / » finaux retirés (« . » pour la racine). */
export function cheminDuDepot(f) {
  let rel = posix.normalize(f.trim().replace(/\\/g, '/'));
  while (rel.length > 1 && rel.endsWith('/')) rel = rel.slice(0, -1);
  return rel;
}

/** `rel` (normalisé) sort du dépôt ou en est la racine. */
export const horsDuDepot = (rel) => rel === '.' || rel === '..' || rel.startsWith('../') || isAbsolute(rel);

/** Une valeur déclarée (un chemin ou une liste) en chemins du dépôt normalisés ; les chemins hors du dépôt, la racine et les non-chaînes sont écartés. */
export function cheminsDuDepot(valeur) {
  const liste = Array.isArray(valeur) ? valeur : typeof valeur === 'string' ? [valeur] : [];
  return liste.filter((f) => typeof f === 'string' && !!f.trim()).map(cheminDuDepot).filter((f) => !horsDuDepot(f));
}

const texte = (v) => (typeof v === 'string' && v.trim() ? v : undefined);

/**
 * La clé `plan` (objet) en dérivés : les fichiers produits par une commande et les commandes déclarées, chacune avec le
 * nom de sa clé, dans l'ordre où elles se jouent.
 */
export function lireDerives(p) {
  const declarees = [['plan.onWrite', p?.onWrite?.command], ['plan.regenerate', p?.regenerate]];
  return {
    produits: cheminsDuDepot(p?.onWrite?.files),
    generes: cheminsDuDepot(p?.generated),
    commandes: declarees.filter(([, c]) => !!texte(c)).map(([cle, commande]) => ({ cle, commande })),
  };
}

/** La clé `plan` du cadence.yaml de l'arbre de `repo` ; vide sans fichier, sans clé ou illisible. */
function clePlan(repo) {
  try {
    const conf = existsSync(join(repo, 'cadence.yaml')) ? parse(readFileSync(join(repo, 'cadence.yaml'), 'utf8')) : null;
    return conf?.plan && typeof conf.plan === 'object' ? conf.plan : {};
  } catch {
    return {};
  }
}

/**
 * Le plan, le modèle de son commit, les commandes qui régénèrent ses dérivés et les chemins dérivés (fichiers, ou
 * dossiers de `plan.generated`) du cadence.yaml de `repo`.
 */
export function derivesDuPlan(repo) {
  const p = clePlan(repo);
  const plan = texte(p.path)?.trim() ?? '.cadence/raf.yaml';
  const d = lireDerives(p);
  const fichiers = [...new Set([...d.produits, ...d.generes])].filter((f) => f !== plan);
  return { plan, commit: texte(p.commit) ?? 'plan: {lot} {action}', commandes: d.commandes, fichiers };
}

/** `f` est un chemin dérivé déclaré, ou dans un dossier déclaré. */
export const estDerive = (d, f) => d.fichiers.some((g) => f === g || f.startsWith(`${g}/`));

/**
 * Le motif d'un échec en une ligne : la première ligne « Error: … » de la sortie d'erreur (un script Node qui jette imprime d'abord le fichier, le code
 * fautif et un caret, puis le motif, puis la pile) ; sinon la première ligne non vide de la sortie d'erreur, puis de la sortie standard. Les lignes de pile
 * (« at … ») et la bannière « Node.js v… » ne sont jamais le motif.
 */
export function motifEchec(stderr, stdout) {
  const lignes = (t) => (t ?? '').split('\n').map((l) => l.trim()).filter((l) => l && !/^at\s/.test(l) && !/^Node\.js v\d/.test(l));
  const err = lignes(stderr);
  return err.find((l) => /^(?:\w+)?Error\b/.test(l)) ?? err[0] ?? lignes(stdout)[0] ?? '';
}

/** La cause d'un échec de `spawnSync` : délai dépassé, démarrage impossible, ou code de sortie. */
export function causeEchec(r, delaiMs) {
  if (!r.error) return `code ${r.status ?? r.signal}`;
  return r.error.code === 'ETIMEDOUT' ? `délai de ${delaiMs / 1000} s dépassé` : r.error.message;
}

/** Rejoue une commande de régénération à la racine `repo` : null si elle a réussi, sinon « commande, cause : motif ». */
export function rejouer(repo, commande) {
  const r = spawnSync('sh', ['-c', commande], { cwd: repo, encoding: 'utf8', timeout: DELAI_REGENERATION_MS, stdio: ['ignore', 'pipe', 'pipe'] });
  if (!r.error && r.status === 0) return null;
  const motif = motifEchec(r.stderr, r.stdout);
  return `${commande}, ${causeEchec(r, DELAI_REGENERATION_MS)}${motif ? ` : ${motif}` : ''}`;
}
