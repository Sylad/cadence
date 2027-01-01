// L1096 : les runs d'un dépôt, comptés pour le tirage. Un run ne tient plus son dépôt à lui seul (D-75, « seule la dispo des consommateurs
// devrait ralentir la mécanique ») : les runs du registre local, les runs délégués que montrent les machines de la clé `moteur:` (et ceux du
// dernier relevé d'une machine devenue illisible) et les lots que le moteur vient de lancer comptent ensemble jusqu'au plafond `moteur.parDepot`
// (2) ; un lot qui tourne n'est jamais tiré de nouveau, et un lot ne part pas à côté d'un run dont les fichiers déclarés recoupent les siens. La
// tâche locale, la livraison, la publication, le banc et la porte tiennent toujours le dépôt entier.
import { resolve } from 'node:path';
import { champLots, lotsDits, lotsDuRun } from '../../scripts/fournee-run.mjs';
import { gitRoot } from '../git.js';
import type { Lot, Plan } from '../plan/plan.js';
import { filesOverlap, lotFiles } from '../plan/lot-files.js';
import { runsOf } from '../registre/registry.js';
import { repoHolders } from '../repo/repo-held.js';
import { localHolding } from '../repo/repo-busy.js';
import { localLotOf } from '../repo/local-task.js';
import { lockStatus } from '../session/session.js';
import { sharedStateDir } from '../session/state.js';
import { tenueDuDepot, tenueTexte } from '../repo/tenue.js';

/**
 * Un run qui occupe une place du dépôt d'un projet : son lot, l'id de son run et la machine qui le montre quand on les connaît (un run du
 * registre local n'a pas de machine), et ce qu'en dit la raison.
 */
export interface RunDuDepot {
  lot?: string;
  /** L1346 : tous les lots d'une fournée, porteur en premier (`lotsDuRun`) ; absent d'un run d'un seul lot. */
  lots?: string[];
  id?: string;
  machine?: string;
  quoi: string;
}

/** projet du tour → les runs qui tournent dans son dépôt hors du registre local (runs délégués, lots lancés par le moteur). */
export type Ailleurs = Map<string, RunDuDepot[]>;

/**
 * Deux mentions du même run (le registre local, l'état d'une machine, un relevé gardé, un lot lancé par le moteur) : mêmes ids quand les deux en
 * ont un — deux ids différents sont deux runs, même lot ou non (un lot relancé). Sinon un lot commun (L1346 : une fournée en a plusieurs), vu sur la même machine ou d'une source sans
 * machine (le registre local, qui est celui d'une machine `etat: registre`) : deux machines qui montrent chacune un run sans id du même lot ont
 * deux runs (second avis de la revue L1096). Une mention sans id ni lot n'est jamais confondue : elle compte à part (mieux vaut un run de trop
 * au plafond qu'un dépôt surchargé).
 */
function memeRun(a: RunDuDepot, b: RunDuDepot): boolean {
  if (a.id !== undefined && b.id !== undefined) return a.id === b.id;
  if (!lotsDuRun(a).some((l) => lotsDuRun(b).includes(l))) return false;
  return a.machine === undefined || b.machine === undefined || a.machine === b.machine;
}

/**
 * Ajoute `r` à la liste, sauf s'il y est déjà (`memeRun`) ; la première mention garde sa raison. Une mention sans id confondue avec une qui en
 * a un prend cet id (et sa machine) : sans lui, « L1 lancé à l'instant » puis les runs r1 et r2 de L1 ne compteraient qu'un run, et r1, r2 puis
 * « L1 » deux.
 */
function poser(l: RunDuDepot[], r: RunDuDepot): void {
  const x = l.find((y) => memeRun(y, r));
  if (!x) {
    l.push({ ...r });
    return;
  }
  if (x.id === undefined && r.id !== undefined) x.id = r.id;
  if (x.machine === undefined && r.machine !== undefined) x.machine = r.machine;
  if (r.lots && !x.lots) [x.lot, x.lots] = [r.lot, r.lots]; // « L2 lancé à l'instant », puis le run qui porte L1, L2 et L3
}

/** Ajoute un run au projet, sauf s'il y est déjà (`poser`). */
export function ajouterRun(a: Ailleurs, projet: string, r: RunDuDepot): void {
  const l = a.get(projet) ?? [];
  poser(l, r);
  a.set(projet, l);
}

/** Les runs de `a` et de `b`, sans doublon (`poser`). */
export function unir(a: RunDuDepot[], b: RunDuDepot[]): RunDuDepot[] {
  const out: RunDuDepot[] = [];
  for (const r of [...a, ...b]) poser(out, r);
  return out;
}

/** « cadence run r1 (L1) vivant » : un run vivant du registre nommé dans la raison d'un dépôt plein. */
const runText = (run: { id: string; lot?: string; lots?: string[] }): string => `cadence run ${run.id}${run.lot ? ` (${lotsDits(run)})` : ''} vivant`;

/**
 * Ce qui tient le dépôt de `dir` entier : une tâche locale du lead, une livraison (verrou de cadence deliver), une publication ouverte ou un
 * banc (L956, `tenueDuDepot`), une porte ou un autre porteur que `cadence run` ; sinon ses cadence run vivants du registre local, qui ne
 * font que compter au plafond (L1096).
 */
