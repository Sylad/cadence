
import { join } from 'node:path';
import { type PorteConfig } from '../porte/porte-config.js';
import { RafError, type Lot } from '../plan/plan-types.js';
import { readYamlKey } from '../config/yaml-keys.js';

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

/**
 * Pourquoi un lot marqué « non tirable » n'est jamais tiré (il reste lançable à la main), ou null : le champ `drawable: false`, ou une note qui COMMENCE
 * par le marqueur (« non tirable (date) : … »). L1097 : cherché partout, il écartait un lot dont le titre ou une note citait celui d'un autre.
 */
function nonDrawable(lot: Pick<Lot, 'notes' | 'drawable'>): string | null {
  if (lot.drawable === false) return 'marqué drawable: false';
  return lot.notes.some((n) => /^\s*non tirable(?!\p{L})/iu.test(n.text)) ? 'marqué « non tirable »' : null;
}

/** Pourquoi le réglage `porte.continue` du projet (et le marqueur « non tirable ») écarte ce lot du tirage, ou null quand il reste tirable. */
export function drawFilter(lot: Pick<Lot, 'id' | 'notes' | 'estimate' | 'drawable'>, setting: PorteConfig['continue']): string | null {
  if (setting?.exclude?.includes(lot.id)) return 'listé dans continue.exclude';
  const marque = nonDrawable(lot);
  if (marque) return marque;
  if (setting?.maxEstimate !== undefined && lot.estimate !== undefined && lot.estimate > setting.maxEstimate) return `estimate ${lot.estimate} > continue.maxEstimate ${setting.maxEstimate}`;
  return null;
}
