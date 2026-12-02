// Les types et constantes du plan, sans la classe qui l'écrit (L606) : `plan.ts` les ré-exporte, les lectures (`plan-native.ts`, `plan-foreign.ts`) les importent d'ici.
import type { Apres } from './apres.js';
import type { Day } from './dates.js';
import type { ExtraDecls } from './plan-extras.js';
import type { Ref } from './plan-ids.js';
import type { StateModel } from './plan-states.js';
import type { PlannedWindow } from './plan-window.js';

export const STATUSES = ['todo', 'doing', 'done', 'dropped'] as const;
export type Status = (typeof STATUSES)[number];

export interface Note {
  date: Day;
  text: string;
}

export interface Verdict {
  date: Day;
  verdict: string;
  /**
   * Revue de code : sha du dernier commit compté du lot au moment du verdict, null s'il n'y en avait
   * aucun. Absent d'un verdict écrit à la main : rien ne dit ce qui a été relu, rien n'est contrôlé.
   */
  commit?: string | null;
  /**
   * Revue de code d'un lot qui travaille aussi dans des dépôts voisins (`repos:`) : pour chacun, clé = chemin déclaré par
   * le lot, sha du dernier commit du lot lu dans ce dépôt (null s'il n'y en avait aucun). Absent sans dépôt voisin.
   */
  repos?: Record<string, string | null>;
  /**
   * Verdict reporté au sha intégré (L279, D5) : l'intégration d'un lot en worktree a rebasé ses commits sans changer son diff (même patch-id) ; `de` est le sha relu
   * avant le rebase, `vers` le dernier commit de travail intégré — celui que porte `commit`. Écrit par le seul programme, purement informatif : la porte
   * de `raf done` ne le lit pas.
   */
  reporte?: { de: string; vers: string; patchId: string };
}

export interface Task {
  id: string;
  title: string;
  status: Status;
}

export interface Lot {
  id: string;
  /** Lot parent d'un sous-lot à plat (clé `parent:` d'un plan natif — id hors préfixe compris —, ou clé mappée `parent` d'un plan tenu par un autre outil) ; absent sur un lot de premier niveau. */
  parent?: string;
  title: string;
  status: Status;
  /** État détaillé du projet (clé `state:`, L463, `plan.states`) ; absent sans déclaration ou pour un lot écrit avant elle. */
  state?: string;
  /** Livraison du lot (clé `delivered: { date, sha }`, L469) : le jour et le sha de la livraison verte qui le contient ; absente tant que le lot n'est pas livré — « terminé » et « livré » sont deux faits. */
  delivered?: { date: Day; sha: string };
  /** État d'avant le blocage (clé `state_before:`) : celui où `raf status <lot> --back` revient. */
  stateBefore?: string;
  estimate: number; unestimated?: true; // unestimated : aucune estimation lisible (absente, nulle, pas un nombre) : `estimate` vaut 1 par défaut (L467, `raf quickwins` les liste à part)
  quickwin: boolean;
  /** Changement visible par l'utilisateur : une entrée Nouveautés est attendue à la livraison. */
  visible: boolean;
  /** Écran que le lot crée ou change (L169, étape spec) : exige `visible`. Absent = pas d'étape spec. */
  screen?: Screen;
  /** Le lot change un comportement (étape spec back) : posé à la planification, jamais déduit du titre. Absent = pas de spec. */
  spec?: true; revue?: true; // revue : `spec: revue` (L650), spec vraie d'un lot dont le sujet est la revue ; la vague borne ses passes de fix à MAX_PASSES
  local?: true; // lot du lead (L519, `raf add --local`) : fait à la main, `cadence local start` verrouille le dépôt comme une vague ; absent = lot de vague
  /** Titre public du lot, en langage du public (pages Nouveautés et Plan) ; absent = pas de titre public. */
  public?: string;
  /** Objectif du lot (clé `goal:`, L258) : remplace le titre comme objectif des briefs d'orchestrate quand le titre est périmé ; absent = le titre. */
  goal?: string;
  /** Périodicité en jours : le lot est récurrent, il reste `todo` et se refait (`raf did`). */
  every?: number;
  /** Dernier passage d'un lot récurrent ; absent = jamais fait. */
  last?: Day;
  after: string[];
  /** Événement après lequel le lot est à lancer (clé `apres:`, L1018) : un lot du plan clos ou une date passée ; tant qu'il ne l'est pas, le lot n'est pas tirable, ensuite il passe en tête des tirables. Absent sans clé. */
  apres?: Apres;
  /** Ressources partagées que le lot occupe (clé `uses:`, L251) ; absente sans clé, ou si la clé est mal formée (remontée par check). */
  uses?: string[];
  /** Fenêtre prévue (clé `planned: { from, to }`, L466) ; absente sans clé, ou si la clé est mal formée (remontée par check). Un sous-lot sans fenêtre propre hérite de celle de son parent (`windowOf`). */
  planned?: PlannedWindow;
  created?: Day;
  started?: Day;
  finished?: Day;
  notes: Note[];
  tasks: Task[];
  /** Dépôts voisins où le lot travaille (clé de lot `repos:`), chemins relatifs au dossier du projet ; vide : le dépôt du projet seul. */
  repos?: LotRepoDecl[];
  /** Revue d'ergonomie enregistrée par `raf ux`. */
  ux?: Verdict;
  /** Revue de code enregistrée par `raf review`. */
  review?: Verdict;
  /** Écart `docs.sync` acquitté et motivé par `raf docs-ok` (L317) : le lot n'est plus compté en retard de documentation. Absent = aucun acquittement. */
  docsOk?: { date: Day; reason: string };
  /** Condition de tirage (L219) : pas avant `count` lots done portant le critère. Absente sans champ `gate`. */
  gate?: Gate;
  /** Champs d'extension déclarés par `plan.extras` (L464) que le lot porte ou reçoit par défaut ; absent quand aucun. */
  extras?: Record<string, string>;
  /** Champs écrits à la main illisibles (dates mal formées…), remontés par check. */
  problems: string[];
}

