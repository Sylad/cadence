// Coupes du socle d'une session de cadence run, chiffrées et mesurées sur de vraies sessions (docs/mesures/socle-session-2026-11-11.md,
// « Coupes appliquées ») : C2, C3 et C4 sont des réglages passés par --settings, actifs dans chaque run ; C1 (worktree hors
// de l'arborescence du dépôt) est une option du dépôt (`run.worktreeOutside` de cadence.yaml), désactivée par défaut. Le CLAUDE.md des
// dossiers au-dessus du dépôt est exclu par défaut (`claudeMdExcludes`, `run.session.parentClaudeMd`) quel que soit l'emplacement du worktree : la sécurité
// d'un run ne repose pas sur lui, mais sur `porte.prodAccess` (sans lui : ni kubectl, ni helm, ni KUBECONFIG). Le banc ne prend aucune de ces coupes.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { lireSessionRun, type SessionRun } from '../../scripts/regeneration.mjs';
import { cheminReglages } from './session/claude.js';
import { dossierCadence } from './verrou.js';
import { boucleDeclaree } from './run/boucle.js'; import { AGENTS_BOUCLE } from '../../scripts/boucle-du-run.mjs'; import { GARDE } from '../../scripts/commandes-du-brief.mjs';
import { argsChargement, coupesSkills, refuserInconnus, type OuChercher } from '../../scripts/chargement-session.mjs'; import { depotPrincipal } from '../../scripts/runs-du-lot.mjs'; // L1312
import { delaiMaxSelonWorkers } from '../../scripts/workers-charge.mjs'; // le délai d'une porte au plancher de workers

/** Les plugins que la session garde : cadence (son hook de bornes) et playwright (son serveur MCP, si `run.session.keepMcpServers` le nomme). */
export const PLUGINS_GARDES = ['cadence', 'playwright'];
const garde = (id: string) => PLUGINS_GARDES.includes(id.split('@')[0]);

/** Dossier de configuration de Claude Code : `$CLAUDE_CONFIG_DIR`, sinon `~/.claude`. */
const dossierClaude = (env: NodeJS.ProcessEnv) => env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude');

