import { PassThrough } from 'node:stream';
import { AUCUNE_MESURE, lireVeilleHote, scriptVeilleHote, type VeilleHorloge } from '../../scripts/horloge-machine.mjs';

/** Ce que la veille demande à ssh : son script, où écrire la sortie au fil de l'eau, l'entrée qui la tient en vie, et de quoi tuer le ssh local. */
interface AppelVeille { script: string; suivre: (texte: string) => void; stdin: PassThrough; arret: AbortSignal }

/** Attente (ms) de la première mesure de l'hôte : au-delà, la porte joue sans l'avoir. */
const PREMIERE_MS = 10_000;

/**
 * L1127 : la veille de l'horloge de l'hôte d'une porte déportée, un ssh de plus tant que la porte joue (c'est l'heure de l'hôte que ses tests lisent, pas
 * celle d'ici). `appeler` ouvre ce ssh ; `dossier` : le worktree de l'hôte. Rendue une fois la première mesure reçue
 * (ou la raison de son absence) : sans elle, une commande rouge plus courte que l'ouverture du ssh serait dite non surveillée.
 */
export async function veilleHote(appeler: (a: AppelVeille) => Promise<{ lost?: boolean }>, dossier: string): Promise<VeilleHorloge> {
  const arret = new AbortController();
  let sortie = '';
  let finie: string | null = null;
  await new Promise<void>((prete) => {
    const delai = setTimeout(prete, PREMIERE_MS);
    const pret = () => { clearTimeout(delai); prete(); };
    const suivre = (t: string) => {
      sortie += t;
      if (lireVeilleHote(sortie).inconnu !== AUCUNE_MESURE) pret();
    };
    void appeler({ script: scriptVeilleHote(dossier), suivre, stdin: new PassThrough(), arret: arret.signal }).then((r) => {
      finie = r.lost ? 'connexion de la veille perdue' : 'veille arrêtée avant la fin de la porte';
      pret();
    });
  });
  return {
    sauts: () => lireVeilleHote(sortie).sauts,
    inconnu: () => finie ?? lireVeilleHote(sortie).inconnu,
    arreter: () => arret.abort(),
  };
}
