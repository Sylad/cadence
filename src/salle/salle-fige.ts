// L1126/t1 (revue du 10-12 21 h 42, majeur 1) : une machine distante dont l'instantané n'est plus réécrit. Un fichier d'état reste lisible quand
// la machine qui l'écrit s'arrête (portable fermé, synchro coupée) : sans cette règle, ses runs resteraient « en vol » sans fin. Au-delà de
// 5 min, l'instantané est dit figé. Les runs d'une machine figée ou injoignable ne sont jamais dits « bloqués » pour leur âge (L1126/t7) : ils
// restent ceux de sa dernière lecture, et c'est la machine qui dit qu'elle n'est plus lue.
import type { MachineSalle } from './salle-types.js';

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
 * Une machine telle que la vue la montre à l'instant `t` (`suivi` : ce qu'on a vu de son heure `lu`, rien pour une machine locale) : figée, elle
 * porte l'heure de son instantané. L1126/t8 (décision de Sylvain, 11-12) : ses runs restent ceux de sa dernière lecture, tels quels — aucun état
 * n'est déduit de leur âge, ni d'un journal ; c'est la machine qui dit qu'elle n'est plus lue (« non lue depuis HH:MM », « figée depuis HH:MM »),
 * et la page les dessine en contour, « lue à HH:MM ».
 */
export function aLInstant(lue: MachineSalle | undefined, suivi: SuiviLu | undefined, t: Date): MachineSalle | undefined {
  const figee = !!lue && !lue.erreur && !!suivi && estFigee(suivi, t.getTime());
  return lue && figee ? { ...lue, figeDepuis: suivi!.lu } : lue;
}
