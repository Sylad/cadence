import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { docSyncSet } from '../docsync/docsync.js';
import { PLAN_DEFAULT, PLAN_LEGACY } from '../plan/plan-config.js';
import { readMigrateConfig } from './migrate-config.js';
import { gitRoot, isTracked } from '../git.js';
import { RafError } from '../plan/plan.js';
import { migrerPorte } from '../../scripts/cle-porte.mjs';

/** L'historique n'est pas un lecteur : journaux de commits, journaux ndjson et fichiers d'exécution de `.cadence/`. */
const HISTORY = ['**/CHANGELOG*', '**/*.ndjson', '.cadence/**'];

/** Une référence à l'ancien emplacement que `raf migrate` sait réécrire : le chemin complet, pas suivi d'un nom plus long. */
const REWRITABLE = /docs\/plan\/raf\.yaml(?![\w-]|\.\w)/g;
/** Le chemin construit morceau par morceau : `'docs', 'plan'` (join, éventuellement sur plusieurs lignes) ou `Path('docs') / 'plan'` (pathlib). */
const BUILT = /['"`]docs['"`]\s*\)?\s*[,/]\s*['"`]plan['"`]/;
/**
 * Toute autre façon de désigner docs/plan : un autre fichier du dossier, un dossier, un chemin construit morceau par morceau.
 * Pas un nom plus long : `docs/plans`, `docs/planning`, `docs/plan.md` ne sont pas le dossier du plan (L997, canopy-map-ui).
 */
const OTHER = new RegExp(`docs/plan(?![\\w-]|\\.\\w)(?!/raf\\.yaml(?![\\w-]|\\.\\w))|${BUILT.source}`, 'g');

const MAX_BYTES = 2 * 1024 * 1024;

const BLOCK = 1024 * 1024;
/** Le recouvrement entre deux blocs : un chemin construit (`'docs',\n  'plan'`) ne doit pas passer entre deux. */
const OVERLAP = 4096;

/** Un gros fichier cite-t-il le chemin ? Lu par blocs d'octets (latin1, un octet par caractère) : jamais décodé en une seule chaîne. */
function citesPath(path: string): boolean {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(BLOCK + OVERLAP);
    let kept = 0;
    for (;;) {
      const n = readSync(fd, buf, kept, BLOCK, null);
      if (n === 0) return false;
      const text = buf.toString('latin1', 0, kept + n);
      if (text.includes('docs/plan') || BUILT.test(text)) return true;
      const total = kept + n;
      kept = Math.min(OVERLAP, total);
      buf.copy(buf, 0, total - kept, total);
    }
  } finally {
    closeSync(fd);
  }
}

interface Reader {
  file: string;
  /** Nombre de références réécrites. */
  count: number;
}

interface Unhandled {
  file: string;
  /** Numéro de ligne (1-based) ; absent pour un fichier qu'on ne sait pas lire. */
  line?: number;
  text: string;
}

export interface Migration {
  /** `git mv`, `mv`, ou null quand le plan n'est pas à l'ancien emplacement. */
  move: 'git mv' | 'mv' | null;
  readers: Reader[];
  /** Fichiers épargnés par `migrate.keep` qui citent bien l'ancien chemin. */
  kept: string[];
  unhandled: Unhandled[];
}

/** Les fichiers à lire : ceux que git suit, ou tout le dossier (sans .git ni node_modules) hors d'un dépôt. */
export function candidates(root: string): string[] {
  if (gitRoot(root) === root) {
    return execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 30 })
      .split('\0')
      .filter((f) => f !== '' && existsSync(join(root, f)));
  }
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      if (e.isDirectory()) walk(join(dir, e.name));
      else if (e.isFile()) files.push(relative(root, join(dir, e.name)).split('\\').join('/'));
    }
  };
  walk(root);
  return files;
}

/** Le dépôt a-t-il un plan, à l'ancien emplacement ou au nouveau ? */
export const hasPlan = (root: string): boolean => existsSync(join(root, PLAN_LEGACY)) || existsSync(join(root, PLAN_DEFAULT));

/** La clé de la porte à migrer : `{ retirees }` quand l'ancienne clé est à renommer `porte:`
 * (avec les clés qu'elle perd), null quand il n'y a rien à faire ; refus nommé sinon. */
export function porteMigration(root: string): { retirees: string[] } | null {
  const file = join(root, 'cadence.yaml');
  if (!existsSync(file)) return null;
  const m = migrerPorte(readFileSync(file, 'utf8'));
  if (m.refus !== undefined) throw new RafError(`migration refusée, aucun fichier modifié : ${m.refus}`);
  return m.renommee ? { retirees: m.retirees } : null;
}

