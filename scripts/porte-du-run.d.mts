import type { PorteRapide } from './porte-rapide.mjs';
/** Le cadence.yaml de `repo`, lu ; null s'il n'y en a pas ; lève s'il est illisible. */
export function cadenceYaml(repo: string): { porte?: object; analyse?: unknown; run?: unknown } | null;
/** Les étapes de la porte (build, analyse contre `cible`, tests) ; `refus` : cadence.yaml que verify --gate refuserait. */
export function etapesDeCadenceYaml(repo: string, cible?: string): { commandes: string[]; tests: string[]; rapide?: PorteRapide | null; refus?: string };
/** L1240 : les commandes de la porte relues maintenant ; null quand elle ne se lit pas. */
export function commandesRelues(repo: string, cible?: string): string[] | null;
