#!/usr/bin/env node
// L897 : hook PreToolUse des sessions de cadence run (posé par le socle, v2/src/socle.ts) et lecture, pour `cadence run --liste`, d'une session tuée par
// sa propre commande. Vécu blue-fleet L7 le 26-11 à 15 h 08 : « Error: Exit code 137 / killed <pid de l'enveloppe> » — un `pkill -f <motif>` lu dans
// la ligne de commande de l'enveloppe de la session (claude -p <brief>, qui porte tout le texte du brief) l'a tuée ; run en echec, travail non commité
// gardé. L898 (absorbé) : `systemd-analyze --user verify` a recréé /run/user/1000/systemd/private et cassé le bus du gestionnaire utilisateur de l'hôte.
// Refusé, dans chaque commande simple d'une ligne Bash (après env, nohup, timeout, xargs… ; `bash -c "<texte>"` est lu aussi) :
//   - par motif : pkill, killall, killall5, et kill nourri par pgrep, pidof ou ps dans la même partie de la ligne (`kill $(pgrep -f x)`,
//     `pgrep x | xargs kill`, `ps aux | grep x | awk '{print $2}' | xargs kill`) ;
//   - par groupe : kill vers 0, -1, un groupe -<pgid> ou -$PGID (le groupe de la session, ou tous les processus de l'utilisateur), ou $PPID (la session) ;
//   - sur l'hôte : sudo, doas, su, pkexec, run0, systemctl ou loginctl qui change un état (start, enable, daemon-reload, kill-user…), systemd-run,
//     systemd-analyze --user ou verify, crontab hors -l, shutdown, reboot, poweroff, halt, telinit.
// kill <pid>, kill $!, kill %1, kill $(lsof -ti :<port>), kill $(cat x.pid) passent : ils visent un processus connu. Une variable, un script écrit dans un
// fichier puis lancé ne sont pas lus : garde contre l'accident, pas une frontière. Une entrée illisible est refusée (L1286).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandesSimples } from './appels-reels-bash.mjs';

const PAR_MOTIF = new Set(['pkill', 'killall', 'killall5']);
const HOTE = new Set(['sudo', 'doas', 'su', 'pkexec', 'run0', 'shutdown', 'reboot', 'poweroff', 'halt', 'telinit', 'systemd-run']);
/** Ce qui nourrit un kill par motif : la liste de processus lue par nom ou ligne de commande (`ps aux | grep x | awk … | xargs kill`, comme pgrep -f). */
const NOURRICES = new Set(['pgrep', 'pidof', 'ps']);
const LOGINCTL_LECTURE = new Set(['list-sessions', 'session-status', 'show-session', 'list-users', 'user-status', 'show-user', 'list-seats', 'seat-status',
  'show-seat', 'help']);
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
  else if (/^-(\d+|[A-Z][A-Z0-9+-]*)$/.test(args[i] ?? '') || (/^-\$/.test(args[i] ?? '') && args.length > 1)) i++; // `kill -$SIG <pid>` : un signal
  if (args[i] === '--') i++;
  return args.slice(i);
}

/** Les commandes qui changent l'hôte sauf sous un verbe de lecture : le verbe est leur premier argument hors option. */
const PAR_VERBE = { systemctl: SYSTEMCTL_LECTURE, loginctl: LOGINCTL_LECTURE };

/** Un kill refusé : vers 0, -1, -<pgid>, -$PGID, -$(…) ou $PPID (le parent du shell de l'outil Bash, la session elle-même), ou nourri par motif. */
function refusKill(args, nourri) {
  if (ciblesKill(args).some((c) => c === '0' || /^-(\d+|\$)/.test(c) || /^\$\{?PPID\}?$/.test(c))) return 'groupe';
  return nourri ? 'motif' : null;
}

/** Pourquoi une commande simple est refusée, ou null. */
function refusSimple(m, nourri) {
  const nom = nomDe(m), args = m.slice(1);
  if (PAR_MOTIF.has(nom)) return 'motif';
  if (nom === 'kill') return refusKill(args, nourri);
  if (HOTE.has(nom)) return 'hote';
  if (PAR_VERBE[nom]) { const verbe = args.find((a) => !a.startsWith('-')); return verbe && !PAR_VERBE[nom].has(verbe) ? 'hote' : null; }
  if (nom === 'systemd-analyze' && (args.includes('--user') || args.includes('verify'))) return 'hote';
  return nom === 'crontab' && !args.includes('-l') ? 'hote' : null;
}

/** La longueur du séparateur de commandes en `i` (`;`, saut de ligne, `&&`, `||`, `&` hors redirection), 0 sinon. */
function separateur(texte, i) {
  const c = texte[i], suivant = texte[i + 1];
  if (c === ';' || c === '\n') return 1;
  if (c === '|') return suivant === '|' ? 2 : 0;
  if (c !== '&' || '<>'.includes(texte[i - 1] ?? '') || suivant === '>') return 0;
  return suivant === '&' ? 2 : 1;
}

