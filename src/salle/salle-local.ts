// L1126 : les runs de cette machine, lus comme `cadence run --liste` les lit : les états ../.cadence-run/<dépôt>-<id>.json des dossiers donnés
// (le dossier courant et le dossier parent de ses projets). Le signe de vie d'un run est la dernière écriture de son état, de son verrou, de son
// journal --fond ou de la transcription de sa session Claude Code : une session qui travaille écrit, une session muette ne bouge plus.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { holderAlive } from '../porte/lock.js';
import { claudeConfigDir } from '../session-claude/launch.js';
import { projetDuRun, runDeEtat, type EtatBrut } from './salle-etapes.js';
import { estPrincipale } from './salle-projets.js';
import { ARRETE_MS } from './salle-lots.js';
import type { RunSalle } from './salle-types.js';
import { lotsJoues } from '../../scripts/fournee-run.mjs';

/**
 * Un run fini reste dans la salle tant que son dernier signe de vie a moins de 24 h, un run arrêté en route (`arrete`) 72 h (L1347 : il attend le
 * lead, un week-end compris) ; un run qui vole, attend ou tourne y est toujours.
 */
const FENETRE_MS = 24 * 3600_000;
const VIVANTS = new Set(['en-cours', 'attente', 'quota']);

const mtime = (f: string | undefined): number => {
  if (!f) return 0;
  try { return statSync(f).mtimeMs; } catch { return 0; }
};

const lireJson = (f: string): unknown => {
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
};

const estEtat = (x: unknown): x is EtatLu => {
  const e = x as Record<string, unknown> | null;
  return !!e && typeof e.id === 'string' && typeof e.repo === 'string' && typeof e.etat === 'string' && typeof e.debut === 'string';
};

/** La transcription de la session Claude Code d'un run : ~/.claude/projects/<chemin du worktree, chaque signe non alphanumérique en « - »>/<session>.jsonl. */
function transcription(worktree: string, session: string, env: NodeJS.ProcessEnv): string {
  return join(claudeConfigDir(env), 'projects', worktree.replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`);
}

/** Le porteur du verrou du run vit-il encore (pid et heure de démarrage, comme --liste). */
export function verrouVivant(verrou: string): boolean {
  const v = lireJson(verrou) as { pid?: unknown; start?: unknown } | null;
  return !!v && Number.isInteger(v.pid) && holderAlive(v.pid as number, typeof v.start === 'string' ? v.start : undefined);
}

interface LectureLocale {
  dossiers: string[];
  machine: string;
  maintenant: Date;
  bloqueApresMin: number;
  env: NodeJS.ProcessEnv;
  /**
   * La dernière lecture entière de chaque fichier d'état, gardée d'une lecture à l'autre par le serveur : un état lu pendant qu'il s'écrit
   * (JSON tronqué) rend le run de la lecture d'avant au lieu de le faire disparaître puis revenir. Elle ne sert qu'à ce repli : un fichier
   * lisible est toujours relu.
   */
  memoire?: Map<string, unknown>;
}

type EtatLu = EtatBrut & { fichier?: string; journal?: string; session?: string; worktree?: string };

/** L'état d'un fichier, ou celui de sa dernière lecture entière ; null : pas un état. */
function etatDuFichier(f: string, memoire: LectureLocale['memoire']): EtatLu | null {
  const lu = lireJson(f);
  if (estEtat(lu)) memoire?.set(f, lu);
  const e = estEtat(lu) ? lu : memoire?.get(f);
  return estEtat(e) ? e : null;
}

/** L1297 : un run arrêté en route puis clos (--clore) sans intégration. */
const doublonRetire = (e: EtatLu): boolean => e.etat === 'interrompu' && (e.clos as { integre?: boolean } | undefined)?.integre === false;

/**
 * L1297 : le lancement du dernier run du même lot et du même projet lancé après `e`, parmi TOUS les états de la machine : un run fini depuis plus
 * de 24 h, ou clos, n'est plus dans la vue mais il a bien relancé le lot. Un doublon interrompu puis clos sans intégration ne l'a pas repris. Rien
 * pour un run sans lot, ni quand `e` est le dernier.
 */
function relanceDe(e: EtatLu, tous: EtatLu[]): string | undefined {
  if (!e.lot) return undefined;
  const suivants = tous.filter((x) => lotsJoues(x).includes(e.lot!) && x.debut > e.debut && !doublonRetire(x));
  if (!suivants.length) return undefined;
  const projet = projetDuRun(e);
  return suivants.filter((x) => projetDuRun(x) === projet).map((x) => x.debut).sort().at(-1);
}

/** Le run d'un fichier d'état, ou null (fini depuis plus de 24 h, arrêté en route depuis plus de 72 h, clos). */
function runDuFichier(f: string, e: EtatLu, o: LectureLocale, tous: EtatLu[]): RunSalle | null {
  const verrou = f.replace(/\.json$/, '.verrou');
  const session = e.worktree && e.session ? mtime(transcription(e.worktree, e.session, o.env)) : 0;
  const dernierMs = Math.max(mtime(f), mtime(verrou), mtime(e.journal), session);
  const age = VIVANTS.has(e.etat) ? 0 : o.maintenant.getTime() - dernierMs;
  if (age > ARRETE_MS) return null;
  const processus = verrouVivant(verrou);
  const r = runDeEtat(e, {
    vivant: e.etat !== 'en-cours' || processus, processus, estPrincipale, relance: relanceDe(e, tous),
    dernier: new Date(dernierMs || Date.parse(e.debut)).toISOString(),
    maintenant: o.maintenant, bloqueApresMin: o.bloqueApresMin, machine: o.machine, fichier: f,
  });
  return age > FENETRE_MS && !r?.arrete ? null : r;
}

/**
 * Les fichiers d'état d'un dossier. Un dossier absent n'a aucun run (aucun `cadence run` lancé ici) ; un dossier illisible (droits, pas un
 * dossier…) lève : ses runs sont inconnus, la machine n'est pas lue (L1126/t9) — jamais une liste vide qui passerait pour « aucun run ».
 */
const etatsDu = (d: string): string[] => {
  try { return readdirSync(d).filter((n) => n.endsWith('.json')).map((n) => join(d, n)); } catch (x) {
    if ((x as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error(`${d} illisible : ${(x as Error).message}`);
  }
};

/** Les runs de cette machine, du plus récent au plus ancien ; un même run vu par deux dossiers n'est compté qu'une fois (sa première copie encore dans la vue). Lève si un dossier d'états est illisible. */
export function runsLocaux(o: LectureLocale): RunSalle[] {
  const etats: { f: string; e: EtatLu }[] = [], presents = new Set<string>();
  for (const d of new Set(o.dossiers.map((x) => join(x, '.cadence-run')))) {
    for (const f of etatsDu(d)) {
      presents.add(f);
      const e = etatDuFichier(f, o.memoire);
      if (e) etats.push({ f, e });
    }
  }
  for (const f of o.memoire?.keys() ?? []) if (!presents.has(f)) o.memoire!.delete(f); // un état retiré (--purger) ne revient pas de la mémoire
  const tous = etats.map((x) => x.e), runs = new Map<string, RunSalle>();
  for (const { f, e } of etats) {
    const r = runs.has(e.id) ? null : runDuFichier(f, e, o, tous);
    if (r) runs.set(e.id, r);
  }
  return [...runs.values()].sort((a, b) => b.debut.localeCompare(a.debut));
}
