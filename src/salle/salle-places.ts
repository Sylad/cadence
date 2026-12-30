// L1297 : les places d'une machine sont celles que le moteur remplit (`moteur.machines[].places` de cadence.yaml), pas une copie écrite dans la clé
// `salle:`. Vécu le 30-12 : la page disait 2 et 1, le moteur en remplissait 4 et 2.
import { hostname } from 'node:os';
import { trouverMoteur } from '../lead/moteur-config.js';
import type { MachineConfig } from './salle-config.js';

/** Les places du moteur, par id de machine en minuscules ; vide sans clé `moteur:`. */
export type PlacesDuMoteur = Record<string, number>;

/** Les places de la clé `moteur:` la plus proche de `dossier` ; lève quand elle est mal formée. */
export const placesDuMoteur = (dossier: string): PlacesDuMoteur =>
  Object.fromEntries((trouverMoteur(dossier)?.machines ?? []).map((m) => [m.id.toLowerCase(), m.places]));

/**
 * Les places d'une machine de la salle : celles de la machine du moteur qui porte son nom, sinon son hôte ssh (sans la casse), sinon, pour la
 * machine locale, le nom de cet ordinateur ; à défaut son `creneaux` ; undefined : ni l'un ni l'autre (la page réserve 5 rangées).
 */
export function placesDe(m: MachineConfig, places: PlacesDuMoteur): number | undefined {
  const noms = [m.nom, m.hote, ...(m.lire === 'local' ? [hostname()] : [])].flatMap((n) => (n ? [n.toLowerCase()] : []));
  const id = noms.find((n) => Object.hasOwn(places, n));
  return id === undefined ? m.creneaux : places[id];
}

/**
 * Le suivi des places pendant que la salle tourne : `relire()` relit cadence.yaml et dit si les places ont changé. Lu pendant son écriture, il est
 * illisible ou tronqué : une lecture qui échoue garde les places, un changement n'est pris que si la lecture suivante rend le même.
 */
export function suiviDesPlaces(lire: (() => PlacesDuMoteur) | undefined): { places: () => PlacesDuMoteur; relire: () => boolean } {
  const essai = (): PlacesDuMoteur | null => { try { return lire?.() ?? {}; } catch { return null; } };
  let places = essai() ?? {}, attendu: string | null = null;
  return {
    places: () => places,
    relire: () => {
      const lues = essai(), texte = JSON.stringify(lues), confirme = attendu === texte;
      attendu = null;
      if (!lues || texte === JSON.stringify(places)) return false;
      if (!confirme) { attendu = texte; return false; }
      places = lues;
      return true;
    },
  };
}
