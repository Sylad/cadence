// L1126 : le fil de bord. Chaque ligne est un fait daté : l'entrée d'un run dans une étape (notée par cadence run), sa fin, une question,
// un arrêt, ou une ligne d'une source déclarée. La page n'anime que les lignes nouvelles : rien ne bouge sans un événement d'ici.
import { PORTE_MUETTE, projetDuDossier } from './salle-etapes.js';
import type { EtapeRun, Evenement, RunSalle } from './salle-types.js';

const FIL_MAX = 200;

const MOTS_MAX = 1000;
/** L1347 : ce qui se tire du type d'une ligne, gardé par type : un journal de 100 000 lignes n'en a qu'une trentaine. */
export function parType<T>(calcul: (type: string) => T): (type: string) => T {
  const gardes = new Map<string, { v: T }>();
  return (type) => {
    const avant = gardes.get(type);
    if (avant) return avant.v;
    const v = calcul(type);
    if (gardes.size >= MOTS_MAX) gardes.clear(); // un journal mal formé ne fait pas grossir la mémoire
    gardes.set(type, { v });
    return v;
  };
}

/** L1298 : le mot d'une ligne sans son suffixe « -auto » (« INTÉGRÉ-AUTO », « LIVRÉ-AUTO » : le même fait, sans geste du lead). */
export const motDe = parType((type) => type.replace(/-auto$/, ''));
/** Un type est jugé une fois, pas à chacune de ses lignes. */
const parMot = (mot: RegExp) => { const juge = parType((type) => mot.test(motDe(type))); return (e: Evenement): boolean => juge(e.type); };
export const estLance = parMot(/^lanc[ée]$/);
export const estRevue = (e: Evenement) => motDe(e.type) === 'revue';
export const estLivraison = parMot(/^livr[ée]$/);
/** L1298 : la seule définition d'une ligne d'intégration (en-tête et chiffres) ; « INTÉGRÉ-ÉCHEC » et « INTÉGRATION » n'en sont pas. */
export const estIntegration = parMot(/^int[ée]gr[ée]e?s?$/);

/** L1347 : une valeur tirée d'une ligne ou d'un tableau de lignes, gardée tant que le même objet revient (il n'est jamais modifié sur place). */
export function parObjet<K extends object, T>(calcul: (k: K) => T): (k: K) => T {
  const gardees = new WeakMap<K, { v: T }>();
  return (k) => {
    const avant = gardees.get(k);
    if (avant) return avant.v;
    const v = calcul(k);
    gardees.set(k, { v });
    return v;
  };
}
export const parLigne = <T>(calcul: (e: Evenement) => T) => parObjet(calcul);
export const parTableau = <T>(calcul: (evs: readonly Evenement[]) => T) => parObjet(calcul);

/** L1382 : un tableau de lignes qui en prolonge un autre (un journal qui grandit), et de quoi. Un seul pas est retenu : la mémoire ne grossit pas avec lui. */
interface Ajout<L> { avant: readonly L[]; neuves: readonly L[] }
const ajouts = new WeakMap<readonly unknown[], Ajout<unknown>>();
export const ajoutDe = <L>(lignes: readonly L[]): Ajout<L> | undefined => ajouts.get(lignes) as Ajout<L> | undefined;
export function prolonger<L>(avant: readonly L[], neuves: readonly L[]): L[] {
  const lignes = avant.concat(neuves);
  ajouts.delete(avant);
  ajouts.set(lignes, { avant, neuves });
  return lignes;
}

/** Un total de lignes, avancé par `pas` : d'un tableau qui en prolonge un autre, le total de celui-là reprend aux lignes neuves (il n'est donc plus à lire). */
export function parPas<L, S>(vide: () => S, pas: (total: S, l: L) => void): (lignes: readonly L[]) => S {
  const gardes = new WeakMap<readonly L[], S>();
  return (lignes) => {
    const deja = gardes.get(lignes);
    if (deja) return deja;
    const ajout = ajoutDe(lignes), avant = ajout && gardes.get(ajout.avant), total = avant ?? vide();
    for (const l of avant ? ajout.neuves : lignes) pas(total, l);
    if (avant) gardes.delete(ajout.avant);
    gardes.set(lignes, total);
    return total;
  };
}

