import { isSeq, type Document, type YAMLMap } from 'yaml';
import type { Day } from '../dates.js';
import { DEFAULT_ESTIMATE } from './plan-read.js';
import { invalidResource, RafError, RESOURCE_NAME, type Screen } from './plan-types.js';

/** Les noms de ressources de `--uses` ou de `raf uses` : chacun valide (`RafError` sinon), sans doublon, dans l'ordre donné. */
export function cleanUses(names: string[]): string[] {
  for (const n of names) if (!RESOURCE_NAME.test(n)) throw new RafError(invalidResource(n));
  return [...new Set(names)];
}

// les drapeaux vrais, chacun à `true` : les absents et les faux ne s'écrivent pas
const trueFlags = (flags: Record<string, boolean | undefined>): Record<string, true> =>
  Object.fromEntries(Object.entries(flags).filter(([, on]) => on).map(([k]) => [k, true]));

interface NewLot {
  id: string;
  title: string;
  created: Day;
  /** La note publique déjà nettoyée (`cleanPublic`). */
  pub?: string;
  extras: Record<string, string>;
  /** Le refus propre à la commande : tout le reste est jugé, et le lot n'est pas encore dans le plan (gardé en mémoire par un jeu à blanc). */
  avantPose?: () => void;
  under?: string;
  estimate?: number;
  quickwin?: boolean;
  visible?: boolean;
  screen?: Screen;
  spec?: boolean;
  local?: boolean;
  maquette?: boolean;
  every?: number;
  after?: string[];
  uses?: string[];
}

/** Le nœud YAML d'un lot ajouté par `raf add`, ses clés dans l'ordre du plan ; les options sont déjà contrôlées, sauf les noms de `uses`. */
export function newLotNode(doc: Document, lot: NewLot): YAMLMap {
  const entry: Record<string, unknown> = { id: lot.id, title: lot.title };
  if (lot.under !== undefined) entry.parent = lot.under;
  if (lot.pub !== undefined) entry.public = lot.pub;
  Object.assign(entry, { status: 'todo', estimate: lot.estimate ?? DEFAULT_ESTIMATE }, trueFlags({ quickwin: lot.quickwin, visible: lot.visible }));
  if (lot.screen) entry.screen = lot.screen;
  Object.assign(entry, trueFlags({ spec: lot.spec, local: lot.local, maquette: lot.maquette }));
  if (lot.every !== undefined) entry.every = lot.every;
  if (lot.after?.length) entry.after = lot.after;
  if (lot.uses?.length) entry.uses = cleanUses(lot.uses);
  Object.assign(entry, lot.extras);
  entry.created = lot.created;
  const node = doc.createNode(entry) as YAMLMap;
  for (const key of ['after', 'uses']) {
    const seq = node.get(key);
    if (isSeq(seq)) seq.flow = true;
  }
  lot.avantPose?.();
  return node;
}
