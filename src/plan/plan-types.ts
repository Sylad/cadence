// Les types et constantes du plan, sans la classe qui l'écrit : `plan.ts` les ré-exporte, les lectures
// (`plan-native.ts`, `plan-foreign.ts`) les importent d'ici.
import type { Apres } from './apres.js';
import type { Day } from '../dates.js';
import type { ExtraDecls } from './plan-extras.js';
import type { Ref } from './plan-ids.js';
import type { StateModel } from './plan-states.js';
import type { PlannedWindow } from './plan-window.js';

export const STATUSES = ['todo', 'doing', 'done', 'dropped'] as const;
export type Status = (typeof STATUSES)[number];

export interface Note {
  date: Day;
  text: string;
  /**
   * L1290 : ce que le passage clos d'un lot récurrent laisse (verdicts de revue et d'UX, livraison, acquittement de doc), dans un champ à part de la
   * note : `text` reste une phrase fixe, et ce qui lit les notes par motif (« à décider », « non tirable » en tête de note, « validé par », issue citée, banc) ne lit
   * pas un verdict archivé comme une consigne du passage à faire.
   */
  pass?: string;
}

export interface Verdict {
  date: Day;
  /** L1140 r2 : l'heure locale HH:MM du verdict (écrite par raf review / raf ux ; absente d'un verdict plus ancien ou écrit à la main) —
   * cadence run y place la revue automatique restée en fichier parmi les revues du jour. */
  time?: string;
  /** L1231 (troisième revue) : l'instant ISO (UTC, `…Z`) où le verdict a été tapé, écrit avec `time` — `time` est une heure murale sans fuseau, lue
   * à tort par une machine d'un autre fuseau (lead à Paris, moteur en UTC) ; absent d'un verdict plus ancien ou écrit à la main. */
  instant?: string;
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
   * Verdict reporté au sha intégré : l'intégration d'un lot en worktree a rebasé ses commits sans changer son diff (même patch-id) ; `de` est le sha relu
   * avant le rebase, `vers` le dernier commit de travail intégré — celui que porte `commit`. Écrit par le seul programme, purement informatif : la porte
   * de `raf done` ne le lit pas.
   */
  reporte?: { de: string; vers: string; patchId: string };
}

export interface Task {
  id: string;
  title: string;
  status: Status;
  /** L1329 : sous-tâche d'un plan tenu par un autre outil, à un état déclaré intégré (`Lot.integrated`) : cet état d'origine. */
  integratedState?: string;
  /** L1329 : sous-tâche d'un plan tenu par un autre outil, close un jour après son lot : une suite, pas de ce que le lot a clos. */
  closedAfterLot?: boolean;
}

