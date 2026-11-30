import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { readOrchestrateConfig } from '../config.js';
import { gitCommonDir, gitRoot, hooksDir } from '../git.js';
import { GATE_PRE_PUSH_MARK, hasRafPrePush, WAVE_PRE_PUSH_MARK } from '../hook.js';

const MARK = WAVE_PRE_PUSH_MARK;

/** Le hook que la vague laisse derrière elle quand le projet déclare une porte (L426) : il ne garde que le verdict de la porte au push. */
const GATE_MARK = GATE_PRE_PUSH_MARK;

const gateHook = `#!/bin/sh
${GATE_MARK}
if command -v raf >/dev/null 2>&1; then raf hook pre-push "$@"; [ $? -ne 3 ] || exit 1; fi
exit 0
`;

/** Un hook de cadence (de la vague ou de la porte) : le remplacer ne touche à aucune règle du projet. */
const ours = (text: string) => text.includes(MARK) || text.includes(GATE_MARK);

const waveLine = (wave: string) => `# wave: ${wave}`;

const hook = (wave: string) => `#!/bin/sh
${MARK}
${waveLine(wave)}
# Une session lancée par l'orchestrateur porte CADENCE_ORCHESTRATED : elle ne pousse jamais.
if [ -n "$CADENCE_ORCHESTRATED" ]; then
  echo "cadence orchestrate : push refusé pendant la vague $CADENCE_ORCHESTRATED (le lead pousse)" >&2
  exit 1
fi
# Le push du lead ou d'une session à la main : refusé s'il emporte un commit d'un lot pas prêt de la vague (code 3 de raf seulement : un raf absent ou en panne le laisse passer).
if command -v raf >/dev/null 2>&1; then raf hook pre-push "$@"; [ $? -ne 3 ] || exit 1; fi
exit 0
`;

const hookPath = (repo: string) => join(hooksDir(repo), 'pre-push');

/**
 * Ligne d'exclusion du hook quand `core.hooksPath` pointe dans l'arbre suivi (maritime-atlas : `.githooks`) :
 * sans elle le hook temporaire serait un fichier non suivi du dépôt. null quand le hook est hors de l'arbre
 * (`.git/hooks`, dossier extérieur) : rien à exclure.
 */
function excludeLine(repo: string): string | null {
  const root = gitRoot(repo);
  if (!root) return null;
  const rel = relative(root, hookPath(repo));
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null;
  const dotGit = relative(root, gitCommonDir(repo));
  if (rel === dotGit || rel.startsWith(`${dotGit}/`)) return null;
  return `/${rel.split('\\').join('/')}`;
}

const excludeFile = (repo: string) => join(gitCommonDir(repo), 'info', 'exclude');

/**
 * État de `.git/info/exclude` avant la première vague (fichier absent ? sans retour à la ligne final ?), gardé à côté
 * pour que la fin de vague le restitue à l'octet près. Une reprise garde l'état d'origine déjà noté.
 */
const excludeMemo = (repo: string) => join(gitCommonDir(repo), 'info', 'cadence-exclude-before');

interface ExcludeMemo {
  absent: boolean;
  noFinalNewline: boolean;
  /** Contenu d'origine (absent d'une note écrite par une version antérieure). */
  content?: string;
  /** La ligne d'exclusion du hook était déjà là avant la vague : elle n'est pas la nôtre (L88). */
  hookLine?: boolean;
}

function rememberExclude(repo: string): void {
  const memo = excludeMemo(repo);
  if (existsSync(memo)) return;
  const file = excludeFile(repo);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const line = excludeLine(repo);
  const note: ExcludeMemo = {
    absent: text === null,
    noFinalNewline: text !== null && text !== '' && !text.endsWith('\n'),
    content: text ?? '',
    // Un hook cadence déjà en place = une vague interrompue (0.11.0 sans note) : la ligne est la sienne, pas celle de l'utilisateur (L89).
    hookLine: line !== null && text !== null && !guardPresent(repo) && text.split('\n').includes(line),
  };
  mkdirSync(join(gitCommonDir(repo), 'info'), { recursive: true });
  writeFileSync(memo, JSON.stringify(note));
}

/** La note d'état d'origine, ou null quand elle est absente ou illisible (vide, JSON invalide ou de mauvaise forme) : elle est alors ignorée, jamais une erreur. */
function readExcludeMemo(repo: string): ExcludeMemo | null {
  try {
    const m = JSON.parse(readFileSync(excludeMemo(repo), 'utf8')) as Partial<ExcludeMemo> | null;
    if (m === null || typeof m !== 'object' || typeof m.absent !== 'boolean' || typeof m.noFinalNewline !== 'boolean') return null;
    return { absent: m.absent, noFinalNewline: m.noFinalNewline, content: typeof m.content === 'string' ? m.content : undefined, hookLine: m.hookLine === true };
  } catch {
    return null;
  }
}

