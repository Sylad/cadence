// L1126 : le fil de bord. Chaque ligne est un fait daté : l'entrée d'un run dans une étape (notée par cadence run), sa fin, une question,
// un arrêt, ou une ligne d'une source déclarée. La page n'anime que les lignes nouvelles : rien ne bouge sans un événement d'ici.
import { projetDuDossier } from './salle-etapes.js';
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
 * plus récents tant qu'elles durent), puis les autres événements, du plus récent au plus ancien, sans doublon, 200 au plus (`max` : `cadence
 * salle --etat` les exporte tous, L1126/t6).
 */
export function filDeBord(runs: RunSalle[], sources: Evenement[], bloqueApresMin: number, max = FIL_MAX): Evenement[] {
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
  return [...tries.filter((e) => e.panne), ...tries.filter((e) => !e.panne).slice(0, max)];
}

const memeJour = (iso: string, maintenant: Date) => new Date(iso).toDateString() === new Date(maintenant).toDateString();

/**
 * La clé d'une ligne de source, sans sa source : la même ligne d'un journal lue ici et par une machine distante est une ligne. La machine en
 * fait partie (L1126/t7, revue de t6, mineur 3) : c'est celle que la ligne écrit (spec v3, R3), la même d'où qu'on la lise, et deux `LANCÉ` du
 * même lot à la même minute sur deux machines sont deux lancements.
 */
const cleLigne = (e: Evenement) => JSON.stringify([e.heure, e.type, e.machine, e.lot, e.texte]);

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

/** Les mots du moteur qui finissent le run d'un lot : il quitte la salle. */
const FIN_MOTEUR = /^(fini|int[ée]gr[ée].*|a_revoir|relance|vide)$/;
/** Ceux qui l'arrêtent sans le finir : une question (il attend), un échec, un arrêt, un refus (il est bloqué). */
const BLOCAGE_MOTEUR = /^([ée]chec|arr[êe]t|refus)$/;
const estSignal = (e: Evenement) => e.type === 'question' || BLOCAGE_MOTEUR.test(e.type);

/** Les lignes d'un journal qui parlent d'un lot (« projet:lot »), dans l'ordre du temps ; à heure égale, l'ordre du journal. */
const duJournal = (lignes: Evenement[]) => lignes.filter((x) => !x.panne && x.lot.includes(':')).sort((a, b) => a.heure.localeCompare(b.heure));

/**
 * Ce que le journal du moteur dit d'un run d'après la suite de son lot (les lignes du lot écrites après son lancement). Ses lignes sont celles
 * qui nomment sa machine ou aucune (une `REVUE`) ; celles d'une autre machine sont à un autre run. Jamais une durée : seuls des mots.
 * - `fini` : `FINI`, `INTÉGRÉ…`, `A_REVOIR`, `RELANCE`, `VIDE` parmi ses lignes, ou un `LANCÉ` plus récent du lot, où que ce soit (le moteur ne
 *   joue pas un lot deux fois à la fois) ;
 * - `signal` : le dernier de `QUESTION` (il attend), `ÉCHEC`, `ARRÊT`, `REFUS` (il est bloqué, depuis cette ligne) ;
 * - `derniere` : sa dernière ligne, signe de vie.
 */
function ditDuJournal(suite: Evenement[], machine: string): { fini: boolean; signal?: Evenement; derniere?: Evenement } {
  const siennes = suite.filter((x) => !x.machine || x.machine === machine);
  const signal = siennes.filter(estSignal).at(-1), derniere = signal ?? siennes.at(-1);
  return { fini: suite.some(estLance) || siennes.some((x) => FIN_MOTEUR.test(x.type)), ...(signal ? { signal } : {}), ...(derniere ? { derniere } : {}) };
}
/** Le statut et la raison que donne un signal du moteur : une question attend, un échec, un arrêt ou un refus bloque. */
function etatDuSignal(signal: Evenement): { statut: 'attend' | 'bloque'; raison: string } {
  const dit = signal.texte && signal.texte !== signal.type ? ` : ${signal.texte}` : '';
  return signal.type === 'question' ? { statut: 'attend', raison: 'question posée' } : { statut: 'bloque', raison: `${signal.type} écrit par le moteur${dit}` };
}

/**
 * Les runs d'une machine qu'on ne lit pas, connus par le journal du moteur (spec v3, R2) : pour chaque lot, le dernier `LANCÉ` qui nomme cette
 * machine. Un run déjà lu (même lot, lancé à 10 min près, pas fini avant la ligne) n'est pas ajouté deux fois. Posé en Session (colonne Code),
 * son détail n'est pas lu.
 *
 * Décision du lead (L1126/t6, après trois passes où chaque borne de silence avait son contre-exemple : runs sains de 93 à 124 min sans une
 * ligne) : un tel run n'est JAMAIS dit bloqué par une durée. Seul un mot du moteur pour son lot change son état (ditDuJournal) : une fin, ou un
 * `LANCÉ` plus récent du même lot ailleurs, et il quitte la salle ; `QUESTION` : il attend ; `ÉCHEC`, `ARRÊT`, `REFUS` : il est bloqué ; toute
 * autre ligne (une étape, une `REVUE`…) est un signe de vie : il vole, et `dernier` dit de quand date sa dernière ligne. La page le replie 24 h
 * après elle (« run du moteur sans fin écrite »), ou dès qu'un run plus récent de son lot existe (L1126/t7 : `remplacant`, disposition.mjs).
 */
export function runsDuMoteur(machine: string, lignes: Evenement[], lus: RunSalle[]): RunSalle[] {
  const valides = duJournal(lignes);
  const lances = new Map<string, number>();
  valides.forEach((e, i) => { if (e.machine === machine && estLance(e)) lances.set(e.lot, i); });
  const deja = (e: Evenement) => lus.some((r) => cleLot(r) === e.lot && Math.abs(Date.parse(r.debut) - Date.parse(e.heure)) <= AVANCE_ETAPE_MS
    && !(r.fin && Date.parse(e.heure) > Date.parse(r.fin)));
  return [...lances.values()].flatMap((n): RunSalle[] => {
    const e = valides[n]!, dit = ditDuJournal(valides.slice(n + 1).filter((x) => x.lot === e.lot), machine);
    if (deja(e) || dit.fini) return [];
    const i = e.lot.indexOf(':'), { statut, raison } = dit.signal ? etatDuSignal(dit.signal) : { statut: 'vol' as const, raison: '' };
    return [{ id: `moteur ${e.heure} ${e.lot}`, projet: e.lot.slice(0, i), lot: e.lot.slice(i + 1), demande: '', machine, statut, raison, etape: 'Session',
      etapes: [{ nom: 'Lancé', etat: 'fait', debut: e.heure, source: 'journal' },
        { nom: 'Session', etat: statut === 'bloque' ? 'rouge' : 'actif', debut: e.heure, source: 'journal' }],
      debut: e.heure, dernier: (dit.derniere ?? e).heure, moteur: true }];
  });
}

/** Une ligne `LANCÉ` suit le lancement de son run d'une minute au plus (l'heure d'un journal est à la minute ; le moteur écrit, puis lance). */
const RETARD_LANCE_MS = 60_000;

/**
 * Les runs restés de la dernière lecture d'une machine qu'on ne lit plus (`cache`), relus à la lumière du journal du moteur (L1126/t7, revue de
 * t6, majeur 2 : la ligne du journal l'emporte sur le cache). La suite d'un run : les lignes de son lot écrites après sa ligne `LANCÉ` (celle de
 * sa machine, de 10 min avant son lancement à 1 min après), sinon après son lancement (lancé à la main : aucune ligne `LANCÉ`).
 * - le journal le dit fini (`FINI`, `INTÉGRÉ…`, `RELANCE`…) ou relancé (un `LANCÉ` plus récent du lot, sur sa machine ou une autre) : il quitte
 *   la salle ; la relance, elle, y entre par runsDuMoteur ;
 * - en vol dans le cache, et le journal porte un signal pour lui : il attend (`QUESTION`) ou il est bloqué (`ÉCHEC`, `ARRÊT`, `REFUS`), par ce mot ;
 * - sinon il reste tel qu'il a été lu, daté de sa dernière ligne si elle est plus récente. Jamais bloqué par son âge.
 */
export function runsDuCache(machine: string, lignes: Evenement[], runs: RunSalle[]): RunSalle[] {
  const valides = duJournal(lignes);
  return runs.flatMap((r): RunSalle[] => {
    if (!r.cache || !r.lot) return [r];
    const lot = cleLot(r), debut = Date.parse(r.debut);
    const sienne = (x: Evenement) => x.lot === lot && x.machine === machine && estLance(x)
      && Date.parse(x.heure) >= debut - AVANCE_ETAPE_MS && Date.parse(x.heure) <= debut + RETARD_LANCE_MS;
    const n = valides.reduce((dernier, x, i) => (sienne(x) ? i : dernier), -1);
    const dit = ditDuJournal((n >= 0 ? valides.slice(n + 1) : valides.filter((x) => Date.parse(x.heure) > debut)).filter((x) => x.lot === lot), machine);
    if (dit.fini) return [];
    const dernier = dit.derniere && dit.derniere.heure > r.dernier ? dit.derniere.heure : r.dernier;
    if (r.statut !== 'vol' || !dit.signal) return [dernier === r.dernier ? r : { ...r, dernier }];
    const { statut, raison } = etatDuSignal(dit.signal);
    const etapes = statut === 'bloque' ? r.etapes.map((e): EtapeRun => (e.etat === 'actif' ? { ...e, etat: 'rouge' } : e)) : r.etapes;
    return [{ ...r, statut, raison, dernier: dit.signal.heure, etapes }];
  });
}

/**
 * Une pré-lecture est-elle connue (spec v3, case « IA locale ») : une source déclarée « pré-lecture », ou une ligne qui nomme le fichier d'une
 * pré-lecture (« FINI … (pré-lecture <outil> : <dossier>/diff-….md) »).
 */
export const prelectureConnue = (lignes: Evenement[]): boolean => lignes.some((e) => !e.panne && /pr[ée]-?lecture[^:()]*:\s*\S/i.test(e.texte));
