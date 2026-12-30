import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planCommits, workByLot } from '../plan/audit.js';
import { linkCommits } from '../plan/link.js';
import { latestVersionTag } from '../git.js';
import { addDays, diffDays, isDay, toDay, type Day } from '../dates.js';
import type { Lot, Plan } from '../plan/plan.js';
import { isRecurring } from '../plan/recurring.js';

/** Au-delà de ce nombre de jours entre la fin d'un lot et le tour, sa publication est en retard : la ligne prend son ⚠ (L895). */
const UNPUBLISHED_LATE_DAYS = 3;
/** La médiane fini → publié se prend sur les lots publiés ces derniers jours : elle dit le rythme du moment, pas celui de l'an passé. */
const MEDIAN_WINDOW_DAYS = 30;

/** Les lots clos (`done`) dont le travail est postérieur au dernier tag de version : en service, mais pas publiés. */
export interface Unpublished {
  /** Le dernier tag `v<x.y.z>` atteignable depuis HEAD. */
  tag: string;
  lots: string[];
  /** Le plus ancien des lots en attente : son jour de fin (`finished`, sinon son dernier commit de travail) et son âge en jours au tour. */
  oldest: { lot: string; since: Day; days: number };
  /** Vrai quand le plus ancien attend depuis plus de 3 jours : la ligne porte ⚠. */
  late: boolean;
  /** L'âge médian fini → publié (jours) des lots publiés ces 30 derniers jours, et sur combien de lots ; absent sans version datée qui en cite. */
  median?: { days: number; lots: number };
}

/** Un dépôt qui publie porte un `package.json` avec une `version` : sans lui, un tag ne dit rien d'une publication. */
function publishes(root: string): boolean {
  const file = join(root, 'package.json');
  if (!existsSync(file)) return false;
  try {
    const pkg: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof pkg === 'object' && pkg !== null && typeof (pkg as { version?: unknown }).version === 'string';
  } catch {
    return false; // un package.json illisible n'est pas celui d'un dépôt qu'on puisse dire publiant
  }
}

/** Les projets frères dont le CHANGELOG rappelle les lots (« finance L130 of the wave … ») : leur numéro n'est pas celui du plan courant. */
const OTHER_PROJECTS = 'finance|warhammer|ol|maritime|aetherwx|jobmail|evatosorus|eywa';

/** Le texte cite-t-il le lot `id` (pas un lot d'un projet frère, pas un préfixe d'un autre id) ? */
export const hasLot = (text: string, id: string) =>
  new RegExp(`(?<![\\w/])(?<!\\b(?:${OTHER_PROJECTS})\\s+)${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/])`).test(text);

/**
 * Le jour de publication de chaque lot que cite une version datée du CHANGELOG (« ## [x.y.z] - AAAA-MM-JJ ») : celui de la
 * plus ancienne version qui le cite. Les sections sans date et [Unreleased] ne publient rien.
 */
function publicationDays(root: string, lots: Lot[]): Map<string, Day> {
  const file = join(root, 'CHANGELOG.md');
  const out = new Map<string, Day>();
  if (!existsSync(file)) return out;
  const ids = new Set(lots.map((l) => l.id));
  const token = new RegExp(`(?<![\\w/])(?<!\\b(?:${OTHER_PROJECTS})\\s+)([A-Za-z][A-Za-z-]*\\d+(?:/[\\w-]+)?)(?![\\w/])`, 'g');
  for (const section of readFileSync(file, 'utf8').split(/^## /m).slice(1)) {
    const day = /^\[[^\]]+\]\s*-\s*(\d{4}-\d{2}-\d{2})/.exec(section)?.[1];
    if (!day || /^\[Unreleased\]/i.test(section)) continue;
    for (const m of section.matchAll(token)) {
      const id = m[1]!;
      if (ids.has(id) && (!out.has(id) || day < out.get(id)!)) out.set(id, day);
    }
  }
  return out;
}

