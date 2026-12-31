import type { Mesure, Ref } from './qualite.mjs';
/** La base du lot fusionnée clé par clé avec celle de main (fichier non touché : valeur de main ; touché : la sienne, au plus celle de main). */
export function fusionnerBases(lot: Mesure, main: Mesure, touche: (chemin: string) => boolean): Mesure;
/** Réécrit qualite-baseline.json par fusionnerBases contre la base du départ (`ref`) ; mesure les seules longueurs des fichiers touchés, pour dire leur hausse. */
export function fusionner(racine: string, ref: Ref | null): { code: number; texte: string };
