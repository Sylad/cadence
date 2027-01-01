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

/** L1347 (P4) : un séjour dans une étape, dans l'ordre noté par le run ; une étape refaite fait deux passages. Sans `fin` : en cours. */
export interface PassageRun { nom: string; debut: string; fin?: string }

/**
 * L1382 (P6) : un run fini ou clos des 14 derniers jours. `etat` : celui de son fichier (« integre », « porte-rouge ») ; `cout` absent : inconnu ;
 * `passages` vide : son état n'a noté aucune étape, son temps de Tests est inconnu ; `principale` : intégré sur la branche principale, ou non.
 */
export interface PasseRun {
  id: string; projet: string; lot?: string; lots?: string[];
  debut: string; fin: string; etat: string; cout?: number; principale?: boolean;
  passages: PassageRun[];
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
  /** L1347 : les passages du run ; absent d'un run qui n'a noté aucune étape et d'une machine d'une version plus ancienne (`etapes` les remplace). */
  passages?: PassageRun[];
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
  /** L1347 (P5) : la question entière, 4 000 signes au plus. Exportée par `--etat`, retirée des runs de la vue (`regarder[].texte` la porte). */
  questionEntiere?: string;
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
  /** Le nom de la source déclarée qui l'a écrit (`salle.sources[].nom` : « moteur », « pré-lecture ») ; d'une panne, celui de la source illisible. */
  source?: string;
  /** L1347 : ce que la page écrit de cet événement (docs/salle.md, « Line types ») ; absent : son type n'a pas de phrase, la page l'omet. */
  phrase?: { texte: string; niveau?: 'vert' | 'jaune' | 'rouge' };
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
  /**
   * L1382 (P10) : les mises en ligne du jour, une par ligne `LIVRÉ`, la plus récente d'abord, et leur nombre hier ; `projet` vide : la ligne n'en nomme
   * aucun ; null : non mesuré.
   */
  livraisons: { n: number; hier: number | null; liste: { projet: string; heure: string; sha?: string }[] } | null;
  /** L1382 (P18) : posé par salle-calculs.ts, qui connaît les runs ; une étape sans run fini aujourd'hui est absente. */
  couts?: CoutsSalle;
  /** 14 jours, le plus ancien d'abord, aujourd'hui compris ; null : aucune ligne ce jour-là (machines éteintes), ou jour lu en partie. */
  parJour: { jour: string; n: number | null }[];
  parProjet: { depuis: string | null; projets: { projet: string; n: number }[] | null };
  enLigne: MiseEnLigne[] | null;
}

/** L1347 : les colonnes du travail, celles qu'un run ou un travail hors lot peut occuper. */
export type ColonneTravail = 'code' | 'tests' | 'relecture' | 'correction';
/** L1347 : un lot de la file, dans l'ordre où il sera pris. */
export interface LotDeFile { lot?: string; projet?: string; titre?: string }
/** L1347 : un travail hors lot (publication, banc, maintenance) : il occupe une machine sans être un lot. */
export interface TravailHorsLot { nom?: string; detail?: string; machine?: string; debut?: string; colonne?: ColonneTravail; places?: number }

/** L1298 : ce que la commande de `salle.complement` imprime (salle-complement.ts) ; tout champ est facultatif. */
export interface DonneesComplement {
  machines?: Record<string, { prises?: number; places?: number; temperature?: number; ecartee?: string }>;
  suivre?: { titre?: string; lot?: string; etat?: string }[];
  reste?: number;
  questions?: { texte?: string; depuis?: string }[];
  /** L1347 : la file entière ; `n` son total, `lots` ceux qu'on sait nommer. */
  file?: { n?: number; lots?: LotDeFile[] };
  /** L1347 : absent : non mesuré ; `[]` : aucun en ce moment. */
  travaux?: TravailHorsLot[];
  /** L1347 : un arrêt voulu du moteur ; absent : rien n'est affirmé, jamais déduit d'un silence. */
  moteur?: { etat?: 'marche' | 'arrete'; depuis?: string; raison?: string };
}

