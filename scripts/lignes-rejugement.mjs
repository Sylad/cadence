// Les lignes de `cadence2 bench sequence --rejuger` (L1082, L1093) : titre d'un verdict, état d'un critère, critères changés au rejugement.
// Lu par v2/src/sequence/rejuger.ts ; JavaScript sans dépendance, comme scripts/sorties-cumul.mjs ; déclaration : lignes-rejugement.d.mts.

export const titre = (v) => (v ? (v.vert ? 'VERT' : 'ROUGE') : 'verdict absent');
export const etat = (c) => (c.ok ? 'ok' : c.bloquant ? 'ROUGE' : 'en dessous (indicatif)');
export const rougesDe = (v) => (v.vert ? '' : ` ; rouges : ${v.criteres.filter((c) => c.bloquant && !c.ok).map((c) => c.nom).join(', ')}`);

/** Les critères de temps, et ceux dont l'état change au rejugement (l'état au passage entre parenthèses). */
export function criteresLus(avant, v) {
  const vu = new Map((avant?.criteres ?? []).map((c) => [c.nom, etat(c)]));
  return v.criteres.filter((c) => c.nom.startsWith('temps') || vu.get(c.nom) !== etat(c)).map((c) => {
    const a = vu.get(c.nom), change = a !== undefined && a !== etat(c);
    return `  ${c.nom} : ${c.valeur} | ${c.seuil} | ${etat(c)}${change ? ` (au passage : ${a})` : ''}`;
  });
}
