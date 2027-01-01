// Ce que le moteur de lots (L1081) demande à une machine déclarée : ses runs (commande `etat`, ou le registre local), lancer un lot
// (commande `lancer`), récupérer un run fini (commande `recuperer`). Les commandes sont celles de la configuration ; rien n'est propre à une machine.
import { spawnSync, type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns } from 'node:child_process';
import { resolve } from 'node:path';
import { champLots, lotsDuRun } from '../../scripts/fournee-run.mjs';
import { gitRoot } from '../git.js';
import { identiteDuCode, identiteLue } from '../empreinte-du-code.js';
import { isObject } from '../config/yaml-keys.js';
import { runRepo, runsInscrits } from '../registre/registry.js';
import type { MachineMoteur } from './moteur-config.js';
import { lancementVivant } from './moteur-etat.js';

/**
 * Un run vu sur une machine : son id (ce qui l'identifie, jamais le lot : un lot relancé a un autre run), son projet (nommé comme le tour),
 * son lot, une question en attente, ou fini (son lot n'est plus à tirer).
 */
export interface RunVu {
  id?: string;
  projet: string;
  lot?: string;
  /** L1346 : tous les lots d'une fournée, porteur en premier ; absent d'un run d'un seul lot. */
  lots?: string[];
  question?: string;
  fini?: boolean;
  /** Le début du run (ISO), quand la commande `etat` le dit (L1290) : un run fini d'un passage clos d'un lot récurrent ne le retient plus. */
  debut?: string;
  /** Le dépôt du run (`etat: registre` : la racine du dépôt écrite au registre), pour le reconnaître sans le nom du tour (L1049). */
  depot?: string;
  /**
   * L1250 (issue #95) : le run attend la remise à zéro du quota jusqu'à cette heure (date ISO, champ fixe : `quota.reprise` de son état,
   * ou `quota` de la sortie de `etat`). Il n'est pas fini : il garde sa place, et le moteur ne lance rien avant cette heure.
   */
  quota?: string;
}

export type EtatMachine = { runs: RunVu[] } | { erreur: string };

/** Le début d'un run vu (L1290) : celui que dit sa machine, sinon l'heure du lancement du moteur qui porte son id ; undefined : inconnu. */
export const debutDuRun = (r: Pick<RunVu, 'id' | 'debut'>, lances: { a: string; run?: string }[]): string | undefined =>
  r.debut ?? (r.id ? lances.find((l) => l.run === r.id)?.a : undefined);

/** Les runs en cours d'une machine. */
export const enCours = (runs: RunVu[]): RunVu[] => runs.filter((r) => !r.fini);

/**
 * Le lot lancé est-il en cours sur sa machine ? Par l'id de son run quand il est connu (jamais par le lot : un ancien run du même lot n'est
 * pas lui) ; sinon par son projet, ou par son dépôt quand le run vient du registre sans nom de tour (L1049 : un run du registre porte le
 * chemin de son dépôt, le lot lancé le nom du projet).
 */
export const vuSur = (l: { projet: string; lot: string; run?: string; depot?: string }, runs: RunVu[]): boolean =>
  enCours(runs).some((r) => (l.run
    ? r.id === l.run
    : (r.projet === l.projet || (l.depot !== undefined && r.depot === l.depot)) && (r.lot === undefined || lotsDuRun(r).includes(l.lot))));

/**
 * Les lots lancés par le moteur sur `machine` qu'elle ne montre pas encore, pendant la grâce (L1049) : la même règle pour le moteur et
 * pour le lead (après la grâce, le moteur les passe finis). Un lot en lancement (sa commande `lancer` joue, son passage vit) compte quelle
 * que soit la grâce : la commande peut attendre plus longtemps qu'elle.
 */
export const enGraceNonVus = <L extends {
  projet: string; lot: string; run?: string; depot?: string; machine: string; a: string; fini?: string; enLancement?: { pid: number; start?: string };
}>(
  lances: L[], machine: string, runs: RunVu[], o: { grace: number; now: Date; minutes: (a: string, now: Date) => number },
): L[] => lances.filter((l) => !l.fini && l.machine === machine && (lancementVivant(l) || o.minutes(l.a, o.now) < o.grace) && !vuSur(l, runs));

/** Délai de la commande d'état et de la récupération (celui d'un lancement est celui de la machine, `delai`). */
const DELAI_ETAT_MS = 30_000;

/**
 * Ce qui remplace `{projet}`, `{lot}`, `{dir}`, `{machine}` dans une commande, aussi passé en variables CADENCE_MOTEUR_* ; L1104 : `{revue}` (le
 * fichier de la revue non conforme) et `correction` (`reporte` ou `refaire`, variable seule) pour la commande `corriger`.
 */
