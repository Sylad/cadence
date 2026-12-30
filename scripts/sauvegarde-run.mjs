#!/usr/bin/env node
// L1227 (issue #89) : le commit de sauvegarde d'une session de cadence run qui va être arrêtée. Une session tuée au délai de 4 h laissait
// 196 lignes de correctif non commitées, perdues au nettoyage du clone. L'enveloppe de la session (v2/src/session/claude.ts) appelle ce
// script quinze minutes avant le délai (T-15 min) et dans son trap, avant d'envoyer SIGTERM à claude ; le run (v2/src/run/run.ts)
// l'appelle encore au retour d'une session arrêtée. JavaScript sans dépendance (l'enveloppe le lance par node) ; sa déclaration est
// sauvegarde-run.d.mts.
//
// Le commit passe par la plomberie de git (write-tree, commit-tree, update-ref) : ni les hooks du dépôt, qui refuseraient un travail
// à moitié fait (c'est le cas même qu'on sauve), ni l'index de la session, qu'un index temporaire laisse intact. update-ref compare
// l'ancienne valeur : un commit de la session venu entre la lecture et l'écriture n'est jamais écrasé, la sauvegarde est refaite dessus.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { ligneCoutEstime } from './cout-session.mjs';
export { coutDeSession } from './cout-session.mjs'; // pour v2/src/session/claude.ts : un seul import
import { gitSpawnSync } from './git-tampon.mjs';

/** La ref des sauvegardes faites pendant que la session travaille (T-15 min) : ni sa branche ni son index ne bougent sous elle. */
export const refSauvegarde = (lot) => `refs/cadence/sauvegardes/${String(lot || 'sans-lot').replace(/[^\w.-]+/g, '-')}`;

/** Le message du commit : « wip(<lot>) », comme les commits d'un lot citent le lot. */
export const messageSauvegarde = (lot, moment) =>
  `wip(${lot || 'sans lot'}): sauvegarde du travail non commité (${moment}, cadence run)\n\nCommit de sauvegarde du run : la session allait être arrêtée ou l'a été (L1227).`;

const OPERATIONS = [['rebase-merge', 'un rebase'], ['rebase-apply', 'un rebase'], ['MERGE_HEAD', 'une fusion'], ['CHERRY_PICK_HEAD', 'un cherry-pick'], ['REVERT_HEAD', 'un revert']];

const derniere = (r) => r.stderr.trim().split('\n').at(-1);

/** git dans `repo`, jamais dans le dépôt d'un GIT_DIR, GIT_WORK_TREE ou GIT_INDEX_FILE hérité (un run lancé depuis un hook git). */
function gitDe(repo) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|PREFIX)$/.test(k)));
  return (args, env) => gitSpawnSync(args, { cwd: repo, encoding: 'utf8', env: { ...base, ...env } });
}

/** Sans identité git (HOME sans .gitconfig), celle de cadence : un travail sauvé vaut mieux qu'un commit refusé. */
const identite = (git) => (git(['var', 'GIT_COMMITTER_IDENT']).status === 0 && git(['var', 'GIT_AUTHOR_IDENT']).status === 0 ? {}
  : { GIT_AUTHOR_NAME: 'cadence run', GIT_AUTHOR_EMAIL: 'cadence-run@localhost', GIT_COMMITTER_NAME: 'cadence run', GIT_COMMITTER_EMAIL: 'cadence-run@localhost' });

/** Le dossier git de `repo`, ou la ligne qui dit pourquoi rien ne sera commité (pas de dépôt, rebase, fusion… en cours). */
function dossierGit(git, repo, debut) {
  const gd = git(['rev-parse', '--git-dir']);
  if (gd.status !== 0) return { refus: `${debut} : pas de dépôt git dans ${repo} (${gd.stderr.trim().split('\n')[0]})` };
  const dir = isAbsolute(gd.stdout.trim()) ? gd.stdout.trim() : join(repo, gd.stdout.trim());
  const op = OPERATIONS.find(([f]) => existsSync(join(dir, f)));
  return op ? { refus: `${debut} : ${op[1]} est en cours dans ${repo}, rien n'est commité (git status pour reprendre)` } : { dir };
}

/** L'arbre de travail écrit par un index temporaire, copié de celui de la session (ce qu'elle a indexé reste) : son id, ou l'échec de git add. */
function arbreDeTravail(git, dir, index) {
  if (existsSync(join(dir, 'index'))) copyFileSync(join(dir, 'index'), index);
  const ajout = git(['add', '-A', '--', '.'], { GIT_INDEX_FILE: index });
  return ajout.status === 0 ? { arbre: git(['write-tree'], { GIT_INDEX_FILE: index }).stdout.trim() } : { erreur: derniere(ajout) };
}

