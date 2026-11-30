import { existsSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, resolve } from 'node:path';
import { parse } from 'yaml';
import { isDay, type Day } from './dates.js';
import type { ArticleRule } from './articles.js';
import type { DocSyncRule } from './docsync.js';
import { readGate } from './gate-config.js';
import { readExtras, readRequirePlanned } from './plan-extras.js';
import { readQaSettings } from './qa-keys.js';
import { planCommitProblem } from './plan-commit.js';
import { checkGenerated, readOnWrite } from './config-onwrite.js';
import { parseStates } from './plan-states.js';
import { checkTestRelated, checkTestReplay, readGateTest, type GateTest } from './porte/gate-parts.js';
import { readLanguage, type Language } from './language.js';
import { booleanKey, isObject, list, readYamlFile, readYamlKey } from './yaml-keys.js';
import { lireReferences, type References } from '../scripts/references.mjs';
import { clePorte, inconnuesDePorte, PORTE_KEYS, REFUS_DEUX_CLES } from '../scripts/cle-porte.mjs';
import { FIELDS, Plan, RafError, readIdPattern, STATUSES, type Field, type PlanFormat, type PlanSettings, type Status } from './plan.js';

interface PlanConfig {
  /** Chemin du plan, relatif à la racine du dépôt. */
  path?: string;
  /** Commande qui crée un lot dans un plan en lecture seule (`plan.add`) : `{title}` y est remplacé par le titre, entre guillemets. */
  add?: string;
  /** Gabarit du message des commits de plan écrits par cadence (`plan.commit`, L343) : {lot}, {action}, {vague}. Absent : le message d'avant. */
  commit?: string;
  settings: PlanSettings;
}

const KEYS = ['path', 'project', 'since', 'ignore', 'files', 'lots', 'fields', 'statuses', 'estimates', 'deliveredStatuses', 'add', 'onWrite', 'commit', 'states', 'transitions', 'doneState', 'deliveredState', 'blockedState', 'extras', 'idPattern', 'requirePlanned', 'journal', 'generated'];
const FORMAT_KEYS = ['lots', 'fields', 'statuses', 'estimates', 'deliveredStatuses'];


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
  Object.assign(settings, parseStates(p, bad, settings.format !== undefined), readExtras(p.extras, !!settings.format, bad), readIdPattern(p.idPattern, bad), readRequirePlanned(p.requirePlanned, settings.format !== undefined, bad), checkGenerated(p.generated, bad));
  if (p.path != null && String(p.path).trim() === '') throw bad('path est vide');
  if (p.add != null && (typeof p.add !== 'string' || !p.add.includes('{title}'))) throw bad('add doit être une commande qui contient {title}');
  if (p.commit != null) {
    const problem = typeof p.commit === 'string' ? planCommitProblem(p.commit) : 'doit être un gabarit de message';
    if (problem) throw bad(`commit ${problem}`);
  }
  return { ...(p.path != null ? { path: String(p.path) } : {}), ...(p.add != null ? { add: String(p.add) } : {}), ...(p.commit != null ? { commit: String(p.commit) } : {}), settings };
}

export const PLAN_DEFAULT = '.cadence/raf.yaml';
export const PLAN_LEGACY = 'docs/plan/raf.yaml';

/**
 * Le plan par défaut d'un projet (L246) : .cadence/raf.yaml, versionné et jamais publié avec docs/ ; un docs/plan/raf.yaml hérité
 * reste le plan tant qu'il n'est pas déplacé et que .cadence/raf.yaml n'existe pas. `legacy` : le plan hérité existe (lu, ou ignoré
 * quand les deux existent) — c'est à l'appelant d'en parler.
 */
export function defaultPlan(root: string): { path: string; legacy: 'read' | 'ignored' | null } {
  const legacy = existsSync(join(root, PLAN_LEGACY));
  if (existsSync(join(root, PLAN_DEFAULT))) return { path: join(root, PLAN_DEFAULT), legacy: legacy ? 'ignored' : null };
  return { path: join(root, legacy ? PLAN_LEGACY : PLAN_DEFAULT), legacy: legacy ? 'read' : null };
}