/**
 * Renomme l'ancienne clé de la porte en `porte:` dans le cadence.yaml de `root` et retire les clés qu'elle ne lit plus
 * (le texte relu au moment d'écrire : la migration du plan a pu le toucher).
 */
export function applyPorteMigration(root: string): void {
  const file = join(root, 'cadence.yaml');
  const m = migrerPorte(readFileSync(file, 'utf8'));
  if (m.refus !== undefined) throw new RafError(`migration de cadence.yaml refusée : ${m.refus}`);
  if (m.renommee) writeFileSync(file, m.texte);
}

/**
 * Ce que planMigration relèverait dans `text` s'il était le fichier `file` de `root` : chaque ligne qui cite l'ancien emplacement du plan (réécrite
 * par `cadence migrate`, ou non traitée), `ligne  texte` ; rien pour un fichier gardé (migrate.keep) ou d'historique. cadence release le joue sur
 * les formes de docs/whats-new.md qu'elle écrit, avant le rejeu de la CI (L1106 : la 3.1.0 recopiait le chemin hérité d'une entrée, R7 de
 * migrate rouge dans le clone).
 */
export function mentionsPlanHerite(root: string, file: string, text: string): string[] {
  const config = join(root, 'cadence.yaml');
  const keep = existsSync(config) ? readMigrateConfig(config).keep : [];
  if (docSyncSet(keep)(file) || docSyncSet(HISTORY)(file)) return [];
  // chaque mention une fois, dans l'ordre (OTHER exclut le chemin complet que REWRITABLE trouve)
  const at = new Set<number>();
  for (const re of [REWRITABLE, OTHER]) for (const m of text.matchAll(new RegExp(re.source, 'g'))) at.add(m.index);
  return [...at].sort((a, b) => a - b).map((i) => {
    const debut = text.lastIndexOf('\n', i - 1) + 1;
    const fin = text.indexOf('\n', i) < 0 ? text.length : text.indexOf('\n', i);
    const from = Math.max(debut, i - 60);
    const to = Math.min(fin, i + 80);
    const line = text.slice(0, i).split('\n').length;
    return `ligne ${line} : ${from > debut ? '…' : ''}${text.slice(from, to).trim()}${to < fin ? '…' : ''}`;
  });
}

/** Ce que la migration ferait, sans rien modifier. Rejouable : un plan déjà déplacé ne laisse que les lecteurs restants. */
export function planMigration(root: string): Migration {
  const hasLegacy = existsSync(join(root, PLAN_LEGACY));
  const hasDefault = existsSync(join(root, PLAN_DEFAULT));
  if (hasLegacy && hasDefault) throw new RafError(`${PLAN_LEGACY} et ${PLAN_DEFAULT} existent tous deux : migration refusée, fusionner ou supprimer l'un des deux d'abord`);
  if (!hasLegacy && !hasDefault) throw new RafError(`aucun plan à migrer : ni ${PLAN_LEGACY} ni ${PLAN_DEFAULT} sous ${root}`);
  const config = readMigrateConfig(join(root, 'cadence.yaml'));
  const isKept = docSyncSet(config.keep);
  const isHistory = docSyncSet(HISTORY);
  const result: Migration = { move: hasLegacy ? (gitRoot(root) && isTracked(root, PLAN_LEGACY) ? 'git mv' : 'mv') : null, readers: [], kept: [], unhandled: [] };
  for (const file of candidates(root).sort()) {
    if (file === PLAN_LEGACY || file === PLAN_DEFAULT || isHistory(file)) continue;
    const path = join(root, file);
    // ni lien symbolique (sa cible est lue sous son propre nom), ni dossier (sous-module), ni fichier hors du commun
    const stat = lstatSync(path);
    if (!stat.isFile()) continue;
    // un gros fichier n'est jamais lu en entier ni décodé : cherché par blocs, signalé s'il cite le chemin, ignoré sinon
    if (stat.size > MAX_BYTES) {
      if (!citesPath(path)) continue;
      if (isKept(file)) result.kept.push(file);
      else result.unhandled.push({ file, text: 'fichier de plus de 2 Mio qui cite le chemin : trop gros pour être réécrit' });
      continue;
    }
    const buffer = readFileSync(path);
    const text = buffer.toString('utf8');
    if (!text.includes('docs/plan') && !BUILT.test(text)) continue;
    if (isKept(file)) {
      result.kept.push(file);
      continue;
    }
    if (buffer.includes(0)) {
      result.unhandled.push({ file, text: 'fichier binaire : le chemin ne peut pas y être réécrit' });
      continue;
    }
    if (!Buffer.from(text, 'utf8').equals(buffer)) {
      result.unhandled.push({ file, text: 'fichier non UTF-8 : le réécrire en altérerait les octets' });
      continue;
    }
    // le texte entier, pas ligne par ligne : un chemin construit peut s'étendre sur plusieurs lignes ; signalé à la ligne où il commence
    const lines = text.split('\n');
    const seen = new Set<number>();
    for (const m of text.matchAll(OTHER)) {
      const line = text.slice(0, m.index).split('\n').length;
      if (seen.has(line)) continue;
      seen.add(line);
      result.unhandled.push({ file, line, text: lines[line - 1]!.trim().slice(0, 160) });
    }
    const count = text.match(REWRITABLE)?.length ?? 0;
    if (count > 0) result.readers.push({ file, count });
  }
  return result;
}

