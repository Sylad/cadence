export interface SpecDuLot { fiche: string; prete: boolean; maquettes: string[] }
export function garderSpec(repo: string, o: { lot: string | undefined; lots?: string[]; raison: string | undefined; env: Record<string, string | undefined>; dossier: string; out: (l: string) => void;
  sansIntegration?: boolean; avantNote: () => void }): void;
export function consigneSpec(specs: SpecDuLot[]): string;
export function specsDuLot(repo: string, lot: string): SpecDuLot[];
