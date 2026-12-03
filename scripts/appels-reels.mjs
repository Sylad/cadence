// Relevé des appels réels de cadence et de raf dans les journaux des sessions Claude Code (L1032, sous-lot a du nettoyage L1029, §2.3 et §3.2 a).
// Usage : node scripts/appels-reels.mjs [<dossier projects>…] [--json]
// Sans dossier : $CLAUDE_CONFIG_DIR/projects, sinon ~/.claude/projects. Un dossier par compte (perso, pro) : une colonne chacun.
// Lit chaque <dossier>/<projet>/*.jsonl (sous-agents compris) et garde les commandes de l'outil Bash. Chaque commande est lue comme bash la lit, de
// gauche à droite (commandesSimples) : textes cités ('…', "…", $'…'), échappements, commentaires, corps de heredoc ; substitutions $(…) et `…` jouées,
// même entre guillemets ; séparateurs && || ; | |& & saut de ligne ( ) { } ; `true || X` et `false && X` ne lancent pas X. Puis les mots-clés
// (do, then, if…) et les lanceurs (timeout N, xargs, sudo, env, nice, nohup, npx, node, bash -c…) sont sautés, et `cadence raf X` compte comme
// `raf X`. Chaque commande qui lance cadence ou raf est rapportée à sa commande documentée (scripts/golden-master-cas.mjs). Lecture seule.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMANDES_DOCUMENTEES } from './golden-master-cas.mjs';

const DOCUMENTEES = new Set(COMMANDES_DOCUMENTEES);
const LANCEUR = /^(?:\S*\/)?(?:@sylad\/)?(cadence|raf)(?:\.js|@[\w.-]+)?$/;
/** Ce qui finit un mot hors guillemets. */
const METAS = new Set([' ', '\t', '\n', ';', '&', '|', '(', ')', '<', '>']);
const STATUT_CONNU = { true: true, ':': true, false: false };

/** Le texte d'une commande, lu de gauche à droite ; garde les heredocs ouverts sur la ligne en cours. */
class Lecteur {
  constructor(src) {
    this.src = src;
    this.i = 0;
    this.heredocs = [];
  }

  voir(n = 0) {
    return this.src[this.i + n] ?? '';
  }

  /** Le texte jusqu'à `car` (exclu), et `car` consommé ; tout le reste s'il n'y est pas. */
  jusqua(car) {
    const j = this.src.indexOf(car, this.i);
    const texte = this.src.slice(this.i, j === -1 ? this.src.length : j);
    this.i = j === -1 ? this.src.length : j + 1;
    return texte;
  }

  /** Après un saut de ligne : les corps des heredocs ouverts sur la ligne, chacun jusqu'à sa ligne de fin (toute la suite s'il n'en a pas). */
  corpsHeredocs() {
    for (const { fin, tirets } of this.heredocs.splice(0)) {
      while (this.i < this.src.length) {
        const ligne = this.jusqua('\n');
        if ((tirets ? ligne.replace(/^\t+/, '') : ligne).trim() === fin) break;
      }
    }
  }

  /** `$((…))` : de l'arithmétique, aucune commande ; `i` sur son premier `(`. */
  arithmetique() {
    let profondeur = 0;
    do {
      profondeur += { '(': 1, ')': -1 }[this.voir()] ?? 0;
      this.i++;
    } while (this.i < this.src.length && profondeur > 0);
  }

  /** Un mot sans substitution (cible de redirection, délimiteur de heredoc) : ses textes cités résolus. */
  motBrut() {
    while (this.voir() === ' ' || this.voir() === '\t') this.i++;
    let mot = '';
    while (this.i < this.src.length && !METAS.has(this.voir())) {
      const c = this.voir();
      this.i++;
      if (c === "'" || c === '"') mot += this.jusqua(c);
      else mot += c === '\\' ? this.src[this.i++] ?? '' : c;
    }
    return mot;
  }
}