export interface Lot {
  id: string;
  /**
   * Lot parent d'un sous-lot à plat (clé `parent:` d'un plan natif — id hors préfixe compris —, ou clé mappée `parent`
   * d'un plan tenu par un autre outil) ; absent sur un lot de premier niveau.
   */
  parent?: string;
  title: string;
  status: Status;
  /** État détaillé du projet (clé `state:`, `plan.states`) ; absent sans déclaration ou pour un lot écrit avant elle. */
  state?: string;
  /** L933 : plan tenu par un autre outil, l'état d'origine que `plan.statuses` traduit (« teste » → doing) ; absent ailleurs. */
  foreignState?: string;
  /** L1329 : cet état d'origine est déclaré intégré (`plan.integratedStatuses`) : le travail du lot est sur la branche principale, même traduit en doing. */
  integrated?: true;
  /**
   * Livraison du lot (clé `delivered: { date, sha }`) : le jour et le sha de la livraison verte qui le contient ; absente tant que le lot n'est pas livré.
   * « Terminé » et « livré » sont deux faits.
   */
  delivered?: { date: Day; sha: string };
  /** État d'avant le blocage (clé `state_before:`) : celui où `raf status <lot> --back` revient. */
  stateBefore?: string;
  estimate: number; unestimated?: true; // unestimated : aucune estimation lisible (absente, nulle, pas un nombre) : `estimate` vaut 1 par défaut (`cadence session start` les liste à part)
  quickwin: boolean;
  /** Changement visible par l'utilisateur : une entrée Nouveautés est attendue à la livraison. */
  visible: boolean;
  /** Écran que le lot crée ou change (étape spec) : exige `visible`. Absent = pas d'étape spec. */
  screen?: Screen;
  /** Le lot change un comportement (étape spec back) : posé à la planification, jamais déduit du titre. Absent = pas de spec. */
  spec?: true; revue?: true; // revue : `spec: revue`, spec vraie d'un lot dont le sujet est la revue
  /** L1251 : lot de maquette déclaré (`raf add --maquette`, `raf maquette <id> on`) : `raf done` exige un lot de construction par élément montré ; jamais déduit de screen ni de spec. */
  maquette?: true;
  /** L1097 : `drawable: false`, écrit à la main au plan : ni `cadence suivant` ni le moteur ne tirent le lot ; absent = tirable. */
  drawable?: false;
  local?: true; // lot du lead (`raf add --local`) : fait à la main, `cadence local start` verrouille le dépôt ; absent = lot ordinaire
  /** Titre public du lot, en langage du public (pages Nouveautés et Plan) ; absent = pas de titre public. */
  public?: string;
  /** Objectif du lot (clé `goal:`) : dit l'objectif quand le titre est périmé (`raf show`, `cadence ref`) ; absent = le titre. */
  goal?: string;
  /** Cas d'acceptation du lot (clé `cas:`, L1044) : la liste finie qu'un lot à critère ouvert porte avant le code ; absente sans clé ou mal formée. */
  cas?: string[];
  /** Périodicité en jours : le lot est récurrent, `raf done` le remet à `todo` avec `last:` au lieu de le clore, `raf drop` l'arrête (L1290). */
  every?: number;
  /** Dernier passage d'un lot récurrent ; absent = jamais fait. */
  last?: Day;
  /**
   * L'instant (ISO, UTC) où `raf done` a clos le dernier passage d'un lot récurrent : un run commencé avant est de ce passage, un commit écrit avant
   * aussi. `commits` : borne plus ancienne pour les commits, quand `--force` a clos le passage avec du travail non relu, qui reste alors à relire.
   * `delivered` : le sha de la livraison qui contient ce passage. `followups` : la liste close des suites du passage clos, posée par le `raf start`
   * qui ouvre le suivant (les commits qu'il y trouve, écrits après la clôture et avant l'échéance) ; elles restent du passage clos, même du jour du
   * démarrage.
   */
  passed?: { at: string; commits?: string; delivered?: string; followups?: string[] };
  after: string[];
  /**
   * Événement après lequel le lot est à lancer (clé `apres:`) : un lot du plan clos ou une date passée ; tant qu'il ne l'est pas, le lot n'est pas tirable,
   * ensuite il passe en tête des tirables. Absent sans clé.
   */
  apres?: Apres;
  /** Ressources partagées que le lot occupe (clé `uses:`) ; absente sans clé, ou si la clé est mal formée (remontée par check). */
  uses?: string[];
  /**
   * Fenêtre prévue (clé `planned: { from, to }`) ; absente sans clé, ou si la clé est mal formée (remontée par check).
   * Un sous-lot sans fenêtre propre hérite de celle de son parent (`windowOf`).
   */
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
  /**
   * L1140 : les revues non conformes que `review` (resp. `ux`) a remplacées depuis la dernière revue conforme, dans l'ordre (clés du plan
   * `prior_reviews`, `prior_ux`). Sans elles, trois revues non conformes n'en laissent qu'une au plan, et l'escalade de cadence run (deux
   * revues non conformes : Fable) ne voit pas celles des runs délégués à une autre machine. Absent quand il n'y en a aucune.
   */
  priorReviews?: Verdict[];
  priorUx?: Verdict[];
  /** Écart `docs.sync` acquitté et motivé par `raf docs-ok` : le lot n'est plus compté en retard de documentation. Absent = aucun acquittement. */
  docsOk?: { date: Day; reason: string };
  /** Condition de tirage : pas avant `count` lots done portant le critère. Absente sans champ `gate`. */
  gate?: Gate;
  /** Champs d'extension déclarés par `plan.extras` que le lot porte ou reçoit par défaut ; absent quand aucun. */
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

/** Un nom de ressource partagée : un mot de lettres minuscules, chiffres, « - » et « _ ». */
export const RESOURCE_NAME = /^[a-z0-9_-]+$/;
export const RESOURCES_BAD_LIST = 'doit être une liste de noms de ressources';

export const invalidResource = (name: string) => `ressource invalide : ${name === '' ? '(vide)' : name} (lettres minuscules, chiffres, - et _)`;

export const FIELDS = ['id', 'title', 'status', 'estimate', 'quickwin', 'visible', 'screen', 'spec', 'public', 'every', 'last', 'after', 'created', 'started', 'finished', 'notes', 'repos', 'parent', 'gate', 'goal', 'cas'] as const;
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
  /** Libellé d'effort du fichier → jours ; puis les états du fichier (clés de `statuses`) d'un lot livré hors de `cadence deliver`. */
  estimates: Record<string, number>; deliveredStatuses?: string[];
  /** L1329 : états du fichier (clés de `statuses`) d'un lot dont le travail est intégré. */
  integratedStatuses?: string[];
}