/**
 * Le chargeur du plan du projet dont `root` est la racine : le `cadence.yaml` est lu tout de suite (une erreur sort ici), le plan à
 * chaque appel. Une seule lecture de « où est le plan et comment le lire » pour l'orchestrateur, `lead tour` et le tirage de `--continue`.
 */
export function planLoader(root: string): () => Plan {
  const configPath = join(root, 'cadence.yaml');
  const planConfig = readPlanConfig(configPath, root);
  // Le défaut est résolu à chaque appel : un plan déplacé (git mv) pendant une vague est suivi.
  return () => Plan.load(planConfig?.path ? resolve(root, planConfig.path) : defaultPlan(root).path, { ...planConfig?.settings, config: configPath });
}

/** Le chargeur d'un fichier de plan quelconque avec les réglages du projet `root` (format d'un plan en lecture seule compris) : un plan lu à une révision (L978). */
export function planFileLoader(root: string): (path: string) => Plan {
  const configPath = join(root, 'cadence.yaml');
  const planConfig = readPlanConfig(configPath, root);
  return (path) => Plan.load(path, { ...planConfig?.settings, config: configPath });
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
  const delivered = list(p.deliveredStatuses);
  for (const s of delivered) if (!Object.hasOwn(format.statuses, s)) throw bad(`deliveredStatuses : « ${s} » n'est pas un état de plan.statuses`);
  if (delivered.length) format.deliveredStatuses = delivered;
  return format;
}

interface NewsConfig {
  /** Longueur maximale (caractères) d'un titre public, celle que la page Plan du site applique au build. Absente : aucune limite déclarée. */
  publicTitleMax?: number;
}

/** Clé `news:` de cadence.yaml. */
export function readNewsConfig(file: string): NewsConfig {
  const n = readYamlKey(file, 'news');
  if (n == null) return {};
  if (!isObject(n)) throw new RafError(`${file} : news doit être un objet { publicTitleMax }`);
  for (const k of Object.keys(n)) if (k !== 'publicTitleMax') throw new RafError(`${file} : news.${k} inconnu (attendu : publicTitleMax)`);
  if (n.publicTitleMax == null) return {};
  if (typeof n.publicTitleMax !== 'number' || !Number.isInteger(n.publicTitleMax) || n.publicTitleMax < 1) throw new RafError(`${file} : news.publicTitleMax : nombre entier de caractères (≥ 1) attendu`);
  return { publicTitleMax: n.publicTitleMax };
}

interface HookConfig {
  /** Que faire d'un commit qui cite un lot encore todo : l'avertir (défaut), le refuser, ou démarrer le lot dans le commit. */
  autostart?: 'warn' | 'refuse' | 'start';
  /** Que faire d'un commit `fix(` qui change un identifiant de src/ cité par une ligne de doc ou d'aide qu'il ne touche pas (L648) : l'avertir ou le refuser ; absent, rien. */
  docs?: 'warn' | 'refuse';
}

const AUTOSTART = ['warn', 'refuse', 'start'];
const HOOK_DOCS = ['warn', 'refuse'];

/** Clé `hook:` de cadence.yaml. */
export function readHookConfig(file: string): HookConfig {
  const h = readYamlKey(file, 'hook');
  if (h == null) return {};
  if (!isObject(h)) throw new RafError(`${file} : hook doit être un objet { autostart, docs }`);
  for (const k of Object.keys(h)) if (k !== 'autostart' && k !== 'docs') throw new RafError(`${file} : hook.${k} inconnu (attendu : autostart, docs)`);
  const a = h.autostart;
  const d = h.docs;
  if (a != null && (typeof a !== 'string' || !AUTOSTART.includes(a))) throw new RafError(`${file} : hook.autostart : ${AUTOSTART.join(', ')} attendu`);
  if (d != null && (typeof d !== 'string' || !HOOK_DOCS.includes(d))) throw new RafError(`${file} : hook.docs : ${HOOK_DOCS.join(', ')} attendu`);
  return { ...(a != null ? { autostart: a as HookConfig['autostart'] } : {}), ...(d != null ? { docs: d as HookConfig['docs'] } : {}) };
}

