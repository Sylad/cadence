import { readPorteConfig } from '../porte/porte-config.js';
import { gitRoot } from '../git.js';
import { redAcceptations } from '../acceptation/accept.js';
import { evalRefusal, filesOfCommits, readEvalEntries } from '../lot-evals.js';
import { type Plan, RafError } from './plan.js';
import { lotWork } from './audit.js';
import { bancDu } from './banc-preuve.js';

/**
 * Un lot ne se clôt pas avec une acceptation à vert: false (verrou des tests d'acceptation) :
 * `raf done` le refuse, ou avec `--force` n'en fait qu'un avertissement sur `warn`.
 */
export function refuseRedAcceptation(root: string, configPath: string, lotId: string, force: boolean, warn: (line: string) => void): void {
  const repo = gitRoot(root) ?? root;
  let dir: string | null = null;
  try {
    dir = readPorteConfig(configPath).spec.dir;
  } catch {
    // un cadence.yaml illisible ne doit pas empêcher de clore un lot : `cadence check` en parle
  }
  const red = dir === null ? undefined : redAcceptations(repo, dir).find((a) => a.lot === lotId);
  if (!red) return;
  const text = `${lotId} : ${red.path} est à vert: false — clos ainsi, ses tests restent hors de la suite ordinaire et de la CI ; cadence spec green ${lotId} lance la commande d'acceptation et pose vert: true`;
  if (!force) throw new RafError(`${text} (--force pour passer outre)`);
  warn(`avertissement : ${text}`);
}

/**
 * Un lot dont les commits de travail touchent un fichier que couvre un cas d'éval du plugin (clé `evals` de cadence.yaml) n'est pas clos
 * tant que ce cas n'a pas de verdict vert pour le contenu actuel de ses fichiers : sinon un lot clos ne se découvre rouge qu'à l'éval
 * de la publication. `cadence eval <lot>` rejoue les cas. Un plan en lecture seule ne lit pas git : rien à refuser. `--force` n'en fait qu'un avertissement.
 */
export function refuseUnevaluatedPlugin(c: { root: string; configPath: string; plan: Plan; lot: string; force: boolean; warn: (line: string) => void }): void {
  if (c.plan.readonly) return;
  let entries: ReturnType<typeof readEvalEntries>;
  try {
    entries = readEvalEntries(c.configPath);
  } catch (e) {
    // Une clé evals mal formée ne coupe pas la porte en silence (sinon : aucune entrée, lot clos sans éval ni avertissement).
    if (!(e instanceof RafError)) throw e;
    const bad = `${c.lot} : la porte des cas d'éval du plugin ne peut pas juger le lot, ${e.message} — corriger la clé evals de cadence.yaml (docs/config.md), puis relancer raf done`;
    if (!c.force) throw new RafError(`${bad} (--force pour passer outre)`);
    c.warn(`avertissement : ${bad}`);
    return;
  }
  if (!entries.length) return;
  const repo = gitRoot(c.root) ?? c.root;
  const text = evalRefusal(repo, entries, c.lot, filesOfCommits(repo, lotWork(c.plan, c.root, c.lot).map((w) => w.sha)));
  if (!text) return;
  if (!c.force) throw new RafError(`${text} (--force pour passer outre)`);
  c.warn(`avertissement : ${text}`);
}

/** L1136 : un lot qui cite le banc ne se clôt pas sans preuve de banc à son dernier commit (`bancDu`) ; `--force` n'en fait qu'un avertissement. */
export function refuseBancDu(c: { root: string; plan: Plan; lot: string; force: boolean; warn: (line: string) => void }): void {
  const text = bancDu(c.plan, gitRoot(c.root) ?? c.root, c.lot);
  if (!text) return;
  if (!c.force) throw new RafError(`${text} (--force pour passer outre)`);
  c.warn(`avertissement : ${text}`);
}
