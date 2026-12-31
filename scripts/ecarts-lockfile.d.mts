/** Les écarts entre package-lock.json et node_modules de `dossier` (version, paquet absent, retiré du verrou, autre archive) ; [] quand rien n'est à dire.
 * `apresCi` (L1200) : npm ci vient de réussir dans `dossier`, la dépendance file: optionnelle qu'il n'a pas posée est sautée, pas absente. */
export function ecartsLockfile(dossier: string, o?: { apresCi?: boolean }): string[];
/** `texte` sans les identifiants de ses URL (mot de passe ou jeton de l'utilisateur, paramètre de jeton) ; l'utilisateur d'une URL ssh reste. */
export function sansSecrets(texte: string): string;
