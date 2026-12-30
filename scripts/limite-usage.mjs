// L1275 (ticket #101) : une session claude -p arrêtée par une limite d'usage peut finir sur un rapport du modèle (« The usage limit was reached… »), pas sur
// la ligne du CLI (« You've hit your … »). Hors de la tête du message (rapportDeLimite), ses mots ne prouvent rien : un compte rendu parle aussi bien d'une limite. Le flux stream-json porte un champ
// fixe, `rate_limit_info` des événements `rate_limit_event` : `status` (allowed, allowed_warning, rejected), `rateLimitType`, `resetsAt` (secondes),
// `isUsingOverage`. Le dernier événement dit l'état du compte quand la session finit. Vu dans les captures de Claude Code 2.1.293
// (v2/test/fixtures/flux-*.jsonl), toutes `allowed` : la forme d'un rejet n'y est pas, un type ou une heure qui ne se lit pas se dit « inconnu ».
// JavaScript sans dépendance, hors de v2/src (budget de lignes R29) : v2/src/run/quota.ts et src/lead/quota-tour.ts s'en servent.

/** Le nom d'une limite pour le journal, --liste et lead tour ; un état d'avant L700 sans limite se lit « limite hebdo ». */
export const nomLimite = (l) => ({ opus: 'limite Opus', '5h': 'limite de 5 h', mensuelle: 'limite mensuelle de dépense', inconnue: "limite d'usage (type inconnu)" })[l] ?? 'limite hebdo';

/** Le dernier message de la session (sa première ligne) et le champ fixe qui a dit la limite, pour le détail de l'état. */
export const citer = (q) => `« ${q.texte.split('\n')[0]} »${q.source ? `, lu dans ${q.source}` : ''}`;

// Une remise à zéro n'est jamais au-delà de la borne de sa limite (5 h ; 7 j pour hebdo et Opus ; 31 j pour le plafond mensuel de dépense, remis à zéro au début du mois suivant, et pour un type inconnu). Une heure passée de peu (horloge en
// avance, « Mon 9am » lu à 9:05) se lit comme maintenant : reprise après la marge (REPRISES_QUOTA_MAX de attente-quota.ts). Au-delà de la borne : pas de reprise seule.
const AVANCE_TOLEREE_MS = 15 * 60_000, RETARD_TOLERE_MS = 5 * 60_000, SEPT_J_MS = 7 * 24 * 3600_000, MOIS_MS = 31 * 24 * 3600_000;
const BORNES = {
  '5h': { ms: 5 * 3600_000, dit: "5 h d'une limite de 5 h" },
  hebdo: { ms: SEPT_J_MS, dit: "7 j d'une limite hebdo" },
  opus: { ms: SEPT_J_MS, dit: "7 j d'une limite Opus" },
  mensuelle: { ms: MOIS_MS, dit: "31 j d'une limite mensuelle de dépense" },
  inconnue: { ms: MOIS_MS, dit: "31 j de la plus longue limite d'usage" },
};

/** L'occurrence (ms, dans l'ordre) à retenir : passée de peu, maintenant ; sinon la prochaine dans la borne ; aucune, lecture rejetée avec sa raison. */
export function repriseBornee(t, occurrences, limite) {
  const borne = BORNES[limite];
  if (occurrences.some((r) => r <= t && t - r <= AVANCE_TOLEREE_MS)) return { reprise: new Date(t).toISOString() };
  const avenir = occurrences.find((r) => r > t && r - t <= borne.ms + RETARD_TOLERE_MS);
  if (avenir !== undefined) return { reprise: new Date(avenir).toISOString() };
  const heures = ((occurrences.find((r) => r > t) - t) / 3600_000).toFixed(1).replace('.', ',');
  return { reprise: null, raison: `remise à zéro lue dans ${heures} h, au-delà des ${borne.dit} : lecture rejetée` };
}

const TYPES = new Map([['five_hour', '5h'], ['seven_day', 'hebdo'], ['seven_day_opus', 'opus']]);
const objet = (l) => { try { return JSON.parse(l); } catch { return null; } };
/** Les `rate_limit_info` des événements `rate_limit_event` du flux, dans l'ordre ; le dernier, ou null sans événement. */
const limites = (stdout) => stdout.split('\n').filter((l) => l.includes('rate_limit_event')).map(objet)
  .filter((e) => e?.type === 'rate_limit_event' && e.rate_limit_info).map((e) => e.rate_limit_info);
const derniereLimite = (stdout) => limites(stdout).at(-1) ?? null;

