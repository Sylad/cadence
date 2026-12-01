import { isAbsolute, posix } from 'node:path';
import { readGate } from './gate-config.js';
import { checkTestRelated, checkTestReplay, readGateTest, type GateTest } from './porte/gate-parts.js';
import { readLanguage, type Language } from './language.js';
import { booleanKey, isObject, readYamlKey } from './yaml-keys.js';
import { clePorte, inconnuesDePorte, PORTE_KEYS, REFUS_DEUX_CLES } from '../scripts/cle-porte.mjs';
import { RafError } from './plan.js';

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