/** Les jetons hors guillemets, le plus long d'abord : [texte, action, longueur consommée avant l'action]. */
const JETONS = [
  ['\\', (l) => l.echappement(), 0],
  ["$'", (l) => l.ansiC(), 2],
  ['$(', (l) => l.ajouter(l.substitution()), 0],
  ["'", (l) => l.ajouter(l.lx.jusqua("'")), 1],
  ['"', (l) => l.guillemets(), 1],
  ['`', (l) => l.ajouter(l.contre('`', '``')), 1],
  ['&&', (l) => l.finElement('&&'), 2],
  ['||', (l) => l.finElement('||'), 2],
  ['|&', (l) => l.finCommande(), 2],
  ['&>', (l) => l.redirection(), 0],
  [';;', (l) => l.finElement(), 2],
  ['\n', (l) => l.finLigne(), 1],
  [';', (l) => l.finElement(), 1],
  ['&', (l) => l.finElement(), 1],
  ['|', (l) => l.finCommande(), 1],
  ['(', (l) => l.contre(')', ''), 1],
  [')', (l) => l.finCommande(), 1],
  ['<', (l) => l.redirection(), 0],
  ['>', (l) => l.redirection(), 0],
  [' ', (l) => l.finMot(), 1],
  ['\t', (l) => l.finMot(), 1],
];

/**
 * Une liste de commandes jusqu'à `fin` (`)` d'un `$(` ou d'un sous-shell, `` ` ``, ou la fin du texte). `sortie` : ses commandes lancées ; un élément
 * d'une liste `&&`/`||` que bash saute (après `true ||`, `false &&`) n'y entre pas, ses substitutions non plus.
 */
class Liste {
  constructor(lx, fin) {
    Object.assign(this, { lx, fin, sortie: [], element: [], mots: [], mot: null, operateur: null, statut: null });
  }

  lire() {
    while (this.lx.i < this.lx.src.length) {
      if (this.fin && this.lx.voir() === this.fin) {
        this.lx.i++;
        break;
      }
      this.pas();
    }
    this.finElement();
    return this.sortie;
  }

  pas() {
    const jeton = JETONS.find(([t]) => this.lx.src.startsWith(t, this.lx.i));
    if (jeton) {
      this.lx.i += jeton[2];
      return jeton[1](this);
    }
    if (this.lx.voir() === '#' && this.mot === null) return this.commentaire();
    this.ajouter(this.lx.voir());
    this.lx.i++;
  }

  /** `#` en début de mot : la suite de la ligne n'est pas lue, le saut de ligne reste (il finit l'élément). */
  commentaire() {
    const j = this.lx.src.indexOf('\n', this.lx.i);
    this.lx.i = j === -1 ? this.lx.src.length : j;
  }

  ajouter(texte) {
    this.mot = (this.mot ?? '') + texte;
  }

  finMot() {
    if (this.mot !== null) this.mots.push(this.mot);
    this.mot = null;
  }

  finCommande() {
    this.finMot();
    if (this.mots.length > 0) this.element.push(this.mots);
    this.mots = [];
  }

  finElement(suivant = null) {
    this.finCommande();
    const saute = (this.operateur === '||' && this.statut === true) || (this.operateur === '&&' && this.statut === false);
    if (!saute) {
      this.sortie.push(...this.element);
      const seule = this.element.length === 1 && this.element[0].length === 1;
      this.statut = seule ? STATUT_CONNU[this.element[0][0]] ?? null : null;
    }
    this.element = [];
    this.operateur = suivant;
    if (suivant === null) this.statut = null;
  }

  finLigne() {
    this.finElement();
    this.lx.corpsHeredocs();
  }

  /** Une liste imbriquée jusqu'à `fin` : ses commandes vont à l'élément en cours ; rend `texte`, qui en tient lieu dans le mot. */
  contre(fin, texte) {
    if (fin === ')' && texte === '') this.finCommande();
    this.element.push(...new Liste(this.lx, fin).lire());
    return texte;
  }

  echappement() {
    if (this.lx.voir(1) !== '\n') this.ajouter(this.lx.voir(1));
    this.lx.i += 2;
  }

  ansiC() {
    let j = this.lx.i;
    while (j < this.lx.src.length && this.lx.src[j] !== "'") j += this.lx.src[j] === '\\' ? 2 : 1;
    this.ajouter(this.lx.src.slice(this.lx.i, j));
    this.lx.i = j + 1;
  }

  /** `$(…)` ou `$((…))` ; rend le texte qui en tient lieu dans le mot. */
  substitution() {
    if (this.lx.voir(2) === '(') {
      this.lx.i += 1;
      this.lx.arithmetique();
      return '0';
    }
    this.lx.i += 2;
    return this.contre(')', '$()');
  }

  /** Entre guillemets doubles : échappements, `$(…)` et `` `…` `` joués ; `i` après le guillemet ouvrant. */
  guillemets() {
    let texte = '';
    while (this.lx.i < this.lx.src.length && this.lx.voir() !== '"') {
      const c = this.lx.voir();
      if (c === '$' && this.lx.voir(1) === '(') texte += this.substitution();
      else if (c === '`') {
        this.lx.i++;
        this.contre('`', '');
      } else {
        texte += c === '\\' ? this.lx.voir(1) : c;
        this.lx.i += c === '\\' ? 2 : 1;
      }
    }
    this.lx.i++;
    this.ajouter(texte);
  }

