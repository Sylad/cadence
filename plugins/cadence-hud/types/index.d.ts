export type RateLimit = { kind: string; percentUsed: number; resetsAt?: string }

export type Usage = {
  percent?: number
  tokens?: number
  window: number
  usd?: number
  limits: RateLimit[]
}

/** Ce que `/hud cmd` sait d'une commande d'arrière-plan comptée : l'outil, son nom court et l'heure (ms) où le mod l'a vue naître. */
/** L1193 : `persistent`, un Monitor qui vit jusqu'à sa fin vue (ni délai ni « sans fin vue » au bout d'une heure) ; `until`, l'heure (ms) où un Monitor à délai expire. */
export type CommandInfo = {
  tool: string
  label: string
  since: number
  persistent?: boolean
  until?: number
  /** Revue L1193 (17-12) : le dernier signe de vie (ms) d'un Monitor, un de ses événements ; un persistant muet depuis 6 h est « sans fin vue ». */
  seen?: number
}

// dans `declare module 'claude-code'`, « CommandInfo » nommerait le type des commandes slash du module : un alias hors du bloc lève l'ambiguïté
export type BackgroundCommandInfo = CommandInfo

/** Un passage du banc de cadence 2, une ligne de `historique.jsonl` (ligneHistorique de v2/src/bench/verdict.ts) ; `sequence` : ligne `type: 'sequence'` (v2/src/sequence/verdict.ts). */
export type BancPassage = { date: string; candidat: string; bancs: string[]; hebdo: boolean; vert: boolean; rouges: string[]; sequence?: boolean; niveau?: string }

/** Les sous-agents de la session qui travaillent (L802 : `running`, `pending` ou `waiting`, retenu par un travail ; jamais un agent `idle`, au repos qui attend un message) ; `names` les nomme tous. */
export type AgentsSummary = { running: number; names: string[] }

/** Ce qu'un modèle a consommé sur la session : tokens (entrée + sortie + cache) et dollars qui lui sont attribués. */
export type ModelSpend = { tokens: number; usd: number }

/** La consommation par modèle, par nom court (`fable`, `sonnet`…), et le dernier total de coût déjà réparti. */
export type ModelsSummary = { byModel: Record<string, ModelSpend>; usdSeen: number }

export type WaveStep = {
  kind: string
  model: string
  started: string
  pid?: number
  alive: boolean
  sub: number
}

export type WaveLot = {
  project: string
  /** Chemin absolu du dépôt du lot (`repo` de son état, écrit par orchestrate) : la commande `raf ux` à copier commence par `cd` là (L412). */
  repo?: string | null
  lot: string
  title: string
  status: string
  pass: number
  model: string
  next: string | null
  steps: number
  /** Les pas du lot (genre, statut, début, fin), dans l'ordre : la frise du cycle du panneau des lots (L413) en tire ses étapes. Absent d'un collecteur plus ancien. */
  trail?: { kind: string; status: string; started: string; ended?: string }[]
  step: WaveStep | null
  /** Porte du programme en cours (build ou tests), sans session claude ; absente hors d'une vague vivante. */
  gate?: { label: string; started: string } | null
  /** Questions posées par la session (L412), vides hors de l'état `question`. */
  questions?: string[]
  /** Issue du lot (état `handed-back` ou `failed` : la cause du rendu), `null` ou absente sinon (L412). */
  outcome?: string | null
  /** Verdict de la revue UX de la session (L412), posé au plan par `raf ux`. */
  uxVerdict?: string | null
  /** Le lot est visible : son verdict UX se pose au plan (L412). */
  visible?: boolean
  /** Plafond des tokens du lot, part réservée à l'escalade comprise (`budget` de son état, L414) ; absent d'un état sans budget. */
  budget?: number | null
  /** Part de `budget` réservée à l'escalade de modèle ; absente sans escalade déclarée. */
  escalationReserve?: number | null
  /** L'escalade de modèle est engagée : la part réservée est libérée. */
  escalated?: boolean
  /** Estimate du plan, en jours : la taille du lot, clé du temps habituel de `cadence perf`. */
  estimate?: number | null
  /** Le lot est passé par une étape de la chaîne spec (classe « +spec » de `cadence perf`). */
  spec?: boolean
  /** Tokens comptés par les étapes du lot, comme le journal de `cadence perf`. */
  consumed?: number
  /** Début de la première étape (ISO), nul sans étape. */
  since?: string | null
}