/**
 * Un dépôt voisin déclaré par un lot : son chemin, et pour un voisin partagé entre projets une chaîne `cite` que les commits
 * du lot doivent contenir en plus de l'id du lot (sous-chaîne, sans tenir compte de la casse, sujet et corps).
 */
export interface LotRepoDecl {
  path: string;
  cite?: string;
}

/** Condition de tirage d'un lot : `count` lots done portant `spec: true` ou `screen: page`. Mal formée (`invalid`), elle n'est jamais remplie. */
export type Gate = { count: number; criterion: 'spec' | 'screen'; invalid?: undefined } | { invalid: true };


export class RafError extends Error {}

/** Un nom de ressource partagée (L251) : un mot de lettres minuscules, chiffres, « - » et « _ ». */
export const RESOURCE_NAME = /^[a-z0-9_-]+$/;
export const RESOURCES_BAD_LIST = 'doit être une liste de noms de ressources';

export const invalidResource = (name: string) => `ressource invalide : ${name === '' ? '(vide)' : name} (lettres minuscules, chiffres, - et _)`;

export const FIELDS = ['id', 'title', 'status', 'estimate', 'quickwin', 'visible', 'screen', 'spec', 'public', 'every', 'last', 'after', 'created', 'started', 'finished', 'notes', 'repos', 'parent', 'gate', 'goal'] as const;
/** Nature de l'écran d'un lot visible : nouvelle page, nouveau composant, parcours modifié. */
export const SCREENS = ['page', 'component', 'journey'] as const;
export type Screen = (typeof SCREENS)[number];
export type Field = (typeof FIELDS)[number];

/**
 * Plan tenu par un autre outil, lu sans le migrer (cadence.yaml : plan.lots, fields, statuses,
 * estimates). Un tel plan est en lecture seule : raf ne sait pas l'écrire dans son format.
 */
export interface PlanFormat {
  /** Clé racine qui porte la liste. */
  lots: string;
  /** Champ de raf → clés du fichier, la première présente l'emporte. */
  fields: Partial<Record<Field, string[]>>;
  /** État du fichier → statut de raf. */
  statuses: Record<string, Status>;
  /** Libellé d'effort du fichier → jours ; puis (L530) les états du fichier (clés de `statuses`) d'un lot livré hors de `cadence deliver`. */
  estimates: Record<string, number>; deliveredStatuses?: string[];
}

