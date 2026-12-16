import { RafError } from '../plan/plan-types.js';
import { isObject, readYamlKey } from './yaml-keys.js';

/** Les largeurs de revue par défaut (L1190) : le téléphone, le portable, l'écran de bureau courant. */
const UX_WIDTHS_DEFAULT: readonly number[] = Object.freeze([390, 1440, 1920]);

/** Bornes d'une largeur : 320 px (le reflow de WCAG 1.4.10) à 7 680 px (un écran 8K). */
const MIN = 320;
const MAX = 7680;

/**
 * Clé `ux:` de cadence.yaml : `ux.widths`, les largeurs (px) où `ux-reviewer` et `qa-reviewer` regardent l'app (L1190).
 * Absente (ou `ux:` sans `widths`) : 390, 1440 et 1920. Rendues triées croissantes : la dernière est la plus grande, celle de la
 * mesure « surface utile ». Refusées en nommant la clé : `ux` qui n'est pas un objet, une clé inconnue sous `ux`, une liste vide
 * (aucune largeur revue), une largeur qui n'est pas un entier de 320 à 7680 (`"1440"`, `1440px`, `1440.5`), une largeur répétée
 * (`[390, 390, 1440]` dirait trois largeurs pour deux).
 */
export function readUxWidths(file: string): number[] {
  const ux = readYamlKey(file, 'ux');
  if (ux == null) return [...UX_WIDTHS_DEFAULT];
  if (!isObject(ux)) throw new RafError(`${file} : ux doit être un objet (ux.widths : les largeurs de revue, défaut ${UX_WIDTHS_DEFAULT.join(', ')})`);
  const inconnue = Object.keys(ux).find((k) => k !== 'widths');
  if (inconnue !== undefined) throw new RafError(`${file} : ux.${inconnue} inconnu (attendu : widths)`);
  const w = ux.widths;
  if (w == null) return [...UX_WIDTHS_DEFAULT];
  if (!Array.isArray(w) || w.length === 0) throw new RafError(`${file} : ux.widths doit être une liste non vide de largeurs en px (ex. [390, 1440, 1920])`);
  const mauvaise = w.find((v) => typeof v !== 'number' || !Number.isInteger(v) || v < MIN || v > MAX);
  if (mauvaise !== undefined) throw new RafError(`${file} : ux.widths : « ${String(mauvaise)} » n'est pas une largeur entière de ${MIN} à ${MAX} px`);
  const vues = new Set<number>();
  for (const v of w as number[]) {
    if (vues.has(v)) throw new RafError(`${file} : ux.widths : ${v} est répétée`);
    vues.add(v);
  }
  return [...vues].sort((a, b) => a - b);
}
