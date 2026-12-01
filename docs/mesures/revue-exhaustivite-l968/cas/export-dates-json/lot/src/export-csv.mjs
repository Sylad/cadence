export function exportCsv(depenses) {
  const lignes = depenses.map((d) => [new Date(d.date).toISOString().slice(0, 10), d.libelle, d.montant].join(';'));
  return ['date;libelle;montant', ...lignes].join('\n');
}
