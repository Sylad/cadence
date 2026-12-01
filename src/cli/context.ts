// Le contexte commun des commandes de raf et de cadence (L488, sorti de cli.ts) : les options, ce que dispatch construit, les assistants partagés.
import { parseArgs } from 'node:util';
import { OPTIONS_RAF } from '../../scripts/options-raf.mjs';
import { dirname, join, relative, resolve } from 'node:path';
import { defaultPlan, PLAN_DEFAULT, PLAN_LEGACY, readPlanConfig } from '../plan-config.js';
import { readNewsConfig } from '../news-config.js';
import type { Day } from '../dates.js';
import { shellQuote } from '../deliver.js';
import { gitCommonDir, gitRoot, isTracked } from '../git.js';
import { publicTitleTooLong } from '../news.js';
import { type Lot, Plan, RafError } from '../plan.js';
import { dryLoaded } from '../plan-dry.js';

export interface Io {
  cwd: string;
  env: NodeJS.ProcessEnv;
  out: (line: string) => void;
  err: (line: string) => void;
  /** Avis qui ne sont pas des erreurs (plan hérité, L246) ; absent : `err`. `session --all` y met la vraie sortie d'erreur, pas sa sortie standard. */
  notice?: (line: string) => void;
  now: () => Date;
  /** Entrée standard, lue en entier (hook pre-push, L405) ; absent : le descripteur 0. */
  stdin?: () => string;
}

/** Les options de la ligne de commande, toutes commandes confondues : la table partagée avec cadence run (scripts/options-raf.mjs, revue L748). */
const OPTIONS = OPTIONS_RAF;

export function parseCli(argv: string[]) {
  return parseArgs({ args: argv, allowPositionals: true, options: OPTIONS });
}

export type Values = ReturnType<typeof parseCli>['values'];

/** Ce que toute commande reçoit : la ligne de commande lue, l'horloge et la racine du dépôt. */
export interface EarlyCtx {
  rest: string[];
  values: Values;
  io: Io;
  today: Day;
  root: string;
}

/** Ce que reçoit une commande qui lit le plan : où il est, comment le charger, et les refus communs. */
export interface Ctx extends EarlyCtx {
  command: string;
  configPath: string;
  planConfig: ReturnType<typeof readPlanConfig>;
  planPath: string;
  /** Le plan désigné par --file, RAF_FILE ou plan: ; absent quand le défaut est pris. */
  chosen: string | undefined;
  loadPlan: () => Plan;
  newsDir: string;
  refuseLongTitle: (text: string, hint?: string) => void;
  need: (n: number, usage: string) => void;
}

/** Le contexte d'une commande qui lit le plan : ce que dispatch construit une fois, après les commandes qui n'en ont pas besoin. */
export function buildCtx(base: EarlyCtx & { command: string }): Ctx {
  const { command, rest, values, io, root } = base;
  // cadence.yaml peut dire où est le plan et, s'il est tenu par un autre outil, comment le lire.
  const configPath = resolve(io.cwd, values.config ?? join(root, 'cadence.yaml'));
  // Installer les skills ou le hook ne lit pas le plan : un cadence.yaml fautif ne doit pas l'empêcher.
  const installing = command === 'skills' || (command === 'hook' && rest[0] === 'install');
  const planConfig = installing ? null : readPlanConfig(configPath, root);
  // Le défaut (ni --file, ni RAF_FILE, ni plan:) : .cadence/raf.yaml, ou le docs/plan/raf.yaml hérité, dont le déplacement est proposé sur stderr (L246).
  // --file et RAF_FILE se lisent depuis le dossier courant ; le plan: de cadence.yaml, depuis la racine du dépôt où est ce fichier.
  const chosen = values.file ?? io.env.RAF_FILE ?? planConfig?.path;
  const fallback = chosen === undefined ? defaultPlan(root) : null;
  const planPath = resolve(io.cwd, values.file ?? io.env.RAF_FILE ?? (planConfig?.path !== undefined ? resolve(root, planConfig.path) : fallback!.path));
  if (fallback?.legacy && !installing) (io.notice ?? io.err)(legacyPlanLine(root, fallback.legacy));
  const loadPlan = () => dryLoaded(planPath, () => Plan.load(planPath, { ...planConfig?.settings, config: configPath }));
  const newsDir = newsDirOf(root, values.dir, io);
  // Limite DÉCLARÉE (news.publicTitleMax) : sans clé, seul « raf check » avertit ; avec, la pose d'un titre public est refusée.
  const refuseLongTitle = (text: string, hint = '') => {
    const max = readNewsConfig(configPath).publicTitleMax;
    const m = max === undefined ? null : publicTitleTooLong(text, max);
    if (m) throw new RafError(m + hint);
  };
  const need = (n: number, usage: string) => {
    if (rest.length < n) throw new RafError(`usage : raf ${usage}`);
  };
  return { ...base, configPath, planConfig, planPath, chosen, loadPlan, newsDir, refuseLongTitle, need };
}

