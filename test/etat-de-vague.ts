// L854 (retrait des vagues R5) : l'état d'une vague tel que `.cadence/runs/<vague>/` le gardait (WaveState, LotState…), le nom de branche et de
// dossier de worktree d'un lot de vague, et les avertissements de précheck des journaux de vague. Plus rien dans src/ ne les lit : ils sont
// déplacés ici, tels quels, pour les tests qui posent un état de vague sur disque (prouver qu'il est ignoré) ou un journal en fixture.
import { join } from 'node:path';
import type { Screen } from '../src/plan/plan.js';
import type { AnyModel, SessionKind } from '../src/session-claude/launch.js';
import type { Tokens } from '../src/session-claude/result.js';
import type { DecisionConstat } from '../src/perf/decision-constat.js';

/** Les étapes d'un lot : ses sessions, plus l'intégration à la branche du dépôt (L279, R14). */
type StepKind = SessionKind | 'integrate';
/** Modèle d'une étape : celui de Claude (ou le nom libre de l'escalade), ou `local` (claude-local → Ollama, L146). */
type StepModel = AnyModel | 'local';

/** Un fichier de test scellé par un autre lot que le lot risque de toucher, et le fichier d'acceptation qui le scelle. */
interface SealedRisk {
  fichier: string;
  lot: string;
  acceptation: string;
  /** Le fichier de code cité que ce test importe (L628) ; absent quand le test, ou la fiche, est cité lui-même. */
  via?: string;
}

/** Un fichier que le lot risque de toucher et que touche aussi `avec` (« projet:lot (vague en cours) » ou « projet:lot (worktree conservé) »). */
interface SharedFile {
  fichier: string;
  avec: string;
}

/** Ce que le précheck de partage a trouvé pour un lot ; absent de l'état quand les deux listes sont vides. */
interface Partage {
  scelles: SealedRisk[];
  fichiers: SharedFile[];
}

export type WaveStatus = 'running' | 'suspended-budget' | 'suspended-quota' | 'done' | 'interrupted';
export type LotStatus = 'queued' | 'implementing' | 'reviewing' | 'fixing' | 'question' | 'ready' | 'handed-back' | 'failed' | 'suspended';
type StepStatus = 'running' | 'ok' | 'failed' | 'interrupted';

export interface WaveState {
  id: string;
  created: string;
  cwd: string;
  /** Plafond des tokens comptés (entrée + écriture de cache + sortie). */
  budget: number;
  consumed: number;
  /** Lecture de cache cumulée : affichée à part, jamais comptée. */
  cacheRead: number;
  status: WaveStatus;
  /** Pid de l'orchestrateur. */
  pid: number;
  /** "projet:lot", dans l'ordre donné. */
  lots: string[];
  /** "projet:lot" des lots que le processus de la vague joue (L610) : une reprise ne joue que ceux qu'elle a repris, `lots` garde tous ceux de la vague ; absent d'une vague d'avant L610. */
  playing?: string[];
  /** Part de la machine de chaque session (L350) : CADENCE_TEST_WORKERS, cœurs ÷ plafond de sessions ; absent d'une vague d'avant L350. */
  testWorkers?: number;
  /** Posée au lancement (L657) : la vague lit les champs `goal` et `budget` des lignes d'`adds.log`. Absente d'une vague d'avant L657, qui les ignorerait : `--add --goal/--budget` y est refusé. */
  addsGoalBudget?: true;
}

