// Plafond de coût avant l'escalade vers Fable de cadence run (v2/src/run/escalade.ts).
// Mesuré : les runs escaladés font 26 % de la dépense pour 8 % des runs, et un seul lot a coûté 286 $ en 7 runs. Au-delà d'un coût cumulé par lot (tous ses
// runs, `cout_usd` de leurs états dans ../.cadence-run/, celui du run en cours compris), cadence run n'escalade plus : au lancement, il ne lance aucune
// session ; pendant une correction de porte rouge, il ne relance pas la session. Dans les deux cas, le run finit en `plafond-cout` et rend la main au lead,
// avec le coût cumulé et le plafond. Le plafond : `run.escalationCostCap` de cadence.yaml, lu par scripts/regeneration.mjs (40 $ par défaut, `false` : aucun).
// JavaScript sans dépendance, comme scripts/regeneration.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { optionAvec } from './fournee-run.mjs';
import { lirePlafondEscalade } from './regeneration.mjs';

/** `run.escalationCostCap` du cadence.yaml de `dossier` : dollars, ou null sans plafond ; une forme mal formée lève (le run la refuse avant son worktree). */
export function plafondDuDepot(dossier) {
  const f = join(dossier, 'cadence.yaml');
  return lirePlafondEscalade(existsSync(f) ? parse(readFileSync(f, 'utf8'))?.run : undefined, 'cadence.yaml');
}

const cout = (r) => (typeof r.cout_usd === 'number' && Number.isFinite(r.cout_usd) ? r.cout_usd : 0);
/** Le coût cumulé du lot : chaque run précédent (tous états confondus), plus `courant`, ce que le run en cours a déjà coûté. */
export const coutDuLot = (runs, courant = 0) => runs.reduce((n, r) => n + cout(r), courant);

/**
 * L'escalade `escalade` (sa raison, celle d'escalade.ts) refusée quand le coût cumulé atteint le plafond, ou null : elle a lieu comme avant. Un lot sans run
 * passé et sans coût n'est jamais bloqué (0 $ n'atteint aucun plafond, qui est plus grand que 0) ; `plafond` null ou absent : aucun plafond.
 */
export function plafondAtteint(plafond, runs, courant, escalade) {
  if (plafond == null) return null;
  const cumul = coutDuLot(runs, courant);
  if (cumul < plafond) return null;
  return { cumul_usd: Math.round(cumul * 100) / 100, plafond_usd: plafond, runs: runs.length + (courant > 0 ? 1 : 0), escalade };
}

const dollars = (n) => `${n.toFixed(2)} $`;
/** La ligne qui dit le refus : coût cumulé, plafond, escalade refusée, et ce que le lead peut faire. */
export function lignePlafond(id, lot, p) {
  const suite = p.au_lancement
    ? 'aucune session lancée. Le lead décide : relancer avec --modele opus (sans escalade) ou --modele fable (choix explicite), ou relever run.escalationCostCap'
    : `la session n'est pas relancée sur Fable. Le lead décide : cadence run --reponse ${id} "<consigne>" reprend la correction sur le modèle actuel, sans escalade`;
  return `plafond de coût du lot${lot ? ` ${lot}` : ''} atteint (L971) : ${dollars(p.cumul_usd)} cumulés sur ${p.runs} run${p.runs > 1 ? 's' : ''} ≥ ${dollars(p.plafond_usd)} `
    + `(run.escalationCostCap) : escalade vers Fable refusée (${p.escalade}) ; ${suite}`;
}
const atteint = (p) => `plafond de coût du lot atteint (${dollars(p.cumul_usd)} ≥ ${dollars(p.plafond_usd)}`;

/**
 * Le départ d'un run (escalade.ts, modeleDeDepart) une fois l'escalade décidée ou non : `escalade` sa raison, ou null. Sous le plafond, Fable ;
 * au-dessus, le modèle choisi, la raison le dit, et `plafond` ; `rendu` quand le modèle venait du défaut : le run ne lance aucune session. Un choix
 * explicite (--modele, CADENCE_RUN_MODELE) joue sans escalade.
 */
export function departAuPlafond(choisi, escalade, d, o) {
  const p = escalade ? plafondAtteint(o.plafond, o.runs, 0, escalade) : null;
  if (escalade && !p) return { modele: 'fable', raison: escalade, ...d };
  const plus = `${o.erreur ? ` ; revues non comptées : ${o.erreur}` : ''}${p ? ` ; ${atteint(p)}) : pas d'escalade vers Fable (L971)` : ''}`;
  return { ...choisi, raison: `${choisi.raison}${plus}`, ...d, ...(p ? { plafond: p, rendu: choisi.raison === 'par défaut' } : {}) };
}