export function repoHold(dir: string, env: NodeJS.ProcessEnv, now: Date, home: string): { reason: string } | { runs: RunDuDepot[] } {
  const root = gitRoot(dir) ?? resolve(dir);
  const local = localHolding(root);
  if (local) return { reason: `tâche locale ${localLotOf(local.wave)} en cours (pid ${local.pid})` };
  if (lockStatus(sharedStateDir(root))?.live) return { reason: 'livraison en cours (cadence deliver)' };
  // la publication avant sa porte : « tenu par la publication 2.0.21 (…, porte a1b2c3d) » dit pourquoi la porte tourne
  const tenue = tenueDuDepot(root, home, env, now);
  if (tenue) return { reason: tenueTexte(tenue) };
  const holder = repoHolders(root, false).find((h) => h.kind !== 'run');
  if (holder) return { reason: `tenu par ${holder.label} depuis ${holder.since.slice(11, 16)}` };
  return { runs: runsDuRegistre(root, home) };
}

/** Les cadence run vivants du registre local dans le dépôt de racine `root`. */
export const runsDuRegistre = (root: string, home: string): RunDuDepot[] =>
  runsOf(home, root).map((r) => ({ id: r.id, ...(r.lot ? { lot: r.lot } : {}), ...champLots(r), quoi: runText(r) }));

/** Le dépôt est plein quand ses runs atteignent le plafond ; la raison les nomme. Sous le plafond : null. */
export function pleinTexte(runs: RunDuDepot[], cap: number): string | null {
  if (runs.length < cap) return null;
  return `${runs.map((r) => r.quoi).join(', ')} (${cap} run${cap > 1 ? 's' : ''} au plus par dépôt)`;
}

/** Les runs d'un dépôt ouvert au tirage : leur lot, et ses fichiers déclarés (note « fichiers : ») quand il est au plan. */
export interface Parallel {
  running: { lot?: string; lots?: string[]; quoi: string; files: string[] | null; uses?: string[] }[];
}

/** Les runs d'un dépôt sous son plafond, avec les fichiers déclarés de leurs lots. */
export function parallelOf(runs: RunDuDepot[], plan: Plan): Parallel {
  const byId = new Map(plan.lots().map((l) => [l.id, l]));
  return {
    running: runs.map((r) => {
      const lots = lotsDuRun(r).flatMap((id) => byId.get(id) ?? []), uses = [...new Set(lots.flatMap((l) => l.uses ?? []))];
      const files = lots.flatMap((l) => lotFiles(l) ?? []); // L1346 : ceux de tous les lots portés ; aucun déclaré : null
      return { ...(r.lot ? { lot: r.lot } : {}), ...champLots(r), quoi: r.quoi, files: files.length ? files : null, ...(uses.length ? { uses } : {}) };
    }),
  };
}

/** Le run qui fait déjà tourner ce lot dans son dépôt, s'il y en a un : le lot n'est ni tiré ni repris. */
export const tourne = (lot: Pick<Lot, 'id'>, p: Parallel | undefined): Parallel['running'][number] | undefined => p?.running.find((r) => lotsDuRun(r).includes(lot.id));

/**
 * Revue L1096 (majeur 4) : un run du dépôt dont le lot n'est pas connu (`cadence run` sans `--lot`, une machine dont `etat` omet `lot`) sert
 * peut-être un lot en cours du plan : aucun lot en cours de ce dépôt n'est proposé à reprendre tant qu'il tourne (avant L1096, il tenait le dépôt).
 */
export const sansLot = (p: Parallel | undefined): Parallel['running'][number] | undefined => p?.running.find((r) => r.lot === undefined);

/**
 * Le lot peut-il partir à côté des runs du dépôt ? Non s'il y tourne déjà, si ses fichiers déclarés recoupent ceux d'un run qui déclare
 * les siens, ou (L1211) si le lot d'un run prend une de ses ressources `uses:`. Sans déclaration d'un côté ou de l'autre, oui (L1096 : avant,
 * il fallait des deux côtés une note « fichiers : », L892).
 */
export function fitsBeside(lot: Lot, p: Parallel): boolean {
  if (tourne(lot, p)) return false;
  const uses = lot.uses ?? [];
  if (p.running.some((r) => r.uses?.some((u) => uses.includes(u)))) return false;
  const files = lotFiles(lot);
  return files === null || p.running.every((r) => r.files === null || filesOverlap(files, r.files) === null);
}

/**
 * L1211 : les lots qui tournent hors du registre local (`ailleurs` : runs délégués, lots lancés par le moteur), rangés par dépôt (racine git)
 * pour `taken` : leurs ressources sont tenues. `dirDe` : le dossier du projet du tour, absent pour un projet inconnu (son run est sauté).
 */
export function enCoursParDepot(ailleurs: Ailleurs | undefined, dirDe: (projet: string) => string | undefined): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const [projet, runs] of ailleurs ?? []) {
    const dir = dirDe(projet);
    const lots = runs.flatMap((r) => lotsDuRun(r));
    if (dir === undefined || !lots.length) continue;
    const root = gitRoot(dir) ?? resolve(dir);
    out.set(root, new Set([...(out.get(root) ?? []), ...lots]));
  }
  return out;
}
