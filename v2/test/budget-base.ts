// L951 : base des budgets de lignes de v2, gelée au 08-12 (plafonds de R29). Une hausse ne la touche pas : elle s'écrit dans « hausses » de
// v2/budget.json. L1268 : partagée par anti-rechute.test.ts (reglesBudget, le plafond d'un module) et budget.test.ts (l'écart d'une hausse d'office
// se mesure depuis le plafond d'avant elle : cette base, ou la dernière hausse du même module).
export const BASE_L951: Record<'noyau' | 'mesure', { total: number; modules: Record<string, number> }> = {
  noyau: { total: 3573, modules: { racine: 831, run: 2132, hooks: 520, session: 90 } },
  mesure: { total: 4629, modules: { bench: 3430, sequence: 1199 } },
};
