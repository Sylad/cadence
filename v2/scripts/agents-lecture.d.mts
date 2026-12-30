/** L1125 : bras du banc dont les agents de lecture sont forcés sur Haiku, leur relevé et la décision (agents-lecture.mjs). */
export const LECTEURS: Readonly<{ Explore: 'haiku'; 'web-fetch': 'haiku'; recherche: 'haiku' }>;
export const CONSIGNE_RECHERCHE: string;
export function defAgentsLecture(nom: string, y: object): { agents_lecture?: true };
export function consigneRecherche(d: { agents_lecture?: boolean }): string;
export function argsLecture(d: { agents_lecture?: boolean }): string[];
export function reglagesLecture(d: { agents_lecture?: boolean; settings?: string }, hooks: string): Record<string, unknown>;
export interface ReleveAgents { forces?: Record<string, string>; vus: Record<string, Record<string, number>> }
export function releveAgents(d: { agents_lecture?: boolean }): ReleveAgents;
export function compterAgents(releve: ReleveAgents, stdout: string): void;
export function lignesAgentsLecture(r: object, ref: string, cand: string): string[];
export const CRITERES: Readonly<{ regressions: 'régressions'; sorties: 'sorties attendues vérifiées' }>;
/** Par critère bloquant de `verdictSequence` (hors `CRITERES`) : le défaut qu'il compte pour un bras, null s'il ne se lit pas. */
export const COMPARES: Readonly<Record<string, ((r: object, b: string, autre: string) => number | null) | null>>;
/** `verdicts` : le verdict de `verdictSequence` de chaque répétition, tel qu'écrit dans son rapport. */
export function deciderLecture(reps: object[], ref: string, cand: string, verdicts?: object[]): { decision: 'ADOPTER' | 'RETIRER' | 'INCONNU'; raisons: string[] };
export function principal(fichiers: string[], out: (l: string) => void, err: (l: string) => void): number;
