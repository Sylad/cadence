// L1020 : `cadence suivant` voit les runs lancés sur une autre machine. Le registre local (CADENCE_HOME) ne connaît que les runs de cette
// machine : un lot qui tourne sur une machine distante restait « en cours sans run ni commit : à reprendre ». Les machines sont celles de la
// clé `moteur:` (L1081) : la commande `etat` de chacune dit ses runs, et les lots que le moteur vient de lancer comptent pendant sa grâce
// (le run démarre, sa machine ne le montre pas encore). Rien ici ne nomme une machine ni un projet.
import { dirname } from 'node:path';
import { champLots, lotsDits, lotsDuRun } from '../../scripts/fournee-run.mjs';
import type { Lot } from '../plan/plan.js';
import { runOfPastPass } from '../plan/recurring.js';
import type { TourEntry } from './lead.js';
import { trouverMoteur, type ConfigMoteur } from './moteur-config.js';
import { debutDuRun, enCours, enGraceNonVus, etatMachine, projetsParRacine, vuSur, type EtatMachine, type RunVu } from './moteur-machines.js';
import { cleLot, lancementVivant, lireEtat, minutesEntre } from './moteur-etat.js';
import { garderRunsVus, lireRunsVus, type RunVuGarde } from './finis-vus.js';
import { ajouterRun, type Ailleurs, type RunDuDepot } from './suivant-runs.js';

/** Ce que les machines déclarées disent des runs qui ne sont pas dans le registre local. */
export interface RunsDistants {
  /**
   * projet → les runs qui tournent dans son dépôt ailleurs (« run L12 en cours sur dark ») : ils comptent au plafond par dépôt (L1096), avec ceux
   * d'un relevé gardé encore en cours (machine illisible depuis : second avis de la revue L1096).
   */
  ailleurs: Ailleurs;
  /**
   * `projet:lot` vu sur une machine, run fini (à récupérer, à intégrer) : ni à reprendre ni à tirer. Le dernier est celui que le tirage dit ; L1290 :
   * ceux d'un passage clos d'un lot récurrent (`debut` connu) ne le retiennent pas.
   */
  finis: Map<string, Fini[]>;
  /**
   * `projet:lot` dont le run était en cours au dernier relevé lu d'une machine illisible depuis (seconde revue L1094) : fini ou non, on ne le sait
   * plus — le lot n'est ni repris ni tiré tant que sa machine ne répond pas.
   */
  incertains: Map<string, string>;
  /** Les machines dont l'état n'a pas pu être lu, avec la cause : un lot en cours y tourne peut-être, aucun n'est proposé à reprendre. */
  illisibles: string[];
}

/** Un run fini : ce qu'en dit le tirage, et son début (ISO) quand il est connu. */
export interface Fini { quoi: string; debut?: string }

/** Note un run fini de `cle` ; `derriere` : un autre est déjà dit à sa place, celui-ci ne compte que si l'autre est d'un passage clos. */
function noterFini(r: RunsDistants, cle: string, quoi: string, debut: string | undefined, derriere = false): void {
  const fini: Fini = { quoi, ...(debut ? { debut } : {}) };
  const connus = r.finis.get(cle) ?? [];
  r.finis.set(cle, derriere ? [fini, ...connus] : [...connus, fini]);
}

type Etat = ReturnType<typeof lireEtat>;
const vide = (): RunsDistants => ({ ailleurs: new Map(), finis: new Map(), incertains: new Map(), illisibles: [] });

/**
 * Les runs distants vus depuis `parent` ; null sans clé `moteur:`. Une machine `etat: registre` est sautée : ses runs sont ceux du registre
 * local, que `cadence suivant` lit déjà (fichiers disjoints, L892). Une commande d'état en échec ou illisible n'est jamais lue comme une
 * machine vide, ni une clé `moteur:` mal formée comme une absence : la cause va dans `illisibles`. `delaiMs` : l'attente d'une machine (30 s sans lui).
 */
