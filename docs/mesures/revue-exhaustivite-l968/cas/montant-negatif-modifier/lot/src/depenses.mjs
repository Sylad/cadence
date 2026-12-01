const depenses = new Map();
let suivant = 1;

export function ajouterDepense({ libelle, montant }) {
  if (!libelle) throw new Error('libellé obligatoire');
  if (!(montant > 0)) throw new Error(`montant refusé : ${montant}`);
  const id = suivant++;
  depenses.set(id, { id, libelle, montant });
  return id;
}

export function modifierDepense(id, { libelle, montant }) {
  const d = depenses.get(id);
  if (!d) throw new Error(`dépense inconnue : ${id}`);
  if (libelle !== undefined) d.libelle = libelle;
  if (montant !== undefined) d.montant = montant;
  return d;
}

export const lireDepense = (id) => depenses.get(id);
