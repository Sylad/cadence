// L1126 : le fil de bord. Chaque ligne est un fait daté : l'entrée d'un run dans une étape (notée par cadence run), sa fin, une question,
// un arrêt, ou une ligne d'une source déclarée. La page n'anime que les lignes nouvelles : rien ne bouge sans un événement d'ici.
import type { EtapeRun, Evenement, RunSalle } from './salle-types.js';

const FIL_MAX = 200;

/** « projet:lot », ou le projet seul pour un run sans lot. */
const cleLot = (r: Pick<RunSalle, 'projet' | 'lot'>): string => (r.lot ? `${r.projet}:${r.lot}` : r.projet);

const TYPE_ETAPE: Record<string, string> = { Maquette: 'question', Intégré: 'integration' };

/** Les événements que prouve l'état d'un run. */
function evenementsDuRun(r: RunSalle, bloqueApresMin: number): Evenement[] {
  const base = { machine: r.machine, lot: cleLot(r), run: r.id };
  const evs: Evenement[] = [{ ...base, heure: r.debut, type: 'lance', texte: r.demande || 'lancé' }];
  for (const e of r.etapes) {
    if (!e.debut || e.nom === 'Lancé' || e.source) continue;
    const type = TYPE_ETAPE[e.nom] ?? e.nom.toLowerCase();
    evs.push({ ...base, heure: e.debut, type, texte: e.nom === 'Maquette' ? 'maquette à valider' : `${e.nom.toLowerCase()} commence` });
  }
  if (r.statut === 'fini' && r.fin) evs.push({ ...base, heure: r.fin, type: r.integre ? 'integre' : 'fini', texte: r.raison });
  if (r.statut === 'attend') evs.push({ ...base, heure: r.dernier, type: 'question', texte: r.raison });
  if (r.statut === 'bloque') {
    const muet = r.raison.startsWith('sans événement');
    const heure = muet ? new Date(Date.parse(r.dernier) + bloqueApresMin * 60_000).toISOString() : (r.fin ?? r.dernier);
    evs.push({ ...base, heure, type: 'bloque', texte: r.raison });
  }
  return evs;
}

/** La place d'une étape de source dans la chaîne : avant le lancement si elle le précède, sinon après la dernière étape commencée avant elle. */
function placer(etapes: EtapeRun[], e: EtapeRun): EtapeRun[] {
  const t = Date.parse(e.debut!);
  let i = 0;
  while (i < etapes.length && etapes[i]!.debut && Date.parse(etapes[i]!.debut!) <= t) i++;
  return [...etapes.slice(0, i), e, ...etapes.slice(i)];
}

/**
 * Les étapes que déclarent les sources (type « etape », le texte nomme l'étape) entrent dans la chaîne du run de même machine et même lot,
 * à leur heure. Un run sans ligne de source garde sa chaîne : une étape « pré-lecture » n'apparaît que si une source la déclare.
 */
export function etapesDesSources(runs: RunSalle[], evs: Evenement[]): RunSalle[] {
  const decl = evs.filter((e) => e.type === 'etape' && e.texte);
  if (!decl.length) return runs;
  return runs.map((r) => {
    const miennes = decl.filter((e) => (!e.machine || e.machine === r.machine) && (e.lot === cleLot(r) || (!!r.lot && e.lot === r.lot)));
    let etapes = r.etapes;
    for (const e of miennes) if (!etapes.some((x) => x.nom === e.texte)) etapes = placer(etapes, { nom: e.texte, etat: 'fait', debut: e.heure, source: 'journal' });
    return etapes === r.etapes ? r : { ...r, etapes };
  });
}

/** Le fil : les événements des runs et ceux des sources, du plus récent au plus ancien, sans doublon. */
export function filDeBord(runs: RunSalle[], sources: Evenement[], bloqueApresMin: number): Evenement[] {
  const tous = [...runs.flatMap((r) => evenementsDuRun(r, bloqueApresMin)), ...sources.map((e) => (e.type === 'etape' ? { ...e, texte: `${e.texte} (source)` } : e))];
  const vus = new Set<string>();
  return tous
    .filter((e) => {
      const k = JSON.stringify([e.heure, e.type, e.machine, e.lot, e.texte, e.run ?? '']); // deux runs d'un même lot lancés à la même seconde restent deux
      return !vus.has(k) && !!vus.add(k);
    })
    .sort((a, b) => b.heure.localeCompare(a.heure))
    .slice(0, FIL_MAX);
}
