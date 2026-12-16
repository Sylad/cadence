// L1186 (D-70) : le compteur du jour de l'en-tête de la salle, lu par `cadence lead jour <dossier> --json` dans un processus à part — la même
// commande que la bande cadence-hud, donc les mêmes chiffres. Le compte lit le plan et Git de chaque projet (4,7 s pour 27 projets mesurés le
// 16-12) : lu dans le serveur, il figerait la page et le flux pendant ce temps.
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { toDay, type Day } from '../dates.js';
import { PACKAGE_ROOT } from '../session-claude/snapshot.js';
import type { VueSalle } from './salle-types.js';

/** Au-delà, la lecture est abandonnée et dite en échec (la ligne du jour reste, « lu à HH:MM »). */
const JOUR_DELAI_MS = 60_000;

/**
 * La ligne du compteur de `dossier` pour `jour` (RAF_TODAY : le jour de l'horloge de la salle, pas celui du processus) ; lève avec la raison
 * (code, première ligne d'erreur, sortie qui n'est pas un compteur de ce jour). `signal` arrête la lecture quand la salle s'arrête.
 */
export function lireJourParCli(dossier: string, jour: Day, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string> {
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

type LireJour = (dossier: string, jour: Day, signal: AbortSignal) => Promise<string>;
type EntreesJour = {
  dossier?: string | undefined; lire?: LireJour | undefined; env: NodeJS.ProcessEnv; maintenant: () => Date; recomposer: () => void; estFerme: () => boolean;
};

/**
 * Le compteur du jour de la salle, lu hors du serveur, une lecture à la fois. Une lecture qui échoue garde la ligne du même jour, avec son
 * erreur ; une ligne d'un autre jour que celui de l'horloge n'entre jamais dans la vue (`avec`), et une lecture finie après minuit (commencée
 * la veille) est jetée. La première lecture part tout de suite (la vue n'a pas de ligne avant qu'elle rende). `recomposer` est appelé après
 * chaque lecture gardée ; `estFerme` : la salle s'arrête, plus rien n'est écrit.
 */
export function suiviDuJour(o: EntreesJour) {
  const lire = o.lire ?? ((d: string, j: Day, signal: AbortSignal) => lireJourParCli(d, j, o.env, signal));
  let jour: VueSalle['jour'], jourMs = 0, enVol: Promise<void> | null = null;
  const arret = new AbortController();
  const garder = (r: { ligne: string } | { echec: string }, j: Day, t: Date) => {
    enVol = null;
    if (o.estFerme()) return;
    if (toDay(o.maintenant()) !== j) { jourMs = 0; return; } // minuit passé pendant la lecture : la prochaine recomposition relit le jour neuf
    jour = 'ligne' in r ? { ligne: r.ligne, jour: j, lu: t.toISOString() }
      : jour?.jour === j && jour.ligne !== null ? { ...jour, echec: r.echec } : { ligne: null, jour: j, lu: '', echec: r.echec };
    o.recomposer();
  };
  const relire = (t: Date): Promise<void> | null => {
    if (!o.dossier || o.estFerme()) return null;
    if (enVol) return enVol;
    const j = toDay(t), ecart = t.getTime() - jourMs;
    if (jour?.jour === j && ecart >= 0 && ecart < JOUR_RELU_MS) return null;
    jourMs = t.getTime();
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