export type ColonneLot = 'code' | 'tests' | 'relecture' | 'correction' | 'entree' | 'integres' | 'afaire';
/** La règle qui a placé un lot (docs/salle.md, « Places »). */
export type RegleLot = '1' | '2' | '3' | '4' | '5' | '6' | '7a' | '7b' | '8a' | '8b' | '9a' | '9b' | '9c' | '10';
/** Le signe d'une carte, un seul : il donne sa couleur et sa note. */
export type SigneLot = 'lu' | 'bloque' | 'question' | 'attente' | 'ratee' | 'lent' | 'entrop' | 'horslot';

/** L1347 : la moyenne exacte d'une étape, en minutes, et le nombre de mesures ; null : moins de 5 mesures. */
export type Moyennes = Record<ColonneTravail, { minutes: number; mesures: number } | null>;

/**
 * L1382 (P18) : ce qu'ont coûté les runs finis aujourd'hui, en dollars, tests compris : sur Correction quand leur lot était refusé au lancement, sinon sur
 * Code. `lots` : ceux dont un coût est connu ; `sans` : les runs sans coût connu, d'où « au moins ». Le coût d'une relecture n'est écrit nulle part.
 */
export type CoutsSalle = Partial<Record<'code' | 'correction', { total: number; lots: number; sans: number }>>;

/** L1382 (P8) : 30 jours, le plus ancien d'abord, aujourd'hui compris ; null : non mesuré. `duree` : la médiane, en minutes. */
export interface PerformanceSalle {
  jours: { jour: string; integres: number | null; premierCoup: { n: number; sur: number } | null; duree: number | null }[];
  /** Le meilleur des 29 jours d'avant aujourd'hui. */
  record: { n: number; jour: string } | null;
}

/** L1382 (P9) : où passe le temps d'un lot, en minutes entières par lot ; les cinq étapes font le total. `fenetre` : 1 (aujourd'hui) ou 14 jours ; aucun groupe : moins de 5 lots. */
export interface GroupeTemps { nom: string; lots: number; attente: number; code: number; tests: number; relecture: number; correction: number }
export interface TempsSalle { fenetre: 1 | 14; groupes: GroupeTemps[] }

/** L1382 (P16) : les runs du jour d'une machine, et ses travaux hors lot. `fin` null : en cours, ou fin inconnue (`inconnu`). */
export interface JourneeMachine {
  machine: string;
  barres: { libelle: string; debut: string; fin: string | null; genre: 'cours' | 'fini' | 'horslot' | 'inconnu' }[];
}

/** L1347 (P1) : la place d'un lot, décidée par `placeDuLot` seule. */
export interface PlaceLot {
  /** « projet:lot », ou « projet:#<id du run> » pour un run sans lot. */
  cle: string;
  projet: string;
  /** Le nom écrit : le lot, « sans lot », « L1 + 2 » pour une fournée, le nom d'un travail hors lot. */
  lot: string;
  titre: string;
  titreCourt: string;
  colonne: ColonneLot;
  /** Absente d'un travail hors lot. */
  regle?: RegleLot;
  actif: boolean;
  /** La machine du run, ou du travail hors lot ; absente d'un lot placé par une ligne. */
  machine?: string;
  /** Le début du passage en cours ou de l'attente. */
  depuis: string;
  /** L'heure où sa durée s'arrête : un run qui attend ou est bloqué, une machine muette ou figée. Absente : elle avance. */
  jusqua?: string;
  /** Le rang de la carte dans la rivière de sa machine, à partir de 1. */
  rang?: number;
  signe?: SigneLot;
  note?: string;
  /** Au-delà des places de sa machine : le cadre tireté, même quand la note est celle d'un lot lent. */
  enTrop?: true;
  /** D'une fournée : tous ses lots, porteur en premier. */
  lots?: string[];
  /** P14 : les revues non conformes depuis son premier lancement lu, et les défauts de la dernière quand une ligne les compte. */
  refus?: number;
  defauts?: number;
  detail?: string;
  places?: number;
}

