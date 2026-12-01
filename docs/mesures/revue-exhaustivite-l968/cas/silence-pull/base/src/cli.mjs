import { pousser, synchroniser, tirer } from './commandes.mjs';

const COMMANDES = { sync: synchroniser, push: pousser, pull: tirer };

export function principal(argv) {
  const [nom, depot, ...reste] = argv;
  const options = { silence: reste.includes('--silence') };
  const commande = COMMANDES[nom];
  if (!commande) throw new Error(`commande inconnue : ${nom}`);
  return commande(depot, options);
}
