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

/** Les mots d'une source qui valent une étape de la chaîne. */
const ETAPE_DE_TYPE: Record<string, string> = { revue: 'Revue', 'livré': 'En prod', livre: 'En prod' };

/** Une étape de source peut précéder le lancement de son run (le moteur choisit le lot, puis lance) : de 10 min au plus. */
const AVANCE_ETAPE_MS = 10 * 60_000;

/** La ligne de source est-elle de ce lot, sur cette machine ? */
const duLot = (e: Evenement, r: RunSalle) => (!e.machine || e.machine === r.machine) && (e.lot === cleLot(r) || (!!r.lot && e.lot === r.lot));

/**
 * Le run d'une étape de source : parmi les runs de même machine et même lot, le dernier lancé au plus tard 10 min après elle (revue L1126/t1 :
 * deux runs successifs d'un même lot n'héritent pas de la même étape ; celle de 11 h 58 reste au run de 11 h 50, pas à celui de 16 h).
 */
function runDeLEtape(runs: RunSalle[], e: Evenement): RunSalle | undefined {
  const t = Date.parse(e.heure);
  return runs.filter((r) => duLot(e, r) && Date.parse(r.debut) <= t + AVANCE_ETAPE_MS)
    .sort((a, b) => b.debut.localeCompare(a.debut) || b.id.localeCompare(a.id))[0];
}

/**
 * Les étapes que déclarent les sources (type « etape », le texte nomme l'étape) entrent dans la chaîne d'un seul run : celui de même machine et
 * même lot qu'elles suivent (runDeLEtape), à leur heure. Un run sans ligne de source garde sa chaîne : une étape « pré-lecture » n'apparaît que si
 * une source la déclare.
 */
export function etapesDesSources(runs: RunSalle[], evs: Evenement[]): RunSalle[] {
  // une ligne REVUE d'une source est l'étape « Revue » de son run, une ligne LIVRÉ son étape « En prod » (passe « maquette + spec »)
  const decl = evs.flatMap((e) => (e.type === 'etape' && e.texte ? [e] : ETAPE_DE_TYPE[e.type] ? [{ ...e, texte: ETAPE_DE_TYPE[e.type]! }] : []));
  if (!decl.length) return runs;
  const proprietaire = new Map(decl.map((e) => [e, runDeLEtape(runs, e)]));
  return runs.map((r) => {
    const miennes = decl.filter((e) => proprietaire.get(e) === r);
    let etapes = r.etapes;
    for (const e of miennes) if (!etapes.some((x) => x.nom === e.texte)) etapes = placer(etapes, { nom: e.texte, etat: 'fait', debut: e.heure, source: 'journal' });
    return etapes === r.etapes ? r : { ...r, etapes };
  });
}

/**
 * Le fil : les pannes de source en cours d'abord (revue L1126/t1 : datées de leur apparition, elles ne sortent pas du fil sous 200 événements
 * plus récents tant qu'elles durent), puis les autres événements, du plus récent au plus ancien, sans doublon, 200 au plus.
 */
export function filDeBord(runs: RunSalle[], sources: Evenement[], bloqueApresMin: number): Evenement[] {
  const tous = [...runs.flatMap((r) => evenementsDuRun(r, bloqueApresMin)), ...sources.map((e) => (e.type === 'etape' ? { ...e, texte: `${e.texte} (source)` } : e))];
  const vus = new Set<string>();
  const tries = tous
    .filter((e) => {
      const k = JSON.stringify([e.heure, e.type, e.machine, e.lot, e.texte, e.run ?? '', !!e.panne]); // deux runs d'un même lot lancés à la même seconde restent deux
      return !vus.has(k) && !!vus.add(k);
    })
    .sort((a, b) => b.heure.localeCompare(a.heure));
  return [...tries.filter((e) => e.panne), ...tries.filter((e) => !e.panne).slice(0, FIL_MAX)];
}

const memeJour = (iso: string, maintenant: Date) => new Date(iso).toDateString() === maintenant.toDateString();

/**
 * Les compteurs du jour : les runs lancés (un run et la ligne LANCÉ de son lot comptent une fois), les intégrations faites sans geste du lead
 * (run intégré par cadence run, ou ligne INTÉGRÉ… d'une source pour un lot sans run intégré), les revues (lignes REVUE, et revue notée par un run).
 */
export function compteursDuJour(runs: RunSalle[], sources: Evenement[], maintenant: Date): { lances: number; integresSeuls: number; revues: number } {
  const lignes = sources.filter((e) => !e.panne && memeJour(e.heure, maintenant));
  const lances = runs.filter((r) => memeJour(r.debut, maintenant));
  const integres = runs.filter((r) => r.statut === 'fini' && !!r.integre && !!r.fin && memeJour(r.fin, maintenant));
  const sans = (liste: RunSalle[]) => (e: Evenement) => !liste.some((r) => duLot(e, r));
  return {
    lances: lances.length + lignes.filter((e) => /^lanc[ée]$/.test(e.type)).filter(sans(lances)).length,
    integresSeuls: integres.length + lignes.filter((e) => /^int[ée]gr[ée]/.test(e.type)).filter(sans(integres)).length,
    revues: lignes.filter((e) => e.type === 'revue').length
      + runs.filter((r) => r.etapes.some((x) => x.nom === 'Revue' && !x.source && !!x.debut && memeJour(x.debut, maintenant))).length,
  };
}

/** Une livraison est-elle connue : une ligne LIVRÉ d'une source, ou une étape de run rangée « En prod » (QA après livraison). */
export const livraisonConnue = (runs: RunSalle[], sources: Evenement[]): boolean =>
  sources.some((e) => ETAPE_DE_TYPE[e.type] === 'En prod') || runs.some((r) => r.etapes.some((x) => x.nom === 'QA' || x.nom === 'En prod'));
