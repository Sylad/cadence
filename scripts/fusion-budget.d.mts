/** Un groupe de v2/budget.json : le total et le budget de chaque module. */
export interface GroupeBudget { total: number; modules: Record<string, number> }
/** Une hausse de budget : citée par une note du lead au plan (L951), ou d'office avec sa raison et la version publiée (L1268). */
export interface Hausse { lot: string; module: string; budget: number; raison?: string; version?: string }
/** v2/budget.json : ses groupes, et `hausses`. */
export type Budget = { hausses: Hausse[] } & { [groupe: string]: GroupeBudget | Hausse[] };
/** Fusion à trois (ancêtre, branche courante, commit reporté) ; lève quand un module est changé autrement des deux côtés. */
export function fusionnerBudgets(base: Budget, ours: Budget, theirs: Budget): Budget;
/** Le fichier tel que le dépôt l'écrit. */
export function serialiser(budget: Budget): string;
