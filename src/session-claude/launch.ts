import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { parse } from 'yaml';
import { RafError } from '../plan/plan.js';
import { sandboxEnv } from './sandbox.js';
import { SlotAbandoned } from '../registre/registry.js';
import { TEST_WORKERS_ENV } from '../porte/workers.js';
import { killMarked, RUN_SESSION_VAR, SESSION_MARK_VAR, TreeTracker } from '../proc.js';
import { isQuotaMessage, lacksStructuredOutput, parseSession, salvageUsage, sumTokens, tokensOf, type SessionResult, type Tokens } from './result.js';

/** Niveau d'effort d'une session (`claude -p --effort`) ; `default` : pas de `--effort`, le niveau de la session. */
type Effort = 'default' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Les étapes qui sont une session de claude. */
export type SessionKind = 'implement' | 'fix' | 'review' | 'ux' | 'review-small' | 'precheck' | 'spec' | 'accept' | 'maquette' | 'fiche' | 'probe';
export type Model = 'sonnet' | 'opus' | 'haiku';
/** Un nom de modèle libre : l'escalade et `@<modèle>` d'un lot passent le nom tel quel à `claude --model`, sans liste fermée. */
export type AnyModel = Model | (string & {});

export interface StepSpec {
  /** La sorte de session ; `ref` : la lecture de `cadence ref analyse`, seule à être lancée aujourd'hui. */
  kind: SessionKind | 'ref';
  /** Identifiant de la session (uuid), passé à `claude --session-id` : son journal se retrouve sans deviner. */
  sessionId: string;
  brief: string;
  model: AnyModel;
  /** Niveau d'effort de la passe (`--effort`). Absent ou `default` : pas de drapeau. */
  effort?: Effort;
  /** Schéma JSON de la sortie structurée de l'étape. */
  schema: object;
  /** Agent du paquet (revues seulement). */
  agent?: string;
  cwd: string;
  /** Nom de la session, posé dans RUN_SESSION_VAR (proc.ts) : la CLI y refuse le travail du lead. */
  label: string;
  /** Clé du lot (`projet:lot`), pour le journal de l'attente d'un créneau. */
  lot?: string;
  permissionMode: string;
  addDirs: string[];
  timeoutMs: number;
  /** Prolongation à l'échéance d'une étape d'écriture qui commite, transmise au lanceur. */
  extend?: LaunchOpts['extend'];
  /** Dossier `bin` d'un Node (`.nvmrc` du projet) : mis en tête du PATH de la session, jamais du processus qui la lance. */
  nodeBin?: string;
  /** Part de la machine de la session : posée en CADENCE_TEST_WORKERS ; absent, rien n'est posé. */
  testWorkers?: number;
  /** `tool/bin` de l'instantané du paquet : `raf` et `cadence`, en tête du PATH de la session (avant le Node du projet). */
  toolBin?: string;
  /** Fichier de configuration MCP de l'étape (écrit par l'appelant) : passé avec `--strict-mcp-config`, seuls ses serveurs sont chargés. */
  mcpConfig?: string;
  /** Le serveur Playwright est chargé pour cette étape : un agent aux outils restreints reçoit alors ses outils MCP. */
  playwright?: boolean;
  /**
   * Plugins (`enabledPlugins`) de l'utilisateur et du projet désactivés dans la session : leurs hooks et leurs skills ne chargent plus son contexte ; ses
   * autres réglages restent. Absent ou vide : pas de `--settings`.
   */
  disablePlugins?: readonly string[];
  /**
   * Le hook de bornes joint au `--settings` de la session : `cadence claude-hook bornes` après Write, Edit et MultiEdit. Les plugins étant coupés, celui de
   * `hooks/hooks.json` ne se charge pas ; les étapes qui écrivent les fichiers du lot (implement, fix) le reçoivent ainsi.
   */
  boundsHook?: boolean;
  /** Étape lancée par `claude-local` (modèle Ollama de Big-Blue, hors quota) : arguments de `buildLocalArgs`, jamais de relance `--resume`. */
  local?: boolean;
  /** Dossier temporaire de la session : exporté en `TMPDIR`, hors du dépôt, pour que ses journaux et dumps n'y salissent pas l'arbre de travail. */
  tmpDir?: string;
  /** La session n'a pas accès à la production : `prodAccess` du projet lève la restriction (défaut : coupé). */
  prodAccess?: boolean;
}