export type Wave = {
  id: string
  pid: number
  cwd: string
  cap?: number | null
  started: string
  status?: string
  budget?: number
  consumed?: number
  /** Vraie pour une vague dont le processus orchestrate vit ; fausse pour la dernière vague terminée, gardée en gris. */
  live: boolean
  /** Nombre de dépôts que la vague tient encore (registre des vagues) : ils prennent chacun un créneau, dans la limite de son plafond. */
  repos?: number
  /** Lots de la vague qui tiennent une session claude en mode worktree (registre des vagues, L589 ; hors lots réglés, en attente ou en porte) : un créneau chacun, dépôt tenu ou non ; absent hors worktree ou d'un cadence plus ancien. */
  lanes?: number
  /** Fin de la vague (date de son wave.json), seulement quand `live` est fausse. */
  ended?: string
  lots: WaveLot[]
}

/** Une session lancée à la main par le lead et inscrite par `cadence lead hold` (`holds/<étiquette>.json` du dossier de cadence) : elle prend un créneau jusqu'à son échéance. */
export type LeadHold = { label: string; since: string; expires: string }

/** Un run de `cadence run` vivant (L710) : il prend un créneau de sessions comme une session du lead. */
/**
 * L1193 : ce que la bande lit du moteur de lots (`<CADENCE_HOME>/moteur/etat.json`, src/lead/moteur-etat.ts, et son verrou de passage) : les lots lancés
 * pas encore finis qui ne sont pas déjà des runs vivants de cette machine (`runs`, leur machine), les revues jetables vivantes, le moteur lui-même vivant
 * (un passage qui tient le verrou, ou la boucle `moteur-boucle`), l'heure (ms) de l'état lu ; `illisible` : l'état existe mais ne se lit pas.
 */
export type EngineSeen = {
  runs: { machine: string; projet: string; lot: string; /** 2e revue L1120 : l'id du run, quand sa source le donne. */ run?: string }[]
  revues: number
  actif: boolean
  at: number | null
  illisible: boolean
  /** Revue L1120 : ceux des `runs` pris aux relevés gardés des tirages (runs-vus), avec l'heure (ms) de leur relevé ; une lecture fraîche de leur machine les remplace. */
  releves?: { machine: string; projet: string; lot: string; at: number; /** 2e revue L1120 : l'id du run, quand le relevé le donne. */ run?: string }[]
  /** Revue L1120 : l'heure (ms) des runs pris à l'état et au journal du moteur (null sans) : la date dite quand les relevés sont remplacés. */
  atHorsReleves?: number | null
  /** Revue L1120 : les machines de `hud.machines` que la bande n'a pas pu lire (pas encore lue, injoignable, lecture trop vieille), avec la raison. */
  nonLues?: string[]
  /** L1329 : ce que le moteur a noté de ses places par machine, à l'instant `at` (`.cadence/places-releve.tsv`, ce que lit la salle) ; absent sans relevé lisible. */
  places?: { machine: string; prises: number; places: number; at: number }[]
}

export type LiveRun = { id: string; repo: string; /** L956 : le lot du run, quand son état le dit. */ lot?: string | null; /** L1346 : les lots de sa fournée, porteur en premier. */ lots?: string[] }

/**
 * L956 : une publication ouverte (`cadence release`, marque `<CADENCE_HOME>/publications/*.json` de src/repo/tenue.ts) qui tient son dépôt, lue par le
 * collecteur : son projet, sa version, depuis quand, son étape, et ce qui tourne encore dans le dépôt (runs vivants, porte qui le tient).
 */
export type PublicationTenue = { projet: string; version: string; since: string; etape: string; runs: { id: string; lot: string | null; lots?: string[] }[]; portes: string[] }

/**
 * Un run de `cadence run` à montrer (L687, D-1), lu de son fichier d'état (`.cadence-run/<dépôt>-<id>.json`) et de son verrou : `etat` est celui de
 * `cadence run --liste` (`en-cours` sans porteur vivant devient `interrompu`), `role` celui du porteur vivant (`session` : il joue ; `attente` : il attend le quota), null sans porteur.
 */
export type ShownRun = {
  id: string
  repo: string
  lot: string | null
  /** L1346 : tous les lots d'une fournée, porteur en premier ; absent d'un run d'un seul lot. */
  lots?: string[]
  etat: string
  role: string | null
  debut?: string | null
  modele?: string | null
  cout?: number | null
  /** La première ligne de la demande. */
  titre: string
  /** L'heure de reprise d'un run en quota. */
  reprise?: string | null
  /** La dernière écriture de l'état (ISO). */
  vu: string
  /** L996 : la question que la session a posée (état `attente`, le `detail` de son état) ; absente sinon ou d'un collecteur plus ancien. */
  question?: string | null
}

