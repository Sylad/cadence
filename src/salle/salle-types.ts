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
  /** L1259 : ce que dit une étape rouge qui n'est pas celle où le run s'est arrêté (« rouge · correction en cours » : la porte que la session corrige). */
  note?: string;
}

export interface RunSalle {
  id: string;
  projet: string;
  lot?: string;
  /** L1346 : tous les lots d'une fournée (`cadence run --avec`), porteur en premier ; absent d'un run d'un seul lot. */
  lots?: string[];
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
  /** L1297 : d'un run qui attend, l'heure où il s'est mis à attendre, écrite dans son état (`dernier` bouge avec tout fichier retouché). */
  posee?: string;
  /** Intégré : le sha de la cible. */
  integre?: string;
  /** L1297 : intégré sur la branche principale de son dépôt (true), ou reporté sur une autre, celle de son lot (false) ; absent : branche inconnue. */
  principale?: boolean;
  modele?: string;
  cout?: number;
  /** Le geste d'un run bloqué ou en attente : la reprise par --reponse, ou le relancement d'un run arrêté avant toute session (L1061). */
  reprendre?: string;
  /** Son processus est arrêté (interrompu, ou mort en cours de route) : ni en vol ni dans le ciel, dans la ligne repliée sous lui (L1126/t2, point 9). */
  arrete?: boolean;
  /**
   * L1297 : d'un run bloqué ou en attente, ce que `cadence run` accepte pour le sortir de la ligne repliée : `clore` (--clore), `reprendre`
   * (--clore le refuse : la commande de `reprendre`), `tenu` (un processus le tient : aucune des deux). Absent : une version plus ancienne.
   */
  nettoyage?: 'clore' | 'reprendre' | 'tenu';
  /** L1297 : l'heure de lancement du dernier run du même lot lancé après lui sur sa machine, même fini depuis longtemps ou clos (hors de la vue). */
  relance?: string;
  /**
   * L1232 : arrêté bloqué, son lot a été tranché par le lead depuis — « mis de côté jusqu'au 30-12 », « revu le 17-12 à 17:23 (non conforme) »,
   * « lot clos le 18-12 », ou intégré (L1329 : « lot intégré le 31-12 à 09:27 ») ; d'une question, son lot clos depuis (salle-tranche.ts). Le run n'est plus « bloqué depuis N h » : gris, dans la ligne repliée sous le ciel.
   */
  tranche?: string;
  /** En attente d'une réponse : la première ligne de texte de la question posée ou de la maquette, et le chemin de la question entière si elle a plus (L1167). */
  question?: string;
  /** En attente : le dossier de lancement du run, où `cadence run --reponse` le trouve (L1167, tour court du salon). */
  depot?: string;
  /** L1139 : son dépôt principal quand il est lancé d'un worktree, d'où ce worktree se recrée s'il a été retiré. */
  depotPrincipal?: string;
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
  /**
   * Une ligne `HH:MM` d'un journal dont le jour n'est pas sûr (ni date sur la ligne, ni ligne de date sûre avant elle : salle-sources.ts, dater).
   * `heure` ne fait que la placer dans le fil ; elle n'entre dans aucun compteur du jour et ne s'accroche à aucun run.
   */
  heureSeule?: true;
  /** Une source illisible : un état qui dure, daté de l'apparition de son message, montré tant qu'il dure (même au-delà de 24 h). */
  panne?: boolean;
  /**
   * Le rang de cette ligne parmi les lignes identiques de son fichier (même heure, type, machine, lot et texte), à partir de la deuxième (L1126/t4) :
   * deux vrais `LANCÉ` de la même minute sont deux événements, la même ligne lue par deux lecteurs du fichier n'en est qu'un.
   */
  fois?: number;
}

export interface MachineSalle {
  nom: string;
  libelle: string;
  lire: 'local' | 'ssh' | 'fichier' | 'commande';
  creneaux?: number;
  /** Heure de la dernière lecture réussie. */
  lu?: string;
  /**
   * La dernière lecture a échoué : pourquoi ; `runs` reste celui de la dernière lecture réussie (`lu`), tel quel. L1126/t8 : la page le dessine
   * en contour, « lue à HH:MM », sans rien en déduire ; sans lecture réussie, `runs` est vide et la page dit « runs inconnus : machine non lue ».
   */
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

/** L1298 : une livraison du jour ; `sha` lu à sa place (champ `sha=`, sinon mot qui suit le projet sur une ligne sans lot), null sinon. */
export interface MiseEnLigne { projet: string; heure: string; sha: string | null }

/**
 * L1298 (D-134) : les chiffres de la salle enrichie (salle-chiffres.ts, docs/salle.md « Figures »). null : non mesuré, jamais remplacé par 0. Un jour
 * est un jour local AAAA-MM-JJ ; `rouge` : la valeur est en zone rouge, `borne` : les seuils appliqués (`salle.seuils`).
 */
export interface ChiffresSalle {
  /** L'heure de la première ligne lue : le vrai départ de ces chiffres quand le journal lu ne couvre pas 14 jours. */
  depuis: string | null;
  integres: { n: number | null; record: { n: number; jour: string } | null; rouge: boolean; borne: { sousPourcentDuRecord: number; desHeure: number } };
  premierCoup: { n: number | null; sur: number | null; pourcent: number | null; rouge: boolean; borne: { sousPourcent: number; desLots: number } };
  delai: { minutes: number | null; lots: number | null; rouge: boolean; borne: { desMinutes: number } };
  attenteRelecture: { minutes: number | null; relectures: number | null; rouge: boolean; borne: { desMinutes: number } };
  etapes: Record<'lances' | 'relus' | 'conformes' | 'integres' | 'misEnLigne' | 'renvois', number | null>;
  /** 14 jours, le plus ancien d'abord, aujourd'hui compris ; null : aucune ligne ce jour-là (machines éteintes), ou jour lu en partie. */
  parJour: { jour: string; n: number | null }[];
  parProjet: { depuis: string | null; projets: { projet: string; n: number }[] | null };
  enLigne: MiseEnLigne[] | null;
}

/** L1298 : ce que la commande de `salle.complement` imprime (salle-complement.ts) ; tout champ est facultatif. */
export interface DonneesComplement {
  machines?: Record<string, { prises?: number; places?: number; temperature?: number; ecartee?: string }>;
  suivre?: { titre?: string; lot?: string; etat?: string }[];
  reste?: number;
  questions?: { texte?: string; depuis?: string }[];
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
  /**
   * L1186 : le compteur du jour du dossier lead (la ligne de `cadence lead jour`) ; `lu` : l'heure de sa dernière lecture réussie ; `echec` : la
   * dernière lecture a échoué (la ligne du même jour reste, « lu à HH:MM »), `ligne` null : aucune lecture réussie aujourd'hui.
   */
  jour?: { ligne: string | null; jour: string; lu: string; echec?: string };
  /** L1298 : les chiffres comptés sur les sources déclarées ici. */
  chiffres?: ChiffresSalle;
  /**
   * L1298 : la dernière sortie lisible de `salle.complement` et l'heure de sa lecture (`donnees` null et `lu` vide : aucune encore) ; `echec` : pourquoi
   * la dernière lecture a échoué ; `ecartes` : les champs du mauvais type, par leur chemin. Absent sans la clé, et avant la première lecture finie.
   */
  complement?: { donnees: DonneesComplement | null; lu: string; echec?: string; ecartes?: string[] };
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
