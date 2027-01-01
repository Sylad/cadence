// L1393 : quels fichiers de tests énumèrent un dossier du dépôt (readdir, glob, opendir). Un fichier ajouté à ce dossier n'a aucun lien d'import avec eux : la
// porte rapide ne les joue que si la règle `**` de bounds (cadence.yaml) les nomme. Le chemin énuméré est calculé sur l'arbre de syntaxe (constantes, join,
// boucles, paramètres suivis jusqu'aux appels, d'un fichier à l'autre de test/ et v2/test/) : un dossier temporaire, ou un script cité dans une chaîne, n'y mène pas.
// Limites : un chemin inconnu (reçu de src/ ou scripts/, pile de dossiers à parcourir, objet calculé) est tu ; `git ls-files`, `find` et `import.meta.glob` ne sont pas lus.
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

/** Un chemin (ou morceau de chemin) possible, et les fichiers traversés pour le calculer : le test qui passe son dossier à une aide en fait partie. */
interface Valeur { texte: string; via: string[] }
/** `appel` : chemin et ligne du readdir ou du glob, qui peut être dans une aide du test. */
interface Enumeration { fichier: string; appel: string; dossier: string }

const ENUMERE = new Set(['readdir', 'readdirSync', 'opendir', 'opendirSync', 'glob', 'globSync']);
/** Les méthodes de tableau qui donnent chaque élément à une fonction. */
const PARCOURT = new Set(['map', 'flatMap', 'forEach', 'filter', 'some', 'every', 'find']);
const DOSSIERS = ['test', 'v2/test', 'src'];
const estTest = (f: string) => f.endsWith('.test.ts');
const dans = (f: string, d: string) => f === d || f.startsWith(`${d}/`);
/** Les données d'un test (`test/fixtures/`) sont les siennes : il les cite, aucun lot ne les remplit sans lui. */
const vise = (f: string, d: string) => dans(f, d) && !dans(f, `${d}/fixtures`);

/** `{a,b}` d'un motif glob, développé. */
function accolades(motif: string): string[] {
  const m = /^(.*?)\{([^{}]*)\}(.*)$/s.exec(motif);
  return m ? m[2].split(',').flatMap((x) => accolades(m[1] + x + m[3])) : [motif];
}

