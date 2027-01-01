import { dirname, resolve } from 'node:path';
import { nextUp } from './audit.js';
import { planLoader } from './plan-config.js';
import { gitRoot } from '../git.js';
import { findProjects, readDepth } from '../lead/lead.js';
import type { Day } from '../dates.js';
import type { Lot } from './plan.js';
import { decisionPending } from '../lead/tirage.js';
import { readResources } from './resources.js';
import { startedElsewhere, withStarted } from './started-elsewhere.js';

/** Un lot tirable (à faire, sans dépendance ouverte) dont aucune ressource n'est prise ; `uses` n'est écrit que si le lot en porte. */
export interface FreeLot {
  id: string;
  title: string;
  uses?: string[];
}

/** Le dépôt d'un projet : sa racine git, ou son chemin absolu hors de git. */
const repoOf = (dir: string): string => gitRoot(dir) ?? resolve(dir);

/** L1337 : `repoOf` retenu par dossier, le temps d'une lecture (`Taken`) — il était relu par git à chaque lot jugé, 879 fois pour un tour. */
function repoUneFois(): (dir: string) => string {
  const vus = new Map<string, string>();
  return (dir) => {
    const repo = vus.get(dir) ?? repoOf(dir);
    vus.set(dir, repo);
    return repo;
  };
}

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

/** Le plan, avec en cours les lots démarrés hors du plan (start en attente, --lot d'un cadence run vivant de `home`). */
const startedPlansOf = (dir: string, home: string): Lot[] => withStarted(plansOf(dir), startedElsewhere(repoOf(dir), home));

/**
 * Ce que tient le plan de `dir` : les ressources de ses lots `doing` (avec le lot qui les tient, `dépôt:lot`), et ses lots démarrés hors du
 * plan — start en attente, --lot d'un cadence run vivant, et (L1211) les lots de `ailleurs` qui tournent sur une autre machine ou que le moteur
 * vient de lancer —, en cours eux aussi et à ne pas proposer. Un plan illisible ne tient aucune ressource connue.
 */
function heldByPlan(dir: string, home: string, ailleurs: ReadonlySet<string> | undefined): { uses: [string, string][]; started: string[] } {
  const repo = repoOf(dir);
  const startedIds = startedElsewhere(repo, home);
  for (const id of ailleurs ?? []) if (!startedIds.has(id)) startedIds.set(id, 'run ailleurs');
  const started = [...startedIds.keys()].map((id) => lotAt(repo, id));
  try {
    const doing = nextUp(withStarted(plansOf(dir), startedIds)).doing;
    return { uses: doing.flatMap((l) => (l.uses ?? []).map((r): [string, string] => [r, lotAt(repo, l.id)])), started };
  } catch {
    return { uses: [], started }; // plan illisible : sa ligne de tour le dit
  }
}

/** Ce qui est pris à un instant : les ressources des lots `doing`, et les lots démarrés hors du plan (`dépôt:lot`). */
export interface Taken {
  /** ressource → les lots qui la tiennent (`dépôt:lot`). */
  resources: Map<string, Set<string>>;
  running: Set<string>;
  /** Le dépôt d'un dossier, demandé à git une seule fois par lecture. */
  repo: (dir: string) => string;
}

/**
 * Revue L1107 : le lot `lot` du projet de `dir` est-il pris — démarré hors du plan, ou l'une de ses ressources tenue par un lot `doing` ? La règle
 * de `readyFree`, rejouée par le tirage sur le plan relu quand la ligne du tour a été lue plus tôt.
 */
export const takenLot = (t: Taken, dir: string, lot: Pick<Lot, 'id' | 'uses'>): boolean =>
  t.running.has(lotAt(t.repo(dir), lot.id)) || ressourceTenue(t, dir, lot) !== null;

/**
 * L1211 : la première ressource du lot tenue par un AUTRE lot (un lot `doing`, un run vivant, un run vu ailleurs), ou null. Le lot lui-même ne
 * se bloque pas : la correction d'un lot en cours au plan reprend sa propre ressource.
 */
export function ressourceTenue(t: Taken, dir: string, lot: Pick<Lot, 'id' | 'uses'>): { ressource: string; par: string } | null {
  const soi = lotAt(t.repo(dir), lot.id);
  for (const r of lot.uses ?? []) {
    const par = [...(t.resources.get(r) ?? [])].find((x) => x !== soi);
    if (par !== undefined) return { ressource: r, par: par.slice(par.lastIndexOf(':') + 1) };
  }
  return null;
}