/** Plugins activés (`enabledPlugins: { "<id>": true }`) chez l'utilisateur et dans le projet du worktree : la règle de src/orchestrate/launch.ts. */
function pluginsActifs(worktree: string, env: NodeJS.ProcessEnv): string[] {
  const home = dossierClaude(env), ids = new Set<string>();
  for (const f of [join(home, 'settings.json'), join(worktree, '.claude', 'settings.json'), join(worktree, '.claude', 'settings.local.json')]) {
    let r: { enabledPlugins?: Record<string, unknown> } | null;
    try { r = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
    for (const [id, actif] of Object.entries(r?.enabledPlugins ?? {})) if (actif === true) ids.add(id);
  }
  return [...ids];
}

/**
 * Réglages ajoutés au `--settings` de chaque session du run (documentation officielle de Claude Code) :
 * C2 `enabledPlugins` à false pour les plugins activés sauf ceux de PLUGINS_GARDES ; C3 `disableClaudeAiConnectors` (connecteurs du compte claude.ai,
 * code.claude.com/docs/en/mcp « Disable claude.ai connectors ») ; C4 `autoMemoryEnabled` à false (mémoire auto,
 * code.claude.com/docs/en/memory). Les autres réglages de l'utilisateur et du projet s'appliquent comme avant. `o` : les options `run.session`, celles
 * du lancement à chaque tour du run (L1312, état `chargement`).
 */
export function reglagesRun(worktree: string, env: NodeJS.ProcessEnv = process.env, bras?: string, o: Chargement = optionsSession(worktree)): Record<string, unknown> {
  const actifs = pluginsActifs(worktree, env), coupes = actifs.filter((id) => !garde(id));
  return { ...(coupes.length ? { enabledPlugins: Object.fromEntries(coupes.map((id) => [id, false])) } : {}), disableClaudeAiConnectors: true, autoMemoryEnabled: false,
    ...coupesSession(worktree, env, actifs.filter(garde), o), ...premierPlan(bras, o) };
}

/**
 * Outils intégrés de Claude Code qui servent au lead ou à une session interactive, jamais à une session `claude -p` de cadence run
 * (publier une page, piloter un workflow ou une équipe d'agents, se réveiller plus tard, proposer un plugin, changer de worktree…). Leurs schémas
 * pèsent 20,5 k jetons au premier appel (docs/mesures/socle-run-2026-11-28.md) ; ajoutés aux `--disallowedTools` du run, ils
 * disparaissent du contexte. L1312 : `--tools` ne laisse déjà que les outils de base (scripts/chargement-session.mjs) ; cette liste reste, contre un outil
 * que `--tools` n'écarterait pas.
 */
export const OUTILS_DU_LEAD = ['Artifact', 'ArtifactComments', 'ArtifactData', 'Workflow', 'ScheduleWakeup', 'CronCreate', 'CronDelete', 'CronList', 'DesignSync',
  'EnterWorktree', 'ExitWorktree', 'ListAgents', 'SendMessage', 'ListPlugins', 'ListSkills', 'SearchPlugins', 'SearchSkills', 'SuggestPluginInstall', 'SuggestSkills',
  'SendUserFile', 'PushNotification', 'RemoteTrigger', 'ReportFindings', 'Monitor'];

/** Options `run.session` du cadence.yaml du worktree (scripts/regeneration.mjs, le code de la validation de cadence.yaml) ; sans fichier : les défauts. */
export function optionsSession(worktree: string): SessionRun {
  const f = join(worktree, 'cadence.yaml');
  return lireSessionRun(existsSync(f) ? (parse(readFileSync(f, 'utf8')) as { run?: unknown } | null)?.run : undefined, f);
}

const lu = (f: string) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
/** Le nom d'un agent : le `name:` de son en-tête YAML, sinon `defaut` (nom du fichier). */
function nomDeclare(fichier: string, defaut: string): string {
  const lignes = lu(fichier).split(/\r?\n/), fin = lignes.indexOf('---', 1);
  if (lignes[0] !== '---' || fin < 0) return defaut;
  const l = lignes.slice(1, fin).find((x) => x.startsWith('name:'));
  return l?.slice(5).trim().replace(/^["']|["']$/g, '') || defaut;
}
const agentsDe = (d: string, prefixe = '') => (existsSync(d) ? readdirSync(d) : []).filter((f) => f.endsWith('.md')).map((f) => prefixe + nomDeclare(join(d, f), basename(f, '.md')));

/** Dossiers d'installation des plugins gardés (`installed_plugins.json` du dossier de Claude Code), avec le préfixe de leurs agents et skills (« cadence: »). */
function plugins(env: NodeJS.ProcessEnv, gardes: string[]): { dossier: string; prefixe: string }[] {
  let r: { plugins?: Record<string, { installPath?: string }[]> } | null = null;
  try { r = JSON.parse(readFileSync(join(dossierClaude(env), 'plugins', 'installed_plugins.json'), 'utf8')); } catch { return []; }
  return gardes.flatMap((id) => { const p = r?.plugins?.[id]?.find((x) => x.installPath)?.installPath; return p ? [{ dossier: p, prefixe: `${id.split('@')[0]}:` }] : []; });
}

/**
 * L1312 : les options `run.session` d'un run, un outil, un skill ou un serveur MCP que rien ne déclare refusé en nommant sa clé. `depot` : le dépôt du
 * run ; Claude Code range les serveurs ajoutés en portée locale sous le chemin du dépôt principal, pas sous celui du worktree.
 */
export function chargementDuRun(worktree: string, depot: string, env: NodeJS.ProcessEnv = process.env): Chargement {
  const commit = worktree === depot ? undefined : execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim();
  const o = { ...optionsSession(worktree), boucle: boucleDeclaree(worktree), commit };
  const refus = (ou: OuChercher) => { try { refuserInconnus(o, ou); return ''; } catch (e) { return (e as Error).message; } };
  const r = refus(ouChercher(worktree, depot, env, commit));
  // Trouvé dans l'arbre du dépôt, absent du commit dont part le run : le remède n'est pas le nom, c'est le commit.
  const remede = r && commit && !refus(ouChercher(depot, depot, env)) ? ` ; il est dans l'arbre de ${depot}, pas dans le commit dont part le run : commite-le` : '';
  if (r) throw new Error(`${join(depot, 'cadence.yaml')} : ${r}${remede}`);
  return o;
}
export const ouChercher = (worktree: string, depot: string, env: NodeJS.ProcessEnv = process.env, commit?: string): OuChercher =>
  ({ worktree, commit, depots: [depot, depotPrincipal(depot)], env, plugins: plugins(env, pluginsActifs(worktree, env).filter(garde)) });

/** `chargement` : `run.session` du lancement du run ; absent d'un état écrit avant L1312, qui lit le cadence.yaml de son worktree. */
export interface EtatChargement { chargement?: Chargement }
/** `boucle` : `run.loop` était déclaré ; `commit` : celui dont part le run, où se lit son .mcp.json (la session peut changer celui du worktree). */
export interface Chargement extends SessionRun { boucle?: boolean; commit?: string }
export const optionsDuRun = (e: EtatChargement & { worktree: string }): Chargement => e.chargement ?? optionsSession(e.worktree);
/** Les arguments de chargement d'une session du run, les mêmes à chaque tour ; après ceux de argsClaude, qui recrée le dossier des réglages. */
export const argsDuRun = (e: EtatChargement & { worktree: string; repo: string }): string[] =>
  argsChargement(optionsDuRun(e), cheminReglages(e.worktree), ouChercher(e.worktree, e.repo, process.env, e.chargement?.commit));

/** CLAUDE.md que Claude Code charge depuis les dossiers au-dessus du worktree (`<dossier>/CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md`), ceux qui existent. */
function claudeMdParents(worktree: string, utilisateur: string): string[] {
  const r: string[] = [];
  for (let d = dirname(resolve(worktree)); ; d = dirname(d)) {
    for (const f of [join(d, 'CLAUDE.md'), join(d, 'CLAUDE.local.md'), join(d, '.claude', 'CLAUDE.md')]) if (f !== utilisateur && existsSync(f)) r.push(f);
    if (dirname(d) === d) return r;
  }
}

/**
 * Ce que le socle d'une session du run ne garde pas de la configuration de l'utilisateur, selon `run.session` (mesure :
 * docs/mesures/socle-run-2026-11-28.md). Rien n'y est propre à un dossier : tout se lit sur la machine et dans le cadence.yaml du dépôt.
 * - `claudeMdExcludes` : le CLAUDE.md des dossiers au-dessus du dépôt (destiné au lead), sauf `parentClaudeMd: true` ; celui de l'utilisateur si `userClaudeMd: false` ;
 * - `permissions.deny` `Agent(<nom>)` : agents de l'utilisateur (`<config>/agents`) et des plugins gardés, sauf `keepAgents` et, avec `run.loop`, ceux de la boucle (L947) ; ceux du projet et les intégrés restent ;
 * - `skillOverrides` `off` (L1312) : dès que `keepSkills` nomme un skill, tous les autres de l'utilisateur, du projet et de Claude Code ; ceux des plugins
 *   restent (Claude Code ne les coupe pas ainsi, mesuré). Sans `keepSkills`, `--disable-slash-commands` les coupe tous.
 * Les serveurs MCP et les outils : les arguments de argsChargement (scripts/chargement-session.mjs), pas des réglages.
 */
export function coupesSession(worktree: string, env: NodeJS.ProcessEnv, pluginsGardes: string[], o: Chargement = optionsSession(worktree)): Record<string, unknown> {
  const conf = dossierClaude(env), utilisateur = join(conf, 'CLAUDE.md');
  const exclus = [...(o.parentClaudeMd ? [] : claudeMdParents(worktree, utilisateur)), ...(!o.userClaudeMd && existsSync(utilisateur) ? [utilisateur] : [])];
  const boucle = o.boucle || boucleDeclaree(worktree), agentGarde = (n: string) => o.keepAgents.includes(n) || (boucle && AGENTS_BOUCLE.includes(n)); // L947 : run.loop, ses relecteurs
  const agents = [...agentsDe(join(conf, 'agents')), ...plugins(env, pluginsGardes).flatMap((p) => agentsDe(join(p.dossier, 'agents'), p.prefixe))].filter((n) => !agentGarde(n));
  const skills = coupesSkills(o.keepSkills, worktree, env);
  return { ...(exclus.length ? { claudeMdExcludes: exclus } : {}), ...(agents.length ? { permissions: { deny: [...new Set(agents)].map((n) => `Agent(${n})`) } } : {}),
    ...(Object.keys(skills).length ? { skillOverrides: skills } : {}) };
}

/** Une commande de la porte (`porte.test`, `porte.build`) a 30 min à la part pleine des workers, jusqu'à 4 fois plus sous charge (`delaiSelonWorkers`). */
export const PORTE_MS = 30 * 60_000;
/** Plafond du timeout d'un Bash de la session : le délai le plus long d'une commande de la porte, celle-ci jouée au plancher de workers. */
export const BASH_MAX_MS = delaiMaxSelonWorkers(PORTE_MS);
/** Dossier des hooks (v2/hooks), depuis src/ comme depuis dist/. */
export const HOOKS = join(import.meta.dirname, '..', 'hooks');

/** L816/t1 : hook PreToolUse qui refuse une capture écrite dans le dépôt (la règle et le message : scripts/captures-hors-depot.mjs). */
export const CAPTURES = { matcher: 'Bash|mcp__.*', hooks: [{ type: 'command', command: `node "${join(HOOKS, '..', '..', 'scripts', 'captures-hors-depot.mjs')}"`, ...GARDE }] };
/** L897 : hook PreToolUse qui refuse pkill, killall, kill par motif ou vers un groupe, et les commandes qui changent l'hôte (scripts/commandes-hote.mjs). */
export const HOTE = { matcher: 'Bash', hooks: [{ type: 'command', command: `node "${join(HOOKS, '..', '..', 'scripts', 'commandes-hote.mjs')}"`, ...GARDE }] };

/**
 * Issue #63 : une session claude -p n'est jamais réveillée par la fin d'une commande lancée en arrière-plan (le run reste bloqué).
 * Le hook PreToolUse `premier-plan.mjs` refuse Bash avec run_in_background et dit de jouer au premier plan ; `BASH_MAX_TIMEOUT_MS` (variable de
 * Claude Code, posée par la clé `env` des réglages) relève le plafond du timeout d'un Bash à celui d'une commande de la porte. Les hooks du bras (`bras` :
 * son fichier de réglages, `{{HOOKS}}` remplacé comme le fait ecrireReglages) sont gardés : une clé du socle remplace celle du bras, elle ne s'y ajoute pas.
 * L816/t1 : le hook `scripts/captures-hors-depot.mjs` refuse une capture écrite dans le dépôt (Bash et outils MCP ; le dépôt : CLAUDE_PROJECT_DIR).
 * L897 : le hook `scripts/commandes-hote.mjs` refuse une commande qui tuerait la session (pkill -f…) ou changerait l'hôte (sudo, systemctl --user start…).
 * L938 : le contexte borné par la même clé `env` (`run.session.bashOutputMax`, `compactWindow`) : sortie d'un Bash coupée au milieu au-delà de
 * BASH_MAX_OUTPUT_LENGTH caractères, compactage automatique décidé sur une fenêtre de CLAUDE_CODE_AUTO_COMPACT_WINDOW jetons (non posées : `false`).
 */
function premierPlan(bras: string | undefined, o: SessionRun): { hooks: Record<string, unknown[]>; env: Record<string, string> } {
  const duBras = (bras ? (JSON.parse(readFileSync(bras, 'utf8').replaceAll('{{HOOKS}}', JSON.stringify(HOOKS).slice(1, -1))) as { hooks?: Record<string, unknown[]> }).hooks : undefined) ?? {};
  const hook = { matcher: 'Bash', hooks: [{ type: 'command', command: `node "${join(HOOKS, 'premier-plan.mjs')}"`, ...GARDE }] };
  const env = { BASH_MAX_TIMEOUT_MS: String(BASH_MAX_MS), ...envContexte(o) };
  return { hooks: { ...duBras, PreToolUse: [...(duBras.PreToolUse ?? []), hook, CAPTURES, HOTE] }, env };
}
/** L938 : les variables de Claude Code qui bornent le contexte d'une session, selon `run.session` (une valeur `false` n'en pose aucune). */
function envContexte(o: SessionRun): Record<string, string> {
  const env: Record<string, string> = {};
  if (o.bashOutputMax) env.BASH_MAX_OUTPUT_LENGTH = String(o.bashOutputMax);
  if (o.compactWindow) env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(o.compactWindow);
  return env;
}

/** C1 : `run.worktreeOutside: true` dans le cadence.yaml du dépôt (une autre valeur que true ou false est refusée avant toute création) met le worktree sous
 * CADENCE_HOME/run-worktrees (défaut ~/.cadence/orchestrate), loin de tout CLAUDE.md de projet ; sinon sous `runs` (../.cadence-run). Crée son dossier parent.
 * `run.session` mal formé, ou qui nomme un outil, un skill ou un serveur MCP inconnu, est refusé ici aussi, avant toute création, et non à la première session (worktree et branche déjà faits). */
export function cheminWorktree(repo: string, runs: string, nom: string): string {
  const f = join(repo, 'cadence.yaml');
  const v = (existsSync(f) ? (parse(readFileSync(f, 'utf8')) as { run?: { worktreeOutside?: unknown } } | null)?.run : undefined)?.worktreeOutside;
  if (v !== undefined && typeof v !== 'boolean') throw new Error(`cadence.yaml : run.worktreeOutside : true ou false attendu (reçu « ${String(v)} »)`);
  chargementDuRun(repo, repo);
  const w = join(v ? join(dossierCadence(), 'run-worktrees') : runs, nom);
  mkdirSync(dirname(w), { recursive: true });
  return w;
}
