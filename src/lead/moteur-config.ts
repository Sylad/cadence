// La clé `moteur:` (L1081) : les ressources que le moteur de lots a le droit d'occuper. Rien ici ne nomme une machine ni un projet :
// chaque machine est déclarée (id, places, commande de lancement, commande d'état, récupération), avec les heures ouvertes
// et le délai avant de signaler un trou. La chaleur se lit par les sondes de la clé `lancement:` (mêmes ids), jamais devinée.
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { RafError } from '../plan/plan-types.js';
import { isObject, readYamlFile } from '../config/yaml-keys.js';

/** Une machine que le moteur peut occuper. */
export interface MachineMoteur {
  id: string;
  /** Runs simultanés qu'elle tient. */
  places: number;
  /** Commande (`sh -c`, dans le dossier du projet) qui lance un run de `{projet}:{lot}` et rend la main ; code ≠ 0 : lancement refusé. */
  lancer: string;
  /** Commande qui rend le JSON des runs en cours sur la machine, ou `registre` : les runs vivants du registre local (CADENCE_HOME). */
  etat: string;
  /**
   * L1104 : commande qui lance la correction d'un lot après une revue non conforme (comme `lancer`, plus `{revue}` : le fichier de revue, et
   * `$CADENCE_MOTEUR_REVUE`, `$CADENCE_MOTEUR_CORRECTION` = `reporte` ou `refaire`) ; absente : la machine ne lance aucune correction.
   */
  corriger?: string;
  /** Commande jouée une fois quand un run lancé par le moteur n'est plus en cours (rapatrier sa branche, son journal) ; absente : rien. */
  recuperer?: string;
  /**
   * Commande qui imprime la version de cadence de la machine (`ssh dark cadence --version`) ; elle doit être celle de ce lead, sinon rien n'y est
   * lancé (L1073 : la porte du run, jouée par la cadence de la machine, accepterait une config que la porte du lead refuse). Absente : rien de vérifié.
   */
  version?: string;
  /** Secondes laissées à `lancer` pour rendre la main (600 : un lancement délégué passe par ssh) ; au-delà, son groupe de processus est tué. */
  delai: number;
}

/** Délai de lancement par défaut, en secondes. */
const DELAI_LANCER_S = 600;

export interface ConfigMoteur {
  /** Le cadence.yaml qui déclare la clé ; son dossier est celui où les commandes sont jouées faute de projet. */
  file: string;
  machines: MachineMoteur[];
  /** Plages ouvertes, heure locale (`HH:MM-HH:MM`, une plage peut passer minuit) ; vide : toujours ouverte. */
  heures: { de: number; a: number }[];
  /** Minutes au-delà desquelles un trou est signalé au lead (10). */
  signal: number;
  /** Minutes pendant lesquelles un lot lancé compte comme en cours même absent de l'état de sa machine (le run démarre) (3). */
  grace: number;
  /** L1167/t2 : revues jetables tenues à la fois, avec `lead.salon: on` (2) ; 0 : le moteur ne relit rien. */
  revues: number;
  /** L1096 : runs au plus dans un même dépôt (runs du registre, runs délégués et lots lancés comptés une fois) ; un run ne tient plus son dépôt (2). */
  parDepot: number;
  /** L1096 : projet → les seules machines où ses lots se lancent (essai Windows, matériel) ; un projet absent se lance partout. */
  affinite: Map<string, string[]>;
}

/** Runs au plus par dépôt sans `moteur.parDepot` (L892 en tenait déjà deux à côté l'un de l'autre). */
const PAR_DEPOT = 2;

const CLES = ['machines', 'heures', 'signal', 'grace', 'revues', 'parDepot', 'affinite'];
const CLES_MACHINE = ['id', 'places', 'lancer', 'etat', 'corriger', 'recuperer', 'version', 'delai'];

/** `HH:MM` → minutes depuis minuit ; `24:00` admis comme fin de journée. */
function minutes(h: string, chemin: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(h.trim());
  const v = m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  if (!m || Number(m[2]) > 59 || v > 24 * 60) throw new RafError(`${chemin} : heure invalide « ${h} » (HH:MM)`);
  return v;
}

function lirePlage(v: unknown, i: number): { de: number; a: number } {
  const chemin = `moteur.heures[${i}]`;
  if (typeof v !== 'string' || !v.includes('-')) throw new RafError(`${chemin} doit être une plage « HH:MM-HH:MM », pas ${JSON.stringify(v)}`);
  const [de, a] = v.split('-');
  return { de: minutes(de!, chemin), a: minutes(a!, chemin) };
}