/** Les lignes d'un lecteur non traité : `chemin:ligne  texte`. */
const unhandledRows = (m: Migration): string[] => m.unhandled.map((u) => `  ${u.file}${u.line === undefined ? '' : `:${u.line}`}  ${u.text}`);

/** Ce qui reste tel quel : les fichiers de migrate.keep, puis, le plan déjà à sa place, les mentions de docs/plan non traitées (L997). */
function leftAsIs(m: Migration): string[] {
  const out: string[] = [];
  if (m.kept.length > 0) out.push(`laissés tels quels (migrate.keep) : ${m.kept.length} fichiers`, ...m.kept.map((f) => `  ${f}`));
  if (!m.move && m.unhandled.length > 0) {
    out.push(`laissés tels quels (le plan est déjà à ${PLAN_DEFAULT}, rien n'est déplacé) : ${m.unhandled.length} mention(s) de docs/plan`, ...unhandledRows(m));
  }
  return out;
}

/** Les lignes de la clé de la porte renommée : le renommage, puis les clés retirées. */
const porteLines = (p: { retirees: string[] }): string[] => [
  'cadence.yaml : orchestrate: renommée porte:',
  ...(p.retirees.length ? [`  clés retirées (ne servaient qu'aux vagues) : ${p.retirees.join(', ')}`] : []),
];

/**
 * La sortie lisible de la migration (aussi pour --dry-run) : le déplacement, chaque fichier touché, ce qui est épargné, puis la clé de la porte renommée.
 * `m` null : le dépôt n'a pas de plan, seule la clé est migrée.
 */
export function describeMigration(m: Migration | null, dryRun: boolean, porte: { retirees: string[] } | null = null): string[] {
  const out: string[] = [];
  if (dryRun) out.push('raf migrate --dry-run : rien n\'est modifié');
  if (!m) return porte ? [...out, ...porteLines(porte)] : out;
  if (!m.move && m.readers.length === 0 && !porte) out.push(`rien à migrer : le plan est déjà à ${PLAN_DEFAULT} et aucun lecteur ne cite ${PLAN_LEGACY}`);
  out.push(m.move ? `plan : ${m.move} ${PLAN_LEGACY} ${PLAN_DEFAULT}` : `plan : déjà à ${PLAN_DEFAULT}`);
  if (m.readers.length === 0) out.push('lecteurs : rien à mettre à jour');
  else {
    const refs = m.readers.reduce((n, r) => n + r.count, 0);
    out.push(`lecteurs mis à jour : ${m.readers.length} fichiers, ${refs} références`);
    for (const r of m.readers) out.push(`  ${r.file} (${r.count})`);
  }
  out.push(...leftAsIs(m));
  return porte ? [...out, ...porteLines(porte)] : out;
}

/**
 * Le refus : un lecteur reste non traité alors que le plan va quitter docs/plan. Null quand le plan est déjà à sa place (L997) : rien n'est déplacé,
 * une mention restante de docs/plan ne peut rien casser (souvent le plan d'un AUTRE dépôt, comme tableau.py de cluster-sante qui lit celui de maritime).
 */
export function unhandledError(m: Migration): RafError | null {
  if (!m.move || m.unhandled.length === 0) return null;
  return new RafError(`migration refusée, aucun fichier modifié : ${m.unhandled.length} lecteur(s) non traité(s) (à corriger à la main, ou à déclarer sous migrate.keep dans cadence.yaml s'ils ne lisent pas le plan) :\n${unhandledRows(m).join('\n')}`);
}

/** Déplace le plan puis réécrit les lecteurs. L'appelant a vérifié qu'aucun lecteur n'est non traité. */
export function applyMigration(root: string, m: Migration): void {
  if (m.move) {
    mkdirSync(join(root, dirname(PLAN_DEFAULT)), { recursive: true });
    if (m.move === 'git mv') execFileSync('git', ['mv', '--', PLAN_LEGACY, PLAN_DEFAULT], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    else renameSync(join(root, PLAN_LEGACY), join(root, PLAN_DEFAULT));
  }
  for (const r of m.readers) {
    const path = join(root, r.file);
    writeFileSync(path, readFileSync(path, 'utf8').replace(REWRITABLE, PLAN_DEFAULT));
  }
}
