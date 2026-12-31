export interface RefusNote { a: string; type: string; depot: string; version?: string; motif?: string }
export function journalDesRefus(home: string): string;
export function noterRefus(r: { type: 'publication' | 'livraison' | 'mise-en-service'; depot: string; version?: string; motif: string; maintenant?: Date }, env?: NodeJS.ProcessEnv): boolean;
export function lireRefus(home: string): RefusNote[];
