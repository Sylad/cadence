// L1270 (D-113) : la garde des tests qui jugent un temps réel ou une part de processeur. 14 passages rouges sur 49 de la CI de main venaient de tests
// qui comparaient à un seuil une durée mesurée (performance.now, Date.now), une part de processeur (process.cpuUsage) ou l'horloge d'une page : verts
// sur une machine libre, rouges sur une machine chargée. Un test juge des événements (horloge injectée, compte d'événements), pas la vitesse de la machine.
//
// La lecture est syntaxique (l'arbre de TypeScript), fichier par fichier (tout .ts de test/ et v2/test/, aides comprises) :
// - un INSTANT : performance.now(), Date.now(), new Date().getTime(), +new Date() (`globalThis.` compris), une variable ou une propriété qui en
//   reçoit un tel quel (`const t0 = …`, `{ t0: … }`). Date ne l'est pas sous une horloge simulée qui la remplace (vi.useFakeTimers() sans `toFake`
//   ou dont `toFake` nomme 'Date', vi.setSystemTime) posée dans le même `it`, le même `describe` (beforeEach compris) ou au niveau du fichier ;
// - une DURÉE (la source) : la différence de deux instants, ou d'un appel d'instant et d'un nom (`performance.now() - t0`, t0 paramètre), un appel de process.cpuUsage, process.hrtime, process.uptime ou process.resourceUsage
//   (importés ou déstructurés compris), ou un code joué ailleurs (argument de eval, evaluate, waitForFunction…, propriété `expression`, élément qui
//   suit `-e` dans les arguments d'un `node -e`, ou variable passée à l'un d'eux) qui lit son horloge (performance.now(), Date.now(), timeline.currentTime). Un instant seul n'en est pas une ;
// - un nom TEINTÉ : une variable, une fonction ou un tableau dont la valeur vient d'une durée ou d'un nom teinté (initialisation, affectation,
//   `push`, corps d'une fonction), jusqu'au point fixe ; la portée n'est pas suivie (un même nom ailleurs dans le fichier l'est aussi) ;
// - un JUGEMENT : `expect(x)` ou `expect.soft(x)` suivi de toBeLessThan(OrEqual), toBeGreaterThan(OrEqual) ou toBeCloseTo (`.not` compris), quand
//   `x` ou le seuil est teinté ; `expect(a < b)` (et <=, >, >=) dont un côté l'est ; `assert(…)`, `assert.ok(…)` d'une telle comparaison,
//   assert.isBelow, isAbove, isAtMost, isAtLeast, closeTo ou approximately d'un argument teinté.
// Les jugements d'avant L1270 sont listés par fichier, par leur texte, dans EXCEPTIONS : un jugement absent de la liste (neuf, ou qui en remplace un
// ancien) est refusé ; un texte de la liste qui n'est plus jugé est à retirer. Test : test/tests-temps-reel-l1270.test.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const APPELS_INSTANTS = new Set(['performance.now', 'Date.now']);
const APPELS_DUREES = new Set(['process.cpuUsage', 'process.hrtime', 'process.hrtime.bigint', 'process.uptime', 'process.resourceUsage']);
const MODULES = { 'process': 'process', 'node:process': 'process', 'perf_hooks': '', 'node:perf_hooks': '' };
const GLOBAUX = /^(?:globalThis|window|self|global)\./;
const TEXTES_SOURCES = /\b(?:performance\.now|Date\.now)\s*\(|\btimeline\.currentTime\b/;
const EVALS = new Set(['eval', 'evaluate', 'evaluateHandle', 'waitForFunction', 'executeScript', '$eval', '$$eval']);
const MATCHERS = new Set(['toBeLessThan', 'toBeLessThanOrEqual', 'toBeGreaterThan', 'toBeGreaterThanOrEqual', 'toBeCloseTo']);
const ASSERTS_NOMBRES = new Set(['isBelow', 'isAbove', 'isAtMost', 'isAtLeast', 'closeTo', 'approximately']);
const { LessThanToken, LessThanEqualsToken, GreaterThanToken, GreaterThanEqualsToken } = ts.SyntaxKind;
const COMPARAISONS = new Set([LessThanToken, LessThanEqualsToken, GreaterThanToken, GreaterThanEqualsToken]);
const BLOCS = new Set(['it', 'test', 'describe']);
const AJOUTS = new Set(['push', 'unshift', 'set', 'add']);

/** Le conseil que donne un refus. */
export const CONSEIL = 'horloge injectée (vi.useFakeTimers, une heure passée en paramètre, un `sleep` posé dans le PATH)'
  + ' ou compte d\'événements, jamais un seuil de temps réel';

/**
 * Les jugements de temps réel d'avant L1270, par fichier et par texte (la première ligne de l'appel du matcher), gardés : chacun est une mesure que
 * la CI de main n'a pas vue rouge dans les 49 passages relus par L1270, ou qui ne compare pas une durée (un instant noté entre deux lectures).
 */
export const EXCEPTIONS = {
  'test/deliver.test.ts': [
    'expect(returnedAt - seenAt).toBeGreaterThanOrEqual(500)',
  ],
  'test/environnement-revue-11-12-l1061.test.ts': [
    'expect(Date.now() - debut).toBeGreaterThanOrEqual(400)',
    'expect(Date.now() - t, `marque « ${marque} »`).toBeLessThan(300)',
    'expect(Date.now() - debut).toBeGreaterThanOrEqual(300)',
    'expect(Date.now() - debut).toBeLessThan(5000)',
  ],
  'test/golden-master-l1032.test.ts': [
    'expect(Number(ecoule)).toBeGreaterThanOrEqual(80)',
  ],
  'test/moteur-lots-l1081.test.ts': [
    'expect(Date.now() - t).toBeLessThan(10_000)',
  ],
  'test/outils-porte-l1135.test.ts': [
    'expect(Date.now() - t).toBeLessThan(2_500)',
  ],
  'test/plan-lock-l468.test.ts': [
    'expect(Date.now() - t0).toBeGreaterThanOrEqual(150)',
  ],
  'test/salle-maquette-l1126.test.ts': [
    'expect(await n.eval<number>(`performance.now()`)).toBeLessThan(3_000)',
  ],
  'test/salle-moteur-l1126.test.ts': [
    'expect(durees[2], `lectures : ${durees.map((x) => x.toFixed(1)).join(\', \')} ms`).toBeLessThan(200)',
  ],
  'test/second-relecteur-l1059.test.ts': [
    'expect(Date.now() - debut).toBeLessThan(10_000)',
  ],
  'test/service-version-l984.test.ts': [
    'expect(performance.now() - t0).toBeLessThan(3_000 + delaiSousCharge(2_000))',
  ],
  'test/session-delais-ecriture.test.ts': [
    'expect(performance.now() - t0).toBeGreaterThanOrEqual(2_900)',
  ],
  'v2/test/banc-mini-blue-l901.test.ts': [
    'expect(Date.now() - debut).toBeLessThan(15_000)',
  ],
  'v2/test/banc-parallele-l902.test.ts': [
    'expect(Date.now() - t0).toBeLessThan(60_000)',
    'expect(Date.now() - t0).toBeLessThan(25_000)',
  ],
  'v2/test/ecran-l993.test.ts': [
    'expect(Date.now() - t).toBeLessThan(20_000)',
  ],
  'v2/test/ecran-wayland-plein-l1094.test.ts': [
    'expect(Date.now() - t).toBeLessThan(5_000)',
    'expect(Date.now() - t).toBeGreaterThanOrEqual(450)',
    'expect(Date.now() - t).toBeLessThan(5_000)',
    'expect(Date.now() - t).toBeLessThan(2_000)',
    'expect(Date.now() - t).toBeLessThan(20_000)',
  ],
  'v2/test/fuites.test.ts': [
    'expect(performance.now() - t0).toBeLessThan(1000)',
  ],
  'v2/test/preparer.test.ts': [
    'expect(Date.now() - t0).toBeLessThan(40_000)',
  ],
  'v2/test/run-outils-l1135.test.ts': [
    'expect(Date.now() - t).toBeLessThan(15_000)',
  ],
  'v2/test/run-reponse-fond-l1058.test.ts': [
    'expect(r.ms, r.sortie).toBeLessThan(RENDU_MS)',
  ],
};

const texteAppel = (e) => (ts.isPropertyAccessExpression(e) ? `${texteAppel(e.expression)}.${e.name.text}` : ts.isIdentifier(e) ? e.text : '');
const racineAppel = (e) => {
  let x = e;
  while (ts.isCallExpression(x) || ts.isPropertyAccessExpression(x)) x = x.expression;
  return ts.isIdentifier(x) ? x.text : '';
};
const sansParentheses = (n) => (ts.isParenthesizedExpression(n) ? sansParentheses(n.expression) : n);
const estTexte = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)
  || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n);