export interface AgentDef {
  description: string;
  prompt: string;
  tools?: string[];
  /**
   * `omitClaudeMd: true` du frontmatter (L1010) : l'agent juge sans les CLAUDE.md du projet, de ses dossiers parents ni de l'utilisateur.
   * Claude Code ne l'applique qu'à un sous-agent ; lancé par `--agent`, l'agent est l'agent principal et le CLAUDE.md reste chargé
   * (mesuré en 2.1.271 par L138, revérifié en 2.1.337) : la session reçoit donc aussi `claudeMdExcludes` (`SANS_CLAUDE_MD`) dans son `--settings`.
   */
  omitClaudeMd?: true;
}

/**
 * Les motifs `claudeMdExcludes` d'une session sans aucun CLAUDE.md : ceux du projet, de ses sous-dossiers et de ses parents, et celui
 * de l'utilisateur (mesuré en 2.1.337 : les trois fichiers d'un dépôt de test ne sont plus dans le contexte, ni leurs jetons).
 */
export const SANS_CLAUDE_MD = ['**/CLAUDE.md', '**/CLAUDE.local.md'];

export interface LaunchOutcome {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface LaunchOpts {
  cwd: string;
  /** Variables ajoutées à l'environnement du processus. */
  env: Record<string, string>;
  timeoutMs: number;
  /** Appelé avec le pid dès le démarrage (pour l'état). */
  onSpawn?: (pid: number) => void;
  /** Lancer `claude-local` plutôt que `claude`. */
  local?: boolean;
  /** Variables retirées de l'environnement hérité (accès à la production). */
  unset?: string[];
  /** Clé du lot (`projet:lot`) qui lance la session : l'attente d'un créneau s'inscrit au journal sous ce lot. */
  lot?: string;
  /**
   * Prolongation à l'échéance : `progressed()` dit si la session a commité depuis la dernière échéance (ou son départ) ;
   * si oui, elle reçoit `ms` de plus, `max` fois au plus. Absent : l'échéance coupe.
   */
  extend?: { progressed: () => boolean; ms: number; max: number };
}

/** Le lanceur : injecté dans les tests, `realClaude` en vrai. Jamais `--resume` d'une session de travail, sauf la relance de mise en forme. */
export type ClaudeFn = (args: string[], opts: LaunchOpts) => Promise<LaunchOutcome>;

/**
 * Outils interdits à toute session : pas de sous-agent, pas de push, de livraison, de verdict ni de rescellé d'un test d'acceptation (le chemin du lead) ; pas
 * de `Monitor` (tâche de fond que `-p` attend).
 */
export const DISALLOWED = ['Agent', 'Monitor', 'Bash(git push:*)', 'Bash(cadence deliver:*)', 'Bash(raf done:*)', 'Bash(raf review:*)', 'Bash(raf ux:*)', 'Bash(cadence spec reseal:*)', 'Bash(raf spec reseal:*)'];

/** Outils MCP du serveur Playwright, par le préfixe du serveur (sonde réelle : `mcp__playwright` expose tous les `browser_*`). */
export const PLAYWRIGHT_TOOLS = 'mcp__playwright';

/**
 * Agents passés à `--agents` : le seul agent de l'étape, pas tout le paquet (94 Ko mesurés contre 22 Ko : au-delà de 128 Kio
 * par argument, le spawn échoue en E2BIG, issue #28). Sans agent d'étape, rien. S'il charge Playwright et a une liste d'outils, il y gagne
 * les outils du serveur (sinon il ne peut pas l'appeler).
 */
function agentsFor(spec: StepSpec, agents: Record<string, AgentDef>): Record<string, AgentDef> {
  const a = agentOf(spec, agents);
  if (!spec.agent || !a) return {};
  if (!spec.playwright || !a.tools) return { [spec.agent]: a };
  return { [spec.agent]: { ...a, tools: [...a.tools, ...(a.tools.includes(PLAYWRIGHT_TOOLS) ? [] : [PLAYWRIGHT_TOOLS])] } };
}

/** Limite d'un argument de ligne de commande sous Linux (`MAX_ARG_STRLEN`) : au-delà, le spawn échoue en E2BIG. */
const MAX_ARG_BYTES = 131_072;

/** La définition de l'agent de l'étape, lue sur les seules clés propres du paquet (`constructor`, `__proto__`… ne sont pas des agents). */
function agentOf(spec: StepSpec, agents: Record<string, AgentDef>): AgentDef | undefined {
  return spec.agent && Object.hasOwn(agents, spec.agent) ? agents[spec.agent] : undefined;
}

function effortArgs(spec: StepSpec): string[] {
  return spec.effort && spec.effort !== 'default' ? ['--effort', spec.effort] : [];
}

/**
 * Retire `run_in_background` de Bash et des sous-agents : `claude -p` attend toute tâche de fond avant de sortir (jusqu'à 10 min d'inactivité), sinon la
 * session finie ne rend pas la main.
 */
const NO_BACKGROUND_ENV = { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' };

/** Coupe la couche Vulkan de Mesa `device_select`, qui ouvre l'affichage (WSLg) au lancement du GPU de Chromium : sur mini-blue, les captures Playwright
 * expiraient tant que l'affichage ne répondait pas (docs/mesures/captures-playwright-2026-12-02.md ; même valeur que
 * ENV_NAVIGATEUR de v2/src/bench/bras.ts).
 */
const NAVIGATEUR_ENV = { NODEVICE_SELECT: '1' };

/** Dossier de Claude Code de l'utilisateur : `CLAUDE_CONFIG_DIR`, sinon `~/.claude` (le `HOME` de l'environnement donné : les tests en simulent un). */
export function claudeConfigDir(env: Record<string, string | undefined> = process.env): string {
  return env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude');
}

/**
 * Les fichiers de réglages dont les plugins activés comptent pour une session lancée dans `cwd` : celui de
 * l'utilisateur (`claudeHome`, s'il est connu), ceux du projet et du dossier.
 */
export function settingsFiles(claudeHome: string | undefined, cwd: string): string[] {
  return [...(claudeHome ? [join(claudeHome, 'settings.json')] : []), join(cwd, '.claude', 'settings.json'), join(cwd, '.claude', 'settings.local.json')];
}

/**
 * Identifiants des plugins activés (`enabledPlugins: { "<id>": true }`) dans l'un des fichiers de réglages donnés ; un
 * fichier absent ou illisible ne compte pas.
 */
export function enabledPlugins(files: string[]): string[] {
  const ids = new Set<string>();
  for (const file of files) {
    let settings: { enabledPlugins?: Record<string, unknown> };
    try {
      settings = JSON.parse(readFileSync(file, 'utf8')) as typeof settings;
    } catch {
      continue;
    }
    for (const [id, on] of Object.entries(settings?.enabledPlugins ?? {})) if (on === true) ids.add(id);
  }
  return [...ids];
}

/**
 * L'entrée PostToolUse du hook de bornes, la même que dans `hooks/hooks.json` (test `bornes-fichiers-l626`) : jointe au `--settings` des sessions implement et
 * fix, où le plugin `cadence` est coupé avec les autres. `cadence` est celui de `tool/bin` (`toolBin`), en tête du PATH de la session.
 */
export const BOUNDS_HOOK = { matcher: 'Write|Edit|MultiEdit', hooks: [{ type: 'command', command: 'command -v cadence >/dev/null 2>&1 && cadence claude-hook bornes || true' }] };

/**
 * `--settings` d'une session : un JSON qui ne porte que les plugins de l'utilisateur et du projet à `false`, pour
 * une étape qui écrit les fichiers du lot, le hook de bornes (`BOUNDS_HOOK`) et, pour un agent `omitClaudeMd`, `claudeMdExcludes`. Un plugin désactivé n'enregistre ni ses
 * hooks (celui de démarrage de superpowers injecte 3,4 ko) ni ses skills : le contexte qu'une session, qui n'en appelle
 * aucun, ne paie plus (mesure : `docs/mesures/contexte-session-2026-10-28.md`). Rien d'autre n'est touché ni relayé :
 * les réglages de l'utilisateur et du projet s'appliquent avec leur précédence normale (`--settings` l'emporte sur un
 * projet qui active le plugin, vérifié), ses hooks compris. En argument, pas dans un fichier : des identifiants
 * seulement (`nom@marketplace`, aucun secret), 1 000 plugins pèsent 50 ko sous la limite d'un argument Linux (128 ko).
 */
const settingsArgs = (spec: StepSpec, agents: Record<string, AgentDef>): string[] => {
  const settings: Record<string, unknown> = {};
  if (agentOf(spec, agents)?.omitClaudeMd) settings.claudeMdExcludes = SANS_CLAUDE_MD;
  if (spec.disablePlugins?.length) settings.enabledPlugins = Object.fromEntries(spec.disablePlugins.map((id) => [id, false]));
  if (spec.boundsHook) settings.hooks = { PostToolUse: [BOUNDS_HOOK] };
  return Object.keys(settings).length ? ['--settings', JSON.stringify(settings)] : [];
};

/**
 * Le corps commun d'une session `claude -p` et de sa relance : prompt, schéma, modèle, effort, agent restreint, puis
 * (après `session`) mode de permission, dossiers, plugins désactivés, interdits et MCP. `session` : `--session-id <id>`
 * ou `--resume <id>`.
 */
function claudeArgs(spec: StepSpec, agents: Record<string, AgentDef>, prompt: string, session: ['--session-id' | '--resume', string]): string[] {
  const args = ['-p', prompt, '--output-format', 'json', '--json-schema', JSON.stringify(spec.schema), '--model', spec.model, ...effortArgs(spec)];
  if (spec.agent) {
    if (!agentOf(spec, agents)) throw new RafError(`agent introuvable dans le paquet : ${spec.agent}`);
    const json = JSON.stringify(agentsFor(spec, agents));
    if (Buffer.byteLength(json) >= MAX_ARG_BYTES) throw new RafError(`agent trop gros pour l'argument --agents (${Buffer.byteLength(json)} octets, limite ${MAX_ARG_BYTES}) : ${spec.agent}`);
    args.push('--agents', json, '--agent', spec.agent);
  }
  args.push(...session, '--permission-mode', spec.permissionMode);
  for (const d of spec.addDirs) args.push('--add-dir', d);
  args.push(...settingsArgs(spec, agents), '--disallowedTools', ...DISALLOWED);
  if (spec.mcpConfig) args.push('--strict-mcp-config', '--mcp-config', spec.mcpConfig);
  return args;
}

export const buildArgs = (spec: StepSpec, agents: Record<string, AgentDef>): string[] => claudeArgs(spec, agents, spec.brief, ['--session-id', spec.sessionId]);

/**
 * Arguments de `claude-local` : le prompt vient en premier, le script ajoute lui-même `--bare`, `--model` et le
 * serveur Ollama. Le harnais `--bare` ne charge pas `--agents` : le prompt de l'agent est joint au brief et ses outils
 * passent par `--tools`. Pas de `--effort`, pas de MCP (aucune étape locale n'en charge).
 */
export function buildLocalArgs(spec: StepSpec, agents: Record<string, AgentDef>): string[] {
  const a = agentOf(spec, agents);
  if (spec.agent && !a) throw new RafError(`agent introuvable dans le paquet : ${spec.agent}`);
  const args = [a ? `${a.prompt}\n\n${spec.brief}` : spec.brief, '--output-format', 'json', '--json-schema', JSON.stringify(spec.schema)];
  if (a?.tools) args.push('--tools', a.tools.join(','));
  args.push('--session-id', spec.sessionId, '--permission-mode', spec.permissionMode);
  for (const d of spec.addDirs) args.push('--add-dir', d);
  args.push('--disallowedTools', ...DISALLOWED);
  return args;
}

const sansGuillemets = (v: string): string => v.trim().replace(/^(["'])([\s\S]*)\1$/, '$2');

/**
 * L'en-tête d'une définition d'agent ou de skill. Un fichier installé chez l'utilisateur écrit souvent sa description sans guillemets, avec « : » dedans :
 * Claude Code le charge, YAML le refuse (L1327). Refusé, il se lit clé par clé, les lignes en retrait à la suite ; `tools` en ligne, entre crochets ou en liste.
 */
export function enTete(bloc: string): Record<string, unknown> {
  const lf = bloc.replace(/\r\n/g, '\n');
  try { return (parse(lf) ?? {}) as Record<string, unknown>; } catch {
    return Object.fromEntries([...lf.matchAll(/^([A-Za-z][\w-]*):(.*(?:\n[ \t].*)*)/gm)].map(([, cle, v]) => [cle!,
      cle === 'tools' ? v!.split(/[,\n]/).map((t) => sansGuillemets(t.replace(/^\s*(?:- |\[)|\]\s*$/g, ''))).filter(Boolean)
        : cle === 'omitClaudeMd' ? v!.trim() === 'true' : sansGuillemets(v!.replace(/\s+/g, (blancs) => blancs.includes('\n') ? ' ' : blancs))]));
  }
}

/** Définitions d'agents d'un dossier (`agents/*.md` : paquet, projet ou utilisateur) au format de --agents. Un fichier sans nom ni description est passé. */
export function readAgents(dir: string): Record<string, AgentDef> {
  const out: Record<string, AgentDef> = {};
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.md'))) {
    const text = readFileSync(join(dir, f), 'utf8');
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
    if (!m) continue;
    const meta = enTete(m[1]!) as { name?: string; description?: string; tools?: string; omitClaudeMd?: unknown };
    if (!meta?.name || !meta.description) continue;
    out[meta.name] = {
      description: meta.description,
      prompt: m[2].trim(),
      // Outils restreints : StructuredOutput ajouté, sinon --json-schema reste sans effet (la session finit en texte).
      ...(meta.tools ? { tools: [...String(meta.tools).split(',').map((t) => t.trim()).filter(Boolean), 'StructuredOutput'] } : {}),
      ...(meta.omitClaudeMd === true ? { omitClaudeMd: true as const } : {}),
    };
  }
  return out;
}

/**
 * Une session coupée (signal, sortie vide) que `runSession` a relancée en session neuve : son identifiant (ses jetons
 * sont à compter), la cause, sa sortie d'erreur.
 */
interface Relaunched {
  sessionId: string;
  cause: string;
  stderr: string;
}

type SessionOutcome =
  | { kind: 'ok'; result: SessionResult; /** Sortie brute de la première session, quand une relance de mise en forme a eu lieu. */ firstStdout?: string; relaunched?: Relaunched }
  | { kind: 'quota'; message: string; result?: SessionResult; tokens?: Tokens; sessionId?: string; firstStdout?: string; relaunched?: Relaunched }
  | { kind: 'failed'; cause: string; stdout: string; stderr: string; tokens?: Tokens; sessionId?: string; firstStdout?: string; relaunched?: Relaunched;
    /** Vrai quand la session a été coupée (signal, sortie vide), y compris après sa relance : ni un quota, ni un échec ordinaire. */ cut?: boolean };

/**
 * Étapes relancées à neuf après une coupure : celles en lecture seule, et `ref`, qui n'écrit que sa lecture
 * (`lectures/a.json` ou `b.json`, le troisième regard n'écrit rien), que le programme valide ensuite (une étape
 * d'écriture ordinaire a pu laisser un travail à moitié fait).
 */
const READ_ONLY: ReadonlySet<StepSpec['kind']> = new Set(['review', 'review-small', 'ux', 'precheck', 'maquette', 'fiche', 'ref']);

/** Session tuée par un signal (code 128 + n : 143 SIGTERM, 137 SIGKILL…) sans rien écrire : la coupure, ni un quota (un message) ni un échec (une sortie). */
const isCut = (out: LaunchOutcome): boolean => !out.timedOut && out.code > 128 && out.stdout.trim() === '';

/** Consigne de la relance de mise en forme : rendre le rapport déjà établi au format demandé, rien d'autre. */
export const FORMAT_RETRY_PROMPT = 'Return your report now in the required format (the JSON structure of the schema), exactly as you concluded it. Do not do any further work, do not add anything else.';

/** Arguments de la relance : même session (--resume), mêmes schéma, modèle, agent (outils restreints), mode de permission, dossiers et interdits. */
export const buildRetryArgs = (spec: StepSpec, sessionId: string, agents: Record<string, AgentDef>): string[] =>
  claudeArgs(spec, agents, FORMAT_RETRY_PROMPT, ['--resume', sessionId]);

/**
 * Lance une session et range son issue : ok, quota atteint, ou échec nommé (jamais de nouvel essai ici), à une
 * exception près : une session réussie qui finit en texte sans `structured_output` est relancée UNE fois, par
 * `--resume` de la même session, pour qu'elle rende son rapport au format demandé. Les jetons de la relance s'ajoutent
 * à ceux de la session ; toujours rien après elle, c'est l'échec habituel. Seconde exception : une étape en lecture
 * coupée par un signal sans rien écrire (code 143, sortie vide) est relancée UNE fois à l'identique en session NEUVE
 * (autre `--session-id`, jamais `--resume` : la coupée n'a rien à reprendre) ; coupée de nouveau, elle rend un échec
 * marqué `cut`. `onRelaunch` reçoit l'identifiant de la session neuve juste avant son lancement. Le quota, le délai et
 * un code ordinaire ne sont jamais relancés.
 */
export async function runSession(
  spec: StepSpec,
  deps: { claude: ClaudeFn; agents: Record<string, AgentDef>; onSpawn?: (pid: number) => void; onRelaunch?: (sessionId: string) => void },
): Promise<SessionOutcome> {
  const sandbox = sandboxEnv(!!spec.prodAccess);
  const launch = (args: string[]) =>
    deps.claude(args, {
      local: spec.local, cwd: spec.cwd, unset: sandbox.unset,
      env: {
        [RUN_SESSION_VAR]: spec.label, ...(spec.testWorkers ? { [TEST_WORKERS_ENV]: String(spec.testWorkers) } : {}), ...NO_BACKGROUND_ENV, ...NAVIGATEUR_ENV,
        ...sandbox.set, ...(spec.tmpDir ? { TMPDIR: spec.tmpDir } : {}),
        ...(spec.nodeBin || spec.toolBin ? { PATH: [spec.toolBin, spec.nodeBin, process.env.PATH ?? ''].filter(Boolean).join(delimiter) } : {}),
      },
      timeoutMs: spec.timeoutMs, extend: spec.extend, onSpawn: deps.onSpawn, lot: spec.lot,
    });
  const out = await launch(spec.local ? buildLocalArgs(spec, deps.agents) : buildArgs(spec, deps.agents));
  const first = classify(out);
  if (spec.local) return first; // pas de relance de mise en forme : l'appelant se replie sur Sonnet
  if (first.kind === 'failed' && READ_ONLY.has(spec.kind) && isCut(out)) {
    const relaunched: Relaunched = { sessionId: spec.sessionId, cause: `code ${out.code}, sortie vide`, stderr: out.stderr };
    const fresh = randomUUID();
    deps.onRelaunch?.(fresh); // l'appelant l'enregistre AVANT le lancement : un signal pendant la relance retrouve la session neuve
    // Relance qui doit attendre un créneau et voit une demande d'arrêt : la session coupée ne se perd pas avec l'abandon.
    const again = await launch(buildArgs({ ...spec, sessionId: fresh }, deps.agents)).catch((e: unknown) => {
      if (e instanceof SlotAbandoned) e.after = { relaunched };
      throw e;
    });
    const next = classify(again);
    if (next.kind === 'ok') return { ...next, relaunched };
    const tail = { ...next, sessionId: next.sessionId ?? fresh, relaunched };
    return tail.kind === 'failed' && isCut(again) ? { ...tail, cut: true, cause: `coupée (${relaunched.cause}), relancée une fois en session neuve, coupée de nouveau` } : tail;
  }
  const missing = first.kind === 'failed' && !out.timedOut && out.code === 0 ? lacksStructuredOutput(out.stdout) : null;
  if (!missing) return first;
  const spentFirst = first.kind === 'failed' ? first.tokens : undefined;
  const second = classify(
    await launch(buildRetryArgs(spec, missing.sessionId, deps.agents)).catch((e: unknown) => {
      if (e instanceof SlotAbandoned)
        e.after = { formatting: { stdout: out.stdout, stderr: out.stderr, ...(spentFirst ? { tokens: spentFirst } : {}), sessionId: missing.sessionId } };
      throw e;
    }),
  );
  const total = (t?: Tokens): Tokens | undefined => (spentFirst && t ? sumTokens(spentFirst, t) : (t ?? spentFirst));
  if (second.kind === 'ok')
    return { kind: 'ok', result: { ...second.result, tokens: total(second.result.tokens)!, formattingRetry: true }, firstStdout: out.stdout };
  const tokens = total(second.tokens);
  return { ...second, firstStdout: out.stdout, ...(tokens ? { tokens } : {}), sessionId: second.sessionId ?? missing.sessionId };
}

function classify(out: LaunchOutcome): SessionOutcome {
  // Une session en échec a consommé des tokens : ceux de sa sortie, quand elle en donne, vont au budget.
  const salvaged = salvageUsage(out.stdout);
  const spent = salvaged ? { tokens: salvaged.tokens, sessionId: salvaged.sessionId } : {};
  const failed = (cause: string): SessionOutcome => ({ kind: 'failed', cause, stdout: out.stdout, stderr: out.stderr, ...spent });
  if (out.timedOut) return failed('délai dépassé');
  let result: SessionResult;
  try {
    result = parseSession(out.stdout, { structured: true });
  } catch (e) {
    // Une session arrêtée par le quota peut sortir sans structure : le message reste lisible dans stdout. Une session
    // RÉUSSIE sans structure n'est jamais un quota, même si son texte en parle (une revue du code de quota) : relance.
    if (!lacksStructuredOutput(out.stdout) && isQuotaMessage(out.stdout)) return { kind: 'quota', message: out.stdout.trim().slice(0, 300), ...spent };
    return failed(out.code !== 0 ? `code ${out.code} — ${(e as Error).message}` : (e as Error).message);
  }
  if (result.isError) {
    if (isQuotaMessage(result.result)) return { kind: 'quota', message: result.result, result, ...spent };
    return failed(`${result.subtype || 'erreur'} : ${result.result.slice(0, 300)}${out.code !== 0 ? ` (code ${out.code})` : ''}`);
  }
  if (out.code !== 0) return failed(`code ${out.code}`);
  return { kind: 'ok', result };
}

/**
 * Le prompt d'un `claude -p <prompt> …` (issue #27) : il part sur stdin, jamais en argument. Un argument est plafonné à 128 Kio sous Linux
 * (MAX_ARG_STRLEN) et le brief d'un lot dont la fiche est grosse (~270 Ko) fait échouer le `spawn` en E2BIG. `claude -p` sans prompt lit stdin.
 * Les arguments qui ne commencent pas par `-p` (`--version`, `auth status`) restent tels quels. `claude-local` lit son prompt en `$1` (son script
 * redirige stdin vers /dev/null) : sous la limite il reste en argument, au-delà il est écrit dans un fichier (`localBriefFile`) que `$1` désigne.
 */
function promptOnStdin(args: string[], local: boolean | undefined): { args: string[]; prompt?: string } {
  if (local || args[0] !== '-p' || args.length < 2) return { args };
  return { args: [args[0], ...args.slice(2)], prompt: args[1] };
}

/** Plus gros prompt gardé en `$1` de `claude-local` : sous MAX_ARG_STRLEN (128 Kio) avec de la marge. */
const LOCAL_PROMPT_MAX_BYTES = 100_000;

/**
 * Brief d'une étape `claude-local` trop gros pour `$1` : écrit dans un fichier du dossier temporaire de la session,
 * remplacé en `$1` par la consigne de le lire.
 */
function localBriefFile(args: string[], tmp: string | undefined): { args: string[]; dir?: string } {
  if (Buffer.byteLength(args[0] ?? '') <= LOCAL_PROMPT_MAX_BYTES) return { args };
  const dir = mkdtempSync(join(tmp || tmpdir(), 'cadence-brief-'));
  const file = join(dir, 'brief.md');
  writeFileSync(file, args[0]!);
  return { args: [`Ton brief entier est dans le fichier ${file} (trop gros pour cette ligne de commande) : lis-le en entier avec l'outil Read, puis exécute-le.`, ...args.slice(1)], dir };
}

/** Vrai lanceur : `claude` (ou CADENCE_CLAUDE_BIN) dans son propre groupe de processus, tué en bloc au délai. */
export function realClaude(bin: string, base: NodeJS.ProcessEnv = process.env, localBin = 'claude-local'): ClaudeFn {
  return (given, opts) =>
    new Promise((resolve) => {
      const piped = promptOnStdin(given, opts.local);
      const { args, prompt } = piped;
      const big = opts.local ? localBriefFile(given, opts.env?.TMPDIR) : { args };
      const finalArgs = big.args;
      // Marque héritée par tous les descendants, même orphelins rattachés à init (un shell qui sort aussitôt après
      // `nohup srv &` échappe à tout relevé de l'arbre) : à la fin de la session, tout ce qui la porte est tué.
      const mark = randomUUID();
      const inherited = { ...base };
      for (const v of opts.unset ?? []) delete inherited[v];
      const child = spawn(opts.local ? localBin : bin, finalArgs, {
        cwd: opts.cwd, env: { ...inherited, ...opts.env, [SESSION_MARK_VAR]: mark },
        stdio: [prompt === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], detached: true,
      });
      const pid = child.pid;
      if (pid === undefined) {
        if (big.dir) rmSync(big.dir, { recursive: true, force: true });
        child.once('error', (e) => resolve({ code: 127, stdout: '', stderr: String(e.message), timedOut: false }));
        return;
      }
      if (prompt !== undefined) {
        // EPIPE : une session qui sort sans lire son stdin (échec au démarrage) a déjà son code et sa sortie ; l'écriture ratée n'a rien de plus à dire.
        child.stdin!.on('error', () => undefined);
        child.stdin!.end(prompt);
      }
      // Le groupe ne suffit pas : un serveur de dev lancé par la session (setsid, nohup, npm qui se détache) a son propre
      // groupe et survit à la session. L'arbre est suivi pendant toute la session ; la marque rattrape ce
      // qui a quitté l'arbre entre deux relevés.
      const tree = new TreeTracker(pid);
      opts.onSpawn?.(pid);
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout!.on('data', (d: Buffer) => out.push(d));
      child.stderr!.on('data', (d: Buffer) => err.push(d));
      let timedOut = false;
      let extended = 0;
      const deadline = (): void => {
        if (opts.extend && extended < opts.extend.max && opts.extend.progressed()) {
          extended++;
          timer = setTimeout(deadline, Math.max(1_000, opts.extend.ms));
          return;
        }
        timedOut = true;
        tree.kill();
        killMarked(mark);
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          // déjà mort
        }
      };
      let timer = setTimeout(deadline, Math.max(1_000, opts.timeoutMs));
      // Aucun descendant ne survit à la session, dans son groupe ou hors de lui. Dès que la racine sort (`exit`), pas
      // à `close` : un descendant qui tient stdout/stderr ouverts retarderait `close` jusqu'au délai (« délai dépassé »
      // pour une session pourtant sortie en code 0).
      const reap = (): void => {
        tree.rootExited();
        tree.kill();
        killMarked(mark);
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          // groupe vide
        }
      };
      child.once('exit', reap);
      child.once('close', (code, signal) => {
        clearTimeout(timer);
        reap();
        if (big.dir) rmSync(big.dir, { recursive: true, force: true });
        resolve({ code: code ?? (signal ? 137 : 1), stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), timedOut });
      });
    });
}

/** Dossier des journaux de sessions d'un répertoire : `<home>/projects/<chemin aplati>`. */
export function projectLogDir(claudeHome: string, cwd: string): string {
  return join(claudeHome, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
}

/**
 * Consommation d'une session relue dans son journal, par son identifiant (`--session-id`) : somme des tours (un
 * message écrit sur plusieurs lignes n'est compté qu'une fois). Une session tuée (délai, signal) n'a rien rendu sur
 * sa sortie. Jamais de session devinée par date : un autre journal du même dossier n'est pas le sien. Null si rien n'est lisible.
 */
export function journalTokens(claudeHome: string, cwd: string, sessionId: string): { tokens: Tokens; sessionId: string } | null {
  const dir = projectLogDir(claudeHome, cwd);
  const id = sessionId;
  const file = join(dir, `${id}.jsonl`);
  if (!existsSync(file)) return null;
  const byMessage = new Map<string, number[]>();
  let anon = 0;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    try {
      const m = JSON.parse(line)?.message;
      const u = m?.usage;
      if (!u) continue;
      byMessage.set(typeof m.id === 'string' ? m.id : `anon-${anon++}`,
        [u.input_tokens ?? 0, u.cache_creation_input_tokens ?? 0, u.cache_read_input_tokens ?? 0, u.output_tokens ?? 0]);
    } catch {
      // ligne partielle
    }
  }
  if (byMessage.size === 0) return null;
  const sum = [0, 0, 0, 0];
  for (const v of byMessage.values()) v.forEach((n, i) => (sum[i] += n));
  return { tokens: tokensOf(sum[0], sum[1], sum[2], sum[3]), sessionId: id };
}
