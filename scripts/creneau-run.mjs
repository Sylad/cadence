// La ligne « créneau libre » de la fin d'un cadence run intégré (v2/src/run/creneau.ts, L927) : la lecture de lead.chain et le titre du lot.
// Un lead.chain que le tour du lead refuse (src/lead/lead.ts readLeadChain) était lu comme « on » ; il est rendu comme un refus (L958).
// JavaScript sans autre dépendance que yaml, comme scripts/attente-fin-run.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

/** Les valeurs de lead.chain que readLeadChain accepte (absente : on) ; undefined pour une autre. */
const valeurChain = (c) => (c == null || c === 'on' || c === true ? 'on' : c === 'off' || c === false ? 'off' : undefined);

/**
 * `lead.chain` du cadence.yaml de `parent`, lu comme readLeadChain : null sans cadence.yaml (pas un dossier de lead) ; une valeur que le tour
 * refuse (ni on/off ni true/false, `lead` qui n'est pas une table, yaml illisible) rend `{ refus }`, jamais « on ».
 */
export function enchainement(parent) {
  const f = join(parent, 'cadence.yaml');
  if (!existsSync(f)) return null;
  let lead;
  try {
    lead = parse(readFileSync(f, 'utf8'))?.lead;
  } catch (x) {
    return { refus: `${f} illisible : ${String(x.message).split('\n')[0]}` };
  }
  if (lead == null) return 'on';
  if (typeof lead !== 'object' || Array.isArray(lead)) return { refus: `${f} : lead doit être une table, pas ${JSON.stringify(lead)}` };
  return valeurChain(lead.chain) ?? { refus: `${f} : lead.chain doit être « on » ou « off », pas ${JSON.stringify(lead.chain)}` };
}

/** Le titre d'un lot dans la ligne de fin : première ligne, au plus TITRE_MAX caractères, coupé d'un « … » (un titre du plan dépasse souvent 300). */
export const TITRE_MAX = 80;
export function titreCourt(t) {
  const l = [...String(t).split('\n')[0]];
  return l.length > TITRE_MAX ? `${l.slice(0, TITRE_MAX - 1).join('').trimEnd()}…` : l.join('');
}
