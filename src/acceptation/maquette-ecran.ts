

// Fiche qui déclare l'index de la maquette (`ecran.maquette`) ET la page qui dessine les états (`ecran.maquette_ecran`) (L573, issue #34).

type Obj = Record<string, unknown>;

/** `ecran.maquette_ecran` doit être un texte quand la clé est là (les écarts de `cadence spec check`). */
export const maquetteEcranProblems = (ecran: Obj): string[] =>
  'maquette_ecran' in ecran && !(typeof ecran.maquette_ecran === 'string' && ecran.maquette_ecran.trim() !== '') ? ['ecran.maquette_ecran : texte attendu (le chemin de la page qui dessine les états, ou retirer la clé)'] : [];
