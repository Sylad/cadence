// L1135 : une commande de porte lue comme bash la lit, en arbre — liste (; & saut de ligne) → chaîne && || → tube → commande simple ou composée
// (sous-shell, groupe, if, boucles, fonction). scripts/outils-porte.mjs y cherche les outils dont l'absence ferait échouer la porte. Ce qui n'est pas lu
// jusqu'au bout (heredoc jamais fermé, parenthèse en trop, mot réservé manquant) lève Illisible : rien n'est deviné. JavaScript sans dépendance ; sa
// déclaration est arbre-shell.d.mts.

const OPERATEURS = ['&&', '||', ';;', '|&', ';', '|', '&', '(', ')', '\n'];
const FIN_MOT = /[\s;|&()<>]/;
// une redirection en début de jeton : `2>&1`, `&>log`, `>>log`, `<in`, `<<<mot` ; `<<` ouvre un heredoc, dont le corps est sauté
const REDIRECTION = /^(?:\d+|&)?(?:>>|>&|>\||<<<|<<-?|<&|<>|>|<)/;
const HEREDOC = /^\d*<<-?$/;
export const ASSIGNATION = /^[A-Za-z_]\w*\+?=/;

/** Une commande qu'on ne sait pas lire sûrement : aucun de ses outils n'est cherché. */
export class Illisible extends Error {}

/** Après `$`, `<`, `>` ou une apostrophe inverse : l'indice qui suit la substitution (parenthèses ou accolades équilibrées), sinon le caractère suivant. */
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

/** Un mot à partir de `c.i` : { mot, litteral, brut } ; `litteral` faux quand bash le changerait (variable, substitution, motif, tilde) ; `brut` : tel qu'écrit. */
function mot(c) {
  const debut = c.i;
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
  return { mot: v, litteral: litteral && (!motif || v === '['), brut: c.s.slice(debut, c.i) };
}

/** Le corps d'un heredoc, sauté jusqu'à la ligne de son délimiteur ; jamais fermé : la commande est tronquée, donc illisible. */
function sauterCorps(c, h) {
  while (c.i < c.s.length) {
    const f = c.s.indexOf('\n', c.i), fin = f < 0 ? c.s.length : f, ligne = c.s.slice(c.i, fin);
    c.i = Math.min(fin + 1, c.s.length);
    if ((h.tabs ? ligne.replace(/^\t+/, '') : ligne) === h.delimiteur) return;
  }
  c.tronque = true;
}

/** Une redirection à partir de `c.i` ; un heredoc lit son délimiteur tout de suite (`sansCible`), son corps au saut de ligne suivant. */
function redirection(c, r) {
  c.i += r.length;
  if (!HEREDOC.test(r)) return { redir: r };
  while (c.s[c.i] === ' ' || c.s[c.i] === '\t') c.i++;
  c.heredocs.push({ delimiteur: mot(c).mot, tabs: r.endsWith('-') });
  return { redir: r, sansCible: true };
}

/** Un blanc, une ligne continuée ou un commentaire à `c.i` : sauté (true). */
function blanc(c) {
  const ch = c.s[c.i];
  if (ch === ' ' || ch === '\t' || ch === '\r') c.i++;
  else if (ch === '\\' && c.s[c.i + 1] === '\n') c.i += 2;
  else if (ch === '#') { const f = c.s.indexOf('\n', c.i); c.i = f < 0 ? c.s.length : f; }
  else return false;
  return true;
}

/** Le saut de ligne après lequel viennent les corps des heredocs ouverts sur la ligne. */
function sautAvecCorps(c) {
  c.i++;
  for (const h of c.heredocs.splice(0)) sauterCorps(c, h);
  return { op: '\n' };
}

/** Le jeton suivant (undefined : blanc ou commentaire sauté). */
function jetonSuivant(c) {
  const ch = c.s[c.i];
  if (blanc(c)) return undefined;
  if (ch === '\n' && c.heredocs.length) return sautAvecCorps(c);
  // <(cmd), >(cmd) : un mot que bash remplace, ses commandes ne sont pas lues
  if ((ch === '<' || ch === '>') && c.s[c.i + 1] === '(') { c.i = apresSubstitution(c.s, c.i); return { mot: '', litteral: false, brut: '' }; }
  const r = REDIRECTION.exec(c.s.slice(c.i));
  if (r) return redirection(c, r[0]);
  const op = OPERATEURS.find((o) => c.s.startsWith(o, c.i));
  if (op) { c.i += op.length; return { op }; }
  return mot(c);
}

