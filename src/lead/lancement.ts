// Sur quelle machine lancer le prochain run. La disponibilité des machines (processeur, mémoire libre, température)
// décide chaque lancement ; le plafond de sessions (CADENCE_MAX_SESSIONS) reste un garde-fou. Rien ici ne nomme une machine ni une source :
// la clé `lancement:` du cadence.yaml du dossier du lead (ou d'un de ses parents) donne la commande des sondes, les machines et les seuils.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isObject, readYamlFile } from '../config/yaml-keys.js';

/** Les seuils d'une machine : écartée à `temperature` °C ou plus, à `processeur` % ou plus, sous `memoireLibreGo` Go libres. */
interface Seuils {
  temperature: number;
  processeur: number;
  memoireLibreGo: number;
}

/** Les seuils par défaut (85 °C : 94 à 98 °C mesurés avec un seuil à 90 ; 75 % ; 8 Go). */
const SEUILS_DEFAUT: Seuils = { temperature: 85, processeur: 75, memoireLibreGo: 8 };

/** Les systèmes d'une machine où tournent les runs (leur mémoire compte), quand la sonde en rend plusieurs (Windows et WSL, par exemple). */
const SYSTEMES_DEFAUT = ['linux', 'wsl'];

/** Délai de la commande des sondes : au-delà, la disponibilité est inconnue. */
const DELAI_SONDES_MS = 15_000;

/**
 * Une machine déclarée ; `porte` (L1030) : où `cadence verify --gate` joue la porte quand elle la retient, une destination ssh (`dark-wsl`,
 * `user@machine`) ou `local` (cette machine, celle qui lance la porte).
 */
interface MachineDeclaree {
  id: string;
  seuils: Seuils;
  porte?: string;
}

interface Lancement {
  /** Le cadence.yaml qui déclare la clé. */
  file: string;
  /** Commande lancée par `sh -c` dans le dossier de ce fichier ; sa sortie est le JSON des sondes. */
  sondes: string;
  /** Les machines retenues, dans l'ordre déclaré (départage à processeur égal), avec leurs seuils ; null : toutes celles de la sortie. */
  machines: MachineDeclaree[] | null;
  systemes: string[];
  seuils: Seuils;
}

/** Une machine jugée : ses mesures (null : non mesurée) et les raisons qui l'écartent (aucune : possible). */
interface Machine {
  id: string;
  processeur: number | null;
  memoireLibreGo: number | null;
  temperature: number | null;
  raisons: string[];
}

/** Ce que rendent les sondes : la machine retenue (null : attendre), le détail par machine, ou l'erreur qui empêche de décider. */
export interface Disponibilite {
  file: string;
  choix: string | null;
  machines: Machine[];
  erreur?: string;
}

const CLES = ['sondes', 'machines', 'systemes', 'seuils'];
const CLES_SEUILS = Object.keys(SEUILS_DEFAUT) as (keyof Seuils)[];

/** Les seuils écrits sous `chemin`, posés sur `base` ; une clé inconnue ou une valeur qui n'est pas un nombre ≥ 0 est refusée. */
function lireSeuils(v: unknown, chemin: string, base: Seuils): Seuils {
  if (v == null) return base;
  if (!isObject(v)) throw new Error(`${chemin} doit être une table (${CLES_SEUILS.join(', ')})`);
  const out = { ...base };
  for (const [k, x] of Object.entries(v)) {
    if (!CLES_SEUILS.includes(k as keyof Seuils)) throw new Error(`${chemin}.${k} inconnue (attendu : ${CLES_SEUILS.join(', ')})`);
    if (typeof x !== 'number' || !Number.isFinite(x) || x < 0) throw new Error(`${chemin}.${k} doit être un nombre ≥ 0, pas ${JSON.stringify(x)}`);
    out[k as keyof Seuils] = x;
  }
  return out;
}

/** `porte` d'une machine : `local`, ou une destination ssh sans espace qui ne commence pas par « - » (ssh la lirait comme une option). */
function lirePorte(v: unknown, chemin: string): string {
  if (typeof v === 'string' && v.trim() && !/\s/.test(v.trim()) && !v.trim().startsWith('-')) return v.trim();
  throw new Error(`${chemin}.porte doit être « local » ou une destination ssh (machine, user@machine), pas ${JSON.stringify(v)}`);
}

