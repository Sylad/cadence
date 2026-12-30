// Un lot « à lancer dès <événement> » ne doit pas s'oublier : noté au registre et au plan, il reste pourtant en todo des jours si l'ordre de
// tirage ne le remonte pas. Le lot validé par l'humain, ou dont l'événement `apres:` est passé, PASSE EN TÊTE des tirables (nextUp : lead tour,
// lead release, cadence suivant), et lead tour signale celui qui attend encore plus d'un jour.
import type { Document, YAMLMap } from 'yaml';
import { diffDays, isCalendarDay, isDay, type Day } from '../dates.js';
import { RafError, type Lot } from './plan-types.js';
import { isRecurring } from './recurring.js';
import { decisionPending } from '../lead/tirage.js';

/**
 * Clé `apres:` d'un lot : un lot du plan (passé quand il est clos) ou une date AAAA-MM-JJ (passée ce jour-là) ; une
 * valeur non textuelle est un problème du lot.
 */
export type Apres = { lot: string } | { date: Day } | { invalid: true };

const APRES_INVALID = 'apres : un id de lot du plan ou une date AAAA-MM-JJ attendu';

/** Lit `apres:` ; une forme illisible est un problème du lot et un événement jamais passé (comme un `gate` mal formé). */
export function readApres(raw: unknown, problems: string[]): { apres?: Apres } {
  if (raw == null) return {};
  if (typeof raw !== 'string' || raw.trim() === '') {
    problems.push(APRES_INVALID);
    return { apres: { invalid: true } };
  }
  const v = raw.trim();
  return { apres: isDay(v) ? { date: v } : { lot: v } };
}

/** L'événement d'un lot tel que le plan l'écrit (`L887`, `2026-12-05`), pour les messages. */
export function apresText(a: Apres): string {
  if ('lot' in a) return a.lot;
  return 'date' in a ? a.date : '(invalide)';
}

const closed = (lot: Lot | undefined): lot is Lot => lot !== undefined && lot.status !== 'todo' && lot.status !== 'doing';

/** Où en est l'événement `apres:` : passé (avec son jour quand on le connaît : clôture du lot, la date elle-même) ou non ; undefined sans clé. */
export function apresState(lot: Pick<Lot, 'apres'>, byId: Map<string, Lot>, today: Day): { passed: true; on?: Day } | { passed: false } | undefined {
  const a = lot.apres;
  if (!a) return undefined;
  if ('invalid' in a) return { passed: false };
  if ('date' in a) return a.date <= today ? { passed: true, on: a.date } : { passed: false };
  const dep = byId.get(a.lot);
  // Un lot récurrent ne se clôt pas (L1290) : son dernier passage fait est l'événement.
  if (dep && isRecurring(dep)) return dep.last ? { passed: true, on: dep.last } : { passed: false };
  if (!closed(dep)) return { passed: false }; // lot inconnu (check le dit) ou encore ouvert
  return { passed: true, ...(dep.finished ? { on: dep.finished } : {}) };
}

/**
 * Une note qui dit le lot validé par l'humain : « VALIDÉE par Sylvain », « maquette validée par Sylvain (« Validée, code-la ») ».
 * Le titre n'y compte pas (« Maquette d'abord, validée par Sylvain avant le code » y dit une étape à venir), ni une validation d'agent
 * (« validée par l'ux-reviewer », « par le lead », « par la revue ») ni une négation (« pas validé », « non validée »).
 */
const VALIDATED = /\bvalid[ée]e?s?\s+par\s+/gi;
const NEGATED = /\b(?:pas|non)\s+$/i;
const BY_AGENT = /^(?:l['’]\s*(?:ux-?)?reviewer|le\s+lead|la\s+revue|l['’]\s*agent|claude)\b/i;

const saysValidated = (text: string): boolean =>
  [...text.matchAll(VALIDATED)].some((m) => !NEGATED.test(text.slice(0, m.index)) && !BY_AGENT.test(text.slice(m.index + m[0].length)));

/** Le jour de la dernière note qui dit le lot validé par l'humain, ou undefined. */
export function humanValidated(lot: Pick<Lot, 'notes'>): Day | undefined {
  return lot.notes.filter((n) => saysValidated(n.text)).at(-1)?.date;
}

