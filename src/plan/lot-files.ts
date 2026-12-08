// L892 (D-38) : les fichiers qu'un lot touchera, déclarés au plan, pour lancer deux lots d'un même dépôt ensemble quand ils ne se recoupent pas.
import type { Lot } from './plan-types.js';

/** La note qui déclare les fichiers d'un lot : « fichiers : src/a.ts, docs/b.md » (le lead l'écrit après une lecture rapide, `raf note`). */
const FILES_NOTE = /^fichiers *:/i;

/** Un chemin déclaré, relatif à la racine du dépôt : sans backticks, sans `./` ni `/` de tête ou de fin. */
function clean(p: string): string {
  let s = p.replaceAll('`', '').trim();
  if (s.startsWith('./')) s = s.slice(2);
  while (s.startsWith('/')) s = s.slice(1);
  while (s.endsWith('/')) s = s.slice(0, -1);
  return s;
}

/**
 * Les fichiers que le lot touchera, lus dans sa dernière note « fichiers : … » (chemins séparés par des virgules ou des espaces ; un dossier couvre
 * tout ce qu'il contient, une `*` vaut n'importe quelle suite à partir d'elle) ; null sans note, ou avec une note vide : les fichiers ne sont pas connus.
 */
export function lotFiles(lot: Pick<Lot, 'notes'>): string[] | null {
  for (const n of [...lot.notes].reverse()) {
    const text = n.text.trim();
    if (!FILES_NOTE.test(text)) continue;
    const paths = [...new Set(text.slice(text.indexOf(':') + 1).split(/[\s,;]/).map(clean).filter(Boolean))];
    return paths.length ? paths : null;
  }
  return null;
}

/** Deux chemins déclarés se recoupent : le même, l'un dans le dossier de l'autre, ou un motif `*` qui couvre l'autre (au plus large : en cas de doute, ils se recoupent). */
function overlap(a: string, b: string): boolean {
  const stem = (p: string) => (p.includes('*') ? p.slice(0, p.indexOf('*')) : null);
  const sa = stem(a);
  const sb = stem(b);
  if (sa === null && sb === null) return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
  if (sa !== null && sb !== null) return sa.startsWith(sb) || sb.startsWith(sa);
  const [glob, plain] = sa !== null ? [sa, b] : [sb!, a];
  return plain.startsWith(glob) || glob.startsWith(`${plain}/`);
}

/** Le premier couple de chemins qui se recoupent entre deux listes, ou null quand elles sont disjointes. */
export function filesOverlap(a: string[], b: string[]): [string, string] | null {
  for (const x of a) for (const y of b) if (overlap(x, y)) return [x, y];
  return null;
}
