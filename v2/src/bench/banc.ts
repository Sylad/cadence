import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { lireEcran, type Ecran } from './ecran.js';

export type Taille = 'retouche' | 'fonction' | 'grosse';
export interface Banc { id: string; dir: string; secrets: string; projet: string; source: string; base: string;
  install: string; tests: string; visible: boolean; taille: Taille; frais: boolean; reponses: boolean; /** demande déjà lue, variables résolues (étape de séquence) */ demande_texte?: string;
  /** {{BANC}}, {{SEQUENCE}}, {{RACINE}}, {{SOURCE}} de demande.md et reponses.md, résolus sur la machine qui joue */ variables?: Record<string, string>;
  /** l'app que sert la recette d'écran des bras (clé `ecran:`) */ ecran?: Ecran }
export class BancInvalide extends Error {}

const TAILLES: Taille[] = ['retouche', 'fonction', 'grosse'];
const REQUIS = ['projet', 'source', 'base', 'install', 'tests'] as const;

export { racineBanc } from '../../../scripts/verrou-banc.mjs'; // la racine partagée avec cadence suivant (src)

/** Variables d'un texte de banc ou de séquence ; une variable sans valeur reste telle quelle. */
export const remplir = (t: string, v: Record<string, string>): string => t.replace(/\{\{(SEQUENCE|RACINE|SOURCE|BANC)\}\}/g, (m, k: string) => v[k] ?? m);

export function chargerBanc(racine: string, id: string): Banc {
  const dir = join(racine, 'bancs', id);
  const y = (parse(readFileSync(join(dir, 'banc.yaml'), 'utf8')) ?? {}) as Record<string, unknown>;
  for (const k of REQUIS) if (typeof y[k] !== 'string' || !y[k]) throw new BancInvalide(`banc ${id} : champ « ${k} » manquant`);
  if (!TAILLES.includes(y.taille as Taille)) throw new BancInvalide(`banc ${id} : taille « ${String(y.taille)} » inconnue (${TAILLES.join(', ')})`);
  const ecran = lireEcran(y.ecran, (m) => { throw new BancInvalide(`banc ${id} : ${m}`); });
  return { id, dir, secrets: join(racine, 'secrets', id), projet: y.projet as string, source: y.source as string, base: y.base as string, install: y.install as string,
    tests: y.tests as string, visible: y.visible === true, taille: y.taille as Taille, frais: y.frais === true, reponses: existsSync(join(dir, 'reponses.md')),
    variables: { BANC: dir, RACINE: resolve(racine), SOURCE: y.source as string }, ...(ecran ? { ecran } : {}) };
}

/** Ids des bancs (dossiers de `bancs/`) ; chacun est chargé par le passage, où un banc invalide devient un échec. */
export function listerBancs(racine: string, numeros?: string[]): string[] {
  const dir = join(racine, 'bancs');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
    .filter((id) => !numeros || numeros.includes(id.split('-')[0]))
    .sort((a, b) => Number(a.split('-')[0]) - Number(b.split('-')[0]));
}

export const lireDemande = (b: Banc) => remplir(b.demande_texte ?? readFileSync(join(b.dir, 'demande.md'), 'utf8'), b.variables ?? {}).trim();
/** reponses.md du banc ou de l'étape, mêmes variables que la demande (le remède que propose banc-mini-blue.sh y est résolu). */
export const lireReponses = (b: Banc) => remplir(readFileSync(join(b.dir, 'reponses.md'), 'utf8'), b.variables ?? {});
/** Pièces du banc (`bancs/<id>/pieces/`, sous-dossiers compris), chemins absolus triés ; aucune sans dossier. Données au bras : l'aiguillage en dépend. */
export const piecesBanc = (b: Banc): string[] => { const d = join(b.dir, 'pieces');
  return existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort() : []; };

/** Les séquences de la racine (`<racine>/sequences/<id>/`), dans l'ordre des noms : celles du banc complet, et celles qu'exige la garde. */
export const sequencesDe = (racine: string): string[] => {
  const d = join(racine, 'sequences');
  return existsSync(d) ? readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : [];
};
