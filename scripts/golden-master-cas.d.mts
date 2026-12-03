export interface CasGolden {
  nom: string;
  outil: 'cadence' | 'raf';
  args: string[];
  dans?: 'dossier';
  avant?: (dir: string, git: (...args: string[]) => string) => void;
}
export function commandesDocumentees(depot?: string): string[];
export const COMMANDES_DOCUMENTEES: string[];
export const CITATIONS_HORS_COMMANDE: string[];
export const CAS: CasGolden[];
export function preparerFixture(outils: { dir: string; paquet: string; git: (...a: string[]) => string; raf: (...a: string[]) => Buffer }): void;