/** L1347 : les nombres de lots par colonne (une fournée compte chacun de ses lots, un travail hors lot aucun). */
export interface TotauxLots {
  code: number; tests: number; relecture: number;
  correction: { n: number; enCours: number; enFile: number };
  entree: { n: number; ratees: number };
  integres: number;
  /** La somme des machines : leurs lots, leurs places connues (null : connues nulle part), et la ligne écrite. */
  machines: { lots: number; places: number | null; texte: string };
}

/** L1347 : ce que la page écrit en tête de la rivière d'une machine. */
export interface RiviereSalle {
  machine: string;
  lots: number;
  /** null : inconnues, ou machine muette ; 0 : fermée. */
  places: number | null;
  /** Les places tenues par des runs en vol et des travaux hors lot. */
  tenues: number;
  /** Les places libres ; null : aucune mention (places inconnues ou à 0, machine muette, figée ou en lecture). */
  libres: number | null;
  /** « 4 lots, 3 places », « 2 lots, fermée », « lots inconnus ». */
  texte: string;
  /** Plus de places tenues ou prises que de places. */
  depasse: boolean;
  /** Muette ou figée : depuis quand. */
  muette?: string;
  figee?: string;
  prises?: number;
  temperature?: number;
  ecartee?: string;
}

/** L1347 (P2) : la phrase d'état. */
export interface PhraseSalle { etat: 'lecture' | 'arrete' | 'coince' | 'avance' | 'arret'; titre: string; detail: string }
/** L1347 (P3) : une entrée de « À regarder », textes entiers. */
export interface ARegarder { niveau: 'rouge' | 'jaune'; sujet: string; projet?: string; texte: string; depuis?: string }

/** L1347 (P11) : « À faire ». `n` null : non mesuré ; `lots` sans ceux déjà placés ailleurs ; `lue` : l'heure de lecture ; `entiere` : la file entière. */
export interface AFaire { n: number | null; lots: { cle: string; projet: string; lot: string; titre: string }[]; lue?: string; entiere: boolean }

/** L1382 : un passage d'un lot ; sans `fin` : en cours. Le coût d'un run est sur son premier passage de Code ou de Correction. */
export interface PassageLot {
  etape: 'attente' | 'code' | 'tests' | 'relecture' | 'correction';
  debut: string; fin?: string; cout?: number;
  /** D'une relecture : « conforme », « à corriger » (et ses `defauts` quand une ligne les compte), « sans verdict ». */
  resultat?: string; defauts?: number;
}

/** L1347 : l'histoire d'un lot, rendue par `GET /histoire?lot=<clé>` ; `duree` en minutes, `cout` en dollars, `auMoins` : un passage n'a pas de coût connu. */
export interface HistoireLot {
  cle: string; projet: string; lot: string; titre: string;
  question?: string; reprendre?: string; lots?: string[];
  passages: PassageLot[];
  total: { duree: number; cout?: number; auMoins: boolean };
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
   * L1298 : la dernière sortie lisible de `salle.complement` et l'heure de sa lecture (`donnees` null et `lu` vide : aucune encore ; `donnees` null
   * et `lu` donné : périmée, L1347) ; `echec` : pourquoi
   * la dernière lecture a échoué ; `ecartes` : les champs du mauvais type, par leur chemin. Absent sans la clé, et avant la première lecture finie.
   */
  complement?: { donnees: DonneesComplement | null; lu: string; echec?: string; ecartes?: string[] };
  /** L1347 : les places des lots et les textes de la page (salle-parcours.ts). */
  lots?: PlaceLot[];
  totaux?: TotauxLots;
  rivieres?: RiviereSalle[];
  afaire?: AFaire;
  phrase?: PhraseSalle;
  regarder?: ARegarder[];
  /** L1347, L1382 (P7) : null : aucune étape n'a 5 mesures ; ni barre, ni « lent ». */
  moyennes?: Moyennes | null;
  /** L1382 : P8, P9 et P16 (docs/salle.md, « Calculations »). */
  performance?: PerformanceSalle;
  temps?: TempsSalle;
  journee?: JourneeMachine[];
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
  /** L1382 (P6) : ses runs finis ou clos des 14 derniers jours ; absent : une version plus ancienne, rien n'en est su. */
  passes?: PasseRun[];
}