/** L996 : une autre machine de la clé `hud.machines` de cadence.yaml : son nom et la commande qui rend son `cadence run --liste`, ou le fichier qui le garde. */
export type MachineSource = { name: string; command?: string; file?: string }

/** L996 : la clé `hud:` de cadence.yaml : le nom de cette machine (`local`, sinon le nom d'hôte) et les autres. */
export type MachinesConfig = { local: string | null; machines: MachineSource[] }

/** L996 : un run d'une machine, lu de `cadence run --liste` (autre machine) ou du collecteur (celle-ci). `since` : son début (ms), de son état ou de son id. */
export type MachineRun = { id: string; repo: string | null; lot: string | null; etat: string; live: boolean; since: number | null; titre: string; question: string | null; notes: string[] }

/** L996 : ce que le panneau des machines montre d'une machine : ses runs, les agents de cette session (machine locale), l'heure de la lecture (ms), l'erreur. */
export type MachineView = { name: string; local: boolean; runs: MachineRun[]; agents: string[]; readAt: number | null; error: string | null }

/** L996 : la dernière lecture des autres machines (le cadence.yaml qui les déclare, chacune lue) ; la machine locale est lue au dessin. */
export type MachinesBoard = { config: string | null; local: string; remote: MachineView[]; /** revue L1120 : le début de cette lecture (ms) */ readAt?: number }

/** Une ligne de `cadence lead tour --json` (L149) : ce que la bande en garde pour dessiner l'avancement d'un plan. */
export type Project = {
  project: string
  /** ids des lots en cours (absent d'un cadence trop ancien) */
  doing?: { id: string }[]
  progress: { done: number; doing: number; todo: number; added7: number }
}

/** Un lot non clos de `cadence lead tour --json` (L401) ou, dans un plan natif, une sous-tâche non close (`<lot>/<n>`, `parent` = le lot, jamais d'`after`). */
export type TourLot = { id: string; title: string; status: 'todo' | 'doing'; after: string[]; parent?: string; /** La revue de code du lot est posée au plan (L413) ; absent sans revue ou d'un cadence plus ancien. */ reviewed?: true } & ChainFields

/** L888 : l'issue d'une revue, d'un verdict UX ou d'une QA posés au plan : le jour, conforme ou non. */
export type Issue = { date: string; ok: boolean }

/** L888 : ce que `cadence lead tour --json` dit d'un lot pour la chaîne du panneau cadence ; chaque champ absent quand le plan ne dit rien (ou d'un cadence plus ancien). */
export type ChainFields = { review?: Issue; ux?: Issue; visible?: true; /** « à décider » (titre ou note) : depuis la dernière note qui le dit, sinon la création. */ decide?: { since?: string }; qa?: Issue }

/** L888 : un lot clos du tour. */
export type ClosedLot = { id: string; finished: string; /** Le plan dit le lot livré hors de cadence deliver (L530) ; absent sinon. */ delivered?: true; /** L888 : le jour de la livraison. */ deliveredOn?: string; qa?: Issue; visible?: true }

/** L888 : un état de `cadence run` lu par RUN_STATES pour le panneau cadence (`/hud panneau`). `live` : un processus vivant tient son verrou ; `role` : le sien (`session`, `attente`). */
export type RunEtat = {
  id: string
  repo: string
  lot: string | null
  /** L1346 : tous les lots d'une fournée, porteur en premier ; absent d'un run d'un seul lot. */
  lots?: string[]
  /** L1346 : les lots de la fournée restés sans commit, notés à la fin du run ; absent sinon. */
  lots_sans_commit?: string[]
  etat: string
  live: boolean
  role: string | null
  debut: string | null
  modele: string | null
  /** Coût du run en dollars (0 sans). */
  cout: number
  /** Le sha court de la cible après intégration (`integre` de l'état) ; null avant. */
  integre: string | null
  /** L'issue de chaque porte jouée, dans l'ordre. */
  portes: boolean[]
  /** Le run est une correction après revue. */
  correction: boolean
  /** Le lot est visible d'après l'état du run ; null quand l'état ne le dit pas. */
  visible: boolean | null
  /** La question posée (état `attente`) ; null sinon. */
  question: string | null
  /** La première ligne du détail de l'état. */
  detail: string
  /** L'heure de reprise d'un run qui attend le quota. */
  reprise: string | null
  /** La dernière écriture de l'état (ISO). */
  vu: string
}

