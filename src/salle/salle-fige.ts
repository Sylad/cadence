// L1126/t1 (revue du 10-12 21 h 42, majeur 1) : une machine distante dont l'instantané n'est plus réécrit. Un fichier d'état reste lisible quand
// la machine qui l'écrit s'arrête (portable fermé, synchro coupée) : sans cette règle, ses runs resteraient « en vol » sans fin. Au-delà de
// 5 min, l'instantané est dit figé ; et les runs d'une machine figée ou injoignable reçoivent ici la règle que leur machine n'applique plus :
// sans signe de vie depuis `bloqueApres` minutes, un run en vol est bloqué.
import type { MachineSalle, RunSalle } from './salle-types.js';

/** L'âge au-delà duquel un instantané qui ne change plus est dit figé (une machine distante est relue toutes les 10 s). */
export const FIGE_APRES_MS = 5 * 60_000;

/** Ce que la salle a vu de l'heure `lu` d'une machine : sa valeur, et quand elle a changé sous ses yeux (à son horloge à elle). */
export interface SuiviLu { lu: string; change?: number }

/** Le suivi après une lecture : une première lecture n'est pas un changement (un fichier d'hier, lu au démarrage, est figé tout de suite). */
export function suivreLu(avant: SuiviLu | undefined, lu: string, maintenant: number): SuiviLu {
  if (!avant) return { lu };
  return avant.lu === lu ? avant : { lu, change: maintenant };
}

/**
 * L'instantané est-il figé : plus de 5 min d'âge, et pas réécrit sous nos yeux depuis 5 min. La seconde condition garde une machine vivante
 * dont l'horloge retarde de plus de 5 min : son `lu` est vieux à notre horloge, mais il avance à chaque lecture.
 */
function estFigee(s: SuiviLu, maintenant: number): boolean {
  const reecrit = s.change !== undefined && maintenant - s.change <= FIGE_APRES_MS;
  return maintenant - Date.parse(s.lu) > FIGE_APRES_MS && !reecrit;
}

/**
 * Les runs d'une machine qu'on ne lit plus à jour (figée, injoignable) : un run « en vol » sans signe de vie depuis `bloqueApresMin` minutes, à
 * l'horloge de la salle, est bloqué, avec la raison et la reprise d'un run muet lu sur place (salle-etapes.ts). Les autres restent tels quels.
 */
function runsPerimes(runs: RunSalle[], maintenant: Date, bloqueApresMin: number): RunSalle[] {
  return runs.map((r): RunSalle => {
    const muet = Math.floor((maintenant.getTime() - Date.parse(r.dernier)) / 60_000);
    if (r.statut !== 'vol' || muet < bloqueApresMin) return r;
    return { ...r, statut: 'bloque', raison: `sans événement depuis ${muet} min`, reprendre: r.reprendre ?? `cadence run --reponse ${r.id} "…"`,
      etapes: r.etapes.map((e) => (e.etat === 'actif' ? { ...e, etat: 'rouge' } : e)) };
  });
}

/**
 * Une machine telle que la vue la montre à l'instant `t` (`suivi` : ce qu'on a vu de son heure `lu`, rien pour une machine locale) : figée, elle
 * porte l'heure de son instantané ; figée ou injoignable, ses runs en vol muets depuis `bloqueApres` minutes sont bloqués.
 */
export function aLInstant(lue: MachineSalle | undefined, suivi: SuiviLu | undefined, t: Date, bloqueApresMin: number): MachineSalle | undefined {
  const figee = !!lue && !lue.erreur && !!suivi && estFigee(suivi, t.getTime());
  if (!lue || (!figee && !lue.erreur)) return lue;
  return { ...lue, ...(figee ? { figeDepuis: suivi!.lu } : {}), runs: runsPerimes(lue.runs, t, bloqueApresMin) };
}
