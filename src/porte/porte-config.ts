import { isAbsolute, posix } from 'node:path';
import { readGate } from './gate-config.js';
import { checkTestRelated, checkTestReplay, readGateTest, type GateTest } from './gate-parts.js';
import { readLanguage, type Language } from '../language.js';
import { booleanKey, isObject, readYamlKey } from '../config/yaml-keys.js';
import { clePorte, inconnuesDePorte, PORTE_KEYS, REFUS_ANCIENNE_CLE } from '../../scripts/cle-porte.mjs';
import { RafError } from '../plan/plan-types.js';

/**
 * Clé `porte:` de cadence.yaml : ce que lisent la porte (`cadence verify --gate`, `cadence run`),
 * l'acceptation (`spec green`, `spec reseal`), le pre-push et le tirage de `cadence suivant`. Son nom d'avant 3.0.0, `orchestrate:`, n'est plus
 * lu depuis 3.1.0 : refusé (`PorteRefusee`), `cadence migrate` la renomme. Les clés qu'elle ne lit plus sont inconnues : avertissement, jamais refus.
 */
export interface PorteConfig {
  /** Commande qui note le verdict de la revue de code d'un plan en lecture seule ; `{lot}` et `{verdict}` y sont remplacés (lue par le pre-push). */
  verdict?: string;
  /**
   * Commande de tests du projet (porte de `cadence run` et de `verify --gate`) ; ou la liste de ses parties `{ dir, run, replay? }`, chacune jouée dans son
   * dossier, chaque rouge attribué à la partie qui l'a imprimé.
   */
  test?: GateTest;
  /**
   * Commande de rejeu seul d'un test rouge de la porte, où `{files}` est remplacé par les fichiers des tests rouges. Absente : aucun rejeu, un rouge est compté
   * tel quel et rien n'est tenu pour instable (cadence ne devine pas comment rejouer un fichier sur le lanceur du projet, une porte composée comprise).
   */
  testReplay?: string;
  /**
   * Commande des tests liés aux fichiers modifiés, où `{files}` est remplacé par ces fichiers ; la porte rapide de `cadence run` (`run.fastGate`) la dérive de
   * `test` sinon.
   */
  testRelated?: string;
  /** Commande de build du projet, jouée par la porte avant les tests. */
  build?: string;
  /**
   * Dépendances non suivies à copier dans le worktree jetable de `cadence verify --gate`, chemins relatifs au dépôt (`node_modules`, `.venv`,
   * `front/node_modules`…).
   * Absente : pour `verify --gate`, les `node_modules` de tout niveau et le `.venv` sont copiés ; les autres dossiers ignorés sont reliés.
   */
  worktreeDeps?: string[];
  /**
   * Fichiers ou dossiers ignorés (non suivis) que les tests lisent, à copier en plus des dépendances dans le worktree jetable de `cadence verify --gate`
   * (L789) : chemins relatifs au dépôt. Copiés, jamais reliés (L455). Un chemin absent de l'arbre principal est dit, la porte joue quand même ; un chemin
   * déjà présent au sha (suivi) n'est pas écrasé.
   */
  worktreeFiles?: string[];
  /**
   * `gate.readsPlan` : un test de la porte lit le plan du projet (`true`, ou la liste des chemins des tests qui le lisent). Le hook pre-push
   * (`src/cli/gates.ts`, `gateSide`) ne fait alors plus reprendre à un commit qui ne change que le plan le verdict de la porte du sha dessous : un `raf done`
   * change ce que ce test lit. Absente : aucun test ne lit le plan, un commit de plan seul reprend ce verdict. `cadence verify --gate` joue toujours la porte.
   */
  gate?: {
    readsPlan?: true | string[];
    /**
     * `gate.host` : destination ssh où jouer la porte (`machine`, `user@machine`), au sha poussé, avec repli local. Absente, la porte est locale, inchangée.
     * Le déclarer seul ne vaut pas `readsPlan`.
     */
    host?: string;
    /**
     * `gate.overflow` : destination ssh de l'hôte de débordement. La porte joue d'abord en local quand aucune porte locale ne tient la machine, sinon sur cet
     * hôte s'il répond (décision prise une fois par lot, sonde ConnectTimeout 3) ; injoignable, elle attend le tour local. Refusée avec `host` :
     * l'une ou l'autre.
     */
    overflow?: string;
    /** `gate.install` : commande qui installe les dépendances, jouée sur l'hôte dans un worktree au sha pour remplir le cache de l'empreinte (lockfiles, fichiers Python, cette commande) ; L1377 : aussi dans la copie d'une porte locale (scripts/preparation-copie.mjs). */
    install?: string;
    /**
     * `gate.refs` : références git (`main`, `origin/main`…) poussées avec le sha, pour qu'une commande de la porte qui les lit (merge-base, diff contre main)
     * les trouve sur l'hôte.
     */
    refs?: string[];
    /**
     * `gate.maxParallel` : portes simultanées au plus sur l'hôte (entier positif ; défaut 2) ; la suivante attend qu'une porte libère l'hôte. Sans effet sans
     * `host` ni `overflow` (borne alors les portes de l'hôte de débordement).
     */
    maxParallel?: number;
  };
  /**
   * Commande dédiée des tests d'acceptation d'un lot, jouée par `cadence spec green` et `spec reseal` (config du lanceur `*.acceptation.config.*` qui lit
   * `CADENCE_ACCEPTATION`, chemin de l'acceptation-<lot>.json du lot, aussi substitué à `{acceptation}`). Une LISTE de commandes pour un projet à plusieurs
   * lanceurs (front Vitest, back Jest) : chacune ne prend que les fichiers listés sous sa racine (le dossier de son `cd <dossier> &&` initial, sinon le dépôt).
   */
  accept?: string | string[];
  /** `push: ci` (L1354) : le pre-push laisse partir la branche principale sans verdict de porte quand un workflow est joué à chacun de ses envois. */
  push?: 'ci';
  /** Les sessions de `cadence run` ont accès à la production ? Défaut : non, elles partent sans kubeconfig (`KUBECONFIG=/dev/null`) ni jeton de prod. */
  prodAccess: boolean;
  /**
   * `spec.dir` : dossier des fiches d'écran du projet, relatif à la racine du dépôt (défaut `docs/specs`, un
   * sous-dossier par écran ; acceptations, audit, `raf coverage`).
   */
  spec: { dir: string };
  /**
   * Réglage du tirage de `cadence suivant` pour ce projet : `maxEstimate` (en jours) écarte les lots dont l'estimate le dépasse, `exclude` écarte les lots
   * listés (leurs numéros).
   * Absent : tout lot prêt est tirable.
   */
  continue?: { maxEstimate?: number; exclude?: string[] };
  language?: Language; // clé `language:` à la racine de cadence.yaml : langue des fichiers écrits dans le projet ; absente, rien ne change
}

