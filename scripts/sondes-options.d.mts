// Déclaration de scripts/sondes-options.mjs pour les tests TypeScript.
import type { Options } from './sondes-interaction.mjs';

export const DEFAUTS: Readonly<Options>;
export function lireOptions(argv: string[]): Options & { url: string };
export function optionsBarres(barres: boolean): { ignoreDefaultArgs?: string[] };
export function libelleBarres(barres: boolean | undefined): string;
