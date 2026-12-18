
import { join } from 'node:path';
import { type PorteConfig } from '../porte/porte-config.js';
import { RafError, type Lot } from '../plan/plan-types.js';
import { readYamlKey } from '../config/yaml-keys.js';

/** Une entrée de la liste `priority:` : le nom qu'elle range, et (L1117) si elle met en pause les projets qu'elle couvre (`- discotheque: pause`). */
export interface PriorityEntry {
  name: string;
  paused: boolean;
}

/** La valeur d'une entrée en pause : `- <projet>: pause`. */
export const PAUSE = 'pause';

/** Une entrée lue, ou null quand elle n'est ni un nom ni `<nom>: pause` (une seule clé : `{ a: pause, b: pause }` serait ambigu sur le rang). */
function entryOf(n: unknown): PriorityEntry | null {
  if (typeof n === 'string') return n.trim() ? { name: n.trim(), paused: false } : null;
  if (!n || typeof n !== 'object' || Array.isArray(n)) return null;
  const pairs = Object.entries(n as Record<string, unknown>);
  if (pairs.length !== 1) return null;
  const [name, value] = pairs[0]!;
  return name.trim() && value === PAUSE ? { name: name.trim(), paused: true } : null;
}

/**
 * Clé `priority:` du cadence.yaml du dossier de lancement (le dossier parent des projets), entrée par entrée ; absente : aucune priorité déclarée.
 * Une entrée est un nom de projet (`- cadence`), ou un nom mis en pause (`- discotheque: pause`, L1117) : le projet garde son rang, rien n'y est tiré.
 * Toute autre forme (valeur autre que `pause`, faute de frappe comprise) refuse la liste entière : une pause mal écrite ne doit pas tirer en silence.
 */
export function readPriorityEntries(launchDir: string): PriorityEntry[] {
  const file = join(launchDir, 'cadence.yaml');
  return priorityEntriesOf(readYamlKey(file, 'priority'), file);
}

/** Les entrées de la valeur `p` de la clé `priority:` de `file` (voir `readPriorityEntries`) ; absente : aucune. */
export function priorityEntriesOf(p: unknown, file: string): PriorityEntry[] {
  if (p == null) return [];
  const entries = Array.isArray(p) ? p.map(entryOf) : [];
  if (!entries.length || entries.some((e) => e === null)) {
    throw new RafError(`${file} : priority doit être une liste de noms de projets (« - projet », ou « - projet: ${PAUSE} » pour le mettre en pause)`);
  }
  return entries as PriorityEntry[];
}

/** Clé `priority:` du cadence.yaml du dossier de lancement : les noms, dans l'ordre (une entrée en pause donne son nom). */
export function readPriority(launchDir: string): string[] {
  return readPriorityEntries(launchDir).map((e) => e.name);
}

/** L'indice de l'entrée qui range un projet : son nom, ou un nom suivi de « - » (`maritime` couvre `maritime-atlas`) ; la première qui le couvre. */
const coveringIndex = (project: string, priority: string[]): number => priority.findIndex((n) => project === n || project.startsWith(`${n}-`));

/** Rang d'un projet dans la priorité : son nom, ou un nom suivi de « - » (`maritime` couvre `maritime-atlas`) ; les autres passent après tous les déclarés. */
export function priorityRank(project: string, priority: string[]): number {
  const i = coveringIndex(project, priority);
  return i < 0 ? priority.length : i;
}

/**
 * L1117 : le projet est-il en pause ? Son entrée à lui (son nom exact) le dit ; sans elle, il l'est dès qu'un nom qui le couvre (`- maritime: pause`
 * couvre `maritime-atlas`) est en pause. Deux entrées à son nom : en pause si l'une l'est (deux écritures ne le relancent jamais en silence).
 * Un projet que la liste ne nomme pas n'est jamais en pause. `cadence lead pause|reprendre` écrit l'entrée à son nom.
 */
export function isPaused(project: string, entries: PriorityEntry[]): boolean {
  const exact = entries.filter((e) => e.name === project);
  if (exact.length) return exact.some((e) => e.paused);
  return entries.some((e) => e.paused && project.startsWith(`${e.name}-`));
}

/** Un lot « à décider » (« à décider avec Sylvain », « (à décider) » ; titre ou note) attend une décision humaine : jamais tiré. */
export function decisionPending(lot: Pick<Lot, 'title' | 'notes'>): boolean {
  return /à décider/i.test([lot.title, ...lot.notes.map((n) => n.text)].join('\n'));
}

