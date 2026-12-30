// L1126 : la clé salle: de cadence.yaml (docs/salle.md). Sans elle, une seule machine, la locale. Aucun nom de machine n'est écrit dans le code.
import { hostname, homedir } from 'node:os';
import { join } from 'node:path';
import { isObject, readYamlFile } from '../config/yaml-keys.js';
import { RafError } from '../plan/plan.js';

export interface MachineConfig {
  nom: string;
  libelle: string;
  lire: 'local' | 'ssh' | 'fichier' | 'commande';
  creneaux?: number;
  /** ssh : l'hôte (un alias de ~/.ssh/config convient) ; `dossier` : où lancer `cadence salle --etat` sur lui. */
  hote?: string;
  dossier?: string;
  /** fichier : un fichier écrit par `cadence salle --etat` sur l'autre machine (partage, synchro). */
  fichier?: string;
  /** commande : une commande qui imprime ce que `cadence salle --etat` imprime. */
  commande?: string;
}

export interface SourceConfig {
  /** Ce que la source remplit à l'écran : « moteur » (par défaut : lancements, revues, intégrations) ou « pré-lecture ». */
  nom?: string;
  fichier: string;
  /** La machine des lignes qui n'en nomment pas. */
  machine?: string;
}

/** L1298 : les seuils de zone rouge des chiffres (`salle.seuils`, docs/salle.md) : pourcentages, heure locale, nombre de lots, minutes. */
export interface SeuilsSalle {
  integres: number;
  integresDes: number;
  premierCoup: number;
  premierCoupDes: number;
  delai: number;
  attente: number;
}

export const SEUILS_DEFAUT: Readonly<SeuilsSalle> = { integres: 10, integresDes: 14, premierCoup: 40, premierCoupDes: 5, delai: 480, attente: 60 };
/** Les valeurs permises de chaque seuil, bornes comprises. */
const BORNES_SEUILS: Record<keyof SeuilsSalle, [number, number]> = {
  integres: [0, 100], integresDes: [0, 23], premierCoup: [0, 100], premierCoupDes: [1, Infinity], delai: [1, Infinity], attente: [1, Infinity],
};

export interface ConfigSalle {
  machines: MachineConfig[];
  sources: SourceConfig[];
  bloqueApresMin: number;
  port: number;
  /** L1298 : absents, les défauts (SEUILS_DEFAUT). */
  seuils?: SeuilsSalle;
  /** L1298 : la commande qui imprime le complément ; absent : pas de complément. */
  complement?: { commande: string };
  /** Le fichier qui porte la clé, ou null (zéro config). */
  fichier: string | null;
}

const BLOQUE_APRES_MIN = 20;
const PORT_SALLE = 4317;
const LIRES = ['local', 'ssh', 'fichier', 'commande'] as const;

const tilde = (p: string) => (p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);

/** La machine locale de zéro config : elle porte le nom de l'hôte comme libellé, jamais un nom écrit ici. */
const machineLocale = (): MachineConfig => ({ nom: 'locale', libelle: `cette machine (${hostname()})`, lire: 'local' });

function texte(v: unknown, ou: string, requis: boolean): string | undefined {
  if (v == null && !requis) return undefined;
  if (typeof v !== 'string' || !v.trim()) throw new RafError(`${ou} doit être un texte non vide`);
  return v.trim();
}

function entier(v: unknown, ou: string, defaut: number): number {
  if (v == null) return defaut;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new RafError(`${ou} doit être un entier ≥ 1, pas ${JSON.stringify(v)}`);
  return v;
}

function lireMachine(v: unknown, ou: string): MachineConfig {
  if (!isObject(v)) throw new RafError(`${ou} doit être une table (nom, description, lire)`);
  const lire = v.lire ?? 'local';
  if (!LIRES.includes(lire as MachineConfig['lire'])) throw new RafError(`${ou} : « lire » doit valoir ${LIRES.join(', ')} (lu : « ${String(lire)} »)`);
  const libelle = texte(v.description, `${ou}.description`, false) ?? texte(v.libelle, `${ou}.libelle`, false) ?? '';
  const m: MachineConfig = { nom: texte(v.nom, `${ou}.nom`, true)!, libelle, lire: lire as MachineConfig['lire'] };
  if (v.creneaux != null) m.creneaux = entier(v.creneaux, `${ou}.creneaux`, 1);
  const champ = { ssh: 'hote', fichier: 'fichier', commande: 'commande' }[m.lire as Exclude<MachineConfig['lire'], 'local'>];
  if (champ) (m as unknown as Record<string, string>)[champ] = texte(v[champ], `${ou}.${champ}`, true)!;
  const dossier = texte(v.dossier, `${ou}.dossier`, false);
  if (dossier) m.dossier = dossier;
  if (m.fichier) m.fichier = tilde(m.fichier);
  return m;
}

