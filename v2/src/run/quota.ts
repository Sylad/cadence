// Fin de quota d'une session claude -p. Un champ fixe la dit : le dernier événement rate_limit_event du flux (L1275, scripts/limite-usage.mjs), quel que soit
// le dernier message de la session (la ligne du CLI ou un rapport du modèle ; ce rapport et un avertissement (allowed_warning) qui porte resetsAt : période de grâce, reprise à cette heure). Sans événement rejeté, le texte du résultat la dit : « You've hit your weekly
// limit · resets <jour heure> », « … Opus limit » (Opus seul), « … 5-hour limit » (issue #75), « … monthly spend limit », ou le rapport « The usage limit was
// reached… » (limiteDite). Le résultat COMMENCE par cette ligne : un compte rendu qui la cite plus loin n'est pas une fin de quota.
import { completerLimite, limiteDite, limiteDuFlux, repriseBornee, SANS_HEURE, type Limite, type Quota, type SessionLue } from '../../../scripts/limite-usage.mjs';
export { citer, nomLimite, type Quota } from '../../../scripts/limite-usage.mjs';

const MESSAGE = /^You['’]ve hit your (weekly|Opus|5[- ]?hours?|monthly spend) limit\b/i;
const JOURS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MOIS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Décalage du fuseau à l'instant `t` (ms), en ms : heure murale du fuseau moins UTC. */
function decalage(t: number, fuseau: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: fuseau, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    .formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
}
/** L'instant UTC d'une heure murale du fuseau (deux passes : le décalage change au passage d'heure d'été). */
function instant(a: number, m: number, j: number, h: number, mn: number, fuseau: string): number {
  const mur = Date.UTC(a, m, j, h, mn);
  const t = mur - decalage(mur, fuseau);
  return mur - decalage(t, fuseau);
}
/** La date du jour (année, mois, jour, jour de la semaine) dans le fuseau, à l'instant `t`. */
function aujourdhui(t: number, fuseau: string): { a: number; m: number; j: number; js: number } {
  const d = new Date(t + decalage(t, fuseau));
  return { a: d.getUTCFullYear(), m: d.getUTCMonth(), j: d.getUTCDate(), js: d.getUTCDay() };
}

/** L'heure de remise à zéro lue dans « resets … » : la prochaine occurrence après `maintenant`, ou null (avec sa raison quand l'heure se lit mais ne se croit pas). */
function lireReprise(texte: string, maintenant: Date, limite: Limite): { reprise: string | null; raison?: string } {
  const apres = /resets\s+(.+)$/im.exec(texte)?.[1];
  if (!apres) return { reprise: null };
  const fz = /\(([A-Za-z_]+(?:\/[A-Za-z_+-]+)*)\)/.exec(apres)?.[1];
  let fuseau = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (fz) try { new Intl.DateTimeFormat('en-US', { timeZone: fz }); fuseau = fz; } catch { /* fuseau inconnu : celui de la machine */ }
  // Jour, mois et heure se lisent hors de la parenthèse du fuseau (America/Montevideo n'est pas un lundi, Thunder_Bay pas un jeudi).
  const quand = apres.replace(/\([^)]*\)/g, ' '), ampm = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(quand), h24 = /\b(\d{1,2}):(\d{2})\b/.exec(quand);
  if (!ampm && !h24) return { reprise: null };
  let h = Number((ampm ?? h24)![1]); const mn = Number((ampm ?? h24)![2] ?? 0);
  if (ampm) h = (h % 12) + (ampm[3].toLowerCase() === 'pm' ? 12 : 0);
  if (h > 23 || mn > 59) return { reprise: null };
  const t = maintenant.getTime(), auj = aujourdhui(t, fuseau);
  const md = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i.exec(quand);
  const js = /\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i.exec(quand);
  // Les occurrences de l'heure dite autour de maintenant (date : l'an d'avant, celui-ci, le suivant ; jour : semaine d'avant, celle-ci, la suivante ;
  // heure seule : hier, aujourd'hui, demain), dans l'ordre, puis bornée selon la limite (repriseBornee : 5 h, 7 j ou 31 j).
  const ecart = js ? (JOURS.indexOf(js[1].toLowerCase()) - auj.js + 7) % 7 : 0, pas = js ? 7 : 1;
  const occurrences = [-1, 0, 1].map((d) => (md ? instant(auj.a + d, MOIS.indexOf(md[1].toLowerCase()), Number(md[2]), h, mn, fuseau)
    : instant(auj.a, auj.m, auj.j + ecart + d * pas, h, mn, fuseau)));
  return repriseBornee(t, occurrences, limite);
}

/** Le quota sur lequel une session s'est arrêtée, ou null : l'événement du flux (`s`), complété par la ligne du CLI, sinon cette ligne seule. */
export function reconnaitreQuota(resultat: string, maintenant: Date, s?: SessionLue): Quota | null {
  const texte = resultat.trim(), m = MESSAGE.exec(texte), limite = limiteDite(m?.[1], texte, s);
  const lu = limite ? { limite, ...(m ? lireReprise(texte, maintenant, limite) : SANS_HEURE), texte } : null; // l'heure : dans la ligne du CLI seulement
  return completerLimite(s ? limiteDuFlux(s, texte, maintenant, limite) : null, lu);
}

/** Une heure locale lisible, sans dépendre de la langue de la machine : 2026-11-13 09:01. */
export function heureLocale(iso: string): string {
  const d = new Date(iso), z = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`;
}
