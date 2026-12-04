// Les passes lancées sur des tests rouges et terminées sans changement de code : la part des corrections que la porte a demandées pour rien.

import type { FixPass } from './corrections.js';

/**
 * Passes lancées sur des tests rouges (sans constat de revue) et, parmi elles, celles terminées sans commit : la session a rendu sa passe sans changer le code.
 * Une passe sans compte de commits (correction de porte des anciens journaux) est `nonMesurees`, hors de `sansCode` ; la clé n'apparaît que s'il y en a.
 */
interface TestsSansCode {
  passes: number;
  sansCode: number;
  nonMesurees?: number;
}

export function testsSansCode(passes: FixPass[]): TestsSansCode {
  const onTests = passes.filter((p) => p.findings.length === 0);
  const nonMesurees = onTests.filter((p) => p.nonMesure).length;
  return { passes: onTests.length, sansCode: onTests.filter((p) => !p.nonMesure && p.commits.length === 0).length, ...(nonMesurees ? { nonMesurees } : {}) };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n < 2 ? one : many}`;

/** La ligne du rapport lisible, vide sans passe de ce genre. À part de `renderReport` : le relevé de référence des corrections
 * (test/corrections-mesure.test.ts) reproduit ce rapport mot pour mot. */
export function renderTestsSansCode(t: TestsSansCode): string[] {
  if (t.passes === 0) return [];
  const lancees = plural(t.passes, 'passe lancée', 'passes lancées');
  if (!t.nonMesurees) return [`${lancees} sur des tests, ${plural(t.sansCode, 'terminée', 'terminées')} sans changement de code (${Math.round((100 * t.sansCode) / t.passes)} %, passes sans commit).`, ''];
  const mesurees = t.passes - t.nonMesurees;
  const part = mesurees ? `${plural(t.sansCode, 'terminée', 'terminées')} sans changement de code sur ${plural(mesurees, 'mesurée', 'mesurées')} (${Math.round((100 * t.sansCode) / mesurees)} %, passes sans commit)` : 'aucune mesurée';
  return [`${lancees} sur des tests, ${part} ; ${plural(t.nonMesurees, 'non mesurée', 'non mesurées')} (corrections d'avant L842, sans compte de commits).`, ''];
}
