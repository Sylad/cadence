/** L1389 : la copie de cadence qu'un processus vivant a chargée (scripts/copies-tenues.mjs). */
export function noterTenues(o: { root: string; releases: string; ancienne: string; nouvelle: string; servieDepuis: number; apres?: boolean }): void;
export function copiesTenues(root: string): Set<string>;
export function servieLe(marqueur: string): number;
