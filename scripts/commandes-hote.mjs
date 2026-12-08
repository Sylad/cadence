#!/usr/bin/env node
// L897 : hook PreToolUse des sessions de cadence run (posé par le socle, v2/src/socle.ts) et lecture, pour `cadence run --liste`, d'une session tuée par
// sa propre commande. Vécu blue-fleet L7 le 26-11 à 15 h 08 : « Error: Exit code 137 / killed <pid de l'enveloppe> » — un `pkill -f <motif>` lu dans
// la ligne de commande de l'enveloppe de la session (claude -p <brief>, qui porte tout le texte du brief) l'a tuée ; run en echec, travail non commité
// gardé. L898 (absorbé) : `systemd-analyze --user verify` a recréé /run/user/1000/systemd/private et cassé le bus du gestionnaire utilisateur de l'hôte.
// Refusé, dans chaque commande simple d'une ligne Bash (après env, nohup, timeout, xargs… ; `bash -c "<texte>"` est lu aussi) :
//   - par motif : pkill, killall, killall5, et kill nourri par pgrep ou pidof (`kill $(pgrep -f x)`, `pgrep x | xargs kill`) ;
//   - par groupe : kill vers 0, -1 ou un groupe -<pgid> (le groupe de la session, ou tous les processus de l'utilisateur) ;
//   - sur l'hôte : sudo, doas, su, pkexec, run0, systemctl qui change un état (start, enable, daemon-reload…), systemd-analyze --user ou verify,
//     shutdown, reboot, poweroff, halt.
// kill <pid>, kill $!, kill %1, kill $(lsof -ti :<port>), kill $(cat x.pid) passent : ils visent un processus connu. Une variable, un script écrit dans un
// fichier puis lancé ne sont pas lus : garde contre l'accident, pas une frontière. Une entrée illisible passe.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandesSimples } from './appels-reels-bash.mjs';

const PAR_MOTIF = new Set(['pkill', 'killall', 'killall5']);
const HOTE = new Set(['sudo', 'doas', 'su', 'pkexec', 'run0', 'shutdown', 'reboot', 'poweroff', 'halt']);
const SYSTEMCTL_LECTURE = new Set(['status', 'show', 'cat', 'help', 'is-active', 'is-enabled', 'is-failed', 'is-system-running', 'list-units', 'list-unit-files',
  'list-sockets', 'list-timers', 'list-jobs', 'list-dependencies', 'list-machines', 'list-automounts', 'list-paths', 'show-environment', 'get-default']);
/** Préfixes qui lancent la commande qui les suit, et le nombre de valeurs que prend chacune de leurs options (les autres n'en prennent aucune). */
const LANCEURS = { env: { '-u': 1, '-C': 1, '-S': 1 }, nohup: {}, nice: { '-n': 1 }, ionice: { '-c': 1, '-n': 1 }, timeout: { '-s': 1, '-k': 1 }, time: {},
  command: {}, exec: {}, setsid: {}, stdbuf: {}, chrt: {}, xargs: { '-I': 1, '-n': 1, '-P': 1, '-L': 1, '-d': 1, '-a': 1, '-E': 1, '-s': 1 }, watch: { '-n': 1, '-d': 0 } };

/** Ce qui suit un préfixe lanceur (ses options, et la durée de timeout ou la priorité de chrt), ou null quand `m` n'en commence pas par un. */
function apresLanceur(m) {
  const nom = m[0]?.split('/').pop() ?? '', opts = LANCEURS[nom];
  if (!opts) return null;
  let i = 1;
  while (i < m.length && (m[i].startsWith('-') || (nom === 'env' && m[i].includes('=')))) i += 1 + (opts[m[i]] ?? 0);
  return m.slice(i + (['timeout', 'chrt'].includes(nom) ? 1 : 0));
}

/** La commande lancée par une commande simple : préfixes et affectations retirés. */
function lancee(mots) {
  let m = mots.slice(), suite;
  do {
    while (m.length && /^[A-Za-z_]\w*=/.test(m[0])) m = m.slice(1);
    suite = apresLanceur(m);
    if (suite) m = suite;
  } while (suite);
  return m;
}
const nomDe = (m) => m[0]?.split('/').pop() ?? '';

/** Les cibles d'un kill : ce qui suit le signal (`-9`, `-KILL`, `-s KILL`, `-n 9`, `--signal KILL`) et `--`. */
function ciblesKill(args) {
  let i = 0;
  if (args[i] === '-s' || args[i] === '-n' || args[i] === '--signal') i += 2;
  else if (args[i] === '-l' || args[i] === '-L') return [];
  else if (/^-(\d+|[A-Z][A-Z0-9+-]*)$/.test(args[i] ?? '')) i++;
  if (args[i] === '--') i++;
  return args.slice(i);
}

/** Pourquoi une commande simple est refusée, ou null. */
function refusSimple(m, nourri) {
  const nom = nomDe(m), args = m.slice(1);
  if (PAR_MOTIF.has(nom)) return 'motif';
  if (nom === 'kill') {
    if (ciblesKill(args).some((c) => c === '0' || /^-\d+$/.test(c))) return 'groupe';
    if (nourri) return 'motif';
  }
  if (HOTE.has(nom)) return 'hote';
  if (nom === 'systemctl') { const verbe = args.find((a) => !a.startsWith('-')); return verbe && !SYSTEMCTL_LECTURE.has(verbe) ? 'hote' : null; }
  if (nom === 'systemd-analyze' && (args.includes('--user') || args.includes('verify'))) return 'hote';
  return null;
}

