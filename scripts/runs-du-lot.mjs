// Les runs précédents d'un lot et les revues que le plan garde, pour l'escalade vers Fable de cadence run (v2/src/run/escalade.ts, L726, L1140).
// 11-12, L1061 : trois revues non conformes, relancé en Opus « par défaut ». Deux des trois causes se lisent ici : un run lancé depuis un worktree
// du dépôt avait repo = le worktree et son état dans le .cadence-run voisin du worktree, jamais compté pour le dépôt principal ; le plan ne gardait
// qu'une revue (la troisième cause, src/plan/verdict.ts) et l'escalade ne lisait pas l'historique qu'il garde désormais (prior_reviews, prior_ux).
// JavaScript sans dépendance de src/, comme scripts/plan-lecture-seule.mjs : v2 l'importe hors de son rootDir.
import { appendFileSync, existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { gitSpawnSync } from './git-tampon.mjs';

/** Un chemin tel que le disque le nomme (lien symbolique résolu, sans « / » final) ; le chemin résolu s'il n'existe plus. */
const reel = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };

/**
 * Le dépôt principal de `repo` — le dossier de son git-common-dir (`<principal>/.git`), le même pour le dépôt et chacun de ses worktrees ;
 * le chemin de `repo` lui-même hors git ou pour un dépôt nu.
 */
export function depotPrincipal(repo) {
  const commun = dossierCommun(repo);
  return commun && basename(commun) === '.git' ? dirname(commun) : reel(repo);
}

/** Le git-common-dir de `repo` (le même pour le dépôt et ses worktrees), ou null hors git. */
function dossierCommun(repo) {
  const r = gitSpawnSync(['rev-parse', '--git-common-dir'], { cwd: repo, encoding: 'utf8' });
  return r.status !== 0 || !r.stdout.trim() ? null : reel(resolve(repo, r.stdout.trim()));
}

/** L1140 r1 : le registre des dossiers d'états des runs du dépôt, dans son git-common-dir (partagé par ses worktrees, jamais commité). */
const REGISTRE = 'cadence-run-dossiers';
const lignesRegistre = (f) => { try { return readFileSync(f, 'utf8').split('\n').filter(Boolean); } catch { return []; } };

/**
 * L1140 r1 : note `dossier` (le .cadence-run où un run lancé depuis `repo` écrit son état) dans le registre du dépôt. Un run lancé depuis un worktree
 * placé sous un autre parent écrit son état à côté du worktree ; une fois le worktree retiré, `git worktree list` ne mène plus à ce dossier — le
 * registre, si. Ajout en fin de fichier (deux lancements simultanés ajoutent chacun leur ligne ; un doublon se lit une fois). Rend false si
 * l'écriture échoue (dépôt en lecture seule) : le run part quand même, son état ne se retrouvera que par `git worktree list` tant que le worktree existe.
 */
export function noterDossierRuns(repo, dossier) {
  const commun = dossierCommun(repo);
  if (!commun) return false;
  const f = join(commun, REGISTRE), d = reel(dossier);
  if (basename(commun) === '.git' && d === reel(join(dirname(dirname(commun)), '.cadence-run'))) return true; // le dossier du dépôt principal : toujours lu
  if (lignesRegistre(f).includes(d)) return true;
  try { appendFileSync(f, `${d}\n`); return true; } catch { return false; }
}