function restoreExclude(repo: string): void {
  const memo = excludeMemo(repo);
  if (!existsSync(memo)) return;
  try {
    const before = readExcludeMemo(repo);
    const file = excludeFile(repo);
    if (before && existsSync(file)) {
      const text = readFileSync(file, 'utf8');
      if (before.absent && text === '') rmSync(file, { force: true });
      else if (before.noFinalNewline && text.endsWith('\n') && !text.includes(PW_MARK)) {
        // Le saut de ligne n'est retiré que s'il est celui de la vague : une ligne ajoutée par l'utilisateur depuis reste intacte.
        const ours = before.content === undefined ? true : text === `${before.content}\n`;
        if (ours) writeFileSync(file, text.slice(0, -1));
      }
    }
  } catch {
    // État illisible : on ne casse pas la fin de vague (release() des dépôts suivants).
  } finally {
    rmSync(memo, { force: true });
  }
}

function addExclude(repo: string): void {
  const line = excludeLine(repo);
  if (!line) return;
  const file = excludeFile(repo);
  mkdirSync(join(gitCommonDir(repo), 'info'), { recursive: true });
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (text.split('\n').includes(line)) return;
  appendFileSync(file, `${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`);
}

function removeExclude(repo: string): void {
  const line = excludeLine(repo);
  const file = excludeFile(repo);
  if (!line || !existsSync(file)) return;
  if (readExcludeMemo(repo)?.hookLine) return; // la ligne était déjà là avant la vague : elle reste
  const lines = readFileSync(file, 'utf8').split('\n');
  if (!lines.includes(line)) return;
  writeFileSync(file, lines.filter((l) => l !== line).join('\n'));
}

/** Sorties du MCP Playwright écrites dans le dépôt par une session qui ne respecte pas son dossier de sortie (L50). */
const PW_DIR = '.playwright-mcp';
const PW_PATTERN = `/${PW_DIR}/`;
const PW_MARK = '# cadence orchestrate — sorties Playwright MCP exclues le temps de la vague';

/** Exclut `.playwright-mcp/` le temps de la vague ; une exclusion déjà présente n'est ni dupliquée ni retirée ensuite. */
function addPlaywrightExclude(repo: string): void {
  const file = excludeFile(repo);
  mkdirSync(join(gitCommonDir(repo), 'info'), { recursive: true });
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const lines = text.split('\n');
  if (lines.some((l) => l === PW_PATTERN || l === `${PW_DIR}/` || l === PW_DIR)) return;
  appendFileSync(file, `${text === '' || text.endsWith('\n') ? '' : '\n'}${PW_MARK}\n${PW_PATTERN}\n`);
}

function removePlaywrightExclude(repo: string): void {
  const file = excludeFile(repo);
  if (!existsSync(file)) return;
  const lines = readFileSync(file, 'utf8').split('\n');
  const i = lines.indexOf(PW_MARK);
  if (i < 0 || lines[i + 1] !== PW_PATTERN) return;
  lines.splice(i, 2);
  writeFileSync(file, lines.join('\n'));
}

/**
 * Pose le hook pre-push temporaire. Refus (raison) quand un autre hook pre-push existe : le remplacer
 * modifierait un fichier suivi (husky) ou sauterait une règle du projet. Un hook laissé par une vague
 * interrompue (même marque) est simplement remplacé. Un hook qui porte le bloc durable de `raf hook install` (L766 r1) est gardé tel quel.
 */
export function installPrePush(repo: string, wave = '?'): { ok: true } | { ok: false; reason: string } {
  const file = hookPath(repo);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (text !== null && hasRafPrePush(text)) {
    // Le bloc durable de `raf hook install` (L766 r1) joue déjà `raf hook pre-push`, qui lit la vague vivante, et refuse une session d'orchestrate : rien à poser.
    rememberExclude(repo);
    addPlaywrightExclude(repo);
    return { ok: true };
  }
  if (text !== null && !ours(text)) {
    return { ok: false, reason: `un hook pre-push existe déjà (${file}) : l'orchestrateur ne le remplace pas` };
  }
  mkdirSync(dirname(file), { recursive: true });
  rememberExclude(repo);
  addExclude(repo);
  addPlaywrightExclude(repo);
  writeFileSync(file, hook(wave));
  chmodSync(file, 0o755);
  return { ok: true };
}

/**
 * Retire le hook s'il est le nôtre ; avec `wave`, seulement s'il a été posé par cette vague (jamais celui d'une
 * autre vague vivante, qui garde aussi sa ligne d'exclusion). Hook supprimé ou remplacé par une session : la ligne
 * d'exclusion part quand même, sinon un futur pre-push du projet resterait invisible à git.
 */
export function removePrePush(repo: string, wave?: string): void {
  const file = hookPath(repo);
  if (existsSync(file)) {
    const text = readFileSync(file, 'utf8');
    if (text.includes(MARK)) {
      if (wave !== undefined && !text.split('\n').includes(waveLine(wave))) return;
      rmSync(file, { force: true });
    }
  }
  removeExclude(repo);
  removePlaywrightExclude(repo);
  restoreExclude(repo);
}

