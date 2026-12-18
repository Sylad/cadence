// L1224 (issue #87 du compte pro) : le journal d'un run --fond (fond-<id>.log) ne disait plus rien après le démarrage ; on ne savait pas, sans
// ouvrir le worktree, si le run avançait ou s'il était figé. Le veilleur du run (v2/src/trace.ts, veiller) a une boucle d'événements libre : il écrit
// un battement au départ puis toutes les 10 min (dernier commit du run, commande en cours et sa durée) ; `cadence run --liste` marque ⚠ un run --fond
// en cours sans battement ni commit depuis 30 min.
// JavaScript sans dépendance, comme scripts/reponse-fond.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gitSpawnSync } from './git-tampon.mjs';

export const BATTEMENT_MS = 10 * 60_000;
export const SILENCE_MIN = 30;
const SHELLS = new Set(['bash', 'sh', 'dash', 'zsh']);
const deux = (n) => String(n).padStart(2, '0');

/** Heure locale à la seconde, avec son décalage (+01:00) : relue par --liste sans ambiguïté, même à l'heure qui se répète au passage à l'heure d'hiver. */
export function horodatageZone(d = new Date()) {
  const dec = -d.getTimezoneOffset(), a = Math.abs(dec);
  return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())} ${deux(d.getHours())}:${deux(d.getMinutes())}:${deux(d.getSeconds())} `
    + `${dec < 0 ? '-' : '+'}${deux(Math.floor(a / 60))}:${deux(a % 60)}`;
}

const MOTIF = /^battement \((\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2}):(\d{2})\) : /;

/** L'instant (ms) d'une ligne de battement complète, ou null : autre ligne, ligne coupée en cours d'écriture, date impossible (31-02). */
export function heureBattement(ligne) {
  const m = MOTIF.exec(ligne);
  if (!m) return null;
  const [an, mois, jour, h, min, s] = m.slice(1, 7).map(Number), dec = (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9]));
  const utc = Date.UTC(an, mois - 1, jour, h, min, s), d = new Date(utc);
  if (d.getUTCMonth() !== mois - 1 || d.getUTCDate() !== jour || h > 23 || min > 59 || s > 59) return null;
  return utc - dec * 60_000;
}

/** Le dernier battement d'un journal (le plus tardif, pas le dernier écrit : deux veilleurs successifs d'un run repris), ou null. */
export function dernierBattement(texte) {
  let max = null;
  for (const l of texte.split('\n')) {
    const t = heureBattement(l);
    if (t !== null && (max === null || t > max)) max = t;
  }
  return max;
}

export const duree = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
  return `${Math.floor(s / 3600)} h ${deux(Math.floor((s % 3600) / 60))}`;
};

const gitLire = (cwd, args) => {
  const r = gitSpawnSync(args, { cwd, encoding: 'utf8', timeout: 10_000 });
  return r.status === 0 ? r.stdout.trim() : null;
};

/**
 * Le dernier commit du run : sur sa branche (le worktree, sinon la branche dans le dépôt), absent de son départ et de la cible. Un run sans commit à lui n'a pas de
 * « dernier commit » : la tête de son worktree est alors un commit de la cible (base, ou cible rebasée), qui ne dit rien de son travail.
 * `{ lisible: false }` quand git ne répond pas (worktree et branche retirés, dépôt illisible) ; `{ lisible: true, aucun: true }` sans commit du run.
 */
export function dernierCommit(e, git = gitLire) {
  const dansWorktree = Boolean(e.worktree && existsSync(e.worktree)), cwd = dansWorktree ? e.worktree : e.repo;
  // Exclus : le sha de départ (base), toujours ; la branche cible en plus, par son nom complet (une étiquette du même nom ne compte pas), quand elle existe
  // (un run rebasé sur la cible avancée). Jamais « HEAD » : un run lancé en HEAD détachée (cible « HEAD ») se comparerait à lui-même dans son worktree.
  const branche = e.cible && e.cible !== 'HEAD' ? `refs/heads/${e.cible}` : null;
  const exclus = [e.base, ...(branche && git(cwd, ['rev-parse', '-q', '--verify', `${branche}^{commit}`]) ? [branche] : [])].filter(Boolean);
  if (!exclus.length) return { lisible: false }; // ni départ ni cible : toute l'histoire passerait pour le travail du run
  const r = git(cwd, ['log', '-1', '--format=%h%x00%ct%x00%s', dansWorktree ? 'HEAD' : e.branche, '--not', ...exclus]);
  if (r === null) return { lisible: false };
  if (!r) return { lisible: true, aucun: true };
  const [court, ct, sujet] = r.split('\0');
  return { lisible: true, court, quand: Number(ct) * 1000, sujet };
}

const texteCommit = (c, maintenant) => (!c.lisible ? 'dernier commit illisible'
  : c.aucun ? 'aucun commit du run' : `dernier commit ${c.court} il y a ${duree(maintenant - c.quand)} « ${c.sujet.slice(0, 80)} »`);

/** Les processus de la machine (pid, ppid, comm, ligne de commande, âge en ms), lus dans /proc ; null sans /proc. */
export function processusAges() {
  if (!existsSync('/proc/uptime')) return null;
  const uptime = Number(readFileSync('/proc/uptime', 'utf8').split(' ')[0]) * 1000, tck = ticks();
  return readdirSync('/proc').filter((d) => /^\d+$/.test(d)).flatMap((d) => {
    try {
      const st = readFileSync(`/proc/${d}/stat`, 'utf8'), fin = st.lastIndexOf(')'), champs = st.slice(fin + 2).split(' ');
      const cmdline = readFileSync(`/proc/${d}/cmdline`, 'utf8').replaceAll('\0', ' ').trim();
      return [{ pid: Number(d), ppid: Number(champs[1]), comm: st.slice(st.indexOf('(') + 1, fin), cmdline, age: uptime - (Number(champs[19]) / tck) * 1000 }];
    } catch { return []; } // processus fini pendant la lecture
  });
}

let tck;
function ticks() {
  if (tck === undefined) { try { tck = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim()) || 100; } catch { tck = 100; } }
  return tck;
}

/** Le texte d'une commande Bash de Claude Code (`bash -c … eval '<commande>' …`), sinon la ligne de commande ; une ligne, 120 caractères au plus. */
export function texteCommande(cmdline) {
  const m = /\beval '((?:[^']|'\\'')*)'/.exec(cmdline);
  const t = (m ? m[1].replaceAll("'\\''", "'") : cmdline).replace(/\s+/g, ' ').trim();
  return t.length > 120 ? `${t.slice(0, 119)}…` : t;
}

/**
 * Les commandes en cours du run de pid `pidRun` : les shells enfants de sa session claude (un outil Bash), reconnue à l'id de session dans sa ligne de
 * commande ; sans claude vivant (porte, intégration), les enfants directs du run, hors l'enveloppe de la session.
 */
export function commandesEnCours(pidRun, session, procs) {
  const enfants = (p) => procs.filter((x) => x.ppid === p), sous = (p) => enfants(p).flatMap((x) => [x, ...sous(x.pid)]);
  const deLaSession = (x) => Boolean(session) && x.cmdline.includes(session);
  const claude = sous(pidRun).find((x) => !SHELLS.has(x.comm) && deLaSession(x));
  return claude ? enfants(claude.pid).filter((x) => SHELLS.has(x.comm)) : enfants(pidRun).filter((x) => !deLaSession(x));
}

const texteCommandes = (pidRun, session, procs) => {
  if (!procs) return 'commande en cours illisible (pas de /proc)';
  if (!pidRun) return 'processus du run introuvable';
  const c = commandesEnCours(pidRun, session, procs);
  return c.length ? c.slice(0, 3).map((x) => `commande en cours : ${texteCommande(x.cmdline)} (depuis ${duree(x.age)})`).join(' ; ') : 'aucune commande en cours';
};

/**
 * Une ligne de battement : l'état du run, son dernier commit, sa commande en cours et sa durée. `fichier` : l'état du run (relu à chaque battement :
 * une copie gardée d'un battement à l'autre ignorerait la session reprise, le worktree retiré) ; `pidRun` : le processus du run, enfant du veilleur.
 */
export function ligneBattement(fichier, pidRun, o = {}) {
  const maintenant = o.maintenant ?? new Date(), debut = `battement (${horodatageZone(maintenant)}) : `, procs = 'procs' in o ? o.procs : processusAges();
  let e;
  try { e = JSON.parse(readFileSync(fichier, 'utf8')); } catch { return `${debut}état du run pas encore écrit ou illisible (${fichier}) ; ${texteCommandes(pidRun, '', procs)}`; }
  return `${debut}run ${e.etat} ; ${texteCommit(dernierCommit(e, o.git), maintenant.getTime())} ; ${texteCommandes(pidRun, e.session, procs)}`;
}

/**
 * Le battement du veilleur d'un run --fond (env CADENCE_RUN_ID, posé par detacher) : une ligne au départ, puis une toutes les 10 min
 * (CADENCE_RUN_BATTEMENT_MS pour les tests). La minuterie ne retient pas le veilleur : il finit avec le run. Rend la minuterie, ou null hors d'un run --fond.
 */
export function battre(cwd, env, out) {
  if (!env.CADENCE_RUN_ID || !env.CADENCE_RUN_JOURNAL) return null;
  const ms = Number(env.CADENCE_RUN_BATTEMENT_MS) > 0 ? Number(env.CADENCE_RUN_BATTEMENT_MS) : BATTEMENT_MS;
  const racine = gitLire(cwd, ['rev-parse', '--show-toplevel']) ?? cwd, fichier = join(dirname(racine), '.cadence-run', `${basename(racine)}-${env.CADENCE_RUN_ID}.json`);
  out(`battement (${horodatageZone()}) : veilleur ${process.pid} démarré ; un battement toutes les ${duree(ms)} (dernier commit, commande en cours)`);
  const t = setInterval(() => {
    const procs = processusAges(), pidRun = procs?.find((x) => x.ppid === process.pid)?.pid;
    try { out(ligneBattement(fichier, pidRun, { procs })); } catch (x) { out(`battement (${horodatageZone()}) : non calculé (${x.message})`); }
  }, ms);
  t.unref();
  return t;
}

/** Le processus `pid` est-il un run --fond (CADENCE_RUN_JOURNAL dans son environnement) ? null quand /proc ne le dit pas. */
function estDuFond(pid) {
  try { return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').some((v) => v.startsWith('CADENCE_RUN_JOURNAL=')); } catch { return null; }
}

/** Le journal du run, ou null quand il est retiré ou illisible. */
function lireJournal(f) {
  try { return readFileSync(f, 'utf8'); } catch { return null; }
}

/** Le dernier signe de vie d'un run (battement, commit du run, départ), ou null. */
function dernierSigne(b, c, debut) {
  const signes = [b, c.quand, Number.isNaN(debut) ? null : debut].filter((x) => typeof x === 'number');
  return signes.length ? Math.max(...signes) : null;
}

const texteBattement = (b, texte, maintenant) => {
  if (b !== null) return `dernier battement il y a ${duree(maintenant - b)}`;
  return texte === null ? 'journal illisible' : 'aucun battement au journal';
};

/** Le run de verrou `occupant` est-il à signaler : en cours, avec un journal, et pas repris au premier plan ? */
const aSurveiller = (e, vu, occupant, estFond) => vu === 'en-cours' && Boolean(e.journal) && !(occupant?.pid && estFond(occupant.pid) === false);

/**
 * La note ⚠ de --liste : un run --fond vivant (`vu` en-cours, `occupant` : le porteur vivant de son verrou) dont ni le journal (battement) ni la branche
 * (commit du run) n'ont bougé depuis 30 min ; '' sinon. Un run repris au premier plan garde le journal de son lancement --fond mais n'a plus de veilleur :
 * son processus (sans CADENCE_RUN_JOURNAL) n'est pas signalé. Le départ du run (debut) compte comme un signe : un run lancé il y a 5 min n'est pas muet.
 */
export function noteSilence(e, vu, occupant, o = {}) {
  if (!aSurveiller(e, vu, occupant, o.estDuFond ?? estDuFond)) return '';
  const maintenant = o.maintenant ?? Date.now(), seuilMin = o.seuilMin ?? SILENCE_MIN, texte = lireJournal(e.journal);
  const b = texte === null ? null : dernierBattement(texte), c = dernierCommit(e, o.git), dernier = dernierSigne(b, c, Date.parse(e.debut));
  if (dernier !== null && maintenant - dernier < seuilMin * 60_000) return '';
  const muet = dernier === null ? 'depuis un temps inconnu' : `depuis ${duree(maintenant - dernier)}`;
  return `⚠ ni battement ni commit ${muet} (seuil ${seuilMin} min ; ${texteBattement(b, texte, maintenant)} ; ${texteCommit(c, maintenant)}) : `
    + `veilleur mort ou figé, ou journal non écrit ? lire ${e.journal}`;
}