/** Un essai : null si la ref a bougé entre sa lecture et son écriture (update-ref compare), sinon le résultat. */
function essai(git, { dir, index, lot, moment, branche, debut }) {
  const head = git(['rev-parse', '--verify', '-q', 'HEAD']).stdout.trim(); // vide : dépôt sans commit
  const { arbre, erreur } = arbreDeTravail(git, dir, index);
  if (erreur) return { etat: 'refus', ligne: `${debut} : git add a échoué, rien n'est commité (${erreur})` };
  if (head && arbre === git(['rev-parse', `${head}^{tree}`]).stdout.trim()) return { etat: 'propre', ligne: `${debut} : rien à sauver, l'arbre est celui de HEAD` };
  const ref = branche ? 'HEAD' : refSauvegarde(lot), ancien = branche ? head : git(['rev-parse', '--verify', '-q', ref]).stdout.trim();
  const c = git(['commit-tree', arbre, ...(head ? ['-p', head] : []), '-m', messageSauvegarde(lot, moment)], identite(git));
  if (c.status !== 0) return { etat: 'refus', ligne: `${debut} : git commit-tree a échoué, rien n'est commité (${derniere(c)})` };
  const sha = c.stdout.trim(), maj = git(['update-ref', '-m', `cadence run : sauvegarde (${moment})`, ref, sha, ancien]);
  if (maj.status !== 0) return null;
  const n = git(['diff', '--name-only', ...(head ? [head] : ['--root']), sha]).stdout.split('\n').filter(Boolean).length;
  if (!branche) return { etat: 'commit', sha, ligne: `${debut} : commit ${sha.slice(0, 12)} sur ${ref} (${n} fichier(s)), la branche de la session ne bouge pas` };
  // L'index de la session est remis sur le commit (l'arbre de travail ne change pas) ; s'il est pris (index.lock), la ligne le dit.
  const reset = git(['reset', '-q']), suite = reset.status === 0 ? '' : ` ; l'index n'est pas remis sur lui (${derniere(reset)}) : git reset le fera`;
  return { etat: 'commit', sha, ligne: `${debut} : commit ${sha.slice(0, 12)} sur HEAD (${n} fichier(s))${suite}` };
}

/**
 * Sauve l'arbre de `repo` (fichiers suivis et non suivis, hors .gitignore) dans un commit wip qui cite `lot`. `branche` vrai (avant
 * SIGTERM, après l'arrêt : la session ne travaille plus) : le commit va sur HEAD et l'index est remis sur lui ; faux (T-15 min) : sur
 * refSauvegarde(lot), parent HEAD. Rend `etat` ('commit', 'propre' : rien à sauver, 'refus' : rien n'est écrit) et `ligne`, la ligne
 * du journal, vraie dans chaque cas.
 */
