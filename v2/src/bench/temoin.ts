import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { Banc } from './banc.js';
import { HOOKS, type DefBras, type Executeur } from '../session/claude.js';
import { claudeMdVanilla, ecartsIsolation, executeurIsole, ISOLATION, reglagesSuivisUtilisateur, SANS_MODS } from './vanilla.js';
import { avecFenetre } from '../../../scripts/environnement-banc.mjs';
import { argsLecture, reglagesLecture } from '../../scripts/agents-lecture.mjs'; // L1125

/* Bras « témoin » (L946, D-46), déclaré dans bras.yaml (`temoin: true`, `claude_md:`, `settings:`) ; détail : docs/v2/banc.md.
 * Isolé comme le vanilla (ISOLATION, SANS_MODS, clés de coût de l'utilisateur), il reçoit en plus ce que cadence donne sans sa CLI : les exigences écrites
 * dans un CLAUDE.md (suivi de celui du clone, que `--setting-sources ""` coupe), le hook de lecture des pièces (ses réglages, seul hook permis) et les agents
 * de revue code-reviewer et ux-reviewer du dépôt par `--agents`. Sans brief cadence, sans CLI, sans aiguillage. */
export const AGENTS_REVUE = ['code-reviewer', 'ux-reviewer'];
const AGENTS = join(import.meta.dirname, '..', '..', '..', 'agents');
const HOOK_PIECES = /lecture-obligatoire\.mjs"? \|\| exit 2$/;

/** Les hooks des réglages d'un témoin qui ne sont pas le hook de lecture des pièces (PreToolUse), et les clés autres que `hooks` : vide, réglages permis. */
function ecartsReglages(f: string): string[] {
  const j = JSON.parse(readFileSync(f, 'utf8')) as { hooks?: Record<string, { hooks?: { command?: string }[] }[]> } & Record<string, unknown>;
  const cles = Object.keys(j).filter((k) => k !== 'hooks').map((k) => `clé ${k}`);
  const hooks = Object.entries(j.hooks ?? {}).flatMap(([evt, l]) => l.flatMap((m) => (m.hooks ?? []).map((h) => ({ evt, c: h.command ?? '?' }))));
  const autres = hooks.filter((h) => h.evt !== 'PreToolUse' || !HOOK_PIECES.test(h.c)).map((h) => `hook ${h.evt} « ${h.c} »`);
  const manque = hooks.length > autres.length ? [] : ['le hook de lecture des pièces manque'];
  return [...[...cles, ...autres].map((e) => `${e} (seul le hook de lecture des pièces est permis)`), ...manque];
}
/** Clés `temoin`, `claude_md` et `settings` d'une entrée de bras.yaml : vérifiées au chargement (un témoin mal déclaré ne joue pas). */
type Entree = { temoin?: unknown; vanilla?: unknown; claude_md?: unknown; settings?: unknown; aiguillage?: unknown; suite?: unknown };
export function defTemoin(nom: string, y: Entree): Pick<DefBras, 'temoin' | 'claude_md'> {
  if (y.temoin !== true) return {};
  const reglages = typeof y.settings === 'string' ? ecartsReglages(y.settings) : ['le hook de lecture des pièces manque'];
  const refus = [!y.claude_md || typeof y.claude_md !== 'string' ? 'claude_md (le CLAUDE.md des exigences) manque' : '', ...reglages.map((e) => `settings : ${e}`),
    y.aiguillage ? 'aiguillage : c\'est cadence run' : '', y.vanilla ? 'vanilla : le témoin a un hook et des agents' : '',
    y.suite && y.suite !== 'gardee' ? `suite: ${String(y.suite)} : /compact est coupé avec les commandes` : ''].filter(Boolean);
  if (refus.length) throw new Error(`bras « ${nom} » (témoin) : ${refus.join(' ; ')}`);
  return { temoin: true, claude_md: y.claude_md as string };
}

