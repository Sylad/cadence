// L'état et le journal du moteur de lots (L1081), sous CADENCE_HOME/moteur/ : ce qu'un passage laisse au suivant, pour que le moteur
// reprenne seul après un redémarrage (lots lancés, refus, trous ouverts) et que la mesure se lise (trous et lots lancés par jour).
import { appendFileSync, existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { holderAlive } from '../porte/lock.js';
import { processStart } from '../proc.js';

/**
 * Un lot lancé par le moteur. `run` : l'id du run que sa machine montre pour lui (le run se reconnaît par son id, jamais par le lot :
 * un lot relancé sur la même machine a un autre run) ; `fini` : il n'est plus en cours (vu au passage de cette heure) ; `lu` : le lead
 * a lu son FINI (`cadence moteur lu`), le tour ne le montre plus.
 */
export interface Lance {
  projet: string;
  lot: string;
  machine: string;
  a: string;
  run?: string;
  fini?: string;
  lu?: string;
  /** La racine du dépôt du lot lancé, pour le reconnaître parmi les runs du registre local (L1049). */
  depot?: string;
  /**
   * Le lancement a échoué mais le run a pu démarrer (code 255 de ssh, délai dépassé) : la cause. Le lot tient sa place et son dépôt pendant
   * la grâce ; vu en cours sur sa machine, c'est un lancement comme un autre ; jamais vu après la grâce, il est retiré (revue L1049 du 11-12).
   */
  douteux?: string;
  /** L1168 : ce lancement douteux n'a compté aucun refus au lot (255 de ssh : c'est la machine qui est en pause) : rien à lui rendre. */
  sansRefus?: true;
  /**
   * La commande `lancer` du lot joue en ce moment (revue L1049 du 11-12, 19 h 09) : le porteur du passage qui l'a écrit, juste avant de la
   * jouer, avec l'heure réelle dans `a`. Tant que ce passage vit, le lot compte comme un run quelle que soit la grâce (la commande peut
   * attendre `delai`, 600 s) et n'est jamais « fini » ; au retour de la commande le champ est retiré (lot lancé, douteux ou refusé). Resté
   * dans l'état d'un passage mort, le lot est repris `douteux` par le passage suivant.
   */
  enLancement?: { pid: number; start?: string };
  /**
   * L1167/t2 : la revue jetable du lot fini (moteur-revues.ts) — lancée à `a`, son fichier, le sha relu et le porteur de sa session ; `verdict`
   * et `fin` quand elle a rendu ; `sans` : pas de revue (branche du run introuvable, lot déjà intégré).
   */
  revue?: { a: string; fichier: string; sha?: string; pid?: number; start?: string; verdict?: string; fin?: string; sans?: string };
  /**
   * L1096 : la commande `recuperer` du lot fini a échoué `essais` fois (dernière cause) ; elle est rejouée aux passages suivants jusqu'à
   * RECUP_MAX, et la revue l'attend tant que la branche du run manque. `a` : l'heure du dernier essai. Retiré quand elle réussit.
   * L1169 : posé avant la commande ; resté tel quel, le passage est mort pendant qu'elle jouait, et cet essai compte.
   */
  recuperation?: { essais: number; cause: string; a: string };
  /** L1167/t4 : l'intégration de la revue conforme (moteur-integration.ts) — `sha` : la tête après le commit du plan ; `suite` : la cause montée au lead. */
  integration?: { a: string; sha?: string; suite?: string };
  /** Revue 2 de L1167/t4 : l'intégration joue en ce moment (le porteur du passage) ; restée dans l'état d'un passage mort, SUITE au lead. */
  enIntegration?: { pid: number; start?: string };
  /** L1109 : l'intégration attend la fin d'une porte jouée en place dans le dépôt, ou (L1112) le push d'une release qui le gèle (qui, dit une fois au salon). */
  attentePorte?: string;
  /** L1325 : le report a montré des cas d'éval à jouer pendant un mur de quota : le lot n'est pas reporté de nouveau avant la fin du mur. */
  attendEvals?: boolean;
  /**
   * L1104 : la revue de ce lancement est non conforme, sa correction est en tête du moteur (moteur-corrections.ts) depuis `a` — `n` : n° du non
   * conforme du jour ; `refaire` : le code n'a pas pu être reporté, la correction refait le lot depuis la branche courante ; `fichier` : la revue ;
   * `cause` : la correction ne sera pas lancée (au lead, ou lot clos au plan). Lancée : un lancement du même lot existe après `a`.
   */
  correction?: { a: string; n: number; refaire: boolean; fichier: string; cause?: string };
  /** L1104 : ce lancement est la correction n° `corrige` du jour de son lot. */
  corrige?: number;
}

/** Le porteur d'un passage joué par ce processus : son pid et son heure de démarrage (comme le verrou du passage). */
export const porteurIci = (): { pid: number; start?: string } => {
  const start = processStart(process.pid);
  return { pid: process.pid, ...(start ? { start } : {}) };
};

/** Le lot est-il en lancement, sa commande `lancer` en train de jouer ? Oui tant que le passage qui l'a écrit vit (pid et heure de démarrage). */
export const lancementVivant = (l: Pick<Lance, 'enLancement'>): boolean =>
  l.enLancement !== undefined && holderAlive(l.enLancement.pid, l.enLancement.start);

/** Un projet sauté par le tirage pendant un trou, et pourquoi (dépôt tenu, plan illisible, porte refusée, lot refusé deux fois, lot à intégrer). */
export interface Saute {
  projet: string;
  cause: string;
}

/** Un trou ouvert sur une machine : place libre sans raison valable, depuis quand, pourquoi, les projets sautés, signalé ou non. */
export interface Trou {
  depuis: string;
  cause: string;
  sautes?: Saute[];
  signale?: boolean;
}

/** Un run qui pose une question au lead, tel que sa machine le montre au dernier passage. */
export interface Demandeur {
  machine: string;
  run?: string;
  cause: string;
}

export interface EtatMoteur {
  /** L1303 : le dossier du dernier passage. Le `projet` des refus et des écartés est le chemin du projet depuis lui (`nomAuMoteur`, `partirDe`). */
  dossier?: string;
  lances: Lance[];
  /** `projet:lot` → lancements refusés ; à 2, le lot est sauté. */
  refus: Record<string, number>;
  /** L1303 : les lots prêts que le dernier passage qui les a jugés n'a pas tirés, `projet:lot` → quand et pourquoi (dit par `cadence suivant`). */
  ecartes?: Record<string, { a: string; cause: string }>;
  /** machine → trou ouvert. */
  trous: Record<string, Trou>;
  /** L1168 : machine injoignable (255 de ssh) → en pause depuis quand, l'heure du dernier essai, la cause ; retirée quand un lancement lui parvient. */
  pauses?: Record<string, { depuis: string; essai: string; cause: string }>;
  /** Les questions déjà signalées (`projet:lot`), pour ne les dire qu'une fois. */
  questions: string[];
  /**
   * L1138 : pour chaque clé `question:projet:lot`, les runs qui la posent au dernier passage (machine, id, texte), réécrits à chaque passage.
   * C'est là que le tour lit où clore le run, jamais dans le journal : celui-ci garde la machine du premier run qui a posé la question.
   */
  demandeurs?: Record<string, Demandeur[]>;
  /** Lots oubliés (`projet:lot`) dont les runs finis restent à ignorer au prochain passage (leur id passe dans `runsIgnores`). */
  oublies: string[];
  /** Ids de runs finis qui ne retiennent plus leur lot (oublié par le lead) : le moteur peut le tirer de nouveau. */
  runsIgnores: string[];
  /** L1250 : l'heure (ISO) du mur de quota déjà écrit au journal ; absente : aucun mur. */
  quota?: string;
  /** L1250 : les reprises accordées après un mur (`cadence moteur reprise`), comptées tant que leur run n'a pas repris. */
  reprises?: { run: string; a: string }[];
}

/**
 * Une ligne du journal (JSONL) ; `type` dit ce qui s'est passé, `minutes` la durée d'un trou refermé. `douteux` : un lancement en échec qui a
 * pu démarrer (ni lancé ni refusé tant qu'on ne sait pas) ; il devient `lance` s'il est vu en cours, `refus` s'il n'est jamais vu. `pause`
 * (L1168) : un essai sur une machine injoignable, un lancement coupé par ssh et jamais vu (aucun refus), ou la pause levée.
 */
interface Evenement {
  a: string;
  type: 'lance' | 'refus' | 'douteux' | 'fini' | 'recupere' | 'ouverture' | 'trou' | 'signal' | 'question' | 'revue' | 'integre' | 'suite' | 'correction' | 'quota' | 'pause';
  machine?: string;
  projet?: string;
  lot?: string;
  run?: string;
  cause?: string;
  /** Les projets sautés par le tirage (ouverture, signal et fermeture d'un trou). */
  sautes?: Saute[];
  minutes?: number;
  /** L1363 : une `suite` écrite parce que l'intégration a refusé sans rien laisser sur la branche (un « banc dû », code reporté, n'en est pas un). */
  refus?: 'integration';
  /** L1363 : le dossier du projet d'une `suite` d'intégration : `projet` n'est qu'un chemin depuis le dossier du passage. */
  dossier?: string;
  /** Le fichier d'une revue jetable rendue (`revue`, L1167/t2) ; son verdict est dans `cause`. */
  fichier?: string;
}

const dossierMoteur = (home: string): string => join(home, 'moteur');
const fichierEtat = (home: string): string => join(dossierMoteur(home), 'etat.json');
/** Le moteur a-t-il déjà tourné sous `home` (état ou journal) ? */
export const moteurConnu = (home: string): boolean => existsSync(fichierEtat(home)) || existsSync(fichierJournal(home));
const fichierJournal = (home: string): string => join(dossierMoteur(home), 'journal.jsonl');

export const cleLot = (projet: string, lot: string): string => `${projet}:${lot}`;

/**
 * Le nom que le moteur donne au projet de `dir`, celui de ses clés : son chemin depuis le dossier où il passe. Pas le nom du tour, qui dépend du
 * dossier d'où `cadence suivant` part, ni la fin du chemin : `app` et `parent/app` se confondraient.
 */
export const nomAuMoteur = (dossier: string, dir: string): string => relative(dossier, resolve(dir)).split(sep).join('/') || basename(dossier);

/** L'inverse : le dossier du projet que `nom` désigne depuis `dossier` (`dossier` lui-même quand il est le projet). */
export function dossierNomme(dossier: string, nom: string): string {
  const sous = resolve(dossier, nom);
  return nom === basename(dossier) && !existsSync(sous) ? dossier : sous;
}

/**
 * L1303 : le passage part de `dossier`. Les refus, les écartés et les refus déjà signalés ne notent aucun dépôt : leur projet est un chemin depuis le
 * dossier du passage d'avant. Ils sont renommés depuis le nouveau, sans quoi `app` d'un dossier serait relu comme `app` d'un autre. Les lancements
 * gardent leur nom, celui que leur machine montre : leur `depot` les distingue.
 */
export function partirDe(e: EtatMoteur, dossier: string): void {
  const avant = e.dossier;
  e.dossier = dossier;
  if (avant === undefined || avant === dossier) return;
  const dIci = (cle: string): string => {
    const i = cle.lastIndexOf(':');
    return cleLot(nomAuMoteur(dossier, dossierNomme(avant, cle.slice(0, i))), cle.slice(i + 1));
  };
  const renommer = <T>(m: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(m).map(([cle, v]) => [dIci(cle), v]));
  e.refus = renommer(e.refus);
  if (e.ecartes) e.ecartes = renommer(e.ecartes);
  e.questions = e.questions.map((q) => (q.startsWith('refus:') ? `refus:${dIci(q.slice('refus:'.length))}` : q));
}

/** L'état laissé par le dernier passage ; absent ou illisible : un état vide (le journal garde l'histoire). */
/** L1096 : essais de la commande `recuperer` d'un lot fini avant d'abandonner (une coupure ssh passagère ne fige plus le lot). */
export const RECUP_MAX = 3;

/** L1096 : la récupération du lot a échoué et sera rejouée : la revue l'attend. */
export const recuperationEnAttente = (l: Lance): boolean => !!l.recuperation && l.recuperation.essais < RECUP_MAX;

/** `demandeurs` de l'état, entrée par entrée : une entrée qui n'est pas une liste de { machine, cause } est ignorée (machine inconnue). */
function demandeursLus(x: unknown): { demandeurs?: Record<string, Demandeur[]> } {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return {};
  const bon = (d: unknown): d is Demandeur => {
    const o = d as Partial<Demandeur> | null;
    return !!o && typeof o.machine === 'string' && typeof o.cause === 'string' && (o.run === undefined || typeof o.run === 'string');
  };
  const lus = Object.entries(x).filter(([, qui]) => Array.isArray(qui) && qui.every(bon)) as [string, Demandeur[]][];
  return lus.length ? { demandeurs: Object.fromEntries(lus) } : {};
}

export function lireEtat(home: string): EtatMoteur {
  const vide: EtatMoteur = { lances: [], refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [] };
  try {
    const e = JSON.parse(readFileSync(fichierEtat(home), 'utf8')) as Partial<EtatMoteur>;
    return {
      ...(typeof e.dossier === 'string' && e.dossier ? { dossier: e.dossier } : {}),
      ...(e.ecartes ? { ecartes: e.ecartes } : {}),
      lances: e.lances ?? [], refus: e.refus ?? {}, trous: e.trous ?? {}, questions: e.questions ?? [],
      oublies: e.oublies ?? [], runsIgnores: e.runsIgnores ?? [],
      ...(e.pauses ? { pauses: e.pauses } : {}),
      ...(typeof e.quota === 'string' ? { quota: e.quota } : {}), ...(Array.isArray(e.reprises) && e.reprises.length ? { reprises: e.reprises } : {}),
      ...demandeursLus(e.demandeurs),
    };
  } catch {
    return vide;
  }
}

/**
 * Écrit l'état d'un coup (fichier temporaire puis renommage) : un passage coupé laisse l'état d'avant, jamais un demi-fichier, et un lecteur
 * sans verrou (`cadence suivant`, le plafond de runs) lit toujours un état entier. Seul le porteur du verrou du passage écrit ; un passage
 * écrit chaque lot AVANT de jouer son lancement (revue L1049 du 11-12 : le lead ne lit jamais un état sans un run déjà parti).
 */
export function ecrireEtat(home: string, e: EtatMoteur): void {
  mkdirSync(dossierMoteur(home), { recursive: true });
  const tmp = `${fichierEtat(home)}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(e, null, 2)}\n`);
  renameSync(tmp, fichierEtat(home));
}

