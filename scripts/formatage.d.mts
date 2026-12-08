import type { Mesure, OutilAnalyse } from './analyse.mjs';
/** Les lecteurs des formateurs en vérification : (sortie, racine, dossier, code, stderr) → `fichier|format`, `fichier|syntax-error`. */
export const LECTEURS_FORMAT: Record<string, (texte: string, racine: string, dir: string, code: number | null, err?: string) => Mesure>;
export const DIRECTIVES_FORMAT: Record<string, [{ test(fichier: string): boolean }, Record<string, RegExp>, ((racine: string, dir: string) => Set<string>)?]>;
export function estFormateur(outil: OutilAnalyse): boolean;
/** Un formateur détecté à la racine : sa techno, le fichier qui l'a fait détecter, l'outil joué par le cliquet. */
export interface Formateur { techno: string; source: string; outil: OutilAnalyse }
export function detecterFormateurs(lire: (chemin: string) => string | null): Formateur[];
export function avecFormateurs(declares: OutilAnalyse[], lire: (chemin: string) => string | null): OutilAnalyse[];
export const AUCUN_FORMATEUR: string;
/** Vrai pour un formateur détecté à la racine (pas déclaré sous analyse:) : sa base se gèle au premier passage. */
export function estDetecte(outil: OutilAnalyse): boolean;
/** La commande de Prettier, qui exclut les chemins que git ignore (Prettier 2 ne lit pas .gitignore). */
export const COMMANDE_PRETTIER: string;