/**
 * Le refus de l'ancien nom `orchestrate:` (seul ou à côté de `porte:`) : la porte n'est pas lue. Distinct d'un cadence.yaml mal formé, que certains
 * lecteurs taisent (il a sa propre erreur) : ce refus-là, chaque lecteur le dit (`refus` : la raison, qui nomme `cadence migrate` ou la fusion à la main).
 */
export class PorteRefusee extends RafError {
  // champ déclaré, pas une propriété de paramètre : la porte de cadence run charge ce module en TypeScript effacé (node, strip-only) dans ses tests
  // en vrais processus (v2/test/fond/ts.mjs, L1073)
  readonly refus: string;
  constructor(file: string, refus: string) {
    super(`${file} : ${refus}`);
    this.refus = refus;
  }
}

/** La ligne d'un lecteur qui ne juge pas sans porte : « porte refusée, cadence.yaml : <raison> ». */
export const porteRefuseeTexte = (refus: string): string => `porte refusée, cadence.yaml : ${refus}`;

/**
 * La clé `porte:` d'un cadence.yaml lu. Son ancien nom `orchestrate:` (seul ou à côté de `porte:`) est refusé, avec `cadence migrate` à lancer ;
 * scripts/cle-porte.mjs fait le même choix pour cadence run. `ancienNom` : `cadence migrate` lit la porte d'avant sa réécriture sous `orchestrate:`.
 */
function porteKey(file: string, ancienNom = false): unknown {
  const ancienne = readYamlKey(file, 'orchestrate');
  const { valeur, refus } = clePorte({ porte: readYamlKey(file, 'porte'), orchestrate: ancienne });
  if (ancienNom && refus === REFUS_ANCIENNE_CLE) return ancienne;
  if (refus) throw new PorteRefusee(file, refus); // jamais une porte jouée sans le test ni le build qu'orchestrate: portait
  return valeur;
}

/** Où va l'avertissement d'une clé inconnue de la porte : le `err` du CLI qui lit cadence.yaml, une fois par fichier et par commande ; rien hors du CLI. */
let porteNotice: ((line: string) => void) | null = null;
const porteNoticed = new Set<string>();
export function setConfigNotice(fn: ((line: string) => void) | null): void {
  porteNotice = fn;
  porteNoticed.clear();
}

