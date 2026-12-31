// Ce que cadence run ajoute pour un lot visible du plan : l'entrée Nouveautés demandée au brief et notée à la fin (L794), et, pour un lot qui ajoute un
// écran (`screen: page`), sa maquette validée par l'humain avant tout code (L875) : consigne au brief, garde après chaque session, réponse notée.
// Les règles vivent dans scripts/nouveautes-du-run.mjs, maquette-du-run.mjs et maquette-validee.mjs ; ici, ce qu'elles lisent et écrivent de l'état.
import { existsSync } from 'node:fs';
import { lotsDuRun } from '../../../scripts/fournee-run.mjs';
import { consigneNouveautes, entreesQuiCitent, lotVisible } from '../../../scripts/nouveautes-du-run.mjs';
import { apresReponse, apresSession, etapeMaquette, type Maquette } from '../../../scripts/maquette-du-run.mjs';
import { consigneSpec, horsSpec, specsDuLot } from '../../../scripts/garde-spec.mjs'; // L1327
import { noterEcran, poserEtape } from '../../../scripts/maquette-validee.mjs';

export type { Maquette };
type Dire = (l: string) => void;
/** Ce que ce module lit et écrit de l'état du run (Etat, run.ts). */
interface EtatLot { id: string; repo: string; worktree: string; lot?: string; lots?: string[]; lot_visible?: boolean; nouveautes?: { entrees: string[] | null; manquante: boolean };
  maquette?: Maquette; ecrans?: string[]; hors_spec?: boolean; fichier: string; cible: string; etat: string; detail: string }

/** Ce que les commits de la session ont fait, noté avant que la cible les contienne : écrans, et code de l'écran neuf (L1150, L1342), autre chose que la spec (L1327). */
function noterSession(e: EtatLot): void { noterEcran(e); if (e.lot) e.hors_spec = horsSpec(e.worktree, e.cible, 'HEAD') ?? e.hors_spec; }

/** Les entrées Nouveautés qui citent le lot visible, lues au commit du run ; « manquante » ne bloque pas l'intégration, la fin du run le dit. */
export function noterNouveautes(e: EtatLot): void {
  if (!e.lot_visible || !e.lot || !existsSync(e.worktree)) return;
  noterSession(e); const entrees = entreesQuiCitent(e.worktree, e.lot); // L1342 : une session finie en erreur n'est pas passée par arretMaquette
  e.nouveautes = { entrees, manquante: entrees?.length === 0 };
}

/**
 * Les paragraphes du brief pour un lot visible : la maquette d'abord quand il ajoute un écran (sauf pour le bras témoin ; l'étape est alors posée
 * dans l'état), puis l'entrée Nouveautés. Le plan se lit dans l'arbre principal (`e.repo`), commité ou non, comme tout lecteur du plan du run (L1291). En tête, la spec prête de chaque lot du run (L1327). `regenere` : le projet déclare run.regenerate (lu seulement pour un lot visible).
 */
export function consignesLotVisible(e: EtatLot, o: { sansMaquette?: boolean; maintenant?: () => Date; regenere: () => boolean; out: Dire }): string {
  const quand = (o.maintenant ?? (() => new Date()))(), autres = lotsDuRun(e).slice(1).filter((l) => lotVisible(e.repo, l)); // L1346 : ceux de --avec
  const sansEtape = autres.filter((l) => etapeMaquette(e.repo, l, o.sansMaquette));
  if (sansEtape.length) o.out(`⚠ ${sansEtape.join(', ')} : écran neuf porté par --avec, l'étape maquette (L875) ne suit que le lot de --lot : à lancer comme porteur pour l'avoir`);
  const entrees = autres.map((l) => consigneNouveautes(l, { maintenant: quand, regenere: o.regenere() })).join('');
  const specs = lotsDuRun(e).map((l) => specsDuLot(e.worktree, l)); // L1327 : le porteur en premier
  const spec = consigneSpec(specs.flat());
  if (!e.lot || !e.lot_visible) return `${spec}${entrees}`;
  const ecran = etapeMaquette(e.repo, e.lot, o.sansMaquette) ? poserEtape(e, e.lot, quand, o.out, specs[0]!.flatMap((s) => s.maquettes)) : '';
  return `${spec}${ecran}${consigneNouveautes(e.lot, { maintenant: quand, regenere: o.regenere() })}${entrees}`;
}

/** Après une session : la maquette d'un écran neuf est-elle soumise à l'humain ? Sinon le run passe en attente (vrai), sans porte ni intégration. */
export function arretMaquette(e: EtatLot, out: Dire): boolean {
  noterSession(e); // L1150, L1342 : avant que la cible contienne les commits de ce run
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