/**
 * Les ressources prises à cet instant : celles des lots `doing` des projets `dirs` et de ceux qui partagent leurs
 * ressources (`sharingProjects` : lancé depuis l'un d'eux, on voit aussi les autres). Avec leurs lots démarrés hors du
 * plan (`dépôt:lot`, voir `lotAt`), qui ne sont pas à proposer. L1211 : `ailleurs` (dépôt → ids de lots) ajoute les lots qui tournent hors du
 * registre local (run délégué, lot lancé par le moteur) : leur run tient leurs ressources comme un lot `doing` (avant, L2 partait à côté de L1
 * sur la même ressource parce que le plan de main disait encore L1 à faire).
 */
export function taken(dirs: string[], home: string, ailleurs?: ReadonlyMap<string, ReadonlySet<string>>): Taken {
  const resources = new Map<string, Set<string>>();
  const running = new Set<string>();
  const extra = [...(ailleurs?.keys() ?? [])];
  for (const dir of new Set([...dirs, ...extra, ...[...dirs, ...extra].flatMap(sharingProjects)].map(repoOf))) {
    const own = heldByPlan(dir, home, ailleurs?.get(dir));
    for (const [r, par] of own.uses) resources.set(r, (resources.get(r) ?? new Set()).add(par));
    for (const l of own.started) running.add(l);
  }
  return { resources, running, repo: repoUneFois() };
}

/**
 * Pour chaque dossier de projet de `dirs`, ses lots tirables dans l'ordre du tirage (comme `nextUp` : en tête les lots validés par l'humain ou à `apres:`
 * passé, hors « à décider » et hors lots démarrés hors du plan) dont aucune ressource n'est prise par un lot `doing` d'un des projets (ou de ceux qui
 * partagent leurs ressources : `sharingProjects`). Un lot sans `uses:` n'en tient aucune, il est libre.
 * Les projets sans lot libre n'ont pas d'entrée (clé : le dossier) ; un plan illisible est sauté.
 */
export function readyFree(dirs: string[], home: string, today?: Day): Map<string, FreeLot[]> {
  const pris = taken(dirs, home);
  const out = new Map<string, FreeLot[]>();
  for (const dir of dirs) {
    let ready: Lot[];
    try {
      ready = nextUp(startedPlansOf(dir, home), today).ready;
    } catch {
      continue;
    }
    const free = ready
      .filter((l) => !decisionPending(l) && !takenLot(pris, dir, l))
      .map((l): FreeLot => ({ id: l.id, title: l.title, ...(l.uses?.length ? { uses: l.uses } : {}) }));
    if (free.length) out.set(dir, free);
  }
  return out;
}

/** Lots listés par projet dans la ligne ; au-delà, « projet +K » (le --json donne tout). */
const FREE_SHOWN = 3;

/** L1226 : un dépôt dont les runs atteignent le plafond : lesquels, et combien de ses lots libres attendent une place. */
export interface DepotPlein {
  raison: string;
  attendent: number;
}

/** « projet : dépôt plein, 2 lots attendent (cadence run r1 (L1) vivant, …) » ; rien quand aucun lot n'attend. */
const pleinItem = (project: string, p: DepotPlein): string[] =>
  p.attendent ? [`${project} : dépôt plein, ${p.attendent} ${p.attendent === 1 ? 'lot attend' : 'lots attendent'} (${p.raison})`] : [];

/**
 * « tirables, ressources libres : projet:L3 titre (banc) · … », au plus FREE_SHOWN lots par projet puis « projet +K »,
 * ou null quand aucun lot tirable n'est libre. Un dépôt plein (`plein`, L1226) est dit tel, sans ses lots : aucun ne peut partir.
 */
export function freeLine(entries: { project: string; free: FreeLot[]; plein?: DepotPlein }[], titleMax: number): string | null {
  const items = entries.flatMap((e) => e.plein ? pleinItem(e.project, e.plein) : [
    ...e.free.slice(0, FREE_SHOWN)
      .map((l) => `${e.project}:${l.id} ${l.title.length <= titleMax ? l.title : `${l.title.slice(0, titleMax - 1)}…`}${l.uses?.length ? ` (${l.uses.join(', ')})` : ''}`),
    ...(e.free.length > FREE_SHOWN ? [`${e.project} +${e.free.length - FREE_SHOWN}`] : []),
  ]);
  return items.length ? `tirables, ressources libres : ${items.join(' · ')}` : null;
}
