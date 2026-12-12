// Verrou d'un dossier de sortie de banc (L1091) : un seul processus écrit son resultats.json. Le contenu suit le format de
// ./verrou-banc.mjs (« pid date boot ») plus un jeton propre au détenteur ; il est complet dès que le fichier existe (lien d'un
// fichier déjà écrit, jamais un fichier vide lu entre sa création et son écriture). Déclaration : verrou-sortie.d.mts.
import { randomUUID } from 'node:crypto';
import { linkSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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

/**
 * Retire le verrou `f` d'un processus mort, lu `lu`. Le verrou est d'abord renommé (un seul processus y arrive) puis relu : si ce
 * n'est plus celui qu'on a cru orphelin, un autre l'a repris entre-temps et l'a remplacé par le sien ; on le lui rend et on
 * renonce, plutôt que de supprimer le verrou neuf d'un vivant (deux reprises du même orphelin au même instant).
 */
export function reprendreOrphelin(f, sortie, lu = lire(f)) {
  if (lu === null) return;
  const pid = lu.split(' ')[0];
  if (tenantVivant(lu)) throw new Error(`${sortie} est tenu par le processus ${pid} (--jouer, --reprendre ou --juger en cours)`);
  const mis = `${f}.orphelin-${randomUUID()}`;
  try { renameSync(f, mis); } catch (e) {
    if (e.code === 'ENOENT') return;
    throw e;
  }
  const deplace = lire(mis);
  if (deplace !== lu) {
    try { linkSync(mis, f); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    rmSync(mis, { force: true });
    throw new Error(`${sortie} vient d'être pris par un autre processus`);
  }
  rmSync(mis, { force: true });
}

/**
 * Prend le verrou de `sortie` ou lève une erreur qui nomme le détenteur. Rend `tenir()`, à appeler avant chaque écriture (lève si
 * le verrou n'est plus le sien : rien n'est écrit), et `liberer()`, qui ne retire que son propre verrou.
 */
export function prendreVerrou(sortie) {
  const f = join(sortie, 'verrou'), jeton = `${process.pid} ${new Date().toISOString()} ${bootId()} ${randomUUID()}`;
  for (let essai = 0; essai < 5; essai++) {
    if (poser(f, jeton)) {
      return {
        tenir() { if (lire(f) !== jeton) throw new Error(`le verrou de ${sortie} n'est plus à ce processus : rien n'est écrit`); },
        liberer() { if (lire(f) === jeton) rmSync(f, { force: true }); },
      };
    }
    reprendreOrphelin(f, sortie);
  }
  throw new Error(`${sortie} : verrou disputé, réessayer`);
}