export function runsDistants(parent: string, entries: TourEntry[], o: { env: NodeJS.ProcessEnv; now: Date; home: string; delaiMs?: number }): RunsDistants | null {
  let cfg: ConfigMoteur | null;
  try {
    cfg = trouverMoteur(parent);
  } catch (e) {
    return { ...vide(), illisibles: [`clé moteur: illisible (${(e as Error).message.split('\n')[0]})`] };
  }
  if (!cfg) return null;
  const r = vide();
  const projets = projetsParRacine(entries);
  const { file } = cfg;
  const vues = cfg.machines.filter((x) => x.etat.trim() !== 'registre')
    .map((m): [string, EtatMachine] => [m.id, etatMachine(m, { cwd: dirname(file), env: o.env, home: o.home, projets, ...(o.delaiMs ? { delaiMs: o.delaiMs } : {}) })]);
  // l'état du moteur se lit APRÈS les machines (revue L1049 du 11-12) : un lot lancé pendant qu'une machine répondait y est déjà écrit
  const etat = lireEtat(o.home);
  // revue L1107 : les relevés gardés se relisent APRÈS les machines — un tirage simultané, commencé plus tard, a pu y écrire ce qu'il a vu
  const vus = lireRunsVus(o.home);
  const lu = o.now.toISOString();
  const lus = new Map<string, Releve>();
  for (const [id, v] of vues) {
    if ('erreur' in v) r.illisibles.push(`${id} : ${v.erreur}`);
    else {
      const garde = noterLue(r, id, v.runs, { etat, recent: vus.get(id), lu });
      if (garde) lus.set(id, { lu, runs: garde });
    }
  }
  noterIllisibles(r, vues, etat, vus);
  garderRunsVus(o.home, lus);
  // L1211 : ce que chaque machine dit d'un lot lancé par le moteur, la grâce passée (une machine `etat: registre` : les runs vivants du registre)
  const parMachine = new Map<string, EtatMachine>(vues);
  for (const m of cfg.machines.filter((x) => x.etat.trim() === 'registre')) {
    parMachine.set(m.id, etatMachine(m, { cwd: dirname(file), env: o.env, home: o.home, projets }));
  }
  noterLances(r, etat, { grace: cfg.grace, now: o.now, vues: parMachine });
  return r;
}

/**
 * Revue L1094 : une machine illisible garde les runs de son dernier relevé lu (`runs-vus/`) — un run lancé à la main, fini et à intégrer, ne
 * disparaît pas du tirage parce que sa sonde échoue ; un run que le lead a fait oublier au moteur (`runsIgnores`) non plus n'y compte. Un run
 * encore en cours à ce relevé (seconde revue) a pu finir depuis sans que personne le voie : son lot va dans `incertains`, jamais tiré non plus,
 * et il compte au plafond de son dépôt (second avis de la revue L1096 : une coupure ssh après la grâce le faisait sortir du compte).
 */
function noterIllisibles(r: RunsDistants, vues: [string, EtatMachine][], etat: Etat, vus: ReturnType<typeof lireRunsVus>): void {
  for (const [id, v] of vues) {
    const releve = 'erreur' in v ? vus.get(id) : undefined;
    if (releve) noterReleveGarde(r, id, releve, etat);
  }
}

/** Les runs du dernier relevé lu d'une machine illisible, sauf ceux que le lead a fait oublier au moteur. */
function noterReleveGarde(r: RunsDistants, id: string, releve: Releve, etat: Etat): void {
  const ignore = (run: RunVuGarde): boolean => !!run.run && etat.runsIgnores.includes(run.run);
  // dit avant ce relevé : entre ses propres runs, aucun n'en écarte un autre
  const dits = new Set(r.finis.keys());
  for (const run of releve.runs.filter((x) => !ignore(x))) {
    const quand = `au dernier relevé lu (${releve.lu.slice(0, 10)} ${releve.lu.slice(11, 16)} UTC), machine illisible depuis`;
    if (run.enCours) {
      noterCles(r.incertains, run, `${run.quoi} ${quand} : fini ou non, à vérifier sur ${id} avant de relancer`);
      if (!dits.has(run.cle)) ajouterRun(r.ailleurs, projetDe(run.cle), runGarde(run, id, `${run.quoi} ${quand}`));
    } else for (const cle of cles(run)) noterFini(r, cle, `${run.quoi} ${quand}`, run.debut, dits.has(cle));
  }
}

/** L1096 : un run d'un relevé gardé, compté au plafond de son dépôt (son lot, son id, sa machine). */
const runGarde = (run: RunVuGarde, machine: string, quoi: string): RunDuDepot =>
  ({ lot: run.cle.slice(run.cle.lastIndexOf(':') + 1), ...(run.lots ? { lots: run.lots } : {}), ...(run.run ? { id: run.run } : {}), machine, quoi });

/** Un relevé de machine : quand sa lecture a commencé (ISO), et les lots de ses runs. */
type Releve = { lu: string; runs: RunVuGarde[] };