/** Vrai quand le motif (relatif à la racine, sans accolades) peut rendre un fichier de `d`. */
function motifVise(motif: string, d: string): boolean {
  const m = motif.split('/'), joker = m.findIndex((s) => /[*?[]/.test(s));
  if (joker < 0) return false; // un fichier nommé n'est pas une énumération
  const fixe = m.slice(0, joker).join('/');
  if (vise(fixe, d)) return true;
  for (const [i, s] of d.split('/').entries()) {
    if (m[i] === '**') return true;
    if (m[i] === undefined || !new RegExp(`^${m[i].replace(/[.+^$()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`).test(s)) return false;
  }
  return m.length > d.split('/').length && !dans(fixe, `${d}/fixtures`);
}

/** Les énumérations de test/, v2/test/ et src/ de la racine `racine`, par fichier de test suivi de ses aides. */
export function enumerationsDuDepot(racine: string): Enumeration[] {
  const fichiers = ['test', 'v2/test'].map((d) => join(racine, d)).filter((d) => existsSync(d))
    .flatMap((d) => readdirSync(d, { recursive: true, encoding: 'utf8' }).filter((f) => /\.m?ts$/.test(f) && !dans(f.split(sep).join('/'), 'fixtures')).map((f) => join(d, f)));
  // noResolve, noLib : seuls ces fichiers sont chargés ; le vérificateur ne sert qu'à relier un nom à sa déclaration, imports compris.
  const programme = ts.createProgram(fichiers, { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext });
  const verif = programme.getTypeChecker();
  const sources = programme.getSourceFiles().filter((s) => fichiers.includes(resolve(s.fileName)));

  const symbole = (n: ts.Node): ts.Symbol | undefined => {
    const s = ts.isShorthandPropertyAssignment(n.parent) ? verif.getShorthandAssignmentValueSymbol(n.parent) : verif.getSymbolAtLocation(n);
    return s && s.flags & ts.SymbolFlags.Alias ? verif.getAliasedSymbol(s) : s;
  };
  const appels = new Map<ts.Symbol, ts.CallExpression[]>(), enumerations: ts.CallExpression[] = [];
  const passages = new Map<ts.Symbol, ts.Expression[]>(); // fonction passée telle quelle, `['src'].flatMap(lister)` → les tableaux parcourus
  const importe = new Map<string, Set<string>>(); // aide → fichiers qui l'importent
  const nomAppele = (c: ts.CallExpression) => {
    const e = c.expression;
    if (ts.isPropertyAccessExpression(e)) return e.name.text;
    if (!ts.isIdentifier(e)) return '';
    const d = verif.getSymbolAtLocation(e)?.declarations?.[0]; // `import { readdirSync as lire }`
    if (d && (ts.isImportSpecifier(d) || ts.isBindingElement(d))) return (d.propertyName ?? d.name).getText(); // ou `const { readdirSync: lire } = await import(…)`
    return e.text;
  };
  for (const s of sources) {
    const visiter = (n: ts.Node): void => {
      if (ts.isCallExpression(n)) {
        if (ENUMERE.has(nomAppele(n))) enumerations.push(n);
        const f = ts.isIdentifier(n.expression) ? symbole(n.expression) : undefined;
        if (f) appels.get(f)?.push(n) ?? appels.set(f, [n]);
        const [a] = n.arguments, passee = a && ts.isIdentifier(a) && ts.isPropertyAccessExpression(n.expression) && PARCOURT.has(n.expression.name.text) ? symbole(a) : undefined;
        if (passee && ts.isPropertyAccessExpression(n.expression)) passages.get(passee)?.push(n.expression.expression) ?? passages.set(passee, [n.expression.expression]);
      }
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) && n.moduleSpecifier.text.startsWith('.')) {
        const cible = resolve(dirname(s.fileName), n.moduleSpecifier.text.replace(/\.(m?)js$/, '.$1ts'));
        importe.set(cible, (importe.get(cible) ?? new Set()).add(resolve(s.fileName)));
      }
      ts.forEachChild(n, visiter);
    };
    visiter(s);
  }

  const chez = (n: ts.Node) => resolve(n.getSourceFile().fileName);
  const fonctionDe = (f: ts.Node): ts.Symbol | undefined => {
    if (ts.isFunctionDeclaration(f)) return f.name && symbole(f.name);
    return ts.isVariableDeclaration(f.parent) && ts.isIdentifier(f.parent.name) ? symbole(f.parent.name) : undefined;
  };
  const croise = (a: Valeur[], b: Valeur[], f: (x: string, y: string) => string): Valeur[] =>
    a.flatMap((x) => b.map((y) => ({ texte: f(x.texte, y.texte), via: [...new Set([...x.via, ...y.via])] })));

  /** Ce que rend une fonction, écrite sur place ou nommée. */
  function rendues(e: ts.Expression): ts.Expression[] {
    const f = ts.isIdentifier(e) ? (symbole(e)?.declarations ?? []).map((d) => (ts.isVariableDeclaration(d) ? d.initializer : d)).find((d) => d && ts.isFunctionLike(d)) : e;
    if (!f || !(ts.isArrowFunction(f) || ts.isFunctionExpression(f) || ts.isFunctionDeclaration(f)) || !f.body) return [];
    if (!ts.isBlock(f.body)) return [f.body];
    const rend: ts.Expression[] = [];
    const visiter = (n: ts.Node): void => {
      if (ts.isReturnStatement(n) && n.expression) rend.push(n.expression);
      if (!ts.isFunctionLike(n)) ts.forEachChild(n, visiter);
    };
    visiter(f.body);
    return rend;
  }

  /** Les valeurs possibles d'une expression ; un tableau vaut l'union de ses éléments ; [] : inconnue. */
  function valeurs(e: ts.Expression | undefined, vus: ts.Node[] = []): Valeur[] {
    if (!e || vus.includes(e)) return [];
    const v = (x: ts.Expression | undefined) => valeurs(x, [...vus, e]);
    const ici = (texte: string): Valeur[] => [{ texte, via: [chez(e)] }];
    if (ts.isStringLiteralLike(e)) return ici(e.text);
    if (ts.isTemplateExpression(e)) return e.templateSpans.reduce((a, s) => croise(croise(a, v(s.expression), (x, y) => x + y), ici(s.literal.text), (x, y) => x + y), ici(e.head.text));
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isSpreadElement(e) || ts.isAwaitExpression(e)) return v(e.expression);
    if (ts.isConditionalExpression(e)) return [...v(e.whenTrue), ...v(e.whenFalse)];
    if (ts.isBinaryExpression(e)) {
      if (e.operatorToken.kind === ts.SyntaxKind.PlusToken) return croise(v(e.left), v(e.right), (x, y) => x + y);
      return [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(e.operatorToken.kind) ? [...v(e.left), ...v(e.right)] : [];
    }
    if (ts.isArrayLiteralExpression(e)) return e.elements.flatMap(v);
    if (ts.isNewExpression(e) && e.expression.getText() === 'URL') {
      const [a, b] = e.arguments ?? [];
      return b ? croise(v(a), v(b), (x, y) => (URL.canParse(x, y) ? new URL(x, y).href : '')) : v(a);
    }
    if (ts.isPropertyAccessExpression(e)) {
      const t = e.getText();
      if (t === 'import.meta.dirname') return ici(dirname(chez(e)));
      if (t === 'import.meta.filename') return ici(chez(e));
      if (t === 'import.meta.url') return ici(pathToFileURL(chez(e)).href);
      if (e.name.text === 'pathname') return v(e.expression).map((x) => ({ ...x, texte: depuisUrl(x.texte) }));
      return (verif.getSymbolAtLocation(e.name)?.declarations ?? []).flatMap((d) => (ts.isPropertyAssignment(d) ? v(d.initializer) : []));
    }
    if (ts.isCallExpression(e)) {
      if (e.expression.getText() === 'process.cwd') return ici(racine);
      const args = () => e.arguments.reduce<Valeur[][]>((l, a) => [...l, v(a)], []);
      switch (nomAppele(e)) {
        case 'join': return args().reduce((a, b) => croise(a, b, (x, y) => join(x, y)));
        case 'resolve': return args().reduce((a, b) => croise(a, b, (x, y) => resolve(racine, x, y)));
        case 'dirname': return v(e.arguments[0]).map((x) => ({ ...x, texte: dirname(x.texte) }));
        case 'fileURLToPath': return v(e.arguments[0]).map((x) => ({ ...x, texte: depuisUrl(x.texte) }));
        case 'realpathSync': case 'String': case 'normalize': return v(e.arguments[0]);
        case 'filter': case 'sort': case 'slice': case 'toString': return ts.isPropertyAccessExpression(e.expression) ? v(e.expression.expression) : [];
        case 'map': case 'flatMap': {
          const f = e.arguments[0];
          return f ? rendues(f).flatMap(v) : [];
        }
        case 'concat': return ts.isPropertyAccessExpression(e.expression) ? [...v(e.expression.expression), ...e.arguments.flatMap(v)] : [];
        default: return ts.isIdentifier(e.expression) ? rendues(e.expression).flatMap(v) : [];
      }
    }
    if (ts.isIdentifier(e) && e.text === '__dirname' && !symbole(e)) return ici(dirname(chez(e)));
    if (ts.isIdentifier(e) && e.text === '__filename' && !symbole(e)) return ici(chez(e));
    return ts.isIdentifier(e) ? (symbole(e)?.declarations ?? []).flatMap((d) => declaree(d, e, [...vus, e])) : [];
  }

  function declaree(d: ts.Declaration, e: ts.Identifier, vus: ts.Node[]): Valeur[] {
    if (vus.includes(d)) return [];
    const suite = [...vus, d], lus = (x: ts.Expression | undefined) => valeurs(x, suite).map((y) => ({ ...y, via: [...new Set([...y.via, chez(e)])] }));
    if (ts.isVariableDeclaration(d)) {
      return ts.isForOfStatement(d.parent.parent) ? lus(d.parent.parent.expression) : lus(d.initializer);
    }
    if (!ts.isParameter(d)) return [];
    const f = d.parent, rang = f.parameters.indexOf(d), appel = f.parent;
    // `['test', 'v2/test'].flatMap((d) => …)` : le paramètre parcourt le tableau
    if (ts.isCallExpression(appel) && ts.isPropertyAccessExpression(appel.expression) && rang === 0) return lus(appel.expression.expression);
    // `it.each(['src', 'test'])('…', (d) => …)` : un élément par cas, ou la colonne du paramètre
    if (ts.isCallExpression(appel) && ts.isCallExpression(appel.expression) && /\.each$/.test(appel.expression.expression.getText())) {
      const cas = appel.expression.arguments[0];
      return cas && ts.isArrayLiteralExpression(cas) ? cas.elements.flatMap((c) => (ts.isArrayLiteralExpression(c) ? lus(c.elements[rang]) : rang === 0 ? lus(c) : [])) : rang === 0 ? lus(cas) : [];
    }
    const s = fonctionDe(f);
    return [...lus(d.initializer), ...(s && rang === 0 ? passages.get(s) ?? [] : []).flatMap(lus), ...(s ? appels.get(s) ?? [] : []).flatMap((c) => lus(c.arguments[rang]))];
  }

  /** L'option `nom` d'un appel, ou null si elle n'est pas écrite. */
  const option = (c: ts.CallExpression, nom: string): ts.Expression | null => {
    for (const a of c.arguments) {
      if (!ts.isObjectLiteralExpression(a)) continue;
      for (const p of a.properties) {
        if (ts.isPropertyAssignment(p) && p.name.getText() === nom) return p.initializer;
        if (ts.isShorthandPropertyAssignment(p) && p.name.text === nom) return p.name;
      }
    }
    return null;
  };
  /** Vrai quand l'appel descend dans les sous-dossiers : option `recursive`, ou fonction qui s'appelle elle-même. */
  const descend = (c: ts.CallExpression): boolean => {
    const recursif = option(c, 'recursive');
    if (recursif && recursif.kind !== ts.SyntaxKind.FalseKeyword) return true;
    for (let n: ts.Node = c; n; n = n.parent) {
      const s = ts.isFunctionLike(n) ? fonctionDe(n) : undefined, f = n;
      if (s && (appels.get(s) ?? []).some((a) => a.getSourceFile() === f.getSourceFile() && a.pos >= f.pos && a.end <= f.end)) return true;
    }
    return false;
  };
  const depuisRacine = (p: string) => relative(racine, resolve(racine, depuisUrl(p))).split(sep).join('/');

  const trouvees = enumerations.flatMap((c) => {
    const glob = nomAppele(c).startsWith('glob'), cwd = glob ? option(c, 'cwd') : null, profond = !glob && descend(c);
    const bases = valeurs(c.arguments[0]), lus = cwd ? croise(valeurs(cwd), bases, (x, y) => resolve(racine, x, y)) : bases;
    return lus.flatMap(({ texte, via }) => DOSSIERS.filter((d) => (glob ? accolades(depuisRacine(texte)).some((m) => motifVise(m, d))
      : vise(depuisRacine(texte), d) || (profond && (depuisRacine(texte) === '' || dans(d, depuisRacine(texte))))))
      .flatMap((dossier) => testsDe([...via, chez(c)], importe).map((f) => ({ fichier: depuisRacine(f), appel: `${depuisRacine(chez(c))}:${c.getSourceFile().getLineAndCharacterOfPosition(c.getStart()).line + 1}`, dossier }))));
  });
  return [...new Map(trouvees.map((t) => [`${t.fichier} ${t.dossier}`, t])).values()].sort((a, b) => a.fichier.localeCompare(b.fichier));
}

const depuisUrl = (x: string) => (x.startsWith('file:') ? fileURLToPath(x) : x);

/** Les tests que nomme le chemin de calcul ; si tout se passe dans une aide, ceux qui l'importent, directement ou non. */
function testsDe(via: string[], importe: Map<string, Set<string>>): string[] {
  const directs = [...new Set(via)].filter((f) => estTest(basename(f)));
  if (directs.length) return directs;
  const atteints = new Set(via);
  for (const f of atteints) for (const i of importe.get(f) ?? []) atteints.add(i);
  return [...atteints].filter((f) => estTest(basename(f)));
}
