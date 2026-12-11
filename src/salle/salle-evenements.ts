// L1126 : le fil de bord. Chaque ligne est un fait daté : l'entrée d'un run dans une étape (notée par cadence run), sa fin, une question,
// un arrêt, ou une ligne d'une source déclarée. La page n'anime que les lignes nouvelles : rien ne bouge sans un événement d'ici.
import type { EtapeRun, Evenement, RunSalle } from './salle-types.js';

const FIL_MAX = 200;

const estLance = (e: Evenement) => /^lanc[ée]$/.test(e.type);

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

/** Une ligne LANCÉ ou une étape déclarée peut précéder le lancement de son run (le moteur choisit le lot, puis lance) : de 10 min au plus. */
const AVANCE_ETAPE_MS = 10 * 60_000;
const precedeSonRun = (e: Evenement) => /^lanc[ée]$/.test(e.type) || e.type === 'etape';

/** La ligne de source est-elle de ce lot, sur cette machine ? */
const duLot = (e: Evenement, r: RunSalle) => (!e.machine || e.machine === r.machine) && (e.lot === cleLot(r) || (!!r.lot && e.lot === r.lot));

/**
 * Le run d'une ligne de source : parmi les runs de même machine et même lot, le dernier lancé avant elle (revue L1126/t1 : deux runs successifs
 * d'un même lot n'héritent pas de la même étape). Seules une ligne LANCÉ et une étape déclarée peuvent précéder leur run de 10 min ; une REVUE,
 * un LIVRÉ suivent toujours le leur (revue du 10-12 23 h 42 : une REVUE de A à 11 h 58 reste à A quand B est lancé à 12 h 03). Même règle que
 * runDeLaLigne de la page (templates/salle/bord.mjs).
 */
function runDeLEtape(runs: RunSalle[], e: Evenement): RunSalle | undefined {
  const t = Date.parse(e.heure) + (precedeSonRun(e) ? AVANCE_ETAPE_MS : 0);
  return runs.filter((r) => duLot(e, r) && Date.parse(r.debut) <= t)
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
  // un run vu par le moteur seulement ne prouve rien de plus que les lignes du moteur (spec v3, R2)
  const tous = [...runs.filter((r) => !r.moteur).flatMap((r) => evenementsDuRun(r, bloqueApresMin)),
    ...sources.map((e) => (e.type === 'etape' ? { ...e, texte: `${e.texte} (source)` } : e))];
  const vus = new Set<string>();
  const tries = tous
    .filter((e) => {
      const k = JSON.stringify([e.heure, e.type, e.machine, e.lot, e.texte, e.run ?? '', !!e.panne]); // deux runs d'un même lot lancés à la même seconde restent deux
      return !vus.has(k) && !!vus.add(k);
    })
    .sort((a, b) => b.heure.localeCompare(a.heure));
  return [...tries.filter((e) => e.panne), ...tries.filter((e) => !e.panne).slice(0, FIL_MAX)];
}

const memeJour = (iso: string, maintenant: Date) => new Date(iso).toDateString() === new Date(maintenant).toDateString();

/** La clé d'une ligne de source, sans sa machine ni sa source : la même ligne d'un journal lue ici et par une machine distante est une ligne. */
const cleLigne = (e: Evenement) => JSON.stringify([e.heure, e.type, e.lot, e.texte]);

/**
 * Les lignes des sources, chacune une fois (revue du 10-12 23 h 45 : un journal partagé, lu ici et exporté par `cadence salle --etat` de deux
 * autres machines, comptait chaque ligne trois fois). La première lue reste (les sources locales passent avant les distantes) ; une panne reste.
 */
export function dedoublonner(sources: Evenement[]): Evenement[] {
  const vues = new Set<string>();
  return sources.filter((e) => e.panne || (!vues.has(cleLigne(e)) && !!vues.add(cleLigne(e))));
}

