// Garde-fous de qualité (L462) : l'équivalent de Checkstyle/PMD pour TypeScript. Les seuils sont ceux de départ ;
// l'existant qui les dépasse est figé dans qualite-baseline.json (cliquet, voir docs/qualite.md), pas dans ce fichier.
// L823 : le périmètre couvre aussi cadence 2 (v2/src) et les hooks du plugin ; sonarjs recommended (l'équivalent de PMD),
// typescript-eslint recommended et le nommage (l'équivalent de Checkstyle) entrent sous le même cliquet.
import tseslint from 'typescript-eslint';
import sonarjs from 'eslint-plugin-sonarjs';

// L1102 : v2/bin, v2/hooks et les scripts Node de v2/scripts entrent dans la mesure (suite de L832), leurs constats figés par le lot.
const FICHIERS = [
  'src/**/*.ts', 'bin/**/*.js', 'scripts/**/*.mjs', 'v2/src/**/*.ts', 'v2/bin/**/*.js', 'v2/hooks/**/*.mjs', 'v2/scripts/**/*.mjs',
  'plugins/*/hooks/**/*.{ts,tsx}',
];
const pourFichiers = (configs) => configs.map((c) => ({ ...c, files: FICHIERS }));

// Les littéraux qui comptent pour leurs seuls délimiteurs, et les commentaires qui ne comptent pas.
const LITTERAUX = new Set(['String', 'Template', 'RegularExpression', 'JSXText']);
const COMMENTAIRES = new Set(['Line', 'Block', 'Shebang']);

/**
 * La longueur des lignes de code (L1039). Le `max-len` d'ESLint avec `ignoreStrings` ignore la ligne ENTIÈRE dès qu'elle
 * contient une chaîne : 236 colonnes de code autour d'un `'-'` passaient. Ici seul le littéral est toléré : une chaîne, un
 * gabarit (chaque morceau entre `${…}`), une regex ou un texte JSX compte pour 2 colonnes (ses délimiteurs) sur chaque
 * ligne qu'il touche, un commentaire pour 0, et tout le reste de la ligne compte. La règle émet un message par colonne
 * au-delà du maximum : la clé du cliquet (`eslint|fichier|cadence/max-len`, qui compte les messages) est donc l'excès de
 * colonnes du fichier, et une ligne longue déjà figée ne peut pas s'allonger (332 → 372 colonnes : 40 de plus).
 */
const LONGUEUR = {
  meta: { type: 'layout', schema: [{ type: 'object', properties: { code: { type: 'integer', minimum: 1 } }, additionalProperties: false }] },
  create(context) {
    const max = context.options[0]?.code ?? 160;
    const source = context.sourceCode;
    return {
      'Program:exit'() {
        const retire = new Array(source.lines.length).fill(0);
        for (const t of [...source.ast.tokens, ...source.getAllComments()]) {
          const litteral = LITTERAUX.has(t.type);
          if (!litteral && !COMMENTAIRES.has(t.type)) continue;
          const { start, end } = t.loc;
          for (let l = start.line; l <= end.line; l++) {
            const debut = l === start.line ? start.column : 0;
            const fin = l === end.line ? end.column : source.lines[l - 1].length;
            retire[l - 1] += Math.max(0, fin - debut - (litteral ? 2 : 0));
          }
        }
        source.lines.forEach((texte, i) => {
          const n = texte.trimEnd().length - retire[i];
          // un message par colonne de trop : le cliquet compte les messages (qualite.mjs), une ligne qui s'allonge en ajoute
          for (let c = max + 1; c <= n; c++) {
            context.report({
              loc: { start: { line: i + 1, column: 0 }, end: { line: i + 1, column: texte.length } },
              message: `Code column ${c} of ${n} is over the maximum of ${max} (literals count as their delimiters, comments as nothing).`,
            });
          }
        });
      },
    };
  },
};

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'plugins/*/node_modules/**', 'plugins/*/types/**', 'v2/node_modules/**', 'evals/**', 'tmp/**', '.cadence/**'],
  },
  ...pourFichiers(tseslint.configs.recommended),
  ...pourFichiers([sonarjs.configs.recommended]),
  {
    files: FICHIERS,
    // un eslint-disable ne fait pas disparaître un dépassement : le cliquet le compte quand même (qualite.mjs)
    linterOptions: { noInlineConfig: true },
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { cadence: { rules: { 'max-len': LONGUEUR } } },
    rules: {
      'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 80, skipBlankLines: true, skipComments: true }],
      'max-depth': ['error', 4],
      'max-params': ['error', 5],
      complexity: ['error', 15],
      // la longueur des lignes de code (docs/etudes/nettoyage-L1029.md §3.2 h, §12) : voir LONGUEUR plus haut ;
      // l'existant est figé dans la ligne de base, colonne par colonne
      'cadence/max-len': ['error', { code: 160 }],
      'sonarjs/cognitive-complexity': ['error', 15],
      // le nommage (Checkstyle) : variables, fonctions et types seulement ; les propriétés suivent les formats externes (YAML, JSON, API)
      '@typescript-eslint/naming-convention': [
        'error',
        { selector: 'variable', format: ['camelCase', 'UPPER_CASE', 'PascalCase'], leadingUnderscore: 'allow' },
        { selector: 'function', format: ['camelCase', 'PascalCase'] },
        { selector: 'typeLike', format: ['PascalCase'] },
      ],
      // hors cliquet (décision du lead, L823) : trop nombreuses pour être figées utilement, ou fausses alertes pour une CLI
      'sonarjs/no-nested-template-literals': 'off',
      'sonarjs/no-nested-conditional': 'off',
      'sonarjs/no-os-command-from-path': 'off',
      'sonarjs/todo-tag': 'off',
    },
  },
);