interface Valeurs {
  projet: string;
  lot: string;
  dir: string;
  machine: string;
  revue?: string;
  correction?: 'reporte' | 'refaire';
  /** L1187 : les options `--piece <chemin>` du lot (moteur-pieces.ts), vide sans pièce ; chaque chemin est déjà sûr pour le shell. */
  pieces?: string;
  /** L1096 : l'id du run du lot (recuperer), quand la machine l'a montré. */
  run?: string;
}

/** Une valeur qu'on peut poser telle quelle dans une ligne de shell (pas d'espace ni de caractère spécial). */
export const SURE = /^[\w./@+:~-]+$/;

/** La commande avec ses valeurs posées ; une valeur citée qui n'est pas sûre pour le shell est refusée (null et la raison). */
export function substituer(cmd: string, v: Valeurs): { cmd: string } | { erreur: string } {
  for (const [k, x] of Object.entries(v) as [string, string][]) {
    if (k !== 'pieces' && cmd.includes(`{${k}}`) && !SURE.test(x)) return { erreur: `{${k}} vaut « ${x} », pas sûr dans une commande (utiliser $CADENCE_MOTEUR_${k.toUpperCase()})` };
  }
  if (cmd.includes('{revue}') && v.revue === undefined) return { erreur: '{revue} sans revue : seule une correction (corriger) la donne' };
  if (cmd.includes('{run}') && v.run === undefined) return { erreur: '{run} sans run : la machine n\'a montré aucun id de run pour ce lot' };
  if (cmd.includes('{correction}') && v.correction === undefined) return { erreur: '{correction} sans correction : seule une correction (corriger) la donne' };
  return { cmd: cmd.replace(/\{(projet|lot|dir|machine|revue|correction|run|pieces)\}/g, (_, k: keyof Valeurs) => v[k] ?? '') };
}

const envDe = (v: Valeurs, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...process.env, ...env,
  CADENCE_MOTEUR_PROJET: v.projet, CADENCE_MOTEUR_LOT: v.lot, CADENCE_MOTEUR_DIR: v.dir, CADENCE_MOTEUR_MACHINE: v.machine,
  ...(v.revue !== undefined ? { CADENCE_MOTEUR_REVUE: v.revue } : {}), ...(v.correction ? { CADENCE_MOTEUR_CORRECTION: v.correction } : {}),
  ...(v.run !== undefined ? { CADENCE_MOTEUR_RUN: v.run } : {}), ...(v.pieces !== undefined ? { CADENCE_MOTEUR_PIECES: v.pieces } : {}),
});

/** La dernière ligne non vide d'une sortie, pour dire une erreur en une ligne. */
const derniere = (s: string | null | undefined): string => (s ?? '').trim().split('\n').pop()?.trim() ?? '';

/** Pourquoi une commande a échoué, en une ligne ; `delai` : elle n'a pas rendu la main à temps (son groupe de processus a été tué). */
export interface Echec {
  cause: string;
  delai?: boolean;
  /** L1168 : le code de sortie de la commande ; absent quand elle n'en a pas rendu (délai, commande non formée). */
  code?: number;
}

/**
 * `sh -c` dans son propre groupe de processus (detached : il en est le chef) ; au délai, tout le groupe est tué (le ssh, le run qu'il
 * lançait, ses enfants), pas seulement sh. Rend le résultat de spawnSync.
 */
function jouerGroupe(cmd: string, o: { cwd: string; env: NodeJS.ProcessEnv; delaiMs: number }): SpawnSyncReturns<string> {
  // `detached` est lu par spawnSync (Node le passe à libuv : setsid) mais absent de ses types
  const options = { cwd: o.cwd, env: o.env, encoding: 'utf8', timeout: o.delaiMs, detached: true, stdio: ['ignore', 'pipe', 'pipe'] } as SpawnSyncOptionsWithStringEncoding;
  const r = spawnSync('sh', ['-c', cmd], options);
  if ((r.error || r.signal) && r.pid) {
    try {
      process.kill(-r.pid, 'SIGKILL');
    } catch {
      /* groupe déjà vide */
    }
  }
  return r;
}

/** Joue une commande de la configuration en `delaiS` secondes au plus ; null quand elle réussit, sinon pourquoi en une ligne. */
export function jouer(cmd: string, v: Valeurs, o: { cwd: string; env: NodeJS.ProcessEnv; delaiS?: number }): Echec | null {
  const s = substituer(cmd, v);
  if ('erreur' in s) return { cause: s.erreur };
  const delaiMs = o.delaiS === undefined ? DELAI_ETAT_MS : o.delaiS * 1000;
  const r = jouerGroupe(s.cmd, { cwd: o.cwd, env: envDe(v, o.env), delaiMs });
  if (r.error || r.signal) return { cause: `sans réponse en ${delaiMs / 1000} s ou non lancée (${r.error?.message ?? r.signal}) : groupe de processus tué`, delai: true };
  if (r.status === 0) return null;
  const dit = derniere(r.stderr) || derniere(r.stdout);
  return { cause: `code ${r.status}${dit ? ` : ${dit}` : ''}`, ...(r.status === null ? {} : { code: r.status }) };
}

