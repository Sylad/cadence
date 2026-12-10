// L904 (D-34) : l'heure et les échéances du soir sur la ligne des créneaux de `lead tour` et `lead release`. Le 26-11, le lead avait lu 17:23 sans en
// tenir compte : la clé `lead.arret` (« 19:30/20:00 ») pose les échéances, la ligne dit le temps restant avant chacune et prévient quand un run ne
// tient plus avant elle (la durée médiane d'un run, lue dans cadence perf).
import { type Day } from '../dates.js';
import { longDuration } from '../duree.js';
import { RafError } from '../plan/plan.js';
import { readPerf } from '../perf/perf-read.js';
import { readLeadBlock } from './lead.js';

/** Une journée en minutes : une échéance à 00:00 (règle « arrêt à minuit ») vaut la fin du jour, pas son début. */
const DAY_MINUTES = 1440;
/** La durée d'un run quand cadence perf n'en a pas de médiane (aucun run fini dans la fenêtre, dossier illisible). */
export const RUN_MINUTES_DEFAULT = 30;

const HHMM = /^(\d{1,2}):(\d{2})$/;

/** Une échéance « hh:mm » en minutes depuis minuit, dans ]0, 1440] ; 00:00 et 24:00 valent 1440 ; `null` si ce n'est pas une heure. */
export function arretMinutes(text: string): number | null {
  const m = HHMM.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 24 || (h === 24 && min !== 0)) return null;
  const total = h * 60 + min;
  return total === 0 ? DAY_MINUTES : total;
}

/**
 * Clé `lead.arret` du cadence.yaml du dossier parent : les échéances du soir, « 19:30/20:00 » (une ou plusieurs heures séparées par « / »), en minutes
 * depuis minuit, croissantes et sans doublon ; absente = `null`. Une autre valeur est refusée en nommant la clé.
 */
export function readLeadArret(parent: string): number[] | null {
  const found = readLeadBlock(parent, 'lead.arret', 'des heures « hh:mm » séparées par « / »');
  const a = found?.block.arret;
  if (a == null) return null;
  const refuse = () => new RafError(`${found!.file} : lead.arret doit être une ou plusieurs heures « hh:mm » séparées par « / » (ex. « 19:30/20:00 »), pas ${JSON.stringify(a)}`);
  if (typeof a !== 'string') throw refuse();
  const minutes = a.split('/').map(arretMinutes);
  if (minutes.length === 0 || minutes.some((m) => m === null)) throw refuse();
  return [...new Set(minutes as number[])].sort((x, y) => x - y);
}

/** L922/t2 : l'heure de reprise du matin quand `lead.reprise` n'est pas posée. */
const REPRISE_DEFAUT = 6 * 60;

/**
 * Clé `lead.reprise` du cadence.yaml du dossier du lead (L922/t2) : l'heure « hh:mm » où les lancements reprennent le matin, après la dernière
 * échéance de `lead.arret` ; absente = 06:00. Une autre valeur est refusée en nommant la clé.
 */
export function readLeadReprise(parent: string): number {
  const found = readLeadBlock(parent, 'lead.reprise', 'une heure « hh:mm »');
  const r = found?.block.reprise;
  if (r == null) return REPRISE_DEFAUT;
  const m = typeof r === 'string' ? arretMinutes(r) : null;
  if (m === null || m === DAY_MINUTES) throw new RafError(`${found!.file} : lead.reprise doit être une heure « hh:mm » (ex. « 06:00 »), pas ${JSON.stringify(r)}`);
  return m;
}

/**
 * Vrai quand `now` tombe dans la fenêtre d'arrêt : de la dernière échéance de `arrets` jusqu'à `reprise` le lendemain matin. Une dernière échéance à
 * minuit (1440) ne couvre que la nuit, de 00:00 à la reprise.
 */
export function dansArret(arrets: readonly number[], reprise: number, now: Date): boolean {
  const last = arrets.at(-1);
  if (last === undefined) return false;
  const m = now.getHours() * 60 + now.getMinutes();
  return last <= reprise ? m >= last && m < reprise : m >= last || m < reprise;
}

export const hhmm = (minutes: number): string => {
  const m = minutes % DAY_MINUTES;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/**
 * Ce que la ligne des créneaux ajoute quand `lead.arret` est posée : l'heure locale, puis chaque échéance et le temps qui reste avant elle, « ⚠ trop tard
 * pour un run de ~N min » quand il en reste moins que `runMinutes`, « passée » une fois dépassée. Les secondes ne comptent pas : à 19:29:59 il reste 1 min.
 */
export function arretSuffix(arrets: readonly number[], now: Date, runMinutes: number): string {
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const run = Math.max(1, Math.round(runMinutes));
  const parts = arrets.map((a) => {
    const left = a - nowMinutes;
    if (left <= 0) return `${hhmm(a)} passée`;
    return `${hhmm(a)} dans ${longDuration(left * 60_000)}${left < runMinutes ? ` ⚠ trop tard pour un run de ~${run} min` : ''}`;
  });
  return ` · il est ${hhmm(nowMinutes)} · ${parts.join(' · ')}`;
}

/** La durée médiane d'un run (minutes) que cadence perf lit sous `dir`, fenêtre courante ; `null` sans run fini ou quand perf ne lit pas le dossier. */
export function runMedianMinutes(dir: string, today: Day): number | null {
  try {
    const m = readPerf(dir, today, undefined, () => {}).durations.run?.current;
    return typeof m === 'number' && Number.isFinite(m) && m > 0 ? m : null;
  } catch {
    return null;
  }
}

/**
 * Le suffixe de la ligne des créneaux pour le dossier du lead `parent` : vide sans `lead.arret` ; une valeur refusée donne une ligne d'erreur du tour au
 * lieu du suffixe. La médiane de perf n'est lue que lorsque la clé est posée.
 */
export function arretSlots(
  parent: string, now: Date, today: Day, median: (dir: string, day: Day) => number | null = runMedianMinutes,
): { suffix: string; errors: string[] } {
  let arrets: number[] | null;
  try {
    arrets = readLeadArret(parent);
  } catch (e) {
    const msg = (e as Error).message;
    // un yaml illisible a déjà sa ligne en tête de tour : seule la clé refusée se dit ici
    return { suffix: '', errors: /lead\.arret/.test(msg) ? [`cadence.yaml · ✗ erreur : ${msg.replace(/^.*cadence\.yaml : /, '')}`] : [] };
  }
  if (!arrets) return { suffix: '', errors: [] };
  return { suffix: arretSuffix(arrets, now, median(parent, today) ?? RUN_MINUTES_DEFAULT), errors: [] };
}

/** La ligne des créneaux suivie de l'heure et des échéances de `lead.arret` du dossier du lead `leadDir`, puis la ligne d'erreur d'une valeur refusée. */
export function slotsWithArret(slots: string, leadDir: string, now: Date, today: Day): string[] {
  const arret = arretSlots(leadDir, now, today);
  return [slots + arret.suffix, ...arret.errors];
}