export function journaliser(home: string, ev: Evenement): void {
  mkdirSync(dossierMoteur(home), { recursive: true });
  appendFileSync(fichierJournal(home), `${JSON.stringify(ev)}\n`);
}

export function lireJournal(home: string): Evenement[] {
  if (!existsSync(fichierJournal(home))) return [];
  return readFileSync(fichierJournal(home), 'utf8').split('\n').flatMap((l) => {
    try {
      return l.trim() ? [JSON.parse(l) as Evenement] : [];
    } catch {
      return [];
    }
  });
}

export const fichierVerrou = (home: string): string => join(dossierMoteur(home), 'passage.verrou');

/** Le porteur écrit dans le verrou : `{ pid, start }` (JSON), ou un pid seul (verrou d'avant l'heure de démarrage) ; illisible : null. */
function porteur(file: string): { pid: number; start?: string } | null {
  let texte: string;
  try {
    texte = readFileSync(file, 'utf8').trim();
  } catch {
    return null;
  }
  try {
    const j = JSON.parse(texte) as unknown;
    if (typeof j === 'number') return { pid: j };
    if (j && typeof j === 'object' && 'pid' in j) {
      const { pid, start } = j as { pid: unknown; start?: unknown };
      return { pid: Number(pid), ...(typeof start === 'string' && start ? { start } : {}) };
    }
  } catch {
    /* illisible : null */
  }
  return null;
}