/** Réglages venus de cadence.yaml ; ceux du plan lui-même l'emportent quand il les porte. */
export interface PlanSettings {
  project?: string;
  since?: Day;
  ignore?: string[];
  /** Fichiers tenus avec le plan (journal…), relatifs à la racine : les toucher n'est pas travailler à un lot. */
  files?: string[];
  /**
   * `plan.onWrite` (L346) : commande lancée à la racine du dépôt (`cwd`, le dossier de cadence.yaml) après chaque écriture du plan, et fichiers qu'elle produit.
   * Ils sont tenus avec le plan (mêmes règles que `files`) et commités avec lui. Un échec de la commande refuse l'écriture (`onFailure: refuse`, le défaut) ou la laisse passer avec un avertissement (`warn`, L471).
   */
  onWrite?: { command: string; files: string[]; cwd: string; timeoutMs?: number; onFailure?: 'refuse' | 'warn' };
  /** Fichier d'attendus QA (clé `qa.expectations` de cadence.yaml) : tenu avec le plan, docs/qa/expectations.md par défaut. */
  qaExpectations?: string;
  /** Paramètre ou chemin du jeu de données « pires cas » du produit (clé `qa.worstData` de cadence.yaml, L534) : absent, les briefs d'écran n'en parlent pas. */
  qaWorstData?: string;
  format?: PlanFormat;
  /** États détaillés du projet (`plan.states`, L463) ; jamais avec `format`. */
  states?: StateModel;
  /** `plan.extras` (L464) : les champs d'extension d'un lot. Jamais avec `format` (plan en lecture seule). */
  extras?: ExtraDecls;
  /**
   * `plan.idPattern` (L465) : expression régulière (sans ancres) des identifiants libres d'un plan natif (`AB-1.2`, `X3.4`). Elle s'ajoute à `<préfixe>\d+` :
   * `raf add --id` la valide, et la reconnaissance des ids dans les messages de commit la suit (sous-ids `LOT/slug` compris).
   */
  idPattern?: string;
  /** `plan.requirePlanned` (L466) : `raf add` refuse un lot sans fenêtre prévue (propre ou héritée de son parent) ; un lot récurrent en est exempt. Jamais avec `format`. */
  requirePlanned?: boolean;
  /** `plan.generated` (L974) : fichiers ou dossiers régénérés hors du code d'un lot (Nouveautés, copie publiée du plan), relatifs à la racine du dépôt. */
  generated?: string[];
  /** `plan.regenerate` (L868) : la commande, lancée à la racine du dépôt, qui régénère les fichiers dérivés du plan (`files`, `generated`). */
  regenerate?: string;
  /** Fichier de configuration effectivement lu (--config), absolu ; cadence.yaml à la racine par défaut. */
  config?: string;
}

/**
 * Le contrat de lecture d'un plan (L606, E5 de docs/etudes/ensemble-2026-11.md), deux implémentations : `NativeReader` (`plan-native.ts`,
 * le plan de raf, archive comprise) et `ForeignPlan` (`plan-foreign.ts`, un plan tenu par un autre outil, en lecture seule).
 * `Plan` choisit l'une à sa construction et lui délègue toute sa lecture ; il ne garde que l'écriture, refusée quand `readonly`.
 */
export interface PlanReader {
  /** Le plan est tenu par un autre outil : raf ne l'écrit pas. */
  readonly readonly: boolean;
  /** Les lots porteraient un titre public (champ mappé ou déjà écrit) ; toujours vrai pour un plan natif. */
  readonly hasPublicField: boolean;
  /** Les lots porteraient `visible` (champ mappé ou déjà écrit) ; toujours vrai pour un plan natif. */
  readonly hasVisibleField: boolean;
  lots(): Lot[];
  /** Références citées par un texte (message de commit…). */
  refs(text: string): Ref[];
  /** Les entrées du fichier du plan telles qu'écrites, sans l'archive : ce que `raf import` traduit. */
  rawEntries(): Record<string, unknown>[];
  /** Fichiers `<année>.yaml` de l'archive, absolus ; aucun pour un plan lu (son outil tient son propre historique). */
  archiveFiles(): string[];
  /** Fichiers tenus avec le plan par cette lecture, relatifs à la racine du dépôt (le fichier docs-ok d'un plan lu, L386). */
  heldFiles(): string[];
  /** Acquitte l'écart `docs.sync` d'un lot (L317), raison déjà vérifiée : dans le plan natif, ou dans le fichier docs-ok d'un plan lu (L386). */
  acknowledgeDocs(ref: string, reason: string, today: Day): void;
}
