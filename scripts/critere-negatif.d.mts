export interface Paire {
  lot: string;
  fini: string;
  suite: string;
}
export interface Classe {
  echappe: boolean;
  negatif: boolean;
  pourquoi?: string;
}
export interface Mesure {
  paires: number;
  aClasser: string[];
  echappes: string[];
  pris: string[];
  part: number | null;
}
export function candidats(lots: Record<string, unknown>[]): Paire[];
export function mesurer(paires: Paire[], classement: Record<string, Classe>, since?: string): Mesure;
export function rendre(m: Mesure): string;
export function main(argv: string[], cwd?: string): string;
