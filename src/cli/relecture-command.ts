// cadence relecture <lot> --brief <fichier> [--rapport <fichier>] [--passe n] (L1059) : le second relecteur externe de review.second, lancé par le lead
// en parallèle de la revue, sur le même brief. Clé absente : une ligne, aucun appel. Sortie 0 une fois la décision prise : le lot n'est jamais bloqué.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { RafError } from '../plan/plan.js';
import { readYamlKey } from '../config/yaml-keys.js';
import { lireRevue } from '../../scripts/revue-conseillee.mjs';
import { fichiersARelire, relire } from '../review/second-reviewer.js';
import { knownLot, type Ctx } from './context.js';

const USAGE = 'relecture <lot> --brief <fichier> [--rapport <fichier>] [--passe n]';

/** `--passe` lu : undefined sans l'option, un entier ≥ 1 sinon. */
function passeDonnee(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!(Number.isInteger(n) && n >= 1)) throw new RafError(`--passe invalide : ${v} (un entier ≥ 1)`);
  return n;
}

/** Le réglage `review.second` du cadence.yaml du dépôt ; undefined sans la clé, RafError si elle est mal formée. */
function reglageSecond(configPath: string) {
  try { return lireRevue(readYamlKey(configPath, 'review'), configPath).second; } catch (e) { throw new RafError((e as Error).message); }
}

/** Le brief (chemin absolu, exigé dès que la clé est déclarée) et le rapport (par défaut à côté du brief). */
function fichiers(declare: boolean, brief: string | undefined, rapport: string | undefined, cwd: string): { brief: string; rapport: string } {
  if (declare && !brief) throw new RafError(`usage : cadence ${USAGE} (le brief de la revue, le même pour les deux relecteurs)`);
  const b = brief ? resolve(cwd, brief) : '';
  if (declare && !existsSync(b)) throw new RafError(`brief introuvable : ${b}`);
  return { brief: b, rapport: rapport ? resolve(cwd, rapport) : b.replace(/(\.[^./]*)?$/, '.second-relecteur.md') };
}

export async function cmdRelecture(c: Ctx): Promise<number> {
  const { rest, values, io, root, loadPlan, need, configPath } = c;
  need(1, USAGE);
  const reglage = reglageSecond(configPath);
  const plan = loadPlan();
  const id = rest[0]!;
  const lot = knownLot(plan, id, 'la relecture se fait par lot, pas par sous-tâche');
  const passe = passeDonnee(values.passe);
  const f = fichiers(!!reglage, values.brief, values.rapport, io.cwd);
  const lignes = await relire(
    reglage, { visible: !!(lot.visible || lot.screen), fichiers: reglage ? fichiersARelire(plan, root, id) : [], ...(passe ? { passe } : {}) },
    { root, lot: id, ...f, env: io.env, now: io.now() });
  for (const l of lignes) io.out(l);
  return 0;
}