const texte = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** `delai` d'une machine, en secondes : absent, 600 ; sinon un nombre > 0. */
function lireDelai(v: unknown, chemin: string): number {
  if (v == null) return DELAI_LANCER_S;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new RafError(`${chemin}.delai doit être un nombre de secondes > 0`);
  return v;
}

function lireMachine(v: unknown, i: number): MachineMoteur {
  const chemin = `moteur.machines[${i}]`;
  if (!isObject(v)) throw new RafError(`${chemin} doit être une table (${CLES_MACHINE.join(', ')})`);
  const inconnue = Object.keys(v).find((k) => !CLES_MACHINE.includes(k));
  if (inconnue) throw new RafError(`${chemin}.${inconnue} inconnue (attendu : ${CLES_MACHINE.join(', ')})`);
  if (!texte(v.id)) throw new RafError(`${chemin}.id doit être un nom non vide`);
  const places = v.places ?? 1;
  if (typeof places !== 'number' || !Number.isInteger(places) || places < 1) throw new RafError(`${chemin}.places doit être un entier ≥ 1`);
  for (const k of ['lancer', 'etat'] as const) if (!texte(v[k])) throw new RafError(`${chemin}.${k} doit être une commande non vide`);
  for (const k of ['{revue}', '{correction}']) if ((v.lancer as string).includes(k)) throw new RafError(`${chemin}.lancer : ${k} n'a de valeur que dans corriger`);
  const delai = lireDelai(v.delai, chemin);
  return { id: v.id, places, lancer: v.lancer as string, etat: v.etat as string, ...commandesOptionnelles(v, chemin), delai };
}

/** Les commandes optionnelles d'une machine (`corriger`, `recuperer`, `version`) : absentes, ou non vides. */
function commandesOptionnelles(v: Record<string, unknown>, chemin: string): Pick<MachineMoteur, 'corriger' | 'recuperer' | 'version'> {
  const r: Pick<MachineMoteur, 'corriger' | 'recuperer' | 'version'> = {};
  for (const k of ['corriger', 'recuperer', 'version'] as const) {
    if (v[k] == null) continue;
    if (!texte(v[k])) throw new RafError(`${chemin}.${k} doit être une commande non vide`);
    r[k] = v[k];
  }
  return r;
}

function minutesCle(v: unknown, cle: string, defaut: number): number {
  if (v == null) return defaut;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new RafError(`moteur.${cle} doit être un nombre de minutes ≥ 0`);
  return v;
}

/** Un entier ≥ `min`, `defaut` absent ; sinon refusé avec `erreur`. */
function entierCle(v: unknown, defaut: number, min: number, erreur: string): number {
  const n = v ?? defaut;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min) throw new RafError(erreur);
  return n;
}

/** La clé `moteur:` lue (pur) ; une clé inconnue, une machine sans commande ou deux machines de même id sont refusées. */
export function lireMoteur(file: string, v: unknown): ConfigMoteur {
  if (!isObject(v)) throw new RafError(`moteur doit être une table (${CLES.join(', ')})`);
  const inconnue = Object.keys(v).find((k) => !CLES.includes(k));
  if (inconnue) throw new RafError(`moteur.${inconnue} inconnue (attendu : ${CLES.join(', ')})`);
  if (!Array.isArray(v.machines) || v.machines.length === 0) throw new RafError('moteur.machines doit être une liste non vide de machines');
  const machines = v.machines.map(lireMachine);
  const double = machines.find((m, i) => machines.findIndex((x) => x.id === m.id) !== i);
  if (double) throw new RafError(`moteur.machines : l'id ${double.id} est déclaré deux fois`);
  if (v.heures != null && !Array.isArray(v.heures)) throw new RafError('moteur.heures doit être une liste de plages « HH:MM-HH:MM »');
  const heures = ((v.heures as unknown[] | undefined) ?? []).map(lirePlage);
  const revues = entierCle(v.revues, 2, 0, 'moteur.revues doit être un entier ≥ 0');
  const parDepot = entierCle(v.parDepot, PAR_DEPOT, 1, 'moteur.parDepot doit être un entier ≥ 1 (runs au plus par dépôt)');
  const affinite = lireAffinite(v.affinite, machines.map((m) => m.id));
  return { file, machines, heures, signal: minutesCle(v.signal, 'signal', 10), grace: minutesCle(v.grace, 'grace', 3), revues, parDepot, affinite };
}

