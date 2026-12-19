// L1270 (D-113) : la garde des tests qui jugent un temps réel ou une part de processeur. 14 passages rouges sur 49 de la CI de main venaient de tests
// qui comparaient à un seuil une durée mesurée (performance.now, Date.now), une part de processeur (process.cpuUsage) ou l'horloge d'une page : verts
// sur une machine libre, rouges sur une machine chargée. Un test juge des événements (horloge injectée, compte d'événements), pas la vitesse de la machine.
//
// La lecture est syntaxique (l'arbre de TypeScript), fichier par fichier :
// - un INSTANT : un appel de performance.now ou Date.now (sauf, pour Date.now, dans un fichier qui pose une horloge simulée : vi.useFakeTimers,
//   vi.setSystemTime), ou une variable qui en reçoit un tel quel (`const t0 = performance.now()`) ;
// - une DURÉE (la source) : la différence de deux instants (`performance.now() - t0`), un appel de process.cpuUsage, process.hrtime,
//   process.uptime ou process.resourceUsage, ou un texte (littéral, gabarit) joué dans une page qui lit son horloge (performance.now(), Date.now(),
//   timeline.currentTime). Un instant seul (l'heure d'une fixture, un instant comparé à un autre) n'en est pas une ;
// - un nom TEINTÉ : une variable, une fonction ou un tableau dont la valeur vient d'une durée ou d'un nom teinté (initialisation, affectation,
//   `push`, corps d'une fonction), jusqu'au point fixe ; la portée n'est pas suivie (un même nom ailleurs dans le fichier l'est aussi) ;
// - un JUGEMENT : `expect(x)` suivi de toBeLessThan, toBeLessThanOrEqual, toBeGreaterThan, toBeGreaterThanOrEqual ou toBeCloseTo (`.not` compris),
//   quand `x` ou le seuil est teinté ; ou `expect(a < b)` (et <=, >, >=) dont un côté l'est.
// Les jugements d'avant L1270 sont comptés par fichier dans EXCEPTIONS : un compte qui monte, ou un fichier neuf, est refusé ; un compte qui baisse
// demande de baisser l'exception. Test : test/tests-temps-reel-l1270.test.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const APPELS_INSTANTS = new Set(['performance.now', 'Date.now']);
const APPELS_DUREES = new Set(['process.cpuUsage', 'process.hrtime', 'process.hrtime.bigint', 'process.uptime', 'process.resourceUsage']);
const TEXTES_SOURCES = /\b(?:performance\.now|Date\.now)\s*\(|\btimeline\.currentTime\b/;
const HORLOGE_SIMULEE = /\bvi\.(?:useFakeTimers|setSystemTime)\s*\(/;
const MATCHERS = new Set(['toBeLessThan', 'toBeLessThanOrEqual', 'toBeGreaterThan', 'toBeGreaterThanOrEqual', 'toBeCloseTo']);
const { LessThanToken, LessThanEqualsToken, GreaterThanToken, GreaterThanEqualsToken } = ts.SyntaxKind;
const COMPARAISONS = new Set([LessThanToken, LessThanEqualsToken, GreaterThanToken, GreaterThanEqualsToken]);

/** Le conseil que donne un refus. */
export const CONSEIL = 'horloge injectée (vi.useFakeTimers, une heure passée en paramètre, un `sleep` posé dans le PATH)'
  + ' ou compte d\'événements, jamais un seuil de temps réel';

/**
 * Les jugements de temps réel d'avant L1270, par fichier, gardés : chacun est une mesure que la CI de main n'a pas vue rouge dans les 49 passages relus
 * par L1270, ou qui ne compare pas une durée (un instant noté entre deux lectures de l'horloge). Un fichier absent n'en a aucun.
 */
export const EXCEPTIONS = {
  'test/deliver.test.ts': 1,
  'test/environnement-revue-11-12-l1061.test.ts': 4,
  'test/golden-master-l1032.test.ts': 1,
  'test/moteur-lots-l1081.test.ts': 1,
  'test/outils-porte-l1135.test.ts': 1,
  'test/plan-lock-l468.test.ts': 1,
  'test/salle-maquette-l1126.test.ts': 1,
  'test/salle-moteur-l1126.test.ts': 1,
  'test/second-relecteur-l1059.test.ts': 1,
  'test/service-version-l984.test.ts': 1,
  'test/session-delais-ecriture.test.ts': 1,
  'v2/test/banc-mini-blue-l901.test.ts': 1,
  'v2/test/banc-parallele-l902.test.ts': 2,
  'v2/test/ecran-l993.test.ts': 1,
  'v2/test/ecran-wayland-plein-l1094.test.ts': 5,
  'v2/test/fuites.test.ts': 1,
  'v2/test/preparer.test.ts': 1,
  'v2/test/run-outils-l1135.test.ts': 1,
  'v2/test/run-reponse-fond-l1058.test.ts': 1,
};

const texteAppel = (e) => (ts.isPropertyAccessExpression(e) ? `${texteAppel(e.expression)}.${e.name.text}` : ts.isIdentifier(e) ? e.text : '');
const sansParentheses = (n) => (ts.isParenthesizedExpression(n) ? sansParentheses(n.expression) : n);
const estTexte = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)
  || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n);
