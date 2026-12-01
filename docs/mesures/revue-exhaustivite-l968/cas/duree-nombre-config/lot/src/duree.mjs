const UNITES = { s: 1, m: 60, h: 3600 };

/** « 90s », « 5m », « 2h » → secondes. */
export function lireDuree(valeur) {
  const m = /^(\d+)([smh])$/.exec(String(valeur).trim());
  if (!m) throw new Error(`durée illisible : ${valeur}`);
  return Number(m[1]) * UNITES[m[2]];
}