const estFonction = (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n);
const estMoins = (n) => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.MinusToken;
const estPlus = (n) => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken;
const estAffectation = (n) => ts.isBinaryExpression(n)
  && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
/** Un nom (variable, paramètre, propriété) : `Date.now() - t0` est une durée même quand `t0` est un paramètre, `Date.now() - 60_000` un instant. */
const estNom = (n) => ts.isIdentifier(n) || ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n);
const estComparaison = (n) => ts.isBinaryExpression(n) && COMPARAISONS.has(n.operatorToken.kind);
/** Le nom d'une propriété (`x.duree`, `{ duree: 1 }`) n'est pas la variable `duree`. */
const nomDePropriete = (n) => {
  const p = n.parent;
  return Boolean(p && ((ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n)));
};
const nomDe = (nom) => (nom && (ts.isIdentifier(nom) || ts.isStringLiteral(nom)) ? nom.text : undefined);
const cle = (e) => nomDe(e.propertyName) ?? nomDe(e.name);
/** `new Date()` sans argument. */
const nouvelleDate = (n) => ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'Date' && !(n.arguments?.length);
/** Le bloc d'un nœud : le corps du `it`, `test` ou `describe` qui le contient (un beforeEach compte pour son describe), sinon le fichier. */
const blocDe = (n, sf) => {
  for (let a = n.parent; a; a = a.parent) {
    const appel = a.parent && ts.isCallExpression(a.parent) ? a.parent : undefined;
    if (estFonction(a) && appel && appel.arguments.includes(a) && BLOCS.has(racineAppel(appel.expression))) return a;
  }
  return sf;
};
/** Vrai quand `toFake` (l'option de vi.useFakeTimers) remplace Date : absente, non littérale, ou nommant 'Date'. */
const toFakeDate = (o) => {
  const p = o.properties.find((x) => ts.isPropertyAssignment(x) && nomDe(x.name) === 'toFake');
  return !p || !ts.isArrayLiteralExpression(p.initializer) || p.initializer.elements.some((e) => ts.isStringLiteral(e) && e.text === 'Date');
};
/** Vrai quand l'appel pose une horloge simulée qui remplace Date. */
const simuleDate = (n) => {
  const nom = texteAppel(n.expression).replace(/^vitest\./, 'vi.');
  if (nom === 'vi.setSystemTime') return true;
  if (nom !== 'vi.useFakeTimers') return false;
  const o = n.arguments[0];
  return !o || !ts.isObjectLiteralExpression(o) || toFakeDate(o);
};
/** L'expression entière qui porte un morceau de texte (gabarit, concaténation, parenthèses). */
const remonterTexte = (n) => {
  let x = n;
  const porteur = (p) => ts.isTemplateSpan(p) || ts.isTemplateExpression(p) || ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || estPlus(p);
  while (x.parent && porteur(x.parent)) x = x.parent;
  return x;
};
const OPTIONS_EVAL = new Set(['-e', '--eval', '-p', '--print']);
/** Le code d'un eval : argument de `n.eval(…)`, `page.evaluate(…)`…, ou l'élément qui suit `-e` dans les arguments d'un `node -e`. */
const argumentDEval = (x) => {
  const p = x.parent;
  if (p && ts.isArrayLiteralExpression(p)) {
    const avant = p.elements[p.elements.indexOf(x) - 1];
    return Boolean(avant && ts.isStringLiteral(avant) && OPTIONS_EVAL.has(avant.text));
  }
  return Boolean(p && ts.isCallExpression(p) && p.arguments.includes(x) && ts.isPropertyAccessExpression(p.expression) && EVALS.has(p.expression.name.text));
};
const nomDeDeclaration = (x) => (x.parent && ts.isVariableDeclaration(x.parent) && ts.isIdentifier(x.parent.name) ? x.parent.name.text : undefined);

