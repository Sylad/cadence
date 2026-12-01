export function exportJson(depenses) {
  return JSON.stringify(depenses.map((d) => ({ date: new Date(d.date).toISOString().slice(0, 10), libelle: d.libelle, montant: d.montant })));
}