/** Une entrée de `lancement.machines` : un id, ou `{ id, seuils, porte }` dont les seuils se posent sur ceux de `lancement.seuils`. */
function lireMachine(m: unknown, i: number, seuils: Seuils): MachineDeclaree {
  if (typeof m === 'string' && m.trim()) return { id: m, seuils };
  if (isObject(m) && typeof m.id === 'string' && m.id.trim() && Object.keys(m).every((k) => ['id', 'seuils', 'porte'].includes(k))) {
    const chemin = `lancement.machines[${i}]`;
    return { id: m.id, seuils: lireSeuils(m.seuils, `${chemin}.seuils`, seuils), ...(m.porte == null ? {} : { porte: lirePorte(m.porte, chemin) }) };
  }
  throw new Error(`lancement.machines[${i}] doit être un id ou { id, seuils, porte }, pas ${JSON.stringify(m)}`);
}

/** La clé `lancement:` lue dans `file`, ou l'erreur qui la refuse. */
function lireLancement(file: string, v: unknown): Lancement {
  if (!isObject(v)) throw new Error(`lancement doit être une table (${CLES.join(', ')})`);
  const inconnue = Object.keys(v).find((k) => !CLES.includes(k));
  if (inconnue) throw new Error(`lancement.${inconnue} inconnue (attendu : ${CLES.join(', ')})`);
  if (typeof v.sondes !== 'string' || !v.sondes.trim()) throw new Error('lancement.sondes doit être la commande qui rend le JSON des sondes (une chaîne non vide)');
  const seuils = lireSeuils(v.seuils, 'lancement.seuils', SEUILS_DEFAUT);
  if (v.machines != null && (!Array.isArray(v.machines) || v.machines.length === 0)) throw new Error('lancement.machines doit être une liste non vide (un id, ou { id, seuils })');
  const machines = Array.isArray(v.machines) ? v.machines.map((m, i) => lireMachine(m, i, seuils)) : null;
  const systemes = v.systemes ?? SYSTEMES_DEFAUT;
  if (!Array.isArray(systemes) || systemes.length === 0 || !systemes.every((s) => typeof s === 'string' && s.trim())) throw new Error('lancement.systemes doit être une liste non vide de noms de système (linux, wsl…)');
  return { file, sondes: v.sondes, machines, systemes: systemes as string[], seuils };
}

/**
 * La clé `lancement:` du cadence.yaml le plus proche qui la déclare, depuis `start` en remontant les parents (comme `hud:`) ; null sans clé.
 * Une clé mal formée, ou un cadence.yaml illisible qui l'écrit, rend `{ file, erreur }` : la disponibilité est alors inconnue, jamais devinée.
 */
function trouverLancement(start: string): Lancement | { file: string; erreur: string } | null {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    const file = join(dir, 'cadence.yaml');
    const lu = existsSync(file) ? lancementDe(file) : null;
    if (lu) return lu;
    if (dirname(dir) === dir) return null;
  }
}

/**
 * La clé `lancement:` d'un cadence.yaml, null sans elle. Illisible : erreur seulement si son texte a une ligne
 * `lancement:`, sinon passé comme un fichier sans clé.
 */
function lancementDe(file: string): Lancement | { file: string; erreur: string } | null {
  let doc: unknown;
  try {
    doc = readYamlFile(file);
  } catch (e) {
    return /^lancement\s*:/m.test(readFileSync(file, 'utf8')) ? { file, erreur: (e as Error).message } : null;
  }
  if (!isObject(doc) || !('lancement' in doc)) return null;
  try {
    return lireLancement(file, doc.lancement);
  } catch (e) {
    return { file, erreur: (e as Error).message };
  }
}

const nombre = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const maxi = (xs: (number | null)[]): number | null => xs.reduce<number | null>((m, x) => (x === null ? m : m === null ? x : Math.max(m, x)), null);

/** Pourquoi la machine est écartée d'après ses mesures et ses seuils (aucune raison : possible). */
function raisonsDe(processeur: number | null, memoireLibreGo: number | null, temperature: number | null, seuils: Seuils): string[] {
  const raisons: string[] = [];
  if (temperature !== null && temperature >= seuils.temperature) raisons.push(`CPU ${Math.round(temperature)} °C ≥ ${seuils.temperature}`);
  if (processeur === null) raisons.push('processeur non mesuré');
  else if (processeur >= seuils.processeur) raisons.push(`processeur ${Math.round(processeur)} % ≥ ${seuils.processeur}`);
  if (memoireLibreGo === null) raisons.push('mémoire libre non mesurée');
  else if (memoireLibreGo < seuils.memoireLibreGo) raisons.push(`${Math.round(memoireLibreGo)} Go libres < ${seuils.memoireLibreGo}`);
  return raisons;
}

