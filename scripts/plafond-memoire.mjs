// L1056 (retour du compte pro du 03-12 : un mutant du test de mutation de canopy-charts a pris 12 Go et fait tomber le PC, OOM de WSL à 24 Go ; leur parade :
// systemd-run --user --scope -p MemoryMax=8G -p MemorySwapMax=0). Chaque session de cadence run et chaque commande de porte (celle du run, celle de
// cadence verify --gate) joue dans son propre scope systemd de l'utilisateur, plafonné à `run.memoryMax` (scripts/regeneration.mjs, défaut 8G, `false` :
// aucun plafond) et sans swap : au-delà, le noyau tue dans ce scope, jamais ailleurs sur la machine.
// - Une commande de porte : OOMPolicy=stop, toute la commande est arrêtée, le scope finit en Result=oom-kill et la porte dit « plafond mémoire atteint ».
// - Une session : OOMPolicy=continue, le noyau tue le plus gros processus du scope (le test qui s'emballe, pas la session), la session voit « Killed » et
//   continue ; si c'est la session elle-même qui finit tuée (SIGKILL, code 137), le run le dit.
// Sans systemd utilisateur (macOS, conteneur, WSL sans systemd, session sans bus), rien n'est plafonné et le run ou la porte le dit en une ligne.
// JavaScript, comme scripts/plafond-escalade.mjs : src et v2 l'importent hors de leur rootDir.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { lirePlafondMemoire, PLAFOND_MEMOIRE_DEFAUT } from './regeneration.mjs';

/** Variable qui remplace `run.memoryMax` pour un lancement (une taille, ou `false`) ; les suites de tests la mettent à `false` (hermétiques). */
export const VARIABLE_PLAFOND = 'CADENCE_MEMORY_MAX';

/** Le plafond lu dans le cadence.yaml `fichier` (absent : le défaut), remplacé par CADENCE_MEMORY_MAX quand elle est posée ; une forme mal formée lève. */
export function plafondMemoireDuFichier(fichier, env = process.env) {
  const v = env[VARIABLE_PLAFOND];
  if (v !== undefined && v !== '') return lirePlafondMemoire({ memoryMax: v === 'false' ? false : v }, VARIABLE_PLAFOND);
  return lirePlafondMemoire(existsSync(fichier) ? parse(readFileSync(fichier, 'utf8'))?.run : undefined, 'cadence.yaml');
}
/** `run.memoryMax` du cadence.yaml de `dossier` (voir plafondMemoireDuFichier). */
export const plafondMemoireDuDepot = (dossier, env = process.env) => plafondMemoireDuFichier(join(dossier, 'cadence.yaml'), env);

const ESSAI = ['--user', '--scope', '--quiet', '-p', 'MemoryMax=1G', '-p', 'MemorySwapMax=0', 'true'];
/** Essaie un scope plafonné : `{ ok: true }`, ou `{ ok: false, raison }`. `lancer` : spawnSync, pour les tests. */
function essayer(plateforme, lancer) {
  if (plateforme === 'darwin') return { ok: false, raison: 'macOS n\'a ni systemd ni cgroups' };
  if (plateforme !== 'linux') return { ok: false, raison: `pas de systemd sur ${plateforme}` };
  const r = lancer('systemd-run', ESSAI, { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'ignore', 'pipe'] });
  if (r.error?.code === 'ENOENT') return { ok: false, raison: 'systemd-run introuvable' };
  if (r.status === 0) return { ok: true };
  const dit = `${r.stderr ?? ''}`.trim().split('\n')[0] || r.error?.message || `code ${r.status}`;
  return { ok: false, raison: `systemd de l'utilisateur indisponible (${dit})` };
}
let sonde;
/** Le systemd de l'utilisateur sait-il plafonner un scope ? Essayé une fois par processus (sauf `lancer` ou `plateforme` donnés, pour les tests). */
export function systemdUtilisateur({ plateforme = process.platform, lancer } = {}) {
  if (lancer || plateforme !== process.platform) return essayer(plateforme, lancer ?? spawnSync);
  sonde ??= essayer(plateforme, spawnSync);
  return sonde;
}

let numero = 0;
/**
 * La commande `argv` sous le plafond : `{ argv, unite }` (systemd-run devant, scope nommé `unite`), ou `{ argv }` telle quelle avec `repli` (la raison) quand
 * systemd ne peut pas plafonner, ou telle quelle sans rien quand `plafond` est null. `quoi` : 'porte' (OOMPolicy=stop) ou 'session' (OOMPolicy=continue).
 */