/**
 * Fin de la garde de la vague sur un dépôt (L426) : quand le projet déclare une porte (`orchestrate.test` ou `orchestrate.build`), le hook de la vague
 * est remplacé par un hook qui ne garde que la porte, sinon le push de livraison, qui vient après la fin des lots du dépôt, ne serait plus contrôlé.
 * Rien n'est laissé quand aucune porte n'est déclarée (ou la config illisible), quand un autre hook pre-push est en place (celui du projet, ou celui d'une autre
 * vague vivante : il reste), ni quand le dossier des hooks est dans l'arbre suivi (le fichier y serait un fichier non suivi du dépôt).
 */
export function keepGateGuard(repo: string): void {
  try {
    const config = readOrchestrateConfig(join(gitRoot(repo) ?? repo, 'cadence.yaml'));
    if (!config.test && !config.build) return;
  } catch {
    return;
  }
  const file = hookPath(repo);
  if (existsSync(file) || excludeLine(repo) !== null) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, gateHook);
  chmodSync(file, 0o755);
}

/** Pourrait-on poser le hook ? (préconditions, sans écrire) */
export function canInstallPrePush(repo: string): string | null {
  const file = hookPath(repo);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : null;
  return text !== null && !ours(text) && !hasRafPrePush(text) ? `un hook pre-push existe déjà (${file}) : l'orchestrateur ne le remplace pas` : null;
}

/** git sans bloquer la boucle d'événements (un `ls-remote` peut durer 20 s) ; null en cas d'échec ou de délai. */
function out(repo: string, args: string[], timeout = 20_000): Promise<string | null> {
  return new Promise((resolve) => {
    // trimEnd seulement : la première colonne d'un `status --porcelain` peut être une espace.
    execFile('git', args, { cwd: repo, encoding: 'utf8', timeout, maxBuffer: 1024 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : stdout.trimEnd()));
  });
}

/** Le hook temporaire (reconnu à sa marque), ou le bloc durable de `raf hook install` qui garde le push de la même façon (L766 r1), est-il en place ? */
export function guardPresent(repo: string): boolean {
  const file = hookPath(repo);
  if (!existsSync(file)) return false;
  const text = readFileSync(file, 'utf8');
  return text.includes(MARK) || hasRafPrePush(text);
}

/** Ce qui change quand une session pousse : la référence amont locale et les têtes du dépôt distant. */
interface Snapshot {
  head: string | null;
  /** `git status --porcelain` des fichiers suivis. */
  tracked: string[];
  untracked: string[];
  upstream: string | null;
  /** Nom complet de la branche amont (`refs/remotes/origin/main`) : null en HEAD détaché ou sans amont. */
  upstreamRef: string | null;
  /** Branche courante (`main`) ; null en HEAD détaché (L214). */
  branch: string | null;
  /** Nombre d'entrées du reflog de HEAD : celles ajoutées pendant une session disent les commits faits en chemin, même si le HEAD final est revenu sur la branche (L214). */
  reflog: number;
  remote: string | null;
  /** Le hook pre-push de la vague est en place (un hook exclu de git n'apparaît plus dans le statut). */
  guard: boolean;
}

export async function snapshot(repo: string, opts: { remote?: boolean } = {}): Promise<Snapshot> {
  const [status, head, upstream, upstreamRef, branch, reflog, remote] = await Promise.all([
    out(repo, ['status', '--porcelain', '--untracked-files=all']),
    out(repo, ['rev-parse', '--verify', '-q', 'HEAD']),
    out(repo, ['rev-parse', '-q', '--verify', '@{u}']),
    out(repo, ['rev-parse', '-q', '--symbolic-full-name', '@{u}']),
    out(repo, ['symbolic-ref', '-q', '--short', 'HEAD']),
    out(repo, ['reflog', '--format=%H', 'HEAD']),
    opts.remote === false ? Promise.resolve(null) : out(repo, ['ls-remote', '--heads']),
  ]);
  const lines = (status ?? '').split('\n').filter(Boolean);
  // .cadence/runs/ et .cadence/corrections.json (état et cache de l'outil ; le plan et les notes de .cadence/ sont versionnés) et .playwright-mcp/ (sorties du MCP Playwright, écrites dans le dossier courant, qu'un dépôt déjà initialisé n'ignore pas forcément) ne comptent jamais comme un dépôt sale.
  const keep = (l: string) => !/^.. "?(\.cadence\/runs\/|\.cadence\/corrections\.json|\.playwright-mcp\/)/.test(l);
  return {
    head: head?.trim() || null,
    tracked: lines.filter((l) => !l.startsWith('??') && keep(l)),
    untracked: lines.filter((l) => l.startsWith('??') && keep(l)).map((l) => l.slice(3)),
    upstream,
    upstreamRef: upstreamRef?.trim() || null,
    branch: branch?.trim() || null,
    reflog: (reflog ?? '').split('\n').filter(Boolean).length,
    guard: guardPresent(repo),
    remote,
  };
}

/** Durée à la minute : « 12 min », « 5 h 10 min », « 2 j 3 h ». */
export function longDuration(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${String(m % 60).padStart(2, '0')} min`;
  return `${Math.floor(h / 24)} j ${h % 24} h`;
}
