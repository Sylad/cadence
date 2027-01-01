// L930 : garde de l'ordre priority:. Le 27-11, le lead a lancé maritime UXW-46 alors que codex et blue-fleet, plus haut dans priority:, avaient des lots
// tirables dans des dépôts libres : il choisissait de mémoire. Avant de lancer un run, quand le dossier parent déclare priority: dans son cadence.yaml,
// le run lit `cadence suivant` (même calcul que la ligne « prochain dans l'ordre » du tour). Si le lot rendu est dans un projet placé plus haut que
// celui du run, le lancement est refusé avec ⚠, sauf --hors-ordre. L1121 : un lot que `moteur.affinite` réserve à d'autres machines (`reserve`) ne
// compte pas, le premier lançable d'ici (`cadence suivant --tous`) décide. Le moteur de lots (CADENCE_RUN_ORDRE) a déjà tiré dans l'ordre : pas de garde.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import type { Io } from '../io.js';
import { reserveA, suivantCadence, type Suivant } from './creneau.js';

interface Lot { project: string; lot: string; title: string; dir: string; reserve?: string[] }
interface Reponse {
  next: Lot | null;
  order?: { project: string; dir: string }[];
}

/** Le cadence.yaml de `parent` déclare-t-il une liste priority: ? Illisible : non (le tour le dit). */
function declarePriorite(parent: string): boolean {
  const f = join(parent, 'cadence.yaml');
  if (!existsSync(f)) return false;
  try {
    return Array.isArray((parse(readFileSync(f, 'utf8')) as { priority?: unknown } | null)?.priority);
  } catch { return false; }
}

const reel = (d: string): string => { try { return realpathSync(d); } catch { return d; } };

/** La réponse JSON de `cadence suivant` ; levée avec sa sortie quand il a échoué. */
function lue<T>(r: ReturnType<Suivant>): T {
  if (r.code !== 0 && r.code !== 1) throw new Error(r.sortie || `code ${r.code}`);
  return JSON.parse(r.sortie) as T;
}

/**
 * La garde de l'ordre pour un run lancé dans le dépôt `repo` (racine git) : `refus` quand un projet placé plus haut dans priority: a le prochain lot
 * tirable dans un dépôt libre (le lancement s'arrête, sauf --hors-ordre) ; `ligne` à dire sans arrêter (lancement hors ordre consenti, garde non lue) ;
 * rien quand le run est dans l'ordre, ou que le dossier parent ne déclare pas priority:.
 */
function gardeOrdre(repo: string, o: { horsOrdre: boolean; suivant?: Suivant }): { refus?: string; ligne?: string } {
  const parent = dirname(repo);
  if (!declarePriorite(parent)) return {};
  const suivant: Suivant = o.suivant ?? ((p, t) => suivantCadence(p, undefined, undefined, t));
  let s: Reponse, n: Lot | null | undefined, tous = '';
  try {
    s = lue<Reponse>(suivant(parent));
    n = s.next;
    if (n?.reserve) {
      tous = '--tous ';
      n = lue<{ lots: Lot[] }>(suivant(parent, true)).lots.find((l) => !l.reserve);
    }
  } catch (x) {
    return { ligne: `garde de l'ordre (L930) non vérifiée : cadence suivant illisible (${(x as Error).message.split('\n')[0]}) — à lire : cadence suivant ${tous}${parent}` };
  }
  const ordre = (s.order ?? []).map((p) => ({ ...p, dir: reel(p.dir) }));
  const ici = ordre.findIndex((p) => p.dir === reel(repo));
  const dirDuLot = n && reel(n.dir);
  const la = ordre.findIndex((p) => p.dir === dirDuLot);
  const passe = s.next?.reserve ? { ligne: `ordre (L930) : ${s.next.project}:${s.next.lot} passé, ${reserveA(s.next.reserve)}` } : {};
  if (!n || ici < 0 || la < 0 || la >= ici) return passe;
  const constat = `⚠ hors ordre : ${n.project} est avant ${ordre[ici].project} dans priority: et a un lot tirable dans un dépôt libre — prochain dans l'ordre : ${n.project}:${n.lot} « ${n.title} »`;
  if (o.horsOrdre) return { ligne: `${constat} ; lancé quand même (--hors-ordre)` };
  return { refus: `${constat}\n  lancer celui-là (cd ${n.dir} && cadence run --lot ${n.lot} "<brief>"), ou relancer ce run avec --hors-ordre et dire pourquoi au lead` };
}

/**
 * La garde branchée au lancement de `cadence run` (arguments `a`) : le refus est levé (cadence run le dit en code 1, rien n'est créé), la ligne est dite.
 * Pas de garde dans le run qu'un --fond détache (CADENCE_RUN_JOURNAL : son lanceur l'a gardé), ni sous le moteur de lots (CADENCE_RUN_ORDRE).
 */
export function garderLancement(repo: string, a: string[], io: Io, suivant?: Suivant): void {
  if (io.env.CADENCE_RUN_JOURNAL || io.env.CADENCE_RUN_ORDRE) return;
  const g = gardeOrdre(repo, { horsOrdre: a.includes('--hors-ordre'), suivant });
  if (g.refus) throw new Error(g.refus);
  if (g.ligne) io.out(g.ligne);
}