/** Les noms d'un import de process ou de perf_hooks (`import { hrtime } from 'node:process'` → hrtime : process.hrtime). */
function importes(s, a) {
  const m = ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) ? MODULES[s.moduleSpecifier.text] : undefined;
  const liens = m === undefined ? undefined : s.importClause?.namedBindings;
  if (!liens || !ts.isNamedImports(liens)) return;
  for (const e of liens.elements) {
    const nom = (e.propertyName ?? e.name).text;
    a.set(e.name.text, m ? `${m}.${nom}` : nom);
  }
}

/** Les noms qui désignent `process.*` ou `performance.*` par import ou par déstructuration (`const { cpuUsage } = process`). */
function alias(sf) {
  const a = new Map();
  for (const s of sf.statements) importes(s, a);
  const visiter = (n) => {
    const source = ts.isVariableDeclaration(n) && ts.isObjectBindingPattern(n.name) && n.initializer ? texteAppel(n.initializer) : '';
    if (['process', 'performance'].includes(source)) for (const e of n.name.elements) if (ts.isIdentifier(e.name)) a.set(e.name.text, `${source}.${cle(e)}`);
    ts.forEachChild(n, visiter);
  };
  visiter(sf);
  return a;
}

/** Ce qu'une première lecture relève : les blocs sous horloge simulée et les noms passés à un eval de page. */
function releves(sf) {
  const blocsSimules = [], nomsPage = new Set();
  const visiter = (n) => {
    if (ts.isCallExpression(n) && simuleDate(n)) blocsSimules.push(blocDe(n, sf));
    if (ts.isIdentifier(n) && argumentDEval(n)) nomsPage.add(n.text);
    ts.forEachChild(n, visiter);
  };
  visiter(sf);
  return { blocsSimules, nomsPage };
}

