import { RafError } from '../plan.js';

/** Sessions simultanées, toutes vagues confondues (`--max-sessions`, ou CADENCE_MAX_SESSIONS). */
export const DEFAULT_MAX_SESSIONS = 2;

export function parseMaxSessions(text: string, what = '--max-sessions'): number {
  if (!/^\d+$/.test(text.trim()) || Number(text) < 1) throw new RafError(`${what} invalide : ${text} (entier ≥ 1)`);
  return Number(text);
}
