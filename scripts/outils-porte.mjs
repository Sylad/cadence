// L1135 : les outils qu'appellent les commandes de la porte (porte.build, porte.test, l'analyse…), cherchés sur le PATH du run AU LANCEMENT, en quelques
// secondes, au lieu de l'apprendre par une porte rouge après des heures de session (compte pro, 10-12 : run L267 rendu porte-rouge après 3 h 20 et
// 16,52 $ pour mvn absent du PATH). Les commandes sont lues comme bash les lit (mots, guillemets, opérateurs, préfixes env/timeout/nice, bash -c) ; un
// nom qu'on ne peut pas lire sûrement (variable, substitution, motif, heredoc, case) n'est pas cherché : un faux positif bloquerait un run pour rien.
// Un chemin (./mvnw, bin/x) n'est pas un outil du PATH : il vit dans le dépôt. La recherche est celle de la porte (bash -c, même env, même dossier) ;
// pour un outil absent, un shell de connexion de l'utilisateur dit où il est, d'où la commande qui corrige. JavaScript sans dépendance ;
// sa déclaration est outils-porte.d.mts.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, delimiter, dirname } from 'node:path';

/** Le temps laissé à chaque appel de shell (recherche sur le PATH du run, puis dans un shell de connexion) : la vérification tient en quelques secondes. */
export const DELAI_OUTILS_MS = 4_000;

const OPERATEURS = ['&&', '||', ';;', '|&', ';', '|', '&', '(', ')', '\n'];
const FIN_MOT = /[\s;|&()<>]/;
// une redirection en début de jeton : `2>&1`, `&>log`, `>>log`, `<in` ; `<<` (heredoc) arrête la lecture, son corps n'est pas une commande
const REDIRECTION = /^(?:\d+|&)?(?:>>|>&|>\||<<<|<<-?|<&|<>|>|<)/;
const ASSIGNATION = /^[A-Za-z_]\w*\+?=/;

/** Après `$` ou une apostrophe inverse : l'indice qui suit la substitution (parenthèses ou accolades équilibrées), sinon le caractère suivant. */
function apresSubstitution(s, i) {
  if (s[i] === '`') {
    const f = s.indexOf('`', i + 1);
    return f < 0 ? s.length : f + 1;
  }
  const ouvre = s[i + 1], ferme = { '(': ')', '{': '}' }[ouvre];
  if (!ferme) return i + 1;
  let n = 0, j = i + 1;
  for (; j < s.length; j++) {
    if (s[j] === ouvre) n++;
    else if (s[j] === ferme && --n === 0) return j + 1;
  }
  return j;
}

/** Une chaîne entre guillemets doubles à partir de `c.i` : sa valeur, et `litteral` faux quand elle porte une expansion. */
function guillemets(c) {
  let v = '', litteral = true;
  for (c.i++; c.i < c.s.length && c.s[c.i] !== '"'; ) {
    const ch = c.s[c.i];
    if (ch === '\\' && '$`"\\\n'.includes(c.s[c.i + 1])) { v += c.s[c.i + 1]; c.i += 2; }
    else if (ch === '$' || ch === '`') { litteral = false; c.i = apresSubstitution(c.s, c.i); }
    else { v += ch; c.i++; }
  }
  c.i++;
  return { v, litteral };
}

/** Une chaîne entre apostrophes à partir de `c.i` : sa valeur, telle quelle. */
function apostrophes(c) {
  const f = c.s.indexOf("'", c.i + 1), fin = f < 0 ? c.s.length : f, v = c.s.slice(c.i + 1, fin);
  c.i = fin + 1;
  return v;
}