/** Les jetons d'une commande de shell, chacun avec sa position `pos` ; lève Illisible quand un heredoc n'est jamais fermé. */
function jetons(s) {
  const c = { s, i: 0, heredocs: [], tronque: false }, out = [];
  while (c.i < s.length) {
    const pos = c.i, j = jetonSuivant(c);
    if (j) out.push({ ...j, pos });
  }
  if (c.tronque || c.heredocs.length) throw new Illisible('heredoc jamais fermé');
  return out;
}

// ── l'arbre de la commande : liste (; & saut de ligne) → chaîne && || → tube → commande simple ou composée ──

const FERMANTS = new Set(['then', 'else', 'elif', 'fi', 'do', 'done', 'esac', '}']);
const estSeparateur = (t) => t?.op === ';' || t?.op === '\n';
const sauterLignes = (p) => { while (p.t[p.i]?.op === '\n') p.i++; };

/** Le mot réservé ou l'opérateur `x` attendu ici (sauf après un `case`, où la lecture s'est arrêtée). */
function attendre(p, x) {
  const t = p.t[p.i];
  if (p.coupe) return;
  if (t?.op !== x && t?.brut !== x) throw new Illisible(`${x} attendu`);
  p.i++;
}

/** Une liste de chaînes jusqu'à un fermant (mot réservé, parenthèse) ou la fin : [{ n, fond }], `fond` pour une chaîne lancée par `&`. */
function liste(p) {
  const items = [];
  for (;;) {
    while (estSeparateur(p.t[p.i])) p.i++;
    const t = p.t[p.i];
    if (!t || t.op === ')' || FERMANTS.has(t.brut)) return items;
    const n = chaine(p), s = p.t[p.i], fond = s?.op === '&';
    if (fond) p.i++;
    else if (s && !estSeparateur(s) && s.op !== ')' && !FERMANTS.has(s.brut)) throw new Illisible('jeton inattendu');
    items.push({ n, fond });
  }
}

/** Une chaîne `a && b || c` : ses tubes et les opérateurs entre eux. */
function chaine(p) {
  const tubes = [tube(p)], ops = [];
  while (p.t[p.i]?.op === '&&' || p.t[p.i]?.op === '||') {
    ops.push(p.t[p.i++].op);
    sauterLignes(p);
    tubes.push(tube(p));
  }
  return { tubes, ops };
}

/** Un tube `! a | b` : `non` quand son code est inversé. */
function tube(p) {
  let non = false;
  while (p.t[p.i]?.brut === '!') { non = true; p.i++; }
  const cmds = [commande(p)];
  while (p.t[p.i]?.op === '|' || p.t[p.i]?.op === '|&') {
    p.i++;
    sauterLignes(p);
    cmds.push(commande(p));
  }
  return { non, cmds };
}

/** Les redirections qui suivent une commande composée (`done > log`). */
function redirections(p) {
  while (p.t[p.i]?.redir) p.i += !p.t[p.i].sansCible && p.t[p.i + 1]?.mot !== undefined ? 2 : 1;
}

/** Les jetons sautés jusqu'au mot `fin` compris (`]]`, ou le `do` d'un for) ; absent : tout le reste. */
function sauterJusqua(p, fin) {
  while (p.i < p.t.length && p.t[p.i].brut !== fin) p.i++;
  p.i = Math.min(p.i + 1, p.t.length);
}

/** `(( … ))` : sauté jusqu'à sa parenthèse fermante (une arithmétique n'appelle aucun outil). */
function arithmetique(p) {
  let n = 0;
  for (; p.i < p.t.length; p.i++) {
    if (p.t[p.i].op === '(') n++;
    else if (p.t[p.i].op === ')' && --n === 0) { p.i++; break; }
  }
  return { type: 'rien' };
}

