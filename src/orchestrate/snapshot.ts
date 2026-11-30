
import { fileURLToPath } from 'node:url';

/** Racine du paquet en cours d'exécution (dist/orchestrate/ ou src/orchestrate/ → deux niveaux au-dessus). */
export const PACKAGE_ROOT = fileURLToPath(new URL('../..', import.meta.url));