interface SessionConfig {
  /** Commande sh, à la racine du dépôt, dont la sortie complète « cadence session start ». */
  start?: string;
  /** Idem pour « cadence session close ». */
  close?: string;
  /** Motifs (chemin ou `*` dans un nom ; `~` et chemins relatifs à la racine admis) des fichiers de travail à proposer au nettoyage de clôture. */
  clean?: string[];
  /** Âge, en jours, au-delà duquel un élément de `clean` est jugé périmé (7 par défaut). */
  cleanDays?: number;
}

/**
 * Clé `session:` de cadence.yaml : les faits propres au projet (son script de reprise, de clôture),
 * joués par cadence au lieu d'être remplacés.
 */
export function readSessionConfig(file: string): SessionConfig {
  const s = readYamlKey(file, 'session');
  if (s == null) return {};
  if (!isObject(s)) throw new RafError(`${file} : session doit être un objet { start, close, clean, cleanDays }`);
  const config: SessionConfig = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'clean') {
      if (!Array.isArray(v) || v.some((p) => typeof p !== 'string' || !p.trim())) throw new RafError(`${file} : session.clean : liste de motifs non vides attendue`);
      config.clean = v.map((p: string) => p.trim());
    } else if (k === 'cleanDays') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new RafError(`${file} : session.cleanDays : nombre entier de jours (≥ 1) attendu`);
      config.cleanDays = v;
    } else if (k === 'start' || k === 'close') {
      if (typeof v !== 'string' || !v.trim()) throw new RafError(`${file} : session.${k} : commande non vide attendue`);
      config[k] = v.trim();
    } else throw new RafError(`${file} : session.${k} inconnu (attendu : start, close, clean, cleanDays)`);
  }
  return config;
}

/**
 * Clé `porte:` de cadence.yaml (L855, D-51 : retrait des vagues R6, Q5 du compte pro) : ce que lisent encore la porte (`cadence verify --gate`, `cadence run`),
 * l'acceptation (`spec green`, `spec reseal`), le pre-push et le tirage de `cadence suivant`. Elle s'appelait `orchestrate:` : l'ancien nom se lit encore,
 * avec un avertissement, jusqu'à `cadence migrate` qui la renomme. Les clés qui ne servaient qu'aux vagues sont inconnues : avertissement, jamais refus.
 */