/**
 * Les runs d'une machine lue, notés ; rend ce qui est à garder de ce relevé, ou null quand il n'est pas à garder. Revue L1107 : une réponse en retard
 * (lecture commencée avant celle du relevé gardé `recent`) ne l'emporte pas sur lui — ses runs décident (un run vu fini par un tirage simultané
 * n'est pas reproposé) ; seuls les runs sans lot de la réponse, que les relevés ne gardent pas, tiennent encore leur dépôt. Même instant : la
 * réponse décide (aucun des deux n'est plus récent).
 */
function noterLue(r: RunsDistants, id: string, runs: RunVu[], o: { etat: Etat; recent: Releve | undefined; lu: string }): RunVuGarde[] | null {
  if (o.recent && Date.parse(o.recent.lu) > Date.parse(o.lu)) {
    for (const run of runs.filter((x) => !x.lot)) noterRun(r, id, run, o.etat);
    noterGardes(r, id, o.recent.runs, o.etat);
    return null;
  }
  for (const run of runs) noterRun(r, id, run, o.etat);
  // seconde revue L1094 : les runs en cours sont gardés aussi — la sonde peut tomber avant le premier relevé qui les voit finis
  return runs.flatMap((run): RunVuGarde[] => (run.lot
    ? [{ cle: cleLot(run.projet, run.lot), ...champLots(run), quoi: quoiRun(id, run), ...(run.id ? { run: run.id } : {}), ...debutConnu(run, o.etat),
      ...(run.fini ? {} : { enCours: true as const }), ...(!run.fini && run.question ? { question: true as const } : {}) }]
    : []));
}

const debutConnu = (run: RunVu, etat: Etat): { debut?: string } => {
  const debut = debutDuRun(run, etat.lances);
  return debut ? { debut } : {};
};

/**
 * Revue L1107 : les runs d'un relevé gardé plus récent que la réponse de la machine, notés comme s'ils venaient d'être lus : en cours, il tient
 * son projet (la clé `projet:lot` le nomme) ; fini, son lot attend d'être récupéré, sauf si le lead l'a fait oublier au moteur.
 */
function noterGardes(r: RunsDistants, machine: string, runs: RunVuGarde[], etat: Etat): void {
  for (const run of runs) {
    if (run.enCours) {
      ajouterRun(r.ailleurs, projetDe(run.cle), runGarde(run, machine, run.quoi));
    } else if (!(run.run && etat.runsIgnores.includes(run.run))) for (const cle of cles(run)) noterFini(r, cle, run.quoi, run.debut);
  }
}

/** Le projet d'une clé `projet:lot` (un projet nommé par son chemin peut contenir `/`, jamais `:` après lui). */
const projetDe = (cle: string): string => cle.slice(0, cle.lastIndexOf(':'));

/** L1346 : les clés `projet:lot` d'un run gardé, une par lot porté. */
const cles = (run: RunVuGarde): string[] => (run.lots ? run.lots.map((l) => cleLot(projetDe(run.cle), l)) : [run.cle]);
/** Chaque lot que porte un run gardé, noté avec ce qu'on dit de lui. */
const noterCles = (ou: Map<string, string>, run: RunVuGarde, quoi: string): void => cles(run).forEach((cle) => ou.set(cle, quoi));

const quoiRun = (machine: string, run: RunVu): string =>
  `run ${run.lot ? `${lotsDits(run)} ` : ''}${run.fini ? 'fini' : 'en cours'} sur ${machine}${run.id ? ` (${run.id})` : ''}`;

/** Un run vu sur `machine` : en cours, il compte au plafond de son dépôt (L1096) ; fini, son lot attend d'être récupéré (sauf si le lead l'a fait oublier au moteur). */
function noterRun(r: RunsDistants, machine: string, run: RunVu, etat: Etat): void {
  const quoi = quoiRun(machine, run);
  if (!run.fini) ajouterRun(r.ailleurs, run.projet, { ...(run.lot ? { lot: run.lot } : {}), ...champLots(run), ...(run.id ? { id: run.id } : {}), machine, quoi });
  // un run fini dont le lead a fait oublier le lot au moteur ne le retient plus (reconnu par son id)
  else if (!(run.id && etat.runsIgnores.includes(run.id))) for (const lot of lotsDuRun(run)) noterFini(r, cleLot(run.projet, lot), quoi, debutDuRun(run, etat.lances));
}

