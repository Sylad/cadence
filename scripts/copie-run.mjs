// Les dépendances non suivies d'un dépôt reprises dans le worktree d'un cadence run (v2/src/run/run.ts), avant la session : node_modules et .venv
// liés en dur (sorti de run.ts tel quel, L947). L1023 : aussi celles que nomme porte.worktreeDeps, et les fichiers ignorés de porte.worktreeFiles
// (L789), comme la copie jetable de verify --gate (src/porte/worktree.ts) ; étude L1019 § 6 : 4 passes de correction lancées sur un `.termes-prives`
// ou un `dist/` absent du worktree. Hors de v2/src : le noyau est à son budget de lignes (v2/budget.json). Sa déclaration est copie-run.d.mts.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, posix, resolve } from 'node:path';
import { gitSpawnSync } from './git-tampon.mjs';
import { refaireLiensSortants, sort } from './liens-sortants.mjs';
import { lireLiens } from './regeneration.mjs';

/** Un dossier `d` (vrai chemin) lié en dur dans le worktree (copié s'il ne peut pas l'être : autre système de fichiers), ses liens sortants refaits (L1239) ;
 * une dépendance venue d'hors du dépôt est sa propre frontière, comme copyDeps. */
function lier(depot, d, cible) {
  mkdirSync(dirname(cible), { recursive: true });
  if (spawnSync('cp', ['-al', d, cible]).status !== 0) spawnSync('cp', ['-a', d, cible]);
  refaireLiensSortants(sort(depot, d) ? d : depot, d, cible);
}

/** Les chemins d'une clé : relatifs, sans « .. » ni motif, mis sous une seule écriture (« ./vendor/ » est « vendor », L1377 : ils sont comparés entre eux) ; les
 * autres sont dits (verify --gate refuse la clé entière). */