export interface StepState {
  n: number;
  kind: SessionKind;
  model: StepModel;
  /** Niveau d'effort demandé à la session (`--effort`, L137) ; absent : celui de la session (`default`, ou une vague d'avant L137). */
  effort?: string;
  status: StepStatus;
  pid?: number;
  sessionId?: string;
  started: string;
  ended?: string;
  tokens?: Tokens;
  headBefore?: string;
  /** La réponse du lead était dans le brief de cette session (L406 : elle vaut raison d'une correction sans commit). */
  answered?: boolean;
  headAfter?: string;
  commits?: string[];
  /** Fichier de la sortie JSON de la session, dans le dossier du lot. */
  report?: string;
  cause?: string;
  /** Vrai quand la sortie structurée vient de la relance de mise en forme (jetons de la relance compris dans `tokens`). */
  formatRetry?: boolean;
  /** Étape `probe` : textes (« sonde de cas limites : … ») des constats qu'elle a envoyés en correction ; `cadence corrections` les rattache à la passe fix qui suit. */
  constats?: string[];
  /** Étape de revue (L638) : chaque constat du rapport avec son rang et ce que L622 en a fait ; absent d'un pas d'avant L638. */
  constatsRevue?: ConstatRevue[];
}


/** Un constat d'une revue tel que le pas le garde (L638) : `rang` est celui avec lequel L622 a lu la marque (un lot rétréci compte la marque dès le rang 2). */
interface ConstatRevue {
  texte: string;
  gravite: string;
  rang: number;
  decision: DecisionConstat;
}

export interface Constat {
  source: 'code' | 'ux' | 'tests';
  gravite: string;
  fichier?: string;
  ligne?: number;
  texte: string;
  /** Classe de défaut rangée par le relecteur (L646), montrée par classe au brief de fix. */
  classe?: string;
  /** Mineur gardé d'une revue antérieure que la dernière ne rapporte plus (L667) : peut-être déjà corrigé, le brief de fix ne le redonne pas. */
  reporte?: true;
}

export interface ReviewSummary {
  conforme: boolean;
  bloquants: number;
  majeurs: number;
  mineurs: number;
  verdict: string;
  sousTaches: string[];
  nonVerifie: string[];
  /** HEAD que la revue a lu. */
  head: string;
  /** HEAD lu de chaque dépôt voisin du lot (L62), sous le chemin déclaré ; absent sans dépôt voisin. */
  repoHeads?: Record<string, string>;
}