/** Pourquoi un lot prêt passe en tête des tirables, et depuis quand il le peut ; null pour un lot sans validation humaine ni `apres:` passé. */
export interface Head {
  /** Le jour où il est devenu tirable en tête : le plus tardif de la validation et de l'événement ; absent quand aucun n'est daté. */
  since?: Day;
  /** « validé par l'humain le 2026-11-26 », « après L887 (clos le 2026-12-01) », « après le 2026-12-05 ». */
  why: string;
}

/** « après L887 (clos le 2026-12-01) », « après L746 (fait le 2026-12-30) » pour un lot récurrent, « après le 2026-12-05 ». */
function eventText(a: Apres, on: Day | undefined, byId: Map<string, Lot>): string {
  const dep = 'lot' in a ? byId.get(a.lot) : undefined;
  if ('lot' in a) return `après ${a.lot}${on ? ` (${dep && isRecurring(dep) ? 'fait' : 'clos'} le ${on})` : ''}`;
  return `après le ${apresText(a)}`;
}

export function headOf(lot: Pick<Lot, 'title' | 'notes' | 'apres'>, byId: Map<string, Lot>, today: Day): Head | null {
  if (decisionPending(lot)) return null; // « à décider » : jamais tiré, donc jamais en tête
  const validated = humanValidated(lot);
  const event = apresState(lot, byId, today);
  if (event?.passed === false || (!validated && !event)) return null; // événement à venir : le lot n'est même pas prêt
  const on = event?.passed ? event.on : undefined;
  const whys = [...(validated ? [`validé par l'humain le ${validated}`] : []), ...(event && lot.apres ? [eventText(lot.apres, on, byId)] : [])];
  const since = [validated, on].filter((d): d is Day => isDay(d)).sort().at(-1);
  return { ...(since ? { since } : {}), why: whys.join(', ') };
}

/** Au-delà de ce nombre de jours en tête sans être lancé, lead tour signale le lot (objectif : aucun n'attend plus d'un jour). */
export const HEAD_WAIT_DAYS = 1;

/** Jours d'attente d'un lot en tête, depuis `since` ; 0 sans date. */
export function headWait(h: Head, today: Day): number {
  return h.since ? Math.max(0, diffDays(h.since, today)) : 0;
}

/** Les lots bloqués (parmi `blocked` de nextUp) dont l'événement `apres:` n'est pas passé, avec l'événement attendu (`raf now`). */
export function apresWaiting(all: Lot[], blocked: Lot[], today: Day): { lot: Lot; text: string }[] {
  const byId = new Map(all.map((l) => [l.id, l]));
  return blocked.flatMap((lot) => (lot.apres && apresState(lot, byId, today)?.passed === false ? [{ lot, text: apresText(lot.apres) }] : []));
}

/** Vérifie l'événement que `raf apres` pose : une date qui existe, ou un autre lot du plan. */
function checkEvent(id: string, value: string, lots: Lot[]): void {
  if (value === '') throw new RafError('événement vide — raf apres <id> <lot|AAAA-MM-JJ>');
  if (isCalendarDay(value)) return;
  if (isDay(value)) throw new RafError(`date inexistante : ${value}`);
  if (value === id) throw new RafError(`${id} ne peut pas attendre sa propre clôture`);
  if (!lots.some((l) => l.id === value)) throw new RafError(`${value} n'est ni un lot du plan ni une date AAAA-MM-JJ`);
}

/**
 * Pose, remplace ou retire (null) le `apres:` du lot `ref` (`raf apres`) : un lot du plan ou une date AAAA-MM-JJ. Tant que l'événement n'est pas passé
 * le lot n'est pas tirable ; ensuite il passe en tête des tirables. Une clé neuve suit `after:`, sinon `estimate:`. Jamais sur une sous-tâche.
 */
export function putApres(doc: Document, nodeOf: () => YAMLMap, ref: string, event: string | null, lots: Lot[]): void {
  if (ref.includes('/')) throw new RafError(`apres se pose sur un lot, pas une sous-tâche : ${ref}`);
  const node = nodeOf();
  if (event === null) return void node.delete('apres');
  const value = event.trim();
  checkEvent(String(node.get('id')), value, lots);
  if (node.has('apres')) return void node.set('apres', value);
  const keys = node.items.map((p) => String((p.key as { value?: unknown })?.value ?? p.key));
  const at = keys.includes('after') ? keys.indexOf('after') : keys.indexOf('estimate');
  node.items.splice(at < 0 ? node.items.length : at + 1, 0, doc.createPair('apres', value));
}
