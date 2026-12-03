// Lecture d'un texte bash pour le relevé des appels réels (L1032) : scripts/appels-reels.mjs y cherche les commandes qui lancent cadence ou raf.
// RÈGLE DE CONCEPTION : dans le doute, le relevé COMPTE. Un surcompte est sans risque ; un faux zéro ferait retirer une commande utilisée.
// Donc ici : aucune branche de `&&`, `||` ou d'un groupe n'est sautée (pas de court-circuit, `false && X` compte X) ; toute substitution `$(…)` ou
// `` `…` `` est jouée où qu'elle soit (mot, guillemets, calcul `$((…))`, cible de redirection, `<<<`, corps d'un heredoc non cité) ; le corps d'un
// heredoc et le texte d'un `<<<` sont gardés avec leur commande (`entrees`) : appels-reels.mjs les lit comme un script quand elle n'est pas connue
// pour ne prendre que du texte ; un heredoc jamais fermé est lu aussi comme des commandes.

/** Ce qui finit un mot hors guillemets. */
const METAS = new Set([' ', '\t', '\n', ';', '&', '|', '(', ')', '<', '>']);
const REDIRECTION = /^(?:<<<|<<-|<<|&>>|&>|>>|>&|>\||<&|<>|<\(|>\(|<|>)/;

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

  /** Après un saut de ligne : le corps d'un heredoc, jusqu'à sa ligne de fin (`ferme`), sinon toute la suite. */
  corps({ fin, tirets }) {
    const lignes = [];
    while (this.i < this.src.length) {
      const ligne = this.jusqua('\n');
      if ((tirets ? ligne.replace(/^\t+/, '') : ligne).trim() === fin) return { texte: lignes.join('\n'), ferme: true };
      lignes.push(ligne);
    }
    return { texte: lignes.join('\n'), ferme: false };
  }

  /**
   * `((…))` dont le premier `(` est en `debut` : l'indice après son `))`, ou -1 quand ses deux parenthèses fermantes ne se suivent pas (bash lit
   * alors des sous-shells, `((raf list) | wc -l)`). De l'arithmétique : `<<` n'y ouvre pas de heredoc.
   */
  finArithmetique(debut) {
    let profondeur = 0;
    for (let j = debut; j < this.src.length; j++) {
      profondeur += { '(': 1, ')': -1 }[this.src[j]] ?? 0;
      if (profondeur === 1 && this.src[j] === ')') return this.src[j + 1] === ')' ? j + 2 : -1;
    }
    return -1;
  }

  /** Le délimiteur d'un heredoc : ses textes cités résolus ; `cite` quand il est cité ou échappé (bash ne développe alors rien dans le corps). */
  delimiteur() {
    while (this.voir() === ' ' || this.voir() === '\t') this.i++;
    let fin = '';
    let cite = false;
    while (this.i < this.src.length && !METAS.has(this.voir())) {
      const c = this.voir();
      this.i++;
      cite ||= c === "'" || c === '"' || c === '\\';
      if (c === "'" || c === '"') fin += this.jusqua(c);
      else fin += c === '\\' ? this.src[this.i++] ?? '' : c;
    }
    return { fin, cite };
  }
}

const finCommande = (l) => l.finCommande();
const redirection = (l) => l.redirection();

/** Les jetons hors guillemets, le plus long d'abord : [texte, action, longueur consommée avant l'action]. */
const JETONS = [
  ['\\', (l) => l.echappement(), 0],
  ["$'", (l) => l.ansiC(), 2],
  ['$(', (l) => l.ajouter(l.substitution()), 0],
  ["'", (l) => l.ajouter(l.lx.jusqua("'")), 1],
  ['"', (l) => l.ajouter(l.developpe('"')), 1],
  ['`', (l) => l.ajouter(l.contre('`', '``')), 1],
  ['&&', finCommande, 2],
  ['||', finCommande, 2],
  ['|&', finCommande, 2],
  ['&>', redirection, 0],
  [';;', finCommande, 2],
  ['\n', (l) => l.finLigne(), 1],
  [';', finCommande, 1],
  ['&', finCommande, 1],
  ['|', finCommande, 1],
  ['(', (l) => l.parenthese(), 0],
  [')', finCommande, 1],
  ['<', redirection, 0],
  ['>', redirection, 0],
  [' ', (l) => l.finMot(), 1],
  ['\t', (l) => l.finMot(), 1],
];

/**
 * Une liste de commandes jusqu'à `fin` (`)` d'un `$(` ou d'un sous-shell, `` ` ``, ou la fin du texte). `sortie` : toutes ses commandes simples,
 * dans l'ordre du texte, celles d'une substitution avant la commande qui la porte. Aucune n'est sautée.
 */
class Liste {
  constructor(lx, fin) {
    Object.assign(this, { lx, fin, sortie: [], mots: [], mot: null, cible: null });
  }

  lire() {
    while (this.lx.i < this.lx.src.length) {
      if (this.fin && this.lx.voir() === this.fin) {
        this.lx.i++;
        break;
      }
      this.pas();
    }
    this.finCommande();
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

  /** `#` en début de mot : la suite de la ligne n'est pas lue, le saut de ligne reste (il finit la commande). */
  commentaire() {
    const j = this.lx.src.indexOf('\n', this.lx.i);
    this.lx.i = j === -1 ? this.lx.src.length : j;
  }

  ajouter(texte) {
    this.mot = (this.mot ?? '') + texte;
  }

  /** Un mot fini : la cible d'une redirection n'est pas un mot de la commande, le texte d'un `<<<` est une de ses entrées. */
  finMot() {
    if (this.mot !== null) {
      if (this.cible === 'entree') this.entrees().push({ texte: this.mot, cite: true });
      else if (this.cible === null) this.mots.push(this.mot);
      this.cible = null;
    }
    this.mot = null;
  }

  /** Les entrées (heredocs, `<<<`) de la commande en cours. */
  entrees() {
    this.mots.entrees ??= [];
    return this.mots.entrees;
  }

  finCommande() {
    this.finMot();
    this.cible = null;
    if (this.mots.length > 0 || this.mots.entrees) this.sortie.push(this.mots);
    this.mots = [];
  }

  /** Fin de ligne : les corps des heredocs ouverts sur la ligne vont aux entrées de leur commande ; jamais fermé, le corps est aussi lu comme des commandes. */
  finLigne() {
    this.finCommande();
    for (const h of this.lx.heredocs.splice(0)) {
      const { texte, ferme } = this.lx.corps(h);
      h.entrees.push({ texte, cite: h.cite });
      if (!ferme) this.sortie.push(...commandesSimples(texte));
    }
  }

  /** Une liste imbriquée jusqu'à `fin` : ses commandes sont lancées avant la commande en cours ; rend `texte`, qui en tient lieu dans le mot. */
  contre(fin, texte) {
    this.sortie.push(...new Liste(this.lx, fin).lire());
    return texte;
  }

  /** `(` : un calcul `((…))`, sinon un sous-shell, qui finit la commande en cours. */
  parenthese() {
    const fin = this.lx.voir(1) === '(' ? this.lx.finArithmetique(this.lx.i) : -1;
    if (fin !== -1) return this.arithmetique(2, fin);
    this.lx.i++;
    this.finCommande();
    this.contre(')', '');
  }

  /** Un calcul jusqu'à `fin`, après les `debut` caractères qui l'ouvrent : aucune commande, sauf ses substitutions, jouées. */
  arithmetique(debut, fin) {
    const lx = this.lx;
    lx.i += debut;
    while (lx.i < fin) {
      if (lx.voir() === '$' && lx.voir(1) === '(') this.substitution();
      else if (lx.voir() === '`') {
        lx.i++;
        this.contre('`', '');
      } else lx.i++;
    }
    lx.i = Math.max(lx.i, fin);
    return '0';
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
    const fin = this.lx.voir(2) === '(' ? this.lx.finArithmetique(this.lx.i + 1) : -1;
    if (fin !== -1) return this.arithmetique(3, fin);
    this.lx.i += 2;
    return this.contre(')', '$()');
  }

  /**
   * Un texte que bash développe (entre guillemets doubles, corps d'un heredoc non cité), jusqu'à `fin` ou la fin du texte : échappements résolus,
   * `$(…)`, `$((…))` et `` `…` `` joués ; `i` après le guillemet ouvrant.
   */
  developpe(fin) {
    const lx = this.lx;
    let texte = '';
    while (lx.i < lx.src.length && lx.voir() !== fin) {
      const c = lx.voir();
      if (c === '$' && lx.voir(1) === '(') texte += this.substitution();
      else if (c === '`') {
        lx.i++;
        this.contre('`', '');
      } else {
        texte += c === '\\' ? lx.voir(1) : c;
        lx.i += c === '\\' ? 2 : 1;
      }
    }
    lx.i++;
    return texte;
  }

  /**
   * Une redirection : sa cible est lue comme un mot (ses substitutions jouées) mais n'entre pas dans la commande ; un heredoc note son délimiteur et
   * les entrées de sa commande ; le texte d'un `<<<` devient une entrée ; `<(…)` et `>(…)` sont des substitutions.
   */
  redirection() {
    if (this.mot !== null && /^\d+$/.test(this.mot)) this.mot = null;
    else this.finMot();
    const lx = this.lx;
    const op = REDIRECTION.exec(lx.src.slice(lx.i, lx.i + 3))[0];
    lx.i += op.length;
    if (op.endsWith('(')) return void this.contre(')', '');
    if (op === '<<' || op === '<<-') lx.heredocs.push({ ...lx.delimiteur(), tirets: op === '<<-', entrees: this.entrees() });
    else this.cible = op === '<<<' ? 'entree' : 'fichier';
  }
}

/**
 * Les commandes simples (listes de mots, textes cités résolus) qu'un texte bash peut lancer, dans l'ordre du texte : les substitutions d'une
 * commande avant elle. Une commande qui reçoit un heredoc ou un `<<<` porte `entrees` : [{ texte, cite }] (`cite` : bash n'y développe rien, ou
 * c'est déjà fait). Ni variables, ni alias ne sont développés ici : c'est une lecture du texte, pas une exécution.
 */
export function commandesSimples(src) {
  return new Liste(new Lecteur(src), null).lire();
}

/** Les commandes simples des substitutions d'un texte que bash développe sans le lancer (corps d'un heredoc non cité). */
export function substitutionsDe(texte) {
  const liste = new Liste(new Lecteur(texte), null);
  liste.developpe(null);
  return liste.sortie;
}
