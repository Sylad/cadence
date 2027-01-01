// `raf add` : les contrôles des options et l'ajout du lot ou de la sous-tâche (sorti de cli.ts).
import { invalidResource, RafError, type Plan, type Screen } from '../plan/plan.js';
import type { Day } from '../dates.js';
import { parseSet } from '../plan/plan-extras.js';
import { parseWindow } from '../plan/plan-window.js';
import { citedResources, type Resources } from '../plan/resources.js';
import { refusAjoutSansTitre } from '../plan/titre-public.js';

/** Les options de `raf add` telles que `parseArgs` les rend. */
interface AddValues {
  parent?: string;
  id?: string;
  under?: string;
  estimate?: string;
  quickwin?: boolean;
  visible?: boolean;
  screen?: string;
  spec?: boolean;
  local?: boolean;
  maquette?: boolean;
  public?: string;
  every?: string;
  after?: string;
  uses?: string;
  planned?: string;
  set?: string[];
  note?: string;
}

/** `raf add --parent <lot>` : une sous-tâche, qui ne porte aucune des options d'un lot. */
function addSubTask(plan: Plan, parent: string, values: AddValues, title: string): string {
  if (values.id !== undefined) throw new RafError('--id se pose sur un lot, pas sur une sous-tâche');
  if (values.under !== undefined) throw new RafError('--under se pose sur un lot, pas sur une sous-tâche : --parent crée une sous-tâche, --under un sous-lot');
  for (const [flag, given] of [
    ['screen', values.screen !== undefined], ['spec', values.spec], ['local', values.local], ['maquette', values.maquette],
    ['public', values.public !== undefined], ['every', values.every !== undefined], ['planned', values.planned !== undefined],
  ]) {
    if (given) throw new RafError(`--${flag} se pose sur un lot, pas sur une sous-tâche`);
  }
  if (values.uses !== undefined) throw new RafError(`uses se pose sur un lot, pas sur une sous-tâche : ${parent}`);
  if (values.set !== undefined) throw new RafError(`--set se pose sur un lot, pas sur une sous-tâche : ${parent}`);
  return plan.addTask(parent, title);
}

/** Les `--uses` donnés puis les ressources que le titre cite, sans doublon ; undefined quand il n'y en a aucune. Une liste `--uses` vide est refusée. */
function usesOf(option: string | undefined, title: string, declared: Resources): string[] | undefined {
  const given = option?.split(',').map((n) => n.trim()).filter(Boolean);
  if (given?.length === 0) throw new RafError(invalidResource(''));
  const all = [...new Set([...(given ?? []), ...citedResources(title, declared)])];
  return all.length ? all : undefined;
}

/** Ce que `raf add` sait du projet : la limite des titres publics, les ressources déclarées ; `sansTitre` reçoit le refus d'un lot visible sans titre public. */
interface AddEnv { refuseLongTitle: (text: string) => void; declared: Resources; sansTitre: (refus: string) => void }

/**
 * Ajoute un lot (ou, avec `--parent`, une sous-tâche), sa première note (`--note`) avec lui, et rend son identifiant ; le plan n'est pas encore écrit.
 */
export function addLot(plan: Plan, values: AddValues, title: string, today: Day, env: AddEnv): string {
  const note = values.note?.trim();
  if (note === '') throw new RafError('--note vide : raf add "titre" --note "texte"');
  const id = values.parent ? addSubTask(plan, values.parent, values, title) : newLot(plan, values, title, today, env);
  if (note) plan.note(id, note, today);
  return id;
}

/** Un lot, qui reçoit aussi, après ses `--uses`, les ressources à chemins de `declared` que son titre cite. */
function newLot(plan: Plan, values: AddValues, title: string, today: Day, env: AddEnv): string {
  const estimate = values.estimate === undefined ? undefined : Number(values.estimate);
  if (estimate !== undefined && !(estimate > 0)) throw new RafError(`estimation invalide : ${values.estimate}`);
  const after = values.after ? values.after.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
  const every = values.every === undefined ? undefined : Number(values.every);
  if (every !== undefined && !(Number.isInteger(every) && every > 0)) throw new RafError(`périodicité invalide : ${values.every} (un nombre entier de jours)`);
  if (values.public !== undefined) env.refuseLongTitle(values.public);
  const uses = usesOf(values.uses, title, env.declared);
  const planned = values.planned === undefined ? undefined : parseWindow(values.planned);
  plan.requireWindow({ planned, every, under: values.under });
  return plan.add(title, today, {
    estimate, quickwin: values.quickwin, visible: values.visible, screen: values.screen as Screen | undefined, spec: values.spec,
    local: values.local, maquette: values.maquette, public: values.public, every, after, uses, planned, extras: parseSet(values.set), id: values.id, under: values.under,
    avantPose: () => {
      const refus = refusAjoutSansTitre(plan.lots(), title, { ...values });
      if (refus) env.sansTitre(refus);
    },
  });
}
