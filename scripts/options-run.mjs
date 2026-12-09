// Les options d'un lancement de `cadence run "<demande>"` (ou de --relire, L1009) et les mots de la demande. `--fond`, `--sans-maquette`, `--hors-ordre`
// sont relus dans les arguments par v2/src/run/cli.ts. JavaScript, comme scripts/reponse-fond.mjs (lireReponse) : le budget de lignes de v2/src (R29).

/** Les options lues ; une valeur manquante reste vide ou undefined, cli.ts refuse alors l'usage. */
export function optionsLancement(a) {
  const o = { pieces: [], mots: [], registres: [], taille: undefined, lot: undefined, choix: undefined, sansPorte: false, complet: false, relire: false };
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--piece') o.pieces.push(a[++i]);
    else if (a[i] === '--taille') o.taille = a[++i];
    else if (a[i] === '--sans-porte') o.sansPorte = true;
    else if (a[i] === '--complet') o.complet = true;
    else if (a[i] === '--relire') o.relire = true;
    else if (a[i] === '--lot') o.lot = a[++i];
    else if (a[i] === '--demande-humaine') o.registres.push('humaine');
    else if (a[i] === '--registre') o.registres.push(/^D-\d+$/.test(a[++i] ?? '') ? a[i] : ''); // une seule des deux, et un id D-<n>
    else if (a[i] === '--modele') o.choix = a[++i] ?? '';
    else if (!['--fond', '--sans-maquette', '--hors-ordre'].includes(a[i])) o.mots.push(a[i]);
  }
  return o;
}
