export const MARQUE: string;
export function referenceParDefaut(racine: string): string | null;
export function verrouChange(racine: string, dossier: string, reference: string | null | undefined): string | null;
/** L1023 : `source` quand les node_modules copiés depuis lui ne viennent pas du verrou de `dossier`. */
export function verrouDeLInstallation(dossier: string, source: string | null | undefined): string | null;
export function marquer(dossier: string): void;
export function verrouRefuse(sortie: string): boolean;
