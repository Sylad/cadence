// L1297 : les places d'une machine sont celles que le moteur remplit, pas une copie écrite dans la clé `salle:`. Vécu le 30-12 : la page disait
// 2 et 1, le moteur en remplissait 4 et 2. Deux moteurs, deux écrits : la clé `moteur:` de cadence.yaml (`cadence lead moteur`), et le relevé
// `.cadence/places-releve.tsv` que le moteur du dossier des projets écrit à chaque passage (revue de L1297 : le cadence.yaml réel n'a pas de clé
// `moteur:`, la page gardait 2 et 1).
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { trouverMoteur } from '../lead/moteur-config.js';
import type { MachineConfig } from './salle-config.js';

/** Les places du moteur, par id de machine en minuscules ; vide quand aucun moteur ne les dit. */
export type PlacesDuMoteur = Record<string, number>;

/** Le relevé du moteur, dans le dossier où il tourne. */
const RELEVE_DES_PLACES = join('.cadence', 'places-releve.tsv');

/**
 * Les places du relevé du moteur : une ligne par passage et par machine, à champs fixes séparés par une tabulation — l'instant (secondes), la
 * machine, ses places prises, ses places, puis ce que le moteur en a fait (non lu ici). La dernière ligne entière de chaque machine vaut ; une
 * ligne d'une autre forme, ou la dernière quand elle n'est pas finie (le moteur l'écrit), est ignorée. Aucun relevé : vide.
 */
function placesDuReleve(dossier: string): PlacesDuMoteur {
  let texte: string;
  try { texte = readFileSync(join(dossier, RELEVE_DES_PLACES), 'utf8'); } catch { return {}; }
  const places: PlacesDuMoteur = {};
  for (const ligne of texte.split('\n').slice(0, -1)) {
    const [instant, machine, prises, n] = ligne.split('\t');
    if (machine && [instant, prises, n].every((x) => x !== undefined && /^\d+$/.test(x))) places[machine.toLowerCase()] = Number(n);
  }
  return places;
}

/** Les places des relevés de `dossiers` seuls, le premier d'abord. */
export function placesDesReleves(...dossiers: string[]): PlacesDuMoteur {
  return Object.assign({}, ...[...new Set(dossiers)].reverse().map(placesDuReleve)) as PlacesDuMoteur;
}

/**
 * Les places du moteur vues de `dossiers`, le premier d'abord : pour chacun la clé `moteur:` la plus proche (lève quand elle est mal formée), puis
 * le relevé du moteur de ce dossier pour les machines que la clé ne nomme pas.
 */
export function placesDuMoteur(...dossiers: string[]): PlacesDuMoteur {
  const places: PlacesDuMoteur = {};
  for (const d of [...new Set(dossiers)].reverse()) {
    Object.assign(places, placesDuReleve(d), Object.fromEntries((trouverMoteur(d)?.machines ?? []).map((m) => [m.id.toLowerCase(), m.places])));
  }
  return places;
}

/**
 * La lecture des places que la salle suit (relecture de L1297). Une clé `moteur:` mal formée dès le lancement n'emporte pas le relevé : tant que
 * `lire` n'a jamais abouti, les places sont celles de `releves`, et `signaler` reçoit la cause une fois. Une fois `lire` abouti, son échec lève :
 * le suivi garde les places (cadence.yaml en cours d'écriture).
 */
export function lecteurDesPlaces(lire: () => PlacesDuMoteur, releves: () => PlacesDuMoteur, signaler: (texte: string) => void): () => PlacesDuMoteur {
  let lue = false, dit = false;
  return () => {
    try {
      const places = lire();
      lue = true;
      return places;
    } catch (e) {
      if (lue) throw e;
      if (!dit) signaler(`cadence salle : ${(e as Error).message} ; d'ici sa correction, les places sont celles du relevé du moteur`);
      dit = true;
      return releves();
    }
  };
}

/** L'hôte d'une destination ssh : « utilisateur@machine » est la machine « machine ». */
const hoteSeul = (hote: string): string => hote.slice(hote.lastIndexOf('@') + 1);

/**
 * Les places d'une machine de la salle : celles de la machine du moteur qui porte son nom, sinon son hôte ssh (sans l'utilisateur ni la casse),
 * sinon, pour la machine locale, le nom de cet ordinateur ; à défaut son `creneaux` ; undefined : ni l'un ni l'autre (la page réserve 5 rangées).
 */
export function placesDe(m: MachineConfig, places: PlacesDuMoteur): number | undefined {
  const noms = [m.nom, m.hote && hoteSeul(m.hote), ...(m.lire === 'local' ? [hostname()] : [])].flatMap((n) => (n ? [n.toLowerCase()] : []));
  const id = noms.find((n) => Object.hasOwn(places, n));
  return id === undefined ? m.creneaux : places[id];
}

/**
 * Le suivi des places pendant que la salle tourne : `relire()` relit ce que le moteur écrit (cadence.yaml, son relevé) et dit si les places ont
 * changé. Lu pendant son écriture, il est illisible ou tronqué : une lecture qui échoue garde les places, un changement n'est pris que si la
 * lecture suivante rend le même.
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
