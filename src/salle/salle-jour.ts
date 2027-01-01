// L1186 (D-70) : le compteur du jour de l'en-tête de la salle, lu par `cadence lead jour <dossier> --json` dans un processus à part — la même
// commande que la bande cadence-hud, donc les mêmes chiffres. Le compte lit le plan et Git de chaque projet (4,7 s pour 27 projets mesurés le
// 16-12) : lu dans le serveur, il figerait la page et le flux pendant ce temps.
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { toDay, type Day } from '../dates.js';
import { PACKAGE_ROOT } from '../session-claude/snapshot.js';
import { dossierGitCommun } from './salle-projets.js';
import type { VueSalle } from './salle-types.js';

/** Au-delà, la lecture est abandonnée et dite en échec (la ligne du jour reste, « lu à HH:MM »). */
const JOUR_DELAI_MS = 60_000;

/**
 * La ligne du compteur de `dossier` pour `jour` (RAF_TODAY : le jour de l'horloge de la salle, pas celui du processus) ; lève avec la raison
 * (code, première ligne d'erreur, sortie qui n'est pas un compteur de ce jour). `signal` arrête la lecture quand la salle s'arrête.
 */
function lireJourParCli(dossier: string, jour: Day, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string> {
  return new Promise((ok, ko) => {
    execFile(process.execPath, [join(PACKAGE_ROOT, 'bin', 'cadence.js'), 'lead', 'jour', dossier, '--json'],
      { env: { ...env, RAF_TODAY: jour }, timeout: JOUR_DELAI_MS, maxBuffer: 16 * 1024 * 1024, ...(signal ? { signal } : {}) },
      (err, stdout, stderr) => {
        if (err) {
          const raison = String(stderr).trim().split('\n')[0] || (err.killed ? `pas de réponse en ${JOUR_DELAI_MS / 1000} s` : err.message.split('\n')[0]);
          ko(new Error(`cadence lead jour : ${raison}`));
          return;
        }
        try { ok(ligneLue(stdout, jour)); } catch (x) { ko(x as Error); }
      });
  });
}

/** La ligne d'une sortie `--json` ; une sortie d'un autre jour ou d'une autre forme lève : jamais un compteur faux. */
export function ligneLue(stdout: string, jour: Day): string {
  let v: unknown;
  try { v = JSON.parse(stdout); } catch { throw new Error('cadence lead jour : sortie illisible'); }
  const { ligne, jour: lu } = (typeof v === 'object' && v !== null ? v : {}) as { ligne?: unknown; jour?: unknown };
  if (typeof ligne !== 'string' || !ligne.startsWith('aujourd')) throw new Error('cadence lead jour : sortie illisible');
  if (lu !== jour) throw new Error(`cadence lead jour : compteur du ${String(lu)}, attendu ${jour}`);
  return ligne.split('\n')[0]!;
}

/** Le compteur est relu au plus toutes les 30 s (et tout de suite quand le jour de l'horloge change ou qu'elle recule). */
const JOUR_RELU_MS = 30_000;
/** L1347 : sans aucune trace de changement, il l'est quand même toutes les 10 min, au cas où une trace manquerait. */
const JOUR_SURETE_MS = 10 * 60_000;

/** Un fichier de Git : ce qu'il contient, ou rien. */
const contenu = (f: string): string => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
/** L'état d'un fichier qui peut être gros : sa place, sa taille, sa date. */
const etatDe = (f: string): string => { try { const e = statSync(f); return `${e.ino}:${e.size}:${e.mtimeMs}`; } catch { return ''; } };

/** Les références que lit le compteur dans un dépôt (src/lead/jour.ts) : la branche courante, la principale, celles du distant et leur historique. */
function refsDuJour(dir: string): string[] {
  const commun = dossierGitCommun(dir);
  if (!commun) return [];
  const distant = join('refs', 'remotes', 'origin'), tete = contenu(join(commun, 'HEAD')), branche = /^ref: (\S+)/.exec(tete)?.[1];
  let distantes: string[] = [];
  try { distantes = readdirSync(join(commun, distant)).sort(); } catch { /* aucune, ou toutes dans packed-refs */ }
  const refs = [branche ?? '', 'refs/heads/main', 'refs/heads/master', ...distantes.map((n) => join(distant, n))].filter(Boolean);
  return [tete, etatDe(join(commun, 'packed-refs')), ...refs.map((r) => `${r} ${contenu(join(commun, r))}`),
    ...['main', 'master'].map((n) => etatDe(join(commun, 'logs', distant, n)))];
}

/**
 * L1347 : ce que le compteur lit, sans le lancer (le plan et les références Git de chaque projet, aucun processus) : tant que chaque trace est la
 * même, son résultat l'est aussi. Le lancer coûte 0,5 s de processeur pour deux projets, 5 s pour 27 : toutes les 30 s, plus que tout le reste.
 */
export const tracesDuJour = (projets: readonly string[], lirePlan: (dir: string) => unknown): unknown[] =>
  projets.flatMap((d) => [d, lirePlan(d), ...refsDuJour(d)]);

type LireJour = (dossier: string, jour: Day, signal: AbortSignal) => Promise<string>;
export type EntreesJour = {
  dossier?: string | undefined; lire?: LireJour | undefined; env: NodeJS.ProcessEnv; maintenant: () => Date; recomposer: () => void; estFerme: () => boolean;
  /** Ce que lit le compteur (tracesDuJour) ; sans elles, il est relu toutes les 30 s. */
  traces?: (() => readonly unknown[] | undefined) | undefined;
};

/**
 * Le compteur du jour de la salle, lu hors du serveur, une lecture à la fois. Une lecture qui échoue garde la ligne du même jour, avec son
 * erreur ; une ligne d'un autre jour que celui de l'horloge n'entre jamais dans la vue (`avec`), et une lecture finie après minuit (commencée
 * la veille) est jetée. La première lecture part tout de suite (la vue n'a pas de ligne avant qu'elle rende). `recomposer` est appelé après
 * chaque lecture gardée ; `estFerme` : la salle s'arrête, plus rien n'est écrit.
 */
export function suiviDuJour(o: EntreesJour) {
  const lire = o.lire ?? ((d: string, j: Day, signal: AbortSignal) => lireJourParCli(d, j, o.env, signal));
  let jour: VueSalle['jour'], jourMs = 0, verifieMs = 0, traces: readonly unknown[] = [], enVol: Promise<void> | null = null;
  const arret = new AbortController();
  const garder = (r: { ligne: string } | { echec: string }, j: Day, t: Date) => {
    enVol = null;
    if (o.estFerme()) return;
    if (toDay(o.maintenant()) !== j) { jourMs = 0; return; } // minuit passé pendant la lecture : la prochaine recomposition relit le jour neuf
    jour = 'ligne' in r ? { ligne: r.ligne, jour: j, lu: t.toISOString() }
      : jour?.jour === j && jour.ligne !== null ? { ...jour, echec: r.echec } : { ligne: null, jour: j, lu: '', echec: r.echec };
    o.recomposer();
  };
  /** Les traces d'une lecture à lancer ; null : rien à relire à cette heure. */
  const aRelire = (j: Day, t: Date, ecart: number): readonly unknown[] | null => {
    const courante = jour?.jour === j && ecart >= 0, depuis = t.getTime() - verifieMs;
    if (courante && depuis >= 0 && depuis < JOUR_RELU_MS) return null;
    verifieMs = t.getTime();
    const neuves = o.traces?.(), memes = neuves?.length === traces.length && neuves.every((x, i) => x === traces[i]);
    return courante && memes && !jour?.echec && ecart < JOUR_SURETE_MS ? null : neuves ?? [];
  };
  const relire = (t: Date): Promise<void> | null => {
    if (!o.dossier || o.estFerme()) return null;
    if (enVol) return enVol;
    const j = toDay(t), ecart = t.getTime() - jourMs;
    const neuves = aRelire(j, t, ecart);
    if (!neuves) return null;
    traces = neuves; // prises avant de lire : un changement pendant la lecture est vu à la suivante
    jourMs = verifieMs = t.getTime();
    enVol = lire(o.dossier, j, arret.signal)
      .then((ligne) => ({ ligne }), (x: unknown) => ({ echec: (x instanceof Error ? x.message : String(x)).split('\n')[0]! }))
      .then((r) => garder(r, j, t));
    return enVol;
  };
  void relire(o.maintenant());
  return {
    relire,
    /** La vue avec la ligne du jour de `t`, s'il y en a une ; demande une relecture si c'est l'heure. */
    avec: (v: VueSalle, t: Date): VueSalle => {
      void relire(t);
      return jour && jour.jour === toDay(t) ? { ...v, jour } : v;
    },
    /** La lecture en cours (ou celle que l'horloge demande), attendue ; rien à lire : tout de suite. */
    attendre: async (): Promise<void> => { await relire(o.maintenant()); },
    arreter: () => arret.abort(),
  };
}
