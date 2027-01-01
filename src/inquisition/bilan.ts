// L1363 : le bilan fermé des minutes d'un lot. Chaque instant entre le premier lancement et la fin du lot est rangé dans une seule cause, lue d'un champ
// fixe (étape du run, étape de livraison, état du run qui attend) ; ce qu'aucun champ ne dit reste « non classé ». La somme des causes est le total.
import { ATTENTE, CAUSES_TRAVAIL, NON_CLASSE } from './inquisition-config.js';

export interface Troncon { debut: string; fin?: string }
export interface RunLu {
  id: string;
  etat: string;
  debut: string;
  etapes?: { nom: string; depuis: string }[];
  travail?: Troncon[];
  reponses?: { date: string; etat: string }[];
  clos?: { date?: string };
  /** Le processus du run vit encore (son verrou). */
  vivant: boolean;
  /** Dernière écriture du fichier d'état : la fin d'un run qui n'en note pas. */
  ecrit: number;
}
export interface EtapeLivraison { etape: string; debut: string; fin: string }
export interface Bilan { debut: string; fin: string; ouvert: boolean;
  /** Le dernier fait daté du lot (fin de run, clôture, livraison, revue) : un lot ouvert court jusqu'à maintenant, son dernier fait non. */
  dernierFait: string;
  minutes: number; causes: { cause: string; minutes: number }[] }

/** Priorité d'un intervalle quand plusieurs se recouvrent : un travail mesuré, une attente entre deux tours, un run dont l'étape est inconnue, l'attente d'une suite. */
const TRAVAIL = 4, ENTRE_TOURS = 3, INCONNU = 2, REPOS = 1;
interface Intervalle { de: number; a: number; cause: string; rang: number }

const ms = (iso: unknown): number => (typeof iso === 'string' ? Date.parse(iso) : NaN);
const TERMINES = new Set(['integre']);
const connue = (nom: string): string => ((CAUSES_TRAVAIL as readonly string[]).includes(nom) ? nom : NON_CLASSE);

/** L'instant où le run s'est arrêté : son étape « fin », son dernier tronçon, sinon la dernière écriture de son état (jamais après `now`). */
export function finDuRun(r: RunLu, now: number): number {
  if (r.vivant) return now;
  const notees = [r.etapes?.filter((e) => e.nom === 'fin').at(-1)?.depuis, r.travail?.at(-1)?.fin].map(ms).filter((x) => !Number.isNaN(x));
  const derniere = ms(r.etapes?.at(-1)?.depuis);
  const fin = notees.length ? Math.max(...notees) : NaN;
  // une étape commencée après la dernière fin notée : le run a repris puis s'est arrêté sans la noter
  const lue = Number.isNaN(fin) || derniere > fin ? r.ecrit : fin;
  return Math.min(now, Math.max(ms(r.debut), lue));
}

/** L'étape commencée en `de` s'arrête à la fin de son tronçon de travail ; sans tronçon, sa fin est inconnue si le run a repris ensuite. */
function finDeLEtape(r: RunLu, de: number, suivante: number): number | null {
  const troncons = (r.travail ?? []).map((t) => ({ de: ms(t.debut), a: ms(t.fin) }));
  const sien = troncons.find((t) => t.de <= de && de <= t.a);
  if (sien) return Math.min(sien.a, suivante);
  return troncons.some((t) => t.de > de && t.de <= suivante) ? null : suivante;
}

/** Ce que le run a fait, étape par étape, et ses attentes entre deux tours (l'état noté avec la réponse du lead). */
function intervallesDuRun(r: RunLu, now: number): Intervalle[] {
  const debut = ms(r.debut), fin = finDuRun(r, now);
  const out: Intervalle[] = [{ de: debut, a: fin, cause: NON_CLASSE, rang: INCONNU }];
  const etapes = (r.etapes ?? []).map((e) => ({ nom: e.nom, t: ms(e.depuis) })).filter((e) => !Number.isNaN(e.t)).sort((a, b) => a.t - b.t);
  etapes.forEach((e, i) => {
    const suivante = Math.min(etapes[i + 1]?.t ?? fin, fin);
    if (suivante <= e.t) return;
    if (e.nom !== 'fin') {
      const a = finDeLEtape(r, e.t, suivante);
      if (a !== null) out.push({ de: e.t, a, cause: connue(e.nom), rang: TRAVAIL });
      return;
    }
    const reponse = (r.reponses ?? []).find((x) => ms(x.date) >= e.t && ms(x.date) <= suivante);
    if (reponse) out.push({ de: e.t, a: suivante, cause: `${ATTENTE}:${reponse.etat}`, rang: ENTRE_TOURS });
  });
  return out;
}

