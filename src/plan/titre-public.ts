// Le titre public réclamé à la pose d'un lot visible (L1390). Le 01-01, la livraison d'une application a été refusée pour quatre titres publics oubliés :
// `raf add --visible` n'en disait rien, et l'oubli ne se voyait qu'à la porte de livraison.
import { type Entry, reusedNewsTitle } from '../news/news.js';
import { shellQuote } from '../deliver/deliver-tete.js';
import { optionEcrite } from './arguments-raf.js';
import type { Lot } from './plan-types.js';

/** Les options d'une commande telles que `parseArgs` les rend. */
type Options = Readonly<Record<string, unknown>>;

const A_ECRIRE = '--public "titre public"';
/** Lots cités dans le refus, les derniers du plan. */
const CITES = 3;

/**
 * Ce que dit un plan où un lot visible demande un titre public : au moins un lot visible, non abandonné, en porte un (archives comprises). Null quand
 * aucun n'en a : le projet ne s'en sert pas, rien n'est réclamé. Un seul suffit : « tous » se désarmerait au premier oubli.
 */
export function usageDuPlan(lots: readonly Lot[]): string | null {
  const titres = lots.filter((l) => l.visible && l.public && l.status !== 'dropped').map((l) => l.id);
  if (titres.length === 0) return null;
  const autres = titres.length - CITES;
  return `un lot visible de ce plan a son titre public (${titres.slice(-CITES).join(', ')}${autres > 0 ? ` et ${autres} de plus` : ''})`;
}

/** Les options tapées, réécrites pour le shell. */
const optionsEcrites = (values: Options): string[] => Object.entries(values).flatMap(([nom, v]) => {
  if (v === true) return [`--${nom}`];
  return (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string').map((x) => optionEcrite(nom, x));
});

/** Les options tapées, avec le plan que `RAF_FILE` nomme : la commande conseillée se colle aussi là où la variable n'était posée que pour une commande. */
export function avecPlanNomme<T extends { file?: string }>(values: T, env: { RAF_FILE?: string }): T {
  return values.file === undefined && env.RAF_FILE !== undefined ? { ...values, file: env.RAF_FILE } : values;
}

/** Un lot devenu visible sans titre public, accepté à la mise en attente : la ligne qui le dit, avec la commande sur le même plan. */
export function oubliAccepte(id: string, { file, config }: Options): string {
  const ou = optionsEcrites({ file, config }).map((o) => ` ${o}`).join('');
  return `⚠ ${id} est visible sans titre public, accepté à la mise en attente — raf public ${id} "titre public"${ou}`;
}

/** `raf add --visible` sans `--public` : le refus et la commande à coller, qui reprend tout ce qui a été tapé ; null quand rien n'est à réclamer. */
export function refusAjoutSansTitre(lots: readonly Lot[], titre: string, values: Options): string | null {
  const usage = values.visible && values.public === undefined ? usageDuPlan(lots) : null;
  if (!usage) return null;
  const options = [...optionsEcrites(values), A_ECRIRE];
  const mots = titre.startsWith('-') ? [...options, '--', shellQuote(titre)] : [shellQuote(titre), ...options];
  return `raf add --visible : titre public absent, ${usage} ; le lot n'est pas ajouté — usage : raf add ${mots.join(' ')}`;
}

/**
 * `raf visible <id> on` d'un lot sans titre public : le refus et les deux commandes à coller, ou null. Passent : un lot déjà visible (rien ne change),
 * abandonné, ou terminé et cité par une Nouveauté, dont le site reprend le titre — les exceptions de `raf check` (missingPublicTitles).
 */
export function refusVisibleSansTitre(lots: readonly Lot[], id: string, entries: () => Entry[], values: Options): string | null {
  const lot = lots.find((l) => l.id === id);
  if (!lot || lot.visible || lot.public || lot.status === 'dropped') return null;
  const usage = usageDuPlan(lots);
  // Les Nouveautés ne sont lues que pour un lot terminé, le seul dont le site reprend leur titre.
  if (!usage || (lot.status === 'done' && reusedNewsTitle({ ...lot, visible: true }, entries()) !== null)) return null;
  const options = optionsEcrites(values).map((o) => ` ${o}`).join('');
  return `raf visible : ${id} n'a pas de titre public, ${usage} ; rien n'est changé — usage : raf public ${id} "titre public"${options} && raf visible ${id} on${options}`;
}
