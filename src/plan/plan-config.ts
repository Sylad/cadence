import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDay } from '../dates.js';
import { readExtras, readRequirePlanned } from './plan-extras.js';
import { readQaSettings } from '../config/qa-keys.js';
import { planCommitProblem } from './plan-commit.js';
import { readDerived, readOnWrite } from '../config/config-onwrite.js';
import { parseStates } from './plan-states.js';
import { isObject, list, readYamlFile } from '../config/yaml-keys.js';
import { FORMAT_KEYS } from '../../scripts/plan-lecture-seule.mjs'; // les clés d'un plan d'un autre outil, partagées avec cadence run (L1005)
import { FIELDS, Plan, RafError, readIdPattern, STATUSES, type Field, type PlanFormat, type PlanSettings, type Status } from './plan.js';

interface PlanConfig {
  /** Chemin du plan, relatif à la racine du dépôt. */
  path?: string;
  /** Commande qui crée un lot dans un plan en lecture seule (`plan.add`) : `{title}` y est remplacé par le titre, entre guillemets. */
  add?: string;
  /**
   * Gabarit du message des commits de plan écrits par cadence (`plan.commit`) : {lot}, {action} (un mot d'avant 3.0.0 est accepté et retiré, plan-commit.ts).
   * Absent : le message par défaut.
   */
  commit?: string;
  settings: PlanSettings;
}

const KEYS = ['path', 'project', 'since', 'ignore', 'files', 'lots', 'fields', 'statuses', 'estimates', 'deliveredStatuses', 'integratedStatuses', 'add', 'onWrite', 'commit', 'states', 'transitions', 'doneState', 'deliveredState', 'blockedState', 'extras', 'idPattern', 'requirePlanned', 'journal', 'generated', 'regenerate'];


/**
 * Clé `plan:` de cadence.yaml : où est le plan et, s'il est tenu par un autre outil, comment le lire.
 * `root` : la racine du dépôt de travail (celle du CLI), d'où se résout un chemin absolu de `qa.expectations`.
 * Null quand le fichier ou la clé manque — le plan est alors .cadence/raf.yaml (ou docs/plan/raf.yaml hérité) au format de raf.
 */
export function readPlanConfig(file: string, root?: string): PlanConfig | null {
  const raw = readYamlFile(file);
  if (raw === undefined) return null;
  const doc = raw as { plan?: unknown; qa?: unknown } | null;
  const qaSettings = readQaSettings(doc?.qa, file, root);
  const p = doc?.plan;
  if (p == null) return Object.keys(qaSettings).length ? { settings: qaSettings } : null;
  const bad = (what: string) => new RafError(`${file} : plan.${what}`);
  if (typeof p === 'string' && p.trim() !== '') return { path: p, settings: qaSettings };
  if (!isObject(p)) throw new RafError(`${file} : plan doit être un chemin ou un objet`);
  for (const k of Object.keys(p)) if (!KEYS.includes(k)) throw bad(`${k} inconnu (attendu : ${KEYS.join(', ')})`);

  const settings: PlanSettings = { ...qaSettings };
  if (p.project != null) settings.project = String(p.project);
  if (p.since != null) {
    if (!isDay(p.since)) throw bad(`since « ${String(p.since)} » n'est pas une date AAAA-MM-JJ`);
    settings.since = p.since;
  }
  if (p.ignore != null) settings.ignore = list(p.ignore);
  if (p.files != null) settings.files = list(p.files);
  if (p.onWrite != null) settings.onWrite = readOnWrite(p.onWrite, root ?? dirname(resolve(file)), bad);
  if (FORMAT_KEYS.some((k) => p[k] != null)) settings.format = parseFormat(p, bad);
  Object.assign(settings, parseStates(p, bad, settings.format !== undefined), readExtras(p.extras, !!settings.format, bad), readIdPattern(p.idPattern, bad),
    readRequirePlanned(p.requirePlanned, settings.format !== undefined, bad), readDerived(p, bad));
  if (p.path != null && String(p.path).trim() === '') throw bad('path est vide');
  if (p.add != null && (typeof p.add !== 'string' || !p.add.includes('{title}'))) throw bad('add doit être une commande qui contient {title}');
  if (p.commit != null) {
    const problem = typeof p.commit === 'string' ? planCommitProblem(p.commit) : 'doit être un gabarit de message';
    if (problem) throw bad(`commit ${problem}`);
  }
  return {
    ...(p.path != null ? { path: String(p.path) } : {}), ...(p.add != null ? { add: String(p.add) } : {}),
    ...(p.commit != null ? { commit: String(p.commit) } : {}), settings,
  };
}

