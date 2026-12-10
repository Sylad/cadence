import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { RafError } from '../plan/plan.js';
import { claudeConfigDir, projectLogDir } from '../session-claude/launch.js';

/** Taille (octets) au-delà de laquelle l'index MEMORY.md est signalé quand `memory.indexMaxBytes` n'est pas posé. */
const MEMORY_INDEX_MAX_BYTES = 12_000;

/** L'index de la mémoire de Claude Code du dossier `dir` (celui où la session est lancée, jamais la racine git). */
function memoryIndexPath(env: MemoryEnv, dir: string): string {
  return join(projectLogDir(claudeConfigDir(env), dir), 'memory', 'MEMORY.md');
}

// « - », puis au plus « ** », « [ » et « ⚠ », puis un jour « jj-mm » : le nom du fichier lié ne compte pas.
const DATED = /^- (?:\*\*)?\[?(?:⚠️?\s*)?(?:0[1-9]|[12]\d|3[01])-(?:0[1-9]|1[0-2])(?!\d)/;

/** Les entrées datées d'un index : leur nombre et leur poids en octets (fin de ligne comprise). */
function datedEntries(text: string): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  const lines = text.replace(/^\uFEFF/, '').split('\n');
  for (const [i, line] of lines.entries()) {
    const bare = line.replace(/\r$/, '');
    if (!DATED.test(bare)) continue;
    count++;
    // la fin de ligne ne compte que si elle existe : la dernière ligne peut ne pas en avoir
    bytes += Buffer.byteLength(line) + (i < lines.length - 1 ? 1 : 0);
  }
  return { count, bytes };
}

type MemoryCheck =
  | { kind: 'ok' }
  | { kind: 'unreadable'; cause: string }
  | { kind: 'over'; size: number; max: number; count: number; bytes: number };

/** Mesure l'index : absent ou au plus égal au seuil = `ok` ; une lecture impossible se dit au lieu de lever. Ne modifie rien. */
function checkMemoryIndex(env: MemoryEnv, dir: string, max: number): MemoryCheck {
  let buf: Buffer;
  try {
    buf = readFileSync(memoryIndexPath(env, dir));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'ENOENT' ? { kind: 'ok' } : { kind: 'unreadable', cause: (e as Error).message.split('\n')[0] };
  }
  if (buf.length <= max) return { kind: 'ok' };
  return { kind: 'over', size: buf.length, max, ...datedEntries(buf.toString('utf8')) };
}

const NO_DATED = "aucune entrée datée à regrouper dans l'index MEMORY.md";

/** Les lignes de la section « Mémoire » de `session close`, précédée d'une ligne vide (aucune quand l'index est sain). */
function closeLines(c: MemoryCheck): string[] {
  if (c.kind === 'ok') return [];
  if (c.kind === 'unreadable') return [`\nMémoire : l'index MEMORY.md est illisible (${c.cause}), sa taille n'est pas contrôlée`];
  return [
    `\nMémoire : l'index MEMORY.md pèse ${c.size} octets (seuil ${c.max})`,
    c.count === 0
      ? `  ${NO_DATED}`
      : `  ${c.count} entrée(s) datée(s) (${c.bytes} octets) à regrouper sous une ligne vers un index secondaire — le skill propose, l'humain décide`,
  ];
}

function tourLines(c: MemoryCheck): string[] {
  if (c.kind === 'ok') return [];
  if (c.kind === 'unreadable') return [`mémoire · MEMORY.md illisible (${c.cause})`];
  const tail = c.count === 0 ? 'aucune entrée datée à regrouper' : `${c.count} entrée(s) datée(s) à regrouper (cadence session close détaille)`;
  return [`mémoire · MEMORY.md ${c.size} octets > seuil ${c.max} · ${tail}`];
}

/**
 * Clé `memory.indexMaxBytes` de cadence.yaml : seuil, en octets, de l'avertissement ; `undefined` quand elle est absente.
 * Une valeur qui n'est pas un entier ≥ 1 est refusée.
 */
