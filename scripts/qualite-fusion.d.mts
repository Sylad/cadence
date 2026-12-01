import type { Mesure, Ref } from './qualite.mjs';
/** L977 : la base du lot fusionnée clé par clé avec celle de main (fichier non touché : valeur de main ; touché : la sienne, au plus celle de main). */
export function fusionnerBases(lot: Mesure, main: Mesure, touche: (chemin: string) => boolean): Mesure;
/** L977 : réécrit qualite-baseline.json par fusionnerBases contre la base du départ (`ref`), sans mesurer. */
export function fusionner(racine: string, ref: Ref | null): { code: number; texte: string };