export interface PorteConfig {
  /** Commande qui note le verdict de la revue de code d'un plan en lecture seule ; `{lot}` et `{verdict}` y sont remplacés (lue par le pre-push, L766). */
  verdict?: string;
  /** Commande de tests du projet (porte de `cadence run` et de `verify --gate`) ; ou la liste de ses parties `{ dir, run, replay? }` (L512), chacune jouée dans son dossier, chaque rouge attribué à la partie qui l'a imprimé. */
  test?: GateTest;
  /**
   * Commande de rejeu seul d'un test rouge de la porte (L354), où `{files}` est remplacé par les fichiers des tests rouges. Absente : aucun rejeu, un rouge est compté tel quel
   * et rien n'est tenu pour instable (cadence ne devine pas comment rejouer un fichier sur le lanceur du projet, une porte composée comprise).
   */
  testReplay?: string;
  /** Commande des tests liés aux fichiers modifiés (L590), où `{files}` est remplacé par ces fichiers ; la porte rapide de `cadence run` (`run.fastGate`) la dérive de `test` sinon. */
  testRelated?: string;
  /** Commande de build du projet, jouée par la porte avant les tests. */
  build?: string;
  /**
   * Dépendances non suivies à copier dans le worktree jetable de `cadence verify --gate` (L348, L389), chemins relatifs au dépôt (`node_modules`, `.venv`, `front/node_modules`…).
   * Absente : pour `verify --gate`, les `node_modules` de tout niveau et le `.venv` sont copiés ; les autres dossiers ignorés sont reliés.
   */
  worktreeDeps?: string[];
  /**
   * `gate.readsPlan` (L450, L786) : un test de la porte lit le plan du projet (`true`, ou la liste des chemins des tests qui le lisent). Le hook pre-push
   * (`src/cli/gates.ts`, `gateSide`) ne fait alors plus reprendre à un commit qui ne change que le plan le verdict de la porte du sha dessous : un `raf done`
   * change ce que ce test lit. Absente : aucun test ne lit le plan, un commit de plan seul reprend ce verdict. `cadence verify --gate` joue toujours la porte (L854).
   */
  gate?: {
    readsPlan?: true | string[];
    /**
     * `gate.host` (L403) : destination ssh où jouer la porte (`machine`, `user@machine`), au sha poussé, avec repli local. Absente, la porte est locale, inchangée.
     * Le déclarer seul ne vaut pas `readsPlan`.
     */
    host?: string;
    /**
     * `gate.overflow` (L639) : destination ssh de l'hôte de débordement. La porte joue d'abord en local quand aucune porte locale ne tient la machine, sinon sur cet hôte s'il répond
     * (décision prise une fois par lot, sonde ConnectTimeout 3) ; injoignable, elle attend le tour local. Refusée avec `host` : l'une ou l'autre.
     */
    overflow?: string;
    /** `gate.install` (L403) : commande qui installe les dépendances, jouée sur l'hôte dans un worktree au sha pour remplir le cache de l'empreinte des lockfiles. */
    install?: string;
    /** `gate.refs` (L617) : références git (`main`, `origin/main`…) poussées avec le sha, pour qu'une commande de la porte qui les lit (merge-base, diff contre main) les trouve sur l'hôte. */
    refs?: string[];
    /** `gate.maxParallel` (L624) : portes simultanées au plus sur l'hôte (entier positif ; défaut 2) ; la suivante attend qu'une porte libère l'hôte. Sans effet sans `host` ni `overflow` (L639 : borne alors les portes de l'hôte de débordement). */
    maxParallel?: number;
  };
  /**
   * Commande dédiée des tests d'acceptation d'un lot (L173), jouée par `cadence spec green` et `spec reseal` (config du lanceur `*.acceptation.config.*` qui lit
   * `CADENCE_ACCEPTATION`, chemin de l'acceptation-<lot>.json du lot, aussi substitué à `{acceptation}`). Une LISTE de commandes (L189) pour un projet à plusieurs
   * lanceurs (front Vitest, back Jest) : chacune ne prend que les fichiers listés sous sa racine (le dossier de son `cd <dossier> &&` initial, sinon le dépôt).
   */
  accept?: string | string[];
  /** Les sessions de `cadence run` ont accès à la production (L168) ? Défaut : non, elles partent sans kubeconfig (`KUBECONFIG=/dev/null`) ni jeton de prod. */
  prodAccess: boolean;
  /** `spec.dir` : dossier des fiches d'écran du projet, relatif à la racine du dépôt (défaut `docs/specs`, un sous-dossier par écran ; acceptations, audit, `raf coverage`). */
  spec: { dir: string };
  /**
   * Réglage du tirage de `cadence suivant` pour ce projet (L390) : `maxEstimate` (en jours) écarte les lots dont l'estimate le dépasse, `exclude` écarte les lots listés (leurs numéros).
   * Absent : tout lot prêt est tirable.
   */
  continue?: { maxEstimate?: number; exclude?: string[] };
  language?: Language; // clé `language:` à la racine de cadence.yaml (L791) : langue des fichiers écrits dans le projet ; absente, le comportement d'avant
}

/** Niveau d'effort d'une session (`claude -p --effort`) ; `default` : pas de `--effort`, le niveau de la session. */
export type Effort = 'default' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Clé `verify:` de cadence.yaml (L389). */
export interface VerifyConfig {
  /**
   * Où `cadence verify --gate` joue la porte : absent, dans l'arbre principal quand il est propre et à ce sha, sinon dans une copie jetable aux dépendances copiées ;
   * `true` exige l'arbre principal (refus s'il n'est pas propre au sha), `false` joue toujours dans la copie jetable.
   */
  inPlace?: boolean;
}

