import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Migration, unhandledError } from './migrate.js';
import { RafError } from './plan.js';

// L999 : renommer orchestrate: en porte: rougit un test du projet qui lit la clé orchestrate de cadence.yaml (blue-fleet, expertise-gis, finance-tracker,
// jobmail le 02-12 : 4 portes rouges au push de la migration). `cadence migrate` nomme ces tests (chemin:ligne) avant de migrer ; `--strict` refuse.

/** Un fichier de test : `*.test.*` / `*.spec.*`, `test_*.py`, `*_test.py|go`, ou rangé sous un dossier `test`, `tests`, `__tests__`, `spec`. */
const TEST_NAMES = [/\.(test|spec)\.[cm]?[jt]sx?$/, /^test_.*\.py$/, /_test\.(py|go)$/];
const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'spec']);
export function isTestFile(file: string): boolean {
  const parts = file.split('/');
  const name = parts.pop()!;
  return TEST_NAMES.some((r) => r.test(name)) || parts.some((d) => TEST_DIRS.has(d));
}

/** La clé lue sous son ancien nom : le mot `orchestrate` seul (`config['orchestrate']`, `orchestrate:`, l'accès par point compris), pas `orchestrated`. */
const KEY = /(?<![\w-])orchestrate(?![\w-])/;

const MAX_BYTES = 2 * 1024 * 1024;

interface PorteReader {
  file: string;
  line: number;
  text: string;
}

/** Les lignes des fichiers de test (parmi `files`, relatifs à `root`) qui citent la clé `orchestrate` ; ni binaire, ni fichier de plus de 2 Mio. */
export function porteReaders(root: string, files: string[]): PorteReader[] {
  const out: PorteReader[] = [];
  for (const file of files.filter(isTestFile).sort()) {
    const path = join(root, file);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > MAX_BYTES) continue;
    const buffer = readFileSync(path);
    if (buffer.includes(0)) continue;
    const text = buffer.toString('utf8');
    if (!text.includes('orchestrate')) continue;
    text.split('\n').forEach((l, i) => {
      if (KEY.test(l)) out.push({ file, line: i + 1, text: l.trim().slice(0, 160) });
    });
  }
  return out;
}

const rows = (readers: PorteReader[]): string[] => readers.map((r) => `  ${r.file}:${r.line}  ${r.text}`);
const files = (readers: PorteReader[]): number => new Set(readers.map((r) => r.file)).size;

/** L'avertissement (stderr) : les tests nommés rougiront après le renommage, à faire lire `porte` ; rien sans lecteur. */
export function porteReadersWarning(readers: PorteReader[]): string[] {
  if (readers.length === 0) return [];
  return [
    `⚠ ${files(readers)} fichier(s) de test lisent la clé orchestrate de cadence.yaml : ils rougiront une fois la clé renommée porte: — faites-leur lire porte (--strict refuse la migration tant qu'il en reste) :`,
    ...rows(readers),
  ];
}

/** Le refus de `--strict` : rien n'est modifié tant qu'un test lit encore l'ancienne clé. */
function porteReadersError(readers: PorteReader[]): RafError {
  return new RafError(`migration refusée (--strict), aucun fichier modifié : ${files(readers)} fichier(s) de test lisent la clé orchestrate de cadence.yaml, à faire lire porte d'abord :\n${rows(readers).join('\n')}`);
}

/** Le refus de `cadence migrate`, s'il y en a un : un lecteur du plan non traité d'abord, puis (avec `--strict`) un test qui lit l'ancienne clé. */
export function migrationRefusal(migration: Migration | null, readers: PorteReader[], strict: boolean): RafError | null {
  if (migration && migration.unhandled.length > 0) return unhandledError(migration);
  return strict && readers.length > 0 ? porteReadersError(readers) : null;
}
