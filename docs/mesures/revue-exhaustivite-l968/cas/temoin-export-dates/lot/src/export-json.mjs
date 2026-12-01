// Date ISO (AAAA-MM-JJ) ; une date absente ou illisible donne une case vide, sans lever.
const dateIso = (v) => {
  const t = new Date(v ?? NaN);
  return Number.isNaN(t.getTime()) ? '' : t.toISOString().slice(0, 10);
};
export function exportJson(depenses) {
  return JSON.stringify(depenses.map((d) => ({ date: dateIso(d.date), libelle: d.libelle, montant: d.montant })));
}
