
import { fileURLToPath } from 'node:url';

/** Racine du paquet en cours d'exécution (dist/session-claude/ ou src/session-claude/ → deux niveaux au-dessus). */
export const PACKAGE_ROOT = fileURLToPath(new URL('../..', import.meta.url));