/** L'âge médian fini → publié des lots publiés depuis `MEDIAN_WINDOW_DAYS` jours (fin connue, publiée le jour même ou après). */
function medianToPublication(root: string, lots: Lot[], today: Day): Unpublished['median'] {
  const published = publicationDays(root, lots);
  const from = addDays(today, -MEDIAN_WINDOW_DAYS);
  const ages = lots
    .filter((l) => l.status === 'done' && isDay(l.finished) && published.has(l.id))
    .map((l) => ({ on: published.get(l.id)!, days: diffDays(l.finished!, published.get(l.id)!) }))
    .filter((a) => a.on >= from && a.on <= today && a.days >= 0)
    .map((a) => a.days)
    .sort((a, b) => a - b);
  if (ages.length === 0) return undefined;
  const mid = Math.floor(ages.length / 2);
  const days = ages.length % 2 ? ages[mid]! : (ages[mid - 1]! + ages[mid]!) / 2;
  return { days, lots: ages.length };
}

/**
 * Les lots `done` que cite au moins un commit de travail depuis le dernier tag `v<x.y.z>` ; null quand le dépôt ne
 * publie pas (pas de `package.json` avec version, ou aucun tag de version) ou que rien n'est en attente. Les commits
 * d'entretien du plan (« plan : L1 terminé ») ne comptent pas : un lot dont le travail précède le tag n'est pas « non
 * publié » parce que son statut a changé après. Le jour de fin d'un lot est son `finished`, sinon le jour de son
 * dernier commit de travail ; l'âge du plus ancien se compte jusqu'à `today`.
 */
export function unpublished(plan: Plan, root: string, today: Day = toDay(new Date())): Unpublished | null {
  if (!publishes(root)) return null;
  const tag = latestVersionTag(root);
  if (!tag) return null;
  const lots = plan.lots();
  // Un lot récurrent ne reste pas `done` (L1290) : son passage clos compte, avec ses seuls commits à lui.
  const done = lots.filter((l) => l.status === 'done' || (isRecurring(l) && l.last !== undefined));
  if (done.length === 0) return null;
  const linked = linkCommits(lots, planCommits(plan, root, { range: `${tag}..HEAD` }), plan.refs, 'clos');
  const work = workByLot(plan, root, linked, done.map((l) => l.id));
  const waiting = done.filter((l) => (work.get(l.id)?.length ?? 0) > 0);
  if (waiting.length === 0) return null;
  const since = (l: Lot): Day => (isDay(l.finished) ? l.finished : isRecurring(l) ? l.last! : work.get(l.id)!.map((c) => c.day).sort().at(-1)!);
  const first = waiting.reduce((a, b) => (since(b) < since(a) ? b : a));
  const days = Math.max(0, diffDays(since(first), today));
  const median = medianToPublication(root, lots, today);
  return {
    tag, lots: waiting.map((l) => l.id), oldest: { lot: first.id, since: since(first), days }, late: days > UNPUBLISHED_LATE_DAYS,
    ...(median ? { median } : {}),
  };
}

/** Le champ `unpublished` d'une ligne du tour : absent quand rien n'attend. */
export function unpublishedField(plan: Plan, root: string, today?: Day): { unpublished?: Unpublished } {
  const pending = unpublished(plan, root, today);
  return pending ? { unpublished: pending } : {};
}

const jours = (n: number) => `${String(n).replace('.', ',')} j`;

/** La ligne : combien de lots, depuis quel tag, l'âge du plus ancien (⚠ au-delà de 3 jours), la commande à jouer, puis la médiane fini → publié. */
export function unpublishedLine(u: Unpublished): string {
  const n = u.lots.length;
  const s = n > 1 ? 's' : '';
  const age = u.oldest.days === 0 ? 'fini aujourd\'hui' : `fini il y a ${jours(u.oldest.days)}`;
  const median = u.median ? ` · médiane fini → publié : ${jours(u.median.days)} (${u.median.lots} lot${u.median.lots > 1 ? 's' : ''} publié${u.median.lots > 1 ? 's' : ''} en ${MEDIAN_WINDOW_DAYS} j)` : '';
  return `${u.late ? '⚠ ' : ''}${n} ${n > 1 ? 'lots done' : 'lot done'} depuis le dernier tag ${u.tag} (${u.lots.join(', ')}) — en service, non publié${s}, `
    + `le plus ancien ${u.oldest.lot} ${age} (${u.oldest.since})${u.late ? ` > ${UNPUBLISHED_LATE_DAYS} j` : ''} : cadence release patch|minor|major${median}`;
}