export interface LotState {
  project: string;
  repo: string;
  lot: string;
  title: string;
  /** Objectif donné au lancement (`--goal`, ou clé `goal:` du lot, L258) : remplace le titre dans les briefs, rendu au tableau. Absent : le titre. */
  goal?: string;
  /** La clé `goal:` du plan au lancement ou à l'ajout du lot (L657), vide si le plan n'en portait pas : la reprise la compare à celle du plan pour savoir si le plan a changé depuis. Absent d'un état d'avant L657. */
  planGoal?: string;
  visible: boolean;
  small: boolean;
  /** Estimate du plan, en jours (L298) : le délai des étapes d'écriture en est proportionné. Absent (état antérieur) : le délai de base. */
  estimate?: number;
  /** Seuil de l'étape spec (clé de lot `screen:`, L169) : le lot passe par `spec` avant `implement`. Absent : chemin actuel. */
  screen?: Screen;
  /** Lot à `spec: true` sans écran (L188) : il passe par `spec` avant `implement`, sa fiche est back seule. Jamais posé sur un lot à `screen:` : un lot mixte est un lot à écran dont la fiche a un bloc `sujet` (le cycle lit la fiche). */
  specLot?: true;
  /** Lot à `spec: revue` (L650) : son sujet est la revue ; ses passes de fix restent à MAX_PASSES (toFix : pas de passe de convergence, pas d'escalade). */
  revueLot?: true;
  /** Issue de l'étape spec : la fiche écrite (et le nombre de ses hypothèses), ou la raison d'une sortie sous le seuil. */
  spec?: { fiche: string; hypotheses: number } | { sousSeuil: string };
  /** Issue de l'étape accept (L173) : l'acceptation.json du lot (chemin relatif au dépôt) et le commit rouge scellé par le programme, rangé ici et dans git, jamais dans le fichier. */
  /** `rebaseTail`, L676 : les commits que `rebaseOnto` a ajoutés en queue au rebase de `--resume` (CHANGELOG replacé après une publication, base du cliquet) ; la revue gardée (`code.head`) reste sur le dernier commit du lot, ces commits seuls entre elle et HEAD ne la périment pas (`reviewedHead`). */
  accept?: { acceptation: string; rouge: string }; rebaseTail?: string[];
  /** Revue UX de la maquette (L172) : nombre de revues jouées (2 au plus), la dernière conforme ou non, son verdict. */
  maquette?: { passes: number; conforme: boolean; verdict: string };
  /** Constats bloquants et majeurs de la revue de maquette, rendus à la seconde passe `spec` (une seule). */
  maquetteConstats?: Constat[];
  /** Revue de la fiche back (L188) : nombre de revues jouées (2 au plus), la dernière conforme ou non, son verdict. */
  fiche?: { passes: number; conforme: boolean; verdict: string };
  /** Constats bloquants et majeurs de la revue de fiche, rendus à la seconde passe `spec` (une seule, avec ceux de la maquette d'un lot mixte). */
  ficheConstats?: Constat[];
  /** Bloquants+majeurs de chaque revue de fiche non conforme, dans l'ordre : une 3ᵉ revue si ça baisse jusqu'à un seul (L572). */
  ficheCounts?: number[];
  /** Hypothèses de la fiche d'un lot sans écran, une ligne chacune (`R3 : … ; sinon …`) : posées en note du lot, reprises par le tableau de fin de vague (L188). */
  hypotheses?: string[];
  /** Écarts de l'étape accept relevés par le programme, rendus à la seconde passe `accept` (une seule). */
  acceptProblems?: string[];
  /** Écarts de la spec relevés par le programme, rendus à la seconde passe `spec` (une seule). */
  specProblems?: string[];
  /** Sessions spec jouées depuis la dernière question (2 au plus, tous chemins confondus : écarts du programme et constats des revues partagent ce budget). */
  specRuns?: number;
  /** Questions posées par le programme sur des hypothèses coûteuses de la fiche (--answer vide `questions` : elles restent là pour le brief de reprise). */
  specAsked?: string[];
  /** Ids des règles `hypothese` dont `specAsked` pose la question : la réponse du lead les passe en `sourcee` (L297). */
  specAskedRules?: string[];
  /** L632 : la commande de tests que la session a annoncée rouge (`tests.vert` faux) alors que la porte du programme ne la joue pas ; posée et levée à chaque rapport d'écriture. Le lot qui la porte ne ressort pas en simple « prêt » (`unverifiedGoal`). */
  testsHorsPorte?: string;
  /** Lot léger (estimate ≤ orchestrate.review.threshold, L108) : une revue légère, pas de passe des mineurs. Absent : lot ordinaire. */
  light?: boolean;
  /** Passes de correction nées d'un contrôle du programme (tests rouges, code sans test, documentation en retard), comptées dans `pass` : la revue d'un lot léger passe à la revue complète dès que `pass` dépasse ce compte (L565). Absent : aucune. */
  programFixes?: number;
  /** Voie express (L519, `isExpress`) : retouche d'au plus 0,1 j, une seule session d'écriture sans précheck, sonde, revue séparée ni porte « code sans test ». Absent : lot ordinaire. */
  express?: true;
  model: AnyModel;
  readOnlyPlan: boolean;
  /** Dépôts voisins du lot (clé de lot `repos:`, L62), résolus au lancement : chemin déclaré et racine git. Absent : le dépôt du projet seul. */
  repos?: { rel: string; path: string; cite?: string }[];
  /** Node imposé par le `.nvmrc` du projet : ses sessions l'ont en tête du PATH. Absent sans .nvmrc. */
  node?: { version: string; wanted: string; bin: string; /** Versions plus hautes écartées (pas de node exécutable), pour le dry-run. */ skipped?: string[]; /** Dossier de liens (node, npm, npx, corepack) en tête du PATH des sessions. */ link?: string };
  /** Lots du même projet, plus tôt dans la vague, dont celui-ci dépend (`after`) : il attend qu'ils soient prêts. */
  dependsOn?: string[];
  /** Plafond des tokens comptés par les sessions de ce lot, dérivé de l'estimate (L78), plus l'allocation de l'étape spec pour un lot à écran (L191). Absent : seul le budget de la vague borne. */
  budget?: number;
  /** Part de `budget` réservée à l'escalade de modèle (L349, `ESCALATION_RESERVE`), posée au lancement quand `orchestrate.escalation` est déclarée. Les passes ordinaires ne la dépensent pas ; l'escalade engagée la libère. Absente : rien de réservé (lot d'une vague antérieure, ou sans escalade). */
  escalationReserve?: number;
  /** Tokens comptés prélevés sur la vague pour relever `budget` à la dernière passe (L584, `orchestrate.budgetTopUp`), cumulés sur le lot : le plafond se lit contre eux. Absent : aucun prélèvement. */
  budgetTopUp?: number;
  status: LotStatus;
  /** Passes de correction faites. */
  pass: number;
  /**
   * Escalade de modèle (L337, `orchestrate.escalation`) : posée quand les passes prévues sont épuisées. `stage` : `fix` entre la décision et la revue (la correction et la revue neuve jouent au `model`),
   * `done` une fois cette revue lue ou l'escalade écartée. `issue` : `conforme` (la revue escaladée l'est), `rendu` (le lot est rendu malgré l'escalade), `non jouée` (le budget du lot ne la couvrait pas), `échec` (une session escaladée n'a rien rendu : modèle indisponible, coupure, délai).
   */
  escalation?: { model: string; stage: 'fix' | 'done'; issue?: 'conforme' | 'rendu' | 'non jouée' | 'échec' };
  /** Bloquants+majeurs de chaque revue de code non conforme, dans l'ordre : une passe de plus si ça baisse jusqu'à un seul (L205). */
  reviewCounts?: number[];
  /** Vrai une fois la porte « code modifié sans test » jouée (L287) : elle ne se rejoue pas, que la correction ait ajouté un test ou non. */
  testGate?: boolean;
  /** La porte « test vert sans le code du lot » (L646) a été jouée : une fois par lot. */
  testVert?: boolean;
  /** Vrai une fois la sonde de cas limites décidée (L497, `orchestrate.probe`) : jouée, ou écartée faute de passe ou de budget ; elle ne se rejoue pas. Absent sans la clé. */
  probe?: boolean;
  /** Vrai une fois le bibliothécaire appelé avant la revue (L306), ou écarté faute de passe ou de budget : il ne se rappelle pas. */
  docsGate?: boolean;
  /** Vrai entre la décision de la passe du bibliothécaire et la fin de sa session `fix` : celle-ci reçoit le brief de la documentation et l'agent doc-keeper. */
  docsFix?: boolean;
  /** Vrai une fois la passe unique de correction des mineurs lancée (revue conforme avec mineurs) ; elle ne se rejoue pas. */
  minorPass?: boolean;
  /** Passes de correction faites quand la passe des mineurs a été décidée : sert à nommer la dernière passe d'écriture jouée. */
  minorPassAt?: number;
  /** Vrai entre la décision de la passe des mineurs et la fin de sa session `fix` : celle-ci reçoit le brief des mineurs, pas celui des défauts. */
  minorFix?: boolean;
  /** Mineurs confiés à la passe des mineurs (lignes de proposition) : retirés des propositions si la revue courte qui la suit est conforme. */
  minorLines?: string[];
  /** Porte du programme en cours (L395) : sa commande tourne, sans session claude. Posée au départ de chaque commande (build, puis tests), retirée à sa fin ; lue par `--status` et la bande pour ne pas dire « implémentation » d'un lot qui attend sa suite. */
  gate?: { label: 'build' | 'tests'; started: string; /** Vrai quand la commande tourne sur l'hôte `gate.host`, ou attend son créneau de porte là-bas (`waiting`), L624 : le lot ne tient alors ni file du pool ni créneau annoncé. Absent : porte locale, qui pèse sur la machine. */ remote?: true; /** Vrai tant que la porte attend un créneau de porte sur l'hôte (`gate.maxParallel`, L624) : aucune commande ne tourne encore, `label` est celle qui suivra ; le lot ne tient ni file du pool ni créneau annoncé. Retiré quand la commande part. */ waiting?: true };
  /** Fois où le programme a joué la suite complète de la porte pour ce lot (L518) : une par suite complète jouée (après une écriture hors worktree, à l'intégration en worktree), hors rejeux seuls des rouges. Absent tant que la porte n'a pas joué de tests ; colonne « suites » du tableau. */
  suiteRuns?: number;
  /** Chaque porte de tests jouée pour ce lot, ciblée ou complète (L590) : sa portée, les fichiers du diff qu'elle visait (vide pour une suite complète), son code, sa durée en secondes et, pour une suite complète jouée à la place d'une porte ciblée, le motif. Absent d'un état écrit avant L590 : se lit comme une liste vide. */
  portes?: { portee: 'ciblee' | 'complete'; fichiers: string[]; code: number; duree: number; motif?: string }[];
  /** Prochaine étape à jouer ; null = cycle terminé. Relue à la reprise. */
  next: StepKind | null;
  startedSha?: string;
  steps: StepState[];
  /** Constats à corriger par la prochaine session `fix`. */
  constats: Constat[];
  code?: ReviewSummary;
  /** Constats (toutes gravités) de la dernière revue de code lue, les majeurs mis de côté exclus (L622) : montrés à la revue de code suivante, qui juge « absent de la revue précédente » avec, et comparés aux majeurs qu'elle marque `inchange: true`. */
  codeConstats?: Constat[];
  ux?: ReviewSummary;
  uxNote?: string;
  /** Contrôles lancés par le programme (tests, build) au `head` indiqué, passés au relecteur tant que HEAD n'a pas bougé. */
  checks?: { head: string; /** Arbre git de `head` (L397) : `cadence verify --gate` ne reprend ces résultats que pour un sha dont l'arbre est celui-ci. */ tree?: string; runs: { label: 'tests' | 'build'; command: string; code: number; /** Porte ciblée (L590) : les tests liés aux fichiers du lot seulement, `command` est alors la commande liée avec `{files}` ; jamais reprise comme verdict de la suite. Absent : suite complète. */ portee?: 'ciblee'; /** Tests rouges dans la suite entière mais verts rejoués seuls (L354) : écartés par la porte ; code 0 si rien d’autre ne reste rouge, « déjà rouges » si la ligne de base porte le reste, sinon le lot repart en correction avec les seuls tests restés rouges. */ instables?: string[]; /** Tests rouges dont tous les échecs l'étaient déjà au sha de départ (L213) : nombre d'échecs, pas un défaut du lot. */ dejaRouges?: number; /** Où la commande a tourné quand ce n'est pas ici (L403) : hôte, sha et cache de `orchestrate.gate.host`, ou « local » après une connexion perdue. Absent : en local, comme avant. */ lieu?: string }[] };
  /** Ligne de base des tests (L213) : échecs déjà présents au sha de départ du lot, listés à part dans le tableau de fin de vague. `verified` : rejoués par le programme à ce sha ; sinon annoncés par la session, non vérifiés. */
  /** Tests « instables sous charge » (L354) : rouges dans la suite de la porte, verts rejoués seuls ; jamais comptés, jamais corrigés. Journal du lot et `cadence perf`. */
  instables?: string[];
  /** Tests au « délai trop juste » (L510) : rouges dans la suite pour avoir expiré, verts seuls à au moins 80 % de leur délai ; jamais corrigés. Durée du rejeu seul et délai en ms. */
  delaisJustes?: { test: string; ms: number; limit: number }[];
  baseline?: { sha: string; command?: string; failures: string[]; verified: boolean };
  /** Dossier où le Playwright d'une étape (ux, ou implement/fix d'un lot visible) a rangé captures et snapshots (dans le dossier de la vague, hors du dépôt). */
  uxCaptures?: string;
  /** Vague d'où le lot reprend sa branche conservée (L301, L311) : le lot repart de ses commits, sans contrôle préalable. */
  resumedFrom?: string;
  /** Avec `resumedFrom` : le lot avait déjà été revu dans cette vague. Il repart alors à la correction des constats de sa dernière revue (ou à la revue s'il n'en a pas) ; sinon à l'écriture. */
  resumedReviewed?: boolean;
  /** Reprise d'un lot rendu par `--add` (L563, L622) : index de la première étape que le plafond de mur compte. Les étapes d'avant la reprise ne comptent plus, comme ses passes (pass repart à 0). Absent : toutes les étapes comptent. */
  wallFrom?: number;
  /** Constat du contrôle préalable (livrable en partie présent), joint au brief de chaque passe implement (pas à la spec ni à une correction). */
  precheck?: string;
  /** Verdict du contrôle préalable une fois lu (« oui » sans preuve = « partiel »), gardé au journal pour mesurer la part de « oui » (L288). Absent : pas de contrôle. */
  precheckVerdict?: 'oui' | 'partiel' | 'non';
  /** Ce que le contrôle préalable a lu (fichiers, code voisin, tests), rogné et borné (L523) ; joint au brief de la première passe implement (pas à une passe implement reprise ni à une correction) et, pour un lot à étape de spec, à chaque passe de spec (L666 : la lecture finit par les cas limites de la règle). Absent : pas de lecture. */
  precheckLu?: string;
  /** Précheck de partage (L500) : tests scellés d'autres lots et fichiers que touche aussi un autre lot, lus dans git au départ du lot ; joint au brief de l'implémentation et dit au tableau. Absent : rien de partagé, ou lot repris. */
  partage?: Partage;
  /** Réponse de l'humain à une question, jointe au brief de la prochaine session puis effacée. */
  pendingAnswer?: string | null;
  verdict: string | null;
  uxVerdict: string | null;
  questions: string[];
  /** Choix d'interprétation faits par les sessions d'écriture, relus par la revue et rendus au lead. */
  choix: string[];
  answers: string[];
  /** Mineurs et sous-tâches proposées, rendus au lead (pas ajoutés au plan). */
  proposals: string[];
  /** Pour une sous-tâche proposée : le HEAD que la revue qui l'a émise a lu (L422), pour marquer au tableau celles que des commits du lot ont pu traiter depuis. Absent des états plus anciens. */
  proposalHeads?: Record<string, string>;
  warnings: string[];
  /** Commit du plan qui porte le verdict enregistré. */
  outcome: string | null;
}

