// L1135 : les outils qu'appellent les commandes de la porte (porte.build, porte.test, l'analyse…), cherchés sur le PATH du run AU LANCEMENT, en quelques
// secondes, au lieu de l'apprendre par une porte rouge après des heures de session (compte pro, 10-12 : run L267 rendu porte-rouge après 3 h 20 et
// 16,52 $ pour mvn absent du PATH). Les commandes sont lues comme bash les lit (mots, guillemets, listes, && ||, tubes, blocs, préfixes env/timeout/nice,
// bash -c) et un nom n'est cherché que si son absence ferait échouer la porte à coup sûr (revue du 16-12 : un faux positif bloque un run pour rien) :
// pas un nom illisible (variable, substitution, motif, case), ni une commande rattrapée (||, if, tube sans pipefail, non dernière sans set -e), ni ce qui
// suit un PATH que la porte pose elle-même (PATH=, export, source, eval, installation). Les scripts que la porte appelle (npm test, bash x.sh) ne sont pas lus.
// Un chemin (./mvnw, bin/x) n'est pas un outil du PATH : il vit dans le dépôt. La recherche est celle de la porte (bash -c, même env, même dossier) ;
// pour un outil absent, un shell de connexion de l'utilisateur dit où il est, d'où la commande qui corrige. JavaScript sans dépendance ;
// sa déclaration est outils-porte.d.mts.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, delimiter, dirname } from 'node:path';
import { ASSIGNATION, Illisible, analyser } from './arbre-shell.mjs';

/** Le temps laissé à chaque appel de shell (recherche sur le PATH du run, puis dans un shell de connexion) : la vérification tient en quelques secondes. */
export const DELAI_OUTILS_MS = 4_000;

// ── ce que l'arbre fait chercher : un outil n'est cherché que si son absence fait échouer la commande (revue du 16-12) ──
// Le contexte `c` d'un nœud : `requis`, son échec fait échouer la ligne ; `faible`, seulement par set -e (une chaîne de plusieurs tubes n'y compte pas) ;
// `joue`, il est joué à coup sûr dans ce shell (un `set -e` y prend effet) ; `st`, les options du shell ({ e, pf }) ; `ign`, set -e y est ignoré.

// une variable qui change la recherche des commandes : posée par la porte, le PATH du run ne dit plus rien (revue du 16-12)
const VARIABLE_DE_RECHERCHE = /^(?:PATH|BASH_ENV|ENV)(?:\+?=|$)/;
const SHELLS = new Set(['bash', 'sh', 'dash']); // zsh lit toujours ~/.zshenv, qui peut poser un PATH : son script n'est pas lu
// préfixes qui lancent la commande qui les suit : leurs options qui prennent un argument, leurs arguments avant la commande (durée de timeout), et
// `arret`, les options après lesquelles la recherche n'est plus celle du run (env -i, command -p) ou aucune commande n'est lancée (command -v)
const PREFIXES = {
  env: { avecArgument: ['-u', '--unset', '-C', '--chdir'], assignations: true, arret: /^(?:-|-i|--ignore-environment|-S.*|--split-string.*|(?:-u|--unset=)(?:PATH|BASH_ENV|ENV))$/ },
  nice: { avecArgument: ['-n', '--adjustment'] },
  timeout: { avecArgument: ['-s', '--signal', '-k', '--kill-after'], positionnels: 1 },
  exec: { avecArgument: ['-a'], arret: /^-[cl]+$/ },
  nohup: {},
  time: {},
  command: { arret: /^-[vVp]+$/ },
};
// builtins après lesquels un nom n'est plus cherché comme au lancement (fichier sourcé, alias, table de hachage, trap qui change le code de sortie…)
const CHANGE_LA_RECHERCHE = new Set(['source', '.', 'eval', 'return', 'trap', 'alias', 'hash', 'shopt', 'enable', 'unset']);
const DECLARE = new Set(['export', 'declare', 'typeset', 'local', 'readonly']);
// la porte installe elle-même un outil avant de l'appeler (pip install tox && tox) : ce qui suit n'est plus cherché sur le PATH du lancement
const GESTIONNAIRES = new Set(['pip', 'pip3', 'pipx', 'uv', 'cargo', 'go', 'gem', 'brew', 'apt', 'apt-get', 'apk', 'dnf', 'yum', 'pacman', 'snap', 'conda', 'mamba',
  'micromamba', 'asdf', 'mise', 'corepack', 'rustup', 'sdk', 'nvm', 'volta', 'fnm']);
