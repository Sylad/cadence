// Les dépendances non suivies d'un dépôt reprises dans le worktree d'un cadence run (v2/src/run/run.ts), avant la session : node_modules et .venv
// liés en dur (sorti de run.ts tel quel, L947). L1023 : aussi celles que nomme porte.worktreeDeps, et les fichiers ignorés de porte.worktreeFiles
// (L789), comme la copie jetable de verify --gate (src/porte/worktree.ts) ; étude L1019 § 6 : 4 passes de correction lancées sur un `.termes-prives`
// ou un `dist/` absent du worktree. Hors de v2/src : le noyau est à son budget de lignes (v2/budget.json). Sa déclaration est copie-run.d.mts.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

/** Un dossier lié en dur dans le worktree (copié s'il ne peut pas l'être : autre système de fichiers). */
function lier(d, cible) {
  mkdirSync(dirname(cible), { recursive: true });
  if (spawnSync('cp', ['-al', d, cible]).status !== 0) spawnSync('cp', ['-a', d, cible]);
}

const sort = (base, p) => { const r = relative(base, p); return r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r); };

/** Les chemins d'une clé : relatifs, sans « .. » ni motif, barre finale retirée ; les autres sont dits (verify --gate refuse la clé entière). */
function chemins(v, cle, dire) {
  if (v == null) return [];
  const liste = Array.isArray(v) ? v : [v], bons = [];
  for (const x of liste) {
    let n = typeof x === 'string' ? x.trim() : '';
    while (n.endsWith('/')) n = n.slice(0, -1);
    if (!n || isAbsolute(n) || n.split(/[\\/]/).includes('..') || /[*?[]/.test(n)) dire(`⚠ porte.${cle} : « ${String(x)} » ignoré (chemin relatif au dépôt, exact, sans « .. »)`);
    else bons.push(n);
  }
  return bons;
}

/**
 * Le dossier parent de `nom` dans le worktree `wt`, créé composant par composant ; une raison quand un composant existant sort du worktree (lien suivi
 * au commit) ou n'est pas un dossier : rien n'est alors écrit hors du worktree.
 */
function parentDans(wt, nom) {
  const racine = realpathSync(wt);
  let cur = racine;
  for (const part of dirname(nom) === '.' ? [] : dirname(nom).split(/[\\/]/).filter(Boolean)) {
    const next = join(cur, part);
    if (!existsSync(next)) { mkdirSync(next); cur = next; continue; }
    const vrai = realpathSync(next);
    if (sort(racine, vrai)) return { pourquoi: `son dossier ${part} sort du worktree (vers ${vrai})` };
    if (!statSync(vrai).isDirectory()) return { pourquoi: `${part} n'est pas un dossier dans le worktree` };
    cur = vrai;
  }
  return cur;
}

/**
 * porte.worktreeFiles : les fichiers ou dossiers ignorés que les tests lisent, copiés (pas liés en dur : un test qui écrit dedans ne touche pas l'arbre
 * principal ; pas un lien symbolique : un test qui compare des chemins par realpath retrouverait l'arbre principal, L455). Un chemin dont le vrai chemin
 * sort du dépôt est refusé ; un chemin déjà présent au commit n'est jamais écrasé. Rend les lignes à dire.
 */
function copierFichiers(repo, wt, noms) {
  const copies = [], absents = [], lignes = [], depot = realpathSync(repo);
  for (const nom of noms) {
    let de;
    try { de = realpathSync(join(repo, nom)); } catch { absents.push(nom); continue; }
    if (de === depot || sort(depot, de)) { lignes.push(`⚠ porte.worktreeFiles : ${nom} non copié, son vrai chemin ${de} sort du dépôt`); continue; }
    const parent = parentDans(wt, nom);
    if (typeof parent !== 'string') { lignes.push(`⚠ porte.worktreeFiles : ${nom} non copié, ${parent.pourquoi}`); continue; }
    const vers = join(parent, nom.split(/[\\/]/).at(-1));
    try { lstatSync(vers); continue; } catch { /* absent : copié */ }
    cpSync(de, vers, { recursive: true, verbatimSymlinks: true });
    copies.push(nom);
  }
  if (copies.length) lignes.unshift(`fichiers ignorés copiés (porte.worktreeFiles) : ${copies.join(', ')}`);
  if (absents.length) lignes.push(`⚠ porte.worktreeFiles absents de l'arbre principal ${repo} (rien à copier, un test qui les lit sera rouge) : ${absents.join(', ')}`);
  return lignes;
}

/**
 * Dépendances non suivies (node_modules, .venv, et porte.worktreeDeps) liées en dur dans le worktree : rapide, et les outils les voient chez eux ;
 * puis les fichiers ignorés de porte.worktreeFiles, copiés. `porte` : la clé porte: du cadence.yaml du worktree (absente ou autre chose qu'un objet : rien de plus). Rend les lignes à dire au lancement.
 */
export function copierDeps(repo, wt, porte) {
  const p = porte && typeof porte === 'object' ? porte : {};
  const lignes = [], dire = (l) => lignes.push(l);
  const r = spawnSync('find', [repo, '-maxdepth', '4', '(', '-name', '.git', '-o', '-name', '.cadence-run', ')', '-prune', '-o', '(', '-name', 'node_modules', '-o', '-name', '.venv', ')', '-type', 'd', '-prune', '-print'], { encoding: 'utf8' });
  const trouves = r.stdout.split('\n').filter(Boolean).map((d) => d.slice(repo.length + 1));
  // Une dépendance déclarée qui est un lien est reprise par son contenu (sa cible liée en dur), comme verify --gate la copie
  const declares = chemins(p.worktreeDeps, 'worktreeDeps', dire), absentes = declares.filter((n) => !existsSync(join(repo, n)));
  for (const n of [...new Set([...trouves, ...declares.filter((x) => !absentes.includes(x))])]) {
    const cible = join(wt, n);
    if (existsSync(cible) || typeof parentDans(wt, n) !== 'string') continue;
    lier(realpathSync(join(repo, n)), cible);
  }
  if (absentes.length) dire(`⚠ porte.worktreeDeps absentes de l'arbre principal ${repo} : ${absentes.join(', ')}`);
  lignes.push(...copierFichiers(repo, wt, chemins(p.worktreeFiles, 'worktreeFiles', dire)));
  return lignes;
}
