export const FORMAT_KEYS: string[];
export const PLAN_KEYS: string[];
export function planEnLectureSeule(dossier: string): boolean;
export function runsIntegres(runs: { etat: string }[]): number;
export function escaladeLectureSeule(lot: string, runs: { etat: string }[], passeFable: number): string | null;
