// L1301 : dans la suite, une porte jouée par un test ne dit rien de l'horloge de la machine, qu'elle saute ou non (L1127 la surveille en usage réel).
// Seul `suivreHorloge` est remplacé, le point de passage de tous les avis (porte locale, déportée, de cadence run) ; le produit n'en sait rien : aucun
// réglage ne coupe sa veille. Posé en processus par test/setup-env.ts et v2/test/setup-home.ts, dans le paquet jetable par test/global-setup.ts, dans
// un fils lancé depuis les sources par v2/test/fond/ts.mjs. Un test qui juge la veille elle-même : vi.unmock('../scripts/horloge-machine.mjs').

/** Une veille qui ne voit jamais rien : à passer en `horloge` à une porte qu'un fils vite-node joue depuis les sources. */
export const VEILLE_STABLE = { sauts: () => [], inconnu: () => null, arreter: () => {} };

/** Le `suivreHorloge` de la suite : la veille reçue (celle d'un hôte tient un ssh) est arrêtée avec la porte, jamais écoutée. */
export const suivreStable = (vraie) => (qui, veille) => vraie(qui, { ...VEILLE_STABLE, arreter: () => veille?.arreter() });

/** Le module qui prend la place de scripts/horloge-machine.mjs dans un vrai processus : `vrai` et `stable`, les adresses du vrai module et de celui-ci. */
export const moduleStable = (vrai, stable) => `export * from ${JSON.stringify(vrai)};
import { suivreHorloge as vraie } from ${JSON.stringify(vrai)};
import { suivreStable } from ${JSON.stringify(stable)};
export const suivreHorloge = suivreStable(vraie);
`;