/** `moteur.affinite` : `{ projet: [machine, …] }` (une machine seule s'écrit sans liste) ; une machine non déclarée ou une liste vide est refusée (le projet ne se lancerait nulle part). */
function lireAffinite(v: unknown, ids: string[]): Map<string, string[]> {
  if (v == null) return new Map();
  if (!isObject(v)) throw new RafError('moteur.affinite doit être une table « projet: [machine, …] »');
  return new Map(Object.entries(v).map(([projet, l]): [string, string[]] => {
    const liste: unknown = typeof l === 'string' ? [l] : l;
    if (!Array.isArray(liste) || liste.length === 0 || !liste.every((m) => typeof m === 'string' && m.trim() !== '')) {
      throw new RafError(`moteur.affinite.${projet} doit être une liste non vide de machines`);
    }
    const inconnue = (liste as string[]).find((m) => !ids.includes(m));
    if (inconnue) throw new RafError(`moteur.affinite.${projet} : machine ${inconnue} non déclarée dans moteur.machines (${ids.join(', ')})`);
    return [projet, liste as string[]];
  }));
}

/** L1096 : le projet peut-il se lancer sur la machine `id` ? Oui sans affinité déclarée pour lui. */
export const permise = (cfg: Pick<ConfigMoteur, 'affinite'>, projet: string, id: string): boolean => cfg.affinite.get(projet)?.includes(id) ?? true;

/**
 * L1121 : les seules machines où lancer les lots d'un projet quand la machine courante n'en est pas (« délégué seulement », « réservé »), sinon null.
 * La courante est celle dont l'état est le registre local (`etat: registre`) ; aucune ne l'est, pas de clé, ou clé illisible (dite par ailleurs) :
 * rien ne dit où l'on est, aucun projet n'est réservé.
 */
export function reserveDepuis(start: string): (projet: string) => string[] | null {
  let cfg: ConfigMoteur | null = null;
  try { cfg = trouverMoteur(start); } catch { /* dite par runsDistants */ }
  const ici = cfg?.machines.filter((m) => m.etat === 'registre') ?? [];
  return (projet) => (!cfg || !ici.length || ici.some((m) => permise(cfg, projet, m.id)) ? null : cfg.affinite.get(projet) ?? null);
}

/** L1121 : les machines que `moteur.affinite` ouvre à un projet ; null quand elle ne le nomme pas, sans clé, ou clé illisible (dite par ailleurs). */
export function affiniteDepuis(start: string): (projet: string) => string[] | null {
  let cfg: ConfigMoteur | null = null;
  try { cfg = trouverMoteur(start); } catch { /* dite par runsDistants */ }
  return (projet) => cfg?.affinite.get(projet) ?? null;
}

/** L1096 : le plafond de runs par dépôt de la clé `moteur:` trouvée depuis `start` ; sans clé, ou clé illisible (dite par ailleurs) : `PAR_DEPOT`. */
export function parDepotDepuis(start: string): number {
  try {
    return trouverMoteur(start)?.parDepot ?? PAR_DEPOT;
  } catch {
    return PAR_DEPOT;
  }
}

/** La clé `moteur:` du cadence.yaml le plus proche qui la déclare, depuis `start` en remontant (comme `lancement:`) ; null sans clé. */
export function trouverMoteur(start: string): ConfigMoteur | null {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    const file = join(dir, 'cadence.yaml');
    if (existsSync(file)) {
      const doc = readYamlFile(file);
      if (isObject(doc) && 'moteur' in doc) {
        try {
          return lireMoteur(file, doc.moteur);
        } catch (e) {
          throw new RafError(`${file} : ${(e as Error).message}`);
        }
      }
    }
    if (dirname(dir) === dir) return null;
  }
}

/** L'heure `now` (locale) est-elle dans une plage ouverte ? Aucune plage : toujours. Une plage `22:00-06:00` passe minuit. */
export function heureOuverte(heures: ConfigMoteur['heures'], now: Date): boolean {
  if (heures.length === 0) return true;
  const m = now.getHours() * 60 + now.getMinutes();
  return heures.some(({ de, a }) => (de <= a ? m >= de && m < a : m >= de || m < a));
}
