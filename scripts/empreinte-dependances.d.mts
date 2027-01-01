export function estLockfile(f: string): boolean;
/** Le contenu du fichier `f` au sha ; un lien qui mène hors du dépôt (ou nulle part) rend son propre texte. */
export function contenuAuSha(repo: string, sha: string, f: string): Buffer;
/** Empreinte des lockfiles et des fichiers Python du sha, des fichiers qu'ils citent et de la commande `install` ; null quand le sha n'en a aucun. */
export function lockfileFingerprint(repo: string, sha: string, install?: string): { fp: string; files: string[] } | null;