/** L'heure de l'événement est un instant, pas une heure murale : passée, même de longtemps, la limite d'un rejet est levée et la session reprend maintenant.
 * Un avertissement n'a rien refusé : son heure passée de plus que la tolérance ne dit plus rien, pas de reprise seule. */
function repriseDe({ resetsAt, status }, limite, maintenant) {
  if (!Number.isFinite(resetsAt)) return { reprise: null, raison: "heure de remise à zéro absente de l'événement rate_limit_event" };
  const t = maintenant.getTime();
  if (status !== 'rejected' && resetsAt * 1000 < t - AVANCE_TOLEREE_MS) return { reprise: null, raison: "remise à zéro de l'événement d'avertissement déjà passée" };
  return repriseBornee(t, [Math.max(resetsAt * 1000, t)], limite);
}

/** La session s'est arrêtée là : elle a un result (sinon la cause est le signal ou le délai), sans autre erreur nommée (max_turns, statut HTTP autre que
 * 429), et n'a pas rendu son travail (rapport marqué « === FINI === », sans échec). */
const arreteeParLimite = (s) => !!s.session && (s.sousType ?? 'success') === 'success' && (s.statut ?? 429) === 429
  && (!!s.echec || !s.messages.some((m) => m.marque));

/** Le rapport du modèle du ticket #101, en tête du dernier message : il dit la limite même sans événement rejeté (revue du 30-12 ; l'heure : limiteDuFlux), sauf contre un champ
 * fixe de la session (`s`) : travail rendu, autre erreur nommée, dépassement payé. */
export const rapportDeLimite = (texte, s) => /^The usage limit was reached/i.test(texte)
  && (!s || (arreteeParLimite(s) && derniereLimite(s.stdout)?.isUsingOverage !== true));

const NOMS = { weekly: 'hebdo', opus: 'opus', 'monthly spend': 'mensuelle' };
/** La limite que dit la tête du dernier message : celle que nomme la ligne du CLI (`nom` ; « 5-hour », « 5 hours » : 5 h), « inconnue » pour le rapport
 * du modèle, sinon rien. */
export const limiteDite = (nom, texte, s) => (nom ? NOMS[nom.toLowerCase()] ?? '5h' : rapportDeLimite(texte, s) ? 'inconnue' : undefined);

/** Ce rapport est un texte libre : aucune heure n'y est lue (un « resets 10:30 » y parle d'autre chose) ; la raison va au détail, à --liste et au tour. */
export const SANS_HEURE = { reprise: null, raison: 'aucune heure de remise à zéro dans le rapport du modèle' };

/** Le quota que dit le dernier événement de limite d'une session arrêtée, ou null. Un dépassement payé (`isUsingOverage`) n'arrête rien. `dite` : la limite
 * que nomme le dernier message ; le plafond mensuel n'a pas de type d'événement (le rejet réel du 19-12 porte `seven_day`) : nommé, il fait la limite et sa borne.
 * Période de grâce (revue du 30-12, Claude Code 2.1.358) : le rapport du modèle finit la session sous un statut qui n'est pas `rejected` ; le dernier
 * avertissement (`allowed_warning`) qui porte `resetsAt` donne alors l'heure et le type. Un `allowed` ne dit aucune limite : ni heure ni type lus (relecture).
 * Sans ce rapport, un événement non rejeté ne dit aucun quota. */
export function limiteDuFlux(s, texte, maintenant, dite) {
  const tous = limites(s.stdout), dernier = tous.at(-1);
  const info = dernier?.status === 'rejected' ? dernier
    : rapportDeLimite(texte, s) ? tous.findLast((i) => i.status === 'allowed_warning' && Number.isFinite(i.resetsAt)) : null;
  if (!info || info.isUsingOverage === true || !arreteeParLimite(s)) return null;
  const limite = dite === 'mensuelle' ? dite : TYPES.get(info.rateLimitType) ?? 'inconnue';
  return { limite, ...repriseDe(info, limite, maintenant), texte, source: `l'événement rate_limit_event : ${info.status}, ${info.rateLimitType ?? 'sans type'}` };
}

/** L'événement (`fixe`) prime ; la ligne du CLI (`lu`) ne donne que ce qu'il ne dit pas : le type d'une limite, l'heure de remise à zéro. */
export function completerLimite(fixe, lu) {
  if (!fixe || !lu) return fixe ?? lu;
  const { reprise, raison } = fixe.reprise ? fixe : lu.reprise ? lu : { reprise: null, raison: fixe.raison };
  return { limite: fixe.limite === 'inconnue' ? lu.limite : fixe.limite, reprise, ...(raison ? { raison } : {}), texte: fixe.texte, source: fixe.source };
}
