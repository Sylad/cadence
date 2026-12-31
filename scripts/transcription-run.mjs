// L1274 (issue #100 du compte pro) : ce que fait la session d'un run quand elle n'a aucune commande Bash en cours, lu dans sa transcription Claude Code
// (~/.claude/projects/<worktree>/<session>.jsonl et ses sous-agents) : un sous-agent ouvert, sinon son dernier outil. Le battement (battement-run.mjs)
// disait « aucune commande en cours » pendant une relecture par sous-agent, et le lead a voulu arrêter un run qui travaillait.
// Jamais l'`input` d'un outil n'en sort (il peut porter un secret) : seulement son nom et la `description` d'un sous-agent.
// JavaScript sans dépendance : v2 l'importe hors de son rootDir (v2/src/inactif.ts, derniereEcriture).
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { appelsOutil } from './commandes-hote.mjs';
import { estAppelAgent, lignesJson } from './jetons-agents.mjs';

/** Les fichiers de la transcription d'une session : la principale (qu'elle existe ou non), puis tout ce que porte son dossier `subagents`. */
export function fichiersTranscription(worktree, session, env = process.env) {
  const d = join(env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude'), 'projects', worktree.replace(/[^A-Za-z0-9]/g, '-'));
  const sous = join(d, session, 'subagents');
  return { principale: join(d, `${session}.jsonl`), sousAgents: existsSync(sous) ? readdirSync(sous).map((f) => join(sous, f)) : [] };
}

const BLOC = 1 << 20, REPERE = 256;
const neuf = () => ({ lus: 0, position: 0, repere: Buffer.alloc(0), agents: new Map(), dernier: null });

/** Les octets [de, a[ du fichier ouvert `fd` (moins s'il a raccourci entre-temps). */
function octets(fd, de, a) {
  const b = Buffer.alloc(a - de);
  return b.subarray(0, readSync(fd, b, 0, b.length, de));
}

/**
 * L'agent dont la ligne `e` dit la fin, ou null : arrêté par TaskStop (son résultat nomme la tâche ; aucune notification ne suit toujours), ou notifié fini
 * par Claude Code (`<task-notification>` puis `<task-id>`, en file ou en message).
 */
function agentFini(e) {
  if (e.type === 'user' && e.toolUseResult?.task_type === 'local_agent') return e.toolUseResult.task_id;
  const t = e.type === 'queue-operation' ? e.content : e.type === 'user' && e.origin?.kind === 'task-notification' ? e.message?.content : null;
  return typeof t === 'string' ? /^<task-notification>\s*<task-id>([^<]+)<\/task-id>/.exec(t)?.[1] ?? null : null;
}

/** Les résultats d'outils que porte la ligne `e`. */
const resultats = (e) => (e.type === 'user' && Array.isArray(e.message?.content) ? e.message.content : []).filter((b) => b?.type === 'tool_result');

/** Un résultat ferme son appel, sauf celui d'un lancement en arrière-plan (`toolUseResult.status: async_launched`), rendu aussitôt : l'agent travaille encore. */
function rendreAgent(agents, id, rendu) {
  if (rendu?.status === 'async_launched' && agents.has(id)) agents.get(id).agent = rendu.agentId;
  else agents.delete(id);
}

/**
 * Les sous-agents ouverts après la ligne `e` de la transcription principale. Un appel est fermé par son résultat ; lancé en arrière-plan, par la
 * notification de sa tâche ou son arrêt (TaskStop). Un message de `claude -p` (`promptSource: sdk`) ouvre un nouveau processus : les agents du précédent sont morts avec lui,
 * même sans résultat (session tuée puis reprise).
 */
function suivreAgents(agents, e) {
  if (e.isSidechain) return;
  if (e.type === 'user' && e.promptSource === 'sdk') agents.clear();
  const fini = agentFini(e);
  if (fini) for (const [id, a] of agents) if (a.agent === fini) agents.delete(id);
  for (const b of appelsOutil(e).filter(estAppelAgent)) agents.set(b.id, { description: b.input?.description, depuis: Date.parse(e.timestamp) });
  for (const b of resultats(e)) rendreAgent(agents, b.tool_use_id, e.toolUseResult);
}

function suivreLigne(s, e) {
  suivreAgents(s.agents, e);
  const quand = Date.parse(e.timestamp);
  for (const b of appelsOutil(e)) if (b.name && quand >= (s.dernier?.quand ?? 0)) s.dernier = { outil: String(b.name), quand };
}

/**
 * Ce que dit `fichier`, lu une seule fois : `memoire` (gardée par le veilleur d'un battement à l'autre) porte la position atteinte, et seule la suite est
 * lue ; un agent ouvert depuis des milliers de lignes reste connu sans rien relire. Une ligne sans fin (en cours d'écriture) attend la lecture suivante.
 * Le chemin seul ne dit pas que c'est le même contenu : un fichier raccourci, ou dont les octets d'avant la position ont changé, est relu du début.
 */
function suivre(fichier, memoire) {
  const fd = openSync(fichier, 'r');
  try {
    const taille = fstatSync(fd).size;
    let s = memoire.get(fichier) ?? neuf();
    if (taille < s.position || !octets(fd, s.position - s.repere.length, s.position).equals(s.repere)) s = neuf();
    memoire.set(fichier, s);
    let reste = Buffer.alloc(0);
    for (let p = s.position; p < taille;) {
      const lu = octets(fd, p, Math.min(taille, p + BLOC));
      if (!lu.length) break;
      p += lu.length;
      s.lus += lu.length;
      const b = Buffer.concat([reste, lu]), fin = b.lastIndexOf(10) + 1;
      reste = b.subarray(fin);
      if (!fin) continue;
      for (const e of lignesJson(b.toString('utf8', 0, fin))) suivreLigne(s, e);
      s.position = p - reste.length;
      s.repere = Buffer.from(b.subarray(Math.max(0, fin - REPERE), fin));
    }
    return s;
  } finally { closeSync(fd); }
}

const suivreOuRien = (f, memoire) => { try { return suivre(f, memoire); } catch { return null; } };

/**
 * Ce que fait la session hors Bash : ses sous-agents ouverts (le plus ancien d'abord) et son dernier outil, le plus récent entre la transcription principale
 * et celles des sous-agents. Rien n'est jeté : absente, illisible, vide ou coupée, une transcription ne donne simplement rien.
 */
export function gesteSession(worktree, session, { env = process.env, memoire = new Map() } = {}) {
  try {
    const { principale, sousAgents } = fichiersTranscription(worktree, session, env), p = suivreOuRien(principale, memoire);
    const sous = sousAgents.filter((f) => f.endsWith('.jsonl')).map((f) => suivreOuRien(f, memoire));
    const derniers = [p, ...sous].flatMap((s) => (s?.dernier ? [s.dernier] : [])).sort((a, b) => b.quand - a.quand);
    return { agents: [...(p?.agents.values() ?? [])].sort((a, b) => a.depuis - b.depuis), dernier: derniers[0] ?? null };
  } catch { return { agents: [], dernier: null }; }
}