/** L888 : une source de la section « En fond » (clé `hud.fond` de cadence.yaml) lue : sa dernière ligne, ou l'erreur de lecture. */
export type FondView = { name: string; text: string | null; error: string | null }

/** L888 : une lecture, ou l'erreur qui l'a empêchée (A8 : une source illisible se dit sur sa section). */
export type Lu<T> = { ok: true; value: T } | { ok: false; error: string }

/** L888 : ce que le panneau cadence a lu. `null` : pas encore lu. */
export type CadenceBoard = {
  /** Heure (ms) de la dernière lecture. */
  at: number
  runs: Lu<{ runs: RunEtat[]; leadUx: 'human' | 'lead' }> | null
  tour: Lu<LotsBoard> | null
  failed: Lu<FailedDelivery[]> | null
  last: Lu<LastDelivery[]> | null
  /** null : aucune clé `hud.fond` déclarée ; sinon le fichier qui la porte et chaque source lue. */
  fond: { config: string; sources: FondView[] } | null
}

/** Une ligne du tour pour le panneau des lots : le projet, l'erreur du tour s'il n'a pas pu être lu, ses lots non clos. */
export type LotsRow = { project: string; error?: string; lots?: TourLot[]; /** Lots clos et leur jour de clôture (L415) ; absent d'un cadence plus ancien ou sans lot clos daté. */ closed?: ClosedLot[]; /** L888 : les lots clos depuis le dernier tag de version (`unpublished` du tour) ; absent quand rien n'attend. */ unpublished?: { tag: string; lots: string[] }; /** L'avancement du projet (L481), que le panneau des lots écrit à côté du projet (D-1) ; absent d'un cadence plus ancien. */ progress?: Project['progress']; /** Ids des lots en cours (L481), pour les chiffres de l'avancement. */ doing?: { id: string }[] }

/** Ce que le panneau a lu : les lignes du tour, et si cadence est trop ancien pour porter `lots`. */
export type LotsBoard = { rows: LotsRow[]; outdated: boolean }

/** Une livraison en échec d'un projet (L412) : la dernière ligne de `deliveries-failed.log`, quand aucune livraison verte ne l'a suivie. */
export type FailedDelivery = { project: string; day: string; sha: string; reason: string }

/** La dernière livraison d'un projet (L415), lue par le script LAST_DELIVERIES : son jour et son sha, verte ou rouge, et le jour de la dernière livraison verte (nul sans). */
export type LastDelivery = { project: string; day: string; sha: string; status: 'verte' | 'rouge'; green: string | null }

/** Ce que le dessin demande : placer `id` juste avant ou après `target` (L402). */
export type MoveAsk = { id: string; target: string; place: 'before' | 'after' }

/** Le dernier mot du panneau sur un déplacement : fait (`done`, le plan est à commiter), sans effet (`unchanged`, le lot était déjà à cette place dans le plan) ou refusé avec sa raison (`refused`). */
export type LotsNotice = { text: string; kind: 'done' | 'unchanged' | 'refused' }

/** `en-cours.json` du banc : le passage qui tourne (écrit à chaque changement de phase par `passage`). */
export type EnCours = { run: string; debut: string; candidat: string; reference: string; bancs_total: number; banc: string; repetition: number; phase: string; phase_debut: string; termines: number; /** Banc séquence seulement : « k/n » (étape 0 = préparation) et nombre de répétitions. */ etape?: string; repetitions?: number }

