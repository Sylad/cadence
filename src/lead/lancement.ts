// Sur quelle machine lancer le prochain run. La disponibilité des machines (processeur, mémoire libre, température)
// décide chaque lancement ; le plafond de sessions (CADENCE_MAX_SESSIONS) reste un garde-fou. Rien ici ne nomme une machine ni une source :
// la clé `lancement:` du cadence.yaml du dossier du lead (ou d'un de ses parents) donne la commande des sondes, les machines et les seuils.
// L1049 : le processeur instantané ne suffit pas (03-12 : mini-blue « possible » à 70 % portait déjà 3 runs, le 4e a mené la charge à 109
// sur 20 cœurs) ; la charge moyenne sur 1 et 5 min, rapportée aux cœurs, et le compte des runs vivants sous un plafond déclaré comptent aussi.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isObject, readYamlFile } from '../config/yaml-keys.js';
import { cadenceHome } from '../registre/registry.js';
import { runsVivantsParMachine, type CompteRuns, type EtatIllisible, type RunsParMachine } from './runs-distants.js';

/**
 * Les seuils d'une machine : écartée à `temperature` °C ou plus, à `processeur` % ou plus, sous `memoireLibreGo` Go libres, à une charge
 * moyenne (1 ou 5 min) de `chargeParCoeur` × ses cœurs ou plus, et à `runs` runs vivants ou plus (L1049 ; absent : pas de plafond).
 */
interface Seuils {
  temperature: number;
  processeur: number;
  memoireLibreGo: number;
  chargeParCoeur: number;
  runs?: number;
}

/**
 * Les seuils par défaut (85 °C : 94 à 98 °C mesurés avec un seuil à 90 ; 75 % ; 8 Go ; 1,5 × les cœurs : la mesure de L1049 est
 * « jamais au-dessus de 2 × », la marge est pour le run qu'on lance et ses portes). Aucun plafond de runs par défaut.
 */
const SEUILS_DEFAUT: Seuils = { temperature: 85, processeur: 75, memoireLibreGo: 8, chargeParCoeur: 1.5 };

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
  /** Cœurs de la machine quand la sonde ne les rend pas (L1049). */
  coeurs?: number;
  /**
   * Commande qui mesure la charge quand la sonde ne la rend pas (L1049 : la sonde blue-fleet ne publie que le processeur) : sa sortie
   * commence par la ligne de /proc/loadavg (1, 5, 15 min), suivie d'une ligne de cœurs facultative (`ssh m 'cat /proc/loadavg; nproc'`).
   */
  charge?: string;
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
  /** Charge moyenne sur 1 et 5 min, et les cœurs (de la sonde, sinon déclarés) ; null : non mesurés (L1049). */
  charge1?: number | null;
  charge5?: number | null;
  coeurs?: number | null;
  /** Runs vivants retenus : le plus haut entre la sonde (`runs`) et la clé `moteur:` ; null : non comptés. */
  runs?: number | null;
  /** Le plafond de runs appliqué (absent : aucun). */
  plafondRuns?: number;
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
const CLES_SEUILS: (keyof Seuils)[] = ['temperature', 'processeur', 'memoireLibreGo', 'chargeParCoeur', 'runs'];

/**
 * Les seuils écrits sous `chemin`, posés sur `base` ; une clé inconnue ou une valeur qui n'est pas un nombre ≥ 0 est refusée, et `runs`
 * (le plafond de runs vivants) doit être un entier ≥ 1.
 */
function lireSeuils(v: unknown, chemin: string, base: Seuils): Seuils {
  if (v == null) return base;
  if (!isObject(v)) throw new Error(`${chemin} doit être une table (${CLES_SEUILS.join(', ')})`);
  const out = { ...base };
  for (const [k, x] of Object.entries(v)) {
    if (!CLES_SEUILS.includes(k as keyof Seuils)) throw new Error(`${chemin}.${k} inconnue (attendu : ${CLES_SEUILS.join(', ')})`);
    if (typeof x !== 'number' || !Number.isFinite(x) || x < 0) throw new Error(`${chemin}.${k} doit être un nombre ≥ 0, pas ${JSON.stringify(x)}`);
    if (k === 'runs' && (!Number.isInteger(x) || x < 1)) throw new Error(`${chemin}.runs doit être un entier ≥ 1 (le plafond de runs vivants), pas ${JSON.stringify(x)}`);
    out[k as keyof Seuils] = x;
  }
  return out;
}

