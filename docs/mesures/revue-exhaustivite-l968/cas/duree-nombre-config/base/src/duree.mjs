const UNITES = { s: 1, m: 60 };

/** « 90s », « 5m » ou un nombre de secondes (config.json : "delai": 30) → secondes. */
export function lireDuree(valeur) {
  if (typeof valeur === 'number') return valeur;
  const m = /^(\d+)([sm])$/.exec(valeur);
  if (!m) throw new Error(`durée illisible : ${valeur}`);
  return Number(m[1]) * UNITES[m[2]];
}
