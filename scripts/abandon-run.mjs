// L1138, L1188, L1242 : clore un run dont la question n'a plus d'objet. `cadence run --clore` refusait tout run en attente (« il se reprend »), et la
// seule autre issue, y répondre, relançait une session : la question d'un lot fait autrement restait à l'écran sans fin. Le lead le dit donc :
// `--clore <id> --abandon "<raison>"` ; et un run en attente dont le plan dit le lot clos se clôt sans l'option, la raison posée d'office.
// La raison est gardée dans l'état (`clos.abandon`), dite par --liste et par le refus d'une réponse. JavaScript sans dépendance, comme
// scripts/environnement-run.mjs (le budget de lignes de v2/src, R29, garde la colle seule) ; sa déclaration est abandon-run.d.mts.
import { lotClosAuPlan } from './lot-du-plan.mjs';

export const USAGE_CLORE = 'usage : cadence run --clore <id> [--abandon "<raison>"]';

/** `--clore <id> [--abandon "<raison>"]`, dans l'ordre : l'id et la raison, ou null (usage) : raison vide ou absente, mot de trop. La raison tient sur
 * une ligne, sans double espace : --liste est relue par la bande du HUD, qui coupe à la première double espace (plugins/cadence-hud/hooks/machines.ts). */
export function lireClore(a) {
  const [, id, option, brute, ...trop] = a;
  if (!id || id.startsWith('-') || trop.length) return null;
  if (option === undefined) return { id };
  const abandon = (brute ?? '').replace(/\s+/g, ' ').trim();
  return option === '--abandon' && abandon ? { id, abandon } : null;
}

/** La raison d'abandon du run à clore : celle du lead, sinon, pour un run en attente dont le plan dit le lot clos, ce que dit le plan ; '' : aucune. */
const raisonAbandon = (e, vu, abandon, raf) => abandon || (vu === 'attente' && lotClosAuPlan(e.repo, e.lot, raf)) || '';

/**
 * --clore : le run se clôt-il ? `refus` : pourquoi non, ou null ; `raison` : celle de l'abandon, '' quand il se clôt comme avant. Un run qu'un processus
 * tient (`p`) ne se clôt jamais ; un run qui se reprend (`reprend`), seulement intégré à la main (`surCible`, L767) ou abandonné (L1188, L1242).
 */
export function jugerCloture(e, { vu, p, reprend, surCible, abandon, raf }) {
  const quand = `il se reprend (cadence run --reponse ${e.id} "…") ou s'attend, il ne se clôt pas`;
  if (p) return { raison: '', refus: `le run est ${vu} (processus ${p.pid}) : ${quand}` };
  const raison = surCible ? '' : raisonAbandon(e, vu, abandon, raf);
  if (!reprend || surCible || raison) return { raison, refus: null };
  return { raison, refus: `le run est ${vu} : ${quand} ; s'il n'a plus d'objet : cadence run --clore ${e.id} --abandon "<raison>"` };
}

/** La sortie de --clore, juste après « clos — » : la raison notée, ou pourquoi celle du lead ne l'est pas. */
export function ditAbandon(raison, abandon) {
  if (raison) return `abandonné : ${raison} ; `;
  return abandon ? 'raison non notée, le run est intégré ; ' : '';
}

/** --liste : l'état d'un run clos, la raison d'un run abandonné comprise. */
export function listeClos({ etat, cible, clos }) {
  const quand = `clos le ${clos.date.slice(0, 10)}`;
  const etait = [`était ${etat}`, ...(clos.restes ?? [])].join(' ; ');
  const archive = `travail archivé : cadence run --archives (${etait})`;
  if (clos.abandon) return `${quand} abandonné : ${clos.abandon}, ${archive}`;
  return clos.integre ?? !clos.force ? `integre a la main (${cible} = ${clos.cible.slice(0, 7)}), ${quand} (${etait})` : `${quand} sans intégration, ${archive}`;
}

/** --liste : le quota qu'un run attend ; null pour un autre état, et pour un run clos, qui n'attend plus rien. */
export const quotaAttendu = (e) => (!e.clos && e.etat === 'quota' && e.quota) || null;

/** Le refus d'une réponse à un run clos (--reponse, --fond compris) : un run abandonné dit sa raison et ses archives. `lancee` : la suite propre à --fond. */
export function refusReponseClos(id, clos, lancee = '') {
  const jour = clos.date.slice(0, 10);
  const quoi = clos.abandon ? `a été abandonné (--clore --abandon) le ${jour} : ${clos.abandon} ; son travail est archivé`
    : `est clos (--clore) le ${jour} : sa branche est retirée, son travail archivé`;
  const ou = clos.abandon && clos.archives?.length ? `${clos.archives.join(', ')} ; cadence run --archives` : 'cadence run --archives';
  return `cadence run : ${id} ${quoi} (${ou}), rien à reprendre${lancee} ; une suite : cadence run "<demande>"`;
}