export function sousPlafond(plafond, quoi, argv, o = {}) {
  if (!plafond) return { argv };
  const s = o.sonde ?? systemdUtilisateur();
  if (!s.ok) return { argv, repli: s.raison };
  const unite = `cadence-${quoi}-${process.pid}-${Date.now()}-${++numero}.scope`;
  return { unite, argv: ['systemd-run', '--user', '--scope', '--quiet', `--unit=${unite}`, '-p', `MemoryMax=${plafond}`, '-p', 'MemorySwapMax=0',
    '-p', `OOMPolicy=${quoi === 'session' ? 'continue' : 'stop'}`, '--', ...argv] };
}

/** Le résultat du scope `unite` lu par systemctl (oom-kill, success, exit-code…), null s'il est illisible ; un scope en échec est ensuite oublié (reset-failed). */
function resultatSysteme(unite) {
  const r = spawnSync('systemctl', ['--user', 'show', '-p', 'Result', '--value', unite], { encoding: 'utf8', timeout: 10_000 });
  if (r.status !== 0) return null;
  spawnSync('systemctl', ['--user', 'reset-failed', unite], { stdio: 'ignore', timeout: 10_000 });
  return r.stdout.trim() || null;
}

/**
 * Vrai quand la commande jouée dans le scope `unite` (sortie `r` : status, signal) a été tuée au plafond : le scope finit en Result=oom-kill ; sans lecture
 * possible de systemctl, une fin par SIGKILL (signal, ou code 137 d'un shell) compte comme telle. `lire` : la lecture du résultat, pour les tests.
 */
export function plafondAtteint(unite, r, lire = resultatSysteme) {
  if (!unite || r.status === 0) return false;
  const res = lire(unite);
  if (res !== null) return res === 'oom-kill';
  return r.signal === 'SIGKILL' || r.status === 137;
}

/** La ligne qui dit qu'une commande (ou une session) a été tuée au plafond. */
export const lignePlafondAtteint = (quoi, plafond) =>
  `plafond mémoire atteint (run.memoryMax = ${plafond}, L1056) : ${quoi} tuée par le noyau dans son scope systemd, la machine reste debout — `
  + 'une commande qui grossit sans fin (test de mutation, fuite) ; borner ses workers ou relever run.memoryMax';
/** La ligne d'une session tuée par SIGKILL sous le plafond : l'OOM de son scope est la cause probable (OOMPolicy=continue ne laisse aucun Result). */
export const ligneSessionTuee = (plafond) =>
  `session claude tuée par SIGKILL sous le plafond mémoire (run.memoryMax = ${plafond}, L1056) : plafond mémoire atteint probablement — `
  + 'journalctl --user -u \'cadence-session-*\' le dit ; cadence run --reponse reprend la session';
/** Ce que `qui` (« cadence run <id> », « verify --gate <sha> ») dit quand le plafond `plafond` n'est pas appliqué faute de systemd (repli) ; null quand il
 * l'est, ou quand `run.memoryMax: false` l'écarte par choix. */
export function ligneRepli(qui, plafond, o = {}) {
  const s = plafond ? o.sonde ?? systemdUtilisateur() : { ok: true };
  if (s.ok) return null;
  return `${qui} : plafond mémoire ${plafond} NON appliqué — ${s.raison} ; une commande qui s'emballe peut prendre toute la mémoire de la machine (run.memoryMax, L1056)`;
}

/** Le plafond d'un run lu dans son worktree pendant le run ; mal formé (la session a pu changer cadence.yaml), le défaut : le run l'a validé au lancement. */
export function plafondDuRun(worktree, env = process.env) {
  try { return plafondMemoireDuDepot(worktree, env); } catch { return PLAFOND_MEMOIRE_DEFAUT; }
}

/**
 * La session d'un run sous son plafond (v2/src/run/run.ts) : `argv`, la commande claude (sous systemd-run quand le plafond s'applique), et `apres(code, out)`,
 * qui dit une session finie tuée par SIGKILL (code 137 de l'enveloppe) dans son scope. `applique` faux : le run a reçu son exécuteur (tests), rien n'est plafonné.
 */
export function sessionPlafonnee(worktree, applique = true, o = {}) {
  const plafond = plafondDuRun(worktree), scope = applique ? sousPlafond(plafond, 'session', ['claude'], o) : { argv: ['claude'] };
  return { argv: scope.argv, apres: (code, out) => { if (scope.unite && code === 137) out(ligneSessionTuee(plafond)); } };
}
/** ligneRepli en liste : vide quand le plafond s'applique ou est écarté par choix. */
export const lignesRepli = (qui, plafond, o = {}) => { const l = ligneRepli(qui, plafond, o); return l ? [l] : []; };
