// La salle des machines (L1126) : ce que le serveur de `cadence salle` envoie à la page. Rien n'y est propre à une machine ni à un dossier :
// les machines viennent de la clé salle: de cadence.yaml, les étapes des états de cadence run et des sources déclarées (docs/salle.md).

/** Un run vole (session, porte… en cours), attend une réponse ou un quota, est bloqué, ou a fini (intégré, ou fini sans intégration). */
export type StatutRun = 'vol' | 'attend' | 'bloque' | 'fini';

/** Une étape de la chaîne d'un run : faite, en cours, rouge (là où il s'est arrêté), ou à venir. */
export interface EtapeRun {
  nom: string;
  etat: 'fait' | 'actif' | 'rouge' | 'avenir';
  debut?: string;
  fin?: string;
  /** Déclarée par une source du journal (salle.sources), pas par cadence run. */
  source?: string;
}

export interface RunSalle {
  id: string;
  projet: string;
  lot?: string;
  demande: string;
  machine: string;
  statut: StatutRun;
  /** Pourquoi ce statut, dit à l'humain : « porte rouge, corrections épuisées », « question posée », « sans événement depuis 24 min ». */
  raison: string;
  /** Le nom de l'étape où il est (la balise de la carte). */
  etape: string;
  etapes: EtapeRun[];
  debut: string;
  /** Le dernier signe de vie : écriture de l'état, du journal ou de la session. */
  dernier: string;
  fin?: string;
  /** Intégré : le sha de la cible. */
  integre?: string;
  modele?: string;
  cout?: number;
  /** Pour reprendre un run bloqué ou en attente. */
  reprendre?: string;
  /** Son processus est arrêté (interrompu, ou mort en cours de route) : ni en vol ni dans le ciel, dans la ligne repliée sous lui (L1126/t2, point 9). */
  arrete?: boolean;
  /**
   * Vu par le journal du moteur seulement (spec v3, R2) : une ligne `LANCÉ <machine> <projet>:<lot>` sans fin écrite pour ce lot, sur une
   * machine qu'on ne lit pas. Dessiné en contour, son détail (session, porte) n'est pas lu ; jamais bloqué par une durée de silence (L1126/t6).
   */
  moteur?: boolean;
  /**
   * Resté de la dernière lecture réussie d'une machine qu'on ne lit plus à jour (injoignable ou figée), et pas fini alors (L1126/t7) : rien ne
   * prouve qu'il vole encore. Jamais bloqué par son âge ; le journal du moteur l'emporte sur lui (salle-evenements.ts, runsDuCache), un run plus
   * récent de son lot le sort du ciel, et la page le replie 24 h après son dernier signe de vie.
   */
  cache?: boolean;
}

/** Un événement du fil de bord : une ligne du journal documenté (heure, type, machine, lot, texte). */
export interface Evenement {
  heure: string;
  type: string;
  machine: string;
  /** « projet:lot », « projet », ou vide. */
  lot: string;
  texte: string;
  /** Le run qu'il concerne, quand il en concerne un (son id ; la page le distingue d'un run d'une autre machine par `machine`). */
  run?: string;
  /** Le nom de la source déclarée qui l'a écrit (`salle.sources[].nom` : « moteur », « pré-lecture »). */
  source?: string;
  /** Une source illisible : un état qui dure, daté de l'apparition de son message, montré tant qu'il dure (même au-delà de 24 h). */
  panne?: boolean;
}

export interface MachineSalle {
  nom: string;
  libelle: string;
  lire: 'local' | 'ssh' | 'fichier' | 'commande';
  creneaux?: number;
  /** Heure de la dernière lecture réussie. */
  lu?: string;
  /** La dernière lecture a échoué : pourquoi ; `runs` reste celui de la dernière lecture réussie. */
  erreur?: string;
  /** Depuis quand la lecture échoue sans relâche (spec v3, R2 : « non lue depuis 09:00 ») : l'heure du premier échec de la suite en cours. */
  erreurDepuis?: string;
  /**
   * Lue, mais son instantané n'est plus réécrit (portable fermé, synchro arrêtée) : l'heure de cet instantané, posée par la salle qui le lit
   * quand il a plus de 5 min et ne change plus (salle-fige.ts). La page dit « figée depuis HH:MM ».
   */
  figeDepuis?: string;
  /** Pas encore lue (la première lecture d'une machine distante est en cours). */
  enLecture?: boolean;
  runs: RunSalle[];
}

export interface ProjetSalle {
  nom: string;
  rang: number;
  commits30: number | null;
  integresAujourdhui: number;
}

/** Ce que la page reçoit à chaque lecture. */
export interface VueSalle {
  maintenant: string;
  /** Dans l'ordre de la config ; une machine pas encore lue porte `enLecture`. */
  machines: MachineSalle[];
  evenements: Evenement[];
  projets: ProjetSalle[];
  /** Une erreur qui empêche toute lecture (cadence.yaml mal formé) : la page entière la dit. */
  erreur?: string;
  bloqueApresMin: number;
  /** Les compteurs du jour (maquette) : runs lancés, intégrations sans geste du lead, revues de code. */
  compteurs?: { lances: number; integresSeuls: number; revues: number };
  /** Les noms des sources déclarées : sans « moteur » ni « pré-lecture », leurs cases et colonnes sont absentes de la page. */
  sources?: string[];
  /** Une livraison est connue (ligne LIVRÉ d'une source, QA d'un run) : la colonne « En prod » existe. */
  prod?: boolean;
}

/** Ce que `cadence salle --etat` imprime : les runs d'une machine vus par elle-même (lue par ssh, fichier ou commande ailleurs). */
export interface EtatMachine {
  lu: string;
  runs: RunSalle[];
  evenements?: Evenement[];
  /** Les noms des sources que cette machine déclare (revue du 10-12 23 h 42 : ses lignes de moteur ouvrent la case Moteur ici aussi). */
  sources?: string[];
}