/** Clé `verify:` de cadence.yaml. Absente : `{}`. */
export function readVerifyConfig(file: string): VerifyConfig {
  const v = readYamlKey(file, 'verify');
  if (v == null) return {};
  if (!isObject(v)) throw new RafError(`${file} : verify doit être un objet { inPlace }`);
  for (const k of Object.keys(v)) if (k !== 'inPlace') throw new RafError(`${file} : verify.${k} inconnu (attendu : inPlace)`);
  if (v.inPlace == null) return {};
  if (typeof v.inPlace !== 'boolean') throw new RafError(`${file} : verify.inPlace : true ou false attendu`);
  return { inPlace: v.inPlace };
}

/** La clé de la porte dans un cadence.yaml lu : `porte`, sinon son ancien nom `orchestrate` (L855) ; les deux à la fois : refusé (revue r1, M1) ; scripts/cle-porte.mjs fait le même choix pour cadence run. */
function porteKey(file: string): { cle: 'porte' | 'orchestrate'; o: unknown } {
  const { cle, valeur, deux } = clePorte({ porte: readYamlKey(file, 'porte'), orchestrate: readYamlKey(file, 'orchestrate') });
  if (deux) throw new RafError(`${file} : ${REFUS_DEUX_CLES}`); // revue L855 r1 (M1) : jamais la perte silencieuse de test/build
  return { cle, o: valeur };
}

/** Où va l'avertissement d'une clé `porte:` (ou `orchestrate:`) à migrer : le `err` du CLI qui lit cadence.yaml, une fois par fichier et par commande ; rien hors du CLI. */
let porteNotice: ((line: string) => void) | null = null;
const porteNoticed = new Set<string>();
export function setConfigNotice(fn: ((line: string) => void) | null): void {
  porteNotice = fn;
  porteNoticed.clear();
}

/**
 * Ce que la lecture de la porte de `file` a à dire (L855, Q5 : avertir, pas refuser) : l'ancien nom `orchestrate:`, les clés inconnues
 * (ignorées), dont `spec.render` (ne servait qu'aux vagues) ; les deux clés à la fois : refusé, comme readPorteConfig (porteKey, revue r1, M1). Une ligne au plus ; vide quand il n'y a rien à dire, ou que la clé n'est pas un objet (la lecture le refuse).
 */
export function porteWarnings(file: string): string[] {
  const { cle, o } = porteKey(file);
  const inconnues = isObject(o) ? inconnuesDePorte(o).map((k) => `${cle}.${k}`) : [];
  const ignorees = inconnues.length ? `clé(s) inconnue(s), ignorée(s) : ${inconnues.join(', ')} (connues : ${PORTE_KEYS.join(', ')})` : '';
  if (!isObject(o)) return [];
  if (cle === 'orchestrate') return [`⚠ ${file} : orchestrate: est l'ancien nom de porte: (L855)${ignorees ? ` ; ${ignorees}` : ''} — cadence migrate la renomme${ignorees ? ' et retire ces clés' : ''}`];
  return ignorees ? [`⚠ ${file} : ${ignorees} — les retirer de porte:`] : [];
}