/** L'indice après le texte cité ou échappé qui commence en `i`, ou `i` quand il n'y en a pas. */
function apresCite(texte, i) {
  const c = texte[i];
  if (c === '\\') return i + 2;
  if (c !== "'" && c !== '"' && c !== '`') return i;
  let j = i + 1;
  while (j < texte.length && texte[j] !== c) j += texte[j] === '\\' && c !== "'" ? 2 : 1;
  return j + 1;
}

/**
 * Les parties d'une ligne Bash séparées par `;`, `&&`, `||`, `&` ou un saut de ligne hors guillemets et parenthèses : un kill n'est nourri que par
 * une liste de processus de sa partie (`pgrep x | xargs kill`, `kill $(pgrep x)`), pas par un `pgrep` lu avant (`pgrep -fa vite; kill 1234`).
 * Une ligne à heredoc reste entière.
 */
function parties(texte) {
  if (/<<(?!<)/.test(texte)) return [texte];
  const out = [];
  let debut = 0, prof = 0, i = 0;
  while (i < texte.length) {
    const j = apresCite(texte, i);
    if (j !== i) { i = j; continue; }
    prof = Math.max(0, prof + ({ '(': 1, ')': -1 }[texte[i]] ?? 0));
    const sep = prof === 0 ? separateur(texte, i) : 0;
    if (sep) { out.push(texte.slice(debut, i)); debut = i + sep; }
    i += sep || 1;
  }
  out.push(texte.slice(debut));
  return out.filter((p) => p.trim());
}

/** Les commandes lancées par une ligne, celles de ses `bash -c "<texte>"` comprises (trois niveaux). */
function lanceesDe(texte, profondeur = 0) {
  const m = commandesSimples(String(texte)).map(lancee);
  return m.flatMap((c) => {
    const shell = ['bash', 'sh', 'dash', 'zsh'].includes(nomDe(c)) ? c.indexOf('-c') : -1;
    return shell > 0 && profondeur < 3 ? [c, ...lanceesDe(c[shell + 1] ?? '', profondeur + 1)] : [c];
  });
}

/** La première commande refusée d'une ligne Bash : { commande, raison: 'motif' | 'groupe' | 'hote' }, ou null. */
export function commandeRefusee(texte) {
  try {
    for (const partie of parties(String(texte))) {
      const lancees = lanceesDe(partie), nourri = lancees.some((m) => NOURRICES.has(nomDe(m)));
      for (const m of lancees) {
        const raison = refusSimple(m, nourri);
        if (raison) return { commande: m.join(' '), raison };
      }
    }
  } catch { return null; }
  return null;
}

const POURQUOI = {
  motif: 'un processus choisi par son nom ou un motif (pkill, killall, pgrep|pidof|ps → kill) peut être la session elle-même : la ligne de commande de son '
    + 'enveloppe porte tout le brief, et cadence run comme claude tournent sous node — le 26-11, un pkill -f a tué sa propre session (code 137, run en echec)',
  groupe: 'kill vers 0, -1, un groupe -<pgid> ou $PPID touche le groupe de la session, son parent, ou tous les processus de l\'utilisateur, et tue la session',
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

/** Les appels d'outil d'une ligne de flux ou de transcription (message d'assistant), hors ceux qu'un flux stream-json attribue à un sous-agent. */
export const appelsOutil = (e) => (e?.type === 'assistant' && !e.parent_tool_use_id && Array.isArray(e.message?.content) ? e.message.content : [])
  .filter((x) => x?.type === 'tool_use');

/** La dernière commande Bash d'un flux stream-json de session, hors sous-agents (un sous-agent ne tue pas la session par sa dernière commande vue ici). */
function derniereCommande(flux) {
  let derniere = null;
  for (const ligne of String(flux).split('\n').filter((l) => l.includes('"tool_use"'))) {
    let e; try { e = JSON.parse(ligne); } catch { continue; }
    for (const b of appelsOutil(e).filter((x) => x.name === 'Bash')) derniere = String(b.input?.command ?? '');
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
  try { entree = JSON.parse(readFileSync(0, 'utf8')); } catch (e) { process.stderr.write(`Refusé (L1286) : la garde ${import.meta.filename} n'a pas pu lire l'appel (${e.message}) ; relance le même appel.\n`); return 2; }
  const r = entree?.tool_name === 'Bash' ? commandeRefusee(entree.tool_input?.command ?? '') : null;
  if (!r) return 0;
  process.stderr.write(messageRefus(r, entree.tool_input.command));
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = hook();