/** Une valeur tirée d'un tableau de lignes ; d'un tableau qui en prolonge un autre, tirée de la valeur de celui-là et des lignes neuves. */
export function parAjout<T>(calcul: (evs: readonly Evenement[]) => T, suite: (avant: T, neuves: readonly Evenement[]) => T): (evs: readonly Evenement[]) => T {
  const gardees = new WeakMap<readonly Evenement[], { v: T }>();
  return (evs) => {
    const deja = gardees.get(evs);
    if (deja) return deja.v;
    const ajout = ajoutDe(evs), avant = ajout && gardees.get(ajout.avant), v = avant ? suite(avant.v, ajout.neuves) : calcul(evs);
    gardees.set(evs, { v });
    return v;
  };
}

/** Les lignes retenues par `garder` et écrites depuis moins de `duree` ; l'heure qui avance ne fait relire que les retenues. Une heure qui recule relit tout. */
export function recentesDe(duree: number, garder: (e: Evenement) => boolean): (evs: readonly Evenement[], maintenant: Date) => readonly Evenement[] {
  const gardees = new WeakMap<readonly Evenement[], { t: number; evs: readonly Evenement[] }>();
  return (evs, maintenant) => {
    const t = maintenant.getTime(), ajout = ajoutDe(evs), deja = gardees.get(evs), avant = ajout && gardees.get(ajout.avant);
    let parmi = evs;
    if (deja && t >= deja.t) parmi = deja.evs;
    else if (avant && t >= avant.t) parmi = avant.evs.concat(ajout.neuves);
    const retenues = parmi.filter((e) => garder(e) && t - instantDe(e) <= duree);
    gardees.set(evs, { t, evs: retenues });
    return retenues;
  };
}

/** L'instant d'une ligne, en millisecondes. */
export const instantDe = parLigne((e) => Date.parse(e.heure));

/** « projet:lot », ou le projet seul pour un run sans lot. */
const cleLot = (r: Pick<RunSalle, 'projet' | 'lot'>): string => (r.lot ? `${r.projet}:${r.lot}` : r.projet);

const TYPE_ETAPE: Record<string, string> = { Maquette: 'question', Intégré: 'integration' };

/**
 * L'heure où un run est devenu bloqué : un run muet l'est au seuil de son silence après son dernier signe de vie — `bloqueApresMin`, ou dans sa
 * porte le délai de ses commandes que sa raison dit (L1208) ; un autre, à sa fin ou à son dernier signe de vie.
 */
function heureDuBlocage(r: RunSalle, bloqueApresMin: number): string {
  const porte = r.raison.startsWith(PORTE_MUETTE) ? Number(/délai de ses commandes : (\d+) min/.exec(r.raison)?.[1]) : NaN;
  const seuil = Number.isFinite(porte) ? porte : r.raison.startsWith('sans événement') ? bloqueApresMin : null;
  return seuil !== null ? new Date(Date.parse(r.dernier) + seuil * 60_000).toISOString() : (r.fin ?? r.dernier);
}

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
    evs.push({ ...base, heure: heureDuBlocage(r, bloqueApresMin), type: 'bloque', texte: r.raison });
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

// une ligne REVUE d'une source est l'étape « Revue » de son run, une ligne LIVRÉ son étape « En prod » (passe « maquette + spec »)
// revue du 11-12 20 h 14 : une ligne d'heure seule (jour pas sûr) ne s'accroche à aucun run
const etapesDeclarees = parTableau((evs) => evs.filter((e) => !e.heureSeule)
  .flatMap((e) => (e.type === 'etape' && e.texte ? [e] : ETAPE_DE_TYPE[motDe(e.type)] ? [{ ...e, texte: ETAPE_DE_TYPE[motDe(e.type)]! }] : [])));

/**
 * Les étapes que déclarent les sources (type « etape », le texte nomme l'étape) entrent dans la chaîne d'un seul run : celui de même machine et
 * même lot qu'elles suivent (runDeLEtape), à leur heure. Un run sans ligne de source garde sa chaîne : une étape « pré-lecture » n'apparaît que si
 * une source la déclare.
 */