export const PLAN_DEFAULT = '.cadence/raf.yaml';
export const PLAN_LEGACY = 'docs/plan/raf.yaml';

/** Le refus d'un projet dont le plan n'est qu'à l'ancien emplacement : plus lu depuis 3.1.0, `cadence migrate` le déplace. */
export const planHeriteRefuse = (root: string): RafError =>
  new RafError(`le plan est à l'ancien emplacement ${PLAN_LEGACY}, qui n'est plus lu depuis 3.1.0 : cadence migrate le déplace vers ${PLAN_DEFAULT} (dans ${root})`);

/**
 * Le plan par défaut d'un projet : .cadence/raf.yaml, versionné et jamais publié avec docs/. Un docs/plan/raf.yaml hérité n'est plus lu : seul, il est
 * refusé (planHeriteRefuse) ; à côté de .cadence/raf.yaml, il est ignoré (`ignored`, c'est à l'appelant d'en parler).
 */
export function defaultPlan(root: string): { path: string; ignored: boolean } {
  const legacy = existsSync(join(root, PLAN_LEGACY));
  if (existsSync(join(root, PLAN_DEFAULT))) return { path: join(root, PLAN_DEFAULT), ignored: legacy };
  if (legacy) throw planHeriteRefuse(root);
  return { path: join(root, PLAN_DEFAULT), ignored: false };
}

/**
 * Le chargeur du plan du projet dont `root` est la racine : le `cadence.yaml` est lu tout de suite (une erreur sort ici), le plan à
 * chaque appel. Une seule lecture de « où est le plan et comment le lire » pour `lead tour`, `cadence suivant` et les commandes du lead.
 */
export function planLoader(root: string): () => Plan {
  const configPath = join(root, 'cadence.yaml');
  const planConfig = readPlanConfig(configPath, root);
  // Le défaut est résolu à chaque appel : un plan déplacé (git mv) entre deux lectures est suivi.
  return () => Plan.load(planConfig?.path ? resolve(root, planConfig.path) : defaultPlan(root).path, { ...planConfig?.settings, config: configPath });
}

/** Le chargeur d'un fichier de plan quelconque avec les réglages du projet `root` (format d'un plan en lecture seule compris) : un plan lu à une révision. */
export function planFileLoader(root: string): (path: string) => Plan {
  const configPath = join(root, 'cadence.yaml');
  const planConfig = readPlanConfig(configPath, root);
  return (path) => Plan.load(path, { ...planConfig?.settings, config: configPath });
}

/** Les états d'origine que le plan déclare livrés (L530) ou intégrés (L1329) : chacun doit être traduit par `statuses`. */
function lireEtatsDorigine(p: Record<string, unknown>, format: PlanFormat, bad: (what: string) => RafError): void {
  for (const key of ['deliveredStatuses', 'integratedStatuses'] as const) {
    const etats = list(p[key]);
    for (const s of etats) if (!Object.hasOwn(format.statuses, s)) throw bad(`${key} : « ${s} » n'est pas un état de plan.statuses`);
    if (etats.length) format[key] = etats;
  }
}

function parseFormat(p: Record<string, unknown>, bad: (what: string) => RafError): PlanFormat {
  const format: PlanFormat = { lots: p.lots == null ? 'lots' : String(p.lots), fields: {}, statuses: {}, estimates: {} };
  for (const key of ['fields', 'statuses', 'estimates']) if (p[key] != null && !isObject(p[key])) throw bad(`${key} doit être un objet`);

  for (const [field, keys] of Object.entries((p.fields ?? {}) as Record<string, unknown>)) {
    if (!FIELDS.includes(field as Field)) throw bad(`fields.${field} inconnu (attendu : ${FIELDS.join(', ')})`);
    format.fields[field as Field] = list(keys);
  }
  for (const [status, theirs] of Object.entries((p.statuses ?? {}) as Record<string, unknown>)) {
    if (!STATUSES.includes(status as Status)) throw bad(`statuses.${status} inconnu (attendu : ${STATUSES.join(', ')})`);
    for (const s of list(theirs)) {
      if (format.statuses[s] && format.statuses[s] !== status) throw bad(`statuses : « ${s} » correspond à deux statuts`);
      format.statuses[s] = status as Status;
    }
  }
  for (const [label, days] of Object.entries((p.estimates ?? {}) as Record<string, unknown>)) {
    if (typeof days !== 'number' || !(days > 0)) throw bad(`estimates.${label} doit être un nombre de jours positif`);
    format.estimates[label] = days;
  }
  lireEtatsDorigine(p, format, bad);
  return format;
}