const estFonction = (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n);
const estMoins = (n) => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.MinusToken;
const estAffectation = (n) => ts.isBinaryExpression(n)
  && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
/** Le nom d'une propriété (`x.duree`, `{ duree: 1 }`) n'est pas la variable `duree`. */
const nomDePropriete = (n) => {
  const p = n.parent;
  return Boolean(p && ((ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n)));
};
const cle = (e) => {
  if (e.propertyName && (ts.isIdentifier(e.propertyName) || ts.isStringLiteral(e.propertyName))) return e.propertyName.text;
  return ts.isIdentifier(e.name) ? e.name.text : undefined;
};
const AJOUTS = new Set(['push', 'unshift', 'set', 'add']);

/** La lecture d'un fichier : ses instants, ses noms teintés, les propriétés d'objet qui reçoivent une durée. */
function lecteur(source) {
  const dateSimulee = HORLOGE_SIMULEE.test(source);
  const teintes = new Set(), instants = new Set();
  /** Les propriétés d'objet qui reçoivent une durée (`{ duree: Date.now() - debut }`) : seules elles teintent un nom pris par déstructuration. */
  const proprietes = new Set();
  const appelInstant = (n) => {
    if (!ts.isCallExpression(n)) return false;
    const nom = texteAppel(n.expression);
    return APPELS_INSTANTS.has(nom) && !(dateSimulee && nom === 'Date.now');
  };
  const estInstant = (n) => { const x = sansParentheses(n); return appelInstant(x) || (ts.isIdentifier(x) && instants.has(x.text)); };
  const estSource = (n, dansFonction) => (ts.isCallExpression(n) && APPELS_DUREES.has(texteAppel(n.expression)))
    || (estMoins(n) && estInstant(n.left) && estInstant(n.right))
    || (estTexte(n) && !dansFonction && TEXTES_SOURCES.test(n.text));
  /** Vrai quand `n` contient une durée ou un nom teinté. Un texte de page dans le corps d'une fonction (une attente bornée, `attendreQue`) n'en est pas une. */
  const teinte = (n, dansFonction = false) => {
    if (!n) return false;
    if (estSource(n, dansFonction)) return true;
    if (ts.isIdentifier(n) && teintes.has(n.text)) return !nomDePropriete(n);
    const dedans = dansFonction || estFonction(n);
    return ts.forEachChild(n, (c) => (teinte(c, dedans) ? true : undefined)) === true;
  };
  const noms = (b) => {
    if (ts.isIdentifier(b)) return [b.text];
    if (ts.isObjectBindingPattern(b)) return b.elements.flatMap((e) => (proprietes.has(cle(e)) ? noms(e.name) : []));
    if (ts.isArrayBindingPattern(b)) return b.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : noms(e.name)));
    return [];
  };
  const relever = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && appelInstant(sansParentheses(n.initializer))) instants.add(n.name.text);
    if (estAffectation(n) && ts.isIdentifier(n.left) && appelInstant(sansParentheses(n.right))) instants.add(n.left.text);
    ts.forEachChild(n, relever);
  };
  /** Les propriétés d'objet que teint le nœud `n` (`{ duree: … }`, `{ duree }`). */
  const proprietesDe = (n) => {
    if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && teinte(n.initializer)) return [n.name.text];
    if (ts.isShorthandPropertyAssignment(n) && teintes.has(n.name.text)) return [n.name.text];
    return [];
  };
  /** Le tableau ou l'ensemble qui reçoit une durée (`fenetres.push({ part })`). */
  const recoit = (n) => {
    const e = ts.isCallExpression(n) ? n.expression : undefined;
    const ajout = e && ts.isPropertyAccessExpression(e) && AJOUTS.has(e.name.text) && ts.isIdentifier(e.expression);
    return ajout && n.arguments.some((a) => teinte(a)) ? [e.expression.text] : [];
  };
  /** Les variables et fonctions que teint le nœud `n`. */
  const nomsDe = (n) => {
    if (ts.isVariableDeclaration(n) && n.initializer && teinte(n.initializer)) return noms(n.name);
    if (ts.isFunctionDeclaration(n) && n.name && n.body && teinte(n.body)) return [n.name.text];
    if (estAffectation(n) && ts.isIdentifier(n.left) && teinte(n.right)) return [n.left.text];
    return recoit(n);
  };
  /** Un passage sur l'arbre : vrai quand un nom neuf a été teint. */
  const propager = (racine) => {
    let neuf = false;
    const visiter = (n) => {
      for (const [dans, liste] of [[teintes, nomsDe(n)], [proprietes, proprietesDe(n)]]) {
        for (const x of liste) if (!dans.has(x)) { dans.add(x); neuf = true; }
      }
      ts.forEachChild(n, visiter);
    };
    visiter(racine);
    return neuf;
  };
  return { teinte, relever, propager };
}