/** Clé `porte:` de cadence.yaml (ou son ancien nom `orchestrate:`, L855). Absente : les défauts. Une clé inconnue est ignorée et dite (`porteWarnings`) sur le `err` du CLI. */
export function readPorteConfig(file: string): PorteConfig {
  const config: PorteConfig = { prodAccess: false, spec: { dir: 'docs/specs' } };
  if (readLanguage(file)) config.language = readLanguage(file);
  const { cle, o } = porteKey(file);
  if (porteNotice) for (const l of porteWarnings(file)) if (!porteNoticed.has(l)) { porteNoticed.add(l); porteNotice(l); }
  if (o == null) return config;
  const bad = (what: string) => new RafError(`${file} : ${cle}.${what}`);
  if (!isObject(o)) throw new RafError(`${file} : ${cle} doit être un objet`);
  if (o.accept != null && Array.isArray(o.accept)) {
    if (!o.accept.length || o.accept.some((x) => typeof x !== 'string' || !x.trim())) throw bad('accept : commande non vide attendue (chaîne ou liste de commandes non vides)');
    config.accept = o.accept.map((x: string) => x.trim());
  }
  if (o.test != null) config.test = readGateTest(o.test, bad);
  for (const k of ['verdict', 'testReplay', 'testRelated', 'build', 'accept'] as const) {
    if (k === 'accept' && Array.isArray(o.accept)) continue;
    if (o[k] == null) continue;
    if (typeof o[k] !== 'string' || !(o[k] as string).trim()) throw bad(`${k} : commande non vide attendue`);
    config[k] = (o[k] as string).trim();
  }
  checkTestReplay(config.test, config.testReplay, bad);
  checkTestRelated(config.test, config.testRelated, bad);
  if (o.worktreeDeps != null) {
    const deps = o.worktreeDeps;
    if (!Array.isArray(deps) || !deps.length || deps.some((x) => typeof x !== 'string' || !x.trim() || isAbsolute(x) || x.split(/[\\/]/).includes('..'))) throw bad('worktreeDeps : liste de chemins relatifs au dépôt, sans « .. » (node_modules, .venv…)');
    config.worktreeDeps = deps.map((x: string) => x.trim().replace(/\/$/, ''));
  }
  if (o.gate != null) config.gate = readGate(o.gate, bad);
  if (o.prodAccess != null) config.prodAccess = booleanKey(o.prodAccess, bad('prodAccess : true ou false attendu'));
  if (o.spec != null) {
    if (!isObject(o.spec)) throw bad('spec doit être un objet { dir }');
    if (o.spec.dir != null) {
      const raw = typeof o.spec.dir === 'string' ? o.spec.dir.trim().replace(/\/+$/, '') : '';
      const d = raw === '' ? '' : posix.normalize(raw).replace(/\/+$/, '');
      if (d === '' || isAbsolute(d) || d.split(/[\\/]/).includes('..')) throw bad('spec.dir : chemin relatif non vide au dépôt attendu, sans « .. »');
      config.spec.dir = d;
    }
  }
  if (o.continue != null) config.continue = readContinue(o.continue, bad);
  return config;
}

/** `porte.continue` (L390) : `{ maxEstimate, exclude }`, toute autre clé refusée (c'est une clé connue, son contenu se vérifie). */
function readContinue(c: unknown, bad: (what: string) => RafError): NonNullable<PorteConfig['continue']> {
  if (!isObject(c)) throw bad('continue doit être un objet { maxEstimate, exclude }');
  for (const k of Object.keys(c)) if (!['maxEstimate', 'exclude'].includes(k)) throw bad(`continue.${k} inconnu (attendu : maxEstimate, exclude)`);
  const { maxEstimate, exclude } = c;
  const setting: NonNullable<PorteConfig['continue']> = {};
  if (maxEstimate != null) {
    if (typeof maxEstimate !== 'number' || !(maxEstimate > 0)) throw bad('continue.maxEstimate : nombre de jours strictement positif attendu');
    setting.maxEstimate = maxEstimate;
  }
  if (exclude != null) {
    if (!Array.isArray(exclude) || exclude.some((x) => typeof x !== 'string' || !x.trim())) throw bad('continue.exclude : liste de numéros de lots non vides attendue (ex. [L12, L40])');
    setting.exclude = exclude.map((x: string) => x.trim());
  }
  return setting;
}

interface DocsConfig {
  /** Paires « chemins modifiés → documents à toucher » (L143). */
  sync: DocSyncRule[];
  /** Articles d'un dépôt voisin rafraîchis à la livraison (L144) ; absent : aucun. */
  articles?: ArticleRule[];
  /** Jour à partir duquel (inclus) un lot terminé est audité (les lots en cours le sont toujours). Absent : aucun lot terminé. */
  since?: Day;
}

const DOCS_KEYS = ['sync', 'since', 'articles'];