/** Les sources d'un fichier : ses instants et ses durées. */
function sources(sf) {
  const noms = alias(sf);
  const { blocsSimules, nomsPage } = releves(sf);
  const nomAppel = (e) => {
    const [tete, ...reste] = texteAppel(e).replace(GLOBAUX, '').split('.');
    return [noms.get(tete) ?? tete, ...reste].join('.');
  };
  const instants = new Set(), instantsProp = new Set();
  const dateReelle = (n) => !blocsSimules.some((b) => b.pos <= n.pos && n.end <= b.end);
  const appelInstant = (n) => {
    if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.PlusToken) return nouvelleDate(sansParentheses(n.operand)) && dateReelle(n);
    if (!ts.isCallExpression(n)) return false;
    const e = n.expression;
    if (ts.isPropertyAccessExpression(e) && ['getTime', 'valueOf'].includes(e.name.text) && nouvelleDate(sansParentheses(e.expression))) return dateReelle(n);
    const nom = nomAppel(e);
    return APPELS_INSTANTS.has(nom) && (nom !== 'Date.now' || dateReelle(n));
  };
  const estInstant = (n) => {
    const x = sansParentheses(n);
    return appelInstant(x) || (ts.isIdentifier(x) && instants.has(x.text)) || (ts.isPropertyAccessExpression(x) && instantsProp.has(x.name.text));
  };
  const textePage = (n) => {
    const x = remonterTexte(n);
    const expression = x.parent && ts.isPropertyAssignment(x.parent) && nomDe(x.parent.name) === 'expression';
    return argumentDEval(x) || expression || nomsPage.has(nomDeDeclaration(x));
  };
  const relever = (n) => {
    const de = ts.isVariableDeclaration(n) || ts.isPropertyAssignment(n) ? n.initializer : estAffectation(n) ? n.right : undefined;
    const cible = ts.isVariableDeclaration(n) || ts.isPropertyAssignment(n) ? n.name : estAffectation(n) ? n.left : undefined;
    if (de && appelInstant(sansParentheses(de))) {
      if (ts.isIdentifier(cible) && !ts.isPropertyAssignment(n)) instants.add(cible.text);
      else if (ts.isPropertyAssignment(n)) instantsProp.add(nomDe(cible));
      else if (ts.isPropertyAccessExpression(cible)) instantsProp.add(cible.name.text);
    }
    ts.forEachChild(n, relever);
  };
  relever(sf);
  const estSource = (n, dansFonction) => (ts.isCallExpression(n) && APPELS_DUREES.has(nomAppel(n.expression)))
    || (estMoins(n) && estInstant(n.left) && (estInstant(n.right) || (appelInstant(sansParentheses(n.left)) && estNom(sansParentheses(n.right)))))
    || (estTexte(n) && !dansFonction && TEXTES_SOURCES.test(n.text) && textePage(n));
  return { estSource, nomAppel };
}

