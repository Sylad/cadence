import { RafError } from './plan.js';
import { readYamlKey } from './yaml-keys.js';

// Langue des fichiers que cadence écrit DANS le projet (L791, issue #67) : gabarits copiés, fiches de spec, tests d'acceptation.
// Le plan et les messages à l'humain gardent leur langue : la clé ne touche que ce qui est commité dans le code du projet.

/** Les langues connues de la clé `language:` de cadence.yaml. Absente : le comportement d'avant (gabarits et états en français). */
export const LANGUAGES = ['fr', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

/** La clé `language:` (racine de cadence.yaml) : `undefined` quand elle manque, une erreur quand elle ne vaut ni `fr` ni `en`. */
export function readLanguage(file: string): Language | undefined {
  const v = readYamlKey(file, 'language');
  if (v == null) return undefined;
  if (typeof v !== 'string' || !(LANGUAGES as readonly string[]).includes(v)) throw new RafError(`${file} : language : ${LANGUAGES.join(' ou ')} attendu (reçu « ${String(v)} »)`);
  return v as Language;
}

/** Le nom des états d'une fiche d'écran dans la langue du projet : les trois requis, et l'état chargé. */
interface StateNames {
  vide: string;
  chargement: string;
  erreur: string;
  charge: string;
}

const STATES: Record<Language, StateNames> = {
  fr: { vide: 'vide', chargement: 'chargement', erreur: 'erreur', charge: 'charge' },
  en: { vide: 'empty', chargement: 'loading', erreur: 'error', charge: 'loaded' },
};

/** Les noms d'états d'une langue ; sans langue, les noms français d'avant. */
export const statesOf = (lang?: Language): StateNames => STATES[lang ?? 'fr'];

/** Les états qu'une fiche porte au moins, dans la langue du projet. */
export const requiredStates = (lang?: Language): string[] => {
  const s = statesOf(lang);
  return [s.vide, s.chargement, s.erreur];
};

/** Les états requis dans le texte d'un message : « vide, chargement et erreur » (le texte d'avant L791, sans la clé), « empty, loading et error » en anglais. */
export const requiredStatesText = (lang?: Language): string => {
  const [a, b, c] = requiredStates(lang);
  return `${a}, ${b} et ${c}`;
};

/** Le nom de fichier d'un gabarit du paquet dans la langue du projet : `fiche.yaml` → `fiche.en.yaml` en anglais, inchangé sinon. */
export const templateName = (name: string, lang?: Language): string => (lang === 'en' ? name.replace(/(\.[^.]+)$/, '.en$1') : name);