export function sauverTravail(repo, { lot, moment, branche = true, essais = 3 } = {}) {
  const git = gitDe(repo), debut = `sauvegarde du travail (${moment})`;
  const { dir, refus } = dossierGit(git, repo, debut);
  if (refus) return { etat: 'refus', ligne: refus };
  const tmp = mkdtempSync(join(tmpdir(), 'cadence-sauvegarde-'));
  try {
    for (let i = 1; i <= essais; i++) {
      const r = essai(git, { dir, index: join(tmp, `index${i}`), lot, moment, branche, debut });
      if (r) return r;
    }
    const ref = branche ? 'HEAD' : refSauvegarde(lot);
    return { etat: 'refus', ligne: `${debut} : ${ref} a bougé pendant la sauvegarde (${essais} essais), rien n'est commité` };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

const q = (m) => `'${String(m).replaceAll("'", "'\\''")}'`;
const duree = (ms) => (ms % 60_000 === 0 ? `${ms / 60_000} min` : `${ms / 1000} s`);

/**
 * Les morceaux de shell de l'enveloppe (v2/src/session/claude.ts) pour `cwd`, `lot` et le délai de la session. `sauver`, dans son trap
 * (claude pid $k) : claude gelé (SIGSTOP), puis le commit sur HEAD ; SIGTERM et SIGCONT suivent. `minuteur`, lancé après claude dans son
 * propre groupe ($t, tué au retour de claude), sans stdout ni stderr (spawnSync ne l'attend pas) : le commit sur la ref à T-avantMs.
 * Les deux écrivent leur ligne sur le fd 3 de l'enveloppe, le journal. Sans `sauvegarde` (le banc), aucun morceau.
 */
export function fragmentsEnveloppe(cwd, sauvegarde, delaiMs) {
  if (!sauvegarde) return { sauver: '', minuteur: '' };
  const { lot, avantMs = 15 * 60_000 } = sauvegarde;
  const s = [process.execPath, import.meta.filename, cwd, lot ?? ''].map(q).join(' ');
  const sauver = `tuer STOP $k; ${s} branche 'avant SIGTERM' 2>&3 >/dev/null </dev/null; `;
  const minuteur = delaiMs > avantMs
    ? `setsid bash -c 'sleep "$1" && shift && exec "$@" 2>&3' _ ${(delaiMs - avantMs) / 1000} ${s} ref ${q(`T-${duree(avantMs)}`)} >/dev/null 2>&1 </dev/null & t=$!; `
    : '';
  return { sauver, minuteur };
}

/** Une session arrêtée (délai de spawnSync, signal, ou code du trap de l'enveloppe : TERM 143, INT 130), d'après le retour de spawnSync. */
const arretee = (r) => r.error?.code === 'ETIMEDOUT' || !!r.signal || r.status === 143 || r.status === 130;

/**
 * Au retour d'une session arrêtée (`r`, le retour de spawnSync) : ce que le trap n'a pas pu commiter va sur HEAD (« après l'arrêt »),
 * et le coût estimé de la session. Les lignes, pour le journal (chacune finie par un saut) ; aucune pour une session qui a fini d'elle-même,
 * ni sans `sauvegarde` (le banc).
 */
export function apresArret(cwd, sauvegarde, r) {
  if (!sauvegarde || !arretee(r)) return '';
  const { lot } = sauvegarde;
  let ligne;
  try { ligne = sauverTravail(cwd, { lot, moment: 'après l\'arrêt de la session' }).ligne; } catch (err) { ligne = `sauvegarde du travail : erreur, rien n'est commité (${err.message})`; }
  return [ligne, ligneCoutEstime(r.stdout ?? '')].filter(Boolean).map((l) => `${l}\n`).join('');
}

/**
 * L'enveloppe de la session (creerExecuteur, v2/src/session/claude.ts) : lance `commande` et `args` dans leur propre groupe de processus
 * et tue le groupe au retour, rien ne survit au bras suivant. Elle écrit le signal reçu sur la sortie d'erreur de l'appelant (fd 3 : le
 * journal d'un run --fond, préfixe CAUSE de v2/src/trace.ts) et s'arrête comme elle le ferait sans trap (HUP : arrêt par défaut, la
 * commande continue), avec le code de shell du signal reçu (TERM 143, INT 130). Les traps sont posés avant le lancement (sinon un signal
 * reçu tôt tue l'enveloppe sans trace) et lisent $! tant que p (claude) n'est pas écrit. L1270 : `tuer` vise le groupe, et le pid seul quand
 * le groupe n'existe pas encore (setsid pas encore passé, machine chargée : le minuteur survivait à une session finie et commitait à T-avantMs).
 * Après `wait $p`, claude a eu son groupe et son pid est ramassé : le groupe seul. L1227 : avec `o.sauvegarde`, le minuteur (t)
 * et le commit du trap, claude gelé (fragmentsEnveloppe) ; au retour d'une session arrêtée, apresArret au journal. Rend le retour de spawnSync.
 */
export function lancerEnveloppe(commande, args, o, delaiMs) {
  const f = fragmentsEnveloppe(o.cwd, o.sauvegarde, delaiMs);
  const sh = `p=; t=; trace() { printf "cause d'arrêt (%s) : la session claude (enveloppe pid %s, claude pid %s) a reçu %s\\n" `
    + `"$(date '+%F %T')" $$ "\${p:-$!}" "$1" 2>/dev/null >&3; }; `
    + `tuer() { kill -$1 -- -$2 2>/dev/null || kill -$1 $2 2>/dev/null; }; `
    + `arret() { trace $1; [ -n "$t" ] && tuer TERM $t; k=\${p:-$!}; `
    + `[ -n "$k" ] && { ${f.sauver}tuer TERM $k; tuer CONT $k; sleep 1; tuer KILL $k; }; exit $2; }; `
    + `trap 'arret SIGTERM 143' TERM; trap 'arret SIGINT 130' INT; trap 'trace SIGHUP; trap - HUP; kill -HUP $$' HUP; `
    + `setsid "$0" "$@" 3>&- & p=$!; ${f.minuteur}wait $p; rc=$?; [ -n "$t" ] && tuer TERM $t; `
    + `kill -TERM -- -$p 2>/dev/null; sleep 1; kill -KILL -- -$p 2>/dev/null; exit $rc`;
  const r = spawnSync('bash', ['-c', sh, ...commande, ...args],
    { cwd: o.cwd, env: o.env, encoding: 'utf8', maxBuffer: 256 << 20, timeout: delaiMs, stdio: ['pipe', 'pipe', 'pipe', 2] });
  process.stderr.write(apresArret(o.cwd, o.sauvegarde, r));
  return r;
}

// node scripts/sauvegarde-run.mjs <dépôt> <lot> <branche|ref> <moment> : la ligne sur la sortie d'erreur (le journal du run), code 0 même
// sans commit (la sauvegarde n'arrête jamais l'arrêt), 2 si les arguments manquent.
if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const [repo, lot, cible, moment] = process.argv.slice(2);
  if (!repo || !cible || !moment) { process.stderr.write('usage : sauvegarde-run.mjs <dépôt> <lot> <branche|ref> <moment>\n'); process.exit(2); }
  // L1312 : le veilleur d'un run arrêté signale tous ses processus, celui-ci compris. L'arrêt par défaut perdait la sauvegarde en cours et laissait son
  // dossier temporaire ; avec un écouteur, elle finit (quelques appels de git) dans la grâce laissée avant SIGKILL (3 s).
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => {});
  let ligne;
  try { ligne = sauverTravail(repo, { lot, moment, branche: cible !== 'ref' }).ligne; } catch (err) { ligne = `sauvegarde du travail (${moment}) : erreur, rien n'est commité (${err.message})`; }
  process.stderr.write(`${ligne}\n`);
}