/**
 * Une machine de la sortie, jugée : processeur = le plus haut de ses systèmes joignables, mémoire = celle du système
 * des runs, température = la plus haute lue.
 */
function juger(m: Record<string, unknown>, id: string, systemesDesRuns: string[], seuils: Seuils): Machine {
  // une machine sans `systems` est son propre système (une sonde simple : une entrée par machine)
  const plate = !Array.isArray(m.systems);
  const systemes = (plate ? [m] : (m.systems as unknown[])).filter(isObject);
  // le premier nom de `systemes` présent dans la sortie, quel que soit l'ordre de la sonde
  const desRuns = plate ? m : systemesDesRuns.map((os) => systemes.find((s) => s.os === os)).find((s) => s !== undefined);
  const vide: Machine = { id, processeur: null, memoireLibreGo: null, temperature: null, raisons: [] };
  if (!desRuns) return { ...vide, raisons: [`aucun système ${systemesDesRuns.join(' ni ')} dans les sondes`] };
  if (desRuns.up === false) return { ...vide, raisons: [`système ${typeof desRuns.os === 'string' ? desRuns.os : 'des runs'} injoignable`] };
  const processeur = maxi(systemes.filter((s) => s.up !== false).map((s) => nombre(s.cpuPercent)));
  const octets = isObject(desRuns.memory) ? nombre(desRuns.memory.availableBytes) : null;
  const memoireLibreGo = octets === null ? null : octets / 1e9;
  const temperature = maxi(systemes.map((s) => (isObject(s.temperatures) ? nombre(s.temperatures.cpuCelsius) : null)));
  return { id, processeur, memoireLibreGo, temperature, raisons: raisonsDe(processeur, memoireLibreGo, temperature, seuils) };
}

/**
 * Le jugement des sondes (pur) : `json` est
 * `{ machines: [{ id, systems?: [{ os, up, cpuPercent, memory: { availableBytes }, temperatures: { cpuCelsius } }] }] }`
 * (sans `systems`, ces champs sur la machine elle-même). Écartée : température ≥ seuil, processeur ≥ seuil, mémoire
 * libre < seuil, une mesure de processeur ou de mémoire absente, le système des runs injoignable ou absent, une machine
 * déclarée absente de la sortie. Parmi les autres : le processeur le plus bas, l'ordre déclaré à égalité. Aucune :
 * `choix` null (attendre).
 */
export function jugerSondes(json: unknown, cfg: Omit<Lancement, 'file' | 'sondes'>): { choix: string | null; machines: Machine[] } {
  if (!isObject(json) || !Array.isArray(json.machines)) throw new Error('la sortie n\'a pas de liste « machines »');
  const lues = json.machines.filter(isObject).filter((m) => typeof m.id === 'string');
  const voulues = cfg.machines ?? lues.map((m) => ({ id: m.id as string, seuils: cfg.seuils }));
  const machines = voulues.map(({ id, seuils }) => {
    const m = lues.find((x) => x.id === id);
    return m ? juger(m, id, cfg.systemes, seuils) : { id, processeur: null, memoireLibreGo: null, temperature: null, raisons: ['absente des sondes'] };
  });
  const choix = machines
    .filter((m) => m.raisons.length === 0)
    .reduce<Machine | null>((best, m) => (best === null || m.processeur! < best.processeur! ? m : best), null);
  return { choix: choix?.id ?? null, machines };
}

/** La sortie des sondes de `cfg`, lue en JSON, ou la cause qui empêche de la lire. */
function lireSondes(cfg: Lancement, env: NodeJS.ProcessEnv): { json: unknown } | { erreur: string } {
  const r = spawnSync('sh', ['-c', cfg.sondes], { cwd: dirname(cfg.file), env: { ...process.env, ...env }, encoding: 'utf8', timeout: DELAI_SONDES_MS });
  const derniere = (r.stderr ?? '').trim().split('\n').pop() ?? '';
  if (r.error || r.signal) return { erreur: `sondes sans réponse en ${DELAI_SONDES_MS / 1000} s ou non lancées (${r.error?.message ?? r.signal})` };
  if (r.status !== 0) return { erreur: `sondes en échec (code ${r.status})${derniere ? ` : ${derniere}` : ''}` };
  try {
    return { json: JSON.parse(r.stdout) };
  } catch (e) {
    return { erreur: `sortie des sondes illisible (${(e as Error).message.split('\n')[0]})` };
  }
}

