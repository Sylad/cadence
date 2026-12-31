export interface SpecDuLot { fiche: string; prete: boolean; maquettes: string[] }
export function garderSpec(repo: string, o: { lot: string | undefined; lots?: string[]; raison: string | undefined; env: Record<string, string | undefined>; dossier: string; out: (l: string) => void;
  sansIntegration?: boolean; cwd?: string }): (() => void) | undefined;
export function horsSpec(cwd: string, depuis: string, ref: string): boolean | null;
export function consigneSpec(specs: SpecDuLot[]): string;
export function specsDuLot(repo: string, lot: string): SpecDuLot[];
