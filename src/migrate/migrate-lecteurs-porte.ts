import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Migration, unhandledError } from './migrate.js';
import { RafError } from '../plan/plan.js';
import { isTestFile } from '../test-files.js';

// Renommer la clé de la porte rougit un test du projet qui la lit sous son ancien nom, et la porte ne le voit qu'au push de la migration.
// `cadence migrate` nomme ces tests (chemin:ligne) avant de migrer ; `--strict` refuse.

/** La clé lue sous son ancien nom : le mot `orchestrate` seul (`config['orchestrate']`, `orchestrate:`, l'accès par point compris), pas `orchestrated`. */
const KEY = /(?<![\w-])orchestrate(?![\w-])/;

/** Une ligne de commentaire entière : `//`, `#`, `<!--`, un bloc `/* … *\/` sur la ligne ou la ligne `* …` d'un JSDoc. */
const COMMENT_LINE = /^\s*(\/\/|#|<!--|\/\*.*\*\/\s*$|\*(\s|\/|$))/;

/**
 * Les lignes, une ligne de commentaire remplacée par `null` : elle ne lit pas la clé, et la nommer serait un faux positif
 * (« // orchestrate: est l'ancien nom »). Les lignes d'un bloc `/* … *\/` ouvert sur une ligne et fermé plus bas en sont aussi.
 * Un commentaire en fin de ligne de code ne la retire pas : la ligne reste nommée.
 */
function codeLines(lines: string[]): (string | null)[] {
  let inBlock = false;
  return lines.map((l) => {
    if (inBlock) {
      if (l.includes('*/')) inBlock = false;
      return null;
    }
    if (/^\s*\/\*/.test(l) && !l.includes('*/')) {
      inBlock = true;
      return null;
    }
    return COMMENT_LINE.test(l) ? null : l;
  });
}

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
    codeLines(text.split('\n')).forEach((l, i) => {
      if (l !== null && KEY.test(l)) out.push({ file, line: i + 1, text: l.trim().slice(0, 160) });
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

/**
 * Le refus de `cadence migrate`, s'il y en a un : un lecteur du plan non traité d'abord (seulement quand le plan est déplacé), puis (avec `--strict`)
 * un test qui lit l'ancienne clé.
 */
export function migrationRefusal(migration: Migration | null, readers: PorteReader[], strict: boolean): RafError | null {
  const unhandled = migration && unhandledError(migration);
  if (unhandled) return unhandled;
  return strict && readers.length > 0 ? porteReadersError(readers) : null;
}
