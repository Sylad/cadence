// raf config <lot> [--off] (L827) : déclarer un lot de config (`config: true`) sans éditer le plan à la main, puis relire la clé comme la porte la lit.
import { relative } from 'node:path';
import { lireSiPresent, lotsDeConfig } from '../../scripts/lot-de-config.mjs';
import { RafError } from '../plan/plan.js';
import type { Ctx } from './context.js';

const USAGE = 'usage : raf config <lot> [--off]';
/** Les plans où scripts/lot-de-config.mjs cherche `config: true` : ailleurs, la porte ne verrait pas la déclaration. */
const PLANS_LUS = ['.cadence/raf.yaml', 'docs/plan/raf.yaml'];

/** Les lots `config: true` tels que la porte les lit dans l'arbre de travail (scripts/lot-de-config.mjs, même fonction). */
const vusParLaPorte = (root: string): Set<string> => lotsDeConfig((f) => lireSiPresent(root, f));

/**
 * Pose `config: true` sur le lot (ou le retire avec `--off`), puis relit le plan avec la lecture de la porte : sortie 0 seulement si elle voit ce
 * qui est demandé, sinon RafError qui dit ce que la porte voit. Refusé avant toute écriture : lot inconnu, sous-tâche, lot fermé, plan en lecture seule
 * (tenu par un autre outil), plan hors des chemins que la porte lit.
 */
export function cmdLotConfig(c: Ctx): number {
  const { rest, values, io, root, loadPlan } = c;
  if (rest.length !== 1 || values.all) throw new RafError(`${USAGE} (cadence config set <clé> <valeur> --all pour cadence.yaml)`);
  const id = rest[0]!, on = !values.off;
  const plan = loadPlan();
  const rel = relative(root, plan.path).split('\\').join('/');
  if (!plan.readonly && !PLANS_LUS.includes(rel)) {
    throw new RafError(`${rel} : la porte ne lit config: true que dans ${PLANS_LUS.join(' ou ')} — rien n'est écrit`);
  }
  const ecrite = plan.readonly ? undefined : plan.rawEntries().find((e) => String(e.id) === id)?.config;
  plan.setConfig(id, on); // les refus (lecture seule, lot inconnu, sous-tâche, fermé) avant toute écriture
  if (vusParLaPorte(root).has(id) === on && (on || ecrite === undefined)) {
    io.out(on ? `${id} est déjà un lot de config (config: true dans ${rel})` : `${id} n'est pas un lot de config : rien à retirer`);
    return 0;
  }
  plan.save();
  const vu = vusParLaPorte(root).has(id);
  if (vu !== on) {
    throw new RafError(`${rel} écrit, mais la porte ${vu ? 'voit encore' : 'ne voit pas'} ${id} comme lot de config à la relecture `
      + '(scripts/lot-de-config.mjs : « config: true » indenté de 4 espaces sous « - id: » à 2) — vérifier le plan avant de commiter');
  }
  io.out(on ? `${id} : config: true écrit et relu dans ${rel} (lot de config)` : `${id} : config: retiré de ${rel}, relu (lot ordinaire)`);
  return 0;
}
