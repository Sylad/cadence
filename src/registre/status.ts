import { cadenceHome, expiredHolds, freeSlots, liveHolds, liveRuns, outsideSessions, runRepo } from './registry.js';
import { longDuration } from '../duree.js';
import { shellQuote } from '../deliver/deliver-tete.js';
import { nomDuProjet } from '../salle/salle-etapes.js';
import { DEFAULT_MAX_SESSIONS, parseMaxSessions } from './command-args.js';
import { appliedCap, readLeadCap } from './plafond-lead.js';

/**
 * Le plafond des créneaux à AFFICHER (`--status`, `lead tour`, `lead release`) : celui qui s'applique, le réglage borné par le plafond du lead,
 * et le réglage quand il diffère (la ligne dit alors « sur 3 (plafond du lead, réglage 5) »). Un `--max-sessions` donné s'affiche tel quel.
 */
export function shownCap(env: Record<string, string | undefined>, flag?: number): { cap: number; setting: number } {
  const setting = configuredCap(env, flag);
  return { cap: flag !== undefined ? setting : appliedCap(setting, readLeadCap(cadenceHome())), setting };
}

/**
 * Plafond à AFFICHER (`--status`, `lead tour`) : le réglage de l'humain, jamais 2 en dur. Un réglage invalide ne casse
 * pas l'affichage (le lancement, lui, le refuse) : retour au défaut.
 */
export function configuredCap(env: Record<string, string | undefined>, flag?: number): number {
  if (flag !== undefined) return flag;
  try {
    return env.CADENCE_MAX_SESSIONS ? parseMaxSessions(env.CADENCE_MAX_SESSIONS, 'CADENCE_MAX_SESSIONS') : DEFAULT_MAX_SESSIONS;
  } catch {
    return DEFAULT_MAX_SESSIONS;
  }
}

/**
 * La ligne des créneaux et leur nombre libre : toujours, même sans session du lead (« libres : 3 sur 3 » se lit, il ne se déduit pas d'une absence de ligne).
 * Issue #55 : les runs vivants de `cadence run` comptent dans les sessions en cours et dans les créneaux pris, et la ligne les nomme.
 * Créneaux = plafond − `lead hold` − `cadence run` ; le texte reste celui d'avant 3.0.0, son « 0 » d'en tête compris
 * (lu par le skill lead et la bande ; il change avec les surfaces garanties, en 3.0.0).
 */
export function slotsLine(cap = DEFAULT_MAX_SESSIONS, now = new Date(), setting = cap): { line: string; free: number } {
  const home = cadenceHome();
  const holds = liveHolds(home, now);
  const runs = liveRuns(home);
  const free = freeSlots(cap, outsideSessions(home, now)); // la formule, pas une copie : une source ajoutée là s'affiche ici
  const run = runs.length ? ` · runs cadence run : ${runs.length} (${runs.map((r) => `${nomDuProjet(runRepo(r), r.lot)} ${r.id}`).join(', ')})` : '';
  const lead = holds.length ? ` · sessions du lead : ${holds.length} (${holds.map((h) => h.label).join(', ')})` : '';
  return { line: `vagues en cours : 0 · sessions en cours : ${runs.length}${run}${lead} · créneaux libres : ${free} sur ${cap}${setting > cap ? ` (plafond du lead, réglage ${setting})` : ''}`, free };
}

/** Une ligne ⚠ par session du lead dont le TTL est échu et qui n'a pas été rendue : vide sans session échue. */
export function expiredHoldLines(now = new Date()): string[] {
  return expiredHolds(cadenceHome(), now).map((h) => {
    const since = Date.parse(h.since);
    const age = Number.isFinite(since) ? `inscrite depuis ${longDuration(now.getTime() - since)}, ` : '';
    return `⚠ session du lead échue : ${h.label} (${age}échue depuis ${longDuration(now.getTime() - Date.parse(h.expires))}) — la reprendre (cadence lead hold ${h.label}${h.repo ? ` --projet ${shellQuote(h.repo)}` : ''} --ttl <minutes>) ou l'arrêter (cadence lead release ${h.label})`;
  });
}