/** Les sondes de `cfg` jugées pour `machines` ; une commande en échec ou une sortie illisible : `erreur`, aucun choix. */
function juge(cfg: Lancement, machines: MachineDeclaree[] | null, env: NodeJS.ProcessEnv): Disponibilite {
  const lu = lireSondes(cfg, env);
  if ('erreur' in lu) return { file: cfg.file, choix: null, machines: [], erreur: lu.erreur };
  try {
    return { file: cfg.file, ...jugerSondes(lu.json, { ...cfg, machines }) };
  } catch (e) {
    return { file: cfg.file, choix: null, machines: [], erreur: `sortie des sondes illisible (${(e as Error).message.split('\n')[0]})` };
  }
}

/**
 * Lance la commande des sondes et juge sa sortie. Sans clé `lancement:` : null (rien ne change). Clé mal formée,
 * commande en échec, sortie illisible : `erreur`, aucun choix.
 */
export function disponibilite(start: string, env: NodeJS.ProcessEnv): Disponibilite | null {
  const cfg = trouverLancement(start);
  if (cfg === null) return null;
  if ('erreur' in cfg) return { file: cfg.file, choix: null, machines: [], erreur: cfg.erreur };
  return juge(cfg, cfg.machines, env);
}

/** Où jouer la porte (L1030) : la disponibilité jugée parmi les machines qui déclarent `porte`, et la destination de la machine retenue. */
export interface MachineDePorte extends Disponibilite {
  /** `local` (cette machine) ou une destination ssh ; null : aucune machine retenue (la porte joue ici, la sortie dit pourquoi). */
  porte: string | null;
}

/**
 * La machine où `cadence verify --gate` joue la porte, d'après la clé `lancement:` trouvée depuis `start` (L1030) : les sondes jugées parmi
 * les seules machines qui déclarent `porte`, avec les mêmes seuils que les lancements de runs. Null quand rien ne change : pas de clé, ou
 * aucune machine n'y déclare `porte` (les sondes ne sont alors pas lancées). Une clé mal formée est dite (`erreur`), jamais devinée.
 */
export function machineDePorte(start: string, env: NodeJS.ProcessEnv): MachineDePorte | null {
  const cfg = trouverLancement(start);
  if (cfg === null) return null;
  if ('erreur' in cfg) return { file: cfg.file, choix: null, machines: [], erreur: cfg.erreur, porte: null };
  const avecPorte = (cfg.machines ?? []).filter((m) => m.porte !== undefined);
  if (avecPorte.length === 0) return null;
  const d = juge(cfg, avecPorte, env);
  return { ...d, porte: avecPorte.find((m) => m.id === d.choix)?.porte ?? null };
}

/** Pourquoi on attend, quand aucune machine n'est retenue. */
export const raisonAttente = (d: Disponibilite): string => (d.erreur ? `disponibilité des machines inconnue : ${d.erreur}` : 'aucune machine sous les seuils');

/** Une ligne par machine : `  machine mini-blue : processeur 29 % · 17 Go libres · 87 °C — écartée : CPU 87 °C ≥ 85` (ou `possible`, `retenue`). */
export function machineLines(d: Disponibilite): string[] {
  if (d.erreur) return [`  machines : ${d.erreur} (lancement: de ${d.file})`];
  return d.machines.map((m) => {
    const mesures = [
      m.processeur === null ? 'processeur ?' : `processeur ${Math.round(m.processeur)} %`,
      m.memoireLibreGo === null ? 'mémoire ?' : `${Math.round(m.memoireLibreGo)} Go libres`,
      m.temperature === null ? 'temp. ?' : `${Math.round(m.temperature)} °C`,
    ].join(' · ');
    const etat = m.raisons.length ? `écartée : ${m.raisons.join(', ')}` : m.id === d.choix ? 'retenue' : 'possible';
    return `  machine ${m.id} : ${mesures} — ${etat}`;
  });
}