/** Un texte non vide, sinon undefined. */
const texteOu = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/**
 * Un run de la sortie de `etat` ; une entrée sans projet est refusée (L1049 : `project` au lieu de `projet` lirait trois runs comme une
 * machine vide, et le plafond de runs la croirait libre).
 */
function runVu(x: unknown, i: number): RunVu {
  if (!isObject(x) || typeof x.projet !== 'string' || !x.projet) throw new Error(`entrée ${i} sans « projet » (${JSON.stringify(x).slice(0, 80)})`);
  const question = x.question === true ? 'question en attente' : texteOu(x.question);
  const id = texteOu(x.id) ?? texteOu(x.run), lots = lotsDuRun(x); // L1346 : `lots`, ceux d'une fournée, porteur en premier
  return {
    ...(id ? { id } : {}),
    projet: x.projet,
    ...(lots.length ? { lot: lots[0] } : {}), ...champLots(x),
    ...(question ? { question } : {}),
    ...(x.fini === true ? { fini: true } : {}),
    ...quotaVu(x.quota, i),
    ...(texteOu(x.debut) ? { debut: texteOu(x.debut)! } : {}),
  };
}

/** L1250 : le champ `quota` d'une entrée de `etat`, une date ISO avec son heure ; absent : rien ; autre chose : refusé, jamais deviné. */
function quotaVu(v: unknown, i: number): { quota?: string } {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) || Number.isNaN(Date.parse(v))) {
    throw new Error(`entrée ${i} : « quota » n'est pas une date ISO avec son heure (${JSON.stringify(v).slice(0, 60)})`);
  }
  return { quota: new Date(v).toISOString() };
}

/** La sortie de `etat` lue (pur) : `[{ id?, projet, lot?, lots?, question?, fini?, quota?, debut? }]` ou `{ runs: [...] }` (`run` vaut `id`). */
export function lireRuns(stdout: string): RunVu[] {
  const json = JSON.parse(stdout) as unknown;
  const liste = Array.isArray(json) ? json : isObject(json) && Array.isArray(json.runs) ? json.runs : null;
  if (!liste) throw new Error('ni liste ni { runs: [...] }');
  return liste.map((x, i) => runVu(x, i));
}

/**
 * Les runs d'une machine. `etat: registre` : les runs vivants du registre local, nommés par le projet du tour qui a leur dépôt
 * (`projets` : racine git → nom), et ceux qui y attendent la remise à zéro du quota (L1250 : `quota`, leur heure ; un run passé en cours
 * entre les deux lectures n'est compté qu'une fois). Sinon la commande, jouée dans `cwd` ; en échec ou illisible : l'erreur, jamais une machine vide devinée.
 */
export function etatMachine(m: MachineMoteur, o: { cwd: string; env: NodeJS.ProcessEnv; home: string; projets: Map<string, string>; delaiMs?: number }): EtatMachine {
  const delaiMs = o.delaiMs ?? DELAI_ETAT_MS;
  if (m.etat.trim() === 'registre') {
    const duRegistre = (r: { id: string; repo: string; lot?: string; lots?: string[]; depot?: string }): RunVu => {
      // L1139 : un run lancé d'un worktree est du dépôt principal ; pris au nom du dossier, son lot passait pour fini et partait en revue (2 REVUE-ÉCHEC, 11-12)
      const ici = resolve(r.repo), depot = o.projets.has(ici) ? ici : runRepo(r);
      return { id: r.id, projet: o.projets.get(depot) ?? depot, depot, ...(r.lot ? { lot: r.lot } : {}), ...champLots(r) };
    };
    // L1250 : une seule lecture du registre — un run est en session ou en attente du quota, jamais les deux ni aucun des deux
    const { sessions, attentes } = runsInscrits(o.home);
    return { runs: [...sessions.map(duRegistre), ...attentes.map((q) => ({ ...duRegistre(q), quota: q.reprise }))] };
  }
  const r = jouerGroupe(m.etat, { cwd: o.cwd, env: { ...process.env, ...o.env, CADENCE_MOTEUR_MACHINE: m.id }, delaiMs });
  if (r.error || r.signal) return { erreur: `état sans réponse en ${delaiMs / 1000} s (${r.error?.message ?? r.signal})` };
  if (r.status !== 0) return { erreur: `état en échec (code ${r.status})${derniere(r.stderr) ? ` : ${derniere(r.stderr)}` : ''}` };
  try {
    return { runs: lireRuns(r.stdout) };
  } catch (e) {
    return { erreur: `état illisible (${(e as Error).message.split('\n')[0]})` };
  }
}

