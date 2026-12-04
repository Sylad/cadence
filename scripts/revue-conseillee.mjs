// Revue de code proportionnée à la taille du lot. Mesuré : sur 120 h, les revues ont pris 16 % du quota, toutes sur
// Opus, même pour un lot de 2 $. Règle : un petit lot — moins de `review.smallLines` lignes de diff NET (ajoutées +
// retirées, un seul diff de la base du lot à son dernier commit, renommages détectés) hors tests, `changelog.d/` et
// fichiers du plan, aucun écran (lot visible du plan), aucun fichier compté sous un chemin de `review.fullPaths` — se
// relit sur Sonnet ; sinon Opus. La formule, sans lecture du plan : src/review/review-advice.ts lui donne les commits
// non revus du lot, son écran et les fichiers du plan (planSideAt) ; `cadence lead tour` et la fin de `cadence run`
// (par `raf commits --revue`) passent par lui seul. Validée avec cadence.yaml (src/config/config-set.ts). Rien de
// propre à un dépôt : les chemins sensibles viennent du projet. JavaScript sans dépendance de build, comme
// scripts/nouveautes-du-run.mjs : src l'importe hors de son rootDir.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Le seuil de lignes par défaut : 100 lignes et plus, la revue passe sur Opus. */
export const LIGNES_DEFAUT = 100;
const CLES = ['smallLines', 'fullPaths', 'second'];
const FORME = 'review: { smallLines: <lignes>, fullPaths: [<chemin ou dossier/>], second: { command: <commande> } }';
/** Second relecteur externe (L1059) : clés de `review.second` et défauts (8 relectures par fenêtre glissante de 5 h, 30 min par relecture). */
const CLES_SECOND = ['command', 'statePaths', 'cap', 'windowHours', 'timeoutMinutes'];
export const SECOND_DEFAUTS = Object.freeze({ cap: 8, windowHours: 5, timeoutMinutes: 30 });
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

/** Une liste de chemins relatifs au dépôt, normalisés ; lève en nommant `cle` si un chemin sort du dépôt. */
function chemins(p, cle) {
  if (!Array.isArray(p) || !p.every(texte)) throw new Error(`${cle} : liste de chemins relatifs au dépôt attendue`);
  const out = p.map(normal);
  const hors = out.find((c) => c === '' || c === '.' || c.startsWith('/') || c.split('/').includes('..'));
  if (hors !== undefined) throw new Error(`${cle} : « ${hors} » est hors du dépôt ou en est la racine`);
  return out;
}

/** `review.second` lu : undefined sans la clé ; sinon { command, statePaths, cap, windowHours, timeoutMinutes }, défauts compris. */
function lireSecond(v) {
  if (v == null) return undefined;
  if (!estObjet(v)) throw new Error('review.second doit être un objet { command: <commande>, statePaths, cap, windowHours, timeoutMinutes }');
  for (const k of Object.keys(v)) if (!CLES_SECOND.includes(k)) throw new Error(`review.second.${k} inconnu (attendu : ${CLES_SECOND.join(', ')})`);
  if (!texte(v.command)) throw new Error('review.second.command : la commande du second relecteur attendue (texte non vide)');
  const r = { command: v.command, statePaths: chemins(v.statePaths ?? [], 'review.second.statePaths') };
  for (const k of ['cap', 'windowHours', 'timeoutMinutes']) {
    const n = v[k] ?? SECOND_DEFAUTS[k];
    if (typeof n !== 'number' || Number.isNaN(n) || n <= 0 || (k === 'cap' && !Number.isInteger(n))) throw new Error(`review.second.${k} : nombre > 0 attendu${k === 'cap' ? ' (entier)' : ''} (reçu « ${String(n)} »)`);
    r[k] = n;
  }
  return r;
}

/**
 * `valeur` : ce que le YAML donne sous `review:` (undefined ou null sans la clé). Rend { smallLines, fullPaths, second? } (défauts : 100 lignes, aucun chemin, pas de second relecteur) ;
 * une forme mal formée lève une Error dont le message commence par `fichier : ` et nomme la clé fautive.
 */
