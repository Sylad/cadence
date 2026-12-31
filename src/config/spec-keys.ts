import { RafError } from '../plan/plan-types.js';
import { type Formulation, FORMULATIONS } from '../spec-formulations.js';
import { isObject, readYamlKey } from './yaml-keys.js';

/** Un relecteur de spec déclaré par le projet : son rôle, l'agent ou le skill qui relit, et quand (toujours, sans `quand`). */
export interface Relecteur { role: 'ux' | 'metier'; type: 'agent' | 'skill'; nom: string; quand?: string[] }
export interface SpecConfig {
  /** null : la clé `spec.relecteurs` est absente (ux-reviewer seul). */
  relecteurs: Relecteur[] | null;
  formulations: readonly Formulation[];
}

const NOM = /^[\p{L}\p{N}][\p{L}\p{N}_:.-]*$/u;
const texte = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const sansInconnue = (o: Record<string, unknown>, connues: string[], ou: string): void => {
  const k = Object.keys(o).find((x) => !connues.includes(x));
  if (k !== undefined) throw new RafError(`${ou}.${k} inconnu (attendu : ${connues.join(', ')})`);
};

function relecteur(v: unknown, ou: string): Relecteur {
  if (!isObject(v)) throw new RafError(`${ou} : objet { role, agent ou skill, quand } attendu`);
  sansInconnue(v, ['role', 'agent', 'skill', 'quand'], ou);
  if (v.role !== 'ux' && v.role !== 'metier') throw new RafError(`${ou}.role : « ${String(v.role ?? '')} » inconnu (attendu : ux ou metier)`);
  if ((v.agent === undefined) === (v.skill === undefined)) throw new RafError(`${ou} : exactement un de agent ou skill attendu`);
  const type = v.agent === undefined ? 'skill' : 'agent', nom = v[type];
  if (!texte(nom) || !NOM.test(nom.trim())) throw new RafError(`${ou}.${type} : « ${String(nom)} » n'est pas un nom ${type === 'agent' ? "d'agent" : 'de skill'}`);
  if (v.quand === undefined) return { role: v.role, type, nom: nom.trim() };
  const quand = Array.isArray(v.quand) ? v.quand : [v.quand];
  if (quand.length === 0 || !quand.every(texte)) throw new RafError(`${ou}.quand : liste non vide de mots ou de chemins attendue (sans la clé : toujours)`);
  return { role: v.role, type, nom: nom.trim(), quand: quand.map((q) => (q as string).trim()) };
}

function formulation(v: unknown, ou: string): Formulation {
  if (texte(v)) return { mot: v };
  if (!isObject(v) || !texte(v.mot)) throw new RafError(`${ou} : texte attendu, ou { mot, ou: enonce }`);
  sansInconnue(v, ['mot', 'ou'], ou);
  if (v.ou !== undefined && v.ou !== 'enonce') throw new RafError(`${ou}.ou : « ${String(v.ou)} » inconnu (attendu : enonce, ou la clé absente pour toute la fiche)`);
  return { mot: v.mot, ...(v.ou === 'enonce' ? { ou: 'enonce' as const } : {}) };
}

/**
 * Clé `spec:` de cadence.yaml (L1327) : `spec.relecteurs`, les experts qui relisent maquette et fiche dans `cadence spec pret`, et `spec.formulations`,
 * qui REMPLACE la liste des formulations refusées par `cadence spec check` (`[]` : aucune). Une valeur mal formée est refusée en nommant sa clé.
 */
export function readSpecConfig(file: string): SpecConfig {
  const spec = readYamlKey(file, 'spec');
  if (spec == null) return { relecteurs: null, formulations: FORMULATIONS };
  if (!isObject(spec)) throw new RafError(`${file} : spec doit être un objet (relecteurs, formulations)`);
  sansInconnue(spec, ['relecteurs', 'formulations'], `${file} : spec`);
  const liste = <T>(cle: string, lire: (v: unknown, ou: string) => T): T[] | null => {
    const v = spec[cle];
    if (v == null) return null;
    if (!Array.isArray(v)) throw new RafError(`${file} : spec.${cle} : liste attendue`);
    return v.map((x, i) => lire(x, `${file} : spec.${cle}[${i + 1}]`));
  };
  const relecteurs = liste('relecteurs', relecteur);
  const double = relecteurs?.find((r, i) => relecteurs.findIndex((x) => x.role === r.role && x.type === r.type && x.nom === r.nom) !== i);
  if (double) throw new RafError(`${file} : spec.relecteurs : ${double.type} ${double.nom} (${double.role}) déclaré deux fois`);
  return { relecteurs, formulations: liste('formulations', formulation) ?? FORMULATIONS };
}