/** Un lot marqué « non tirable » (titre ou note) n'est jamais tiré par `--continue` ; il reste lançable à la main. */
function nonDrawable(lot: Pick<Lot, 'title' | 'notes'>): boolean {
  return /non tirable/i.test([lot.title, ...lot.notes.map((n) => n.text)].join('\n'));
}

/** Pourquoi le réglage `porte.continue` du projet (et le marqueur « non tirable ») écarte ce lot du tirage, ou null quand il reste tirable. */
export function drawFilter(lot: Pick<Lot, 'id' | 'title' | 'notes' | 'estimate'>, setting: PorteConfig['continue']): string | null {
  if (setting?.exclude?.includes(lot.id)) return 'listé dans continue.exclude';
  if (nonDrawable(lot)) return 'marqué « non tirable »';
  if (setting?.maxEstimate !== undefined && lot.estimate !== undefined && lot.estimate > setting.maxEstimate) return `estimate ${lot.estimate} > continue.maxEstimate ${setting.maxEstimate}`;
  return null;
}

/**
 * L1118 : la clé `pause:` du cadence.yaml du dossier, les projets mis en pause par leur nom (celui de `lead tour`, ou le nom de leur dossier).
 * Absente : aucun. Une liste vide est permise (tous relancés). Autre chose qu'une liste de noms est refusé, en nommant le fichier.
 */
export function readPauseNames(parent: string): string[] {
  const file = join(parent, 'cadence.yaml');
  const p = readYamlKey(file, 'pause');
  if (p == null) return [];
  if (!Array.isArray(p) || p.some((n) => typeof n !== 'string' || !n.trim())) throw new RafError(`${file} : pause doit être une liste de noms de projets`);
  return p.map((n: string) => n.trim());
}

/**
 * L1118 : `pause:` nomme-t-il le projet ? Exactement : son nom du tour (`groupe/shop`) ou le nom de son dossier (`shop`, qui met donc en pause tous
 * les projets de ce nom). Jamais par préfixe, à la différence de priority: : `shop` ne met pas `shop-web` en pause.
 */
export const nommeParPause = (name: string, noms: string[]): boolean => noms.some((n) => n === name || n === name.split('/').at(-1));

/**
 * L1117 : les pauses du dossier lues à l'instant — les entrées `- projet: pause` de `priority:` et (L1118) les noms de `pause:` —, ou pourquoi
 * elles ne se lisent pas (le tirage ne tire alors rien : une pause y est peut-être écrite).
 */
export type Pauses = { entries: PriorityEntry[]; noms: string[] } | { erreur: string };

/** Relit `priority:` et `pause:` du dossier `parent` ; jamais gardées d'un tirage à l'autre (une pause posée pendant un passage compte au lancement suivant). */
export function lirePauses(parent: string): Pauses {
  try {
    return { entries: readPriorityEntries(parent), noms: readPauseNames(parent) };
  } catch (e) {
    return { erreur: (e instanceof Error ? e.message : String(e)).split('\n')[0]! };
  }
}

/**
 * Le projet du tour (nommé par son chemin depuis le dossier : `g1/app`) est-il en pause ? `priority:` le nomme par son dossier, comme pour le
 * rang ; `pause:` par son nom du tour ou celui de son dossier. Les deux formes mettent en pause, l'une ne lève jamais l'autre.
 * Pauses illisibles : oui, pour tous (rien n'est lancé tant qu'on ne sait pas).
 */
export function projetEnPause(project: string, pauses: Pauses): boolean {
  return 'erreur' in pauses || isPaused(project.split('/').at(-1)!, pauses.entries) || nommeParPause(project, pauses.noms);
}

/** La raison d'une correction qui attend parce que les pauses ne se lisent pas : ni une pause (le projet n'en a peut-être pas), ni un tirage. */
export const pausesIllisiblesRaison = (erreur: string): string => `priority: ou pause: illisible, pauses inconnues : rien n'est lancé tant qu'elles ne se lisent pas (${erreur})`;

/** Pourquoi un projet du tour attend à cause des pauses : `PAUSE_RAISON`, la raison des pauses illisibles, ou null quand rien ne le retient. */
export function raisonPause(project: string, pauses: Pauses): string | null {
  if ('erreur' in pauses) return pausesIllisiblesRaison(pauses.erreur);
  return projetEnPause(project, pauses) ? PAUSE_RAISON : null;
}

/** La raison d'un projet sauté parce qu'il est en pause, la même pour cadence suivant et le moteur (lot ou correction). */
export const PAUSE_RAISON = 'en pause (priority: ou pause: du cadence.yaml du dossier)';