/** Racine git du dossier de chaque projet du tour → son nom, pour nommer les runs du registre comme le tour. */
export const projetsParRacine = (entries: { dir?: string; row: { project: string } }[]): Map<string, string> =>
  new Map(entries.flatMap((e) => (e.dir ? [[resolve(gitRoot(e.dir) ?? e.dir), e.row.project] as [string, string]] : [])));

/**
 * L1073 : pourquoi rien n'est lancé sur `m` à cause de sa cadence, ou null (même identité que `ici`, ou pas de commande `version`). `ici` : l'identité du
 * code du lead (`identiteDuCode`, `3.1.1+<empreinte>`) ; la commande de la machine doit imprimer la sienne (`cadence --version --empreinte`). Comparaison
 * exacte du numéro (3.1.1 et 3.1.10, 3.1.1 et 3.1.1-rc1 diffèrent), puis de l'empreinte : même numéro, sources d'un autre commit n'est
 * pas la même porte. Un numéro sans empreinte n'est jamais pris pour le même code. Une commande en échec ou une sortie illisible n'est jamais lue
 * comme une version : elle le dit, rien n'est lancé. Revue du 10-12 : `identite` n'est appelée que pour une machine qui a la clé `version` ; un calcul
 * en échec (dist/ pas reconstruit, fichier retiré par un git pull pendant la lecture) est un trou qui le dit, jamais une exception en plein passage.
 */
export function ecartDeVersion(m: MachineMoteur, identite: (() => string) | undefined, o: { cwd: string; env: NodeJS.ProcessEnv }): string | null {
  if (!m.version) return null;
  let ici: string;
  try {
    ici = (identite ?? identiteDuCode)();
  } catch (e) {
    const cause = String(e instanceof Error ? e.message : e).split('\n')[0];
    return `identité du code du lead illisible (${cause}) : rien lancé sur ${m.id}, sa cadence ne peut pas être comparée à celle du lead`;
  }
  const lead = identiteLue(ici);
  const r = jouerGroupe(m.version, { cwd: o.cwd, env: { ...process.env, ...o.env, CADENCE_MOTEUR_MACHINE: m.id }, delaiMs: DELAI_ETAT_MS });
  const suite = `rien lancé : la porte du lead (cadence ${ici}) pourrait refuser à la livraison ce que la porte du run accepte là-bas`;
  if (r.error || r.signal) return `version de cadence sans réponse en ${DELAI_ETAT_MS / 1000} s (${r.error?.message ?? r.signal}), ${suite}`;
  if (r.status !== 0) return `version de cadence en échec (code ${r.status}${derniere(r.stderr) ? ` : ${derniere(r.stderr)}` : ''}), ${suite}`;
  const v = identiteLue(r.stdout);
  if (v === null) return `version de cadence illisible (« ${derniere(r.stdout).slice(0, 60)} », x.y.z+empreinte attendu), ${suite}`;
  return ecartDIdentite(m.id, v, lead ?? { version: ici, empreinte: null }, suite);
}

type Identite = NonNullable<ReturnType<typeof identiteLue>>;

/** L1073 : l'écart entre l'identité lue sur la machine `id` et celle du lead (pur), ou null quand c'est le même code. */
function ecartDIdentite(id: string, v: Identite, lead: Identite, suite: string): string | null {
  if (v.version !== lead.version) return `cadence ${v.version} sur ${id}, ${lead.version} ici : ${suite} — mettre ${id} en ${lead.version}`;
  if (v.empreinte === null) {
    return `cadence ${v.version} sur ${id} sans empreinte du code (même numéro, code peut-être d'un autre commit) : ${suite} — la commande version doit être « cadence --version --empreinte », depuis une copie git de cadence (un paquet publié n'a pas d'empreinte)`;
  }
  if (lead.empreinte === null) {
    return `cadence ${lead.version} ici sans empreinte du code (paquet publié, pas une copie git), ${v.empreinte} sur ${id} : ${suite} — le lead doit tourner depuis une copie git de cadence, au même commit que ${id}`;
  }
  if (v.empreinte === lead.empreinte) return null;
  return `cadence ${v.version} sur ${id} mais code différent (empreinte ${v.empreinte} là-bas, ${lead.empreinte} ici : sources d'un autre commit, ou changées sans commit) : ${suite} — mettre les deux copies au même commit, sans changement non commité dans src/, v2/src/, bin/, scripts/ ni package-lock.json`;
}
