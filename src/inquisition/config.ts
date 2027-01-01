// L1363 : la clé inquisition: de cadence.yaml (docs/inquisition.md). Sans elle, rien n'est jugé, inscrit ni noté ; `faits` se lit quand même.
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { isObject, readYamlFile } from '../config/yaml-keys.js';
import { RafError } from '../plan/plan-types.js';

/** Les causes de travail d'un lot, chacune un champ fixe écrit par cadence run (`etapes[].nom`) ou cadence deliver (`etape`). */
export const CAUSES_TRAVAIL = ['session', 'porte', 'revue', 'integration', 'qa', 'ci', 'deploiement', 'verification'] as const;
/** Une attente se range sous « attente:<état du run> » : le seuil « attente » vaut pour toutes. */
export const ATTENTE = 'attente', NON_CLASSE = 'non-classe';
const CLES_SEUILS: readonly string[] = [...CAUSES_TRAVAIL, ATTENTE, NON_CLASSE, 'defaut'];

/** Minutes cumulées d'une cause sur un lot au-delà desquelles le guet appelle le juge. */
const SEUILS_DEFAUT: Readonly<Record<string, number>> = { session: 240, porte: 120, attente: 240, defaut: 60 };
const REGISTRE_DEFAUT = '.cadence/inquisition.json';

export interface ConfigInquisition {
  /** Le dossier du cadence.yaml qui porte la clé : le registre y vit, le juge y lit, les contrôles y sont joués. */
  racine: string;
  /** Chemin du registre, relatif à `racine`. */
  registre: string;
  seuils: Record<string, number>;
  juge: { modele: string; effort?: string; delaiMin: number };
  /** Délai d'un contrôle, en minutes. */
  controleMin: number;
  /** Plafond de passages du juge par jour ; absent : aucun. */
  passagesParJour?: number;
}

const CLES = ['registre', 'seuils', 'juge', 'controleMin', 'passagesParJour'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

function table(v: unknown, ou: string, cles: readonly string[]): Record<string, unknown> {
  if (v == null) return {};
  if (!isObject(v)) throw new RafError(`${ou} doit être une table (${cles.join(', ')}), pas ${JSON.stringify(v)}`);
  const inconnue = Object.keys(v).find((c) => !cles.includes(c));
  if (inconnue !== undefined) throw new RafError(`${ou}.${inconnue} : clé inconnue (${cles.join(', ')})`);
  return v;
}

function minutes(v: unknown, ou: string): number | undefined {
  if (v == null) return undefined;
  if (typeof v === 'number' && Number.isInteger(v) && v >= 1) return v;
  throw new RafError(`${ou} doit être un entier ≥ 1, pas ${JSON.stringify(v)}`);
}

function mot(v: unknown, ou: string): string | undefined {
  if (v == null) return undefined;
  if (typeof v === 'string' && v.trim()) return v.trim();
  throw new RafError(`${ou} doit être un texte non vide, pas ${JSON.stringify(v)}`);
}

function lireJuge(v: unknown, ou: string): ConfigInquisition['juge'] {
  const j = table(v, ou, ['modele', 'effort', 'delaiMin']);
  const effort = mot(j.effort, `${ou}.effort`);
  if (effort && !EFFORTS.includes(effort)) throw new RafError(`${ou}.effort doit valoir ${EFFORTS.join(', ')}, pas « ${effort} »`);
  return { modele: mot(j.modele, `${ou}.modele`) ?? 'opus', ...(effort ? { effort } : {}), delaiMin: minutes(j.delaiMin, `${ou}.delaiMin`) ?? 20 };
}

function lireChemin(v: unknown, ou: string): string {
  const r = normalize(mot(v, ou) ?? REGISTRE_DEFAUT);
  if (isAbsolute(r) || r.startsWith('..')) throw new RafError(`${ou} doit être un chemin sous le dossier de cadence.yaml, pas « ${r} »`);
  return r;
}

/** La valeur de la clé lue ; null quand elle vaut off (false) : comme si elle manquait. Vide, `on` ou true : les défauts. */
/** La commande à rejouer telle quelle, d'où qu'on soit : elle porte le dossier de l'inquisition (entre apostrophes s'il le faut). */
export function commande(c: Pick<ConfigInquisition, 'racine'>, sous: string): string {
  return `cadence inquisition ${sous} ${/^[\w./+-]+$/.test(c.racine) ? c.racine : `'${c.racine.replaceAll('\'', '\'\\\'\'')}'`}`;
}

export function lireInquisition(v: unknown, racine: string): ConfigInquisition | null {
  if (v === false || v === 'off') return null;
  const ou = 'inquisition', c = table(v === true || v === 'on' ? null : v, ou, CLES);
  const seuils: Record<string, number> = { ...SEUILS_DEFAUT };
  for (const [cle, x] of Object.entries(table(c.seuils, `${ou}.seuils`, CLES_SEUILS))) seuils[cle] = minutes(x, `${ou}.seuils.${cle}`) ?? seuils[cle] ?? seuils.defaut!;
  const plafond = minutes(c.passagesParJour, `${ou}.passagesParJour`);
  return {
    racine, registre: lireChemin(c.registre, `${ou}.registre`), seuils, juge: lireJuge(c.juge, `${ou}.juge`),
    controleMin: minutes(c.controleMin, `${ou}.controleMin`) ?? 5, ...(plafond ? { passagesParJour: plafond } : {}),
  };
}

/** La clé d'un cadence.yaml donné (`declaree` : présente, même à off). */
export function readInquisitionConfig(file: string): { declaree: boolean; config: ConfigInquisition | null } {
  const doc = existsSync(file) ? readYamlFile(file) : null;
  if (!isObject(doc) || !('inquisition' in doc)) return { declaree: false, config: null };
  try {
    return { declaree: true, config: lireInquisition(doc.inquisition, dirname(resolve(file))) };
  } catch (e) {
    throw new RafError(`${file} : ${(e as Error).message}`);
  }
}

/** La clé du cadence.yaml le plus proche qui la déclare, depuis `depart` en remontant (comme `moteur:`) ; null sans clé, ou à off. */
export function trouverInquisition(depart: string): ConfigInquisition | null {
  for (let dir = resolve(depart); ; dir = dirname(dir)) {
    const { declaree, config } = readInquisitionConfig(join(dir, 'cadence.yaml'));
    if (declaree || dirname(dir) === dir) return config;
  }
}

/** Le seuil d'une cause : le sien, celui de toutes les attentes, sinon le défaut. */
export function seuilDe(cause: string, seuils: Record<string, number>): number {
  return seuils[cause.split(':')[0]!] ?? seuils.defaut!;
}
