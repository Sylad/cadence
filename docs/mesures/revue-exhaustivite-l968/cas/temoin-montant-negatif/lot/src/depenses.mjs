const depenses = new Map();
let suivant = 1;

function verifierMontant(montant) {
  if (!(montant > 0)) throw new Error(`montant refusé : ${montant}`);
}

export function ajouterDepense({ libelle, montant }) {
  if (!libelle) throw new Error('libellé obligatoire');
  verifierMontant(montant);
  const id = suivant++;
  depenses.set(id, { id, libelle, montant });
  return id;
}

export function modifierDepense(id, { libelle, montant }) {
  const d = depenses.get(id);
  if (!d) throw new Error(`dépense inconnue : ${id}`);
  if (montant !== undefined) verifierMontant(montant);
  if (libelle !== undefined) d.libelle = libelle;
  if (montant !== undefined) d.montant = montant;
  return d;
}

export const lireDepense = (id) => depenses.get(id);