export function etapesDesSources(runs: RunSalle[], evs: Evenement[]): RunSalle[] {
  const decl = etapesDeclarees(evs);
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
 * plus récents tant qu'elles durent), puis les autres événements, du plus récent au plus ancien, sans doublon, 200 au plus (`max` : `cadence
 * salle --etat` les exporte tous, L1126/t6).
 */
export function filDeBord(runs: RunSalle[], sources: Evenement[], bloqueApresMin: number, max = FIL_MAX): Evenement[] {
  // revue du 11-12 18 h 07 (majeur 1) : « (source) » se dit une fois — une ligne qui le porte déjà ne le reçoit pas une seconde fois
  return trier([...runs.flatMap((r) => evenementsDuRun(r, bloqueApresMin)), ...(max === FIL_MAX ? sourcesDuFil(sources) : avecSuffixe(sources))], max);
}

/** Ce que le fil ajoute au texte d'une étape déclarée par une source, à l'affichage seulement. */
const SUFFIXE_SOURCE = ' (source)';

const avecSuffixe = (sources: readonly Evenement[]): Evenement[] =>
  sources.map((e) => (e.type === 'etape' && !e.texte.endsWith(SUFFIXE_SOURCE) ? { ...e, texte: `${e.texte}${SUFFIXE_SOURCE}` } : e));
/** L1347 : les seules lignes des sources qui peuvent entrer dans le fil, quoi que disent les runs : ses 200 plus récentes. */
const sourcesDuFil = parTableau((sources) => trier(avecSuffixe(sources), FIL_MAX));

/** Pannes d'abord, puis du plus récent au plus ancien, sans doublon, `max` au plus. */
function trier(tous: Evenement[], max: number): Evenement[] {
  const vus = new Set<string>();
  const tries = tous
    .filter((e) => {
      const k = JSON.stringify([e.heure, e.type, e.machine, e.lot, e.texte, e.run ?? '', !!e.panne, e.fois ?? 1]); // deux runs d'un même lot lancés à la même seconde restent deux
      return !vus.has(k) && !!vus.add(k);
    })
    .sort((a, b) => b.heure.localeCompare(a.heure));
  return [...tries.filter((e) => e.panne), ...tries.filter((e) => !e.panne).slice(0, max)];
}

/**
 * Les lignes des sources telles qu'elles sont écrites, toutes, rangées comme le fil : ce qu'exporte `cadence salle --etat` (revue du 11-12
 * 18 h 07, majeur 1). La salle qui lit cette machine y retrouve la ligne brute : même clé (`cleLigne`) que la même ligne lue chez elle, même
 * nom d'étape (« Pré-lecture », jamais « Pré-lecture (source) ») ; c'est son fil qui ajoute « (source) », une fois.
 */
export const lignesBrutes = (sources: Evenement[]): Evenement[] => trier(sources, Infinity);

/**
 * Une ligne exportée par une machine dont cadence date d'avant ce correctif : son étape porte « (source) », une ou plusieurs fois ; elle
 * redevient la ligne brute (même clé, même étape que la ligne lue ici).
 */
export function ligneBrute(e: Evenement): Evenement {
  if (e.type !== 'etape' || typeof e.texte !== 'string') return e;
  let texte = e.texte;
  while (texte.endsWith(SUFFIXE_SOURCE)) texte = texte.slice(0, -SUFFIXE_SOURCE.length);
  return texte === e.texte ? e : { ...e, texte };
}

/** L1214 : le jour local de `maintenant` en bornes [minuit, minuit suivant[ — comparer deux nombres, pas deux dates en texte, à chaque ligne du journal. */
function jourLocal(maintenant: Date): (iso: string) => boolean {
  const debut = new Date(maintenant), fin = new Date(maintenant);
  debut.setHours(0, 0, 0, 0);
  fin.setDate(fin.getDate() + 1);
  fin.setHours(0, 0, 0, 0);
  return (iso) => { const t = Date.parse(iso); return t >= debut.getTime() && t < fin.getTime(); };
}

/**
 * La clé d'une ligne de source, sans sa source : la même ligne d'un journal lue ici et par une machine distante est une ligne. La machine en
 * fait partie (L1126/t7, revue de t6, mineur 3) : c'est celle que la ligne écrit (spec v3, R3), la même d'où qu'on la lise, et deux `LANCÉ` du
 * même lot à la même minute sur deux machines sont deux lancements. Son rang dans son fichier aussi (`fois`, L1126/t4, revue de t9) : deux vrais
 * `LANCÉ` du même lot, même machine, même minute, même texte sont deux lignes du journal, donc deux lancements ; chaque lecteur du fichier leur
 * donne les mêmes rangs, et la n-ième d'un lecteur est la n-ième d'un autre.
 */
export const cleLigne = parLigne((e) => JSON.stringify([e.heure, e.type, e.machine, e.lot, e.texte, e.fois ?? 1]));

/**
 * Les lignes des sources, chacune une fois (revue du 10-12 23 h 45 : un journal partagé, lu ici et exporté par `cadence salle --etat` de deux
 * autres machines, comptait chaque ligne trois fois). La première lue reste (les sources locales passent avant les distantes) ; une panne reste.
 */
export function dedoublonner(sources: Evenement[]): Evenement[] {
  const vues = new Set<string>();
  return sources.filter((e) => { const k = e.panne ? '' : cleLigne(e); return e.panne || (!vues.has(k) && !!vues.add(k)); });
}

/** Un run, une fois : le même run vu par deux machines (un dossier partagé) garde son id, son projet, son lot et son lancement. L'id seul (seconde et PID) ne dit pas un run. */
export const cleRun = (r: RunSalle) => JSON.stringify([r.id, r.projet, r.lot ?? '', r.debut]);
const uniques = (runs: RunSalle[]) => [...new Map(runs.map((r) => [cleRun(r), r])).values()];
/** Pour compter : la ligne est-elle du lot de ce run, sur quelque machine que ce soit (le nom de machine d'un journal n'est pas toujours celui de la config). */
const memeLot = (e: Evenement, r: RunSalle) => e.lot === cleLot(r) || (!!r.lot && e.lot === r.lot);

/** Les seules lignes que comptent les compteurs du jour. */
const lignesACompter = parTableau((sources) => dedoublonner([...sources])
  .filter((e) => !e.panne && !e.heureSeule && (estLance(e) || estIntegration(e) || estRevue(e))));

/**
 * Les compteurs du jour, minuit local (revue du 10-12 23 h 45) : chaque run une fois, même vu par plusieurs machines ; chaque ligne une fois, même
 * lue dans plusieurs sources ; rien d'hier, et aucune ligne d'heure seule (`heureSeule` : son jour n'est pas sûr, revue du 11-12 20 h 14).
 * - Lancés (revue de L1126/t3, majeur 2) : chaque ligne LANCÉ du jour, plus chaque run lu lancé aujourd'hui qu'aucune d'elles ne nomme (même lot,
 *   à 10 min près, une ligne pour un run) : un lot lancé deux fois compte deux. Les lignes ne font que compter (L1126/t8) : aucune ne crée,
 *   ne retire ni ne change un run.
 * - Intégrés seuls : les intégrations sur la branche principale (L1297) — chaque ligne INTÉGRÉ… du jour (le moteur l'écrit quand le lot y est), plus
 *   chaque run intégré aujourd'hui sur elle qu'aucune ligne ne nomme : un lot intégré deux fois compte deux. Un run reporté sur la branche de son
 *   lot, ou dont l'état ne dit pas la branche, ne compte pas.
 * - Revues : les lignes REVUE, plus la revue notée par un run quand aucune ligne REVUE de son lot n'est du jour.
 */
export function compteursDuJour(runs: RunSalle[], sources: Evenement[], maintenant: Date): { lances: number; integresSeuls: number; revues: number } {
  const memeJour = jourLocal(maintenant);
  const lignes = lignesACompter(sources).filter((e) => memeJour(e.heure)), tous = uniques(runs);
  const lances = tous.filter((r) => memeJour(r.debut));
  const lancees = lignes.filter(estLance), prises = new Set<Evenement>();
  const sansLigne = lances.filter((r) => {
    const l = lancees.find((e) => !prises.has(e) && memeLot(e, r) && Math.abs(Date.parse(e.heure) - Date.parse(r.debut)) <= AVANCE_ETAPE_MS);
    if (!l) return true;
    prises.add(l);
    return false;
  });
  const integres = tous.filter((r) => r.statut === 'fini' && r.principale === true && !!r.fin && memeJour(r.fin));
  // revue du 11-12 18 h 07 (mineur 4) : chaque intégration compte — chaque ligne INTÉGRÉ… du jour, plus chaque run intégré aujourd'hui qu'aucune
  // ne nomme (même lot, une ligne pour un run, écrite au plus tôt 10 min avant sa fin : la ligne d'une intégration d'avant n'est pas la sienne)
  const integrees = lignes.filter(estIntegration), prisesI = new Set<Evenement>();
  const integresSansLigne = integres.filter((r) => {
    const l = integrees.filter((e) => !prisesI.has(e) && memeLot(e, r) && Date.parse(e.heure) >= Date.parse(r.fin!) - AVANCE_ETAPE_MS)
      .sort((x, y) => x.heure.localeCompare(y.heure))[0];
    if (!l) return true;
    prisesI.add(l);
    return false;
  });
  const revues = lignes.filter(estRevue);
  return {
    lances: lancees.length + sansLigne.length,
    integresSeuls: integrees.length + integresSansLigne.length,
    revues: revues.length + tous.filter((r) => r.etapes.some((x) => x.nom === 'Revue' && !x.source && !!x.debut && memeJour(x.debut))
      && !revues.some((e) => memeLot(e, r))).length,
  };
}

/** Une livraison est-elle connue : une ligne LIVRÉ d'une source, ou une étape de run rangée « En prod » (QA après livraison). */
const livraisonEcrite = parTableau((evs) => evs.some(estLivraison));
export const livraisonConnue = (runs: RunSalle[], sources: Evenement[]): boolean =>
  livraisonEcrite(sources) || runs.some((r) => r.etapes.some((x) => x.nom === 'QA' || x.nom === 'En prod'));

/**
 * Le nom d'un projet tel que la salle le connaît (spec v3, R1) : un projet du dossier tel quel, un dossier de travail (worktree) par le projet
 * dont il est le worktree (`worktrees`, lu dans git : salle-projets.ts), un dossier de travail déjà retiré par son nom quand il nomme un projet du
 * dossier suivi du lot (`lot`, projetDuDossier : « atlas-web-Q4_admin-6-lead » du lot Q4/admin-6, revue de L1126/t4, majeur 2),
 * tout autre nom tel quel. Revue de L1126/t3 (majeur 1) : jamais par préfixe — « atlas-web-admin » (un dépôt d'une autre machine) n'est pas
 * « atlas-web », ni « status-page » « status ».
 */
export function projetConnu(nom: string, connus: readonly string[], worktrees: ReadonlyMap<string, string> = new Map(), lot?: string): string {
  if (connus.includes(nom)) return nom;
  const wt = worktrees.get(nom);
  if (wt) return wt;
  const dossier = projetDuDossier(nom, lot);
  return dossier && connus.includes(dossier) ? dossier : nom;
}

/** « cadence-L1126_t1:L1126/t2 » → « cadence:L1126/t2 » quand « cadence-L1126_t1 » est un worktree de cadence, présent ou retiré : le projet d'une ligne de source (R1). */
export function lotConnu(lot: string, connus: readonly string[], worktrees: ReadonlyMap<string, string> = new Map()): string {
  const i = lot.indexOf(':');
  return i <= 0 ? lot : `${projetConnu(lot.slice(0, i), connus, worktrees, lot.slice(i + 1))}${lot.slice(i)}`;
}

const nommees = new WeakMap<Evenement, { cle: string; e: Evenement }>();
/** Les lignes avec leur lot au nom de son projet (lotConnu) ; la même ligne et les mêmes noms rendent le même objet, ce qui s'en tire reste gardé. */
export function auxNomsConnus(connus: readonly string[], worktrees?: ReadonlyMap<string, string>): (e: Evenement) => Evenement {
  const cle = JSON.stringify([connus, [...(worktrees ?? [])]]);
  return (e) => {
    if (!e.lot) return e;
    const avant = nommees.get(e);
    if (avant?.cle === cle) return avant.e;
    const lot = lotConnu(e.lot, connus, worktrees), neuve = lot === e.lot ? e : { ...e, lot };
    nommees.set(e, { cle, e: neuve });
    return neuve;
  };
}

/**
 * Une pré-lecture est-elle connue (spec v3, case « IA locale ») : une source déclarée « pré-lecture », ou une ligne qui nomme le fichier d'une
 * pré-lecture (« FINI … (pré-lecture <outil> : <dossier>/diff-….md) »).
 */
export const prelectureConnue = parTableau((lignes) => lignes.some((e) => !e.panne && /pr[ée]-?lecture[^:()]*:\s*\S/i.test(e.texte)));