/** if … fi, while/until … done : chaque liste (conditions, branches, corps), aucune n'étant jouée à coup sûr. */
function conditionnelle(p, ouvre) {
  const listes = [];
  p.i++;
  if (ouvre !== 'if') {
    listes.push(liste(p)); attendre(p, 'do'); listes.push(liste(p)); attendre(p, 'done');
    return { type: 'si', listes };
  }
  listes.push(liste(p)); attendre(p, 'then'); listes.push(liste(p));
  while (p.t[p.i]?.brut === 'elif') { p.i++; listes.push(liste(p)); attendre(p, 'then'); listes.push(liste(p)); }
  if (p.t[p.i]?.brut === 'else') { p.i++; listes.push(liste(p)); }
  attendre(p, 'fi');
  return { type: 'si', listes };
}

/** La définition d'une fonction, `p.i` sur le premier jeton de son corps. */
function fonction(p, nom) {
  sauterLignes(p);
  return { type: 'fonction', nom, corps: commande(p) };
}

/** `function f { … }`, `function f() { … }`. */
function fonctionNommee(p) {
  const nom = p.t[p.i + 1]?.mot;
  if (nom === undefined) throw new Illisible('function sans nom');
  p.i += 2;
  if (p.t[p.i]?.op === '(' && p.t[p.i + 1]?.op === ')') p.i += 2;
  return fonction(p, nom);
}

/** `for x in …; do … done`, `select` : la liste des mots sautée, le corps lu. */
function boucleFor(p) {
  sauterJusqua(p, 'do');
  const l = liste(p);
  attendre(p, 'done');
  return { type: 'si', listes: [l] };
}

/** `{ … }`. */
function groupe(p) {
  p.i++;
  const l = liste(p);
  attendre(p, '}');
  return { type: 'groupe', l };
}

/** Une commande composée qui commence par le mot réservé `t.brut`, null pour une commande simple. */
function composee(p, t) {
  switch (t.brut) {
    case '{': return groupe(p);
    case 'if': case 'while': case 'until': return conditionnelle(p, t.brut);
    case 'for': case 'select': return boucleFor(p);
    case '[[': sauterJusqua(p, ']]'); return { type: 'rien' };
    // case : ses motifs ne sont pas des commandes, la lecture s'arrête là
    case 'case': p.coupe = true; p.i = p.t.length; return { type: 'arret' };
    case 'function': return fonctionNommee(p);
    default: return null;
  }
}

/** Une commande simple : ses mots sans les assignations en tête (gardées dans `assignations`) ni les redirections. */
function simple(p) {
  const mots = [], assignations = [];
  for (; p.i < p.t.length && !p.t[p.i].op; p.i++) {
    const t = p.t[p.i];
    if (t.redir) {
      if (!t.sansCible && p.t[p.i + 1]?.mot !== undefined) p.i++; // la cible de la redirection
    } else if (!mots.length && ASSIGNATION.test(t.brut)) {
      assignations.push(t.brut); // FOO="$X" mvn : l'assignation n'est pas la commande
    } else {
      mots.push(t);
    }
  }
  const definit = mots.length === 1 && !assignations.length && p.t[p.i]?.op === '(' && p.t[p.i + 1]?.op === ')'; // f() { … }
  if (!definit) return { type: 'simple', mots, assignations };
  p.i += 2;
  return fonction(p, mots[0].mot);
}

/** Une commande : sous-shell, arithmétique, commande composée ou commande simple. */
function commande(p) {
  const t = p.t[p.i];
  if (!t && p.coupe) return { type: 'rien' };
  if (!t) throw new Illisible('commande attendue');
  if (t.op === '(') {
    if (p.t[p.i + 1]?.op === '(' && p.t[p.i + 1].pos === t.pos + 1) return arithmetique(p);
    p.i++;
    const l = liste(p);
    attendre(p, ')');
    redirections(p);
    return { type: 'sous', l };
  }
  if (t.op) throw new Illisible(`${t.op} inattendu`);
  const c = composee(p, t);
  if (c) redirections(p);
  return c ?? simple(p);
}

/** L'arbre d'une commande de porte ; lève Illisible quand elle n'est pas lue jusqu'au bout. */
export function analyser(s) {
  const p = { t: jetons(s), i: 0, coupe: false }, l = liste(p);
  if (p.i < p.t.length) throw new Illisible('fermant sans ouvrant');
  return l;
}
