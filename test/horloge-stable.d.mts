import type { suivreHorloge, VeilleHorloge } from '../scripts/horloge-machine.mjs';
export const VEILLE_STABLE: VeilleHorloge;
export function suivreStable(vraie: typeof suivreHorloge): typeof suivreHorloge;
export function moduleStable(vrai: string, stable: string): string;
