// Relevé des appels réels de cadence et de raf dans les journaux des sessions Claude Code (L1032, sous-lot a du nettoyage L1029, §2.3 et §3.2 a).
// Usage : node scripts/appels-reels.mjs [<dossier projects>…] [--json]
// Sans dossier : $CLAUDE_CONFIG_DIR/projects, sinon ~/.claude/projects. Un dossier par compte (perso, pro) : une colonne chacun.
//
// RÈGLE DE CONCEPTION : dans le doute, le relevé COMPTE. Un surcompte est sans risque ; un faux zéro ferait retirer une commande utilisée.
//
// Lit chaque <dossier>/<projet>/*.jsonl (sous-agents compris) et garde le champ `command` de chaque tool_use (Bash, Monitor, tout outil qui
// en porte un ; revue r4), lu comme bash le lit
// (scripts/appels-reels-bash.mjs) : aucune branche de && || ni d'un groupe n'est sautée, toute substitution est jouée. Sont comptés :
// - sûr : la commande simple qui lance cadence ou raf, derrière ses mots-clés et ses lanceurs (timeout, xargs, sudo, env, npx, node, time -p,
//   watch, ssh hôte, flock, parallel, eval, find -exec…) ; `cadence raf X` compte à la fois `cadence raf` et `raf X` ;
// - dans le doute : toute chaîne de commande lisible passée à une commande qui n'est pas connue pour ne prendre que du texte (bash -c '…',
//   ssh hôte '…', su -c, tmux…), le corps d'un heredoc ou d'un <<< donné à une telle commande, la valeur d'une variable, une commande lancée par
//   une variable ($CADENCE run, RAF=… ; $RAF add), un mot cadence ou raf après un lanceur inconnu (docker exec c raf now), le CLI lancé par son
//   fichier (node dist/cli.js). Hors d'un script de shell, le doute ne compte que les commandes documentées.
// Chaque appel est rapporté à sa commande documentée (scripts/golden-master-cas.mjs). Lecture seule.
// FILET TEXTUEL (revue r3) : la lecture bash ne suit pas toute la grammaire (option avant la commande, fonction, `$(which raf) now`, variable
// réaffectée…). Une commande documentée sans appel analysé n'est « jamais appelée » que si AUCUNE commande Bash du journal qui contient `raf` ou
// `cadence` (mot entier) ne contient aussi le dernier mot de sa sous-commande (`export`, `now`, `pre-push`) en mot entier ; sinon elle est comptée,
// « textuel » dans la colonne `appel` (« analysé » : vue par la lecture bash).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandesSimples, substitutionsDe } from './appels-reels-bash.mjs';
import { COMMANDES_DOCUMENTEES } from './golden-master-cas.mjs';

export { commandesSimples };

const DOCUMENTEES = new Set(COMMANDES_DOCUMENTEES);
const LANCEUR = /^(?:\S*\/)?(?:@sylad\/)?(cadence|raf)(?:\.js|@[\w.-]+)?$/;
/** Le CLI lancé par son fichier, sans le mot cadence (`node dist/cli.js`, `vite-node src/cli.ts`) : cadence, dans le doute. */
const FICHIER_CLI = /(?:^|\/)(?:dist\/cli\.js|src\/cli\.ts)$/;