/** Un run, une fois : le même run vu par deux machines (un dossier partagé) garde son id, son projet, son lot et son lancement. */
const cleRun = (r: RunSalle) => JSON.stringify([r.id, r.projet, r.lot ?? '', r.debut]);
const uniques = (runs: RunSalle[]) => [...new Map(runs.map((r) => [cleRun(r), r])).values()];
/** Pour compter : la ligne est-elle du lot de ce run, sur quelque machine que ce soit (le nom de machine d'un journal n'est pas toujours celui de la config). */
const memeLot = (e: Evenement, r: RunSalle) => e.lot === cleLot(r) || (!!r.lot && e.lot === r.lot);

/**
 * Les compteurs du jour, minuit local (revue du 10-12 23 h 45) : chaque run une fois, même vu par plusieurs machines ; chaque ligne une fois, même
 * lue dans plusieurs sources ; rien d'hier.
 * - Lancés (revue de L1126/t3, majeur 2) : chaque ligne LANCÉ du jour, plus chaque run lu lancé aujourd'hui qu'aucune d'elles ne nomme (même lot,
 *   à 10 min près, une ligne pour un run). Un run tiré du journal du moteur n'est que sa ligne : le compte ne change pas selon que sa machine est
 *   lue ou non, et un lot lancé deux fois compte deux.
 * - Intégrés seuls : les runs intégrés aujourd'hui, plus les lignes INTÉGRÉ… d'un lot sans run intégré aujourd'hui.
 * - Revues : les lignes REVUE, plus la revue notée par un run quand aucune ligne REVUE de son lot n'est du jour.
 */
export function compteursDuJour(runs: RunSalle[], sources: Evenement[], maintenant: Date): { lances: number; integresSeuls: number; revues: number } {
  const lignes = dedoublonner(sources).filter((e) => !e.panne && memeJour(e.heure, maintenant)), tous = uniques(runs.filter((r) => !r.moteur));
  const lances = tous.filter((r) => memeJour(r.debut, maintenant));
  const lancees = lignes.filter(estLance), prises = new Set<Evenement>();
  const sansLigne = lances.filter((r) => {
    const l = lancees.find((e) => !prises.has(e) && memeLot(e, r) && Math.abs(Date.parse(e.heure) - Date.parse(r.debut)) <= AVANCE_ETAPE_MS);
    if (!l) return true;
    prises.add(l);
    return false;
  });
  const integres = tous.filter((r) => r.statut === 'fini' && !!r.integre && !!r.fin && memeJour(r.fin, maintenant));
  const sans = (liste: RunSalle[]) => (e: Evenement) => !liste.some((r) => memeLot(e, r));
  const revues = lignes.filter((e) => e.type === 'revue');
  return {
    lances: lancees.length + sansLigne.length,
    integresSeuls: integres.length + lignes.filter((e) => /^int[ée]gr[ée]/.test(e.type)).filter(sans(integres)).length,
    revues: revues.length + tous.filter((r) => r.etapes.some((x) => x.nom === 'Revue' && !x.source && !!x.debut && memeJour(x.debut, maintenant))
      && !revues.some((e) => memeLot(e, r))).length,
  };
}

/** Une livraison est-elle connue : une ligne LIVRÉ d'une source, ou une étape de run rangée « En prod » (QA après livraison). */
export const livraisonConnue = (runs: RunSalle[], sources: Evenement[]): boolean =>
  sources.some((e) => ETAPE_DE_TYPE[e.type] === 'En prod') || runs.some((r) => r.etapes.some((x) => x.nom === 'QA' || x.nom === 'En prod'));

/**
 * Le nom d'un projet tel que la salle le connaît (spec v3, R1) : un projet du dossier tel quel, un dossier de travail (worktree) par le projet
 * dont il est le worktree (`worktrees`, lu dans git : salle-projets.ts), tout autre nom tel quel. Revue de L1126/t3 (majeur 1) : jamais par
 * préfixe — « atlas-web-admin » (un dépôt d'une autre machine) n'est pas « atlas-web », ni « status-page » « status ».
 */
