// L922/t2 (H2, R5) : l'arrêt des lancements à heure fixe. Entre la dernière échéance de `lead.arret` et `lead.reprise` (06:00 par défaut), le hook
// refuse de lancer un run, une passe du moteur, une livraison, une tâche locale, une session sans tête ou un sous-agent ; la lecture d'état et la
// clôture restent permises. Un lancement convenu avec l'humain porte CADENCE_ACCORD_ARRET dans sa commande (ou dans la consigne du sous-agent).
import { cadenceArgs, commandWords, splitSegments } from '../hook/claude-hook.js';
import { dansArret, hhmm, readLeadArret, readLeadReprise } from '../lead/arret.js';
import { findLeadDir } from '../lead/lead.js';

/** Le mot convenu qui laisse passer un lancement dans la fenêtre d'arrêt. */
const ACCORD_ARRET = 'CADENCE_ACCORD_ARRET';

/** Les options de `cadence run` qui lisent ou closent sans lancer de session. */
const RUN_LECTURE = new Set(['--liste', '--clore', '--archives', '--purger', '--help', '-h']);

/** Le lancement que fait une commande cadence ou raf (programme, sous-commande, mots), ou null pour une lecture ou une clôture. */
function lancementCadence([prog, sub, arg, ...reste]: string[]): string | null {
  if (sub === 'deliver') return [arg, ...reste].includes('--dry-run') ? null : `${prog} deliver`;
  if (prog !== 'cadence') return null;
  if (sub === 'run') return RUN_LECTURE.has(arg ?? '') ? null : 'cadence run';
  const lance: Record<string, string> = { moteur: 'passe', local: 'start' };
  return sub && lance[sub] === arg ? `cadence ${sub} ${arg}` : null;
}

/** Le lancement que fait un segment Bash (« cadence run », « claude -p »…), ou null pour une lecture ou une clôture. */
function lancement(segment: string): string | null {
  const c = cadenceArgs(segment);
  if (c) return lancementCadence(c);
  const mots = commandWords(segment);
  return /^(?:\S*\/)?claude$/.test(mots[0] ?? '') && mots.some((m) => m === '-p' || m === '--print') ? 'claude -p' : null;
}

/** Ce que l'appel lance : la commande Bash de lancement, ou « un sous-agent » pour l'outil Agent (Task) ; null sinon. */
function ceQuiLance(tool: string, input: Record<string, unknown>): string | null {
  if (tool === 'Agent' || tool === 'Task') return 'un sous-agent';
  const command = input.command;
  if (typeof command !== 'string') return null;
  for (const seg of splitSegments(command)) {
    const l = lancement(seg);
    if (l) return `« ${l} »`;
  }
  return null;
}

/** Le texte de l'appel où chercher le mot convenu : la commande Bash, ou la consigne et la description du sous-agent. */
const texteDeLAppel = (input: Record<string, unknown>): string =>
  ['command', 'prompt', 'description'].map((k) => (typeof input[k] === 'string' ? input[k] : '')).join('\n');

/**
 * Le refus d'un lancement dans la fenêtre d'arrêt du dossier du lead vu depuis `cwd`, ou null : sans `lead.arret` (ou une valeur refusée), hors de la
 * fenêtre, pour une lecture d'état, ou quand l'appel porte CADENCE_ACCORD_ARRET.
 */
export function refusArret(tool: string, input: Record<string, unknown>, cwd: string, now: Date): string | null {
  const quoi = ceQuiLance(tool, input);
  if (!quoi || texteDeLAppel(input).includes(ACCORD_ARRET)) return null;
  const lead = findLeadDir(cwd);
  let arrets: number[] | null;
  let reprise: number;
  try {
    arrets = readLeadArret(lead);
    reprise = readLeadReprise(lead);
  } catch {
    return null; // une valeur refusée a sa ligne d'erreur dans lead tour ; le hook ne refuse pas sur un réglage qu'il ne sait pas lire
  }
  if (!arrets || !dansArret(arrets, reprise, now)) return null;
  const debut = hhmm(arrets.at(-1)!);
  return `refusé : il est ${hhmm(now.getHours() * 60 + now.getMinutes())}, les lancements sont arrêtés de ${debut} à ${hhmm(reprise)} (lead.arret, lead.reprise du cadence.yaml `
    + `de ${lead}) : ${quoi} n'est pas lancé. La lecture d'état (cadence run --liste, lead tour) et la clôture (revue, plan, session close) restent permises ; `
    + `un lancement convenu avec l'humain porte ${ACCORD_ARRET} dans la commande (ou dans la consigne du sous-agent).`;
}
