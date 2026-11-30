// La mesure de docs/etudes/retrait-vagues.md §1 (L727), réécrite en code par L850 (R1) : chaque instruction de haut niveau
// d'un fichier de src/ est un nœud, ses arêtes sont les identifiants qu'elle cite, résolus par le vérificateur de types
// (alias d'import compris) jusqu'à leur déclaration dans src/. Une déclaration est vivante quand on l'atteint depuis les
// déclarations de src/cli.ts, le seul point d'entrée du paquet hors v2/ (bin/raf.js et bin/cadence.js importent dist/cli.js).
import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

interface Bilan {
  /** Chemin relatif à la racine, en « / ». */
  fichier: string;
  /** Lignes des déclarations atteintes depuis src/cli.ts. */
  vivantes: number;
  /** Lignes des déclarations que rien n'atteint. */
  mortes: number;
  /** Noms des déclarations que rien n'atteint. */
  nomsMorts: string[];
}

function fichiersTs(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return fichiersTs(p);
    return n.endsWith('.ts') && !n.endsWith('.d.ts') ? [p] : [];
  });
}

function nomDe(s: ts.Statement): string {
  const d = s as ts.Statement & { name?: ts.Node };
  if (d.name && ts.isIdentifier(d.name)) return d.name.text;
  if (ts.isVariableStatement(s)) return s.declarationList.declarations.map((v) => v.name.getText()).join(',');
  return ts.SyntaxKind[s.kind];
}

function lignes(s: ts.Statement, sf: ts.SourceFile): number {
  return sf.getLineAndCharacterOfPosition(s.getEnd()).line - sf.getLineAndCharacterOfPosition(s.getStart(sf)).line + 1;
}

/** Une instruction qui ne déclare rien (expression, `if`…) s'exécute au chargement du fichier : elle vit avec lui. */
function declare(s: ts.Statement): boolean {
  return (
    ts.isFunctionDeclaration(s) ||
    ts.isClassDeclaration(s) ||
    ts.isVariableStatement(s) ||
    ts.isInterfaceDeclaration(s) ||
    ts.isTypeAliasDeclaration(s) ||
    ts.isEnumDeclaration(s) ||
    ts.isModuleDeclaration(s) ||
    ts.isExportDeclaration(s) ||
    ts.isExportAssignment(s)
  );
}

/** Le bilan par fichier de src/ de la racine `racine` (le dépôt). */
export function mesurerDeclarations(racine: string): Bilan[] {
  const src = join(racine, 'src');
  const fichiers = fichiersTs(src);
  const programme = ts.createProgram(fichiers, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
  });
  const verif = programme.getTypeChecker();
  const dansSrc = (sf: ts.SourceFile): boolean => !sf.isDeclarationFile && sf.fileName.startsWith(src.split(sep).join('/') + '/');
  const sources = programme.getSourceFiles().filter(dansSrc);

  const nœudDe = (n: ts.Node): ts.Statement | null => {
    let c: ts.Node = n;
    while (c.parent && !ts.isSourceFile(c.parent)) c = c.parent;
    return c.parent && ts.isSourceFile(c.parent) ? (c as ts.Statement) : null;
  };

  const arêtes = new Map<ts.Statement, Set<ts.Statement>>();
  for (const sf of sources) {
    for (const s of sf.statements) {
      if (ts.isImportDeclaration(s) || ts.isImportEqualsDeclaration(s)) continue;
      const cibles = new Set<ts.Statement>();
      const visite = (n: ts.Node): void => {
        if (ts.isIdentifier(n)) {
          const symboles: ts.Symbol[] = [];
          let sym = verif.getSymbolAtLocation(n);
          if (sym && sym.flags & ts.SymbolFlags.Alias) sym = verif.getAliasedSymbol(sym);
          if (sym) symboles.push(sym);
          if (ts.isShorthandPropertyAssignment(n.parent)) {
            const v = verif.getShorthandAssignmentValueSymbol(n.parent);
            if (v) symboles.push(v.flags & ts.SymbolFlags.Alias ? verif.getAliasedSymbol(v) : v);
          }
          for (const y of symboles) {
            for (const d of y.declarations ?? []) {
              const dsf = d.getSourceFile();
              if (!dansSrc(dsf)) continue;
              const cible = nœudDe(d);
              if (cible && cible !== s) cibles.add(cible);
            }
          }
        }
        ts.forEachChild(n, visite);
      };
      visite(s);
      arêtes.set(s, cibles);
    }
  }

  const atteintes = new Set<ts.Statement>();
  const fichiersAtteints = new Set<ts.SourceFile>();
  const pile: ts.Statement[] = [];
  const pousser = (s: ts.Statement): void => {
    if (atteintes.has(s)) return;
    atteintes.add(s);
    pile.push(s);
    const sf = s.getSourceFile();
    if (!fichiersAtteints.has(sf)) {
      fichiersAtteints.add(sf);
      for (const t of sf.statements) if (!declare(t) && arêtes.has(t)) pousser(t);
    }
  };
  const cli = sources.find((sf) => sf.fileName.endsWith('/src/cli.ts'));
  if (!cli) throw new Error('src/cli.ts introuvable');
  for (const s of cli.statements) if (arêtes.has(s)) pousser(s);
  while (pile.length) for (const c of arêtes.get(pile.pop() as ts.Statement) ?? []) pousser(c);

  return sources
    .map((sf) => {
      const bilan: Bilan = { fichier: relative(racine, sf.fileName).split(sep).join('/'), vivantes: 0, mortes: 0, nomsMorts: [] };
      for (const s of sf.statements) {
        if (!arêtes.has(s)) continue;
        if (atteintes.has(s)) bilan.vivantes += lignes(s, sf);
        else {
          bilan.mortes += lignes(s, sf);
          bilan.nomsMorts.push(nomDe(s));
        }
      }
      return bilan;
    })
    .sort((a, b) => a.fichier.localeCompare(b.fichier));
}
