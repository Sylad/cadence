// Revue de code proportionnée à la taille du lot (L976, D-52). Vécu : sur 120 h, les revues ont pris 16 % du quota, toutes sur Opus, même pour un lot
// de 2 $. Règle (appliquée à la main par le lead avant ce lot) : un petit lot — moins de `review.smallLines` lignes de diff (ajoutées + retirées) hors
// tests et fichiers générés (le plan, `.cadence/`, `plan.generated`, `changelog.d/`), aucun écran (lot visible du plan), aucun fichier compté sous un
// chemin de `review.fullPaths` — se relit sur Sonnet ; sinon Opus. Un seul calcul, lu par la fin de `cadence run` (v2/src/run/run.ts) et par
// `cadence lead tour` (src/lead.ts) ; validé avec cadence.yaml (src/config-set.ts). Rien de propre à un dépôt : les chemins sensibles viennent du projet.
// JavaScript sans dépendance de build, comme scripts/nouveautes-du-run.mjs : src et v2 l'importent hors de leur rootDir.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { cheminDuPlan, lotVisible } from './nouveautes-du-run.mjs';

/** Le seuil de lignes par défaut : 100 lignes et plus, la revue passe sur Opus. */
export const LIGNES_DEFAUT = 100;
const CLES = ['smallLines', 'fullPaths'];
const FORME = 'review: { smallLines: <lignes>, fullPaths: [<chemin ou dossier/>] }';
const estObjet = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const texte = (v) => typeof v === 'string' && v.trim() !== '';
/** Un chemin relatif au dépôt : séparateurs « / », « ./ » de tête et « / » finaux retirés. */
function normal(f) {
  let n = f.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  while (n.endsWith('/')) n = n.slice(0, -1);
  return n;
}
/** `f` est `chemin` ou sous le dossier `chemin`. */
const sous = (f, chemin) => f === chemin || f.startsWith(`${chemin}/`);

/**
 * `valeur` : ce que le YAML donne sous `review:` (undefined ou null sans la clé). Rend { smallLines, fullPaths } (défauts : 100 lignes, aucun chemin) ;
 * une forme mal formée lève une Error dont le message commence par `fichier : ` et nomme la clé fautive.
 */
export function lireRevue(valeur, fichier) {
  if (valeur == null) return { smallLines: LIGNES_DEFAUT, fullPaths: [] };
  try {
    if (!estObjet(valeur)) throw new Error(`review doit être un objet ${FORME}`);
    for (const k of Object.keys(valeur)) if (!CLES.includes(k)) throw new Error(`review.${k} inconnu (attendu : ${CLES.join(', ')})`);
    const n = valeur.smallLines ?? LIGNES_DEFAUT;
    if (!Number.isInteger(n) || n < 1) throw new Error(`review.smallLines : entier ≥ 1 attendu (reçu « ${String(n)} »)`);
    const p = valeur.fullPaths ?? [];
    if (!Array.isArray(p) || !p.every(texte)) throw new Error('review.fullPaths : liste de chemins relatifs au dépôt attendue');
    const chemins = p.map(normal);
    const hors = chemins.find((c) => c === '' || c === '.' || c.startsWith('/') || c.split('/').includes('..'));
    if (hors !== undefined) throw new Error(`review.fullPaths : « ${hors} » est hors du dépôt ou en est la racine`);
    return { smallLines: n, fullPaths: chemins };
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

const yamlDu = (repo) => { try { return existsSync(join(repo, 'cadence.yaml')) ? parse(readFileSync(join(repo, 'cadence.yaml'), 'utf8')) ?? {} : {}; } catch { return {}; } };
const liste = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]).filter(texte).map(normal);

