// Ce qui est un fichier de test, une seule règle pour cadence migrate (les tests qui lisent l'ancienne clé de la porte, L999)
// et docs.sync (une correction qui ne touche que des tests ne compte pas comme un changement).

/** `*.test.*` / `*.spec.*` (js, ts, jsx, tsx, mjs, cts…), `test_*.py`, `*_test.py|go`. */
const TEST_NAMES = [/\.(test|spec)\.[cm]?[jt]sx?$/, /^test_.*\.py$/, /_test\.(py|go)$/];
const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'spec']);

/** Un fichier de test (chemin relatif, séparé par `/`) : par son nom, ou rangé sous un dossier `test`, `tests`, `__tests__`, `spec`. */
export function isTestFile(file: string): boolean {
  const parts = file.split('/');
  const name = parts.pop()!;
  return TEST_NAMES.some((r) => r.test(name)) || parts.some((d) => TEST_DIRS.has(d));
}