/** Mots-clés qui précèdent la commande lancée. */
const MOTS_CLES = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', '{', 'builtin', 'coproc', 'eval']);
/** Une commande composée dont le premier mot ne lance rien (`for x in …`, `case`) : ses commandes sont ailleurs. */
const SANS_COMMANDE = new Set(['for', 'case', 'select', 'function', 'fi', 'done', 'esac', '}', 'in']);
/** Les lanceurs : leurs options qui prennent une valeur dans le mot suivant ; après les options, la commande lancée. */
const LANCEURS = {
  env: ['-u', '--unset', '-C', '--chdir'],
  sudo: ['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-T', '-U', '--user', '--group', '--chdir', '--prompt'],
  doas: ['-u', '-C'],
  timeout: ['-k', '-s', '--kill-after', '--signal'],
  xargs: ['-a', '-d', '-E', '-I', '-L', '-n', '-P', '-s', '--arg-file', '--delimiter', '--max-args', '--max-procs', '--max-lines', '--max-chars'],
  nice: ['-n', '--adjustment'],
  ionice: ['-c', '-n', '-p'],
  stdbuf: ['-i', '-o', '-e'],
  npx: ['-p', '--package', '-c', '--call'],
  node: ['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--env-file', '--input-type', '-e', '--eval', '-p', '--print'],
  time: ['-f', '--format', '-o', '--output'],
  watch: ['-n', '--interval', '-q', '--equexit'],
  ssh: ['-B', '-b', '-c', '-D', '-E', '-e', '-F', '-I', '-i', '-J', '-L', '-l', '-m', '-O', '-o', '-p', '-Q', '-R', '-S', '-W', '-w'],
  flock: ['-w', '--timeout', '-E', '--conflict-exit-code'],
  parallel: ['-j', '--jobs', '-N', '-n', '-a', '--arg-file', '-S', '--sshlogin', '--delay', '--timeout', '--colsep', '-I', '--retries', '--joblog', '--results'],
  exec: ['-a'],
  command: [],
  nohup: [],
  setsid: [],
};
/** Les mots qui suivent les options d'un lanceur sans être la commande : la durée de timeout, l'hôte de ssh, le verrou de flock. */
const POSITIONNELS = { timeout: 1, ssh: 1, flock: 1 };
const GESTIONNAIRES = ['npm', 'pnpm', 'yarn'];
const SHELLS = ['bash', 'sh', 'zsh', 'dash'];
/** Les actions de find qui lancent une commande. */
const EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
/**
 * Les commandes connues pour ne prendre que du texte : leurs arguments et leurs heredocs ne sont pas lus comme des commandes (un message de commit,
 * un motif de grep, du code JavaScript ou Python). Une commande absente de cette liste est lue : un oubli surcompte, il ne fait pas de faux zéro.
 */
const TEXTE = new Set([
  'git', 'gh', 'echo', 'printf', 'cat', 'tee', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'sed', 'awk', 'jq', 'test', '[', '[[', 'read', 'curl',
  'pgrep', 'pkill', 'ps', 'python', 'python3', 'vitest', 'jest',
]);
const AFFECTATION = /^([A-Za-z_]\w*)=/;
const DECLARATIONS = new Set(['export', 'local', 'declare', 'readonly', 'typeset']);
/** Un mot qui n'est qu'une variable : `$X`, `${X}`. */
const VARIABLE = /^\$\{?([A-Za-z_]\w*)\}?$/;
/** L'option qui donne sa commande à un lanceur en une chaîne : `-c`, `-lc`, `--command`. */
const OPTION_COMMANDE = /^(?:-[A-Za-z]*c|--command)$/;

/** Un mot qui en contient plusieurs pour bash (espace, tabulation, saut de ligne) : une chaîne de commande lisible. Relu, il se découpe : la lecture finit. */
const SEPARE = /[ \t\n]/;

const nomDe = (mot) => mot.slice(mot.lastIndexOf('/') + 1);
const documentees = (commandes) => commandes.filter((c) => DOCUMENTEES.has(c));

/** L'indice du premier mot après `mots[k]` (lanceur `base`) : ses options, ses mots positionnels, les affectations de env. */
function apresLanceur(mots, k, base) {
  let j = k + 1;
  while (mots[j]?.startsWith('-') && mots[j] !== '-') {
    const o = mots[j++];
    if (o === '--') break;
    if (!o.includes('=') && (LANCEURS[base] ?? []).includes(o)) j++;
  }
  j += POSITIONNELS[base] ?? 0;
  while (base === 'env' && AFFECTATION.test(mots[j] ?? '')) j++;
  return j;
}

/** Le préfixe en `mots[k]` : l'indice du mot suivant, les commandes lancées par `find -exec` (tableau), ou null si `mots[k]` est la commande lancée. */
function prefixe(mots, k) {
  const m = mots[k];
  const base = nomDe(m);
  if (AFFECTATION.test(m) || MOTS_CLES.has(m)) return k + 1;
  if (base === 'find') return mots.flatMap((o, j) => (j > k && EXEC.has(o) ? lancees(mots.slice(j + 1)) : []));
  if (base === 'command' && /^-[vV]/.test(mots[k + 1] ?? '')) return [];
  if (Object.hasOwn(LANCEURS, base)) return apresLanceur(mots, k, base);
  if (GESTIONNAIRES.includes(base) && ['exec', 'dlx', 'x'].includes(mots[k + 1])) return apresLanceur(mots, k + 1, base);
  return null;
}

/** L'outil que lance un mot : cadence ou raf par son nom (chemin, .js, @version), ou, dans le doute seulement, le CLI par son fichier. */
function outilDe(mot, doute) {
  return LANCEUR.exec(mot)?.[1] ?? (doute && FICHIER_CLI.test(mot) ? 'cadence' : null);
}

/** « raf add », « cadence lead tour » (sous-commande documentée seulement), « cadence --version », ou l'outil seul. */
function nommer(outil, [cmd, sous]) {
  if (!cmd) return outil;
  if (cmd.startsWith('-')) return `${outil} ${cmd}`;
  return sous && DOCUMENTEES.has(`${outil} ${cmd} ${sous}`) ? `${outil} ${cmd} ${sous}` : `${outil} ${cmd}`;
}

/** Les commandes de mots qui commencent par le lanceur : une, ou deux pour l'alias `cadence raf X` (« cadence raf » et « raf X »), ou aucune. */
function commandeDeMots(mots, doute = false) {
  const outil = outilDe(mots[0] ?? '', doute);
  if (!outil) return [];
  if (outil === 'cadence' && mots[1] === 'raf') return ['cadence raf', nommer('raf', mots.slice(2))];
  return [nommer(outil, mots.slice(1))];
}

/**
 * Dans le doute, ce qu'une commande qui n'est ni cadence ni raf peut lancer : chaque argument qui se lit comme une chaîne de commande (il contient
 * une espace, ou suit `-c`), et le premier mot cadence ou raf parmi ses arguments (lanceur inconnu). Hors d'un shell, seules les commandes
 * documentées sont gardées : `cd cadence`, `ls bin/raf.js` ne comptent rien.
 */
function douteuses(mots) {
  const shell = SHELLS.includes(nomDe(mots[0]));
  const chaines = mots.flatMap((m, j) => (SEPARE.test(m) || OPTION_COMMANDE.test(mots[j - 1] ?? '') ? commandesDe(m) : []));
  const nue = mots.map((_, j) => documentees(commandeDeMots(mots.slice(j), true))).find((c) => c.length > 0) ?? [];
  return [...(shell ? chaines : documentees(chaines)), ...nue];
}

/** Les heredocs et `<<<` d'une commande : un script quand elle peut le lancer, sinon du texte dont bash ne joue que les substitutions. */
function entreesLancees(mots, script) {
  return (mots.entrees ?? []).flatMap((e) => {
    if (script) return commandesDe(e.texte);
    return e.cite ? [] : substitutionsDe(e.texte).flatMap(lancees);
  });
}

/** Les commandes cadence/raf que lance une commande simple : sûres (elle est cadence ou raf, derrière ses préfixes), puis celles du doute. */
function lancees(mots) {
  const doute = [];
  let k = 0;
  for (;;) {
    const m = mots[k];
    // Plus de mot : rien n'est lancé ici, sauf un lanceur resté sans commande (`ssh hôte <<EOF`), qui lance ses entrées ; node y lit du JavaScript.
    if (m === undefined || SANS_COMMANDE.has(m)) return [...doute, ...entreesLancees(mots, m === undefined && k > 0 && !mots.some((o) => nomDe(o) === 'node'))];
    if (AFFECTATION.test(m) && SEPARE.test(m)) doute.push(...documentees(commandesDe(m.slice(m.indexOf('=') + 1))));
    const suite = prefixe(mots, k);
    if (Array.isArray(suite)) return [...doute, ...suite];
    if (suite === null) break;
    k = suite;
  }
  const reste = mots.slice(k);
  const sures = commandeDeMots(reste);
  const texte = sures.length > 0 || TEXTE.has(nomDe(reste[0]));
  return [...doute, ...entreesLancees(mots, !texte), ...sures, ...(texte ? [] : douteuses(reste))];
}

/** Une variable seule devient sa valeur, affectée plus tôt dans le même texte, sinon l'outil que son nom dit (`$CADENCE`, `$RAF_BIN`). */
function valeurDe(mot, vars) {
  const nom = VARIABLE.exec(mot)?.[1];
  if (!nom) return [mot];
  const valeur = vars.get(nom);
  if (valeur !== undefined && !valeur.includes('$')) return valeur.split(/\s+/).filter(Boolean);
  if (/cadence/i.test(nom)) return ['cadence'];
  return [/(?:^|_)raf(?:_|$)/i.test(nom) ? 'raf' : mot];
}

/** Les mots d'une commande, variables seules remplacées ; note dans `vars` les affectations qui la précèdent (`X=…`, `export X=…`). */
function developper(mots, vars) {
  for (let j = DECLARATIONS.has(mots[0]) ? 1 : 0; AFFECTATION.test(mots[j] ?? ''); j++) vars.set(AFFECTATION.exec(mots[j])[1], mots[j].slice(mots[j].indexOf('=') + 1));
  const developpes = mots.flatMap((m) => valeurDe(m, vars));
  if (mots.entrees) developpes.entrees = mots.entrees;
  return developpes;
}

/** La première commande cadence/raf qu'un texte bash lance (« raf add », « cadence lead tour »), ou null. */
export function commandeDe(segment) {
  return commandesDe(segment)[0] ?? null;
}

/** Les commandes cadence/raf qu'un texte bash lance ou, dans le doute, peut lancer, dans l'ordre du texte. */
export function commandesDe(commande) {
  const vars = new Map();
  return commandesSimples(commande).flatMap((mots) => lancees(developper(mots, vars)));
}

/**
 * Les commandes d'une ligne de journal : le champ `command` de chaque tool_use, quel que soit l'outil (Bash, Monitor, un outil MCP qui lance une
 * commande ; revue r4 : 78 `cadence orchestrate` passaient par Monitor) : { texte, date, session }. Un tool_use sans ce champ ne compte rien.
 */
function commandesDeLigne(ligne) {
  let j;
  try {
    j = JSON.parse(ligne);
  } catch {
    return [];
  }
  const contenu = j?.message?.content;
  if (!Array.isArray(contenu)) return [];
  return contenu
    .filter((c) => c?.type === 'tool_use' && typeof c.input?.command === 'string')
    .map((c) => ({ texte: c.input.command, date: j.timestamp ?? '', session: j.sessionId ?? '' }));
}

/** Un mot entier : ni lettre, ni chiffre, ni `_` collé avant ou après (`raf` dans `bin/raf.js`, pas dans `rafale` ; `export` pas dans `exporter`). */
const motEntier = (mot) => new RegExp(`(?<![\\p{L}\\p{N}_])${mot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'u');
const OUTIL_CITE = new RegExp(`${motEntier('raf').source}|${motEntier('cadence').source}`, 'u');

/** Filet textuel : une commande Bash qui contient `raf` ou `cadence` en mot entier et le dernier mot de `commande` en mot entier. */
export function citeeTextuellement(texte, commande) {
  return OUTIL_CITE.test(texte) && motEntier(commande.split(' ').at(-1)).test(texte);
}

function journaux(dossier) {
  const out = [];
  const parcourir = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) parcourir(p);
      else if (n.endsWith('.jsonl')) out.push(p);
    }
  };
  parcourir(dossier);
  return out;
}

function compter(releve, a, projet) {
  const r = (releve[a.commande] ??= { appels: 0, sessions: new Set(), projets: new Set(), dernier: '' });
  r.appels += 1;
  if (a.session) r.sessions.add(a.session);
  r.projets.add(projet);
  if (a.date > r.dernier) r.dernier = a.date;
}

/** Les commandes Bash des journaux d'un dossier `projects`, chacune avec son projet (celui de la session, pour un sous-agent). */
function commandesBash(dossier) {
  return journaux(dossier).flatMap((f) => {
    const projet = basename(resolve(f, '..', ...(f.includes('/subagents/') ? ['..', '..'] : [])));
    return readFileSync(f, 'utf8').split('\n').flatMap(commandesDeLigne).map((b) => ({ ...b, projet }));
  });
}

/** Le filet textuel : chaque commande documentée sans appel analysé (ni sous-commande appelée), comptée par les commandes Bash qui la citent. */
function filetTextuel(analysees, citants) {
  const textuel = {};
  for (const c of COMMANDES_DOCUMENTEES) {
    if (analysees.some((a) => a === c || a.startsWith(`${c} `))) continue;
    for (const b of citants.filter((x) => citeeTextuellement(x.texte, c))) compter(textuel, { ...b, commande: c }, b.projet);
  }
  return textuel;
}

/**
 * Le relevé d'un dossier `projects` : { commande → { appels, sessions, projets, dernier } } pour chaque appel analysé ; puis, par le filet textuel,
 * chaque commande documentée sans appel analysé (ni sous-commande appelée) que cite une commande Bash du journal, comptée par ces commandes et
 * marquée `textuel: true`.
 */
export function releverDossier(dossier) {
  const releve = {};
  const citants = [];
  for (const b of commandesBash(dossier)) {
    for (const commande of commandesDe(b.texte)) compter(releve, { ...b, commande }, b.projet);
    if (OUTIL_CITE.test(b.texte)) citants.push(b);
  }
  const textuel = filetTextuel(Object.keys(releve), citants);
  const fermer = (r, marque) => Object.entries(r).map(([c, x]) => [c, { ...x, sessions: x.sessions.size, projets: x.projets.size, ...marque }]);
  return Object.fromEntries([...fermer(releve, {}), ...fermer(textuel, { textuel: true })]);
}

/**
 * Le relevé en Markdown : une ligne par commande appelée (total, puis une colonne par dossier ; `appel` : « analysé » si un dossier l'a vue par la
 * lecture bash, sinon « textuel », vue par le seul filet), puis les commandes documentées jamais appelées.
 */
export function rendre(releves) {
  const noms = Object.keys(releves);
  const commandes = [...new Set(noms.flatMap((n) => Object.keys(releves[n])))];
  const total = (c) => noms.reduce((s, n) => s + (releves[n][c]?.appels ?? 0), 0);
  // Les appels analysés d'abord, puis ceux du seul filet textuel : un compte textuel (surcompte assumé) ne passe pas devant un appel vu.
  const textuel = (c) => noms.every((n) => !releves[n][c] || releves[n][c].textuel);
  commandes.sort((a, b) => Number(textuel(a)) - Number(textuel(b)) || total(b) - total(a) || a.localeCompare(b));
  const dernier = (c) => noms.map((n) => releves[n][c]?.dernier ?? '').sort().at(-1).slice(0, 10);
  const lignes = [
    `| Commande | appels | ${noms.map((n) => `\`${n}\``).join(' | ')} | sessions | projets | dernier appel | documentée | appel |`,
    `|---|---|${noms.map(() => '---|').join('')}---|---|---|---|---|`,
    ...commandes.map((c) => {
      const s = (k) => noms.reduce((x, n) => x + (releves[n][c]?.[k] ?? 0), 0);
      return `| \`${c}\` | ${total(c)} | ${noms.map((n) => releves[n][c]?.appels ?? 0).join(' | ')} | ${s('sessions')} | ${s('projets')} | ${dernier(c)} | ${DOCUMENTEES.has(c) ? 'oui' : 'non'} | ${textuel(c) ? 'textuel' : 'analysé'} |`;
    }),
  ];
  // Une commande dont une sous-commande est appelée (`cadence spec` par `cadence spec check`) n'est pas « jamais appelée ».
  const jamais = COMMANDES_DOCUMENTEES.filter((c) => total(c) === 0 && !commandes.some((a) => a.startsWith(`${c} `)));
  return `${lignes.join('\n')}\n\nCommandes documentées jamais appelées (${jamais.length}) : ${jamais.map((c) => `\`${c}\``).join(', ') || 'aucune'}\n`;
}

const DEFAUT = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');

export function main(args, io = { out: console.log, err: console.error }) {
  const json = args.includes('--json');
  const inconnue = args.find((a) => a.startsWith('-') && a !== '--json');
  if (inconnue) {
    io.err(`appels-reels : option inconnue : ${inconnue}\nusage : node scripts/appels-reels.mjs [<dossier projects>…] [--json]`);
    return 2;
  }
  const dossiers = args.filter((a) => a !== '--json');
  const lus = dossiers.length > 0 ? dossiers : [DEFAUT()];
  const absent = lus.find((d) => !existsSync(d));
  if (absent) {
    io.err(`appels-reels : ${absent} introuvable (attendu : le dossier projects d'un compte Claude Code)`);
    return 2;
  }
  const releves = Object.fromEntries(lus.map((d) => [d, releverDossier(d)]));
  io.out(json ? JSON.stringify(releves, null, 2) : rendre(releves));
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
