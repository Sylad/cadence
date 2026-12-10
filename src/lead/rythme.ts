// L922/t7 (L7) : la garde de rythme du quota hebdo. Au rythme pris depuis la remise à zéro, compté en heures de travail seulement, `lead tour`
// projette la date où le quota serait vide ; quand elle tombe avant la remise à zéro, une ligne ⚠ la donne avec le plafond de créneaux qui tiendrait
// jusqu'à la remise à zéro (`cadence lead plafond <n>` le pose, le tour ne pose rien). Réglage `lead.rythme: off` pour l'éteindre.
import { RafError } from '../plan/plan.js';
import { hhmm, readLeadArret, readLeadReprise } from './arret.js';
import { readLeadBlock } from './lead.js';
import { isWeeklyReading, readQuotaFile } from './quota-tour.js';

const HEURE_MS = 3_600_000;
const SEMAINE_MS = 7 * 24 * HEURE_MS;
/** Les heures de travail quand `lead.arret` n'est pas posée : 08:00–20:00. */
const TRAVAIL_DEFAUT = { debut: 8 * 60, fin: 20 * 60 };
/** En deçà, le rythme n'est pas encore lisible : aucune projection. */
const MIN_TRAVAIL_MS = 2 * HEURE_MS;

/** Clé `lead.rythme` du cadence.yaml du dossier du lead : `on` (défaut) ou `off`. */
export function readLeadRythme(parent: string): boolean {
  const found = readLeadBlock(parent, 'lead.rythme', '« on » ou « off »');
  const r = found?.block.rythme;
  if (r == null || r === 'on' || r === true) return true;
  if (r === 'off' || r === false) return false;
  throw new RafError(`${found!.file} : lead.rythme doit être « on » ou « off », pas ${JSON.stringify(r)}`);
}

interface Fenetre { debut: number; fin: number }

/** La fenêtre de travail d'une journée : de `lead.reprise` à la dernière échéance de `lead.arret` quand elle est posée, sinon 08:00–20:00. */
export function fenetreTravail(parent: string): Fenetre {
  const arrets = readLeadArret(parent);
  if (!arrets) return TRAVAIL_DEFAUT;
  const debut = readLeadReprise(parent);
  const fin = arrets.at(-1)!;
  return fin > debut ? { debut, fin } : TRAVAIL_DEFAUT;
}

/** Les intervalles de travail [début, fin[ (ms) des jours qui touchent [de, a]. */
function plages(de: number, a: number, f: Fenetre): [number, number][] {
  const out: [number, number][] = [];
  const jour = new Date(de);
  jour.setHours(0, 0, 0, 0);
  for (let d = jour.getTime(); d <= a; ) {
    const day = new Date(d);
    const debut = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, f.debut).getTime();
    const fin = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, f.fin).getTime();
    out.push([debut, fin]);
    d = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
  }
  return out;
}

/** Le temps de travail (ms) entre `de` et `a`. */
export function travailEntre(de: number, a: number, f: Fenetre): number {
  if (a <= de) return 0;
  return plages(de, a, f).reduce((s, [d, e]) => s + Math.max(0, Math.min(e, a) - Math.max(d, de)), 0);
}

/** L'instant où `duree` ms de travail se sont écoulées après `de` (au plus deux semaines plus loin), ou null. */
function apresTravail(de: number, duree: number, f: Fenetre): number | null {
  let reste = duree;
  for (const [d, e] of plages(de, de + 2 * SEMAINE_MS, f)) {
    const debut = Math.max(d, de);
    if (e <= debut) continue;
    if (e - debut >= reste) return debut + reste;
    reste -= e - debut;
  }
  return null;
}

const JOURS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const quand = (ms: number): string => {
  const d = new Date(ms);
  return `${JOURS[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')} ${hhmm(d.getHours() * 60 + d.getMinutes())}`;
};

/** Le relevé du quota : pourcentage consommé, instant du relevé, remise à zéro (ms). */
interface Releve { percent: number; at: number; reset: number }

/** Ce que la projection rend : la date du quota vide quand elle précède la remise à zéro, et le plafond qui tiendrait. */
export function projection(q: Releve, f: Fenetre, cap: number): { vide: number; plafond: number; heures: number } | null {
  const travail = travailEntre(q.reset - SEMAINE_MS, q.at, f);
  if (travail < MIN_TRAVAIL_MS || q.percent <= 0) return null;
  const rythme = q.percent / travail; // % par ms de travail
  const vide = q.percent >= 100 ? q.at : apresTravail(q.at, (100 - q.percent) / rythme, f);
  if (vide === null || vide >= q.reset) return null;
  const restant = travailEntre(q.at, q.reset, f);
  const tenable = restant > 0 ? Math.max(0, 100 - q.percent) / restant : 0;
  return { vide, plafond: Math.max(1, Math.floor(cap * (tenable / rythme))), heures: Math.round(travail / HEURE_MS) };
}

/** Le relevé hebdo de la bande encore valable à `now` (pourcentage, instant, remise à zéro), ou null : absent, illisible, périmé, d'une autre fenêtre. */
function releveQuota(env: NodeJS.ProcessEnv, now: number): Releve | null {
  const q = readQuotaFile(env.CADENCE_HOME ? env : process.env);
  if (!q || !isWeeklyReading(q)) return null; // la projection compte une semaine : seulement sur la fenêtre seven_day écrite par la bande (L1064)
  const reset = typeof q?.resetsAt === 'string' ? Date.parse(q.resetsAt) : NaN;
  if (typeof q?.percent !== 'number' || !Number.isFinite(q.percent) || !Number.isFinite(reset) || reset <= now) return null;
  return { percent: q.percent, at: typeof q.at === 'number' && q.at <= now ? q.at : now, reset };
}

/** La fenêtre de travail quand la garde est active, null sous `lead.rythme: off`, ou la ligne d'erreur d'une valeur refusée. */
function fenetreActive(parent: string): Fenetre | null | string {
  try {
    return readLeadRythme(parent) ? fenetreTravail(parent) : null;
  } catch (e) {
    const msg = (e as Error).message;
    return /lead\.rythme/.test(msg) ? `cadence.yaml · ✗ erreur : ${msg.replace(/^.*cadence\.yaml : /, '')}` : null;
  }
}

/** La ligne ⚠ du rythme dans `lead tour`, ou rien : relevé absent ou périmé, rythme illisible, projection après la remise à zéro, `lead.rythme: off`. */
export function tourRythmeLines(env: NodeJS.ProcessEnv, parent: string, now: number, cap: number): string[] {
  const f = fenetreActive(parent);
  if (typeof f === 'string') return [f];
  const q = f ? releveQuota(env, now) : null;
  const p = f && q ? projection(q, f, cap) : null;
  if (!f || !q || !p) return [];
  const creneaux = `${p.plafond} ${p.plafond > 1 ? 'créneaux' : 'créneau'} sur ${cap}`;
  return [`⚠ rythme du quota : ${Math.round(q.percent)} % en ${p.heures} h de travail (${hhmm(f.debut)}–${hhmm(f.fin)}) depuis la remise à zéro, `
    + `le quota serait vide vers ${quand(p.vide)}, avant la remise à zéro (${quand(q.reset)}) · plafond conseillé : ${creneaux} (cadence lead plafond ${p.plafond})`];
}