/** Après la fin d'un run : l'attente de la suite, sous son dernier état. Un run « en-cours » sans processus est mort en route. */
const attenteApres = (r: RunLu, now: number): Intervalle => ({
  de: finDuRun(r, now), a: Infinity, rang: REPOS, cause: `${ATTENTE}:${r.etat === 'en-cours' ? 'mort' : r.etat}`,
});

/** Les minutes entières de chaque part, dont la somme est exactement le total arrondi (plus grands restes). */
export function repartir(parts: Map<string, number>): { minutes: number; causes: { cause: string; minutes: number }[] } {
  const lignes = [...parts].map(([cause, t]) => ({ cause, minutes: Math.floor(t / 60_000), reste: t % 60_000 }));
  const total = Math.round([...parts.values()].reduce((s, t) => s + t, 0) / 60_000);
  const manque = total - lignes.reduce((s, l) => s + l.minutes, 0);
  [...lignes].sort((a, b) => b.reste - a.reste).slice(0, manque).forEach((l) => { l.minutes++; });
  return { minutes: total, causes: lignes.map(({ cause, minutes }) => ({ cause, minutes })).filter((l) => l.minutes > 0).sort((a, b) => b.minutes - a.minutes || (a.cause < b.cause ? -1 : 1)) };
}

/**
 * Le bilan d'un lot. `ferme` : le lot est clos au plan ; `faits` : les instants connus après ses runs (revue conforme au plan). Un lot dont un run attend
 * encore une suite court jusqu'à `now` ; un lot fermé, intégré ou dont le dernier run est clos s'arrête au dernier fait daté.
 */
export function bilanDuLot(runs: RunLu[], livraisons: EtapeLivraison[], o: { now: Date; ferme: boolean; faits?: string[] }): Bilan | null {
  const now = o.now.getTime();
  const lus = runs.filter((r) => ms(r.debut) <= now).sort((a, b) => ms(a.debut) - ms(b.debut));
  if (!lus.length) return null;
  const etapes = livraisons.map((l): Intervalle => ({ de: ms(l.debut), a: Math.min(now, ms(l.fin)), cause: connue(l.etape.split(' ')[0]!), rang: TRAVAIL })).filter((i) => i.a >= i.de);
  const debut = ms(lus[0]!.debut);
  const dernier = lus.reduce((x, y) => (finDuRun(y, now) >= finDuRun(x, now) ? y : x));
  const faits = [...lus.map((r) => finDuRun(r, now)), ...lus.map((r) => ms(r.clos?.date)), ...etapes.map((e) => e.a), ...(o.faits ?? []).map(ms)].filter((x) => x <= now);
  const ouvert = lus.some((r) => r.vivant) || (!o.ferme && !dernier.clos && !TERMINES.has(dernier.etat));
  const dernierFait = Math.max(debut, ...faits), fin = ouvert ? now : dernierFait;
  const intervalles = [...lus.flatMap((r) => intervallesDuRun(r, now)), ...etapes, ...lus.filter((r) => !r.vivant).map((r) => attenteApres(r, now))];
  return { debut: new Date(debut).toISOString(), fin: new Date(fin).toISOString(), ouvert, dernierFait: new Date(dernierFait).toISOString(), ...repartir(balayer(intervalles, debut, fin)) };
}

/** Chaque instant de [debut, fin] à l'intervalle le plus prioritaire, le plus récemment commencé à égalité ; aucun : non classé. */
function balayer(intervalles: Intervalle[], debut: number, fin: number): Map<string, number> {
  const bornes = [...new Set([debut, fin, ...intervalles.flatMap((i) => [i.de, i.a])])].filter((t) => t >= debut && t <= fin).sort((a, b) => a - b);
  const parts = new Map<string, number>();
  for (let i = 1; i < bornes.length; i++) {
    const de = bornes[i - 1]!, a = bornes[i]!;
    const gagnant = intervalles.filter((x) => x.de <= de && x.a >= a).sort((x, y) => y.rang - x.rang || y.de - x.de)[0];
    const cause = gagnant?.cause ?? NON_CLASSE;
    parts.set(cause, (parts.get(cause) ?? 0) + a - de);
  }
  return parts;
}