/** Un fichier de test (JS/TS, Python, Java, Kotlin, .NET), ou sous un dossier de tests : il ne compte pas. */
const TESTS = [/\.(?:test|spec)\.[cm]?[jt]sx?$/, /(?:^|\/)test_[^/]*\.py$/, /_test\.(?:py|go)$/, /Tests?\.(?:java|kt|cs)$/, /(?:^|\/)(?:test|tests|__tests__|spec)\//];

/**
 * Ce qui ne compte pas dans les lignes du lot, pour le dépôt `repo` : les tests, le plan (`plan` de cadence.yaml) et `.cadence/`, les chemins de
 * `plan.generated` (L974), les fragments `changelog.d/` (L679). Rend un prédicat sur un chemin relatif au dépôt.
 */
export function exclusDuCompte(repo) {
  const cfg = yamlDu(repo);
  const generes = ['.cadence', 'changelog.d', normal(cheminDuPlan(repo)), ...liste(estObjet(cfg.plan) ? cfg.plan.generated : undefined)];
  return (f) => TESTS.some((re) => re.test(f)) || generes.some((g) => sous(f, g));
}

const git = (cwd, ...a) => spawnSync('git', ['-c', 'core.quotePath=false', ...a], { cwd, encoding: 'utf8', maxBuffer: 64 << 20 });

/** Lignes ajoutées + retirées par fichier sur les commits `commits` (fusions sans diff, binaires à 0), ou null : git illisible. */
export function lignesParFichier(repo, commits) {
  if (!commits.length) return new Map();
  const r = git(repo, 'show', '--numstat', '--format=', '--no-renames', ...commits);
  if (r.status !== 0) return null;
  const m = new Map();
  const n = (v) => (/^\d+$/.test(v) ? Number(v) : 0); // « - » : un binaire
  for (const l of r.stdout.split('\n')) {
    const [plus, moins, ...chemin] = l.split('\t');
    if (chemin.length) m.set(chemin.join('\t'), (m.get(chemin.join('\t')) ?? 0) + n(plus) + n(moins));
  }
  return m;
}

/**
 * Le modèle conseillé pour relire le lot `lot` du dépôt `repo` dont le travail est `commits` (shas) : { modele: 'sonnet' | 'opus', raison, lignes,
 * visible, sensibles }. `visible` : le lot est visible au plan (lu dans le plan quand il n'est pas donné). null : git illisible.
 */
export function revueConseillee(repo, { lot, commits, visible }) {
  const cfg = lireRevue(yamlDu(repo).review, 'cadence.yaml');
  const parFichier = lignesParFichier(repo, commits);
  if (!parFichier) return null;
  const exclu = exclusDuCompte(repo);
  const comptes = [...parFichier].filter(([f]) => !exclu(f));
  const lignes = comptes.reduce((s, [, n]) => s + n, 0);
  const ecran = visible ?? lotVisible(repo, lot);
  const sensibles = comptes.map(([f]) => f).filter((f) => cfg.fullPaths.some((p) => sous(f, p))).sort();
  const nombre = `${lignes} ligne${lignes > 1 ? 's' : ''}`;
  if (lignes < cfg.smallLines && !ecran && !sensibles.length) return { modele: 'sonnet', raison: `${nombre}, pas d'écran`, lignes, visible: false, sensibles };
  const pourquoi = [
    ...(lignes >= cfg.smallLines ? [`${nombre} (seuil ${cfg.smallLines})`] : []),
    ...(ecran ? ['lot visible'] : []),
    ...(sensibles.length ? [`touche ${sensibles[0]}${sensibles.length > 1 ? ` et ${sensibles.length - 1} autre${sensibles.length > 2 ? 's' : ''}` : ''} (review.fullPaths)`] : []),
  ];
  return { modele: 'opus', raison: pourquoi.join(', '), lignes, visible: ecran, sensibles };
}

/** La ligne imprimée : « revue conseillée : sonnet — 42 lignes, pas d'écran ». */
export const ligneRevue = (c) => `revue conseillée : ${c.modele} — ${c.raison}`;

/**
 * La ligne de fin d'un run intégré (v2/src/run/run.ts, au détail de l'état integre) : le conseil pour les commits de `depuis` (la cible vue à l'avance
 * rapide) à la tête du worktree `worktree`, fusions exclues ; `visible` : lu dans le plan au lancement du run. Rien sans commit, git illisible, ou une clé
 * `review:` mal formée (la validation de cadence.yaml la refuse ; l'intégration n'en dépend pas).
 */
export function revueDuRun(worktree, depuis, { lot, visible = false } = {}) {
  const r = depuis ? git(worktree, 'rev-list', '--no-merges', `${depuis}..HEAD`) : null;
  const commits = r?.status === 0 ? r.stdout.split('\n').filter(Boolean) : [];
  if (!commits.length) return [];
  try {
    const c = revueConseillee(worktree, { lot, commits, visible });
    return c ? [ligneRevue(c)] : [];
  } catch {
    return [];
  }
}
