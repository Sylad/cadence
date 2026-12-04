// L1056 (retour du compte pro du 03-12 : un mutant du test de mutation de canopy-charts a pris 12 Go et fait tomber le PC, OOM de WSL à 24 Go ; leur parade :
// systemd-run --user --scope -p MemoryMax=8G -p MemorySwapMax=0). Chaque session de cadence run et chaque commande de porte (celle du run, celle de
// cadence verify --gate) joue dans son propre scope systemd de l'utilisateur, plafonné à `run.memoryMax` (scripts/regeneration.mjs, défaut min(8G, 50 % de la mémoire), `false` :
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
import { lirePlafondMemoire, plafondMemoireDefaut } from './regeneration.mjs';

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

/** Les options du scope, les mêmes pour la sonde et le lancement (revue r2) : un systemd qui en refuse une (OOMPolicy sur un scope avant systemd 253,
 * Ubuntu 22.04 = 249) est vu par la sonde, et la commande joue sans plafond, dit ; jamais une porte rouge d'un systemd-run qui n'a rien lancé. */
export const optionsScope = (plafond, quoi) => ['-p', `MemoryMax=${plafond}`, '-p', 'MemorySwapMax=0', '-p', `OOMPolicy=${quoi === 'session' ? 'continue' : 'stop'}`];
/** Essaie un scope avec `options` : `{ ok: true }`, ou `{ ok: false, raison }`. `lancer` : spawnSync, pour les tests. */
function essayer(plateforme, lancer, options) {
  if (plateforme === 'darwin') return { ok: false, raison: 'macOS n\'a ni systemd ni cgroups' };
  if (plateforme !== 'linux') return { ok: false, raison: `pas de systemd sur ${plateforme}` };
  const r = lancer('systemd-run', ['--user', '--scope', '--quiet', ...options, 'true'], { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'ignore', 'pipe'] });
  if (r.error?.code === 'ENOENT') return { ok: false, raison: 'systemd-run introuvable' };
  if (r.status === 0) return { ok: true };
  const dit = `${r.stderr ?? ''}`.trim().split('\n')[0] || r.error?.message || `code ${r.status}`;
  return { ok: false, raison: `systemd de l'utilisateur indisponible pour ${options.filter((x) => x !== '-p').join(' ')} (${dit})` };
}
const sondes = new Map();
/**
 * Le systemd de l'utilisateur sait-il ouvrir un scope avec les options exactes du lancement (`plafond`, `quoi` : 'porte' ou 'session') ? Essayé une fois
 * par jeu d'options et par processus (sauf `lancer` ou `plateforme` donnés, pour les tests).
 */
export function systemdUtilisateur({ plateforme = process.platform, lancer, plafond = '1G', quoi = 'porte' } = {}) {
  const options = optionsScope(plafond, quoi);
  if (lancer || plateforme !== process.platform) return essayer(plateforme, lancer ?? spawnSync, options);
  const cle = options.join(' ');
  if (!sondes.has(cle)) sondes.set(cle, essayer(plateforme, spawnSync, options));
  return sondes.get(cle);
}

let numero = 0;
/**
 * La commande `argv` sous le plafond : `{ argv, unite }` (systemd-run devant, scope nommé `unite`), ou `{ argv }` telle quelle avec `repli` (la raison) quand
 * systemd ne peut pas plafonner, ou telle quelle sans rien quand `plafond` est null. `quoi` : 'porte' (OOMPolicy=stop) ou 'session' (OOMPolicy=continue).
 */
export function sousPlafond(plafond, quoi, argv, o = {}) {
  if (!plafond) return { argv };
  const s = o.sonde ?? systemdUtilisateur({ plafond, quoi, lancer: o.lancer, plateforme: o.plateforme });
  if (!s.ok) return { argv, repli: s.raison };
  const unite = `cadence-${quoi}-${process.pid}-${Date.now()}-${++numero}.scope`;
  return { unite, argv: ['systemd-run', '--user', '--scope', '--quiet', `--unit=${unite}`, ...optionsScope(plafond, quoi), '--', ...argv] };
}

