export function exportCsv(depenses) {
  const lignes = depenses.map((d) => [new Date(d.date).toLocaleDateString('fr-FR'), d.libelle, d.montant].join(';'));
  return ['date;libelle;montant', ...lignes].join('\n');
}
