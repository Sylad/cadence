// Ce que le moteur de lots (L1081) demande à une machine déclarée : ses runs (commande `etat`, ou le registre local), lancer un lot
// (commande `lancer`), récupérer un run fini (commande `recuperer`). Les commandes sont celles de la configuration ; rien n'est propre à une machine.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { gitRoot } from '../git.js';
import { isObject } from '../config/yaml-keys.js';
import { liveRuns } from '../registre/registry.js';
import type { MachineMoteur } from './moteur-config.js';

/** Un run vu sur une machine : son projet (nommé comme le tour), son lot, une question en attente, ou fini (son lot n'est plus à tirer). */
export interface RunVu {
  projet: string;
  lot?: string;
  question?: string;
  fini?: boolean;
}

export type EtatMachine = { runs: RunVu[] } | { erreur: string };

/** Délai de la commande d'état et de la récupération ; d'un lancement (la commande doit rendre la main, le run tourne en arrière-plan). */
const DELAI_ETAT_MS = 30_000;
const DELAI_LANCER_MS = 120_000;

/** Ce qui remplace `{projet}`, `{lot}`, `{dir}`, `{machine}` dans une commande, aussi passé en variables CADENCE_MOTEUR_*. */
interface Valeurs {
  projet: string;
  lot: string;
  dir: string;
  machine: string;
}

/** Une valeur qu'on peut poser telle quelle dans une ligne de shell (pas d'espace ni de caractère spécial). */
const SURE = /^[\w./@+:~-]+$/;

/** La commande avec ses valeurs posées ; une valeur citée qui n'est pas sûre pour le shell est refusée (null et la raison). */
export function substituer(cmd: string, v: Valeurs): { cmd: string } | { erreur: string } {
  for (const [k, x] of Object.entries(v)) {
    if (cmd.includes(`{${k}}`) && !SURE.test(x)) return { erreur: `{${k}} vaut « ${x} », pas sûr dans une commande (utiliser $CADENCE_MOTEUR_${k.toUpperCase()})` };
  }
  return { cmd: cmd.replace(/\{(projet|lot|dir|machine)\}/g, (_, k: keyof Valeurs) => v[k]) };
}

const envDe = (v: Valeurs, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...process.env, ...env,
  CADENCE_MOTEUR_PROJET: v.projet, CADENCE_MOTEUR_LOT: v.lot, CADENCE_MOTEUR_DIR: v.dir, CADENCE_MOTEUR_MACHINE: v.machine,
});

/** La dernière ligne non vide d'une sortie, pour dire une erreur en une ligne. */
const derniere = (s: string | null | undefined): string => (s ?? '').trim().split('\n').pop()?.trim() ?? '';

/** Joue une commande de la configuration ; null quand elle réussit, sinon pourquoi en une ligne. */
export function jouer(cmd: string, v: Valeurs, o: { cwd: string; env: NodeJS.ProcessEnv; lancement: boolean }): string | null {
  const s = substituer(cmd, v);
  if ('erreur' in s) return s.erreur;
  const delai = o.lancement ? DELAI_LANCER_MS : DELAI_ETAT_MS;
  const r = spawnSync('sh', ['-c', s.cmd], { cwd: o.cwd, env: envDe(v, o.env), encoding: 'utf8', timeout: delai, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error || r.signal) return `sans réponse en ${delai / 1000} s ou non lancée (${r.error?.message ?? r.signal})`;
  if (r.status !== 0) return `code ${r.status}${derniere(r.stderr) || derniere(r.stdout) ? ` : ${derniere(r.stderr) || derniere(r.stdout)}` : ''}`;
  return null;
}

/** Un run de la sortie de `etat`, ou null s'il n'a pas de projet. */
function runVu(x: unknown): RunVu | null {
  if (!isObject(x) || typeof x.projet !== 'string' || !x.projet) return null;
  const question = x.question === true ? 'question en attente' : typeof x.question === 'string' && x.question ? x.question : undefined;
  return {
    projet: x.projet,
    ...(typeof x.lot === 'string' && x.lot ? { lot: x.lot } : {}),
    ...(question ? { question } : {}),
    ...(x.fini === true ? { fini: true } : {}),
  };
}

/** La sortie de `etat` lue (pur) : `[{ projet, lot?, question?, fini? }]` ou `{ runs: [...] }`. */
export function lireRuns(stdout: string): RunVu[] {
  const json = JSON.parse(stdout) as unknown;
  const liste = Array.isArray(json) ? json : isObject(json) && Array.isArray(json.runs) ? json.runs : null;
  if (!liste) throw new Error('ni liste ni { runs: [...] }');
  return liste.flatMap((x) => runVu(x) ?? []);
}

/**
 * Les runs d'une machine. `etat: registre` : les runs vivants du registre local, nommés par le projet du tour qui a leur dépôt
 * (`projets` : racine git → nom). Sinon la commande, jouée dans `cwd` ; en échec ou illisible : l'erreur, jamais une machine vide devinée.
 */
export function etatMachine(m: MachineMoteur, o: { cwd: string; env: NodeJS.ProcessEnv; home: string; projets: Map<string, string> }): EtatMachine {
  if (m.etat.trim() === 'registre') {
    return { runs: liveRuns(o.home).map((r) => ({ projet: o.projets.get(resolve(r.repo)) ?? r.repo, ...(r.lot ? { lot: r.lot } : {}) })) };
  }
  const r = spawnSync('sh', ['-c', m.etat], {
    cwd: o.cwd, env: { ...process.env, ...o.env, CADENCE_MOTEUR_MACHINE: m.id }, encoding: 'utf8', timeout: DELAI_ETAT_MS, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.error || r.signal) return { erreur: `état sans réponse en ${DELAI_ETAT_MS / 1000} s (${r.error?.message ?? r.signal})` };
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
