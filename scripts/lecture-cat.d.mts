type Appel = { id?: string; name: string; input: Record<string, unknown>; cwd?: string };
export { avecFigures } from './figures.mjs';
export function catSeul(cmd: unknown, cwd?: string): string | null;
export function estCat(a: Appel | undefined): boolean;
export function sorties(ligne: string, ids: Set<string | undefined>): { id: string; texte: string }[];
export function sortiesCat(lignes: string[], appels: Appel[]): Map<string | undefined, string>;
export function readDuCat(a: Appel, textes: Map<string | undefined, string>): Appel | null;
export function commeRead<A extends Appel>(lignes: string[], appels: A[]): (A | Appel)[];
export function suiviCats(): { ligne(l: string, appels: Appel[]): void; commeRead(): Appel[] };