/** L1151 : au-delà de cet âge, un verrou vide n'est plus en train d'être écrit (celui d'un processus mort entre l'ouverture et l'écriture). */
const VERROU_VIDE_MS = 60_000;

/** L1151 : le verrou est-il vide et récent ? Un autre passage (cadence d'avant ce lot) vient de l'ouvrir et va l'écrire : il le tient. */
function enEcriture(file: string): boolean {
  const s = statSync(file, { throwIfNoEntry: false });
  return s?.size === 0 && Date.now() - s.mtimeMs < VERROU_VIDE_MS;
}

/** L1151 : pose le verrou d'un coup, déjà écrit (lien vers un fichier complet, comme `takeLock` de la porte) ; faux quand il y en a déjà un. */
function poserVerrou(file: string): boolean {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? undefined }));
  try {
    linkSync(tmp, file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  } finally {
    rmSync(tmp, { force: true });
  }
}

/**
 * Prend le verrou du passage : deux passages en même temps (minuteur et lead) lanceraient deux fois le même lot. Rend la fonction qui le
 * rend, ou null quand un processus vivant le tient. Le porteur est le pid ET son heure de démarrage (comme `holderAlive` de la porte) :
 * après un redémarrage, un pid repris par un autre processus ne tient pas le verrou, il est repris ; un verrou illisible aussi. L1151 : un
 * verrou vide de moins d'une minute est tenu, jamais supprimé.
 */
