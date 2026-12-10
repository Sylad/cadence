// L922 (D-43) : la clé `gardes:` de cadence.yaml. Chaque garde du greffon (hooks/hooks.json) lit son réglage dans le cadence.yaml le plus proche en
// remontant les dossiers depuis celui de la session (le premier qui porte la clé `gardes:`). Opt-in (revue L922/t13) : sans clé `gardes:`, aucune garde
// n'est active ; une garde ne joue que sous `gardes.<nom>: on` (ou une table pour modeleAgents). cadence sert aussi à d'autres comptes : rien ne s'y
// active sans qu'on l'ait demandé. `cadence init` pose chaque réglage à `on`, commenté.
import { existsSync, readFileSync } from 'node:fs';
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

/** `on` : les gardes demandées ; une garde absente de l'ensemble ne joue pas. */
interface Gardes { on: Set<Garde>; modeleAgents: Record<string, string> }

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

/** Aucune garde active : pas de clé `gardes:`, ou un réglage illisible. */
const aucune = (): Gardes => ({ on: new Set(), modeleAgents: { ...MODELE_AGENTS_DEFAUT } });

/** Clé `gardes:` d'un cadence.yaml : les gardes demandées (`on`) et la table des modèles d'agents ; absente = aucune garde active. */
export function readGardes(file: string): Gardes {
  const g = readYamlKey(file, 'gardes');
  const result = aucune();
  if (g == null) return result;
  if (!isObject(g)) throw new RafError(`${file} : gardes doit être un objet { ${GARDES.join(', ')} }`);
  for (const [k, v] of Object.entries(g)) {
    if (!(GARDES as readonly string[]).includes(k)) throw new RafError(`${file} : gardes.${k} inconnu (attendu : ${GARDES.join(', ')})`);
    if (k === 'modeleAgents' && isObject(v)) {
      result.modeleAgents = tableModeles(file, v);
      result.on.add('modeleAgents');
      continue;
    }
    const s = onOff(v);
    if (!s) throw new RafError(`${file} : gardes.${k} doit être « on » ou « off »${k === 'modeleAgents' ? ' ou une table type d\'agent → modèle' : ''}, pas ${JSON.stringify(v)}`);
    if (s === 'on') result.on.add(k as Garde);
  }
  return result;
}

/** Le cadence.yaml le plus proche de `start` qui porte la clé `gardes:`, en remontant les dossiers (un projet sans la clé suit son dossier de lead), ou null. */
function nearestYaml(start: string): string | null {
  for (let dir = start; ; dir = dirname(dir)) {
    const file = join(dir, 'cadence.yaml');
    if (existsSync(file) && /^gardes\s*:/m.test(readFileSync(file, 'utf8'))) return file;
    if (dirname(dir) === dir) return null;
  }
}

/**
 * Le réglage des gardes vu depuis `start` : celui du cadence.yaml le plus proche qui porte `gardes:` ; aucun = aucune garde active. Un fichier
 * illisible ou une clé refusée n'activent rien non plus (opt-in) : `cadence config set` nomme la faute, `cadence init --verifier` dit les gardes actives.
 */
export function gardesFrom(start: string): Gardes {
  const file = nearestYaml(start);
  if (!file) return aucune();
  try {
    return readGardes(file);
  } catch {
    return aucune();
  }
}
