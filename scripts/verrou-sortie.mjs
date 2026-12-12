// Verrou d'un dossier de sortie de banc (L1091) : un seul processus écrit son resultats.json. Le verrou est une suite de fichiers
// numérotés, `<sortie>/verrous/<rang>` : le détenteur est celui du plus haut rang. Prendre le verrou, c'est créer le rang suivant
// (lien d'un fichier déjà écrit : un seul processus y arrive, le contenu est complet dès que le fichier existe) quand le plus haut
// rang est libéré ou que son processus est mort. Aucun fichier d'un autre n'est jamais retiré, renommé ni réécrit, et un rang ne
// sert qu'une fois : reprendre un orphelin ne peut donc pas déplacer le verrou neuf d'un vivant (revue du 12-12 : la reprise par
// renommage laissait la place libre à un troisième pendant qu'elle rendait le verrou). Les rangs passés restent dans le dossier.
// Contenu : celui de ./verrou-banc.mjs (« pid date boot ») plus un jeton propre au détenteur. Déclaration : verrou-sortie.d.mts.
import { randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bootId, tenantVivant } from './verrou-banc.mjs';

const lire = (f) => {
  try { return readFileSync(f, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
};

/** Pose `f` avec `contenu`, d'un coup : faux si `f` existe déjà. */
function poser(f, contenu) {
  const tmp = `${f}.${randomUUID()}`;
  writeFileSync(tmp, contenu);
  try {
    linkSync(tmp, f);
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  } finally { rmSync(tmp, { force: true }); }
}

/** Le plus haut rang du dossier et son contenu ; `{ n: 0, contenu: null }` quand aucun verrou n'a encore été pris. */
export function etatDe(dossier) {
  const n = Math.max(0, ...readdirSync(dossier).filter((x) => /^\d+$/.test(x)).map(Number));
  return { n, contenu: n ? lire(join(dossier, String(n))) : null };
}

/**
 * Prend le verrou de `sortie` ou lève une erreur qui nomme le détenteur. Rend `tenir()`, à appeler avant chaque écriture (lève si
 * le plus haut rang n'est plus le sien : rien n'est écrit), et `liberer()`, qui ne réécrit que son propre rang. `etat` : la
 * lecture du dossier (les tests y glissent une lecture faite avant qu'un autre prenne le verrou).
 */
export function prendreVerrou(sortie, { etat = etatDe } = {}) {
  const d = join(sortie, 'verrous'), jeton = `${process.pid} ${new Date().toISOString()} ${bootId()} ${randomUUID()}`;
  try { mkdirSync(d); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  for (let essai = 0; essai < 5; essai++) {
    const { n, contenu } = etat(d);
    if (contenu !== null && tenantVivant(contenu)) {
      throw new Error(`${sortie} est tenu par le processus ${contenu.split(' ')[0]} (--jouer, --reprendre ou --juger en cours)`);
    }
    const rang = n + 1, f = join(d, String(rang));
    if (!poser(f, jeton)) continue; // ce rang est déjà pris : la lecture datait, on relit
    const tenu = () => { const e = etatDe(d); return e.n === rang && e.contenu === jeton; };
    const liberer = () => {
      if (lire(f) !== jeton) return;
      const tmp = `${f}.${randomUUID()}`;
      writeFileSync(tmp, `libre ${jeton}`);
      renameSync(tmp, f);
    };
    if (!tenu()) { liberer(); continue; } // un rang plus haut existe déjà (dossier retouché à la main) : le nôtre ne tient rien
    return { rang, tenir() { if (!tenu()) throw new Error(`le verrou de ${sortie} n'est plus à ce processus : rien n'est écrit`); }, liberer };
  }
  throw new Error(`${sortie} : verrou disputé, réessayer`);
}
