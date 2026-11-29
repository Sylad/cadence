// Fin de quota d'une session claude -p (D-15, L700). Doc officielle lue le 11-11 : en claude -p, elle ne se reconnaît qu'au texte du résultat,
// « You've hit your weekly limit · resets <jour heure> » (limite hebdo : tous les modèles) ou « You've hit your Opus limit » (Opus seul).
// Le résultat COMMENCE par ce texte : un compte rendu qui le cite plus loin n'est pas une fin de quota.
// L864 (issue #75) : la limite de 5 h, « You've hit your 5-hour limit · resets 1:30pm » (vécu 25-11, 3 runs mis en echec), bloque aussi tous les modèles : on attend.

export type Limite = 'hebdo' | 'opus' | '5h';
/** `raison` : pourquoi `reprise` est null quand l'heure se lit mais ne se croit pas (revue L864, M1). */
export interface Quota { limite: Limite; reprise: string | null; texte: string; raison?: string }

const MESSAGE = /^You['’]ve hit your (weekly|Opus|5[- ]?hours?) limit\b/i;
const JOURS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MOIS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// Revue L864 (M1), L952 : une remise à zéro n'est jamais au-delà de la borne de sa limite (5 h ; 7 j pour hebdo et Opus). Une heure passée de peu (horloge en
// avance, « Mon 9am » lu à 9:05) se lit comme maintenant : reprise après la marge (REPRISES_QUOTA_MAX de run.ts). Au-delà de la borne : pas de reprise seule.
const AVANCE_TOLEREE_MS = 15 * 60_000, RETARD_TOLERE_MS = 5 * 60_000, SEPT_J_MS = 7 * 24 * 3600_000;
const BORNES: Record<Limite, { ms: number; dit: string }> = { '5h': { ms: 5 * 3600_000, dit: "5 h d'une limite de 5 h" },
  hebdo: { ms: SEPT_J_MS, dit: "7 j d'une limite hebdo" }, opus: { ms: SEPT_J_MS, dit: "7 j d'une limite Opus" } };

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
  // Revue L700 r1 (D-18) : jour, mois et heure se lisent hors de la parenthèse du fuseau (America/Montevideo n'est pas un lundi, Thunder_Bay pas un jeudi).
  const quand = apres.replace(/\([^)]*\)/g, ' '), ampm = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(quand), h24 = /\b(\d{1,2}):(\d{2})\b/.exec(quand);
  if (!ampm && !h24) return { reprise: null };
  let h = Number((ampm ?? h24)![1]); const mn = Number((ampm ?? h24)![2] ?? 0);
  if (ampm) h = (h % 12) + (ampm[3].toLowerCase() === 'pm' ? 12 : 0);
  if (h > 23 || mn > 59) return { reprise: null };
  const t = maintenant.getTime(), auj = aujourdhui(t, fuseau);
  const md = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i.exec(quand);
  const js = /\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i.exec(quand);
  // Les occurrences de l'heure dite autour de maintenant (date : l'an d'avant, celui-ci, le suivant ; jour : semaine d'avant, celle-ci, la suivante ;
  // heure seule : hier, aujourd'hui, demain), dans l'ordre, puis bornée selon la limite (repriseBornee : 5 h, ou 7 j depuis L952).
  const ecart = js ? (JOURS.indexOf(js[1].toLowerCase()) - auj.js + 7) % 7 : 0, pas = js ? 7 : 1;
  const occurrences = [-1, 0, 1].map((d) => (md ? instant(auj.a + d, MOIS.indexOf(md[1].toLowerCase()), Number(md[2]), h, mn, fuseau)
    : instant(auj.a, auj.m, auj.j + ecart + d * pas, h, mn, fuseau)));
  return repriseBornee(t, occurrences, BORNES[limite]);
}

/** L'occurrence de l'heure dite à retenir : passée de peu, maintenant ; sinon la prochaine dans la borne ; aucune, lecture rejetée avec sa raison. */
function repriseBornee(t: number, occurrences: number[], borne: { ms: number; dit: string }): { reprise: string | null; raison?: string } {
  if (occurrences.some((r) => r <= t && t - r <= AVANCE_TOLEREE_MS)) return { reprise: new Date(t).toISOString() };
  const avenir = occurrences.find((r) => r > t && r - t <= borne.ms + RETARD_TOLERE_MS);
  if (avenir !== undefined) return { reprise: new Date(avenir).toISOString() };
  const prochaine = occurrences.find((r) => r > t)!;
  return { reprise: null, raison: `remise à zéro lue dans ${((prochaine - t) / 3600_000).toFixed(1).replace('.', ',')} h, au-delà des ${borne.dit} : lecture rejetée` };
}

/** Le quota que le résultat d'une session annonce, ou null quand ce n'en est pas un. */
export function reconnaitreQuota(resultat: string, maintenant: Date): Quota | null {
  const texte = resultat.trim(), m = MESSAGE.exec(texte);
  if (!m) return null;
  const nom = m[1].toLowerCase(), limite: Limite = nom === 'weekly' ? 'hebdo' : nom === 'opus' ? 'opus' : '5h';
  return { limite, ...lireReprise(texte, maintenant, limite), texte };
}

/** Le nom d'une limite pour le journal et --liste : « limite hebdo », « limite Opus », « limite de 5 h ». */
export const nomLimite = (l: Limite | undefined): string => (l === 'opus' ? 'limite Opus' : l === '5h' ? 'limite de 5 h' : 'limite hebdo');

/** Une heure locale lisible, sans dépendre de la langue de la machine : 2026-11-13 09:01. */
export function heureLocale(iso: string): string {
  const d = new Date(iso), z = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`;
}
