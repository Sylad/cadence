// L1126 : les runs de cette machine, lus comme `cadence run --liste` les lit : les états ../.cadence-run/<dépôt>-<id>.json des dossiers donnés
// (le dossier courant et le dossier parent de ses projets). Le signe de vie d'un run est la dernière écriture de son état, de son verrou, de son
// journal --fond ou de la transcription de sa session Claude Code : une session qui travaille écrit, une session muette ne bouge plus.
import { readdirSync, readFileSync, statSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import { holderAlive } from '../porte/lock.js';
import { claudeConfigDir } from '../session-claude/launch.js';
import { projetDuRun, runDeEtat, type EtatBrut } from './salle-etapes.js';
import { estPrincipale } from './salle-projets.js';
import { ARRETE_MS } from './salle-lots.js';
import { passeDeEtat, passesRecentes } from './salle-passes.js';
import type { PasseRun, RunSalle } from './salle-types.js';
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

/**
 * Ce que le serveur garde d'une lecture à l'autre : la dernière lecture entière de chaque fichier d'état, avec l'empreinte du fichier, et les dernières
 * passes rendues. Un état lu pendant qu'il s'écrit (JSON tronqué) rend ainsi le run de la lecture d'avant au lieu de le faire disparaître puis revenir.
 */
export interface MemoireLocale { etats: Map<string, { cle: string | null; e: EtatLu; passe?: PasseRun | null }>; passes?: PasseRun[] }
export const memoireLocale = (): MemoireLocale => ({ etats: new Map() });

interface LectureLocale {
  dossiers: string[];
  machine: string;
  maintenant: Date;
  bloqueApresMin: number;
  env: NodeJS.ProcessEnv;
  memoire?: MemoireLocale;
}

type EtatLu = EtatBrut & { fichier?: string; journal?: string; session?: string; worktree?: string };

/** Une écriture dans la même milliseconde que la précédente, de même taille, garde la même empreinte : un fichier tout juste écrit est relu. */
const REPOS_MS = 2_000;
/** L'empreinte d'un fichier au repos ; `ctime` change même quand on remet sa date de modification. null : à relire. */
function empreinte(s: Stats | undefined): string | null {
  return s && Date.now() - s.ctimeMs >= REPOS_MS ? `${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}` : null;
}

/** L1382 (P6) : l'état d'un fichier, sans relire celui qui n'a pas changé ; illisible, celui de sa dernière lecture entière ; null : pas un état. */
function etatDuFichier(f: string, { etats }: MemoireLocale): EtatLu | null {
  const avant = etats.get(f), cle = empreinte(statSync(f, { throwIfNoEntry: false })); // prise avant de lire : écrit entre les deux, il sera relu
  if (cle && avant?.cle === cle) return avant.e;
  const lu = lireJson(f);
  if (!estEtat(lu)) return avant?.e ?? null;
  etats.set(f, { cle, e: lu });
  return lu;
}

/** Le run passé d'un fichier d'état lu, calculé une fois par lecture. */
function passeDuFichier(f: string, { etats }: MemoireLocale): PasseRun[] {
  const lu = etats.get(f)!;
  if (lu.passe === undefined) lu.passe = passeDeEtat(lu.e);
  return lu.passe ? [lu.passe] : [];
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

/** Les runs passés des fichiers d'état lus, chacun une fois ; le même tableau qu'à la lecture d'avant quand rien n'a changé. */
function passesDesFichiers(fichiers: readonly string[], memoire: MemoireLocale, maintenant: Date): PasseRun[] {
  const passes = new Map<string, PasseRun>();
  for (const p of fichiers.flatMap((f) => passeDuFichier(f, memoire))) if (!passes.has(p.id)) passes.set(p.id, p);
  memoire.passes = passesRecentes([...passes.values()], maintenant, memoire.passes);
  return memoire.passes;
}

/**
 * Les runs de cette machine, du plus récent au plus ancien, et ses passes (P6) ; un même run vu par deux dossiers n'est compté qu'une fois (sa première
 * copie encore dans la vue). Lève si un dossier d'états est illisible.
 */
export function lireLocale(o: LectureLocale): { runs: RunSalle[]; passes: PasseRun[] } {
  const etats: { f: string; e: EtatLu }[] = [], presents = new Set<string>(), memoire = o.memoire ?? memoireLocale();
  for (const d of new Set(o.dossiers.map((x) => join(x, '.cadence-run')))) {
    for (const f of etatsDu(d)) {
      presents.add(f);
      const e = etatDuFichier(f, memoire);
      if (e) etats.push({ f, e });
    }
  }
  for (const f of memoire.etats.keys()) if (!presents.has(f)) memoire.etats.delete(f); // un état retiré (--purger) ne revient pas de la mémoire
  const tous = etats.map((x) => x.e), runs = new Map<string, RunSalle>();
  for (const { f, e } of etats) {
    const r = runs.has(e.id) ? null : runDuFichier(f, e, o, tous);
    if (r) runs.set(e.id, r);
  }
  const passes = passesDesFichiers(etats.map((x) => x.f), memoire, o.maintenant);
  return { runs: [...runs.values()].sort((a, b) => b.debut.localeCompare(a.debut)), passes };
}

export const runsLocaux = (o: LectureLocale): RunSalle[] => lireLocale(o).runs;