  /** Une redirection et sa cible (jamais une commande) ; un heredoc note son délimiteur ; `<(…)` et `>(…)` sont des substitutions. */
  redirection() {
    if (this.mot !== null && /^\d+$/.test(this.mot)) this.mot = null;
    else this.finMot();
    const lx = this.lx;
    const op = /^(?:<<<|<<-|<<|&>>|&>|>>|>&|>\||<&|<>|<\(|>\(|<|>)/.exec(lx.src.slice(lx.i, lx.i + 3))[0];
    lx.i += op.length;
    if (op.endsWith('(')) return void this.contre(')', '$()');
    const cible = lx.motBrut();
    if (op === '<<' || op === '<<-') lx.heredocs.push({ fin: cible, tirets: op === '<<-' });
  }
}

/**
 * Les commandes simples (listes de mots, textes cités résolus) qu'un texte bash lance, dans l'ordre où bash les lance : les substitutions d'une
 * commande avant elle. Ni variables, ni alias, ni `eval` ne sont développés : c'est une lecture du texte, pas une exécution.
 */
export function commandesSimples(src) {
  return new Liste(new Lecteur(src), null).lire();
}

/** Mots-clés et lanceurs sans option qui précèdent la commande lancée. */
const MOTS_CLES = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', '{', 'time', 'exec', 'command', 'builtin', 'nohup', 'setsid', 'coproc']);
/** Une commande composée dont le premier mot ne lance rien (`for x in …`, `case`) : ses commandes sont ailleurs. */
const SANS_COMMANDE = new Set(['for', 'case', 'select', 'function', 'fi', 'done', 'esac', '}', 'in']);
/** Les lanceurs à options : les options qui prennent une valeur dans le mot suivant. */
const LANCEURS = {
  env: ['-u', '--unset', '-C', '--chdir'],
  sudo: ['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-T', '-U', '--user', '--group', '--chdir', '--prompt'],
  timeout: ['-k', '-s', '--kill-after', '--signal'],
  xargs: ['-a', '-d', '-E', '-I', '-L', '-n', '-P', '-s', '--arg-file', '--delimiter', '--max-args', '--max-procs', '--max-lines', '--max-chars'],
  nice: ['-n', '--adjustment'],
  ionice: ['-c', '-n', '-p'],
  stdbuf: ['-i', '-o', '-e'],
  npx: ['-p', '--package', '-c', '--call'],
  node: ['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--env-file', '--input-type', '-e', '--eval', '-p', '--print'],
};
const GESTIONNAIRES = ['npm', 'pnpm', 'yarn'];
const SHELLS = ['bash', 'sh', 'zsh', 'dash'];
const AFFECTATION = /^[A-Za-z_]\w*=/;

/** L'indice du premier mot après les options de `mots[k]` (lanceur `base`), sa durée (timeout) et ses affectations (env). */
function apresLanceur(mots, k, base) {
  let j = k + 1;
  while (mots[j]?.startsWith('-') && mots[j] !== '-') {
    const o = mots[j++];
    if (o === '--') break;
    if (!o.includes('=') && (LANCEURS[base] ?? []).includes(o)) j++;
  }
  if (base === 'timeout') j++;
  while (base === 'env' && AFFECTATION.test(mots[j] ?? '')) j++;
  return j;
}

/** `bash -c '…'` (aussi `-lc`, `-ec`) : les commandes de son script. */
function scriptDeShell(mots, k) {
  const c = mots.findIndex((o, j) => j > k && o.startsWith('-') && !o.startsWith('--') && o.includes('c'));
  return c === -1 || mots[c + 1] === undefined ? [] : commandesDe(mots[c + 1]);
}

/** Le préfixe en `mots[k]` : l'indice du mot suivant, les commandes d'un `bash -c` (tableau), ou null si `mots[k]` est la commande lancée. */
function prefixe(mots, k) {
  const m = mots[k];
  const base = m.slice(m.lastIndexOf('/') + 1);
  if (AFFECTATION.test(m) || MOTS_CLES.has(m)) return k + 1;
  if (Object.hasOwn(LANCEURS, base)) return apresLanceur(mots, k, base);
  if (GESTIONNAIRES.includes(base) && ['exec', 'dlx', 'x'].includes(mots[k + 1])) return apresLanceur(mots, k + 1, base);
  return SHELLS.includes(base) ? scriptDeShell(mots, k) : null;
}

/** Les commandes documentées que lance une commande simple : aucune, une, ou celles du script de `bash -c '…'`. */
function lancees(mots) {
  let k = 0;
  for (;;) {
    if (mots[k] === undefined || SANS_COMMANDE.has(mots[k])) return [];
    const suite = prefixe(mots, k);
    if (Array.isArray(suite)) return suite;
    if (suite === null) break;
    k = suite;
  }
  const commande = commandeDeMots(mots.slice(k));
  return commande ? [commande] : [];
}

/** La commande documentée de mots qui commencent par le lanceur (« raf add », « cadence lead tour », « cadence --version »), ou null. */
function commandeDeMots(mots) {
  let outil = LANCEUR.exec(mots[0] ?? '')?.[1];
  if (!outil) return null;
  let args = mots.slice(1);
  if (outil === 'cadence' && args[0] === 'raf') [outil, args] = ['raf', args.slice(1)];
  const [cmd, sous] = args;
  if (!cmd) return outil;
  if (cmd.startsWith('-')) return `${outil} ${cmd}`;
  if (sous && DOCUMENTEES.has(`${outil} ${cmd} ${sous}`)) return `${outil} ${cmd} ${sous}`;
  return `${outil} ${cmd}`;
}

/** La commande documentée qu'une commande simple lance (« raf add », « cadence lead tour »), ou null. */
export function commandeDe(segment) {
  return commandesDe(segment)[0] ?? null;
}

/** Les commandes cadence/raf qu'une ligne de commande Bash lance, dans l'ordre où bash les lance. */
export function commandesDe(commande) {
  return commandesSimples(commande).flatMap(lancees);
}

/** Les commandes Bash d'une ligne de journal (assistant, tool_use Bash), avec l'horodatage et la session de la ligne. */
function appelsDeLigne(ligne) {
  let j;
  try {
    j = JSON.parse(ligne);
  } catch {
    return [];
  }
  const contenu = j?.message?.content;
  if (!Array.isArray(contenu)) return [];
  return contenu
    .filter((c) => c?.type === 'tool_use' && c.name === 'Bash' && typeof c.input?.command === 'string')
    .flatMap((c) => commandesDe(c.input.command).map((commande) => ({ commande, date: j.timestamp ?? '', session: j.sessionId ?? '' })));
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

/** Le relevé d'un dossier `projects` : { commande → { appels, sessions, projets, dernier } }. */
export function releverDossier(dossier) {
  const releve = {};
  for (const f of journaux(dossier)) {
    const projet = basename(resolve(f, '..', ...(f.includes('/subagents/') ? ['..', '..'] : [])));
    for (const ligne of readFileSync(f, 'utf8').split('\n')) for (const a of appelsDeLigne(ligne)) compter(releve, a, projet);
  }
  return Object.fromEntries(Object.entries(releve).map(([c, r]) => [c, { ...r, sessions: r.sessions.size, projets: r.projets.size }]));
}

/** Le relevé en Markdown : une ligne par commande appelée (total, puis une colonne par dossier), puis les commandes documentées jamais appelées. */
export function rendre(releves) {
  const noms = Object.keys(releves);
  const commandes = [...new Set(noms.flatMap((n) => Object.keys(releves[n])))];
  const total = (c) => noms.reduce((s, n) => s + (releves[n][c]?.appels ?? 0), 0);
  commandes.sort((a, b) => total(b) - total(a) || a.localeCompare(b));
  const dernier = (c) => noms.map((n) => releves[n][c]?.dernier ?? '').sort().at(-1).slice(0, 10);
  const lignes = [
    `| Commande | appels | ${noms.map((n) => `\`${n}\``).join(' | ')} | sessions | projets | dernier appel | documentée |`,
    `|---|---|${noms.map(() => '---|').join('')}---|---|---|---|`,
    ...commandes.map((c) => {
      const s = (k) => noms.reduce((x, n) => x + (releves[n][c]?.[k] ?? 0), 0);
      return `| \`${c}\` | ${total(c)} | ${noms.map((n) => releves[n][c]?.appels ?? 0).join(' | ')} | ${s('sessions')} | ${s('projets')} | ${dernier(c)} | ${DOCUMENTEES.has(c) ? 'oui' : 'non'} |`;
    }),
  ];
  const jamais = COMMANDES_DOCUMENTEES.filter((c) => total(c) === 0);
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
