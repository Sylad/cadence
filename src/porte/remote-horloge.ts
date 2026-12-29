import { lireVeilleHote, scriptVeilleHote, type VeilleHorloge } from '../../scripts/horloge-machine.mjs';

/** Ce que la veille demande à ssh : son script, où écrire la sortie au fil de l'eau, et de quoi tuer le ssh local. */
interface AppelVeille { script: string; suivre: (texte: string) => void; arret: AbortSignal }

/**
 * L1127 : la veille de l'horloge de l'hôte d'une porte déportée, un ssh de plus tant que la porte joue (c'est l'heure de l'hôte que ses tests lisent, pas
 * celle d'ici). `appeler` ouvre ce ssh ; `dossier` : le worktree de l'hôte, dont le retrait arrête la boucle distante.
 */
export function veilleHote(appeler: (a: AppelVeille) => Promise<{ lost?: boolean }>, dossier: string): VeilleHorloge {
  const arret = new AbortController();
  let sortie = '';
  let perdue = false;
  void appeler({ script: scriptVeilleHote(dossier), suivre: (t) => (sortie += t), arret: arret.signal }).then((r) => {
    perdue = r.lost === true;
  });
  return {
    sauts: () => lireVeilleHote(sortie).sauts,
    inconnu: () => (perdue ? 'connexion de la veille perdue' : lireVeilleHote(sortie).inconnu),
    arreter: () => arret.abort(),
  };
}
