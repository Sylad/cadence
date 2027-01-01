// L1224 (issue #87 du compte pro) : le journal d'un run --fond (fond-<id>.log) ne disait plus rien après le démarrage ; on ne savait pas, sans
// ouvrir le worktree, si le run avançait ou s'il était figé. Le veilleur du run (v2/src/trace.ts, veiller) a une boucle d'événements libre : il écrit
// un battement au départ puis toutes les 10 min (dernier commit du run, commande en cours et sa durée ; sans commande, sous-agent ou dernier outil, L1274) ; `cadence run --liste` marque ⚠ un run --fond
// en cours sans battement ni commit depuis 30 min.
// JavaScript sans dépendance, comme scripts/reponse-fond.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { gitSpawnSync } from './git-tampon.mjs';
import { gesteSession } from './transcription-run.mjs';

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

const MOTIF = /^battement \((\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2}):(\d{2})\) : \S/;

/** L'instant (ms) d'une ligne de battement, ou null : autre ligne, ligne coupée avant son texte, date impossible (31-02). */
export function heureBattement(ligne) {
  const m = MOTIF.exec(ligne);
  if (!m) return null;
  const [an, mois, jour, h, min, s] = m.slice(1, 7).map(Number), dec = (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9]));
  const utc = Date.UTC(an, mois - 1, jour, h, min, s), d = new Date(utc);
  if (d.getUTCMonth() !== mois - 1 || d.getUTCDate() !== jour || h > 23 || min > 59 || s > 59) return null;
  return utc - dec * 60_000;
}

/**
 * Le dernier battement d'un journal (le plus tardif, pas le dernier écrit : deux veilleurs successifs d'un run repris), ou null. Seules comptent les lignes
 * finies (\n) : une ligne coupée en cours d'écriture (veilleur tué, disque plein), même après son heure, ne repousse pas l'alerte.
 */
