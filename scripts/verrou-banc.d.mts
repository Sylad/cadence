export function racineBanc(env: NodeJS.ProcessEnv): string;
export function fichierPassage(racine: string): string;
export function bootId(): string;
export function tenantVivant(contenu: string): boolean;
export function passageEnCours(racine: string): string | null;
export function bancEnCours(racine: string): { id: string; depuis: string; phase?: string } | null;
