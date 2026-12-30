// L'attente de la remise à zéro du quota par un run (D-15, L864), sortie de run.ts par L1250 (issue #95) : pendant l'attente le run reste
// inscrit au registre des créneaux (le moteur de lots compte sa place) et, l'heure venue, demande son tour avant de reprendre.
import { attendreTour, type DemandeTour } from '../../../scripts/tour-reprise.mjs';
import { inscrireCreneau, occupantVivant, roleVerrou } from '../verrou.js';
import { heureLocale, nomLimite, type Quota } from './quota.js';

/** Le run reprend une minute après l'heure de remise à zéro annoncée, relit son état au plus tard toutes les 10 min (une reprise par --reponse arrête
 * l'attente) et ne reprend seul que 5 fois : un quota qui bute encore après la reprise est un autre problème, la sixième est pour le lead. */
const MARGE_REPRISE_MS = 60_000, TRANCHE_ATTENTE_MS = 10 * 60_000, REPRISES_QUOTA_MAX = 5;

/** Ce que l'attente lit et écrit d'un run. */
interface EtatEnQuota { id: string; repo: string; depot?: string; fichier: string; etat: string; session: string; quota?: Quota }
/** `maintenant` et `attendre` : l'horloge et l'attente, simulées par les tests (`attendre: null` : pas d'attente) ; `tour` : le tour de reprise. */
export interface OptsAttente { out: (l: string) => void; maintenant?: () => Date; attendre?: ((ms: number) => void) | null; tour?: DemandeTour }
/** Ce que run.ts prête : lire et écrire l'état, le verrou du run, dormir, et reprendre la session (le run tenu, sa porte, son intégration). */
interface Gestes<E> {
  lire: (fichier: string) => E;
  sauver: (e: E) => void;
  verrou: (fichier: string) => string;
  dormir: (ms: number) => void;
  reprendre: (e: E) => E;
}

/** Le run va-t-il attendre seul la remise à zéro ? Il reste alors inscrit (sa place au moteur de lots) ; sinon l'inscription s'en va à la fin de sa session. */
export const attendraQuota = (e: { etat: string; quota?: Quota }, o: { attendre?: unknown }): boolean =>
  o.attendre !== null && e.etat === 'quota' && !!e.quota?.reprise;

/** Une attente : l'heure dite (plus la marge), puis le tour de reprise. Rend faux quand l'attente n'est plus celle de ce processus (repris ailleurs). */
function attendreSonTour<E extends EtatEnQuota>(e: E, reprise: string, o: OptsAttente, g: Gestes<E>): boolean {
  const maintenant = o.maintenant ?? (() => new Date()), attendre = o.attendre ?? g.dormir;
  const attendu = (): boolean => {
    const x = g.lire(e.fichier);
    return x.etat === 'quota' && x.quota?.reprise === reprise && occupantVivant(g.verrou(e.fichier))?.pid === process.pid;
  };
  for (let reste: number; (reste = Date.parse(reprise) + MARGE_REPRISE_MS - maintenant().getTime()) > 0;) {
    attendre(Math.min(reste, TRANCHE_ATTENTE_MS));
    if (!attendu()) return false;
  }
  // L1250 : pas plus de reprises que de places (cadence moteur reprise) ; l'état reste quota d'ici là
  return attendreTour(e.id, e.depot ?? e.repo, { out: o.out, attendre, attendu, tour: o.tour });
}

/** Un run en quota attend l'heure de remise à zéro, puis reprend la même session dans le même worktree. Pendant l'attente, la branche est rendue (fin()
 * est passé) : le lead travaille ; le verrou reste à ce processus (rôle « attente ») : un --reponse est refusé. Relue à chaque tranche, un état changé
 * à la main (plus en quota, autre heure) ou un verrou qui n'est plus le sien arrête cette attente. */
export function attendreQuota<E extends EtatEnQuota>(e: E, o: OptsAttente, g: Gestes<E>): E {
  if (o.attendre === null) return e;
  for (let n = 0; e.etat === 'quota' && e.quota?.reprise && n < REPRISES_QUOTA_MAX; n++) {
    roleVerrou(g.verrou(e.fichier), 'attente');
    // l'attente se lit au journal
    o.out(`cadence run ${e.id} : ${nomLimite(e.quota.limite)} : attente de la remise à zéro, reprise seule de la session ${e.session} après ${heureLocale(e.quota.reprise)}`);
    if (!attendreSonTour(e, e.quota.reprise, o, g)) {
      o.out(`cadence run ${e.id} : repris ailleurs pendant l'attente du quota, cette attente s'arrête`);
      return g.lire(e.fichier);
    }
    o.out(`cadence run ${e.id} : quota revenu : reprise de la session ${e.session}`);
    e.etat = 'en-cours';
    delete e.quota;
    g.sauver(e);
    roleVerrou(g.verrou(e.fichier), 'session');
    e = g.reprendre(e);
  }
  if (attendraQuota(e, o)) inscrireCreneau(e)(); // plus de reprise seule (REPRISES_QUOTA_MAX) : personne n'attend, l'inscription s'en va
  return e;
}