/** La lecture d'un fichier : ses noms teintés jusqu'au point fixe, et `teinte(n)`. */
function lecteur(sf) {
  const { estSource, nomAppel } = sources(sf);
  const teintes = new Set();
  /** Les propriétés d'objet qui reçoivent une durée (`{ duree: Date.now() - debut }`) : seules elles teintent un nom pris par déstructuration. */
  const proprietes = new Set();
  /** Vrai quand `n` contient une durée ou un nom teinté. Un texte de page dans le corps d'une fonction (une attente bornée, `attendreQue`) n'en est pas une. */
  const teinte = (n, dansFonction = false) => {
    if (!n) return false;
    if (estSource(n, dansFonction)) return true;
    if (ts.isIdentifier(n) && teintes.has(n.text)) return !nomDePropriete(n);
    const dedans = dansFonction || estFonction(n);
    return ts.forEachChild(n, (c) => (teinte(c, dedans) ? true : undefined)) === true;
  };
  const lies = (b) => {
    if (ts.isIdentifier(b)) return [b.text];
    if (ts.isObjectBindingPattern(b)) return b.elements.flatMap((e) => (proprietes.has(cle(e)) ? lies(e.name) : []));
    if (ts.isArrayBindingPattern(b)) return b.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : lies(e.name)));
    return [];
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
    if (ts.isVariableDeclaration(n) && n.initializer && teinte(n.initializer)) return lies(n.name);
    if (ts.isFunctionDeclaration(n) && n.name && n.body && teinte(n.body)) return [n.name.text];
    if (estAffectation(n) && ts.isIdentifier(n.left) && teinte(n.right)) return [n.left.text];
    return recoit(n);
  };
  /** Un passage sur l'arbre : vrai quand un nom neuf a été teint. */
  const propager = () => {
    let neuf = false;
    const visiter = (n) => {
      for (const [dans, liste] of [[teintes, nomsDe(n)], [proprietes, proprietesDe(n)]]) {
        for (const x of liste) if (!dans.has(x)) { dans.add(x); neuf = true; }
      }
      ts.forEachChild(n, visiter);
    };
    visiter(sf);
    return neuf;
  };
  while (propager());
  return { teinte, nomAppel };
}

/** Le premier matcher de comparaison chaîné à `expect(…)` (`.not` compris), son appel. */
const appelDuMatcher = (expectation) => {
  for (let c = expectation.parent; c && ts.isPropertyAccessExpression(c); c = c.parent) {
    if (MATCHERS.has(c.name.text)) return ts.isCallExpression(c.parent) ? c.parent : undefined;
  }
  return undefined;
};