export function readMemoryIndexMax(file: string): number | undefined {
  if (!existsSync(file)) return undefined;
  let raw: unknown;
  try {
    raw = parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new RafError(`${file} illisible : ${(e as Error).message.split('\n')[0]}`);
  }
  const m = (raw as { memory?: unknown } | null)?.memory;
  if (m == null) return undefined;
  if (typeof m !== 'object' || Array.isArray(m)) throw new RafError(`${file} : memory doit être un objet { indexMaxBytes }`);
  for (const k of Object.keys(m)) if (k !== 'indexMaxBytes') throw new RafError(`${file} : memory.${k} inconnu (attendu : indexMaxBytes)`);
  const v = (m as { indexMaxBytes?: unknown }).indexMaxBytes;
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new RafError(`${file} : memory.indexMaxBytes doit être un entier ≥ 1 (octets), pas ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
  return v;
}

type MemoryEnv = Record<string, string | undefined>;

/**
 * Pour `session close` : le contexte de la mesure, relu à l'appel (une clé invalide lève alors avant tout rapport). Le seuil vient
 * du `cadence.yaml` que la commande lit.
 */
export function closeMemoryLines(env: MemoryEnv, dir: string, configFile: string): () => string[] {
  return () => closeLines(checkMemoryIndex(env, dir, readMemoryIndexMax(configFile) ?? MEMORY_INDEX_MAX_BYTES));
}

/**
 * Pour `lead tour` : la ligne « mémoire » du dossier parent, avec le seuil de son cadence.yaml. Une clé invalide n'arrête pas le tour : une ligne d'erreur
 * remplace la ligne « mémoire » ; un cadence.yaml illisible a déjà sa ligne d'erreur en tête de tour et n'en ajoute pas ici.
 */
export function tourMemoryLines(env: MemoryEnv, parent: string): string[] {
  try {
    return tourLines(checkMemoryIndex(env, parent, readMemoryIndexMax(join(parent, 'cadence.yaml')) ?? MEMORY_INDEX_MAX_BYTES));
  } catch (e) {
    const message = (e as Error).message;
    return / : memory/.test(message) ? [`cadence.yaml · ✗ erreur : ${message.replace(/^.*cadence\.yaml : /, '')}`] : [];
  }
}

/** L922/t8 : l'index secondaire où le tassement déplace les entrées datées, à côté de MEMORY.md. */
const SECONDAIRE = 'index-secondaire.md';
/** Une ligne qui dit une règle de comportement : jamais déplacée, même datée. */
const REGLE = /\b(?:règle|toujours|jamais|ne pas|interdit|obligatoire|doit|must|never|always)\b/i;
const POINTEUR = `- [Index secondaire](${SECONDAIRE}) : entrées datées tassées par cadence session close --tasser (aucune note supprimée)`;

/** Les lignes que le tassement peut déplacer : datées, sans ⚠, sans règle de comportement ; dans l'ordre du fichier (les plus anciennes en tête). */
const deplacable = (line: string): boolean => DATED.test(line.replace(/\r$/, '')) && !line.includes('⚠') && !REGLE.test(line);

/**
 * L922/t8 (S13) : tasse l'index MEMORY.md du dossier `dir` sous `max` octets, sans modèle. Déplace vers `index-secondaire.md` (à côté) des entrées
 * datées, dans l'ordre du fichier, jamais une ligne ⚠ ni une règle de comportement ; aucune note n'est supprimée, MEMORY.md garde une ligne vers
 * l'index secondaire. Écrit l'index secondaire avant MEMORY.md : une coupure laisse un doublon, jamais une perte. Rend les lignes du rapport.
 */
export function tasserIndex(env: MemoryEnv, dir: string, max: number, today: string): string[] {
  const file = memoryIndexPath(env, dir);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? [] : [`\nMémoire : tassement impossible, MEMORY.md illisible (${(e as Error).message.split('\n')[0]})`];
  }
  const avant = Buffer.byteLength(text);
  if (avant <= max) return [];
  const lines = text.split('\n');
  const pointeur = lines.some((l) => l.includes(`(${SECONDAIRE})`)) ? [] : [POINTEUR];
  const gardees = [...lines];
  const deplacees: string[] = [];
  const taille = () => Buffer.byteLength([...pointeur, ...gardees].join('\n'));
  for (let i = 0; i < gardees.length && taille() > max;) {
    if (deplacable(gardees[i]!)) deplacees.push(...gardees.splice(i, 1));
    else i++;
  }
  if (!deplacees.length) return [`\nMémoire : MEMORY.md pèse ${avant} octets (seuil ${max}) et n'a aucune entrée datée à tasser (règles, ⚠ et lignes non datées restent) — à l'humain de regrouper`];
  const secondaire = join(dirname(file), SECONDAIRE);
  appendFileSync(secondaire, `${existsSync(secondaire) ? '\n' : '# Index secondaire de la mémoire\n\n'}## Tassé le ${today}\n\n${deplacees.join('\n')}\n`);
  const titre = gardees.findIndex((l) => l.trim() !== '');
  gardees.splice(titre >= 0 && /^#/.test(gardees[titre]!) ? titre + 1 : 0, 0, ...pointeur);
  writeFileSync(file, gardees.join('\n'));
  const apres = Buffer.byteLength(gardees.join('\n'));
  return [
    `\nMémoire : index tassé : ${deplacees.length} entrée(s) datée(s) déplacée(s) vers ${SECONDAIRE}, MEMORY.md ${avant} → ${apres} octets (seuil ${max})`,
    ...(apres > max ? ['  encore au-dessus du seuil : ce qui reste est règle, ⚠ ou non daté — à l\'humain de regrouper'] : []),
  ];
}

/** Le tassement de `session close --tasser` (ou de `session.memoire.tasser: on`), au seuil du cadence.yaml lu. */
export function tasserLines(env: MemoryEnv, dir: string, configFile: string, today: string): string[] {
  return tasserIndex(env, dir, readMemoryIndexMax(configFile) ?? MEMORY_INDEX_MAX_BYTES, today);
}