/**
 * L807 : dans une session de `cadence run` (CADENCE_CLONE, posé par le run pour sa session), le worktree du run quand la commande est lancée depuis un
 * autre arbre du même dépôt — l'arbre principal, après un `cd` de la session. Le 22-11 (warhammer L98 r1), `news new` y a laissé un squelette d'entrée
 * qui a fait refuser l'intégration du run. Ailleurs (pas de run, autre dépôt, déjà dans le worktree) : null, la racine du dossier courant fait foi.
 */
function runClone(root: string, io: Io): string | null {
  const clone = io.env.CADENCE_CLONE;
  if (!clone || resolve(clone) === resolve(root)) return null;
  try {
    return gitCommonDir(clone) === gitCommonDir(root) ? resolve(clone) : null;
  } catch {
    return null;
  }
}

/** Le dossier des Nouveautés : `--dir` depuis le dossier courant, sinon docs/nouveautes du worktree du run (L807) ou de la racine du dépôt. */
function newsDirOf(root: string, dir: string | undefined, io: Io): string {
  return resolve(io.cwd, dir ?? join(runClone(root, io) ?? root, 'docs/nouveautes'));
}

/** `--verbose` (L453) : la ligne `id  état  titre entier` du lot touché par `done`, `ux`, `review`, `note`, `move`, `public` ; sans lui, rien de plus (une sous-tâche n'a pas de ligne). */
export function touchedLot(plan: Plan, id: string, verbose: boolean | undefined, io: Io): void {
  const lot = verbose ? plan.lots().find((l) => l.id === id) : undefined;
  if (lot) io.out(`${lot.id}  ${lot.status}  ${lot.title}`);
}

export function knownLot(plan: Plan, id: string, subtask: string): Lot {
  const lot = plan.lots().find((l) => l.id === id);
  if (!lot) throw new RafError(id.includes('/') ? `${subtask} : ${id}` : `lot inconnu : ${id}`);
  return lot;
}

/** Le plan, relatif à la racine du dépôt git (comme les fichiers d'un commit), séparateurs `/`. */
export function planFileIn(root: string, planPath: string): string {
  return relative(gitRoot(root) ?? root, planPath).split('\\').join('/');
}

/**
 * La ligne stderr d'un docs/plan/raf.yaml hérité : le déplacement proposé (jamais fait), ou l'avertissement quand .cadence/raf.yaml existe aussi.
 * La commande proposée commence par `cd <racine>` : elle s'exécute telle quelle depuis n'importe quel dossier (et non depuis la racine
 * seulement) et, sous `session --all`, elle nomme le projet dont il s'agit.
 */
function legacyPlanLine(root: string, legacy: 'read' | 'ignored'): string {
  if (legacy === 'ignored') return `raf: ${PLAN_LEGACY} est ignoré : ${PLAN_DEFAULT} existe aussi et fait foi (supprimer ou fusionner l'ancien)`;
  return `raf: ${PLAN_LEGACY} est l'ancien emplacement du plan ; le déplacer : cd ${shellQuote(root)} && mkdir -p ${dirname(PLAN_DEFAULT)} && ${gitRoot(root) && isTracked(root, PLAN_LEGACY) ? 'git mv' : 'mv'} ${PLAN_LEGACY} ${PLAN_DEFAULT}`;
}

