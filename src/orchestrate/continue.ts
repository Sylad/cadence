import { existsSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { planLoader, type OrchestrateConfig } from '../config.js';
import { gitRoot } from '../git.js';
import { isProject } from '../lead.js';
import { RafError, type Lot } from '../plan.js';
import { readYamlKey } from '../yaml-keys.js';
import { type LotState } from './state.js';

/** `--until 18:00` : l'heure d'aujourd'hui (date de `now`) à partir de laquelle la vague ne tire plus de lot. */
export function parseUntil(text: string, now: Date): Date {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new RafError(`--until invalide : ${text} (HH:MM, ex. 18:00)`);
  const at = new Date(now);
  at.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (at.getTime() <= now.getTime()) throw new RafError(`--until ${text} : heure déjà passée aujourd'hui`);
  return at;
}

/** `--priority cadence,maritime` : noms de projets, du plus prioritaire au moins prioritaire. */
export function parsePriority(text: string): string[] {
  const names = text.split(',').map((n) => n.trim()).filter(Boolean);
  if (names.length === 0) throw new RafError(`--priority invalide : ${text} (noms de projets séparés par des virgules)`);
  return names;
}

/** Clé `priority:` du cadence.yaml du dossier de lancement (le dossier parent des projets) ; absente : aucune priorité déclarée. */
export function readPriority(launchDir: string): string[] {
  const file = join(launchDir, 'cadence.yaml');
  const p = readYamlKey(file, 'priority');
  if (p == null) return [];
  if (!Array.isArray(p) || p.length === 0 || p.some((n) => typeof n !== 'string' || !n.trim())) throw new RafError(`${file} : priority doit être une liste de noms de projets`);
  return p.map((n: string) => n.trim());
}

/** Rang d'un projet dans la priorité : son nom, ou un nom suivi de « - » (`maritime` couvre `maritime-atlas`) ; les autres passent après tous les déclarés. */
export function priorityRank(project: string, priority: string[]): number {
  const i = priority.findIndex((n) => project === n || project.startsWith(`${n}-`));
  return i < 0 ? priority.length : i;
}

/** Un lot « à décider » (« à décider avec Sylvain », « (à décider) » ; titre ou note) attend une décision humaine : jamais tiré. */
export function decisionPending(lot: Pick<Lot, 'title' | 'notes'>): boolean {
  return /à décider/i.test([lot.title, ...lot.notes.map((n) => n.text)].join('\n'));
}

/** Un lot marqué « non tirable » (titre ou note) n'est jamais tiré par `--continue` (L390) ; il reste lançable à la main. */
export function nonDrawable(lot: Pick<Lot, 'title' | 'notes'>): boolean {
  return /non tirable/i.test([lot.title, ...lot.notes.map((n) => n.text)].join('\n'));
}

/** Pourquoi le réglage `orchestrate.continue` du projet (et le marqueur « non tirable ») écarte ce lot du tirage, ou null quand il reste tirable (L390). */
export function drawFilter(lot: Pick<Lot, 'id' | 'title' | 'notes' | 'estimate'>, setting: OrchestrateConfig['continue']): string | null {
  if (setting?.exclude?.includes(lot.id)) return 'listé dans continue.exclude';
  if (nonDrawable(lot)) return 'marqué « non tirable »';
  if (setting?.maxEstimate !== undefined && lot.estimate !== undefined && lot.estimate > setting.maxEstimate) return `estimate ${lot.estimate} > continue.maxEstimate ${setting.maxEstimate}`;
  return null;
}

export interface Candidate {
  project: string;
  dir: string;
  lot: Lot;
}

/** Une clé de la file : `projet:lot`, le projet pouvant être un chemin depuis le dossier de lancement (`groupe/gamma:L1`) ; ni `@modèle` ni espace. */
export const QUEUE_KEY = /^([\w.-]+(?:\/[\w.-]+)*):([\w.-][\w./-]*)$/;

/** Le lot qu'une clé de la file nomme depuis le dossier de lancement, ou pourquoi il est introuvable (projet ou dossier disparu, lot supprimé, plan illisible : R15). */
export function resolveQueueLot(launch: string, key: string): { project: string; dir: string; lot: Lot; lots: Lot[] } | { cause: 'introuvable' | 'plan illisible' } {
  const m = QUEUE_KEY.exec(key);
  if (!m) return { cause: 'introuvable' };
  const dir = resolve(launch, m[1]);
  const inside = relative(launch, dir);
  if (inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside)) return { cause: 'introuvable' };
  if (!existsSync(dir) || !isProject(dir)) return { cause: 'introuvable' };
  let lots: Lot[];
  try {
    lots = planLoader(gitRoot(dir) ?? dir)().lots();
  } catch {
    return { cause: 'plan illisible' };
  }
  const lot = lots.find((l) => l.id === m[2]);
  return lot ? { project: basename(dir), dir, lot, lots } : { cause: 'introuvable' };
}

/** Un lot de la file mûr pour le tirage (`candidate`), ou la cause qui le fait sauter (`title` : son titre quand le lot existe). */
export type QueueVerdict = { candidate: Candidate; title: string } | { cause: string; title?: string };

export interface StopFacts {
  now: Date;
  until?: Date;
  quotaHit: boolean;
  /** Lots de la vague qui attendent une réponse. */
  questions: number;
  /** Lots rendus ou en échec de suite, depuis le dernier lot prêt. */
  streak: number;
  /** Vague interrompue (incident, signal). */
  interrupted: boolean;
  /** `--stop-after-current` demandé (L79) : même quand tous les lots ont fini, rien ne doit être tiré. */
  stopRequested?: boolean;
  remaining: number;
}

/** Lots rendus ou en échec de suite, en comptant depuis le dernier lot de la vague. */
export function handedBackStreak(all: LotState[]): number {
  let n = 0;
  for (const l of [...all].reverse()) {
    if (l.status === 'handed-back' || l.status === 'failed') n++;
    else break;
  }
  return n;
}