/** Réglages venus de cadence.yaml ; ceux du plan lui-même l'emportent quand il les porte. */
export interface PlanSettings {
  project?: string;
  since?: Day;
  ignore?: string[];
  /** Fichiers tenus avec le plan (journal…), relatifs à la racine : les toucher n'est pas travailler à un lot. */
  files?: string[];
  /**
   * `plan.onWrite` : commande lancée à la racine du dépôt (`cwd`, le dossier de cadence.yaml) après chaque écriture du plan, et fichiers qu'elle produit.
   * Ils sont tenus avec le plan (mêmes règles que `files`) et commités avec lui. Un échec de la commande refuse l'écriture (`onFailure: refuse`, le défaut)
   * ou la laisse passer avec un avertissement (`warn`).
   */
  onWrite?: { command: string; files: string[]; cwd: string; timeoutMs?: number; onFailure?: 'refuse' | 'warn' };
  /** Fichier d'attendus QA (clé `qa.expectations` de cadence.yaml) : tenu avec le plan, docs/qa/expectations.md par défaut. */
  qaExpectations?: string;
  /** Paramètre ou chemin du jeu de données « pires cas » du produit (clé `qa.worstData` de cadence.yaml) : absent, les briefs d'écran n'en parlent pas. */
  qaWorstData?: string;
  format?: PlanFormat;
  /** États détaillés du projet (`plan.states`) ; jamais avec `format`. */
  states?: StateModel;
  /** `plan.extras` : les champs d'extension d'un lot. Jamais avec `format` (plan en lecture seule). */
  extras?: ExtraDecls;
  /**
   * `plan.idPattern` : expression régulière (sans ancres) des identifiants libres d'un plan natif (`AB-1.2`, `X3.4`). Elle s'ajoute à `<préfixe>\d+` :
   * `raf add --id` la valide, et la reconnaissance des ids dans les messages de commit la suit (sous-ids `LOT/slug` compris).
   */
  idPattern?: string;
  /**
   * `plan.requirePlanned` : `raf add` refuse un lot sans fenêtre prévue (propre ou héritée de son parent) ; un lot
   * récurrent en est exempt. Jamais avec `format`.
   */
  requirePlanned?: boolean;
  /** `plan.generated` : fichiers ou dossiers régénérés hors du code d'un lot (Nouveautés, copie publiée du plan), relatifs à la racine du dépôt. */
  generated?: string[];
  /** `plan.regenerate` : la commande, lancée à la racine du dépôt, qui régénère les fichiers dérivés du plan (`files`, `generated`). */
  regenerate?: string;
  /** Fichier de configuration effectivement lu (--config), absolu ; cadence.yaml à la racine par défaut. */
  config?: string;
}

/**
 * Le contrat de lecture d'un plan (E5 de docs/etudes/ensemble-2026-11.md), deux implémentations : `NativeReader` (`plan-native.ts`,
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
  /** Fichiers tenus avec le plan par cette lecture, relatifs à la racine du dépôt (le fichier docs-ok d'un plan lu). */
  heldFiles(): string[];
  /** Acquitte l'écart `docs.sync` d'un lot, raison déjà vérifiée : dans le plan natif, ou dans le fichier docs-ok d'un plan lu. */
  acknowledgeDocs(ref: string, reason: string, today: Day): void;
}

/** Le refus de toute écriture de raf dans un plan tenu par un autre outil : elle ne passera jamais (l'attente l'écarte, L1110). */
export const TENU_AILLEURS = 'est tenu par un autre outil (cadence.yaml : plan)';