/** Début de l'avertissement d'un rapport de précheck illisible (Sonnet) : le journal le garde, `cadence perf` s'en sert pour ne pas compter ce lot « non » (L293). */
/** Avertissement d'un rapport du précheck local illisible : l'étape reste `ok`, le lot se replie sur Sonnet (L322, lu par `cadence perf` pour compter l'échec du local). */
export const LOCAL_PRECHECK_UNREADABLE = 'contrôle préalable : rapport du modèle local illisible';
export const PRECHECK_UNREADABLE = 'contrôle préalable illisible, implémentation lancée';

/** Nom de dossier d'un lot dans la vague : le « / » d'un id de sous-tâche (`Q4/accueil-4-ux12`) ou d'un projet imbriqué (`groupe/gamma`) devient « __ » ; sans « / » le nom est inchangé. */
export const lotSlug = (project: string, lot: string) => `${project.split('/').join('__')}--${lot.split('/').join('__')}`;

/** Branche d'un lot de vague : `cadence/<vague>/<projet>--<lot>` (R14) ; un projet `.` devient `_`. */
export const lotBranch = (wave: string, project: string, lot: string): string => `cadence/${wave}/${lotSlug(project, lot).replace(/^\./, '_')}`;
/** Dossier du worktree d'un lot de vague lancée hors du dépôt : `<dossier de la vague>/worktrees/<projet>--<lot>` (R14). */
export const lotTreeDir = (waveDir: string, project: string, lot: string): string => join(waveDir, 'worktrees', lotSlug(project, lot));