function lireSeuils(v: unknown, ou: string): SeuilsSalle {
  if (v != null && !isObject(v)) throw new RafError(`${ou} doit être une table (${Object.keys(SEUILS_DEFAUT).join(', ')})`);
  const seuils = { ...SEUILS_DEFAUT }, inconnue = Object.keys(v ?? {}).find((c) => !(c in SEUILS_DEFAUT));
  if (inconnue !== undefined) throw new RafError(`${ou}.${inconnue} : clé inconnue (${Object.keys(SEUILS_DEFAUT).join(', ')})`);
  for (const [cle, [min, max]] of Object.entries(BORNES_SEUILS) as [keyof SeuilsSalle, [number, number]][]) {
    const x = v?.[cle];
    if (x == null) continue;
    const bornes = max === Infinity ? `≥ ${min}` : `de ${min} à ${max}`;
    if (typeof x !== 'number' || !Number.isInteger(x) || x < min || x > max)
      throw new RafError(`${ou}.${cle} doit être un entier ${bornes}, pas ${JSON.stringify(x)}`);
    seuils[cle] = x;
  }
  return seuils;
}

function lireCleComplement(v: unknown, ou: string): { complement?: { commande: string } } {
  if (v == null) return {};
  if (!isObject(v)) throw new RafError(`${ou} doit être une table (commande)`);
  return { complement: { commande: texte(v.commande, `${ou}.commande`, true)! } };
}

/** La salle déclarée sous `salle:` dans `doc` (le document de `fichier`), validée ; une erreur dit le chemin de la clé fautive. */
export function lireSalle(doc: unknown, fichier: string): ConfigSalle {
  const s = isObject(doc) ? doc.salle : undefined;
  if (s == null) {
    return { machines: [machineLocale()], sources: [], bloqueApresMin: BLOQUE_APRES_MIN, port: PORT_SALLE, seuils: { ...SEUILS_DEFAUT }, fichier: null };
  }
  if (!isObject(s)) throw new RafError(`${fichier} : salle doit être une table (machines, sources, bloqueApres, port, seuils, complement)`);
  const brutes = s.machines ?? [];
  if (!Array.isArray(brutes)) throw new RafError(`${fichier} : salle.machines doit être une liste`);
  const machines = brutes.map((m, i) => lireMachine(m, `${fichier} : salle.machines[${i}]`));
  const noms = machines.map((m) => m.nom), double = noms.find((n, i) => noms.indexOf(n) !== i);
  if (double) throw new RafError(`${fichier} : salle.machines : le nom « ${double} » est donné deux fois`);
  const sourcesBrutes = s.sources ?? [];
  if (!Array.isArray(sourcesBrutes)) throw new RafError(`${fichier} : salle.sources doit être une liste`);
  const sources = sourcesBrutes.map((x, i): SourceConfig => {
    const ou = `${fichier} : salle.sources[${i}]`;
    if (!isObject(x)) throw new RafError(`${ou} doit être une table (nom, fichier, machine)`);
    const machine = texte(x.machine, `${ou}.machine`, false);
    return { nom: (texte(x.nom, `${ou}.nom`, false) ?? 'moteur').toLowerCase(), fichier: tilde(texte(x.fichier, `${ou}.fichier`, true)!), ...(machine ? { machine } : {}) };
  });
  return {
    machines: machines.length ? machines : [machineLocale()], sources, fichier,
    bloqueApresMin: entier(s.bloqueApres, `${fichier} : salle.bloqueApres`, BLOQUE_APRES_MIN), port: entier(s.port, `${fichier} : salle.port`, PORT_SALLE),
    seuils: lireSeuils(s.seuils, `${fichier} : salle.seuils`), ...lireCleComplement(s.complement, `${fichier} : salle.complement`),
  };
}

/** La salle du premier cadence.yaml qui porte la clé salle:, parmi `dossiers` (le dossier du lead, puis le dépôt) ; aucune : zéro config. */
export function trouverSalle(dossiers: string[]): ConfigSalle {
  for (const d of dossiers) {
    const f = join(d, 'cadence.yaml'), doc = readYamlFile(f);
    if (isObject(doc) && doc.salle != null) return lireSalle(doc, f);
  }
  return lireSalle(undefined, '');
}