export function projetConnu(nom: string, connus: readonly string[], worktrees: ReadonlyMap<string, string> = new Map()): string {
  return connus.includes(nom) ? nom : worktrees.get(nom) ?? nom;
}

/** « cadence-L1126_t1:L1126/t2 » → « cadence:L1126/t2 » quand « cadence-L1126_t1 » est un worktree de cadence : le projet d'une ligne de source (R1). */
export function lotConnu(lot: string, connus: readonly string[], worktrees: ReadonlyMap<string, string> = new Map()): string {
  const i = lot.indexOf(':');
  return i <= 0 ? lot : `${projetConnu(lot.slice(0, i), connus, worktrees)}${lot.slice(i)}`;
}

/**
 * Les runs d'une machine qu'on ne lit pas, connus par le journal du moteur (spec v3, R2) : pour chaque lot, la dernière ligne qui nomme cette
 * machine ; si c'est un `LANCÉ`, le run vole encore (toute autre ligne de la machine sur ce lot — FINI, A_REVOIR, VIDE, RELANCE, ARRÊT… — l'a fini).
 * Un run déjà lu (même lot, lancé à 10 min près) n'est pas ajouté deux fois. Posé en Session (colonne Code), son détail n'est pas lu.
 *
 * Revue de L1126/t3 (majeur 3) : il suit la borne d'un run lu. Son dernier signe de vie est la dernière ligne de son journal (le moteur qui l'a
 * lancé écrit encore, sans l'avoir fini) ; muet depuis `bloqueApresMin` minutes à `maintenant` — moteur arrêté ou tué sans ligne FINI —, il est
 * bloqué : figé, hors de « runs en vol », replié 24 h plus tard comme un run lu.
 */
export function runsDuMoteur(machine: string, lignes: Evenement[], lus: RunSalle[], maintenant: Date, bloqueApresMin: number): RunSalle[] {
  const derniere = new Map<string, Evenement>();
  const siennes = lignes.filter((x) => !x.panne && x.machine === machine && x.lot.includes(':'));
  for (const e of siennes.sort((a, b) => a.heure.localeCompare(b.heure))) derniere.set(e.lot, e);
  const deja = (e: Evenement) => lus.some((r) => cleLot(r) === e.lot && Math.abs(Date.parse(r.debut) - Date.parse(e.heure)) <= AVANCE_ETAPE_MS);
  /** La dernière ligne de la source d'une ligne LANCÉ (toutes machines) : le dernier signe de vie du moteur qui l'a écrite. */
  const vieDe = (e: Evenement) => lignes.filter((x) => !x.panne && x.source === e.source)
    .reduce((m, x) => (x.heure > m ? x.heure : m), e.heure);
  return [...derniere.values()].filter((e) => estLance(e) && !deja(e)).map((e): RunSalle => {
    const i = e.lot.indexOf(':'), dernier = vieDe(e), muet = Math.floor((maintenant.getTime() - Date.parse(dernier)) / 60_000), bloque = muet >= bloqueApresMin;
    return { id: `moteur ${e.heure} ${e.lot}`, projet: e.lot.slice(0, i), lot: e.lot.slice(i + 1), demande: '', machine, statut: bloque ? 'bloque' : 'vol',
      raison: bloque ? `sans événement depuis ${muet} min` : '', etape: 'Session',
      etapes: [{ nom: 'Lancé', etat: 'fait', debut: e.heure, source: 'journal' }, { nom: 'Session', etat: bloque ? 'rouge' : 'actif', debut: e.heure, source: 'journal' }],
      debut: e.heure, dernier, moteur: true };
  });
}

/**
 * Une pré-lecture est-elle connue (spec v3, case « IA locale ») : une source déclarée « pré-lecture », ou une ligne qui nomme le fichier d'une
 * pré-lecture (« FINI … (pré-lecture <outil> : <dossier>/diff-….md) »).
 */
export const prelectureConnue = (lignes: Evenement[]): boolean => lignes.some((e) => !e.panne && /pr[ée]-?lecture[^:()]*:\s*\S/i.test(e.texte));