/**
 * Ce que la lecture de la porte de `file` a à dire (avertir, pas refuser) : les clés inconnues (ignorées), dont `spec.render` ; l'ancien nom
 * `orchestrate:` est refusé, comme readPorteConfig (porteKey). Une ligne au plus ; vide quand il n'y a rien à dire, ou que la clé n'est pas un objet
 * (la lecture le refuse).
 */
export function porteWarnings(file: string): string[] {
  const o = porteKey(file);
  if (!isObject(o)) return [];
  const inconnues = inconnuesDePorte(o).map((k) => `porte.${k}`);
  return inconnues.length ? [`⚠ ${file} : clé(s) inconnue(s), ignorée(s) : ${inconnues.join(', ')} (connues : ${PORTE_KEYS.join(', ')}) — les retirer de porte:`] : [];
}

/** Clé `porte:` de cadence.yaml. Absente : les défauts. Une clé inconnue est ignorée et dite (`porteWarnings`) sur le `err` du CLI. */
export function readPorteConfig(file: string, nom = file): PorteConfig {
  const config = resolvePorte(file);
  // `nom` : ce que l'avertissement appelle le fichier (« cadence.yaml de 3db3f71 » quand `file` est sa copie jetable, L928)
  if (porteNotice) for (const l of porteWarnings(file).map((x) => x.replace(file, nom))) if (!porteNoticed.has(l)) { porteNoticed.add(l); porteNotice(l); }
  return config;
}

/** La clé `porte.push`. PorteRefusee, pas `bad` : le pre-push laisse passer une config illisible, une faute dans cette clé lèverait la porte en silence. */
function readPush(v: unknown, file: string): Pick<PorteConfig, 'push'> {
  if (v == null) return {};
  if (v !== 'ci') throw new PorteRefusee(file, `porte.push : ${JSON.stringify(v)} inconnu (ci, ou la clé absente)`);
  return { push: v };
}

/**
 * La porte résolue de `file`, comme readPorteConfig, sans rien dire. `ancienNom` : lue aussi sous `orchestrate:` seule — `cadence migrate` compare
 * celle d'avant sa réécriture et celle d'après (src/migrate/migrate-verdict.ts).
 */
export function resolvePorte(file: string, ancienNom?: boolean): PorteConfig {
  const config: PorteConfig = { prodAccess: false, spec: { dir: 'docs/specs' } };
  if (readLanguage(file)) config.language = readLanguage(file);
  const o = porteKey(file, ancienNom);
  if (o == null) return config;
  const bad = (what: string) => new RafError(`${file} : porte.${what}`);
  if (!isObject(o)) throw new RafError(`${file} : porte doit être un objet`);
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
  if (o.worktreeDeps != null) config.worktreeDeps = relativePaths(o.worktreeDeps, 'worktreeDeps', bad, bad('worktreeDeps : liste de chemins relatifs au dépôt, sans « .. » (node_modules, .venv…)'));
  if (o.worktreeFiles != null) config.worktreeFiles = relativePaths(o.worktreeFiles, 'worktreeFiles', bad, bad('worktreeFiles : liste de chemins relatifs au dépôt, sans « .. » (.env.test, donnees/termes.txt…)'));
  if (o.gate != null) config.gate = readGate(o.gate, bad);
  Object.assign(config, readPush(o.push, file));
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

/**
 * Une liste non vide de chemins relatifs au dépôt, sans « .. » ni barre finale ; `refus` sinon. Un motif (`*`, `?`, `[`) est refusé avec sa
 * propre raison : cadence copie des chemins exacts, il ne développe pas les globs (un `*.env` serait cherché tel quel, introuvable).
 */
function relativePaths(v: unknown, key: string, bad: (what: string) => RafError, refus: RafError): string[] {
  if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string' || !x.trim() || isAbsolute(x.trim()) || x.split(/[\\/]/).includes('..'))) throw refus;
  const glob = v.find((x: string) => /[*?[]/.test(x));
  if (glob) throw bad(`${key} : « ${glob.trim()} » est un motif (*, ?, [) ; nommer les chemins exacts, cadence ne développe pas les globs`);
  return v.map((x: string) => x.trim().replace(/\/$/, ''));
}

/** `porte.continue` : `{ maxEstimate, exclude }`, toute autre clé refusée (c'est une clé connue, son contenu se vérifie). */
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
