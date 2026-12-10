// L922 (D-43) : la clé `gardes:` de cadence.yaml. Chaque garde du greffon (hooks/hooks.json) lit son réglage dans le cadence.yaml le plus proche en
// remontant les dossiers depuis celui de la session ; absente, la garde est active ; `off` l'éteint. `cadence init` pose chaque réglage à `on`, commenté.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isObject, readYamlKey } from '../config/yaml-keys.js';
import { RafError } from '../plan/plan.js';

/** Les gardes du greffon, dans l'ordre où `cadence init` les écrit ; `connexion` n'est pas un hook : cadence run la lit (scripts/connexion-run.mjs). */
export const GARDES = ['processus', 'arret', 'heure', 'compactage', 'modeleAgents', 'connexion'] as const;
export type Garde = (typeof GARDES)[number];

/** Les modèles qu'accepte l'outil Agent de Claude Code. */
const MODELES = ['haiku', 'sonnet', 'opus', 'fable'];

/**
 * Le modèle posé sur un agent de lecture lancé sans modèle (L9) : les agents qui lisent sans écrire de code. `general-purpose` n'y est pas : il
 * peut coder, son modèle reste celui de la session.
 */
const MODELE_AGENTS_DEFAUT: Readonly<Record<string, string>> = Object.freeze({ Explore: 'haiku', 'web-fetch': 'haiku', Plan: 'sonnet' });

interface Gardes { off: Set<Garde>; modeleAgents: Record<string, string> }

const onOff = (v: unknown): 'on' | 'off' | null => (v === 'on' || v === true ? 'on' : v === 'off' || v === false ? 'off' : null);

/** La table `gardes.modeleAgents` : type d'agent → modèle connu ; une autre valeur est refusée en nommant la clé. */
function tableModeles(file: string, v: Record<string, unknown>): Record<string, string> {
  const table: Record<string, string> = {};
  for (const [type, modele] of Object.entries(v)) {
    if (typeof modele !== 'string' || !MODELES.includes(modele)) {
      throw new RafError(`${file} : gardes.modeleAgents.${type} doit être un modèle (${MODELES.join(', ')}), pas ${JSON.stringify(modele)}`);
    }
    table[type] = modele;
  }
  return table;
}

/** Clé `gardes:` d'un cadence.yaml : les gardes éteintes et la table des modèles d'agents ; absente = tout actif, table par défaut. */
export function readGardes(file: string): Gardes {
  const g = readYamlKey(file, 'gardes');
  const result: Gardes = { off: new Set(), modeleAgents: { ...MODELE_AGENTS_DEFAUT } };
  if (g == null) return result;
  if (!isObject(g)) throw new RafError(`${file} : gardes doit être un objet { ${GARDES.join(', ')} }`);
  for (const [k, v] of Object.entries(g)) {
    if (!(GARDES as readonly string[]).includes(k)) throw new RafError(`${file} : gardes.${k} inconnu (attendu : ${GARDES.join(', ')})`);
    if (k === 'modeleAgents' && isObject(v)) {
      result.modeleAgents = tableModeles(file, v);
      continue;
    }
    const s = onOff(v);
    if (!s) throw new RafError(`${file} : gardes.${k} doit être « on » ou « off »${k === 'modeleAgents' ? ' ou une table type d\'agent → modèle' : ''}, pas ${JSON.stringify(v)}`);
    if (s === 'off') result.off.add(k as Garde);
  }
  return result;
}

/** Le cadence.yaml le plus proche de `start` en remontant les dossiers, ou null. */
function nearestYaml(start: string): string | null {
  for (let dir = start; ; dir = dirname(dir)) {
    const file = join(dir, 'cadence.yaml');
    if (existsSync(file)) return file;
    if (dirname(dir) === dir) return null;
  }
}

/**
 * Le réglage des gardes vu depuis `start` : celui du cadence.yaml le plus proche ; aucun fichier = tout actif. Un fichier illisible ou une clé
 * refusée laissent les gardes actives : un hook ne se tait pas sur une faute de frappe (`cadence config` et `raf check` la disent).
 */
export function gardesFrom(start: string): Gardes {
  const file = nearestYaml(start);
  try {
    return readGardes(file ?? '');
  } catch {
    return { off: new Set(), modeleAgents: { ...MODELE_AGENTS_DEFAUT } };
  }
}