/** Les champs de l'état d'un run qui viennent de son départ (v2/src/run/run.ts) ; `plafond` : run.escalationCostCap lu au lancement. */
export const champsDepart = (d, plafond) => ({
  modele_raison: d.raison,
  ...(d.correctionRevue ? { correction_revue: true } : {}),
  ...(d.correctionsAvant ? { corrections_avant: d.correctionsAvant } : {}),
  ...(d.revue ? { revue: d.revue } : {}),
  ...(d.revueUx ? { revue_ux: d.revueUx } : {}),
  plafond_escalade: plafond,
  ...(d.plafond ? { plafond: d.plafond } : {}),
});

/**
 * Ouvre la correction de porte rouge `rouge` dans l'état `e` (run.ts, ouvrirCorrection, qui le sauve). À la `passe`e passe de correction du lot
 * (`numero`, celles des runs précédents comprises), la session passe sur fable, la même session. Au-delà du plafond de coût du lot (`runs()`, les
 * runs précédents du lot, et le run en cours), la correction n'est pas ouverte, le run passe en plafond-cout et la fonction rend vrai ; une réponse du
 * lead (`parLead`) l'ouvre sans escalade, sur le modèle actuel.
 */
export function correctionAuPlafond(e, rouge, out, o) {
  const escalade = o.numero >= o.passe && e.modele !== 'fable' ? `${o.numero}e passe de correction${e.lot ? ` du lot ${e.lot}` : ''}` : null;
  const p = escalade ? plafondAtteint(e.plafond_escalade, o.runs(), e.cout_usd, escalade) : null;
  if (p && !o.parLead) {
    e.plafond = { ...p, rouge };
    e.etat = 'plafond-cout';
    e.detail = `${lignePlafond(e.id, e.lot, e.plafond)}\nporte rouge :\n${rouge}`;
    return true;
  }
  e.corrections = [...(e.corrections ?? []), { rouge }];
  if (p) out(`${escalade} : ${atteint(p)}, L971) : pas de bascule sur fable, la réponse du lead continue sur ${e.modele}`);
  else if (escalade) {
    e.modele = 'fable';
    e.modele_raison = escalade;
    out(`${escalade} : bascule sur fable`); // L938 : même session pour une réponse du lead ou un run complet, session neuve pour la correction d'un run léger
  }
  return false;
}

/**
 * Le run rendu au lancement (`depart.rendu`) : aucune session, ni worktree ni branche ; l'état `plafond-cout`, sauvé par `o.sauver` (celui de run.ts),
 * le dit au lead (--liste, perf), avec le coût cumulé et le plafond.
 */
export function renduAuLancement(r, depart, o) {
  mkdirSync(dirname(r.fichier), { recursive: true });
  const plafond = { ...depart.plafond, au_lancement: true }, detail = lignePlafond(r.id, r.lot, plafond);
  const e = o.sauver({
    ...r, branche: `cadence/run-${r.id}`, pieces: [], taille: 'fonction', mode: 'leger', acces_cluster: false, session: '', cout_usd: 0,
    etat: 'plafond-cout', detail, debut: new Date().toISOString(), modele_raison: depart.raison, plafond_escalade: plafond.plafond_usd, plafond,
  });
  o.out(`cadence run ${r.id} : plafond-cout · 0 s · 0.00 $\n${detail}`);
  return e;
}

/** La porte rouge à laquelle répond `cadence run --reponse` (une correction), ou undefined ; un run rendu au plafond dès son lancement n'a rien à reprendre. */
export function rougeARepondre(e) {
  if (e.etat === 'porte-rouge') return e.detail;
  if (e.etat !== 'plafond-cout') return undefined;
  if (e.plafond?.au_lancement) {
    throw new Error(`cadence run : ${e.id} n'a lancé aucune session (plafond de coût du lot, L971) : rien à reprendre ; `
      + `relance cadence run --lot ${e.lot}${optionAvec(e)} avec --modele opus ou --modele fable`);
  }
  return e.plafond?.rouge ?? e.detail;
}

/** --liste : un run rendu au plafond dès son lancement n'a ni branche ni worktree, son état le dit au lieu d'un « commits absents : inconnu ». */
export const listePlafond = (e) => (e.plafond?.au_lancement
  ? `${e.etat} (L971 : aucune session lancée, ni worktree ni branche ; le lot a coûté ${dollars(e.plafond.cumul_usd)}, plafond ${dollars(e.plafond.plafond_usd)})`
  : null);