const VERBES = new Set(['install', 'add', 'i', 'enable', 'prepare', 'use', 'sync', 'link']);
const GLOBAUX = new Set(['npm', 'pnpm', 'yarn', 'bun']), GLOBAL = new Set(['-g', '--global', 'global', 'link']);

/** Un mot après un préfixe : 'arret' (la recherche n'est plus celle du run, ou rien n'est lancé), sinon le nombre de mots à passer (0 : la commande). */
function optionDuPrefixe(p, args, i, ctx) {
  const a = args[i];
  if (p.assignations && ASSIGNATION.test(a.brut)) return VARIABLE_DE_RECHERCHE.test(a.brut) ? 'arret' : 1;
  if (!a.litteral || p.arret?.test(a.mot)) return 'arret';
  if (!a.mot.startsWith('-')) return 0;
  if (ctx.pathRelatif && /^(?:-C|--chdir)/.test(a.mot)) return 'arret'; // env -C : comme un cd
  if (!p.avecArgument?.includes(a.mot)) return 1;
  return VARIABLE_DE_RECHERCHE.test(args[i + 1]?.mot ?? '') ? 'arret' : 2;
}

/** L'indice de la commande lancée par un préfixe dans `args` (mots après lui), -1 s'il n'en lance aucune lisible ou cherchée comme le run. */
function commandeDuPrefixe(p, args, ctx) {
  const positionnels = p.positionnels ?? 0;
  let i = 0;
  while (i < args.length) {
    if (args[i].litteral && args[i].mot === '--') return i + 1 + positionnels;
    const n = optionDuPrefixe(p, args, i, ctx);
    if (n === 'arret') return -1;
    if (n === 0) break;
    i += n;
  }
  return i + positionnels;
}

/** Les options de shell que posent des mots (`-e`, `-eo pipefail`, `+o errexit`) : { e?, pf? }, null quand un mot n'est pas lisible ou pas permis. */
function optionsDeShell(args, permises) {
  const o = {};
  let i = 0;
  for (; i < args.length && /^[-+]./.test(args[i].mot); i++) {
    const m = /^([-+])([a-zA-Z]+)$/.exec(args[i].mot), oui = m?.[1] === '-';
    if (!args[i].litteral || !m || !permises.test(m[2])) return null;
    if (m[2].includes('e')) o.e = oui;
    if (m[2].includes('c')) o.c = true;
    if (!m[2].includes('o')) continue;
    const nom = args[++i]?.mot;
    if (nom === 'errexit') o.e = oui;
    if (nom === 'pipefail') o.pf = oui;
  }
  return { o, reste: args.slice(i) };
}

/** `set …` : ses options prennent effet quand il est joué à coup sûr ; une option coupée sous condition arrête la lecture. */
function poserOptions(args, c, ctx) {
  const lu = optionsDeShell(args, /^[a-zA-Z]+$/);
  if (!lu) return;
  const { e, pf } = lu.o;
  if (!c.joue) ctx.g.arret ||= e === false || pf === false;
  if (c.joue && e !== undefined) c.st.e = e;
  if (c.joue && pf !== undefined) c.st.pf = pf;
}

/** `bash -c '…'` : son script lu comme une commande de porte, dans un shell neuf ; -l, -i, --rcfile… lisent un profil : script non lu. */
function lireScript(args, c, ctx) {
  const lu = optionsDeShell(args, /^[ceuxvnfao]+$/), script = lu?.reste[0];
  if (!lu?.o.c || !script?.litteral) return;
  const interieur = { requis: c.requis, faible: false, joue: true, st: { e: lu.o.e === true, pf: lu.o.pf === true }, ign: false };
  evaluerListe(analyser(script.mot), interieur, { ...ctx, fonctions: new Map(), enCours: new Set() });
}

