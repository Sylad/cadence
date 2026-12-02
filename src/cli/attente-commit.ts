// L894 : chaque écriture jouée depuis le plan en attente devient son propre commit de plan, dans l'ordre, au message habituel de raf (gabarit `plan.commit`).
// Vécu 26-11 (compte pro) et 29-11 : cinq écritures (revue, deux add, done, add) appliquées en un seul diff non commité de .cadence/raf.yaml, commité
// ensuite à la main par le lead. Un commit refusé arrête l'application : l'écriture jouée reste dans l'arbre, les suivantes restent en attente.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { ARCHIVE_DIR } from '../archive.js';
import { commitPaths, git, gitRoot } from '../git.js';
import { PLAN_ACTIONS, planCommitMessage } from '../plan-commit.js';
import type { Plan } from '../plan.js';
import { commitRegistryWrites, registryDirt } from './demande-commit.js';

/** L'action que le commit d'une écriture nomme, par commande de raf ; une autre commande : « <commande> appliqué ». */
const ACTIONS: Record<string, string> = {
  add: 'ajouté', note: 'note ajoutée', start: PLAN_ACTIONS.started, done: PLAN_ACTIONS.done, drop: 'abandonné', todo: 'remis à faire',
  review: PLAN_ACTIONS.reviewRecorded, ux: PLAN_ACTIONS.uxRecorded, deliver: PLAN_ACTIONS.delivered, title: 'titre changé', status: 'état changé',
};
const pendingAction = (command: string): string => ACTIONS[command] ?? `${command} appliqué`;

/** Ce qu'il faut savoir du dépôt juste avant de jouer une écriture : chaque lot sérialisé, et l'état du registre des demandes. */
interface Before { lots: Map<string, string>; registry: Map<string, string> | null; plan: string }

/** Les fichiers du plan, de son archive et de ce que `plan.onWrite` produit que git voit modifiés ou non suivis, relatifs à la racine du dépôt. */
function planDirt(repo: string, plan: Plan): string[] {
  const dir = relative(repo, dirname(plan.path));
  const paths = [relative(repo, plan.path), ...plan.files, ...plan.produced, `${dir ? `${dir}/` : ''}${ARCHIVE_DIR}`];
  const out = git(repo, ['-c', 'core.quotepath=off', 'status', '--porcelain', '-z', '-uall', '--no-renames', '--', ...paths]);
  return out.split('\0').filter((l) => l.length > 3).map((l) => l.slice(3)).sort();
}

/** L954 : le contenu des fichiers du plan que git voit modifiés : comparé avant et après une écriture, il dit si elle a touché un plan déjà modifié. */
function planContent(repo: string | null, plan: Plan | null): string {
  if (!repo || !plan) return '';
  return JSON.stringify(planDirt(repo, plan).map((f) => [f, existsSync(join(repo, f)) ? readFileSync(join(repo, f), 'utf8') : null]));
}

/** Chaque lot sérialisé sans ses sous-tâches, et chaque sous-tâche à part (clé `<lot>\0<tâche>`, un id de lot pouvant contenir « / »). */
function lotsOf(plan: Plan | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const { tasks, ...lot } of plan?.lots() ?? []) {
    out.set(lot.id, JSON.stringify(lot));
    for (const t of tasks ?? []) out.set(`${lot.id}\0${t.id}`, JSON.stringify(t));
  }
  return out;
}

/**
 * Les lots et sous-tâches qu'une écriture a créés ou changés ; à défaut, l'argument qu'elle vise (`raf note L3 …` → L3), ou sa commande.
 * L1007 : le lot n'est nommé que s'il change lui-même (il couvre alors ses sous-tâches) ; une sous-tâche seule passée à done donne
 * « L812/t1 terminé », plus « L812 terminé », qui faisait croire le lot clos (vécu 02-12, 435ab3bd).
 */
function touchedLots(before: Map<string, string>, after: Map<string, string>, argv: string[]): string {
  const changed = new Set([...after].filter(([id, l]) => before.get(id) !== l).map(([id]) => id));
  const ids = [...changed].filter((id) => !id.includes('\0') || !changed.has(id.slice(0, id.indexOf('\0')))).map((id) => id.replace('\0', '/'));
  if (ids.length) return ids.length > 3 ? `${ids.slice(0, 3).join(', ')}…` : ids.join(', ');
  return argv[1] && !argv[1].startsWith('-') ? argv[1] : (argv[0] ?? 'plan');
}

interface WriteCommitter {
  /**
   * Le plan avait déjà des modifications non commitées du lead et une écriture jouée l'a modifié : rien n'est commité de lui, et la ligne qui le dit ;
   * null sinon (L954 : une attente qui n'écrit que le registre, commité, laisse le plan du lead tel quel et ne le dit pas modifié).
   */
  readonly leadDirt: string | null;
  before(): Before;
  /** Commite ce que l'écriture `argv` a changé depuis `before` ; rend les lignes, et la raison de s'arrêter quand un commit a été refusé. */
  commit(argv: string[], before: Before): { lines: string[]; halt: string | null };
}

/** `load` relit le plan sur le disque (null s'il est illisible) ; `template` est le gabarit `plan.commit` du projet. */
export function writeCommitter(root: string, load: () => Plan | null, template: string | undefined): WriteCommitter {
  const repo = gitRoot(root), first = load();
  const dirt = repo && first ? planDirt(repo, first) : [];
  const leadDirt = dirt.length ? `le plan avait déjà des modifications non commitées (${dirt.join(', ')}) : modifié, à commiter avec elles` : null;
  let touched = false;
  return {
    get leadDirt() {
      return touched ? leadDirt : null;
    },
    before: () => {
      const plan = load();
      return { lots: lotsOf(plan), registry: registryDirt(root), plan: leadDirt ? planContent(repo, plan) : '' };
    },
    commit(argv, before) {
      const reg = commitRegistryWrites(root, before.registry, template);
      if (reg.failed) return { lines: reg.lines, halt: `registre des demandes non commité après raf ${argv.join(' ')}` };
      const plan = load();
      if (leadDirt && planContent(repo, plan) !== before.plan) touched = true;
      if (!repo || !plan || leadDirt) return { lines: reg.lines, halt: null };
      const files = planDirt(repo, plan);
      if (!files.length) return { lines: reg.lines, halt: null }; // rien d'écrit, ou la commande a commité elle-même (deliver --marquer)
      const message = planCommitMessage(template, { lot: touchedLots(before.lots, lotsOf(plan), argv), action: pendingAction(argv[0] ?? '') });
      try {
        return { lines: [...reg.lines, `plan commité ${commitPaths(repo, files, message)} : ${message}`], halt: null };
      } catch (e) {
        return { lines: [...reg.lines, `plan non commité (${(e as Error).message}) après raf ${argv.join(' ')} : ${files.join(', ')} à commiter`],
          halt: `commit du plan refusé après raf ${argv.join(' ')}` };
      }
    },
  };
}
