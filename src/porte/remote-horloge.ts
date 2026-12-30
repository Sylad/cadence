import { PassThrough } from 'node:stream';
import { AUCUNE_MESURE, lireVeilleHote, mesureRendue, scriptVeilleHote, type VeilleHorloge } from '../../scripts/horloge-machine.mjs';

/** Ce que la veille demande à ssh : son script, où écrire la sortie au fil de l'eau, l'entrée qui la tient en vie, et de quoi tuer le ssh local. */
interface AppelVeille { script: string; suivre: (texte: string) => void; stdin: PassThrough; arret: AbortSignal }

/** Attente (ms) de la première mesure de l'hôte : au-delà, la porte joue sans l'avoir. */
const PREMIERE_MS = 10_000;
/** Attente (ms) d'une mesure demandée à l'hôte avant de lire ses sauts : au-delà, l'horloge est dite non surveillée. */
const DEMANDEE_MS = 2000;

/**
 * L1127 : la veille de l'horloge de l'hôte d'une porte déportée, un ssh de plus tant que la porte joue (c'est l'heure de l'hôte que ses tests lisent, pas
 * celle d'ici). `appeler` ouvre ce ssh ; `dossier` : le worktree de l'hôte. Rendue une fois la première mesure reçue
 * (ou la raison de son absence) : sans elle, une commande rouge plus courte que l'ouverture du ssh serait dite non surveillée.
 * `mesurer()` (revue L1127) demande à l'hôte une mesure de plus et attend qu'il l'ait rendue : la boucle ne mesure que toutes les 0,5 s, un saut arrivé
 * juste avant un rouge n'était pas vu.
 */
export async function veilleHote(appeler: (a: AppelVeille) => Promise<{ lost?: boolean }>, dossier: string): Promise<VeilleHorloge> {
  const arret = new AbortController();
  const stdin = new PassThrough();
  const reveils = new Set<() => void>();
  const reveiller = () => { for (const r of [...reveils]) r(); };
  let sortie = '';
  let finie: string | null = null;
  let demandes = 0;
  let muette = false;
  await new Promise<void>((prete) => {
    const delai = setTimeout(prete, PREMIERE_MS);
    const pret = () => { clearTimeout(delai); prete(); };
    const suivre = (t: string) => {
      sortie += t;
      if (lireVeilleHote(sortie).inconnu !== AUCUNE_MESURE) pret();
      reveiller();
    };
    void appeler({ script: scriptVeilleHote(dossier), suivre, stdin, arret: arret.signal }).then((r) => {
      finie = r.lost ? 'connexion de la veille perdue' : 'veille arrêtée avant la fin de la porte';
      pret();
      reveiller();
    });
  });
  /** La raison déjà connue de ne rien attendre de l'hôte : veille finie, ou hôte qui a dit ne pas pouvoir mesurer. */
  const sansMesure = () => { const dit = lireVeilleHote(sortie).inconnu; return finie ?? (dit === AUCUNE_MESURE ? null : dit); };
  return {
    sauts: () => lireVeilleHote(sortie).sauts,
    inconnu: () => finie ?? lireVeilleHote(sortie).inconnu ?? (muette ? `l'hôte n'a pas rendu la mesure demandée en ${DEMANDEE_MS / 1000} s` : null),
    mesurer: () => new Promise<void>((fait) => {
      if (sansMesure() !== null) return fait();
      const n = ++demandes;
      const rendue = () => mesureRendue(sortie) >= n;
      const fin = () => { clearTimeout(delai); reveils.delete(essai); muette = !rendue(); fait(); }; // relu à chaque demande : un hôte lent finit par répondre
      const essai = () => { if (rendue() || sansMesure() !== null) fin(); };
      const delai = setTimeout(fin, DEMANDEE_MS);
      reveils.add(essai);
      stdin.write(`${n}\n`);
    }),
    arreter: () => arret.abort(),
  };
}