/** Ce qu'un builtin change pour la suite : true quand la lecture s'arrête (PATH posé, fichier sourcé, sortie sans échec, dossier changé…). */
function arreteLaLecture(nom, args, ctx) {
  if (CHANGE_LA_RECHERCHE.has(nom)) return true;
  if (DECLARE.has(nom)) return args.some((a) => VARIABLE_DE_RECHERCHE.test(a.brut.replace(/^["']/, '')) || (!a.litteral && !ASSIGNATION.test(a.brut)));
  // exit 1 rend la porte rouge quoi qu'il manque ; exit, exit 0, exit $? la finissent verte sans jouer la suite
  if (nom === 'exit') return !(args[0]?.litteral && /^[1-9]\d*$/.test(args[0].mot));
  return ctx.pathRelatif && (nom === 'cd' || nom === 'pushd' || nom === 'popd'); // un PATH relatif ne désigne plus les mêmes dossiers
}

/** La porte installe elle-même des outils (pip install, npm i -g, corepack enable…), préfixe compris (sudo, env). */
function installe(mots) {
  const lus = mots.filter((m) => m.litteral).map((m) => basename(m.mot));
  const gestionnaire = lus.some((m) => GESTIONNAIRES.has(m) || /^python[\d.]*$/.test(m)) && lus.some((m) => VERBES.has(m));
  return gestionnaire || (lus.some((m) => GLOBAUX.has(m)) && lus.some((m) => GLOBAL.has(m)));
}

/** L'appel d'une fonction définie plus haut : son corps, lu à la place de l'appel (une fonction qui s'appelle n'est lue qu'une fois). */
function appeler(nom, c, ctx) {
  if (ctx.enCours.has(nom)) return;
  ctx.enCours.add(nom);
  evaluerCommande(ctx.fonctions.get(nom), c, ctx);
  ctx.enCours.delete(nom);
}

/** Les mots d'une commande simple (`mots[0]` : la commande) : son nom cherché s'il est requis, puis la commande qu'un préfixe ou un `bash -c` lance. */
function evaluerMots(mots, c, ctx) {
  const [t, ...args] = mots;
  if (!t?.litteral) return;
  if (ctx.fonctions.has(t.mot)) return appeler(t.mot, c, ctx);
  if (arreteLaLecture(t.mot, args, ctx)) { ctx.g.arret = true; return; }
  if (t.mot === 'set') return poserOptions(args, c, ctx);
  if (c.requis) ctx.g.noms.push(t.mot);
  const prefixe = Object.hasOwn(PREFIXES, t.mot) ? PREFIXES[t.mot] : null;
  if (prefixe) {
    const k = commandeDuPrefixe(prefixe, args, ctx);
    if (k >= 0) evaluerMots(args.slice(k), c, ctx);
    if (t.mot === 'exec' && args.slice(Math.max(k, 0)).length) ctx.g.arret = true; // exec remplace le shell : rien n'est joué après
  } else if (SHELLS.has(basename(t.mot))) {
    lireScript(args, c, ctx);
  }
}

/** Une commande simple : `PATH=… mvn` cherche mvn sur un PATH que la commande pose (pas cherché) ; `PATH=…` seul le pose pour toute la suite. */
function evaluerSimple(n, c, ctx) {
  const pose = n.assignations.some((a) => VARIABLE_DE_RECHERCHE.test(a));
  if (!n.mots.length) { ctx.g.arret ||= pose; return; }
  evaluerMots(n.mots, pose ? { ...c, requis: false } : c, ctx);
  if (installe(n.mots)) ctx.g.arret = ctx.g.installe = true;
}

function evaluerCommande(n, c, ctx) {
  if (n.type === 'simple') evaluerSimple(n, c, ctx);
  else if (n.type === 'arret') ctx.g.arret = true;
  else if (n.type === 'fonction') { ctx.fonctions.set(n.nom, n.corps); ctx.g.arret ||= n.nom === 'command_not_found_handle'; } // elle répond à la place d'un outil absent
  else if (n.type === 'groupe') evaluerListe(n.l, c, ctx);
  else if (n.type === 'sous') evaluerListe(n.l, { ...c, faible: false, st: { ...c.st } }, ctx); // un sous-shell qui échoue sous set -e arrête le shell
  else if (n.type === 'si') for (const l of n.listes) evaluerListe(l, { requis: false, faible: false, joue: false, st: { ...c.st }, ign: true }, ctx);
}

/** Un tube : sans pipefail seul son dernier membre décide ; inversé par `!`, l'absence d'un outil le fait réussir. */
function evaluerTube(t, c, ctx) {
  const n = t.cmds.length, seul = n === 1;
  t.cmds.forEach((cmd, i) => {
    if (ctx.g.arret) return;
    const requis = c.requis && !t.non && (i === n - 1 || c.st.pf);
    evaluerCommande(cmd, { requis, faible: c.faible, joue: c.joue && seul, st: seul ? c.st : { ...c.st }, ign: c.ign || t.non }, ctx);
  });
}

/**
 * Une chaîne : l'échec d'un tube fait échouer la ligne s'il est joué à coup sûr (premier, ou après &&) et qu'aucun || ne le rattrape. Comptée seulement
 * par set -e (`faible`), elle n'a un tube requis que si elle n'en a qu'un : sous set -e, seul l'échec du dernier tube arrête le shell, et ce dernier
 * n'est pas joué quand la garde devant son && échoue (`command -v x && x` sort 0 sans x ; arbitrage du 17-12).
 */
function evaluerChaine(n, c, ctx) {
  const dernier = n.tubes.length - 1;
  n.tubes.forEach((t, i) => {
    if (ctx.g.arret) return;
    const requis = c.requis && (i === 0 || n.ops[i - 1] === '&&') && !n.ops.slice(i).includes('||') && (!c.faible || n.tubes.length === 1);
    evaluerTube(t, { requis, faible: c.faible, joue: c.joue && i === 0, st: c.st, ign: c.ign || i < dernier }, ctx);
  });
}

/** Une liste : seule sa dernière chaîne donne son code, sauf sous set -e où chacune arrête le shell ; une chaîne en fond (&) ne décide de rien. */
function evaluerListe(items, c, ctx) {
  items.forEach((it, k) => {
    if (ctx.g.arret) return;
    const dernier = k === items.length - 1, requis = !it.fond && c.requis && (dernier || (c.st.e && !c.ign));
    evaluerChaine(it.n, { requis, faible: dernier ? c.faible : true, joue: c.joue && !it.fond, st: it.fond ? { ...c.st } : c.st, ign: c.ign }, ctx);
  });
}

/** Les noms qu'une commande de porte fait chercher, et `installe` : elle installe elle-même des outils (les commandes suivantes ne sont plus lues). */
function lire(commande, { pathRelatif = false } = {}) {
  const g = { noms: [], arret: false, installe: false };
  try {
    const racine = { requis: true, faible: false, joue: true, st: { e: false, pf: false }, ign: false };
    evaluerListe(analyser(String(commande)), racine, { g, fonctions: new Map(), enCours: new Set(), pathRelatif });
  } catch (x) {
    if (!(x instanceof Illisible)) throw x;
    return { noms: [], installe: g.installe };
  }
  return { noms: [...new Set(g.noms)], installe: g.installe };
}

/**
 * Les noms de commande dont l'absence ferait échouer une ligne de porte, dans l'ordre, sans doublon : le premier mot de chaque commande simple qui décide
 * de son code (dernière d'une liste, ou toutes sous `set -e` ; membres d'une chaîne && sans || qui rattrape ; dernier d'un tube sans pipefail), et la
 * commande qu'un préfixe (env, timeout, nice, nohup, exec, time, command) ou un `bash -c` lance. Rien n'est rendu pour un nom qu'on ne lit pas sûrement, pour
 * ce qui est joué sous condition (if, boucles, après ||, garde `command -v x &&` suivie d'un ||), ni après un PATH posé par la commande (PATH=, export,
 * source, ., eval). `pathRelatif` : le PATH du run a un dossier relatif (un `cd` y change la recherche).
 */
export function outilsDeCommande(commande, o) {
  return lire(commande, o).noms;
}

/**
 * Les outils du PATH qu'appellent `commandes` (les étapes de la porte, dans l'ordre) : nom → commandes qui l'appellent. Un chemin (./mvnw) ou un nom
 * bizarre n'est pas un outil du PATH ; après une étape qui installe des outils, les suivantes ne sont plus lues.
 */
export function outilsDesCommandes(commandes, o) {
  const par = new Map();
  for (const c of commandes) {
    const { noms, installe: i } = lire(c, o);
    for (const n of noms) if (!n.includes('/') && !n.startsWith('-') && !/[\s\0]/.test(n) && n) par.set(n, [...new Set([...(par.get(n) ?? []), c])]);
    if (i) break;
  }
  return par;
}

const MARQUE = 'cadence-outil:';
/** Les lignes `cadence-outil:<nom>\t<valeur>` d'une sortie de shell (ce qu'un .bashrc ou BASH_ENV écrit autour est laissé). */
const lignesMarquees = (sortie) => String(sortie ?? '').split('\n').filter((l) => l.startsWith(MARQUE)).map((l) => l.slice(MARQUE.length).split('\t'));

/**
 * Les `noms` que bash ne trouve pas, cherchés comme la porte les cherchera (bash -c dans `cwd`, avec `env` : PATH, fonctions exportées, BASH_ENV) :
 * { absents } ; { illisible } quand la recherche n'a pas pu se faire (délai, dossier absent) — rien n'est alors dit absent.
 */
export function introuvables(noms, { cwd, env = process.env, delaiMs = DELAI_OUTILS_MS } = {}) {
  if (!noms.length) return { absents: [] };
  if (!existsSync(cwd)) return { absents: [], illisible: `dossier ${cwd} absent` };
  const r = spawnSync('bash', ['-c', `for n; do type -t -- "$n" >/dev/null 2>&1 || printf '\\n${MARQUE}%s\\t\\n' "$n"; done`, 'outils', ...noms],
    { cwd, env, encoding: 'utf8', timeout: delaiMs, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error?.code === 'ENOENT') return { absents: ['bash'] }; // la porte joue ses commandes par bash -c : elle ne jouerait rien
  if (r.error || r.status !== 0) return { absents: [], illisible: r.error ? `${r.error.code ?? r.error.message}` : `bash a rendu ${r.status ?? r.signal}` };
  return { absents: lignesMarquees(r.stdout).map(([n]) => n).filter((n) => noms.includes(n)) };
}

/**
 * Où un shell de connexion interactif de l'utilisateur (celui de $SHELL, puis bash) trouve chacun des `noms` : { trouves: nom → chemin, lu } ; `lu` :
 * un de ces shells a fini sa recherche (sans délai ni erreur) — sans lui, aucun outil n'est dit « introuvable aussi ». Un outil absent du PATH du run est
 * souvent installé, sur un PATH que .profile ou .bashrc posent et que le processus lanceur n'a pas (session ouverte avant, service, cron).
 */
export function ouSontIls(noms, { env = process.env, delaiMs = DELAI_OUTILS_MS } = {}) {
  const trouves = new Map(), shells = [...new Set([env.SHELL, 'bash'].filter(Boolean))];
  let lu = false;
  for (const sh of shells) {
    const reste = noms.filter((n) => !trouves.has(n));
    if (!reste.length) break;
    const r = spawnSync(sh, ['-lic', `for n; do p=$(command -v "$n" 2>/dev/null) && printf '\\n${MARQUE}%s\\t%s\\n' "$n" "$p"; done; exit 0`, 'outils', ...reste],
      // un shell interactif ignore SIGTERM : au délai, SIGKILL (un .bashrc bloqué ne retient pas le lancement)
      { env, encoding: 'utf8', timeout: delaiMs, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] });
    lu ||= !r.error && r.status === 0;
    for (const [n, p] of lignesMarquees(r.stdout)) if (reste.includes(n) && p?.startsWith('/') && !trouves.has(n)) trouves.set(n, p);
  }
  return { trouves, lu };
}

/** Un chemin collé tel quel dans bash (entre apostrophes dès qu'il a autre chose que lettres, chiffres, « _ . / - + @ : »). */
const shell = (t) => (/^[\w./+@:-]+$/.test(t) ? t : `'${t.replaceAll("'", "'\\''")}'`);
const resume = (c) => { const u = c.replace(/\s+/g, ' ').trim(); return u.length > 80 ? `${u.slice(0, 79)}…` : u; };

/** La remise à niveau d'un outil absent : le dossier où un shell de connexion le trouve ajouté au PATH, ou son installation ; `lu` : comme ouSontIls. */
function remedeOutil(nom, { chemin, lu }, env) {
  const dossier = chemin ? dirname(chemin) : null, path = String(env.PATH ?? '').split(delimiter);
  if (dossier && !path.includes(dossier)) {
    return `export PATH=${shell(dossier)}:"$PATH" dans le shell qui lance cadence run (un shell de connexion trouve ${nom} en ${chemin}, hors du PATH du run)`;
  }
  if (dossier) return `${nom} est en ${chemin}, dossier sur le PATH du run, mais bash ne l'y trouve pas depuis le worktree : le réparer (droits, lien cassé ?)`;
  const cherche = lu ? 'introuvable aussi dans un shell de connexion' : 'shell de connexion non lu : délai, erreur, ou bash absent';
  return `installer ${nom} (${cherche}) ou ajouter son dossier au PATH du shell qui lance cadence run`;
}

/**
 * L1135 : les outils qu'appellent `commandes` (la porte du run) et que bash ne trouve pas dans `cwd` avec `env`, en problèmes { probleme, remede, outil }
 * comme ceux de environnement-porte.mjs ([] si tous sont trouvés, ou si la recherche n'a pas pu se faire : `out` le dit, préfixé par `qui`).
 * `noms` : des outils à chercher sans commande (la reprise d'un run rendu pour eux, quand sa porte ne se lit plus). Un PATH qui a un dossier relatif (ou vide : le dossier courant)
 * ne désigne plus les mêmes dossiers après un `cd` de la porte : ce qui suit ce `cd` n'est pas cherché.
 */
export function outilsAbsents({ commandes = [], noms = [], cwd, env = process.env, qui, out = () => {}, delaiMs }) {
  const par = outilsDesCommandes(commandes, { pathRelatif: String(env.PATH ?? '').split(delimiter).some((d) => !d.startsWith('/')) });
  for (const n of noms) if (!par.has(n)) par.set(n, []);
  const r = introuvables([...par.keys()], { cwd, env, delaiMs });
  if (r.illisible) out(`${qui} : outils de la porte non vérifiés sur le PATH (${r.illisible}) — la porte dira s'il en manque un`);
  if (!r.absents.length) return [];
  const ou = r.absents.includes('bash') ? { trouves: new Map(), lu: false } : ouSontIls(r.absents, { env, delaiMs });
  return r.absents.map((n) => {
    const qui2 = par.get(n)?.length ? `appelé par la porte : ${par.get(n).map((c) => `« ${resume(c)} »`).join(', ')}` : 'appelé par la porte du run';
    return { probleme: `${n} introuvable sur le PATH du run (${qui2})`, remede: remedeOutil(n, { chemin: ou.trouves.get(n), lu: ou.lu }, env), outil: n };
  });
}
