// Date ISO (AAAA-MM-JJ) ; une date absente ou illisible donne une case vide, sans lever.
const dateIso = (v) => {
  const t = new Date(v ?? NaN);
  return Number.isNaN(t.getTime()) ? '' : t.toISOString().slice(0, 10);
};
export function exportCsv(depenses) {
  const lignes = depenses.map((d) => [dateIso(d.date), d.libelle, d.montant].join(';'));
  return ['date;libelle;montant', ...lignes].join('\n');
}
