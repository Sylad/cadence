// L922 : les gardes du greffon, appelées par hooks/hooks.json (`cadence claude-hook processus|arret|heure|compactage|modele-agent`). Chacune lit son
// réglage (opt-in : seule `gardes.<nom>: on` l'allume) dans le cadence.yaml le plus proche du dossier de la session, et ne gêne jamais quand elle
// n'est pas demandée. L1286 : demandée et en panne (entrée illisible, exception), une garde de PreToolUse refuse l'appel ; un rappel se tait.
import { gardeEnPanne } from '../hook/claude-hook.js';
import { RUN_SESSION_VAR } from '../proc.js';
import { refusArret } from './arret-garde.js';
import { consigneCompactage } from './compactage.js';
import { gardesFrom, type Garde } from './gardes-config.js';
import { contexteHeure } from './heure.js';
import { modeleAgent } from './modele-agent.js';
import { PROCESSUS_SYSTEME, refusProcessus, type Processus } from './processus.js';

/** Ce que la garde répond : un JSON de hook (refus, contexte, entrée modifiée), ou un texte brut (la consigne de PreCompact). */
type ReponseGarde = { json: Record<string, unknown> } | { texte: string };

interface ContexteGarde { env: NodeJS.ProcessEnv; now: Date; err: (line: string) => void; processus?: Processus }

/** Ce qu'une garde lit de l'appel : l'entrée de Claude Code, son dossier, l'outil, et la table des modèles du réglage. */
interface Appel {
  data: Record<string, unknown>; input: Record<string, unknown>; cwd: string; tool: string; modeles: Readonly<Record<string, string>>; c: ContexteGarde;
}

const champ = (data: Record<string, unknown>, k: string): string => (typeof data[k] === 'string' ? data[k] : '');

const refus = (raison: string | null): ReponseGarde | null =>
  (raison ? { json: { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: raison } } } : null);

function heure(a: Appel): ReponseGarde | null {
  if (a.data.agent_id) return null;
  const event = champ(a.data, 'hook_event_name');
  const t = contexteHeure({ event, cwd: a.cwd, session: champ(a.data, 'session_id') || 'sans-session', now: a.c.now, env: a.c.env });
  return t ? { json: { hookSpecificOutput: { hookEventName: event, additionalContext: t } } } : null;
}

/**
 * Le modèle posé sur l'entrée, sans décision de permission : jamais `allow` (revue L922/t13), qui passerait outre une règle `ask` ou `deny` de
 * l'utilisateur ou d'un autre hook ; l'appel suit son chemin de permission habituel.
 */
function modele(a: Appel): ReponseGarde | null {
  const m = modeleAgent(a.input, a.modeles);
  if (!m) return null;
  return { json: { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: m } } };
}

/** Chaque sous-commande de `cadence claude-hook` qui est une garde : son réglage, sa réponse, et `bloque` quand sa panne refuse l'appel (PreToolUse). */
const GARDES_HOOK: Readonly<Record<string, { garde: Garde; bloque?: true; repondre: (a: Appel) => ReponseGarde | null }>> = Object.freeze({
  processus: {
    garde: 'processus', bloque: true,
    repondre: (a) => refus(typeof a.input.command === 'string' ? refusProcessus(a.input.command, a.c.processus ?? PROCESSUS_SYSTEME) : null),
  },
  // une session de run lancée avant l'arrêt finit son travail : ses sous-agents ne sont pas des lancements du lead
  arret: { garde: 'arret', bloque: true, repondre: (a) => (a.c.env[RUN_SESSION_VAR] ? null : refus(refusArret(a.tool, a.input, a.cwd, a.c.now))) },
  heure: { garde: 'heure', repondre: heure },
  compactage: { garde: 'compactage', repondre: (a) => ({ texte: consigneCompactage(a.cwd, a.c.now) }) },
  'modele-agent': { garde: 'modeleAgents', bloque: true, repondre: modele },
});

/**
 * `cadence claude-hook <garde>` : rend null quand `name` n'est pas une garde (cli.ts passe alors à claude-hook.ts), sinon 0 après avoir écrit la
 * réponse (JSON du hook, ou texte brut pour PreCompact), ou 2 quand une garde demandée qui bloque est en panne. Une garde non demandée ne dit rien ;
 * sur une entrée illisible, le réglage se lit depuis le dossier courant, celui où Claude Code lance le hook.
 */
export function claudeHookGarde(name: string | undefined, readInput: () => string, out: (line: string) => void, c: ContexteGarde): number | null {
  const g = name !== undefined && Object.hasOwn(GARDES_HOOK, name) ? GARDES_HOOK[name]! : null;
  if (!g) return null;
  let cwd = process.cwd();
  try {
    const data = JSON.parse(readInput()) as unknown;
    if (!data || typeof data !== 'object') return 0;
    const d = data as Record<string, unknown>;
    cwd = champ(d, 'cwd') || cwd;
    const reglage = gardesFrom(cwd);
    if (!reglage.on.has(g.garde)) return 0;
    const r = g.repondre({ data: d, input: (d.tool_input ?? {}) as Record<string, unknown>, cwd, tool: champ(d, 'tool_name'), modeles: reglage.modeleAgents, c });
    if (r) out('texte' in r ? r.texte : JSON.stringify(r.json));
  } catch (e) {
    if (g.bloque && gardesFrom(cwd).on.has(g.garde)) return gardeEnPanne(name!, e, c.err);
  }
  return 0;
}
