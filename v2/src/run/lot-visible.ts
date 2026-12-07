// Ce que cadence run ajoute pour un lot visible du plan : l'entrée Nouveautés demandée au brief et notée à la fin (L794), et, pour un lot qui ajoute un
// écran (`screen: page`), sa maquette validée par l'humain avant tout code (L875) : consigne au brief, garde après chaque session, réponse notée.
// Les règles vivent dans scripts/nouveautes-du-run.mjs et scripts/maquette-du-run.mjs ; ici, seulement ce qu'elles lisent et écrivent de l'état du run.
import { existsSync } from 'node:fs';
import { consigneNouveautes, entreesQuiCitent } from '../../../scripts/nouveautes-du-run.mjs';
import { apresReponse, apresSession, consigneMaquette, lotEcranNeuf, maquetteDemandee, type Maquette } from '../../../scripts/maquette-du-run.mjs';

export type { Maquette };
/** Ce que ce module lit et écrit de l'état du run (Etat, run.ts). */
interface EtatLot { id: string; worktree: string; lot?: string; lot_visible?: boolean; nouveautes?: { entrees: string[] | null; manquante: boolean };
  maquette?: Maquette; etat: string; detail: string }

/** Les entrées Nouveautés qui citent le lot visible, lues au commit du run ; « manquante » ne bloque pas l'intégration, la fin du run le dit. */
export function noterNouveautes(e: EtatLot): void {
  if (!e.lot_visible || !e.lot || !existsSync(e.worktree)) return;
  const entrees = entreesQuiCitent(e.worktree, e.lot);
  e.nouveautes = { entrees, manquante: entrees?.length === 0 };
}

/**
 * Les paragraphes du brief pour un lot visible : la maquette d'abord quand il ajoute un écran (sauf pour le bras témoin ; l'étape est alors posée
 * dans l'état), puis l'entrée Nouveautés. `regenere` : le projet déclare run.regenerate (lu seulement pour un lot visible).
 */
export function consignesLotVisible(e: EtatLot, o: { sansMaquette?: boolean; maintenant?: () => Date; regenere: () => boolean }): string {
  if (!e.lot || !e.lot_visible) return '';
  const quand = (o.maintenant ?? (() => new Date()))();
  if (!o.sansMaquette && lotEcranNeuf(e.worktree, e.lot)) e.maquette = maquetteDemandee(e.worktree, quand);
  return `${e.maquette ? consigneMaquette(e.lot, e.maquette.dossier) : ''}${consigneNouveautes(e.lot, { maintenant: quand, regenere: o.regenere() })}`;
}

/** Après une session : la maquette d'un écran neuf est-elle soumise à l'humain ? Sinon le run passe en attente (vrai), sans porte ni intégration. */
export function arretMaquette(e: EtatLot, out: (l: string) => void): boolean {
  const m = apresSession(e.maquette, existsSync(`${e.worktree}.question.md`), { id: e.id });
  e.maquette = m.maquette;
  if (m.ligne) out(m.ligne);
  if (m.arret) { e.etat = 'attente'; e.detail = m.arret; }
  return m.arret !== undefined;
}

/** La réponse de l'humain à une maquette soumise franchit l'étape (validation ou corrections, que la session lit). */
export function reponseMaquette(e: EtatLot): void {
  if (e.maquette) e.maquette = apresReponse(e.maquette);
}