export function dernierBattement(texte) {
  let max = null;
  for (const l of texte.split('\n').slice(0, -1)) {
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

const SHA = /^[0-9a-f]{40,64}$/;
/** Le sha sur lequel rejoue un rebase en cours dans le worktree `wt` (rebase-merge/onto, rebase-apply/onto de son dossier git), ou ''. */
function rebaseEnCours(wt, git) {
  const d = git(wt, ['rev-parse', '--git-dir']);
  if (!d) return '';
  for (const r of ['rebase-merge', 'rebase-apply']) { try { return readFileSync(resolve(wt, d, r, 'onto'), 'utf8').trim(); } catch { /* pas ce rebase */ } }
  return '';
}

/**
 * Les commits sur lesquels le run a été rebasé, hors sa branche cible (des sha entiers, sans doublon ; rien d'autre ne passe à git) : celui du rebase en
 * cours dans son worktree `wt` (lu dans git : l'état peut ne pas encore noter le conflit), ceux que l'état note (`conflits`, `cible_avancee`) et, quand la
 * cible est « HEAD », la tête du dépôt lue DANS LE DÉPÔT (c'est sur elle que le run se rebase, v2/src/run/run.ts), jamais celle du worktree.
 */
function rebases(e, wt, git) {
  const notes = [...(Array.isArray(e.conflits) ? e.conflits : []), ...(Array.isArray(e.cible_avancee) ? e.cible_avancee : [])].map((c) => c?.sur);
  const tete = e.cible === 'HEAD' && e.repo ? git(e.repo, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']) : '';
  return [...new Set([wt ? rebaseEnCours(wt, git) : '', ...notes, tete].filter((s) => typeof s === 'string' && SHA.test(s)))];
}

/**
 * Le dernier commit du run : sur sa branche (le worktree, sinon la branche dans le dépôt), absent de son départ et de la cible. Un run sans commit à lui n'a pas de
 * « dernier commit » : la tête de son worktree est alors un commit de la cible (base, ou cible rebasée), qui ne dit rien de son travail.
 * `{ lisible: false }` quand git ne répond pas (worktree et branche retirés, dépôt illisible) ; `{ lisible: true, aucun: true }` sans commit du run.
 */
export function dernierCommit(e, git = gitLire) {
  const existe = (cwd, ref) => Boolean(git(cwd, ['rev-parse', '-q', '--verify', `${ref}^{commit}`]));
  // Une lecture entière : chaque ref est vérifiée juste avant le log. undefined quand rien n'est à exclure, null quand git échoue.
  const lecture = () => {
    const dansWorktree = Boolean(e.worktree && existsSync(e.worktree)), cwd = dansWorktree ? e.worktree : e.repo;
    // Exclus : le sha de départ (base), toujours ; la branche cible en plus, par son nom complet (une étiquette du même nom ne compte pas), quand elle existe
    // (un run rebasé sur la cible avancée). Jamais « HEAD » : un run lancé en HEAD détachée (cible « HEAD ») se comparerait à lui-même dans son worktree.
    // L1233 (revue) : une étiquette homonyme de la branche fait noter la cible « heads/<nom> » (rev-parse --abbrev-ref) : refs/heads/heads/<nom> d'abord
    // (une branche ainsi nommée), sinon refs/heads/<nom>.
    const noms = e.cible && e.cible !== 'HEAD' ? [`refs/heads/${e.cible}`, ...(e.cible.startsWith('heads/') ? [`refs/${e.cible}`] : [])] : [];
    const branche = noms.find((n) => existe(cwd, n));
    const exclus = [e.base, ...(branche ? [branche] : [])].filter(Boolean);
    if (!exclus.length) return undefined; // ni départ ni cible : toute l'histoire passerait pour le travail du run
    // L1233 (2e revue) : ce sur quoi le run a été rebasé n'est pas à lui non plus. Avec la cible « HEAD » (run lancé depuis une étiquette), aucune branche
    // ne le dit : le commit récent du dépôt, tête du worktree pendant un conflit, masquait le silence du run. Voir rebases().
    exclus.push(...rebases(e, dansWorktree ? cwd : '', git).filter((s) => s !== e.base && existe(cwd, s)));
    // Dans le worktree, sa tête et la branche du run : pendant un rebase (conflit à résoudre), la tête détachée est sur la cible et seule la branche garde
    // encore les commits du run. Hors du worktree, la branche par son nom complet : une étiquette du même nom n'est pas la branche retirée (2e revue).
    const brancheRun = dansWorktree && e.branche && existe(cwd, `refs/heads/${e.branche}`) ? [`refs/heads/${e.branche}`] : [];
    return git(cwd, ['log', '-1', '--format=%h%x00%ct%x00%s', ...(dansWorktree ? ['HEAD', ...brancheRun] : [`refs/heads/${e.branche}`]), '--not', ...exclus]);
  };
  // L1233 : une ref retirée entre sa vérification et le log (cible ou branche du run supprimées, worktree retiré par un autre) fait échouer le log ; une
  // seule relecture, qui revérifie tout, plutôt que « illisible ». Un second échec est un vrai « illisible » (dépôt cassé) : pas de troisième essai.
  let r = lecture();
  if (r === null) r = lecture();
  if (r == null) return { lisible: false };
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

/**
 * Le texte d'une commande Bash de Claude Code (`bash -c … eval '<commande>' …`), sinon la ligne de commande ; une ligne, 120 caractères au plus.
 * Le mot qui suit `eval` est lu comme le shell le lit : des morceaux entre apostrophes, entre guillemets ou échappés, collés jusqu'à un blanc. Claude Code
 * échappe une apostrophe de la commande en `'"'"'` (`'\''` ailleurs) : la commande n'est pas coupée à la première apostrophe.
 */
export function texteCommande(cmdline) {
  const m = /\beval (?=['"])/.exec(cmdline);
  const t = (m ? motShell(cmdline, m.index + m[0].length) : cmdline).replace(/\s+/g, ' ').trim();
  return t.length > 120 ? `${t.slice(0, 119)}…` : t;
}

/** Un morceau entre apostrophes qui commence à `i` : son texte tel quel et l'indice qui le suit (la fin de la ligne si l'apostrophe ne ferme pas). */
function entreApostrophes(s, i) {
  const f = s.indexOf("'", i + 1), fin = f < 0 ? s.length : f;
  return [s.slice(i + 1, fin), fin + 1];
}

/** Un morceau entre guillemets qui commence à `i` : `\"`, `\\`, `\$` et `` \` `` y perdent leur barre oblique. */
function entreGuillemets(s, i) {
  const f = /^"((?:[^"\\]|\\.)*)"?/s.exec(s.slice(i));
  return [f[1].replace(/\\(["\\$`])/g, '$1'), i + f[0].length];
}

const MORCEAUX = { "'": entreApostrophes, '"': entreGuillemets, '\\': (s, i) => [s[i + 1] ?? '', i + 2] };

/** Le mot shell qui commence à `i` (apostrophes, guillemets, barre oblique inverse), jusqu'au premier blanc hors guillemets ou la fin de la ligne. */
function motShell(s, i) {
  let mot = '';
  while (i < s.length && !/\s/.test(s[i])) {
    const [m, suite] = (MORCEAUX[s[i]] ?? ((x, j) => [x[j], j + 1]))(s, i);
    mot += m;
    i = suite;
  }
  return mot;
}

/** Le processus claude de la session du run de pid `pidRun`, reconnu à l'id de session dans sa ligne de commande ; undefined : aucune session vivante. */
function claudeVivant(pidRun, session, procs) {
  const sous = (p) => procs.filter((x) => x.ppid === p).flatMap((x) => [x, ...sous(x.pid)]);
  return session ? sous(pidRun).find((x) => !SHELLS.has(x.comm) && x.cmdline.includes(session)) : undefined;
}

/**
 * Les commandes en cours du run de pid `pidRun` : les shells enfants de sa session claude (un outil Bash) ; sans claude vivant (porte, intégration), les enfants directs du run, hors l'enveloppe de la session.
 */
export function commandesEnCours(pidRun, session, procs) {
  const enfants = (p) => procs.filter((x) => x.ppid === p), deLaSession = (x) => Boolean(session) && x.cmdline.includes(session);
  const claude = claudeVivant(pidRun, session, procs);
  return claude ? enfants(claude.pid).filter((x) => SHELLS.has(x.comm)) : enfants(pidRun).filter((x) => !deLaSession(x));
}

const texteCommandes = (pidRun, session, procs) => {
  if (!procs) return 'commande en cours illisible (pas de /proc)';
  if (!pidRun) return 'processus du run introuvable';
  const c = commandesEnCours(pidRun, session, procs);
  if (!c.length) return 'aucune commande en cours';
  const tues = c.length - 3, reste = tues > 0 ? [`et ${tues} autre${tues > 1 ? 's' : ''} commande${tues > 1 ? 's' : ''} en cours`] : [];
  return [...c.slice(0, 3).map((x) => `commande en cours : ${texteCommande(x.cmdline)} (depuis ${duree(x.age)})`), ...reste].join(' ; ');
};

/** Un texte d'une ligne (blancs, caractères de contrôle et invisibles tassés), 120 caractères au plus ; '' pour ce qui n'est pas un texte. */
function uneLigne(x) {
  const t = [...(typeof x === 'string' ? x : '').replace(/\p{Cf}/gu, '').replace(/[\s\p{Cc}]+/gu, ' ').trim()];
  return t.length > 120 ? `${t.slice(0, 119).join('')}…` : t.join('');
}

/** L1274 : ce que fait la session vivante sans commande en cours : ses sous-agents ouverts, sinon son dernier outil ; '' quand sa transcription n'en dit rien. */
function texteGeste({ agents, dernier }, maintenant) {
  const age = (t) => (Number.isNaN(t) ? 'depuis un temps inconnu' : `depuis ${duree(maintenant - t)}`);
  if (agents.length) {
    const dits = agents.slice(0, 3).map((a) => `${uneLigne(a.description) || 'sans description'} (${age(a.depuis)})`);
    return `sous-agent en cours : ${[...dits, ...(agents.length > 3 ? [`+${agents.length - 3}`] : [])].join(', ')}`;
  }
  return dernier ? `dernier geste : ${uneLigne(dernier.outil)} il y a ${duree(maintenant - dernier.quand)}` : '';
}

const NOMS_ETAPES = { integration: 'intégration', qa: 'QA' };
/** L'ordre des étapes d'un run (scripts/etapes-du-run.mjs) : une étape est passée quand le run est entré dans une étape plus loin qu'elle. */
const ORDRE_ETAPES = ['session', 'porte', 'revue', 'integration', 'qa'];
const liste = (x) => (Array.isArray(x) ? x.filter(Boolean) : []);

/**
 * La dernière porte jouée : son verdict et l'heure (locale) de sa fin, avec le jour si ce n'est pas aujourd'hui ; '' quand l'état n'a pas le sien.
 * `entrees` : les étapes « porte » ; `verdicts` : ceux de l'état. Un verdict fini avant l'entrée dans la dernière porte est celui d'une autre ; sans
 * heure (état d'avant L1274), il n'est le sien que si chaque porte entrée en a un (L1373).
 */
function textePorte(entrees, verdicts, maintenant) {
  const p = verdicts.at(-1), d = new Date(p?.fin ?? NaN), verdict = `porte ${p?.ok ? 'verte' : 'rouge'}`;
  if (Number.isNaN(d.getTime())) return p && verdicts.length >= entrees.length ? verdict : '';
  if (d.getTime() < Date.parse(entrees.at(-1)?.depuis)) return '';
  const jour = d.toDateString() === maintenant.toDateString() ? '' : `le ${deux(d.getDate())}-${deux(d.getMonth() + 1)} `;
  return `${verdict} ${jour}à ${deux(d.getHours())}:${deux(d.getMinutes())}`;
}

/**
 * L1274 : la fin de la ligne, les étapes que le run a passées, prises dans son état seul (`etapes`, dont la dernière est en cours, et `portes`), chacune une
 * fois. Ni une étape interrompue (suivie de `fin`) ou renvoyée en arrière (intégration refusée, revue qui rend la main à la session), ni celle que le run
 * refait en ce moment. La dernière porte, elle, dit son verdict, rouge compris ; sans verdict à elle, elle n'est dite que si le run est allé plus loin
 * (L1373). Tests, banc et auto-revue faits par la session ne sont pas à l'état : ils ne sont pas dits.
 */
function texteEtapes(e, maintenant) {
  const etapes = liste(e.etapes), rang = (x) => ORDRE_ETAPES.indexOf(x?.nom), enCours = etapes.at(-1)?.nom;
  const portes = etapes.filter((x) => x.nom === 'porte'), porte = textePorte(portes, liste(e.portes), maintenant);
  const plusLoin = (x, i) => rang(x) >= 0 && rang(etapes[i + 1]) > rang(x);
  const passee = (x, i) => (x.nom === 'porte' ? x === portes.at(-1) && (porte !== '' || plusLoin(x, i)) : plusLoin(x, i));
  const noms = [...new Set(etapes.slice(0, -1).filter(passee).map((x) => x.nom))].filter((n) => n !== enCours);
  const dits = noms.map((n) => (n === 'porte' ? porte || n : NOMS_ETAPES[n] ?? n));
  return dits.length ? ` ; étapes passées : ${dits.join(', ')}` : '';
}

/**
 * La fin d'une ligne de battement. Une commande Bash de la session : elle seule, comme avant L1274. Sinon ce que dit la transcription, lue seulement quand
 * claude vit (pendant la porte ou l'intégration, le dernier geste est celui d'une session finie), puis les étapes passées.
 */
function texteActivite(e, pidRun, procs, maintenant, o) {
  const commandes = texteCommandes(pidRun, e.session, procs), vivant = Boolean(procs && pidRun && claudeVivant(pidRun, e.session, procs));
  if (vivant && commandesEnCours(pidRun, e.session, procs).length) return commandes;
  const geste = vivant ? texteGeste(gesteSession(e.worktree, e.session, o), maintenant.getTime()) : '';
  return `${geste || commandes}${texteEtapes(e, maintenant)}`;
}

/**
 * Une ligne de battement : l'état du run, son dernier commit, sa commande en cours et sa durée, sinon ce que fait sa session (L1274). `fichier` : l'état du run (relu à chaque battement :
 * une copie gardée d'un battement à l'autre ignorerait la session reprise, le worktree retiré) ; `pidRun` : le processus du run, enfant du veilleur ;
 * `o.memoire` : ce qui est déjà lu des transcriptions, gardé d'un battement à l'autre (chaque octet n'est lu qu'une fois).
 */
export function ligneBattement(fichier, pidRun, o = {}) {
  const maintenant = o.maintenant ?? new Date(), debut = `battement (${horodatageZone(maintenant)}) : `, procs = 'procs' in o ? o.procs : processusAges();
  let e;
  try { e = JSON.parse(readFileSync(fichier, 'utf8')); } catch { return `${debut}état du run pas encore écrit ou illisible (${fichier}) ; ${texteCommandes(pidRun, '', procs)}`; }
  return `${debut}run ${e.etat} ; ${texteCommit(dernierCommit(e, o.git), maintenant.getTime())} ; ${texteActivite(e, pidRun, procs, maintenant, o)}`;
}

/**
 * Le battement du veilleur d'un run --fond (env CADENCE_RUN_ID, posé par detacher) : une ligne au départ, puis une toutes les 10 min
 * (CADENCE_RUN_BATTEMENT_MS pour les tests). `memoire` : ce qu'il a lu des transcriptions, gardé d'un battement à l'autre. La minuterie ne retient pas le veilleur : il finit avec le run. Rend la minuterie, ou null hors d'un run --fond.
 */
export function battre(cwd, env, out, memoire = new Map()) {
  delete env.CADENCE_RUN_VEILLEUR_BAT; // une marque héritée (veilleur lancé depuis un run --fond) n'est pas la sienne : sans battement, son run n'en porte aucune
  if (!env.CADENCE_RUN_ID || !env.CADENCE_RUN_JOURNAL) return null;
  env.CADENCE_RUN_VEILLEUR_BAT = String(process.pid); // passé au run par veiller : --liste sait que ce run a un veilleur qui bat (noteSilence)
  const ms = Number(env.CADENCE_RUN_BATTEMENT_MS) > 0 ? Number(env.CADENCE_RUN_BATTEMENT_MS) : BATTEMENT_MS;
  const racine = gitLire(cwd, ['rev-parse', '--show-toplevel']) ?? cwd, fichier = join(dirname(racine), '.cadence-run', `${basename(racine)}-${env.CADENCE_RUN_ID}.json`);
  out(`battement (${horodatageZone()}) : veilleur ${process.pid} démarré ; un battement toutes les ${duree(ms)} (dernier commit, commande en cours, sinon sous-agent ou dernier geste)`);
  const t = setInterval(() => {
    const procs = processusAges(), pidRun = procs?.find((x) => x.ppid === process.pid)?.pid;
    try { out(ligneBattement(fichier, pidRun, { procs, env, memoire })); } catch (x) { out(`battement (${horodatageZone()}) : non calculé (${x.message})`); }
  }, ms);
  t.unref();
  return t;
}

/** La variable `nom` est-elle dans l'environnement du processus `pid` ? null quand /proc ne le dit pas. */
function aDansEnv(pid, nom) {
  try { return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').some((v) => v.startsWith(`${nom}=`)); } catch { return null; }
}
/** Le processus `pid` est-il un run --fond (CADENCE_RUN_JOURNAL) ? */
const estDuFond = (pid) => aDansEnv(pid, 'CADENCE_RUN_JOURNAL');
/** Son veilleur bat-il (CADENCE_RUN_VEILLEUR_BAT, posé par battre) ? Un run lancé avant une mise à jour de cadence a un veilleur muet par construction. */
const veilleurBat = (pid) => aDansEnv(pid, 'CADENCE_RUN_VEILLEUR_BAT');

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

/**
 * Le run de verrou `occupant` est-il à signaler : en cours, avec un journal, ni repris au premier plan, ni tenu par un veilleur d'une version sans battement
 * (son silence ne dit rien) ? Quand /proc ne dit rien (null), le journal fait foi.
 * Sans porteur vivant du verrou (le run a fini entre la lecture de son état et celle de son verrou), rien : il n'est plus « vivant et muet ».
 */
const aSurveiller = (e, vu, occupant, estFond, bat) => vu === 'en-cours' && Boolean(e.journal) && Boolean(occupant?.pid)
  && estFond(occupant.pid) !== false && bat(occupant.pid) !== false;

/**
 * La note ⚠ de --liste : un run --fond vivant (`vu` en-cours, `occupant` : le porteur vivant de son verrou) dont ni le journal (battement) ni la branche
 * (commit du run) n'ont bougé depuis 30 min ; '' sinon. Un run repris au premier plan garde le journal de son lancement --fond mais n'a plus de veilleur :
 * son processus (sans CADENCE_RUN_JOURNAL) n'est pas signalé. Le départ du run (debut) compte comme un signe : un run lancé il y a 5 min n'est pas muet.
 */
export function noteSilence(e, vu, occupant, o = {}) {
  if (!aSurveiller(e, vu, occupant, o.estDuFond ?? estDuFond, o.veilleurBat ?? veilleurBat)) return '';
  const maintenant = o.maintenant ?? Date.now(), seuilMin = o.seuilMin ?? SILENCE_MIN, texte = lireJournal(e.journal);
  const b = texte === null ? null : dernierBattement(texte), c = dernierCommit(e, o.git), dernier = dernierSigne(b, c, Date.parse(e.debut));
  if (dernier !== null && maintenant - dernier < seuilMin * 60_000) return '';
  const muet = dernier === null ? 'depuis un temps inconnu' : `depuis ${duree(maintenant - dernier)}`;
  return `⚠ ni battement ni commit ${muet} (seuil ${seuilMin} min ; ${texteBattement(b, texte, maintenant)} ; ${texteCommit(c, maintenant)}) : `
    + `veilleur mort ou figé, ou journal non écrit ? lire ${e.journal}`;
}