/** Le nœud à citer quand l'appel `n` juge un temps réel, sinon rien. */
function jugement(n, { teinte, nomAppel }) {
  const comparaisonTeintee = (a) => estComparaison(sansParentheses(a)) && teinte(a);
  const nom = nomAppel(n.expression);
  if ((nom === 'expect' || nom === 'expect.soft') && n.arguments.length > 0) {
    const arg = n.arguments[0], appel = appelDuMatcher(n);
    if (comparaisonTeintee(arg) || (appel && (teinte(arg) || appel.arguments.some((a) => teinte(a))))) return appel ?? n;
    return undefined;
  }
  if (racineAppel(n.expression) !== 'assert') return undefined;
  const methode = ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : '';
  const juge = ASSERTS_NOMBRES.has(methode) ? n.arguments.some((a) => teinte(a)) : n.arguments.some(comparaisonTeintee);
  return juge ? n : undefined;
}

/** Les jugements de temps réel de `source` (le texte d'un fichier de test) : `{ ligne, texte }` pour chacun, dans l'ordre du fichier. */
export function jugementsTempsReel(source, fichier = 'test.ts') {
  const sf = ts.createSourceFile(fichier, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const lu = lecteur(sf);
  const jugements = [];
  const visiter = (n) => {
    const j = ts.isCallExpression(n) ? jugement(n, lu) : undefined;
    if (j) {
      const { line } = sf.getLineAndCharacterOfPosition(n.getStart(sf));
      jugements.push({ ligne: line + 1, texte: j.getText(sf).split('\n')[0].slice(0, 160) });
    }
    ts.forEachChild(n, visiter);
  };
  visiter(sf);
  return jugements;
}

/** Les fichiers TypeScript de test du dépôt (test/ et v2/test/, aides comprises, hors .d.ts), relatifs à `racine`. */
export function fichiersDeTest(racine) {
  const out = [];
  const parcourir = (d) => {
    let entrees = [];
    try { entrees = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entrees) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) parcourir(p);
      else if (/\.m?ts$/.test(e.name) && !/\.d\.m?ts$/.test(e.name)) out.push(relative(racine, p));
    }
  };
  for (const d of ['test', join('v2', 'test')]) parcourir(join(racine, d));
  return out.sort();
}

/**
 * Le relevé du dépôt contre `exceptions` : `refus` (un fichier dont un jugement n'est pas dans son exception, ses jugements hors liste nommés) et
 * `aBaisser` (un texte d'exception qui n'est plus jugé). Rend aussi `comptes`, { fichier → textes jugés } des fichiers qui en ont.
 */
export function releve(racine, exceptions = EXCEPTIONS) {
  const comptes = {}, refus = [], aBaisser = [];
  const ici = 'scripts/tests-temps-reel.mjs';
  const fichiers = fichiersDeTest(racine);
  for (const f of fichiers) {
    const j = jugementsTempsReel(readFileSync(join(racine, f), 'utf8'), f);
    if (j.length > 0) comptes[f] = j.map((x) => x.texte);
    const permis = [...(exceptions[f] ?? [])];
    const hors = j.filter((x) => {
      const i = permis.indexOf(x.texte);
      if (i >= 0) permis.splice(i, 1);
      return i < 0;
    });
    const cites = hors.map((x) => `  ${f}:${x.ligne} ${x.texte}`).join('\n');
    if (hors.length > 0) refus.push(`${f} : ${hors.length} jugement(s) de temps réel hors exception — ${CONSEIL}\n${cites}`);
    for (const t of permis) aBaisser.push(`${f} : plus jugé, à retirer de l'exception dans ${ici} : ${t}`);
  }
  for (const [f, textes] of Object.entries(exceptions)) {
    if (!fichiers.includes(f)) for (const t of textes) aBaisser.push(`${f} : fichier absent, à retirer de l'exception dans ${ici} : ${t}`);
  }
  return { comptes, refus, aBaisser };
}
