import { lancerNavigateur, sonder } from '../scripts/sondes-interaction.mjs';
import { sousTempDir } from './sondes-tmp-l778.js';

type Lance = NonNullable<Awaited<ReturnType<typeof lancerNavigateur>>>;
type Passe = Parameters<typeof sonder> extends [unknown, ...infer R] ? R : never;

/**
 * L1294 : des navigateurs prêts pour des passes de sondes jouées ensemble (`it.concurrent`). Une passe attend surtout (chargement, repos, clic) ; la
 * garde de lecture seule n'en admet qu'une par navigateur, d'où un navigateur par passe en cours. Ils sont lancés l'un après l'autre : `lancerNavigateur`
 * et `sousTempDir` changent TMPDIR le temps du lancement. Rend null quand rien ne se lance (tests sautés, comme avant).
 */
export async function reserveDeNavigateurs(nombre = 3) {
  const lances: Lance[] = [];
  while (lances.length < nombre) {
    const { rendu } = await sousTempDir(() => lancerNavigateur(process.env, process.cwd()));
    if (!rendu) break;
    lances.push(rendu);
  }
  const [premier] = lances;
  if (!premier) return null;
  const libres = [...lances];
  const attentes: ((l: Lance) => void)[] = [];
  const prendre = () => new Promise<Lance>((ok) => { const l = libres.pop(); if (l) ok(l); else attentes.push(ok); });
  const rendre = (l: Lance) => { const suivant = attentes.shift(); if (suivant) suivant(l); else libres.push(l); };
  return {
    /** Le premier navigateur, pour un cas séquentiel qui rejoue sur le même. */
    premier,
    /** `sonder` sur un navigateur libre. */
    async sonder(...args: Passe) {
      const l = await prendre();
      try { return await sonder(l.navigateur, ...args); } finally { rendre(l); }
    },
    fermer: async () => { for (const l of lances) await l.fermer(); },
  };
}