function chemins(v, cle, dire) {
  if (v == null) return [];
  const liste = Array.isArray(v) ? v : [v], bons = [];
  for (const x of liste) {
    const ecrit = typeof x === 'string' ? x.trim() : '', n = ecrit && posix.normalize(ecrit).replace(/\/$/, ''); // normalize ne laisse jamais deux barres de suite
    if (!n || n === '.' || isAbsolute(n) || ecrit.split(/[\\/]/).includes('..') || /[*?[]/.test(n)) dire(`⚠ porte.${cle} : « ${String(x)} » ignoré (chemin relatif au dépôt, exact, sans « .. »)`);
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
    refaireLiensSortants(depot, de, vers);
    copies.push(nom);
  }
  if (copies.length) lignes.unshift(`fichiers ignorés copiés (porte.worktreeFiles) : ${copies.join(', ')}`);
  if (absents.length) lignes.push(`⚠ porte.worktreeFiles absents de l'arbre principal ${repo} (rien à copier, un test qui les lit sera rouge) : ${absents.join(', ')}`);
  return lignes;
}

/**
 * L1116 (D-78) : run.links, les dossiers non suivis de l'arbre principal (un cache de documents de référence) liés dans le worktree par un lien
 * symbolique vers leur chemin dans l'arbre principal (pas leur vrai chemin : un cache que l'arbre principal fait pointer ailleurs pendant le run est
 * suivi) ; ce que le run y écrit va dans le cache du dépôt, pas dans le worktree ni ses captures. Jamais lié, chacun dit : un absent ou un lien mort
 * de l'arbre principal (rien n'y est créé), un dossier qui contient le worktree (boucle), un chemin déjà présent au commit (le run voit celui du
 * commit), un dossier de destination qui sort du worktree, et un lien que git n'ignore pas dans le worktree (un commit du run l'emporterait :
 * un motif « docs/refdocs/ » à barre finale ne couvre pas un lien). Rend les lignes à dire.
 */
function lierLiens(repo, wt, noms) {
  const lies = [], lignes = [], racineWt = realpathSync(wt);
  for (const nom of noms) {
    const pose = lienAPoser(repo, wt, racineWt, nom), pourquoi = typeof pose === 'string' ? pose : poser(wt, nom, pose);
    if (pourquoi) lignes.push(`⚠ run.links : ${nom} non lié, ${pourquoi}`);
    else if (typeof pose !== 'string' && !pose.deja) lies.push(nom);
  }
  if (lies.length) lignes.unshift(`dossiers de l'arbre principal liés (run.links) : ${lies.join(', ')} — ce que le run y écrit va dans l'arbre principal`);
  return lignes;
}
const isLien = (p) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
const vraiChemin = (p) => { try { return realpathSync(p); } catch { return null; } };

/** Ce qu'il faut lier pour `nom` ({ de, vers }, `deja` quand le worktree a déjà le même lien), ou pourquoi ne pas le lier. */
function lienAPoser(repo, wt, racineWt, nom) {
  const de = resolve(repo, nom);
  if (!existsSync(de) && !isLien(de)) return `absent de l'arbre principal ${repo} (rien n'y est créé)`;
  const vrai = vraiChemin(de);
  if (!vrai) return `lien mort dans l'arbre principal ${repo}`;
  if (!sort(vrai, racineWt)) return `son vrai chemin ${vrai} contient le worktree du run (boucle)`;
  const parent = parentDans(wt, nom);
  if (typeof parent !== 'string') return parent.pourquoi;
  const vers = join(parent, basename(nom));
  if (!existsSync(vers) && !isLien(vers)) return { de, vers, deja: false };
  return vraiChemin(vers) === vrai ? { de, vers, deja: true } : 'déjà présent au commit du worktree : le run voit celui du commit, pas celui de l\'arbre principal';
}

/** Pose le lien, puis le retire si git ne l'ignore pas dans le worktree ; rend pourquoi il n'est pas posé, '' sinon. */
function poser(wt, nom, { de, vers, deja }) {
  if (deja) return '';
  symlinkSync(de, vers);
  const st = gitSpawnSync(['status', '--porcelain', '--untracked-files=all', '--', nom], { cwd: wt, encoding: 'utf8' });
  if (st.status === 0 && !st.stdout.trim()) return '';
  unlinkSync(vers);
  return st.status !== 0 ? `git status y a échoué (${(st.stderr || '').trim()})`
    : `git ne l'ignore pas dans le worktree (un commit du run emporterait le lien) : écrire « ${nom} » sans barre finale dans .gitignore, un motif « ${nom}/ » ne couvre pas un lien`;
}

/** La clé run: d'un cadence.yaml déjà analysé (absent : undefined). */
export const cleRun = (yaml) => (yaml && typeof yaml === 'object' ? yaml.run : undefined);
/** L1116 : run.links du cadence.yaml analysé `yaml` du dépôt `repo`, refusé mal formé (cadence run le lit avant de créer son worktree). */
export const liensDuDepot = (repo, yaml) => lireLiens(cleRun(yaml), join(repo, 'cadence.yaml'));

/** Les node_modules et .venv de `racine` (quatre niveaux au plus), chemins relatifs ; `liens` : aussi ceux qui sont un lien symbolique (L1377). */
export function dossiersDeDependances(racine, liens = false) {
  const r = spawnSync('find', [racine, '-maxdepth', '4', '(', '-name', '.git', '-o', '-name', '.cadence-run', ')', '-prune', '-o', '(', '-name', 'node_modules', '-o', '-name', '.venv', ')', '(', '-type', 'd', ...(liens ? ['-o', '-type', 'l'] : []), ')', '-prune', '-print'], { encoding: 'utf8' });
  return r.stdout.split('\n').filter(Boolean).map((d) => d.slice(racine.length + 1));
}

/** Où la copie `wt` note ce qui y a été posé : dans son dossier git, jamais dans son arbre ; null hors d'un dépôt. */
const noteDePose = (wt) => {
  const r = gitSpawnSync(['rev-parse', '--absolute-git-dir'], { cwd: wt, encoding: 'utf8' });
  return r.status === 0 ? join(r.stdout.trim(), 'cadence-deps.json') : null;
};
/** L1377 : les dépendances reprises de l'arbre principal dans la copie `wt`. La déclaration relue au moment de la porte peut les avoir oubliées (retirées par
 * la session, la cible ou --config) : porte.gate.install les aurait laissées en place et écrit à travers. */
export function noterDependances(wt, noms) {
  const f = noteDePose(wt);
  if (f) writeFileSync(f, JSON.stringify(noms));
}
const dependancesNotees = (wt) => { try { return JSON.parse(readFileSync(noteDePose(wt), 'utf8')); } catch { return []; } };

/**
 * L1377 : les dépendances non suivies par git de la copie `wt`, celles que copierDeps y pose et que porte.gate.install refait : node_modules et .venv, liens
 * de run.links compris, porte.worktreeDeps (`porte` : la clé porte: du cadence.yaml) et ce qui a été noté posé. Jamais un chemin suivi, ni sous un autre de la liste (un dossier
 * déclaré mais suivi ne cache donc pas la .venv qu'il contient), ni hors de la copie.
 */
export function dependancesDeLaCopie(wt, porte) {
  const present = (n) => existsSync(join(wt, n)) || isLien(join(wt, n));
  const declarees = chemins(porte && typeof porte === 'object' ? porte.worktreeDeps : null, 'worktreeDeps', () => {});
  const declares = [...declarees, ...dependancesNotees(wt)].filter((n) => present(n) && typeof parentDans(wt, n) === 'string');
  const noms = [...new Set([...dossiersDeDependances(wt, true), ...declares])].filter((n) => !gitSpawnSync(['--literal-pathspecs', 'ls-files', '--', n], { cwd: wt, encoding: 'utf8' }).stdout);
  return noms.filter((n) => !noms.some((x) => n.startsWith(`${x}/`)));
}

/**
 * Les dossiers de run.links liés (lien symbolique, L1116) ; dépendances non suivies (node_modules, .venv, et porte.worktreeDeps) liées en dur dans le
 * worktree : rapide, et les outils les voient chez eux ; puis les fichiers ignorés de porte.worktreeFiles, copiés. `porte` : la clé porte: du cadence.yaml du worktree (absente ou autre chose qu'un objet : rien de plus) ; `run` : sa clé run:. Rend les lignes à dire au lancement.
 */
export function copierDeps(repo, wt, porte, run) {
  const p = porte && typeof porte === 'object' ? porte : {};
  const lignes = [], dire = (l) => lignes.push(l);
  // L1116 : run.links d'abord, une dépendance ou un fichier sous un dossier lié n'est ni lié ni copié dans le cache de l'arbre principal
  let liens = [];
  try { liens = lireLiens(run, 'cadence.yaml'); } catch (e) { dire(`⚠ ${e.message} — rien n'est lié`); }
  lignes.push(...lierLiens(repo, wt, liens));
  const trouves = dossiersDeDependances(repo);
  // Une dépendance déclarée qui est un lien est reprise par son contenu (sa cible liée en dur), comme verify --gate la copie
  const declares = chemins(p.worktreeDeps, 'worktreeDeps', dire), absentes = declares.filter((n) => !existsSync(join(repo, n)));
  const poses = [...new Set([...trouves, ...declares.filter((x) => !absentes.includes(x))])];
  noterDependances(wt, poses);
  for (const n of poses) {
    const cible = join(wt, n);
    if (existsSync(cible) || typeof parentDans(wt, n) !== 'string') continue;
    lier(realpathSync(repo), realpathSync(join(repo, n)), cible);
  }
  if (absentes.length) dire(`⚠ porte.worktreeDeps absentes de l'arbre principal ${repo} : ${absentes.join(', ')}`);
  lignes.push(...copierFichiers(repo, wt, chemins(p.worktreeFiles, 'worktreeFiles', dire)));
  return lignes;
}