/** La première commande refusée d'une ligne Bash : { commande, raison: 'motif' | 'groupe' | 'hote' }, ou null. */
export function commandeRefusee(texte, profondeur = 0) {
  let cs = [];
  try { cs = commandesSimples(String(texte)); } catch { return null; }
  const lancees = cs.map(lancee), nourri = lancees.some((m) => ['pgrep', 'pidof'].includes(nomDe(m)));
  for (const m of lancees) {
    const raison = refusSimple(m, nourri);
    if (raison) return { commande: m.join(' '), raison };
    const shell = ['bash', 'sh', 'dash', 'zsh'].includes(nomDe(m)) ? m.indexOf('-c') : -1;
    const dedans = shell > 0 && profondeur < 3 ? commandeRefusee(m[shell + 1] ?? '', profondeur + 1) : null;
    if (dedans) return dedans;
  }
  return null;
}

const POURQUOI = {
  motif: 'un processus choisi par son nom ou un motif (pkill, killall, pgrep|pidof → kill) peut être la session elle-même : la ligne de commande de son '
    + 'enveloppe porte tout le brief, et cadence run comme claude tournent sous node — le 26-11, un pkill -f a tué sa propre session (code 137, run en echec)',
  groupe: 'kill vers 0, -1 ou un groupe -<pgid> touche le groupe de la session, ou tous les processus de l\'utilisateur, et tue la session',
  hote: 'cette commande change l\'état de la machine hôte hors du worktree (le 26-11, systemd-analyze --user verify a cassé le bus systemd de '
    + 'l\'utilisateur : services de l\'hôte non pilotables) ; la session n\'y touche pas',
};
const AU_LIEU = {
  motif: 'Arrête le processus par son pid : celui que tu as lancé (`cmd & pid=$!` puis `kill $pid`), celui d\'un port (`kill $(lsof -ti :<port>)`), ou un fichier pid.',
  groupe: 'Arrête le processus par son pid (`kill <pid>`, `kill $!`).',
  hote: 'Si le lot en a vraiment besoin, écris la commande à lancer dans ton rapport : le lead la jouera.',
};
/** Le message de refus du hook ; `texte` : la ligne Bash (une substitution n'est pas dans la commande simple refusée). */
export const messageRefus = (r, texte = r.commande) =>
  `Refusé par cadence run (L897) : \`${r.commande.includes('$()') ? String(texte).trim().split('\n')[0].slice(0, 160) : r.commande}\` — ${POURQUOI[r.raison]}. ${AU_LIEU[r.raison]}\n`;

/** La dernière commande Bash d'un flux stream-json de session, hors sous-agents (un sous-agent ne tue pas la session par sa dernière commande vue ici). */
function derniereCommande(flux) {
  let derniere = null;
  for (const ligne of String(flux).split('\n').filter((l) => l.includes('"tool_use"'))) {
    let e; try { e = JSON.parse(ligne); } catch { continue; }
    const blocs = e?.type === 'assistant' && !e.parent_tool_use_id && Array.isArray(e.message?.content) ? e.message.content : [];
    for (const b of blocs.filter((x) => x?.type === 'tool_use' && x.name === 'Bash')) derniere = String(b.input?.command ?? '');
  }
  return derniere;
}

/**
 * Pour --liste : la dernière commande Bash d'un flux stream-json de session, quand c'est elle qui l'a tuée — une commande refusée par motif ou par groupe
 * (passée sans le hook : un script, une ancienne session), ou toute commande pkill/killall/kill ; null sinon. À lire seulement pour une session arrêtée
 * avant son result : la dernière commande d'une session finie ne l'a pas tuée.
 */
export function commandeTueuse(flux) {
  const derniere = derniereCommande(flux);
  if (!derniere) return null;
  const r = commandeRefusee(derniere);
  let noms = [];
  try { noms = commandesSimples(derniere).map((m) => nomDe(lancee(m))); } catch { /* illisible : la règle seule */ }
  return (r && r.raison !== 'hote') || noms.some((n) => n === 'kill' || PAR_MOTIF.has(n)) ? derniere.trim().split('\n')[0].slice(0, 160) : null;
}

/** cadence run (v2/src/run/run.ts), à la fin de chaque session : `tuee_par` posé quand elle s'est arrêtée avant son result (`arretee`) sur sa propre
 * commande, retiré sinon ; `dire` reçoit la cause pour le journal. */
export function noterTueuse(e, arretee, flux, dire) {
  e.tuee_par = (arretee && commandeTueuse(flux)) || undefined;
  if (e.tuee_par) dire(`la session s'est arrêtée sur sa propre commande (L897) : ${e.tuee_par}`);
}

/** La note de --liste d'un run en echec dont la session s'est tuée elle-même, avec la reprise ; '' sinon. */
export const noteTueuse = (e, vu) => (e.tuee_par && vu === 'echec' ? `session tuée par sa propre commande (L897) : ${e.tuee_par} — reprendre : cadence run --reponse ${e.id} "reprends"` : '');

function hook() {
  let entree;
  try { entree = JSON.parse(readFileSync(0, 'utf8')); } catch { return 0; }
  const r = entree?.tool_name === 'Bash' ? commandeRefusee(entree.tool_input?.command ?? '') : null;
  if (!r) return 0;
  process.stderr.write(messageRefus(r, entree.tool_input.command));
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = hook();