/**
 * Les lots lancés par le moteur (son état, posé au lancement) : pendant la grâce, sa machine ne le montre pas encore, il compte dans son dépôt ;
 * après, marqué fini ou absent de sa machine lue, son run est fini : il attend d'être récupéré et intégré, jamais repris. L1211 : la grâce passée,
 * un lot que sa machine montre encore en cours (`vuEnCours` : déjà compté dans son dépôt par le relevé) tourne, il n'est pas « fini, à
 * récupérer » ; sur une machine illisible, on ne sait pas : incertain, compté dans son dépôt, ni repris ni tiré. Un lancement en échec
 * qui a pu démarrer (`douteux`) tient son dépôt pendant la grâce comme un autre ; après, jamais vu, il n'a rien à récupérer. Un lot en
 * lancement (sa commande `lancer` joue, son passage vit) tient son dépôt quelle que soit la grâce et n'est jamais « fini » ; resté « en
 * lancement » après la mort de son passage, il est traité comme un douteux (le passage suivant le reprend ainsi).
 */
function noterLances(r: RunsDistants, etat: Etat, o: { grace: number; now: Date; vues: Map<string, EtatMachine> }): void {
  for (const l of etat.lances) {
    const a = `${l.a.slice(11, 16)} UTC`;
    const vivant = lancementVivant(l);
    if (!l.fini && (vivant || minutesEntre(l.a, o.now) < o.grace)) {
      ajouterLance(r, l, vivant ? `${l.lot} en lancement sur ${l.machine} depuis ${a}` : `${l.lot} lancé sur ${l.machine} à ${a}`);
    } else if (!l.douteux && !l.enLancement) {
      apresGrace(r, l, a, l.fini ? undefined : o.vues.get(l.machine));
    }
  }
}

type LanceLu = Etat['lances'][number];

const finiDuMoteur = (l: LanceLu, a: string): string => `lancé sur ${l.machine} à ${a} par le moteur, run fini`;

/** Un lot lancé par le moteur, compté dans son dépôt (`ajouterRun` le reconnaît s'il y est déjà, par le relevé de sa machine ou le registre local). */
const ajouterLance = (r: RunsDistants, l: LanceLu, quoi: string): void =>
  ajouterRun(r.ailleurs, l.projet, { lot: l.lot, ...(l.run ? { id: l.run } : {}), machine: l.machine, quoi });

/**
 * L1211 : un lot lancé, la grâce passée, d'après ce que montre sa machine (`v`, absente : lot marqué fini, ou machine retirée de la clé) : en
 * cours, il tourne ; machine illisible, incertain (sauf si son dernier relevé gardé le montrait déjà en cours : `noterIllisibles` l'a dit) ;
 * sinon fini, à récupérer.
 */
function apresGrace(r: RunsDistants, l: LanceLu, a: string, v: EtatMachine | undefined): void {
  const cle = cleLot(l.projet, l.lot);
  if (r.finis.has(cle)) return noterFini(r, cle, finiDuMoteur(l, a), l.a, true);
  if (v && !('erreur' in v)) {
    if (vuSur(l, v.runs)) return ajouterLance(r, l, `${l.lot} lancé sur ${l.machine} à ${a}, en cours`);
    if (vuEnCours(r.ailleurs, l)) return;
  } else if (v) {
    if (vuEnCours(r.ailleurs, l)) return;
    r.incertains.set(cle, `${l.lot} lancé sur ${l.machine} à ${a}, machine illisible : fini ou non, à vérifier sur ${l.machine} avant de relancer`);
    return ajouterLance(r, l, `${l.lot} lancé sur ${l.machine} à ${a}, machine illisible`);
  }
  noterFini(r, cle, finiDuMoteur(l, a), l.a);
}

/** L1211 : un run en cours déjà compté dans le dépôt du lot lancé, vu sur sa machine : par l'id de son run quand il est connu, sinon par son lot. */
const vuEnCours = (a: Ailleurs, l: { projet: string; lot: string; run?: string; machine: string }): boolean =>
  (a.get(l.projet) ?? []).some((x) => x.machine === l.machine && (l.run ? x.id === l.run : lotsDuRun(x).includes(l.lot)));

/**
 * Les runs vivants d'une machine (L1049) : ceux que montre son état, et à part les lots que le moteur y a lancés pendant la grâce sans
 * qu'elle les montre encore ; ils s'additionnent au compte de la sonde, qui ne les voit pas forcément non plus.
 */
export interface CompteRuns {
  enCours: number;
  enGrace: number;
}

