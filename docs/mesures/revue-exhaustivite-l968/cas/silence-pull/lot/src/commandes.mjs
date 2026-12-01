export function synchroniser(depot, options, sortie = console.log) {
  if (!options.silence) sortie(`synchronisation de ${depot}`);
  return 'synchronisé';
}

export function pousser(depot, options, sortie = console.log) {
  if (!options.silence) sortie(`envoi vers ${depot}`);
  return 'poussé';
}

export function tirer(depot, options, sortie = console.log) {
  sortie(`réception depuis ${depot}`);
  return 'tiré';
}