/** L'état du scope `unite` lu par systemctl (LoadState, ActiveState, Result), null s'il est illisible. */
function montrerScope(unite) {
  const r = spawnSync('systemctl', ['--user', 'show', '-p', 'LoadState', '-p', 'ActiveState', '-p', 'Result', unite], { encoding: 'utf8', timeout: 10_000 });
  if (r.status !== 0) return null;
  return Object.fromEntries(r.stdout.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}
const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Le résultat FINAL du scope `unite` (oom-kill, success, exit-code…), null s'il reste illisible ou actif au-delà de `delaiMs`. Revue r2 : juste après la fin
 * de la commande, le scope est encore « active » et son Result vaut success ; systemd n'écrit oom-kill qu'en le fermant. On attend donc qu'il soit inactif
 * ou en échec (un scope fini sans échec est aussitôt oublié : not-found, success). Un scope en échec est ensuite oublié (reset-failed).
 * `montrer`, `attendre` : pour les tests.
 */
export function resultatDuScope(unite, { montrer = montrerScope, attendre = dormir, delaiMs = 5_000, pasMs = 50 } = {}) {
  for (let ecoule = 0; ; ecoule += pasMs) {
    const e = montrer(unite);
    if (!e) return null;
    if (e.LoadState === 'not-found') return 'success';
    if (e.ActiveState === 'failed' || e.ActiveState === 'inactive') {
      if (e.ActiveState === 'failed') spawnSync('systemctl', ['--user', 'reset-failed', unite], { stdio: 'ignore', timeout: 10_000 });
      return e.Result || null;
    }
    if (ecoule >= delaiMs) return null;
    attendre(pasMs);
  }
}

/**
 * Vrai quand la commande jouée dans le scope `unite` (sortie `r` : status, signal) a été tuée au plafond : le scope finit en Result=oom-kill ; sans lecture
 * possible de systemctl, une fin par SIGKILL (signal, ou code 137 d'un shell) compte comme telle. `lire` : la lecture du résultat, pour les tests.
 * Revue r2 : lu aussi après une sortie en 0. Le noyau tue le processus qui dépasse (un worker, un mutant) ; un shell ou un lanceur qui lui survit peut
 * sortir en 0 avant que systemd n'arrête le scope (OOMPolicy=stop), qui finit pourtant en oom-kill (mesuré : sh -c '<alloue>; exit 0' sous 64M rend 0).
 */
export function plafondAtteint(unite, r, lire = resultatDuScope) {
  if (!unite) return false;
  const res = lire(unite);
  if (res !== null) return res === 'oom-kill';
  return r.status !== 0 && (r.signal === 'SIGKILL' || r.status === 137);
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
 * l'est, ou quand `run.memoryMax: false` l'écarte par choix. `o.quoi` : ce qui sera plafonné ('porte', 'session', ou les deux), sondé avec ses options exactes. */
export function ligneRepli(qui, plafond, o = {}) {
  if (!plafond) return null;
  const s = o.sonde ?? [o.quoi ?? 'porte'].flat().map((quoi) => systemdUtilisateur({ plafond, quoi, lancer: o.lancer, plateforme: o.plateforme })).find((x) => !x.ok) ?? { ok: true };
  if (s.ok) return null;
  return `${qui} : plafond mémoire ${plafond} NON appliqué — ${s.raison} ; une commande qui s'emballe peut prendre toute la mémoire de la machine (run.memoryMax, L1056)`;
}

/** Le plafond d'un run lu dans son worktree pendant le run ; mal formé (la session a pu changer cadence.yaml), le défaut : le run l'a validé au lancement. */
export function plafondDuRun(worktree, env = process.env) {
  try { return plafondMemoireDuDepot(worktree, env); } catch { return plafondMemoireDefaut(); }
}

/**
 * La session d'un run sous son plafond (v2/src/run/run.ts) : `argv`, la commande claude (sous systemd-run quand le plafond s'applique), passée à
 * l'exécuteur de la session, et `apres(code, out)`, qui dit une session finie tuée par SIGKILL (code 137 de l'enveloppe) dans son scope.
 */
export function sessionPlafonnee(worktree, o = {}) {
  const plafond = plafondDuRun(worktree), scope = sousPlafond(plafond, 'session', ['claude'], o);
  return { argv: scope.argv, apres: (code, out) => { if (scope.unite && code === 137) out(ligneSessionTuee(plafond)); } };
}
/** ligneRepli en liste : vide quand le plafond s'applique ou est écarté par choix. */
export const lignesRepli = (qui, plafond, o = {}) => { const l = ligneRepli(qui, plafond, o); return l ? [l] : []; };

/**
 * Revue r2 (M1) : une commande de porte jouée de façon synchrone (porte du run, rejeu seul d'un rouge) sous le plafond `plafond` ; `{ r, plafond }`, `r` la
 * sortie de spawnSync, `plafond` vrai quand le scope a été tué au plafond. `options` : celles de spawnSync. `o.sonde`, `o.lire` : pour les tests.
 */
export function jouerSousPlafond(plafond, commande, options, o = {}) {
  const { argv: [bin, ...args], unite } = sousPlafond(plafond, 'porte', ['bash', '-c', commande], o);
  const r = spawnSync(bin, args, options);
  return { r, plafond: plafondAtteint(unite, r, o.lire) };
}