/**
 * Une machine dont l'état n'a pas pu être lu (revue L1049 du 12-12) : la cause, et les lots que le moteur y a lancés pendant la grâce ou qui
 * y sont en lancement (aucun n'est « vu » : l'état est illisible). Ils s'ajoutent au compte de la sonde, comme pour une machine lue.
 */
export interface EtatIllisible {
  erreur: string;
  enGrace: number;
}

/** Les runs vivants de chaque machine de la clé `moteur:` (L1049) : un compte, ou la cause qui empêche de les compter. */
export type RunsParMachine = Map<string, CompteRuns | EtatIllisible | string>;

/**
 * Les runs vivants par machine de la clé `moteur:` trouvée depuis `start` (L1049), pour le plafond de runs de la clé `lancement:` :
 * les runs en cours que montre sa commande `etat` (`etat: registre` : les runs vivants du registre local), et les lots que le moteur y a
 * lancés depuis moins de `grace` minutes et qu'elle ne montre pas encore (le run démarre), quel que soit son `etat` — la même règle que le
 * moteur (`enGraceNonVus`) ; un lot en lancement compte tant que sa commande joue, quelle que soit la grâce. Un lot lancé se reconnaît par l'id de son run, sinon par son projet ou son dépôt (un run du registre porte le
 * chemin de son dépôt) : il n'est jamais compté deux fois. Une commande d'état en échec ou illisible rend sa cause, jamais 0, avec les lots
 * lancés là pendant la grâce (le compte de la sonde, s'il y en a un, ne les oublie pas) ; une clé `moteur:` illisible : la même cause pour
 * chaque machine. Sans clé : aucune machine.
 */
export function runsVivantsParMachine(start: string, o: { env: NodeJS.ProcessEnv; now: Date; home: string }): RunsParMachine {
  let cfg: ConfigMoteur | null;
  try {
    cfg = trouverMoteur(start);
  } catch (e) {
    return new Map([['*', `clé moteur: illisible (${(e as Error).message.split('\n')[0]})`]]);
  }
  if (!cfg) return new Map();
  const { file, grace } = cfg;
  const vues = cfg.machines.map((m): [string, EtatMachine] => [m.id, etatMachine(m, { cwd: dirname(file), env: o.env, home: o.home, projets: new Map() })]);
  // l'état du moteur se lit APRÈS les machines (revue L1049 du 11-12) : le moteur écrit chaque lot avant de le lancer, donc un run parti
  // pendant qu'une machine répondait est compté ici, en cours ou en grâce
  const etat = lireEtat(o.home);
  return new Map(vues.map(([id, v]): [string, CompteRuns | EtatIllisible] => {
    const enGrace = enGraceNonVus(etat.lances, id, 'erreur' in v ? [] : v.runs, { grace, now: o.now, minutes: minutesEntre }).length;
    return [id, 'erreur' in v ? { erreur: v.erreur, enGrace } : { enCours: enCours(v.runs).length, enGrace }];
  }));
}

/** Un lot en cours écarté du tirage par les runs distants, et pourquoi (une ligne « pas à relancer »). */
interface Ecarte {
  project: string;
  lot: string;
  reason: string;
}

/**
 * Le filtre du tirage pour les runs distants, et ce qu'il a écarté parmi les lots en cours (ils passent dans « pas à relancer ») : un lot
 * vu fini sur une machine n'est ni repris ni tiré ; avec une machine illisible, aucun lot en cours n'est proposé à reprendre (il y tourne
 * peut-être), les lots neufs restent tirables.
 */
export function filtreDistant(d: RunsDistants): { ecarte: (project: string, lot: Lot) => boolean; ecartes: Map<string, Ecarte> } {
  const ecartes = new Map<string, Ecarte>();
  const ecarte = (project: string, lot: Lot): boolean => {
    const cle = cleLot(project, lot.id);
    const fini = (d.finis.get(cle) ?? []).filter((f) => !runOfPastPass(lot, f.debut)).at(-1)?.quoi;
    const incertain = d.incertains.get(cle);
    const reason = fini
      ? `${lot.id} : ${fini}, à récupérer et intégrer`
      : incertain ? `${lot.id} : ${incertain}` : lot.status === 'doing' && d.illisibles.length
        ? `${lot.id} en cours sans run local : peut tourner sur une machine à l'état illisible (${d.illisibles.join(' ; ')})`
        : null;
    if (reason === null) return false;
    if (lot.status === 'doing') ecartes.set(cle, { project, lot: lot.id, reason });
    return true;
  };
  return { ecarte, ecartes };
}
