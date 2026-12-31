// Le départ d'un run, lu avant le worktree : son id, son dossier, le modèle de départ du lot et, au plafond de coût du lot (L971), le run rendu au lead
// sans session. Même lecture pour `executerRun` et pour le lanceur `--fond`, qui la fait avant de se détacher (L1234, note du 18-12, vécu L284 : le
// refus n'allait qu'au journal du run détaché, le lanceur répondait « lancé en arrière-plan », code 0). `o` : ce que v2/src/run/run.ts prête (DEPART).
// Ce module est importé par v2/src/run/run.ts et v2/src/run/cli.ts ; sa déclaration est depart-run.d.mts.
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { idRunLibre } from './branche-du-lot.mjs';
import { seuilDuDepot } from './compactages-run.mjs';
import { champLots } from './fournee-run.mjs';
import { gitSync } from './git-tampon.mjs';
import { plafondDuDepot, renduAuLancement } from './plafond-escalade.mjs';
import { detacher } from './reponse-fond.mjs';

/** Issue #64 : heure à la seconde et pid du créateur (deux processus vivants n'ont pas le même pid) ; un lanceur --fond le choisit pour nommer le journal. */
export const nouvelIdRun = (pid = process.pid, quand = new Date()) => `${quand.toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${pid}`;
const ID_RUN = /^\d{14}-\d+$/;
const RAF = fileURLToPath(new URL('../bin/raf.js', import.meta.url));
const git = (cwd, ...a) => gitSync(a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Opus par défaut, Fable à la 3e passe de correction du lot ou après deux revues non conformes (runs précédents du lot, revues de code et UX du plan) ;
 * pas au-delà du plafond de coût du lot (run.escalationCostCap, refusé mal formé avant tout) : `rendu` est alors l'état plafond-cout, écrit et dit. */
export function departRun(a, l, o) {
  const { repo } = l, id = a.id ?? idRunLibre(repo, (t) => nouvelIdRun(process.pid, new Date(t))); // deux runs du même processus dans la même seconde
  if (!ID_RUN.test(id)) throw new Error(`cadence run : id de run mal formé : ${id}`);
  // le worktree hors du dépôt avec run.worktreeOutside (run.session validé aussi) ; état, verrou, journal dans runs
  const runs = join(dirname(repo), '.cadence-run'), nom = `${basename(repo)}-${id}`, worktree = o.cheminWorktree(repo, runs, nom);
  seuilDuDepot(repo); // L1304 : run.compactLossPercent mal formé refusé ici, --fond compris ; à la fin du run, il ne le ferait plus échouer
  const plafond = plafondDuDepot(repo), choisi = { modele: l.choisi, raison: a.modele ? a.modeleRaison ?? '--modele' : 'par défaut' };
  const depart = o.departDuLot(choisi, a.lot, { dossier: runs, repo, id, raf: a.raf ?? RAF, plafond });
  if (!depart.rendu) return { id, runs, worktree, plafond, depart, rendu: null };
  const run = { id, repo, cible: l.cible, base: git(repo, 'rev-parse', 'HEAD'), worktree, fichier: join(runs, `${nom}.json`) };
  const rendu = renduAuLancement({ ...run, demande: a.demande, lot: a.lot, ...champLots(a), journal: a.journal }, depart, { sauver: o.sauver, out: a.out });
  return { id, runs, worktree, plafond, depart, rendu };
}

/** Ce qu'un lanceur --fond lit avant de se détacher. Au plafond de coût du lot, le run est rendu ici — état plafond-cout écrit, lignes dites au terminal
 * du lanceur — et rien n'est détaché ; sinon null, sans rien écrire (le run détaché refait le contrôle à son lancement). */
export function rendreAuPlafond(a, o) {
  const repo = git(a.repo, 'rev-parse', '--show-toplevel');
  return departRun(a, { choisi: o.modeleRun(a.modele), repo, cible: git(repo, 'rev-parse', '--abbrev-ref', 'HEAD') }, o).rendu;
}

/** `cadence run … --fond` : relancé détaché, sans --fond (sinon la session du lot meurt avec celle qui l'a lancée) ; un veilleur lance le run, le journal
 * porte l'id du run. Un lot au plafond de coût n'est pas détaché : `fin` (les lignes de fin d'un run, son code) le dit au terminal, code non nul.
 * `notes` (L1276) : ce que l'aiguillage conseille (un --piece à ajouter), dit ici aussi, sinon le geste n'irait qu'au journal. */
export function lancerAuFond(a, o, fin, suivant) {
  if (a.notes?.length) a.out(`cadence run : ${a.notes.join(' ; ')}`);
  const rendu = rendreAuPlafond(a, o);
  if (rendu) return fin(rendu, a.out, suivant);
  const journal = detacher(a.repo, a.args.filter((x) => x !== '--fond'), a.idFond, 'wx');
  a.out(`cadence run ${a.idFond} lancé en arrière-plan ; journal : ${journal} ; état : cadence run --liste`);
  return 0;
}