/** Les arbres de travail du dépôt (`git worktree list`), principal compris ; [] hors git. */
export function arbres(repo) {
  const r = gitSpawnSync(['worktree', 'list', '--porcelain'], { cwd: repo, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => reel(l.slice('worktree '.length))) : [];
}

/**
 * Les runs précédents du lot `lot` dans ce dépôt, hors `id`. Un état illisible est ignoré. Un run lancé depuis un worktree du dépôt garde le worktree
 * en `repo` et son état dans le `.cadence-run` voisin du worktree : il est du même dépôt quand son `depot` (écrit au lancement depuis L1140) est le
 * dépôt principal de `repo`, ou quand son `repo`, s'il existe encore, a le même dépôt principal. Les états se lisent dans `dossier` et dans le
 * `.cadence-run` voisin du dépôt principal et de chaque worktree, et dans ceux que le registre du dépôt a notés au lancement (noterDossierRuns, L1140 r1 :
 * worktree retiré depuis) ; un état lu deux fois compte une fois. Reste invisible : l'état d'un run d'avant
 * L1140 lancé depuis un worktree retiré depuis (ni `depot` ni chemin à interroger), et celui d'un run joué sur une autre machine — ses revues, elles,
 * sont au plan (prior_reviews), qui voyage avec git.
 */
export function runsDuLot(dossier, repo, lot, id) {
  return runsDuDepot(dossier, repo).filter((e) => e.lot === lot && e.id !== id);
}

/**
 * Les dossiers d'états (`.cadence-run`) où les runs du dépôt `depot` écrivent, qui existent, par chemin réel : le voisin du dépôt tel que donné, de
 * son chemin réel, de son dépôt principal et de chacun de ses worktrees, et ceux que le registre du dépôt a notés (noterDossierRuns).
 */
export function dossiersDesRuns(depot) {
  const commun = dossierCommun(depot), principal = depotPrincipal(depot);
  const voisins = [resolve(depot), reel(depot), principal, ...(commun && existsSync(join(commun, 'worktrees')) ? arbres(depot) : [])].map((a) => join(dirname(a), '.cadence-run'));
  return [...new Set([...voisins, ...(commun ? lignesRegistre(join(commun, REGISTRE)) : [])].map(reel))].filter((d) => existsSync(d));
}

/**
 * Le lecteur du dépôt principal d'un état de run : son `depot`, écrit au lancement depuis L1140, sinon celui que git donne au dossier de lancement
 * (`repo`) ; un dossier disparu reste lui-même ; null sans `repo`. Seconde revue L1094 : le dossier parent porte les états de tous les projets (1 234
 * le 12-12), chacun jugé ici. Un chemin n'est donc résolu qu'une fois par lecteur, et git n'est interrogé que pour un dossier qui peut être un worktree (son `.git`
 * est un fichier, ou manque : sous-dossier) — un dossier dont `.git` est un dossier est son propre dépôt principal.
 */
export function lecteurPrincipal() {
  const reels = new Map(), principaux = new Map();
  const garde = (m, k, f) => (m.has(k) ? m : m.set(k, f(k))).get(k);
  const gitEstUnDossier = (r) => { try { return statSync(join(r, '.git')).isDirectory(); } catch { return false; } };
  const parGit = (r) => (!existsSync(r) || gitEstUnDossier(r) ? r : depotPrincipal(r));
  return (e) => {
    if (typeof e?.repo !== 'string') return null;
    return typeof e.depot === 'string' && e.depot ? garde(reels, e.depot, reel) : garde(principaux, garde(reels, e.repo, reel), parGit);
  };
}

/**
 * L1139 : les états de run des dépôts `depots`, runs lancés d'un worktree compris (le worktree peut avoir été retiré), chacun avec son dépôt — tel que
 * donné quand c'est le dépôt principal, sinon le dépôt principal — et son fichier. Un état illisible est passé ; un run lu dans deux fichiers compte
 * une fois, par le fichier écrit en dernier. Vécu 11-12 : lus au nom du dossier de lancement, deux runs du lead manquaient à leur dépôt.
 */
export function etatsDesDepots(depots, dossiersEnPlus = []) {
  const noms = nomsDesDepots(depots), principal = lecteurPrincipal(), parCle = new Map();
  const dossiers = new Set([...dossiersEnPlus.map(reel).filter((d) => existsSync(d)), ...depots.flatMap(dossiersDesRuns)]);
  for (const { fichier, etat } of [...dossiers].flatMap(etatsLus)) {
    const depot = noms.get(principal(etat));
    if (depot === undefined) continue;
    const cle = typeof etat.id === 'string' ? etat.id : fichier, deja = parCle.get(cle);
    if (!deja || ecritLe(fichier) > ecritLe(deja.fichier)) parCle.set(cle, { depot, fichier, etat });
  }
  return [...parCle.values()];
}
const ecritLe = (f) => { try { return statSync(f).mtimeMs; } catch { return -Infinity; } };
/** Les fichiers d'état lisibles d'un dossier, par nom. */
const etatsLus = (d) => readdirSync(d).filter((x) => x.endsWith('.json')).sort().flatMap((f) => {
  const fichier = join(d, f);
  try { return [{ fichier, etat: JSON.parse(readFileSync(fichier, 'utf8')) }]; } catch { return []; }
});
/** Le dépôt principal de chacun des `depots` → le nom à lui donner : le dossier demandé quand c'est lui, sinon le dépôt principal. */
function nomsDesDepots(depots) {
  const noms = new Map();
  for (const d of depots) {
    const p = depotPrincipal(d);
    if (reel(d) === p || !noms.has(p)) noms.set(p, reel(d) === p ? d : p);
  }
  return noms;
}

/**
 * Les états de run de ce dépôt, tous lots confondus (la lecture de `runsDuLot`), un par id ; L1094 : `cadence suivant` y lit le dernier run de chaque
 * lot, runs lancés depuis un worktree du dépôt compris (vécu revue L1094 : un run Big-Blue D-57 écrit `repo` = `.bb-<projet>-<lot>`).
 */
export const runsDuDepot = (dossier, repo) => etatsDesDepots([repo], [dossier]).map((x) => x.etat).filter((e) => typeof e.id === 'string');

/** L'historique du plan (`prior_reviews`, `prior_ux`) : une entrée sans verdict textuel est écartée, une valeur qui n'est pas une liste vaut aucune. */
const liste = (v) => (Array.isArray(v) ? v.filter((x) => typeof x?.verdict === 'string') : []);

/** Les revues d'un lot rendu par `raf list --json` : la dernière de chaque sorte et les non conformes qu'elle a remplacées (`avant`, `avantUx`). */
export const revuesDuLotListe = (l) =>
  ({ ...(l.review ? { revue: l.review } : {}), ...(l.ux ? { ux: l.ux } : {}), avant: liste(l.prior_reviews), avantUx: liste(l.prior_ux) });
