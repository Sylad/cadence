import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Banc } from './banc.js';
import type { DefBras, Executeur } from '../session/claude.js';
import { CLES, SUIVIES } from './environnement.js';
import { avecFenetre } from '../../../scripts/environnement-banc.mjs';

/* Bras témoin « Claude Code vanilla », déclaré dans bras.yaml (`vanilla: true`, `claude_md:`) ; détail et essai : docs/v2/banc.md.
 * `--setting-sources ""` coupe réglages utilisateur, projet et local (enabledPlugins, hooks, agents, CLAUDE.md) ; `--disable-slash-commands`, skills et
 * commandes ; `--strict-mcp-config`, tout MCP ; `--include-hook-events`, chaque hook joué paraît au flux (sans elle, SessionStart seul). Le CLAUDE.md court passe
 * par `--append-system-prompt` ; les clés de coût, par `--settings` en ligne, avec SANS_MODS. */
export const ISOLATION = ['--setting-sources', '', '--disable-slash-commands', '--strict-mcp-config', '--include-hook-events'];
/** Les mods de ~/.claude/mods (cadence-hud…) se chargent par CLAUDE_CODE_PLUGIN_DIRS, de l'environnement ou d'un bloc env de réglages, même sous
 * `--setting-sources ""` : le bloc env de `--settings` la vide pour la seule session (réglages de l'utilisateur intacts). Sonde : docs/v2/banc.md. */
export const SANS_MODS = { CLAUDE_CODE_PLUGIN_DIRS: '' };
/** Clés `vanilla` et `claude_md` d'une entrée de bras.yaml : vérifiées au chargement (un bras vanilla mal déclaré ne joue pas). */
export function defVanilla(nom: string, y: { vanilla?: unknown; claude_md?: unknown; settings?: unknown; aiguillage?: unknown; suite?: unknown }): Pick<DefBras, 'vanilla' | 'claude_md'> {
  if (y.vanilla !== true) return {};
  const refus = [!y.claude_md || typeof y.claude_md !== 'string' ? 'claude_md (le CLAUDE.md court) manque' : '', y.settings ? 'settings : un bras vanilla n\'a pas de hook' : '',
    y.aiguillage ? 'aiguillage : c\'est cadence run' : '', y.suite && y.suite !== 'gardee' ? `suite: ${String(y.suite)} : /compact est coupé avec les commandes` : ''].filter(Boolean);
  if (refus.length) throw new Error(`bras « ${nom} » (vanilla) : ${refus.join(' ; ')}`);
  return { vanilla: true, claude_md: y.claude_md as string };
}
/** Le CLAUDE.md court du bras pour ce banc ou cette étape : `{{PROJET}}` et `{{TESTS}}` remplis. */
export const claudeMdVanilla = (d: DefBras, b: Banc): string =>
  readFileSync(d.claude_md!, 'utf8').replaceAll('{{PROJET}}', b.projet).replaceAll('{{TESTS}}', b.tests).trim();
/** Les réglages utilisateur qui changent le coût (CLES, et leur bloc env filtré par SUIVIES), seuls : ni hook, ni plugin, ni permission. */
export function reglagesSuivisUtilisateur(env: NodeJS.ProcessEnv): Record<string, unknown> {
  const f = join(env.CLAUDE_CONFIG_DIR ?? join(env.HOME ?? homedir(), '.claude'), 'settings.json');
  let j: Record<string, unknown>;
  try { j = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown> : {}; } catch { return {}; }
  const r: Record<string, unknown> = Object.fromEntries(CLES.filter((k) => j[k] !== undefined).map((k) => [k, j[k]]));
  const e = Object.entries(j.env && typeof j.env === 'object' ? j.env as Record<string, unknown> : {}).filter(([k]) => SUIVIES.test(k));
  return e.length ? { ...r, env: Object.fromEntries(e) } : r;
}
/** Arguments propres au bras vanilla (rien pour un autre bras : A et cadence-run reçoivent exactement ce qu'ils recevaient). */
export function argsVanilla(d: DefBras, b: Banc, env: NodeJS.ProcessEnv): string[] {
  if (!d.vanilla) return [];
  const r = reglagesSuivisUtilisateur(env), reglages = avecFenetre({ ...r, env: { ...(r.env as Record<string, unknown> | undefined), ...SANS_MODS } }); // L1087
  return [...ISOLATION, '--append-system-prompt', `Instructions du projet (CLAUDE.md) :\n\n${claudeMdVanilla(d, b)}`, '--settings', JSON.stringify(reglages)];
}
const SANS_INIT = 'system/init absent du flux : isolation non prouvée';
type Init = { type?: string; subtype?: string; plugins?: { name?: string; path?: string }[]; skills?: string[]; slash_commands?: string[]; mcp_servers?: { name?: string }[]; agents?: string[]; hook_name?: string };
/** Ce qu'une session a chargé hors du vanilla, lu dans son flux stream-json : greffons non intégrés, skills, commandes, serveurs MCP, agents de greffon
 * (system/init) et hooks joués (system/hook_started). Vide : session isolée. Sans system/init, l'isolation n'est pas prouvée. */
export function ecartsIsolation(stdout: string): string[] {
  const ecarts: string[] = []; let init = false;
  for (const l of stdout.split('\n')) {
    let e: Init;
    try { e = JSON.parse(l) as Init; } catch { continue; }
    if (e?.type !== 'system') continue;
    if (e.subtype === 'hook_started') ecarts.push(`hook ${e.hook_name ?? '?'}`);
    if (e.subtype !== 'init') continue;
    init = true;
    ecarts.push(...(e.plugins ?? []).filter((p) => p.path !== 'builtin').map((p) => `greffon ${p.name ?? '?'}`), ...(e.skills ?? []).map((s) => `skill ${s}`),
      ...(e.slash_commands ?? []).filter((s) => !(e.skills ?? []).includes(s)).map((s) => `commande /${s}`), ...(e.mcp_servers ?? []).map((s) => `MCP ${s.name ?? '?'}`),
      ...(e.agents ?? []).filter((a) => a.includes(':')).map((a) => `agent ${a}`));
  }
  return init ? [...new Set(ecarts)] : [SANS_INIT];
}
/** Bras vanilla ou témoin (`ecarts` : ecartsTemoin de ./temoin.ts) : une session non isolée met le bras en échec, sortie retirée (rien d'elle n'est compté) ; une session non démarrée garde sa cause. */
export const executeurIsole = (d: DefBras, exec: Executeur, ecarts = ecartsIsolation): Executeur => (!d.vanilla && !d.temoin ? exec : (args, o) => {
  const r = exec(args, o), e = ecarts(r.stdout);
  return e.length && !(r.code && e[0] === SANS_INIT) ? { stdout: '', code: r.code || 1, erreur: `bras ${d.temoin ? 'témoin' : 'vanilla'} non isolé : ${e.join(', ')}` } : r;
});