export function prendreVerrou(home: string): (() => void) | null {
  mkdirSync(dossierMoteur(home), { recursive: true });
  const file = fichierVerrou(home);
  for (let essai = 0; essai < 2; essai++) {
    if (poserVerrou(file)) return () => rmSync(file, { force: true });
    if (enEcriture(file)) return null;
    const h = porteur(file);
    if (h && Number.isInteger(h.pid) && h.pid > 0 && holderAlive(h.pid, h.start)) return null;
    rmSync(file, { force: true });
  }
  return null;
}

/** Jour local `AAAA-MM-JJ` d'une date ISO. */
export const jourLocal = (iso: string): string => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** La mesure d'un jour : trous (refermés ou encore ouverts, comptés au jour où ils ont commencé), leurs minutes, lots lancés. */
interface Bilan {
  jour: string;
  trous: number;
  minutes: number;
  lances: number;
  refus: number;
  /** Les trous du jour avec leur cause et leurs minutes, encore ouverts compris. */
  detail: { machine: string; depuis: string; minutes: number; cause: string; sautes: Saute[]; ouvert: boolean }[];
}

/** Le bilan de `jour` (heure locale) d'après le journal et les trous encore ouverts de l'état. */
export function bilan(home: string, jour: string, now: Date): Bilan {
  const evs = lireJournal(home);
  const fermes = evs.filter((e) => e.type === 'trou' && e.cause !== undefined && jourLocal(e.a) === jour);
  const detail: Bilan['detail'] = fermes.map((e) => ({
    machine: e.machine ?? '?', depuis: e.a, minutes: e.minutes ?? 0, cause: e.cause!, sautes: e.sautes ?? [], ouvert: false,
  }));
  for (const [machine, t] of Object.entries(lireEtat(home).trous)) {
    if (jourLocal(t.depuis) !== jour) continue;
    detail.push({ machine, depuis: t.depuis, minutes: minutesEntre(t.depuis, now), cause: t.cause, sautes: t.sautes ?? [], ouvert: true });
  }
  return {
    jour,
    trous: detail.length,
    minutes: detail.reduce((s, d) => s + d.minutes, 0),
    lances: evs.filter((e) => e.type === 'lance' && jourLocal(e.a) === jour).length,
    refus: evs.filter((e) => e.type === 'refus' && jourLocal(e.a) === jour).length,
    detail,
  };
}

/** Minutes entières écoulées de `depuis` (ISO) à `now`. */
export const minutesEntre = (depuis: string, now: Date): number => Math.max(0, Math.round((now.getTime() - Date.parse(depuis)) / 60_000));