/** Clé `docs:` de cadence.yaml : `docs.sync`, la documentation qui doit suivre le code. */
export function readDocsConfig(file: string): DocsConfig {
  const none: DocsConfig = { sync: [] };
  const raw = readYamlFile(file);
  if ((raw as { describedBy?: unknown } | null)?.describedBy != null) {
    throw new RafError(`${file} : describedBy n'existe plus (L308) : les documents hors dépôt se déclarent dans docs.articles, { repo, file } relatif au projet`);
  }
  const d = (raw as { docs?: unknown } | null)?.docs;
  if (d == null) return none;
  const bad = (what: string) => new RafError(`${file} : docs.${what}`);
  if (!isObject(d)) throw new RafError(`${file} : docs doit être un objet { sync, since, articles }`);
  for (const k of Object.keys(d)) if (!DOCS_KEYS.includes(k)) throw bad(`${k} inconnu (attendu : ${DOCS_KEYS.join(', ')})`);
  const config: DocsConfig = { sync: [] };
  if (d.since != null) {
    if (!isDay(d.since)) throw bad(`since « ${String(d.since)} » n'est pas une date AAAA-MM-JJ`);
    config.since = d.since;
  }
  if (d.sync != null) {
    if (!Array.isArray(d.sync)) throw bad('sync doit être une liste de { paths, docs }');
    d.sync.forEach((r: unknown, i: number) => {
      if (!isObject(r)) throw bad(`sync[${i}] doit être un objet { paths, docs }`);
      for (const k of Object.keys(r)) if (k !== 'paths' && k !== 'docs') throw bad(`sync[${i}].${k} inconnu (attendu : paths, docs)`);
      const entry = (key: 'paths' | 'docs') => {
        const v = list(r[key]);
        if (!v.length || v.some((x) => !x.trim())) throw bad(`sync[${i}].${key} : au moins un chemin non vide attendu`);
        return v.map((x) => x.trim());
      };
      config.sync.push({ paths: entry('paths'), docs: entry('docs') });
    });
  }
  if (d.articles != null) {
    if (!Array.isArray(d.articles)) throw bad('articles doit être une liste de { repo, file }');
    config.articles = d.articles.map((r: unknown, i: number) => {
      if (!isObject(r)) throw bad(`articles[${i}] doit être un objet { repo, file }`);
      for (const k of Object.keys(r)) if (!['repo', 'file', 'name'].includes(k)) throw bad(`articles[${i}].${k} inconnu (attendu : repo, file, name)`);
      const text = (key: 'repo' | 'file' | 'name') => {
        const v = r[key];
        if (typeof v !== 'string' || !v.trim()) throw bad(`articles[${i}].${key} : texte non vide attendu`);
        return v.trim();
      };
      return { repo: text('repo'), file: text('file'), ...(r.name != null ? { name: text('name') } : {}) };
    });
  }
  return config;
}

/**
 * Clé `references:` de cadence.yaml (L760) : `dir` pour cadence ref, `run` (liste de { mots, docs }) pour l'aiguillage de cadence run.
 * Le même code que cadence run (scripts/references.mjs) : un cadence.yaml que l'une accepte, l'autre l'accepte aussi.
 * L'ancienne forme de cadence run (une liste) est acceptée et rend `migration`, le message que la commande affiche.
 */
export function readReferencesConfig(file: string): References {
  try {
    return lireReferences(readYamlKey(file, 'references'), file);
  } catch (e) {
    throw new RafError((e as Error).message);
  }
}

interface MigrateConfig {
  /** Motifs de chemins (comme docs.sync) des fichiers que `raf migrate` laisse tels quels : ils citent docs/plan/raf.yaml sans le lire. */
  keep: string[];
}

/** Clé `migrate:` de cadence.yaml (L284) : `migrate.keep`. */
export function readMigrateConfig(file: string): MigrateConfig {
  const none: MigrateConfig = { keep: [] };
  const m = readYamlKey(file, 'migrate');
  if (m == null) return none;
  if (!isObject(m)) throw new RafError(`${file} : migrate doit être un objet { keep }`);
  for (const k of Object.keys(m)) if (k !== 'keep') throw new RafError(`${file} : migrate.${k} inconnu (attendu : keep)`);
  if (m.keep == null) return none;
  if (!Array.isArray(m.keep) || m.keep.some((x) => typeof x !== 'string' || !x.trim())) throw new RafError(`${file} : migrate.keep doit être une liste de chemins ou de motifs non vides`);
  return { keep: m.keep.map((x: string) => x.trim()) };
}