export function lireRevue(valeur, fichier) {
  if (valeur == null) return { smallLines: LIGNES_DEFAUT, fullPaths: [] };
  try {
    if (!estObjet(valeur)) throw new Error(`review doit être un objet ${FORME}`);
    for (const k of Object.keys(valeur)) if (!CLES.includes(k)) throw new Error(`review.${k} inconnu (attendu : ${CLES.join(', ')})`);
    const n = valeur.smallLines ?? LIGNES_DEFAUT;
    if (!Number.isInteger(n) || n < 1) throw new Error(`review.smallLines : entier ≥ 1 attendu (reçu « ${String(n)} »)`);
    const second = lireSecond(valeur.second);
    return { smallLines: n, fullPaths: chemins(valeur.fullPaths ?? [], 'review.fullPaths'), ...(second ? { second } : {}) };
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

const yamlDu = (repo) => { try { return existsSync(join(repo, 'cadence.yaml')) ? parse(readFileSync(join(repo, 'cadence.yaml'), 'utf8')) ?? {} : {}; } catch { return {}; } };

/** Un fichier de test (JS/TS, Python, Java, Kotlin, .NET), ou sous un dossier de tests, ou un fragment `changelog.d/` : il ne compte jamais. */
const TESTS = [/\.(?:test|spec)\.[cm]?[jt]sx?$/, /(?:^|\/)test_[^/]*\.py$/, /_test\.(?:py|go)$/, /Tests?\.(?:java|kt|cs)$/, /(?:^|\/)(?:test|tests|__tests__|spec)\//];
const horsCompte = (f) => TESTS.some((re) => re.test(f)) || sous(f, 'changelog.d');

const git = (cwd, ...a) => spawnSync('git', ['-c', 'core.quotePath=false', '--literal-pathspecs', ...a], { cwd, encoding: 'utf8', maxBuffer: 64 << 20 });
/** L'arbre vide de git : la base d'un lot dont le premier commit est la racine du dépôt. */
const ARBRE_VIDE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/**
 * Le diff NET des commits `commits` (shas, du plus récent au plus ancien, l'ordre de `git log`) : un seul `git diff -M` de la base (parent du plus ancien)
 * au plus récent, limité aux fichiers que ces commits touchent (un commit d'un autre lot glissé entre eux sur d'autres fichiers ne compte pas). Un correctif
 * qui réécrit les lignes du feat les compte une fois ; un `git mv` pur vaut 0 ligne. Rend une entrée par fichier : `fichier` (chemin d'arrivée), `avant`
 * (chemin de départ d'un renommage), `lignes` (ajoutées + retirées, binaire à 0) ; null : git illisible.
 */
export function diffNet(repo, commits) {
  if (!commits.length) return [];
  const touches = git(repo, 'show', '--name-only', '--format=', '--no-renames', '-z', ...commits);
  if (touches.status !== 0) return null;
  const fichiers = [...new Set(touches.stdout.split('\0').map((f) => f.trim()).filter(Boolean))];
  if (!fichiers.length) return [];
  const parent = git(repo, 'rev-parse', '--verify', '-q', `${commits.at(-1)}^`);
  const base = parent.status === 0 ? parent.stdout.trim() : ARBRE_VIDE;
  const r = git(repo, 'diff', '--numstat', '-z', '-M', base, commits[0], '--', ...fichiers);
  if (r.status !== 0) return null;
  const n = (v) => (/^\d+$/.test(v) ? Number(v) : 0); // « - » : un binaire
  const morceaux = r.stdout.split('\0'), out = [];
  for (let i = 0; i < morceaux.length; i++) {
    const [plus, moins, chemin] = morceaux[i].split('\t');
    if (moins === undefined) continue;
    // -z : « plus\tmoins\tchemin » ; un renommage « plus\tmoins\t », puis le chemin de départ et celui d'arrivée en deux champs
    if (chemin) out.push({ fichier: chemin, lignes: n(plus) + n(moins) });
    else { out.push({ avant: morceaux[i + 1], fichier: morceaux[i + 2], lignes: n(plus) + n(moins) }); i += 2; }
  }
  return out;
}

/**
 * Le modèle conseillé pour relire le travail `commits` (shas, du plus récent au plus ancien) du dépôt `repo` : {
 * modele: 'sonnet' | 'opus', raison, lignes, visible, sensibles }. `visible` : le lot est visible ou a un écran ;
 * `plan` : prédicat des fichiers du plan (src/plan/plan-side.ts planSideAt), hors du compte comme les tests et
 * `changelog.d/`. Un fichier renommé est jugé à son chemin d'arrivée, et sensible si l'un de ses deux chemins est sous
 * `review.fullPaths`. null : git illisible ; une clé `review:` mal formée lève (lireRevue).
 */
export function revueConseillee(repo, { commits, visible, plan = () => false }) {
  const cfg = lireRevue(yamlDu(repo).review, 'cadence.yaml');
  const diff = diffNet(repo, commits);
  if (!diff) return null;
  const comptes = diff.filter((d) => !horsCompte(d.fichier) && !plan(d.fichier));
  const lignes = comptes.reduce((s, d) => s + d.lignes, 0);
  const ecran = !!visible;
  const sensibles = [...new Set(comptes.flatMap((d) => [d.fichier, ...(d.avant ? [d.avant] : [])]).filter((f) => cfg.fullPaths.some((p) => sous(f, p))))].sort();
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