/** `porte` d'une machine : `local`, ou une destination ssh sans espace qui ne commence pas par « - » (ssh la lirait comme une option). */
function lirePorte(v: unknown, chemin: string): string {
  if (typeof v === 'string' && v.trim() && !/\s/.test(v.trim()) && !v.trim().startsWith('-')) return v.trim();
  throw new Error(`${chemin}.porte doit être « local » ou une destination ssh (machine, user@machine), pas ${JSON.stringify(v)}`);
}

/** `coeurs` d'une machine : un entier ≥ 1. */
function lireCoeurs(v: unknown, chemin: string): number {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 1) return v;
  throw new Error(`${chemin}.coeurs doit être un entier ≥ 1 (les cœurs de la machine), pas ${JSON.stringify(v)}`);
}

/** `charge` d'une machine : une commande non vide. */
function lireCommandeCharge(v: unknown, chemin: string): string {
  if (typeof v === 'string' && v.trim()) return v;
  throw new Error(`${chemin}.charge doit être la commande qui rend /proc/loadavg (et les cœurs), pas ${JSON.stringify(v)}`);
}

/** Une entrée de `lancement.machines` : un id, ou `{ id, seuils, porte, coeurs, charge }` dont les seuils se posent sur ceux de `lancement.seuils`. */
function lireMachine(m: unknown, i: number, seuils: Seuils): MachineDeclaree {
  if (typeof m === 'string' && m.trim()) return { id: m, seuils };
  if (isObject(m) && typeof m.id === 'string' && m.id.trim() && Object.keys(m).every((k) => ['id', 'seuils', 'porte', 'coeurs', 'charge'].includes(k))) {
    const chemin = `lancement.machines[${i}]`;
    return {
      id: m.id, seuils: lireSeuils(m.seuils, `${chemin}.seuils`, seuils),
      ...(m.porte == null ? {} : { porte: lirePorte(m.porte, chemin) }), ...(m.coeurs == null ? {} : { coeurs: lireCoeurs(m.coeurs, chemin) }),
      ...(m.charge == null ? {} : { charge: lireCommandeCharge(m.charge, chemin) }),
    };
  }
  throw new Error(`lancement.machines[${i}] doit être un id ou { id, seuils, porte, coeurs, charge }, pas ${JSON.stringify(m)}`);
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

/** Arrondi à une décimale, pour dire une charge. */
const dixieme = (x: number): string => String(Math.round(x * 10) / 10).replace('.', ',');

/**
 * La charge (L1049) : écartée quand la moyenne sur 1 min ou sur 5 min atteint `chargeParCoeur` × les cœurs. Charge ou cœurs inconnus :
 * le critère ne joue pas (la ligne dit « charge ? »), comme une température absente.
 */
function raisonCharge(charge1: number | null, charge5: number | null, coeurs: number | null, seuils: Seuils): string[] {
  if (coeurs === null) return [];
  const limite = (seuils.chargeParCoeur ?? SEUILS_DEFAUT.chargeParCoeur) * coeurs;
  const haute = [['1', charge1], ['5', charge5]].find(([, c]) => c !== null && (c as number) >= limite);
  return haute ? [`charge ${haute[0]} min ${dixieme(haute[1] as number)} ≥ ${dixieme(limite)} (${dixieme(seuils.chargeParCoeur ?? SEUILS_DEFAUT.chargeParCoeur)} × ${coeurs} cœurs)`] : [];
}

/**
 * Le plafond de runs (L1049) : écartée à `runs` runs vivants ou plus, ou quand on ne peut pas les compter (jamais un compte deviné) ;
 * `cause` : pourquoi la clé `moteur:` ne les a pas comptés.
 */
function raisonRuns(runs: number | null, plafond: number | undefined, cause: string | undefined): string[] {
  if (plafond === undefined) return [];
  if (runs === null) return [`runs vivants non comptés (plafond ${plafond}${cause ? ` ; ${cause}` : ''})`];
  return runs >= plafond ? [`${runs} runs vivants ≥ plafond ${plafond}`] : [];
}

/** `loadAverage` d'une sonde : `[1 min, 5 min, 15 min]` ; null pour une valeur absente. */
function chargesDe(s: Record<string, unknown> | undefined): [number | null, number | null] {
  const l = s?.loadAverage;
  return Array.isArray(l) ? [nombre(l[0]), nombre(l[1])] : [null, null];
}

/** La charge lue par la commande `charge` d'une machine : 1 et 5 min, cœurs (null : ligne absente), ou la cause qui empêche de la lire. */
type ChargeMesuree = { charge1: number; charge5: number; coeurs: number | null } | { erreur: string };

/** Le compte de runs d'une machine par la clé `moteur:`, la cause qui l'empêche (avec ses lots en grâce quand l'état est illisible), ou undefined (machine inconnue). */
type CompteOuCause = CompteRuns | EtatIllisible | string | undefined;

/** Ce que juger() reçoit en plus des mesures : les cœurs déclarés, le compte de runs de la clé `moteur:`, et si le plafond de runs joue. */
interface Contexte {
  coeurs?: number;
  /** Les runs vivants comptés hors sonde (clé `moteur:`) : un compte, ou la cause qui empêche de les compter ; undefined : machine inconnue. */
  runsMoteur: () => CompteOuCause;
  plafondRuns: boolean;
  /** La charge mesurée par la commande `charge` de la machine, quand elle en déclare une (L1049). */
  charge?: () => ChargeMesuree;
}

/**
 * Une machine de la sortie, jugée : processeur = le plus haut de ses systèmes joignables, mémoire = celle du système
 * des runs, température = la plus haute lue.
 */
function juger(m: Record<string, unknown>, id: string, systemesDesRuns: string[], seuils: Seuils, ctx: Contexte): Machine {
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
  const charge = chargeEtRuns(m, desRuns, seuils, ctx);
  return {
    id, processeur, memoireLibreGo, temperature, ...charge.mesures,
    raisons: [...raisonsDe(processeur, memoireLibreGo, temperature, seuils), ...charge.raisons],
  };
}

/**
 * Charge, cœurs et runs vivants d'une machine (L1049), et les raisons qu'ils donnent. Charge et cœurs : ceux du système des runs, sinon ceux
 * de la machine ; cœurs déclarés faute de sonde. Runs : le plus haut entre la sonde et la clé moteur:, lue seulement sous un plafond.
 */
type Sonde = Record<string, unknown>;
function chargeEtRuns(m: Sonde, desRuns: Sonde, seuils: Seuils, ctx: Contexte): { mesures: Partial<Machine>; raisons: string[] } {
  const { charge1, charge5, coeurs, raisons } = chargeDe(m, desRuns, ctx);
  const plafond = ctx.plafondRuns ? seuils.runs : undefined;
  const moteur = plafond === undefined ? undefined : ctx.runsMoteur();
  const runs = compteRetenu(nombre(m.runs) ?? nombre(desRuns.runs), moteur);
  const cause = typeof moteur === 'string' ? moteur : moteur && 'erreur' in moteur ? moteur.erreur : undefined;
  return {
    mesures: { charge1, charge5, coeurs, runs, ...(plafond === undefined ? {} : { plafondRuns: plafond }) },
    raisons: [...raisons, ...raisonCharge(charge1, charge5, coeurs, seuils), ...raisonRuns(runs, plafond, cause)],
  };
}

/**
 * La charge et les cœurs d'une machine : ceux de la sonde (système des runs, sinon machine) ; sans charge dans la sonde, la commande
 * `charge` de la machine (déclarée et en échec : la raison qui l'écarte) ; cœurs déclarés en dernier.
 */
function chargeDe(m: Sonde, desRuns: Sonde, ctx: Contexte): { charge1: number | null; charge5: number | null; coeurs: number | null; raisons: string[] } {
  const [c1, c5] = chargesDe(desRuns);
  const [m1, m5] = chargesDe(m);
  const sonde = { charge1: c1 ?? m1, charge5: c5 ?? m5, coeurs: nombre(desRuns.cores) ?? nombre(m.cores) };
  if (sonde.charge1 !== null || sonde.charge5 !== null || !ctx.charge) return { ...sonde, coeurs: sonde.coeurs ?? ctx.coeurs ?? null, raisons: [] };
  const lu = ctx.charge();
  if ('erreur' in lu) return { ...sonde, coeurs: sonde.coeurs ?? ctx.coeurs ?? null, raisons: [`charge non mesurée (${lu.erreur})`] };
  return { charge1: lu.charge1, charge5: lu.charge5, coeurs: sonde.coeurs ?? lu.coeurs ?? ctx.coeurs ?? null, raisons: [] };
}

/**
 * Les runs retenus : la sonde et l'état se recouvrent (le plus haut) ; un lot lancé pendant la grâce, que ni l'une ni l'autre ne montre
 * forcément encore, s'ajoute (compté deux fois au pire pendant la grâce, jamais oublié) — aussi quand l'état de la machine est illisible et
 * que seule la sonde compte (revue du 12-12). Ni sonde ni état : null, jamais un compte deviné.
 */
function compteRetenu(sonde: number | null, moteur: CompteOuCause): number | null {
  const compte = typeof moteur === 'object' ? moteur : undefined;
  const vus = maxi([sonde, compte && 'enCours' in compte ? compte.enCours : null]);
  return vus === null ? null : vus + (compte?.enGrace ?? 0);
}

/** Les options du jugement (L1049) : les runs comptés hors sonde par machine, et si le plafond de runs joue (pas pour une porte). */
interface OptionsJugement {
  runsMoteur?: () => RunsParMachine;
  plafondRuns?: boolean;
  /** L1121 : les seules machines que `moteur.affinite` ouvre au projet du lot ; absent ou null : toutes. */
  permises?: string[] | null;
  /** Joue la commande `charge` d'une machine (L1049). */
  mesurerCharge?: (id: string, commande: string) => ChargeMesuree;
}

/**
 * Le jugement des sondes (pur, hors `runsMoteur`) : `json` est
 * `{ machines: [{ id, runs?, cores?, loadAverage?, systems?: [{ os, up, cpuPercent, memory: { availableBytes }, temperatures: { cpuCelsius },
 * loadAverage: [1 min, 5 min, 15 min], cores }] }] }` (sans `systems`, ces champs sur la machine elle-même). Écartée : température ≥ seuil,
 * processeur ≥ seuil, mémoire libre < seuil, charge sur 1 ou 5 min ≥ `chargeParCoeur` × cœurs, runs vivants ≥ plafond ou non comptés sous
 * un plafond, une mesure de processeur ou de mémoire absente, le système des runs injoignable ou absent, une machine déclarée absente de la
 * sortie. Parmi les autres : le processeur le plus bas, l'ordre déclaré à égalité. Aucune : `choix` null (attendre).
 */
export function jugerSondes(json: unknown, cfg: Omit<Lancement, 'file' | 'sondes'>, o: OptionsJugement = {}): { choix: string | null; machines: Machine[] } {
  if (!isObject(json) || !Array.isArray(json.machines)) throw new Error('la sortie n\'a pas de liste « machines »');
  const lues = json.machines.filter(isObject).filter((m) => typeof m.id === 'string');
  const voulues: MachineDeclaree[] = cfg.machines ?? lues.map((m) => ({ id: m.id as string, seuils: cfg.seuils }));
  // le compte de la clé moteur: est lu au plus une fois, et seulement si une machine a un plafond de runs
  let comptes: RunsParMachine | undefined;
  const lireComptes = (): RunsParMachine => (comptes ??= o.runsMoteur?.() ?? new Map());
  const runsMoteur = (id: string) => (): CompteOuCause => lireComptes().get(id) ?? lireComptes().get('*');
  // L1049 : sous un plafond global sans liste de machines, une machine de la clé moteur: que la sonde omet n'échappe pas au plafond
  if (cfg.machines === null && cfg.seuils.runs !== undefined && (o.plafondRuns ?? true)) {
    for (const id of lireComptes().keys()) if (id !== '*' && !voulues.some((v) => v.id === id)) voulues.push({ id, seuils: cfg.seuils });
  }
  const machines = voulues.map(({ id, seuils, coeurs, charge }) => {
    const m = lues.find((x) => x.id === id);
    const mesurer = charge && o.mesurerCharge ? { charge: () => o.mesurerCharge!(id, charge) } : {};
    const ctx: Contexte = { ...(coeurs === undefined ? {} : { coeurs }), runsMoteur: runsMoteur(id), plafondRuns: o.plafondRuns ?? true, ...mesurer };
    const jugee = m ? juger(m, id, cfg.systemes, seuils, ctx) : { id, processeur: null, memoireLibreGo: null, temperature: null, raisons: ['absente des sondes'] };
    return o.permises && !o.permises.includes(id) ? { ...jugee, raisons: [...jugee.raisons, 'hors de moteur.affinite du projet'] } : jugee;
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

/**
 * La sortie de la commande `charge` lue (pur) : la première ligne commence par la charge sur 1, 5 et 15 min (/proc/loadavg), une seconde
 * ligne facultative donne les cœurs. Autre chose : l'erreur, jamais une charge devinée.
 */
export function lireCharge(stdout: string): ChargeMesuree {
  const [ligne = '', ligneCoeurs] = stdout.trim().split('\n').map((l) => l.trim());
  const m = /^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s/.exec(`${ligne} `);
  if (!m) return { erreur: `sortie illisible, attendu la ligne de /proc/loadavg (« ${ligne.slice(0, 40)} »)` };
  if (ligneCoeurs !== undefined && !/^[1-9]\d*$/.test(ligneCoeurs)) return { erreur: `cœurs illisibles (« ${ligneCoeurs.slice(0, 20)} »)` };
  return { charge1: Number(m[1]), charge5: Number(m[2]), coeurs: ligneCoeurs === undefined ? null : Number(ligneCoeurs) };
}

/** Joue la commande `charge` d'une machine dans le dossier de `file` (même délai que les sondes). */
function mesurerCharge(file: string, env: NodeJS.ProcessEnv): (id: string, commande: string) => ChargeMesuree {
  return (id, commande) => {
    const r = spawnSync('sh', ['-c', commande], {
      cwd: dirname(file), env: { ...process.env, ...env, CADENCE_LANCEMENT_MACHINE: id }, encoding: 'utf8', timeout: DELAI_SONDES_MS,
    });
    if (r.error || r.signal) return { erreur: `sans réponse en ${DELAI_SONDES_MS / 1000} s` };
    if (r.status !== 0) return { erreur: `code ${r.status}${(r.stderr ?? '').trim() ? ` : ${(r.stderr ?? '').trim().split('\n').pop()}` : ''}` };
    return lireCharge(r.stdout);
  };
}

/** Les sondes de `cfg` jugées pour `machines` ; une commande en échec ou une sortie illisible : `erreur`, aucun choix. */
function juge(cfg: Lancement, machines: MachineDeclaree[] | null, env: NodeJS.ProcessEnv, o: OptionsJugement): Disponibilite {
  const lu = lireSondes(cfg, env);
  if ('erreur' in lu) return { file: cfg.file, choix: null, machines: [], erreur: lu.erreur };
  try {
    return { file: cfg.file, ...jugerSondes(lu.json, { ...cfg, machines }, { mesurerCharge: mesurerCharge(cfg.file, env), ...o }) };
  } catch (e) {
    return { file: cfg.file, choix: null, machines: [], erreur: `sortie des sondes illisible (${(e as Error).message.split('\n')[0]})` };
  }
}

/** D'où viennent les runs vivants comptés hors sonde : le compte déjà fait (le moteur l'a), sinon la clé `moteur:` lue avec `home` et `now`. */
type SourceRuns = { runs: RunsParMachine } | { home: string; now: Date };

/**
 * Lance la commande des sondes et juge sa sortie. Sans clé `lancement:` : null (rien ne change). Clé mal formée,
 * commande en échec, sortie illisible : `erreur`, aucun choix. Les runs vivants d'une machine sous plafond sont aussi comptés par la clé
 * `moteur:` (`source`), le plus haut des deux comptes retenu (L1049). `permises` : les machines du projet à lancer (L1121), les autres sont écartées.
 */
export function disponibilite(start: string, env: NodeJS.ProcessEnv, source: SourceRuns = { home: cadenceHome(), now: new Date() }, permises: string[] | null = null): Disponibilite | null {
  const cfg = trouverLancement(start);
  if (cfg === null) return null;
  if ('erreur' in cfg) return { file: cfg.file, choix: null, machines: [], erreur: cfg.erreur };
  const runsMoteur = (): RunsParMachine => ('runs' in source ? source.runs : runsVivantsParMachine(start, { env, ...source }));
  return juge(cfg, cfg.machines, env, { runsMoteur, permises });
}

/** Où jouer la porte (L1030) : la disponibilité jugée parmi les machines qui déclarent `porte`, et la destination de la machine retenue. */
export interface MachineDePorte extends Disponibilite {
  /** `local` (cette machine) ou une destination ssh ; null : aucune machine retenue (la porte joue ici, la sortie dit pourquoi). */
  porte: string | null;
}

/**
 * La machine où `cadence verify --gate` joue la porte, d'après la clé `lancement:` trouvée depuis `start` (L1030) : les sondes jugées parmi
 * les seules machines qui déclarent `porte`, avec les mêmes seuils que les lancements de runs, sauf le plafond de runs (L1049) : une porte
 * n'est pas un run, la charge sur 1 et 5 min la protège ; sinon une machine dont on ne compte pas les runs ne prendrait plus aucune porte.
 * Null quand rien ne change : pas de clé, ou aucune machine n'y déclare `porte` (les sondes ne sont alors pas lancées). Une clé mal formée
 * est dite (`erreur`), jamais devinée.
 */
export function machineDePorte(start: string, env: NodeJS.ProcessEnv): MachineDePorte | null {
  const cfg = trouverLancement(start);
  if (cfg === null) return null;
  if ('erreur' in cfg) return { file: cfg.file, choix: null, machines: [], erreur: cfg.erreur, porte: null };
  const avecPorte = (cfg.machines ?? []).filter((m) => m.porte !== undefined);
  if (avecPorte.length === 0) return null;
  const d = juge(cfg, avecPorte, env, { plafondRuns: false });
  return { ...d, porte: avecPorte.find((m) => m.id === d.choix)?.porte ?? null };
}

/** La charge d'une machine jugée, pour sa ligne : `charge 12 / 9 sur 20 cœurs`, `charge ?` sans mesure. */
function texteCharge(m: Machine): string {
  if ((m.charge1 ?? null) === null && (m.charge5 ?? null) === null) return 'charge ?';
  const c = (x: number | null | undefined): string => (x == null ? '?' : dixieme(x));
  return `charge ${c(m.charge1)} / ${c(m.charge5)} ${m.coeurs == null ? '(cœurs ?)' : `sur ${m.coeurs} cœurs`}`;
}

/** Les runs d'une machine jugée, pour sa ligne : `3 runs sur 3`, `runs ? sur 3`, `2 runs` sans plafond ; rien sans compte ni plafond. */
function texteRuns(m: Machine): string[] {
  const n = m.runs ?? null;
  if (m.plafondRuns === undefined) return n === null ? [] : [`${n} run${n > 1 ? 's' : ''}`];
  return [`${n === null ? 'runs ?' : `${n} run${n > 1 ? 's' : ''}`} sur ${m.plafondRuns}`];
}

/** Pourquoi on attend, quand aucune machine n'est retenue. */
export const raisonAttente = (d: Disponibilite, permises: string[] | null = null): string => (d.erreur ? `disponibilité des machines inconnue : ${d.erreur}`
  : `aucune machine${permises ? ` de moteur.affinite (${permises.join(', ')})` : ''} sous les seuils`);

/** Une ligne par machine : `  machine mini-blue : processeur 29 % · 17 Go libres · 87 °C — écartée : CPU 87 °C ≥ 85` (ou `possible`, `retenue`). */
export function machineLines(d: Disponibilite): string[] {
  if (d.erreur) return [`  machines : ${d.erreur} (lancement: de ${d.file})`];
  return d.machines.map((m) => {
    const mesures = [
      m.processeur === null ? 'processeur ?' : `processeur ${Math.round(m.processeur)} %`,
      m.memoireLibreGo === null ? 'mémoire ?' : `${Math.round(m.memoireLibreGo)} Go libres`,
      m.temperature === null ? 'temp. ?' : `${Math.round(m.temperature)} °C`,
      ...(m.raisons[0] === 'absente des sondes' ? [] : [texteCharge(m), ...texteRuns(m)]),
    ].join(' · ');
    const etat = m.raisons.length ? `écartée : ${m.raisons.join(', ')}` : m.id === d.choix ? 'retenue' : 'possible';
    return `  machine ${m.id} : ${mesures} — ${etat}`;
  });
}
