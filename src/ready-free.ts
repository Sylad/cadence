import { dirname, resolve } from 'node:path';
import { nextUp } from './audit.js';
import { planLoader } from './plan-config.js';
import { gitRoot } from './git.js';
import { findProjects, readDepth } from './lead.js';
import type { Day } from './dates.js';
import type { Lot } from './plan.js';
import { decisionPending } from './tirage.js';
import { readResources } from './resources.js';
import { startedElsewhere, withStarted } from './started-elsewhere.js';

/** Un lot tirable (à faire, sans dépendance ouverte, L601) dont aucune ressource n'est prise (L252) ; `uses` n'est écrit que si le lot en porte. */
export interface FreeLot {
  id: string;
  title: string;
  uses?: string[];
}

/** Le dépôt d'un projet : sa racine git, ou son chemin absolu hors de git. */
const repoOf = (dir: string): string => gitRoot(dir) ?? resolve(dir);

/** Un lot se reconnaît à son dépôt et à son id, pas au nom du projet : deux projets de même nom de deux dossiers sont deux dépôts. */
const lotAt = (repo: string, lot: string): string => `${repo}:${lot}`;

/**
 * Les projets qui partagent les ressources de `dir` : ceux que trouve `findProjects` sous le dossier du cadence.yaml qui déclare ses `resources:`
 * (le plus proche en remontant, voir `readResources`), sur la profondeur `depth:` de ce fichier (un niveau à défaut) : `P/x` et `P/grp/alpha`
 * partagent le banc que déclare `P/cadence.yaml` (`depth: 2`), d'où qu'on les interroge. Sans ressource déclarée, ou avec un cadence.yaml
 * illisible ou une `depth:` invalide (que leur ligne de tour signale), ce sont les projets du dossier parent, sur un niveau.
 */
function sharingProjects(dir: string): string[] {
  try {
    const { file, names } = readResources(repoOf(dir));
    if (names.length) return findProjects(dirname(file), readDepth(dirname(file)));
  } catch {
    // cadence.yaml illisible ou depth: invalide
  }
  return findProjects(dirname(dir));
}

const plansOf = (dir: string): Lot[] => planLoader(repoOf(dir))().lots();

/** Le plan, avec en cours les lots démarrés hors du plan (revue L779 r1 : start en attente, --lot d'un cadence run vivant de `home`). */
const startedPlansOf = (dir: string, home: string): Lot[] => withStarted(plansOf(dir), startedElsewhere(repoOf(dir), home));

/**
 * Ce que tient le plan de `dir` : les ressources de ses lots `doing`, et (revue L779 r1) ses lots démarrés hors du plan — start en attente, --lot d'un
 * cadence run vivant —, en cours eux aussi et à ne pas proposer. Un plan illisible ne tient aucune ressource connue.
 */
function heldByPlan(dir: string, home: string): { uses: string[]; started: string[] } {
  const repo = repoOf(dir);
  const startedIds = startedElsewhere(repo, home);
  const started = [...startedIds.keys()].map((id) => lotAt(repo, id));
  try {
    return { uses: nextUp(withStarted(plansOf(dir), startedIds)).doing.flatMap((l) => l.uses ?? []), started };
  } catch {
    return { uses: [], started }; // plan illisible : sa ligne de tour le dit
  }
}

/**
 * Les ressources prises à cet instant : celles des lots `doing` des projets `dirs` et de ceux qui partagent leurs ressources (`sharingProjects` : lancé depuis l'un d'eux,
 * on voit aussi les autres). Avec leurs lots démarrés hors du plan (`dépôt:lot`, voir `lotAt`), qui ne sont pas à proposer. Depuis le retrait des vagues (L853, R4),
 * plus aucune vague vivante ni tirage de vague n'y ajoute ses lots.
 */
function taken(dirs: string[], home: string): { resources: Set<string>; running: Set<string> } {
  const resources = new Set<string>();
  const running = new Set<string>();
  for (const dir of new Set([...dirs, ...dirs.flatMap(sharingProjects)])) {
    const own = heldByPlan(dir, home);
    for (const r of own.uses) resources.add(r);
    for (const l of own.started) running.add(l);
  }
  return { resources, running };
}

/**
 * Pour chaque dossier de projet de `dirs`, ses lots tirables dans l'ordre du tirage (comme `nextUp` : en tête les lots validés par l'humain ou à `apres:` passé, L1018, hors « à décider » et hors lots démarrés hors du plan) dont aucune ressource
 * n'est prise par un lot `doing` d'un des projets (ou de ceux qui partagent leurs ressources, voir `sharingProjects`). Un lot sans `uses:` n'en tient aucune : il est libre.
 * Les projets sans lot libre n'ont pas d'entrée (clé : le dossier) ; un plan illisible est sauté.
 */
export function readyFree(dirs: string[], home: string, today?: Day): Map<string, FreeLot[]> {
  const { resources, running } = taken(dirs, home);
  const out = new Map<string, FreeLot[]>();
  for (const dir of dirs) {
    let ready: Lot[];
    try {
      ready = nextUp(startedPlansOf(dir, home), today).ready;
    } catch {
      continue;
    }
    const repo = repoOf(dir);
    const free = ready
      .filter((l) => !decisionPending(l) && !running.has(lotAt(repo, l.id)) && !(l.uses ?? []).some((r) => resources.has(r)))
      .map((l): FreeLot => ({ id: l.id, title: l.title, ...(l.uses?.length ? { uses: l.uses } : {}) }));
    if (free.length) out.set(dir, free);
  }
  return out;
}

/** Lots listés par projet dans la ligne ; au-delà, « projet +K » (le --json donne tout). */
const FREE_SHOWN = 3;

/** « tirables, ressources libres : projet:L3 titre (banc) · … », au plus FREE_SHOWN lots par projet puis « projet +K », ou null quand aucun lot tirable n'est libre. */
export function freeLine(entries: { project: string; free: FreeLot[] }[], titleMax: number): string | null {
  const items = entries.flatMap((e) => [
    ...e.free.slice(0, FREE_SHOWN).map((l) => `${e.project}:${l.id} ${l.title.length <= titleMax ? l.title : `${l.title.slice(0, titleMax - 1)}…`}${l.uses?.length ? ` (${l.uses.join(', ')})` : ''}`),
    ...(e.free.length > FREE_SHOWN ? [`${e.project} +${e.free.length - FREE_SHOWN}`] : []),
  ]);
  return items.length ? `tirables, ressources libres : ${items.join(' · ')}` : null;
}
