export function exportJson(depenses) {
  return JSON.stringify(depenses.map((d) => ({ date: new Date(d.date).toLocaleDateString('fr-FR'), libelle: d.libelle, montant: d.montant })));
}
