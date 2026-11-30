import { basename } from 'node:path';
import { RafError } from '../plan.js';
import { findProjects, isProject as isLeadProject } from '../lead.js';
import { freeLine, readyFree } from '../ready-free.js';
import { cadenceHome, expiredHolds, freeSlots, liveHolds, liveRuns, liveSlots, liveWaves, outsideSessions } from './registry.js';
import { longDuration } from './guard.js';
import { RunStore, type LotState } from './state.js';
import { resumeCommand } from './table.js';
import { DEFAULT_MAX_SESSIONS, parseMaxSessions } from './command-args.js';
import { appliedCap, readLeadCap } from './plafond-lead.js';

/**
 * Le plafond des créneaux à AFFICHER (`--status`, `lead tour`, `lead release`, L802) : celui qui s'applique, le réglage borné par le plafond du lead,
 * et le réglage quand il diffère (la ligne dit alors « sur 3 (plafond du lead, réglage 5) »). Un `--max-sessions` donné s'affiche tel quel.
 */
export function shownCap(env: Record<string, string | undefined>, flag?: number): { cap: number; setting: number } {
  const setting = configuredCap(env, flag);
  return { cap: flag !== undefined ? setting : appliedCap(setting, readLeadCap(cadenceHome())), setting };
}

/** Plafond à AFFICHER (`--status`, `lead tour`) : le réglage de l'humain, jamais 2 en dur. Un réglage invalide ne casse pas l'affichage (le lancement, lui, le refuse) : retour au défaut. */
export function configuredCap(env: Record<string, string | undefined>, flag?: number): number {
  if (flag !== undefined) return flag;
  try {
    return env.CADENCE_MAX_SESSIONS ? parseMaxSessions(env.CADENCE_MAX_SESSIONS, 'CADENCE_MAX_SESSIONS') : DEFAULT_MAX_SESSIONS;
  } catch {
    return DEFAULT_MAX_SESSIONS;
  }
}

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

/**
 * La ligne des créneaux (L141, L255) et leur nombre libre : toujours, même sans vague ni session du lead (L416 : « libres : 3 sur 3 » se lit, il ne se déduit pas d'une absence de ligne).
 * L710 (issue #55) : les runs vivants de `cadence run` comptent dans les sessions en cours et dans les créneaux pris, et la ligne les nomme.
 */
export function slotsLine(cap = DEFAULT_MAX_SESSIONS, now = new Date(), setting = cap): { line: string; free: number } {
  const home = cadenceHome();
  const holds = liveHolds(home, now);
  const runs = liveRuns(home);
  const free = freeSlots(liveWaves(home), cap, outsideSessions(home, now)); // la somme des vagues, pas une copie : une source ajoutée là s'affiche ici
  const run = runs.length ? ` · runs cadence run : ${runs.length} (${runs.map((r) => `${basename(r.repo)} ${r.id}`).join(', ')})` : '';
  const lead = holds.length ? ` · sessions du lead : ${holds.length} (${holds.map((h) => h.label).join(', ')})` : '';
  return { line: `vagues en cours : ${liveWaves(home).length} · sessions en cours : ${liveSlots(home).length + runs.length}${run}${lead} · créneaux libres : ${free} sur ${cap}${setting > cap ? ` (plafond du lead, réglage ${setting})` : ''}`, free };
}

/** Vagues vivantes (toutes, quel que soit leur dossier de départ), sessions du lead (L255), runs de `cadence run` (L710), créneaux libres et dépôts qu'elles tiennent. Rien sans vague, session du lead ni run. */
export function liveLines(cap = DEFAULT_MAX_SESSIONS, now = new Date(), setting = cap): string[] {
  const home = cadenceHome();
  const waves = liveWaves(home);
  if (waves.length === 0 && liveHolds(home, now).length === 0 && liveRuns(home).length === 0) return [];
  const lines = [slotsLine(cap, now, setting).line];
  for (const w of waves) lines.push(`  ${w.wave} (pid ${w.pid}, depuis ${w.started}) lancée depuis ${w.cwd} · plafond ${w.cap ?? '?'} · dépôts : ${w.repos.join(', ')}`);
  return lines;
}

/** Une ligne ⚠ par session du lead dont le TTL est échu et qui n'a pas été rendue (L278) : vide sans session échue. */
export function expiredHoldLines(now = new Date()): string[] {
  return expiredHolds(cadenceHome(), now).map((h) => {
    const since = Date.parse(h.since);
    const age = Number.isFinite(since) ? `inscrite depuis ${longDuration(now.getTime() - since)}, ` : '';
    return `⚠ session du lead échue : ${h.label} (${age}échue depuis ${longDuration(now.getTime() - Date.parse(h.expires))}) — la reprendre (cadence lead hold ${h.label} --ttl <minutes>) ou l'arrêter (cadence lead release ${h.label})`;
  });
}

/** `--continue` (L252) : la ligne des lots prêts dont aucune ressource n'est prise par un lot en cours ni par une vague, sans les lots du premier tirage `drawn` ni les ressources qu'ils tiennent. Vide si aucun. */
export function freeLines(launch: string, drawn: LotState[]): string[] {
  const dirs = isLeadProject(launch) ? [launch] : findProjects(launch);
  const free = readyFree(dirs, cadenceHome(), drawn);
  const line = freeLine(dirs.filter((d) => free.has(d)).map((d) => ({ project: basename(d), free: free.get(d)! })), 60);
  return line ? [line] : [];
}

/** La seule vague non terminée du dossier (L309) ; plusieurs : refus qui les liste, aucune : refus (jamais le choix silencieux de la plus récente). */
export function singleUnfinished(launch: string): RunStore {
  const open = RunStore.unfinished(launch);
  if (open.length === 0) throw new RafError('aucune vague à reprendre dans ce dossier');
  if (open.length > 1) throw new RafError(`plusieurs vagues non terminées dans ce dossier, laquelle reprendre ?\n${open.map((s) => `  ${s.id} (${s.readWave()?.status ?? 'illisible'}, lancée ${s.readWave()?.created ?? '?'})`).join('\n')}\nreprise : ${resumeCommand('<vague>')}`);
  return open[0];
}
