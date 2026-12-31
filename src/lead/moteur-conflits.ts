// Revue 1 de L1104 : le report d'un lot (cherry-pick de la branche du run sur la branche courante) qui entre en conflit sur un fichier que le
// projet sait fusionner (v2/budget.json relevé par deux lots du même jour) est réglé par la commande que le projet déclare (clé `conflicts` de
// cadence.yaml : [{ paths: [v2/budget.json], command: node scripts/fusion-budget.mjs }]). La commande est jouée dans le dépôt, le fichier en
// conflit en argument ; elle lit les trois versions dans l'index (`git show :1:<fichier>` l'ancêtre, `:2:` la branche courante, `:3:` le commit
// reporté) et écrit le fichier fusionné ; le moteur fait le `git add` et poursuit le cherry-pick. Un fichier en conflit sans résolveur, une
// commande en échec ou un fichier qui garde les marques du conflit : rien n'est réglé, l'appelant abandonne tout le report (cherry-pick --abort).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject, list, readYamlKey } from '../config/yaml-keys.js';
import { docSyncSet } from '../docsync/docsync.js';
import { PROGRAM_COMMIT_VAR, tryGit } from '../git.js';
import { RafError } from '../plan/plan-types.js';
import { GIT_MAX_BUFFER, gitSpawnSync } from '../../scripts/git-tampon.mjs';

/** Une entrée de la clé `conflicts` : les fichiers (motifs de chemin) que `command` sait fusionner. */
interface Resolveur { paths: string[]; command: string }

const CLES = ['paths', 'command'];
/** Un résolveur tient au plus ce délai (une fusion de fichier, pas une porte). */
const DELAI_MS = 60_000;

/** La clé `conflicts` de `file` (cadence.yaml), validée ; absente : aucune entrée. */
export function lireResolveurs(file: string): Resolveur[] {
  const raw = readYamlKey(file, 'conflicts');
  if (raw == null) return [];
  const bad = (what: string) => new RafError(`${file} : conflicts${what}`);
  if (!Array.isArray(raw)) throw bad(' : liste attendue (conflicts: [{ paths: [v2/budget.json], command: node scripts/fusion-budget.mjs }])');
  return raw.map((entry, i) => {
    if (!isObject(entry)) throw bad(`[${i}] : objet attendu`);
    for (const k of Object.keys(entry)) if (!CLES.includes(k)) throw bad(`[${i}].${k} inconnu (attendu : ${CLES.join(', ')})`);
    const paths = list(entry.paths).map((p) => p.trim());
    if (!paths.length || paths.some((p) => !p)) throw bad(`[${i}].paths : au moins un motif de chemin non vide attendu`);
    if (typeof entry.command !== 'string' || !entry.command.trim()) throw bad(`[${i}].command : une commande non vide attendue`);
    return { paths, command: entry.command.trim() };
  });
}

/** Le premier résolveur déclaré pour `fichier`. */
export const resolveurDe = (resolveurs: Resolveur[], fichier: string): Resolveur | undefined => resolveurs.find((r) => docSyncSet(r.paths)(fichier));

const derniere = (s: string): string => s.trim().split('\n').filter((x) => x.trim()).at(-1)?.trim() ?? '';

interface Depot { depot: string; env: NodeJS.ProcessEnv }

/** Joue la commande dans le dépôt (commit marqué programme de cadence) ; rend la cause d'un échec, null si elle réussit. `delai` : celui du résolveur. */
function lancer(d: Depot, cmd: string, args: string[], delai?: number): string | null {
  const env = { ...d.env, [PROGRAM_COMMIT_VAR]: '1' };
  const c = spawnSync(cmd, args, { cwd: d.depot, env, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER, ...(delai ? { timeout: delai } : {}) });
  if (c.status === 0) return null;
  return derniere(`${c.stdout ?? ''}${c.stderr ?? ''}`) || (c.error ? c.error.message : `code ${c.status}`);
}

/** Les fichiers en conflit du cherry-pick arrêté. */
const enConflit = (depot: string): string[] =>
  (tryGit(depot, ['-c', 'core.quotepath=off', 'diff', '--name-only', '--diff-filter=U']) ?? '').split('\n').filter(Boolean);