/** Un mot à partir de `c.i` : { mot, litteral } ; `litteral` faux quand bash le changerait (variable, substitution, motif, tilde). */
function mot(c) {
  let v = '', litteral = true, motif = false;
  while (c.i < c.s.length && !FIN_MOT.test(c.s[c.i])) {
    const ch = c.s[c.i];
    if (ch === "'") {
      v += apostrophes(c);
    } else if (ch === '"') {
      const g = guillemets(c); v += g.v; litteral &&= g.litteral;
    } else if (ch === '\\') {
      v += c.s[c.i + 1] ?? ''; c.i += 2;
    } else if (ch === '$' || ch === '`') {
      litteral = false; c.i = apresSubstitution(c.s, c.i);
    } else {
      motif ||= '*?['.includes(ch) || (ch === '~' && !v); v += ch; c.i++;
    }
  }
  return { mot: v, litteral: litteral && (!motif || v === '[') };
}

/** Le jeton suivant (undefined : blanc ou commentaire sauté ; null : heredoc, la lecture s'arrête). */
function jetonSuivant(c) {
  const ch = c.s[c.i];
  if (ch === ' ' || ch === '\t' || ch === '\r') { c.i++; return undefined; }
  if (ch === '\\' && c.s[c.i + 1] === '\n') { c.i += 2; return undefined; }
  if (ch === '#') { const f = c.s.indexOf('\n', c.i); c.i = f < 0 ? c.s.length : f; return undefined; }
  const r = REDIRECTION.exec(c.s.slice(c.i));
  if (r) {
    if (/<<-?$/.test(r[0])) return null;
    c.i += r[0].length;
    return { redir: r[0] };
  }
  const op = OPERATEURS.find((o) => c.s.startsWith(o, c.i));
  if (op) { c.i += op.length; return { op }; }
  return mot(c);
}

/** Les jetons d'une commande de shell, jusqu'à un heredoc exclu. */
function jetons(s) {
  const c = { s, i: 0 }, out = [];
  while (c.i < s.length) {
    const j = jetonSuivant(c);
    if (j === null) break;
    if (j) out.push(j);
  }
  return out;
}

// mots réservés suivis d'une commande ; ceux dont la suite n'est pas une commande (liste de for, test [[ ]], fin de bloc) ; case arrête la lecture
const RELANCE = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{']);
const SANS_COMMANDE = new Set(['for', 'select', 'function', '[[', 'fi', 'done', 'esac', '}', 'in']);
const SHELLS = new Set(['bash', 'sh', 'dash', 'zsh', 'ksh']);
// préfixes qui lancent la commande qui les suit : leurs options qui prennent un argument, et leurs arguments avant la commande (durée de timeout)
const PREFIXES = {
  env: { avecArgument: ['-u', '--unset', '-C', '--chdir'], assignations: true },
  nice: { avecArgument: ['-n', '--adjustment'] },
  timeout: { avecArgument: ['-s', '--signal', '-k', '--kill-after'], positionnels: 1 },
  exec: { avecArgument: ['-a'] },
  nohup: {},
  time: {},
  command: { arret: ['-v', '-V'] },
};

/** L'indice de la commande lancée par un préfixe dans `args` (mots après lui), -1 s'il n'en lance aucune lisible. */
function commandeDuPrefixe(p, args) {
  const positionnels = p.positionnels ?? 0;
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (!a.litteral) return -1;
    if (a.mot === '--') return i + 1 + positionnels;
    if (p.arret?.includes(a.mot)) return -1;
    if (p.assignations && ASSIGNATION.test(a.mot)) continue;
    if (!a.mot.startsWith('-') || a.mot === '-') break;
    if (p.avecArgument?.includes(a.mot)) i++;
  }
  return i + positionnels;
}

/** Le script d'un `bash -c '…'` (null sans -c ou illisible). */
function scriptDuShell(args) {
  let c = false, i = 0;
  for (; i < args.length && /^[-+]/.test(args[i].mot); i++) {
    if (!args[i].litteral) return null;
    if (/^[-+]o$/.test(args[i].mot)) i++;
    else if (/^-[a-zA-Z]+$/.test(args[i].mot) && args[i].mot.includes('c')) c = true;
  }
  return c && args[i]?.litteral ? args[i].mot : null;
}

