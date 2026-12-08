// L937 (D-45, piste 2) : le banc de semaine coûtait 136 à 162 $ par jour où il tournait (25 et 26-11), 5 à 6 % du quota hebdo à chaque passage.
// Le banc ciblé (L975) ne joue plus que les séquences que touche le candidat ; il les joue désormais sous un plafond de coût, 2 % du quota hebdo,
// estimé sur ce que chaque séquence a coûté à ses derniers passages. Ce qui ne tient pas sous le plafond reste au banc complet d'avant la
// publication. Et aucun banc de semaine ne part après l'arrêt du soir (un banc porte l'horodatage 2026-11-25-2147).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ordreParRouges } from './ordre.js';
import { parisJour, PUBLIE } from './verdict.js';

/** Quota hebdo estimé en dollars : le bilan d'usage du 27-11 (D-45) donne 136 à 162 $ pour 5 à 6 % du quota. */
export const QUOTA_HEBDO_USD = 2700;
/** Part du quota hebdo que s'accorde un banc de semaine (mesure de L937). */
export const PART_SEMAINE = 0.02;
/** Coût d'une séquence : médiane de ses N derniers passages mesurés (une répétition chacun). */
export const PASSAGES_COUT = 3;
/** L'arrêt du soir du lead (lead.arret « 19:30/20:00 ») : en semaine, aucun banc de semaine ne part à partir de cette heure (Paris). */
export const HEURE_ARRET = '2000';

/** Le plafond en dollars : `CADENCE_BANC_SEMAINE_USD` (nombre ≥ 0) ou 2 % du quota hebdo estimé ; un texte qui n'est pas un nombre est refusé. */
export function plafondSemaine(env: NodeJS.ProcessEnv): number | string {
  const v = env.CADENCE_BANC_SEMAINE_USD;
  if (v === undefined || v.trim() === '') return Math.round(QUOTA_HEBDO_USD * PART_SEMAINE);
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : `CADENCE_BANC_SEMAINE_USD doit être un nombre de dollars ≥ 0, pas « ${v} »`;
}

/** Refus du soir : un jour de semaine (lundi à vendredi), à partir de 20 h à Paris ; null sinon (le week-end, le banc a toute la journée, D-39). */
export function refusSoir(maintenant: Date): string | null {
  const { hhmm, sem } = parisJour(maintenant);
  if (sem === 0 || sem === 6 || hhmm < HEURE_ARRET) return null;
  return `banc de semaine refusé à ${hhmm.slice(0, 2)} h ${hhmm.slice(2)} : après l'arrêt du soir (${HEURE_ARRET.slice(0, 2)} h, L937), il tournerait dans la nuit ; relancer demain ou samedi, ou --malgre-heure`;
}

type Ligne = { type?: string; sequence?: string; run?: string; repetition?: number; candidat?: string; reference?: string };
type Etapes = Record<string, { mesure?: { cout_usd?: number } }[]>;

/** Coût des bras d'une répétition, lu dans son rapport (`rapports/<run>-<séquence>-r<k>.json`) ; null sans rapport ou sans coût. */
function coutRapport(racine: string, l: Ligne): number | null {
  const f = join(racine, 'rapports', `${l.run}-${l.sequence}-r${l.repetition ?? 1}.json`);
  if (!existsSync(f)) return null;
  try {
    const etapes = (JSON.parse(readFileSync(f, 'utf8')) as { resultat?: { etapes?: Etapes } }).resultat?.etapes ?? {};
    const cout = Object.values(etapes).flat().reduce((s, e) => s + (e.mesure?.cout_usd ?? 0), 0);
    return cout > 0 ? cout : null;
  } catch { return null; }
}

/** Les coûts mesurés d'une séquence, du plus ancien au plus récent (cadence-run contre A seulement). */
export function coutsMesures(racine: string, historique: string[], id: string): number[] {
  return historique.flatMap((t) => {
    let l: Ligne;
    try { l = JSON.parse(t) as Ligne; } catch { return []; }
    if (l?.type !== 'sequence' || l.sequence !== id || l.candidat !== PUBLIE.candidat || l.reference !== PUBLIE.reference || !l.run) return [];
    const c = coutRapport(racine, l);
    return c === null ? [] : [c];
  });
}

/** Coût estimé d'une répétition : médiane des PASSAGES_COUT derniers coûts mesurés ; null si la séquence n'a jamais été mesurée. */
export function coutEstime(couts: number[]): number | null {
  const d = couts.slice(-PASSAGES_COUT).sort((a, b) => a - b);
  return d.length ? (d[(d.length - 1) >> 1] + d[d.length >> 1]) / 2 : null;
}

export type Selection = { jouees: { id: string; cout: number }[]; laissees: { id: string; raison: string }[] };

/** Les séquences touchées, la plus souvent rouge d'abord (ordre du banc complet), gardées tant que leur somme tient sous le plafond. */
export function sousPlafond(racine: string, historique: string[], ids: string[], plafond: number): Selection {
  const s: Selection = { jouees: [], laissees: [] };
  let total = 0;
  for (const { partie: id } of ordreParRouges(historique, ids)) {
    const cout = coutEstime(coutsMesures(racine, historique, id));
    if (cout === null) s.laissees.push({ id, raison: 'coût jamais mesuré' });
    else if (total + cout > plafond) s.laissees.push({ id, raison: `~${Math.round(cout)} $, au-delà du plafond (${Math.round(total)} $ déjà pris sur ${plafond} $)` });
    else { s.jouees.push({ id, cout }); total += cout; }
  }
  return s;
}