type Agent = { description: string; prompt: string; tools: string[]; model?: string };
/** Les agents de revue tels que cadence les publie (agents/<nom>.md) : frontmatter lu, corps en prompt ; les outils MCP retirés (aucun MCP sous
 * `--strict-mcp-config` : l'ux-reviewer du témoin n'a pas Playwright, biais du critère UX que le rapport dit, docs/v2/banc.md). */
export function agentsRevue(): Record<string, Agent> {
  return Object.fromEntries(AGENTS_REVUE.map((n) => {
    const [, front, corps] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(readFileSync(join(AGENTS, `${n}.md`), 'utf8'))!;
    const f = parse(front) as { description: string; tools?: string; model?: string };
    const tools = (f.tools ?? '').split(',').map((t) => t.trim()).filter((t) => t && !t.startsWith('mcp__'));
    return [n, { description: f.description, prompt: corps.trim(), tools, ...(f.model ? { model: f.model } : {}) }];
  }));
}
/** Réglages ajoutés au fichier du bras dans son seul `--settings` : la fenêtre de compactage du banc (L1087, avecFenetre), plus, pour le témoin, les clés
 * de coût de l'utilisateur et SANS_MODS, ou, pour un bras `agents_lecture`, le hook qui force ses agents (L1125) ; {} pour le vanilla, dont le --settings est en ligne (argsVanilla, qui pose la même fenêtre). */
export function supplementBras(d: DefBras, env: NodeJS.ProcessEnv): Record<string, unknown> {
  if (d.vanilla) return {};
  if (!d.temoin) return avecFenetre(reglagesLecture(d, HOOKS));
  const r = reglagesSuivisUtilisateur(env);
  return avecFenetre({ ...r, env: { ...(r.env as Record<string, unknown> | undefined), ...SANS_MODS } });
}
/** Arguments propres au témoin : isolation, exigences puis CLAUDE.md du clone, agents de revue ; l'agent de recherche d'un bras `agents_lecture` (L1125) ; rien pour un autre bras. */
export function argsTemoin(d: DefBras, b: Banc, clone: string): string[] {
  if (!d.temoin) return argsLecture(d);
  const f = join(clone, 'CLAUDE.md'), duClone = existsSync(f) ? `\n\n---\n\nCLAUDE.md du projet :\n\n${readFileSync(f, 'utf8').trim()}` : '';
  const md = `Instructions du projet (CLAUDE.md) :\n\n${claudeMdVanilla(d, b)}${duClone}`;
  return [...ISOLATION, '--append-system-prompt', md, '--agents', JSON.stringify(agentsRevue())];
}
/** Les agents qu'un system/init du flux liste ; une autre ligne : aucun. */
function agentsInit(l: string): string[] {
  let j: { type?: string; subtype?: string; agents?: string[] };
  try { j = JSON.parse(l) as typeof j; } catch { return []; }
  return j?.type === 'system' && j.subtype === 'init' ? j.agents ?? [] : [];
}
/** Écarts d'isolation d'une session du témoin : ceux du vanilla, hors hooks PreToolUse (le seul hook de ses réglages, vérifiés au chargement : defTemoin),
 * plus chaque agent de revue absent du system/init. */
export function ecartsTemoin(stdout: string): string[] {
  const e = ecartsIsolation(stdout).filter((x) => !x.startsWith('hook PreToolUse:'));
  if (e[0]?.startsWith('system/init absent')) return e;
  const agents = stdout.split('\n').flatMap(agentsInit);
  return [...e, ...AGENTS_REVUE.filter((a) => !agents.includes(a)).map((a) => `agent ${a} absent`)];
}
/** L'exécuteur d'un bras : isolation du vanilla, ou celle du témoin (ecartsTemoin) ; tel quel pour un autre bras. */
export const executeurTemoin = (d: DefBras, exec: Executeur): Executeur =>
  executeurIsole(d, exec, d.temoin ? ecartsTemoin : ecartsIsolation);
/** La part du témoin dans l'empreinte du bras : son supplément de réglages (clés de coût) ; rien pour un autre bras, dont l'empreinte ne change pas. */
export const empreinteTemoin = (d: DefBras, supplement: Record<string, unknown>): string[] =>
  (d.temoin ? [JSON.stringify(supplement)] : []);
