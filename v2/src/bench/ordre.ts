// L987 (D-53, banc rouge du 01-12 : « on perd des heures ») : le banc complet joue d'abord ce qui rougit le plus souvent. Avec l'arrêt au premier
// rouge définitif (L985), un banc qui doit rougir rougit tôt, et le lead le sait tôt.
import { PUBLIE } from './verdict.js';

/** La partie « banc court » du banc complet ; les autres parties sont les ids des séquences. */
export const COURT = 'court';
/** Passages récents lus pour chaque partie : un rouge ancien, corrigé depuis, ne doit pas garder sa partie en tête pour toujours. */
export const FENETRE_ORDRE = 10;

type Ligne = { type?: string; sequence?: string; niveau?: string; eclair_ok?: boolean; candidat?: string; reference?: string; vert?: boolean; non_mesurable?: string[] };
export type Frequence = { partie: string; rouges: number; passages: number };

/** La partie du banc complet d'une ligne d'historique : le court (avec juges, ni micro, ni mécanique, ni éclair), une séquence, ou rien. */
function partieDe(x: Ligne): string | null {
  if (x.candidat !== PUBLIE.candidat || x.reference !== PUBLIE.reference) return null;
  if (x.type === 'sequence') return x.sequence ?? null;
  return !x.niveau && x.eclair_ok === undefined ? COURT : null;
}

/** Rouges et passages des FENETRE_ORDRE dernières lignes de chaque partie ; un passage non mesurable compte rouge (il arrête aussi le banc, L985). */
export function frequences(historique: string[], parties: string[]): Frequence[] {
  const lignes: Record<string, Ligne[]> = Object.fromEntries(parties.map((p) => [p, []]));
  for (const l of historique) {
    let x: Ligne;
    try { x = JSON.parse(l) as Ligne; } catch { continue; }
    const p = x && typeof x === 'object' ? partieDe(x) : null;
    if (p !== null && lignes[p]) lignes[p].push(x);
  }
  return parties.map((partie) => {
    const recentes = lignes[partie].slice(-FENETRE_ORDRE);
    return { partie, rouges: recentes.filter((x) => !x.vert || (x.non_mesurable?.length ?? 0) > 0).length, passages: recentes.length };
  });
}

/**
 * L987 : l'ordre du banc complet, la partie qui rougit le plus souvent d'abord (taux de rouges sur ses passages récents, puis nombre de rouges) ;
 * à égalité, et pour une partie jamais jouée (taux nul), l'ordre donné est gardé (le court, puis les séquences par id).
 */
export function ordreParRouges(historique: string[], parties: string[]): Frequence[] {
  const taux = (f: Frequence) => (f.passages ? f.rouges / f.passages : 0);
  return frequences(historique, parties).map((f, i) => ({ f, i }))
    .sort((a, b) => taux(b.f) - taux(a.f) || b.f.rouges - a.f.rouges || a.i - b.i).map(({ f }) => f);
}

/** La ligne de la sortie qui dit l'ordre retenu et pourquoi. */
export const ligneOrdre = (o: Frequence[]): string =>
  `banc complet, ordre (ce qui rougit le plus souvent d'abord, ${FENETRE_ORDRE} derniers passages) : ${o.map((f) => `${f.partie === COURT ? 'court' : `séquence ${f.partie}`} ${f.rouges}/${f.passages}`).join(', ')}`;