/** Une ligne de marque de conflit que git a posée (un résolveur qui ne fait rien rend le fichier tel quel). */
const MARQUE = /^(<{7}|>{7}) /m;

/** Règle un fichier en conflit par sa commande, puis l'indexe ; rend la cause d'un refus. */
function regler(d: Depot, fichier: string, r: Resolveur): string | null {
  const refus = lancer(d, 'sh', ['-c', `${r.command} "$@"`, 'sh', fichier], DELAI_MS);
  if (refus) return `résolveur de ${fichier} en échec : ${refus}`;
  const chemin = join(d.depot, fichier);
  if (!existsSync(chemin)) return `résolveur de ${fichier} : le fichier n'existe plus`;
  if (MARQUE.test(readFileSync(chemin, 'utf8'))) return `résolveur de ${fichier} : le fichier garde les marques du conflit`;
  const add = lancer(d, 'git', ['add', '--', fichier]);
  return add ? `git add ${fichier} refusé : ${add}` : null;
}

/** La clé `conflicts` de la branche courante : ses résolveurs, ou pourquoi elle ne se lit pas (dit seulement si un conflit vient). */
type Cle = { resolveurs: Resolveur[] } | { illisible: string };

function lireCle(depot: string): Cle {
  try {
    return { resolveurs: lireResolveurs(join(depot, 'cadence.yaml')) };
  } catch (e) {
    return { illisible: `clé conflicts illisible : ${(e as Error).message}` };
  }
}

/** Règle les fichiers en conflit de l'arrêt en cours (tous, ou aucun) et les ajoute à `regles` ; rend la cause d'un refus. */
function reglerArret(d: Depot, fichiers: string[], cle: Cle, regles: Set<string>): string | null {
  if ('illisible' in cle) return cle.illisible;
  const sans = fichiers.filter((f) => !resolveurDe(cle.resolveurs, f));
  if (sans.length) return `conflit sans résolveur déclaré : ${sans.join(', ')}`;
  for (const f of fichiers) {
    const refus = regler(d, f, resolveurDe(cle.resolveurs, f)!);
    if (refus) return refus;
    regles.add(f);
  }
  // l'arbre était propre avant le report : un fichier suivi modifié hors de l'index est du résolveur, il ne serait ni commité ni remis
  const hors = (tryGit(d.depot, ['-c', 'core.quotepath=off', 'diff', '--name-only']) ?? '').split('\n').filter(Boolean);
  return hors.length ? `résolveur de ${fichiers.join(', ')} : il a modifié ${hors.join(', ')}, laissé modifié` : null;
}

/**
 * Reporte `commits` sur la branche courante (cherry-pick) ; à chaque arrêt sur un conflit dont tous les fichiers ont un résolveur, le règle et
 * poursuit (un commit devenu vide est sauté ; un commit déjà vide sur la branche est repris, son message compte : L1328).
 * Rend la cause du premier échec (le cherry-pick est alors laissé en cours : à l'appelant de l'abandonner) et les fichiers réglés. Les résolveurs sont lus avant le report : ceux de la branche courante, pas ceux que le lot apporte.
 */
export function reporterCommits(d: Depot, commits: string[]): { echec: string | null; regles: string[] } {
  const regles = new Set<string>(), cle = lireCle(d.depot);
  let echec = commits.length ? lancer(d, 'git', ['cherry-pick', '--allow-empty', ...commits]) : null;
  // au plus un arrêt par commit
  for (let i = 0; echec && i < commits.length; i++) {
    const fichiers = enConflit(d.depot);
    if (!fichiers.length) break;
    const refus = reglerArret(d, fichiers, cle, regles);
    if (refus) return { echec: refus, regles: [] };
    // tout ce que le commit apportait est déjà sur la branche : le commit vide est sauté
    const vide = gitSpawnSync(['diff', '--cached', '--quiet'], { cwd: d.depot }).status === 0;
    echec = lancer(d, 'git', vide ? ['cherry-pick', '--skip'] : ['-c', 'core.editor=true', 'cherry-pick', '--continue']);
  }
  return { echec, regles: echec ? [] : [...regles] };
}