declare module 'claude-code' {
  interface PluginState {
    'cadence-hud': {
      /** Les passages du banc lus de `historique.jsonl` (Task 16, cadence 2) ; null quand le fichier n'existe pas. */
      banc: BancPassage[] | null
      /** Le passage du banc en cours (`en-cours.json`) ; null quand aucun ne tourne. */
      enCours: EnCours | null
      /** L888/t1 (A8) : pourquoi la dernière lecture du banc a échoué (code non nul, délai, sortie illisible) ; null quand elle a réussi. */
      bancErreur: string | null
      usage: Usage | null
      agents: AgentsSummary
      /** Identifiants des commandes d'arrière-plan (Bash, Monitor) en cours, sous-agents compris. */
      commands: string[]
      /** Commande → identifiant du sous-agent qui l'a lancée ; une commande de la session principale n'y figure pas. */
      commandOwners: Record<string, string>
      /** Commande → outil, nom et heure de lancement (pour `/hud cmd` et l'âge au-delà duquel elle n'est plus comptée en cours). */
      commandInfo: Record<string, BackgroundCommandInfo>
      models: ModelsSummary
      waves: Wave[]
      /** Les vagues finies du dossier, la plus récente d'abord (vagues finies des 7 derniers jours), qu'une vague vive ou non (L412) : lues par « ce qui attend une décision » du panneau des lots, jamais par la bande (qui ne voit, dans `waves`, que la dernière et sans vague vivante). */
      endedWaves: Wave[]
      /** Sessions du lead inscrites par `cadence lead hold` (celles dont l'échéance est passée sont écartées au dessin). */
      leadHolds: LeadHold[]
      /** Runs de `cadence run` vivants (L710) : ils comptent dans les créneaux. */
      liveRuns: LiveRun[]
      /** L956 : les publications ouvertes qui tiennent leur dépôt (collecteur de la bande). */
      publications: PublicationTenue[]
      /** Les runs de `cadence run` à montrer avec leur état (L687) : vivants, intégrés depuis moins de 30 min, en attente d'un geste depuis moins de 12 h. */
      shownRuns: ShownRun[]
      /** L1193 : le moteur de lots vu du collecteur (ses runs sur toutes ses machines, ses revues, s'il vit) ; null sans moteur. */
      engine: EngineSeen | null
      /** Le panneau des lots est ouvert (L687) : la bande ne répète pas l'historique du banc qu'il montre. */
      lotsOpen: boolean
      /** Plafond de sessions simultanées appliqué (CADENCE_MAX_SESSIONS, 2 par défaut, borné par le plafond du lead, L802). */
      slotCap: number
      /** Le réglage CADENCE_MAX_SESSIONS seul (L802) : au-dessus de `slotCap`, la ligne des créneaux dit « plafond du lead, réglage N ». */
      slotSetting: number
      /** Ce que le panneau des lots (`/hud lots`) a lu de `cadence lead tour --json` ; null avant la première lecture réussie. */
      lotsBoard: LotsBoard | null
      /** La dernière lecture du panneau des lots a échoué, et pourquoi (L1164 : délai, lancement, code de sortie, sortie illisible) ; null après une lecture réussie. */
      lotsFailure: string | null
      /** Le repli choisi par projet dans le panneau des lots (vrai = replié) ; un projet absent suit le défaut (replié au-delà de 20 lots ouverts). */
      lotsFolds: Record<string, boolean>
      /** Les dépliages choisis dans le panneau des lots (vrai = déplié) : `more:<projet>` (le reste du projet au-delà de 5 lots), `open:<projet>#<lot>` (les sous-lots d'un lot) ; absent, replié. */
      lotsViews: Record<string, boolean>
      /** Le résultat du dernier déplacement demandé dans le panneau ; null avant le premier. */
      lotsNotice: LotsNotice | null
      /** Les livraisons en échec lues pour le panneau des lots (L412), une par projet au plus. */
      lotsDeliveries: FailedDelivery[]
      /** La dernière livraison de chaque projet lue pour le panneau des lots (L415). */
      lotsLast: LastDelivery[]
      /** Heure (ms) de la dernière lecture réussie du panneau des lots. */
      lotsAt: number
      /** L1171 (D-67) : la version du mod lue dans son plugin.json à l'ouverture de la session ; null tant qu'elle n'est pas lue ou si elle est illisible. */
      modVersion: string | null
      /** L1171 (D-67) : la version du cadence du PATH, le sha de la copie en service et si le PATH en est ; relue avec le tour ; null avant la première lecture. */
      cadenceVersions: { version?: string; service?: string; enService?: boolean } | null
      /** L996 : le panneau des machines (`/hud machines`) : la dernière lecture des autres machines ; null avant la première. */
      machinesBoard: MachinesBoard | null
      /** L888 : le panneau cadence (`/hud panneau`) : la dernière lecture de ses sources ; null avant la première. */
      cadenceBoard: CadenceBoard | null
      /** L1186 (D-69) : le dernier compteur du jour lu de `cadence lead jour --json` (sa ligne, son jour, le dossier demandé, l'heure) ; null avant la première lecture réussie. */
      jourLu: { ligne: string; jour: string; dossier: string; at: number } | null
      /** L1186 : la dernière lecture du compteur du jour a échoué (la bande garde la valeur d'avant avec son heure). */
      jourEchec: boolean
      error: string | null
      isHidden: boolean
      now: number
    }
  }
}
