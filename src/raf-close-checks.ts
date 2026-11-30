import { readOrchestrateConfig } from './config.js';
import { gitRoot } from './git.js';
import { redAcceptations } from './orchestrate/accept.js';
import { evalRefusal, filesOfCommits, readEvalEntries } from './lot-evals.js';
import { type Plan, RafError } from './plan.js';
import { lotWork } from './audit.js';

/**
 * Un lot clos avec une acceptation à vert: false bloque les vagues suivantes du dépôt (verrou des tests d'acceptation, L366) :
 * `raf done` le refuse, ou avec `--force` n'en fait qu'un avertissement sur `warn`.
 */
export function refuseRedAcceptation(root: string, configPath: string, lotId: string, force: boolean, warn: (line: string) => void): void {
  const repo = gitRoot(root) ?? root;
  let dir: string | null = null;
  try {
    dir = readOrchestrateConfig(configPath).spec.dir;
  } catch {
    // un cadence.yaml illisible ne doit pas empêcher de clore un lot : `cadence check` en parle
  }
  const red = dir === null ? undefined : redAcceptations(repo, dir).find((a) => a.lot === lotId);
  if (!red) return;
  const text = `${lotId} : ${red.path} est à vert: false — clos ainsi, le lot bloquerait les vagues suivantes du dépôt (verrou des tests d'acceptation) ; cadence spec green ${lotId} lance la commande d'acceptation et pose vert: true`;
  if (!force) throw new RafError(`${text} (--force pour passer outre)`);
  warn(`avertissement : ${text}`);
}

/**
 * Un lot dont les commits de travail touchent un fichier que couvre un cas d'éval du plugin (clé `evals` de cadence.yaml) n'est pas clos
 * tant que ce cas n'a pas de verdict vert pour le contenu actuel de ses fichiers (L755, D-26 : L744 vu rouge par l'éval 7 h après sa clôture,
 * à la publication de 2.0.12). `cadence eval <lot>` rejoue les cas. Un plan en lecture seule ne lit pas git : rien à refuser. `--force` n'en fait qu'un avertissement.
 */
export function refuseUnevaluatedPlugin(c: { root: string; configPath: string; plan: Plan; lot: string; force: boolean; warn: (line: string) => void }): void {
  if (c.plan.readonly) return;
  let entries: ReturnType<typeof readEvalEntries>;
  try {
    entries = readEvalEntries(c.configPath);
  } catch (e) {
    // Revue L755 : une clé evals mal formée ne coupe plus la porte en silence (avant : aucune entrée, lot clos sans éval ni avertissement).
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