/** Le premier matcher de comparaison chaîné à `expect(…)` (`.not` compris), son appel. */
const appelDuMatcher = (expectation) => {
  for (let c = expectation.parent; c && ts.isPropertyAccessExpression(c); c = c.parent) {
    if (MATCHERS.has(c.name.text)) return ts.isCallExpression(c.parent) ? c.parent : undefined;
  }
  return undefined;
};

/** Les jugements de temps réel de `source` (le texte d'un fichier de test) : `{ ligne, texte }` pour chacun, dans l'ordre du fichier. */
export function jugementsTempsReel(source, fichier = 'test.ts') {
  const sf = ts.createSourceFile(fichier, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const { teinte, relever, propager } = lecteur(source);
  relever(sf);
  while (propager(sf));
  const jugements = [];
  const visiter = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'expect' && n.arguments.length > 0) {
      const arg = n.arguments[0];
      const appel = appelDuMatcher(n);
      const compare = ts.isBinaryExpression(arg) && COMPARAISONS.has(arg.operatorToken.kind) && teinte(arg);
      if (compare || (appel && (teinte(arg) || appel.arguments.some((a) => teinte(a))))) {
        const { line } = sf.getLineAndCharacterOfPosition(n.getStart(sf));
        jugements.push({ ligne: line + 1, texte: (appel ?? n).getText(sf).split('\n')[0].slice(0, 160) });
      }
    }
    ts.forEachChild(n, visiter);
  };
  visiter(sf);
  return jugements;
}

/** Les fichiers de test du dépôt (test/ et v2/test/, *.test.ts), relatifs à `racine`. */
export function fichiersDeTest(racine) {
  const out = [];
  const parcourir = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) parcourir(p);
      else if (e.name.endsWith('.test.ts')) out.push(relative(racine, p));
    }
  };
  for (const d of ['test', join('v2', 'test')]) parcourir(join(racine, d));
  return out.sort();
}

/**
 * Le relevé du dépôt contre `exceptions` : `refus` (un fichier dont le compte dépasse son exception, ses jugements nommés) et `aBaisser` (un compte
 * sous son exception, ou une exception sans fichier). Rend aussi `comptes`, { fichier → nombre } des fichiers qui en ont.
 */
export function releve(racine, exceptions = EXCEPTIONS) {
  const comptes = {}, refus = [], aBaisser = [];
  const ici = 'scripts/tests-temps-reel.mjs';
  for (const f of fichiersDeTest(racine)) {
    const j = jugementsTempsReel(readFileSync(join(racine, f), 'utf8'), f);
    if (j.length > 0) comptes[f] = j.length;
    const permis = exceptions[f] ?? 0;
    const lignes = j.map((x) => `  ${f}:${x.ligne} ${x.texte}`).join('\n');
    if (j.length > permis) refus.push(`${f} : ${j.length} jugement(s) de temps réel, ${permis} permis — ${CONSEIL}\n${lignes}`);
    else if (j.length < permis && j.length > 0) aBaisser.push(`${f} : ${j.length} jugement(s) de temps réel, l'exception en permet ${permis} : la baisser dans ${ici}`);
  }
  for (const [f, permis] of Object.entries(exceptions)) {
    if (!(f in comptes) && permis > 0) {
      aBaisser.push(`${f} : aucun jugement de temps réel (ou fichier absent), l'exception en permet ${permis} : la retirer de ${ici}`);
    }
  }
  return { comptes, refus, aBaisser };
}