/** Les outils d'une commande simple réduite à ses mots (`mots[0]` : la commande), ajoutés à `noms`. */
function outilsDesMots(mots, noms) {
  const [t, ...args] = mots;
  if (!t?.litteral) return;
  noms.push(t.mot);
  const prefixe = Object.hasOwn(PREFIXES, t.mot) ? PREFIXES[t.mot] : null;
  if (prefixe) {
    const k = commandeDuPrefixe(prefixe, args);
    if (k >= 0) outilsDesMots(args.slice(k), noms);
    return;
  }
  const script = SHELLS.has(basename(t.mot)) ? scriptDuShell(args) : null;
  if (script !== null) noms.push(...outilsDeCommande(script));
}

/** Les mots de la commande simple qui commence à `i`, sans assignations en tête ni redirections ; `fin` : l'indice de l'opérateur qui la ferme. */
function commandeSimple(toks, i) {
  const mots = [];
  for (; i < toks.length && !toks[i].op; i++) {
    if (toks[i].redir) {
      if (toks[i + 1]?.mot !== undefined) i++; // la cible de la redirection
      continue;
    }
    if (!mots.length && ASSIGNATION.test(toks[i].mot)) continue; // FOO="$X" mvn : l'assignation n'est pas la commande
    mots.push(toks[i]);
  }
  return { mots, fin: i };
}

/**
 * Les noms de commande qu'une ligne de porte fait chercher à bash, dans l'ordre, sans doublon : le premier mot de chaque commande simple, et la commande
 * qu'un préfixe (env, timeout, nice, nohup, exec, time, command) ou un `bash -c` lance. Un mot qu'on ne lit pas sûrement n'est pas rendu.
 */
export function outilsDeCommande(commande) {
  const toks = jetons(String(commande)), noms = [], definies = new Set();
  for (let i = 0; i >= 0 && i < toks.length; ) i = toks[i].op ? i + 1 : lireCommande(toks, i, noms, definies);
  return [...new Set(noms)].filter((n) => !definies.has(n));
}

/**
 * La commande simple qui commence à `i` : ses outils ajoutés à `noms`, les fonctions qu'elle définit à `definies`. Rend l'indice du jeton suivant
 * (toujours après `i`), -1 pour arrêter la lecture (case : ses motifs ne sont pas des commandes).
 */
function lireCommande(toks, i, noms, definies) {
  const { mots, fin } = commandeSimple(toks, i), tete = mots[0], nom = tete?.litteral ? tete.mot : null;
  if (nom === 'case') return -1;
  if (mots.length === 1 && toks[fin]?.op === '(' && toks[fin + 1]?.op === ')') { definies.add(tete.mot); return fin + 2; } // f() { … } : une fonction
  if (nom === 'function' && mots[1]) definies.add(mots[1].mot);
  if (RELANCE.has(nom)) return toks.indexOf(tete, i) + 1; // if, then, do… : la commande commence au mot suivant
  if (!SANS_COMMANDE.has(nom)) outilsDesMots(mots, noms);
  return fin;
}

/** Les outils du PATH qu'appellent `commandes` : nom → commandes qui l'appellent. Un chemin (./mvnw) ou un nom bizarre n'est pas un outil du PATH. */
export function outilsDesCommandes(commandes) {
  const par = new Map();
  for (const c of commandes) {
    for (const n of outilsDeCommande(c)) if (!n.includes('/') && !n.startsWith('-') && !/[\s\0]/.test(n) && n) par.set(n, [...new Set([...(par.get(n) ?? []), c])]);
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
 * `noms` : des outils à chercher sans commande (la reprise d'un run rendu pour eux).
 */
export function outilsAbsents({ commandes = [], noms = [], cwd, env = process.env, qui, out = () => {}, delaiMs }) {
  const par = outilsDesCommandes(commandes);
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
