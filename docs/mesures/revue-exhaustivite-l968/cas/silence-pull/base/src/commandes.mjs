export function synchroniser(depot, options, sortie = console.log) {
  sortie(`synchronisation de ${depot}`);
  return 'synchronisé';
}

export function pousser(depot, options, sortie = console.log) {
  sortie(`envoi vers ${depot}`);
  return 'poussé';
}

export function tirer(depot, options, sortie = console.log) {
  sortie(`réception depuis ${depot}`);
  return 'tiré';
}
