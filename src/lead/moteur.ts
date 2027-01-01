// Le moteur de lots (L1081, D-71) : un passage, joué périodiquement (minuteur), occupe les places libres des machines déclarées (clé `moteur:`)
// avec les lots que rend `cadence suivant`, seul responsable de l'ordre ; le moteur ne fait que boucher les trous. Il voit les runs de chaque
// machine (runs délégués compris, qui comptent au plafond de leur dépôt, L1096), ne relance jamais un lot qu'il a lancé, passe au lot suivant quand un lancement
// est refusé, saute un lot refusé deux fois, ne tire ni un lot de banc ni un lot dont le travail est dans un autre dépôt, récupère les runs finis
// et signale au lead chaque trou de plus de `signal` minutes avec sa cause et les projets sautés. Un run se reconnaît par son id, jamais par
// son lot. L'état est sur disque : un redémarrage ne perd rien.
import type { Day } from '../dates.js';
import { RafError, type Lot } from '../plan/plan-types.js';
import { leadTourEntries, readLeadSalon, type TourEntry } from './lead.js';
import { prochainLot, type Suivant } from './suivant.js';
import { disponibilite, type Disponibilite } from './lancement.js';
import { heureOuverte, permise, trouverMoteur, type ConfigMoteur, type MachineMoteur } from './moteur-config.js';
import { ajouterRun, type Ailleurs } from './suivant-runs.js';
import { runOfPastPass } from '../plan/recurring.js';
import { debutDuRun, ecartDeVersion, enCours, enGraceNonVus, etatMachine, jouer, projetsParRacine, type Echec, type EtatMachine, type RunVu } from './moteur-machines.js';
import { gelActif } from '../repo/gel-release.js';
import { dirDe, nommerRuns, recupererFinis, reprendreLancements, REFUS_MAX } from './moteur-suivi.js';
import { lancerDetache, revues, type LancerRevue } from './moteur-revues.js';
import { integrations, type Cli } from './moteur-integration.js';
import { apresCorrection, correctionEnAttente, correctionEnTete, type Correction } from './moteur-corrections.js';
import { horsMoteur } from './hors-moteur.js';
import { murEnVigueur, murRelu, noterMur, raisonDeRuns, raisonDuMur, type Mur } from './moteur-quota.js';
import { essaiPasDu, leverPause, mettreEnPause, parvenu, pausesEnDernier, raisonDePause, sshCoupe } from './moteur-pause.js';
import { gitRoot } from '../git.js';
import { optionsPieces, piecesAuPlan, piecesDuLot, sansPieces } from './moteur-pieces.js';
import { dirname, resolve } from 'node:path';
import { champLots, lotsDits, lotsDuRun } from '../../scripts/fournee-run.mjs';
import {
  cleLot, ecrireEtat, journaliser, lireEtat, lireJournal, minutesEntre, moteurConnu, partirDe, porteurIci, prendreVerrou,
  type Demandeur, type EtatMoteur, type Lance, type Saute, type Trou,
} from './moteur-etat.js';
import { noterQuestion, question, reporterDemandeurs } from './moteur-questions.js';

interface Passage {
  parent: string;
  today: Day;
  now: Date;
  /** L'heure réelle, lue au moment d'un lancement (`now` est l'heure du début du passage, un lancement peut jouer bien après). */
  horloge: () => Date;
  env: NodeJS.ProcessEnv;
  home: string;
  cfg: ConfigMoteur;
  etat: EtatMoteur;
  entries: TourEntry[];
  lignes: string[];
  /** projet → ses runs vus sur une machine et ses lots lancés : ils comptent au plafond de son dépôt (`moteur.parDepot`, L1096). */
  ailleurs: Ailleurs;
  /** Lots vus sur une machine (en cours ou finis), lancés par d'autres que le moteur : jamais tirés ; `fini` : à intégrer. */
  vusAilleurs: Map<string, 'en cours' | 'fini'>;
  /** L1290 : le début de chaque run fini vu d'un lot (undefined : inconnu) ; tous d'un passage clos, ils ne retiennent plus un lot récurrent. */
  debutsFinis: Map<string, (string | undefined)[]>;
  /** Lots refusés pendant ce passage : on passe au suivant. */
  refusesIci: Map<string, string>;
  /** L1211 : corrections en attente d'un consommateur (dépôt plein, run voisin sur leurs fichiers, ressource prise) → pourquoi ; raison valable. */
  attend: Map<string, string>;
  /** Lots écartés du tirage sans raison valable (refusé deux fois, lancé et fini : à intégrer) → cause : ils font d'une place libre un trou. */
  ecartes: Map<string, string>;
  /** L1073 : l'identité du code du lead, appelée seulement pour une machine qui a la clé `version` ; absente : `identiteDuCode` (moteur-machines). */
  identite: (() => string) | undefined;
  /** L1250 : pourquoi rien n'est lancé à ce passage (« quota : aucun lancement jusqu'à 12:50 UTC ») : un run attend la remise à zéro. */
  mur?: string;
}

const iso = (d: Date): string => d.toISOString();

/**
 * Le lot est-il écarté du tirage du moteur sur la machine `m` ? Une question est signalée une fois pour un lot refusé deux fois. Un lot de banc,
 * d'un autre dépôt, ou d'un projet que `moteur.affinite` lie à d'autres machines (L1096) est écarté pour une raison valable ; un lot refusé deux
 * fois, ou lancé et fini sans être intégré, est noté dans `ecartes` : si la place reste libre, c'est un trou, avec cette cause.
 */
/** Lancé et fini (ou vu fini ailleurs) sans être intégré : noté « à intégrer » ; L1096 : intégré par le moteur (L1167/t4), il n'attend plus rien. */
function aIntegrer(p: Passage, cle: string, lot: Lot, lance: Lance | undefined, vu: 'en cours' | 'fini' | undefined): boolean {
  if (!lance?.fini && vu !== 'fini') return false;
  if (lance?.integration?.sha) return true;
  p.ecartes.set(cle, `${lot.id} lancé, run fini : à intégrer${lance?.fini ? ` (fini à ${lance.fini.slice(11, 16)} UTC sur ${lance.machine})` : ''}`);
  return true;
}

/** Ce que les machines montrent du lot ; L1290 : undefined quand elles n'en montrent que des runs finis d'un passage clos (lot récurrent). */
function vuAilleurs(p: Passage, cle: string, lot: Lot): 'en cours' | 'fini' | undefined {
  const vu = p.vusAilleurs.get(cle);
  return vu === 'fini' && (p.debutsFinis.get(cle) ?? [undefined]).every((d) => runOfPastPass(lot, d)) ? undefined : vu;
}

function ecarte(p: Passage, m: MachineMoteur, projet: string, lot: Lot): boolean {
  const cle = cleLot(projet, lot.id);
  const oui = juger(p, m, projet, lot);
  // L1303 : gardé dans l'état avec l'heure, pour que `cadence suivant` nomme le lot ; retiré dès qu'un passage ne l'écarte plus
  const cause = p.ecartes.get(cle);
  p.etat.ecartes ??= {};
  if (cause === undefined) delete p.etat.ecartes[cle];
  else p.etat.ecartes[cle] = { a: iso(p.now), cause };
  return oui;
}

function juger(p: Passage, m: MachineMoteur, projet: string, lot: Lot): boolean {
  const cle = cleLot(projet, lot.id);
  if (p.refusesIci.has(cle) || horsMoteur(lot) !== null || !permise(p.cfg, projet, m.id)) return true;
  // le dernier lancement du lot (L1104 : une correction en est un autre) ; L1290 : fini dans un passage clos d'un lot récurrent, il ne compte plus
  const lance = p.etat.lances.filter((l) => cleLot(l.projet, l.lot) === cle && !(l.fini && runOfPastPass(lot, l.a))).at(-1);
  if (lance && correctionEnAttente(p.etat, lance)) {
    if (p.attend.has(cle)) return true; // L1211 : elle attend un run ou un lot, dit dans `attentes` (raison valable)
    p.ecartes.set(cle, `${lot.id} non conforme : correction en tête, en attente d'une machine qui déclare corriger et d'un dépôt libre`);
    return true;
  }
  const vu = vuAilleurs(p, cle, lot);
  // second avis de la revue L1096 : le dernier lancement court encore (sa machine est peut-être illisible) — un ancien run fini du lot vu ailleurs
  // ne fait pas de lui un lot « à intégrer » (et `fini` n'est lu que d'un lancement fini)
  if ((lance && !lance.fini) || aIntegrer(p, cle, lot, lance, vu)) return true;
  if (vu) return true;
  if (sansSesPieces(p, m, projet, lot, 'partout')) return true;
  if ((p.etat.refus[cle] ?? 0) < REFUS_MAX) return false;
  p.ecartes.set(cle, `${lot.id} refusé ${p.etat.refus[cle]} fois (cadence moteur oublier ${cle})`);
  question(p, `refus:${cle}`, { projet, lot: lot.id, cause: `lancement refusé ${p.etat.refus[cle]} fois : lot sauté (cadence moteur oublier ${cle} pour le reprendre)` });
  return true;
}

/** L1303 : un lot écarté qui n'est plus prêt à ce passage (démarré, clos, retiré du plan) n'est plus gardé comme écarté. */
function oublierEcartes(p: Passage): void {
  const prets = new Set(p.entries.flatMap((e) => (e.prets ?? e.row.free ?? []).map((l) => cleLot(e.row.project, l.id))));
  p.etat.ecartes = Object.fromEntries(Object.entries(p.etat.ecartes ?? {}).filter(([cle]) => prets.has(cle)));
}

/**
 * L1187 : le lot cite des pièces hors de son dépôt que la machine ne peut pas lui passer : noté dans `ecartes`, la cause du trou de cette machine.
 * `partout` : seulement si aucune de ses machines ne le peut (le moteur ne le tirera pas) ; `ici` : une autre le tirera.
 */
function sansSesPieces(p: Passage, m: MachineMoteur, projet: string, lot: Lot, ou: 'partout' | 'ici'): boolean {
  const cle = cleLot(projet, lot.id);
  const dir = dirDe(p, projet);
  const pieces = piecesDuLot(lot, resolve(gitRoot(dir) ?? dir), dirname(p.cfg.file));
  const ailleurs = ou === 'partout' && p.cfg.machines.some((x) => permise(p.cfg, projet, x.id) && sansPieces(x, pieces) === null);
  const raison = ailleurs ? null : sansPieces(m, pieces);
  if (raison) p.ecartes.set(cle, `${lot.id} ${raison}`);
  else p.ecartes.delete(cle);
  return raison !== null;
}

/** Lit l'état de chaque machine, une fois par passage. */
function lireMachines(p: Passage): Map<string, EtatMachine> {
  const projets = projetsParRacine(p.entries);
  return new Map(p.cfg.machines.map((m) => [m.id, etatMachine(m, { cwd: dirname(p.cfg.file), env: p.env, home: p.home, projets })]));
}


/** Le lot d'un run vu ailleurs : en cours l'emporte sur fini ; le début d'un run fini dit s'il est d'un passage clos (L1290). */
function noterLotVu(p: Passage, cle: string, r: RunVu): void {
  if (p.vusAilleurs.get(cle) !== 'en cours') p.vusAilleurs.set(cle, r.fini ? 'fini' : 'en cours');
  if (r.fini) p.debutsFinis.set(cle, [...(p.debutsFinis.get(cle) ?? []), debutDuRun(r, p.etat.lances)]);
}

/** Un run vu sur `machine` : il compte au plafond de son dépôt (L1096), son lot n'est pas tiré, sa question est signalée une fois ; rend la clé de sa question. */
function noterRun(p: Passage, machine: string, r: RunVu, avant: Record<string, Demandeur[]>): string | null {
  // un run fini dont le lead a oublié le lot ne le retient plus (reconnu par son id)
  if (r.fini && r.id && p.etat.runsIgnores.includes(r.id)) return null;
  for (const lot of lotsDuRun(r)) noterLotVu(p, cleLot(r.projet, lot), r); // L1346 : chaque lot d'une fournée
  if (r.fini) return null;
  const quoi = `run ${r.lot ? `${lotsDits(r)} ` : ''}en cours sur ${machine}${r.id ? ` (${r.id})` : ''}`;
  ajouterRun(p.ailleurs, r.projet, { ...(r.lot ? { lot: r.lot } : {}), ...champLots(r), ...(r.id ? { id: r.id } : {}), machine, quoi });
  return r.question ? noterQuestion(p, machine, r, r.question, avant) : null;
}

/** Les runs vus sur les machines, puis les lots lancés par le moteur que leur machine ne montre pas encore : chacun compte dans son dépôt une fois. */
function noterRuns(p: Passage, vues: Map<string, EtatMachine>): void {
  const questions = new Set<string>();
  ignorerOublies(p, vues);
  // les runs qui posent une question sont relus à chaque passage : l'état dit ceux de maintenant (L1138)
  const avant = p.etat.demandeurs ?? {};
  delete p.etat.demandeurs;
  for (const [machine, v] of vues) {
    if ('erreur' in v) {
      for (const q of reporterDemandeurs(p.etat, machine, avant)) questions.add(q);
      continue;
    }
    for (const r of v.runs) {
      const q = noterRun(p, machine, r, avant);
      if (q) questions.add(q);
    }
  }
  // une question répondue sort de la liste : la suivante du même run sera signalée
  p.etat.questions = p.etat.questions.filter((q) => !q.startsWith('question:') || questions.has(q));
  for (const l of p.etat.lances.filter((x) => !x.fini)) {
    ajouterRun(p.ailleurs, l.projet, { lot: l.lot, ...(l.run ? { id: l.run } : {}), machine: l.machine, quoi: `${l.lot} lancé sur ${l.machine} à ${l.a.slice(11, 16)} UTC` });
  }
}

/**
 * Les lots oubliés par le lead (`cadence moteur oublier`) : les runs finis que les machines montrent pour eux, reconnus par leur id, ne
 * retiendront plus le lot (un run fini sans id le retient toujours). L1346 : oublier un lot d'une fournée oublie son run, donc tous ses lots. L'oubli est consommé quand toutes les machines ont été lues.
 */
function ignorerOublies(p: Passage, vues: Map<string, EtatMachine>): void {
  if (!p.etat.oublies.length) return;
  for (const v of vues.values()) {
    if ('erreur' in v) continue;
    for (const r of v.runs) {
      if (r.fini && r.id && lotsDuRun(r).some((lot) => p.etat.oublies.includes(cleLot(r.projet, lot))) && !p.etat.runsIgnores.includes(r.id)) p.etat.runsIgnores.push(r.id);
    }
  }
  if ([...vues.values()].every((v) => !('erreur' in v))) p.etat.oublies = [];
}

/**
 * Places prises sur la machine : ses runs en cours, plus les lots lancés par le moteur qu'elle ne montre pas encore pendant la grâce
 * (après, `recupererFinis` les a passés finis) — la règle du lead (`runsVivantsParMachine`), L1049.
 */
function prises(p: Passage, m: MachineMoteur, runs: RunVu[]): { enCours: number; enGrace: number } {
  return { enCours: enCours(runs).length, enGrace: enGraceNonVus(p.etat.lances, m.id, runs, { grace: p.cfg.grace, now: p.now, minutes: minutesEntre }).length };
}
const total = (c: { enCours: number; enGrace: number }): number => c.enCours + c.enGrace;

/**
 * Pourquoi la machine est écartée par les sondes (raison valable), null si elle est froide ou non jugée ; `inconnue` : sondes illisibles
 * (pas une raison valable) ; `sousPlafond` : les runs qu'elle peut encore prendre sous son plafond de runs (L1049), d'après le compte retenu
 * par le jugement (le plus haut entre la sonde et les places prises vues ici).
 */
function chaleur(d: Disponibilite | null, id: string): { chaude?: string; inconnue?: string; sousPlafond?: number } {
  if (!d) return {};
  if (d.erreur) return { inconnue: `chaleur inconnue : ${d.erreur}` };
  const m = d.machines.find((x) => x.id === id);
  if (m?.raisons.length) return { chaude: `${m.raisons.every(raisonDeRuns) ? 'plafond de runs' : 'machine chaude'} : ${m.raisons.join(', ')}` };
  return m?.plafondRuns !== undefined && m.runs != null ? { sousPlafond: m.plafondRuns - m.runs } : {};
}

/**
 * Les projets que le tirage a sautés sans raison valable, avec leur cause : ceux de `cadence suivant` tenus par autre chose que des runs (tâche,
 * livraison, porte, banc ; plan illisible, porte refusée), et les lots que le moteur a écartés (refusé deux fois, lancé et fini à intégrer,
 * correction en attente d'une machine qui déclare corriger ou d'un dépôt tenu ; L1211 : celle qui attend un run ou un lot est dans `attentes`).
 * Vide : la place libre a une raison valable ; sinon c'est un trou. L1096 (D-75) : un dépôt plein (ses runs au plafond
 * `parDepot`) et un lot en cours qui attend sa revue ou tourne ne sont plus des trous : ils attendent un consommateur (`attentes`).
 */
function sautes(p: Passage, s: Pick<Suivant, 'skipped'>): Saute[] {
  return [
    ...s.skipped.filter((k) => !k.plein).map((k) => ({ projet: k.project, cause: k.reason })),
    ...[...p.ecartes].map(([cle, cause]) => ({ projet: cle.slice(0, cle.lastIndexOf(':')), cause })),
  ];
}

/** L1096 : ce qui attend un consommateur (dépôt plein, lot en revue, rendu ou qui tourne), dit dans la raison valable d'une place libre. */
const attentes = (s: Pick<Suivant, 'skipped' | 'waiting'>, attend: Map<string, string>): string[] => [
  ...s.skipped.filter((k) => k.plein).map((k) => `${k.project} (${k.reason})`), ...s.waiting.map((w) => `${w.project}:${w.reason}`),
  ...[...attend].map(([cle, raison]) => `${cle} correction en attente (${raison})`),
];

/** « alpha (dépôt tenu : …) ; beta (plan illisible : …) » */
const texteSautes = (l: Saute[]): string => l.map((x) => `${x.projet} (${x.cause})`).join(' ; ');

/** Ce qui reste d'une machine après le remplissage : places libres, et pourquoi (raison valable `vide`, ou trou `trou` avec les projets sautés). */
interface Reste {
  reste: number;
  vide?: string;
  trou?: string;
  sautes?: Saute[];
  /** L1250 : un run a buté sur le quota pendant le passage : plus de lancement, raison valable. */
  mur?: string;
}

/** Plus de lot à tirer : un refus de ce passage ou un projet sauté laisse un trou ; sinon la place libre a une raison valable. */
function sansLot(p: Passage, s: Suivant, reste: number, refus: string | undefined): Reste {
  const sa = sautes(p, s);
  if (refus) return { reste, trou: refus, sautes: sa };
  if (sa.length) return { reste, trou: `aucun lot tirable, projets sautés : ${texteSautes(sa)}`, sautes: sa };
  const at = attentes(s, p.attend);
  return { reste, vide: `${s.reason ?? 'aucun lot tirable'}${at.length ? ` ; en attente : ${at.join(' ; ')}` : ''}` };
}

/**
 * L1049 : le lancement en échec a-t-il pu démarrer le run ? Oui pour un délai dépassé (groupe tué, le run a pu partir) et pour le code 255
 * de ssh (connexion coupée avant ou après le démarrage) ; non pour un refus franc (code 1, 127, refus de la garde, commande non formée).
 */
const aPuDemarrer = (echec: Echec): boolean => echec.delai === true || sshCoupe(echec);

/**
 * Un lancement refusé : compté, journalisé, dit ; sa cause va dans `refusesIci`. Après un délai, plus rien n'est tiré sur la machine. L1168 : un 255
 * de ssh ne compte aucun refus au lot, il met la machine en pause.
 */
function noterRefus(p: Passage, m: MachineMoteur, x: { projet: string; lot: string }, echec: Echec): void {
  const cle = cleLot(x.projet, x.lot);
  p.refusesIci.set(cle, echec.cause);
  if (sshCoupe(echec)) return mettreEnPause(p, m.id, x, echec.cause);
  p.etat.refus[cle] = (p.etat.refus[cle] ?? 0) + 1;
  // un lancement qui a pu démarrer n'est pas encore un refus (docs/moteur.md) : `douteux`, puis `lance` s'il est vu, `refus` s'il ne l'est jamais
  journaliser(p.home, { a: iso(p.horloge()), type: aPuDemarrer(echec) ? 'douteux' : 'refus', machine: m.id, ...x, cause: echec.cause });
  const suite = echec.delai ? `plus de lancement sur ${m.id} à ce passage` : 'lot suivant';
  p.lignes.push(`refusé ${cle} sur ${m.id} (${p.etat.refus[cle]}/${REFUS_MAX}) : ${echec.cause} — ${suite}`);
}

/** L1073 : pourquoi rien n'est lancé sur `m` à cause de sa cadence (identité relue des deux côtés à chaque appel, jamais gardée), ou null. */
const ecartDeCadence = (p: Passage, m: MachineMoteur): string | null => ecartDeVersion(m, p.identite, { cwd: dirname(p.cfg.file), env: p.env });

/**
 * Ce qui arrête la machine avant un lancement : sa cadence a changé (L1073, relue après le premier lancement : `encore`), ou un run a buté
 * sur le quota depuis la lecture des machines — pendant un lancement sur cette machine ou sur une autre (L1250 : le mur est relu au
 * registre avant CHAQUE lancement, noté à l'état et au journal, et vaut pour les machines suivantes du passage).
 */
function arretAvantLancement(p: Passage, m: MachineMoteur, encore: boolean): Pick<Reste, 'trou' | 'mur'> | null {
  const ecart = encore ? ecartDeCadence(p, m) : null;
  if (ecart) return { trou: ecart };
  const mur = murRelu(p.cfg, p.home, p.horloge());
  if (!mur) return null;
  p.lignes.push(...noterMur(p, mur));
  p.mur = raisonDuMur(mur, p.now);
  return { mur: p.mur };
}

/**
 * Tire et lance des lots sur la machine jusqu'à remplir `libres` places ; rend ce qui reste libre et pourquoi. Un lancement refusé passe
 * au lot suivant ; un lancement sans réponse dans le délai de la machine (groupe tué), ou coupé par ssh (L1168 : machine en pause), arrête la
 * machine pour ce passage : un second lot n'y est pas tiré. Plus de lot : raison valable seulement si aucun projet n'a été sauté. `douteux` : les places prises par un lancement
 * en échec qui a pu démarrer.
 * L1073 : la cadence de la machine est relue avant chaque lancement après le premier (la première, par `passerMachine`) : un lancement dure
 * jusqu'au délai de la machine, la machine a pu changer de code entre deux.
 */
function remplir(p: Passage, m: MachineMoteur, libres: number): Reste & { douteux: number } {
  let reste = libres;
  let douteux = 0;
  let refus: string | undefined;
  let essais = 0;
  while (reste > 0) {
    const arret = arretAvantLancement(p, m, essais++ > 0);
    if (arret) return { reste, ...arret, douteux };
    const { corr, s, next } = tirer(p, m);
    if (!next) return { ...sansLot(p, s!, reste, refus), douteux };
    const echec = lancer(p, m, next, corr);
    if (echec === null || aPuDemarrer(echec)) reste--;
    if (echec === null) continue;
    refus = `lancement de ${cleLot(next.project, next.lot)} refusé : ${p.refusesIci.get(cleLot(next.project, next.lot))}`;
    if (aPuDemarrer(echec)) douteux++;
    if (sshCoupe(echec)) return { reste, trou: raisonDePause(p, m.id)!, douteux };
    // une correction n'a pas de tirage : aucun projet sauté
    if (echec.delai) return { reste, trou: refus, sautes: sautes(p, s ?? { skipped: [] }), douteux };
  }
  return { reste, douteux };
}

/**
 * Le prochain lancement de la machine : L1104, une correction après une revue non conforme (en tête, avant tout lot du tirage), sinon le lot que
 * rend `cadence suivant` (`s`, null quand c'est une correction).
 */
function tirer(p: Passage, m: MachineMoteur): { corr?: Correction; s: Suivant | null; next: Lancable | null } {
  p.ecartes.clear();
  p.attend.clear();
  const corr = correctionEnTete({ ...p, parDepot: p.cfg.parDepot, permise: (projet) => permise(p.cfg, projet, m.id), dirDe: (projet) => dirDe(p, projet) }, m);
  if (corr) return { corr, s: null, next: corr.next };
  const s = prochainLot(p.parent, p.today, {
    cap: Number.POSITIVE_INFINITY, env: p.env, now: p.now, entries: p.entries, ailleurs: p.ailleurs, parDepot: p.cfg.parDepot,
    ecarte: (projet, lot) => ecarte(p, m, projet, lot) || sansSesPieces(p, m, projet, lot, 'ici'),
  });
  return { s, next: s.next };
}

/** Ce qu'un lancement lit du lot à lancer. */
type Lancable = Pick<NonNullable<Suivant['next']>, 'project' | 'lot' | 'dir' | 'kind' | 'title'>;

/**
 * Joue la commande `lancer` (ou `corriger`) de la machine avec ses valeurs. L1187 : les pièces du lot, plan relu à cet instant ; une pièce disparue
 * depuis le tirage : rien n'est lancé (une correction a sa revue, elle part avec les pièces qui restent).
 */
function jouerLancement(p: Passage, m: MachineMoteur, x: Lancable, corr?: Correction): Echec | null {
  const { project: projet, lot, dir } = x;
  const lues = piecesAuPlan(dir, lot, dirname(p.cfg.file));
  const sans = corr ? null : sansPieces(m, lues);
  if (sans) return { cause: sans };
  // L930 : le lot vient du tirage dans l'ordre priority: ; CADENCE_RUN_ORDRE dit à la garde de cadence run de ne pas le refaire (lancement local)
  const valeurs = { projet, lot, dir, machine: m.id, pieces: optionsPieces(lues), ...(corr ? { revue: corr.revue, correction: corr.mode } : {}) };
  return jouer(corr ? m.corriger! : m.lancer, valeurs, { cwd: dir, env: { ...p.env, CADENCE_RUN_ORDRE: 'moteur' }, delaiS: m.delai });
}

/**
 * Lance un lot sur la machine ; rend l'échec du lancement, ou null. Revues L1049 du 11-12 : le lot est écrit dans l'état AVANT que la commande
 * joue, « en lancement » (`enLancement` : ce passage) et daté de l'heure réelle, pas du début du passage. La commande peut attendre `delai`
 * (600 s), plus que la grâce : `cadence suivant` et le plafond de runs, qui lisent l'état sans verrou, comptent ce lot tant qu'il est en
 * lancement. Au retour il n'est plus en lancement et sa grâce part de là : lancé (code 0), retiré (refus franc), ou gardé `douteux` (code 255,
 * délai : il a pu démarrer, il tient sa place et son dépôt, avec ou sans plafond).
 */
function lancer(p: Passage, m: MachineMoteur, x: Lancable, corr?: Correction): Echec | null {
  const { project: projet, lot, dir } = x;
  const l: Lance = { projet, lot, machine: m.id, a: iso(p.horloge()), depot: resolve(gitRoot(dir) ?? dir), enLancement: porteurIci() };
  if (corr) l.corrige = corr.de.correction!.n;
  p.etat.lances.push(l);
  ecrireEtat(p.home, p.etat);
  const echec = jouerLancement(p, m, x, corr);
  delete l.enLancement;
  l.a = iso(p.horloge());
  if (!echec || parvenu(echec)) leverPause(p, m.id);
  if (!echec) {
    ajouterRun(p.ailleurs, projet, { lot, machine: m.id, quoi: `${lot} lancé sur ${m.id} à l'instant` });
    journaliser(p.home, { a: l.a, type: 'lance', machine: m.id, projet, lot });
    ecrireEtat(p.home, p.etat);
    const quoi = corr ? 'correction' : 'lancé';
    p.lignes.push(`${quoi} ${cleLot(projet, lot)} sur ${m.id}${x.kind === 'en cours' ? ' (en cours sans run ni commit : à reprendre)' : ''} · ${x.title}`);
    return null;
  }
  noterRefus(p, m, { projet, lot }, echec);
  if (aPuDemarrer(echec)) {
    l.douteux = echec.cause;
    if (sshCoupe(echec)) l.sansRefus = true;
    ajouterRun(p.ailleurs, projet, { lot, machine: m.id, quoi: `${lot} lancé sur ${m.id} à l'instant (lancement en échec, le run a pu démarrer)` });
  } else p.etat.lances = p.etat.lances.filter((y) => y !== l);
  // L1104 : une correction refusée franchement REFUS_MAX fois monte au lead
  if (corr) apresCorrection(p, corr, echec);
  ecrireEtat(p.home, p.etat);
  return echec;
}

/**
 * Ouvre, prolonge, signale ou referme le trou de la machine ; `cause` null : pas de trou (machine pleine, ou raison valable). Chaque
 * trou est journalisé à son ouverture, à son signal et à sa fermeture, avec les projets sautés par le tirage (`sautes`).
 */
function majTrou(p: Passage, machine: string, cause: string | null, sautes: Saute[] = []): void {
  const ouvert = p.etat.trous[machine];
  if (cause === null) return fermerTrou(p, machine);
  const avec = sautes.length ? { sautes } : {};
  const t: Trou = { depuis: ouvert?.depuis ?? iso(p.now), cause, ...avec, ...(ouvert?.signale ? { signale: true } : {}) };
  if (!ouvert) journaliser(p.home, { a: t.depuis, type: 'ouverture', machine, cause, ...avec });
  const duree = minutesEntre(t.depuis, p.now);
  if (!t.signale && duree >= p.cfg.signal) {
    t.signale = true;
    journaliser(p.home, { a: iso(p.now), type: 'signal', machine, cause, ...avec, minutes: duree });
    p.lignes.push(`⚠ trou de ${duree} min sur ${machine} (place libre, heure ouverte, sans raison valable) : ${cause}`);
  }
  p.etat.trous[machine] = t;
}

/** Referme le trou ouvert de la machine, s'il y en a un : journalisé avec son début, sa cause, ses projets sautés et ses minutes. */
function fermerTrou(p: Passage, machine: string): void {
  const t = p.etat.trous[machine];
  if (!t) return;
  const minutes = minutesEntre(t.depuis, p.now);
  journaliser(p.home, { a: t.depuis, type: 'trou', machine, cause: t.cause, ...(t.sautes?.length ? { sautes: t.sautes } : {}), minutes });
  delete p.etat.trous[machine];
}

/** Une machine : ses places, ce qui la laisse libre, les lancements ; la ligne qui le dit et le trou à jour. */
function passerMachine(p: Passage, m: MachineMoteur, v: EtatMachine, d: () => Disponibilite | null, ouverte: boolean): void {
  if ('erreur' in v) {
    p.lignes.push(`machine ${m.id} : ${v.erreur}`);
    majTrou(p, m.id, ouverte ? v.erreur : null);
    return;
  }
  const c0 = prises(p, m, v.runs);
  const pris = total(c0);
  const libres = m.places - pris;
  const etatLigne = `machine ${m.id} : ${pris}/${m.places} places prises`;
  const libre = (raison: string, trou: string | null): void => {
    p.lignes.push(`${etatLigne} — libre, ${raison}`);
    majTrou(p, m.id, trou);
  };
  // L1168 : la place que tient un lancement coupé par ssh ne travaille pas : la machine en pause reste un trou, signalé au lead
  const pause = raisonDePause(p, m.id);
  if (libres <= 0) {
    p.lignes.push(etatLigne);
    return majTrou(p, m.id, ouverte && !p.mur && c0.enCours < m.places ? pause : null);
  }
  // L1250 : un run attend le quota : un lot lancé buterait sur le même mur ; raison valable, pas un trou
  if (p.mur) return libre(p.mur, null);
  if (!ouverte) return libre('heure fermée', null);
  if (pause && essaiPasDu(p, m.id, p.now)) return libre(pause, pause);
  const c = chaleur(d(), m.id);
  if (c.chaude) return libre(c.chaude, null);
  if (c.inconnue) return libre(c.inconnue, c.inconnue);
  // L1073 : relue à chaque passage, jamais gardée : une machine mise à jour entre deux passages est vue au suivant
  const version = ecartDeCadence(p, m);
  if (version) return libre(version, version);
  remplirMachine(p, m, { pris, libres, sousPlafond: c.sousPlafond });
}

/**
 * Remplit les places libres d'une machine froide à l'heure ouverte, et dit ce qui reste. L1049 : sous un plafond de runs, pas plus de
 * lancements qu'il n'en reste sous le plafond (la sonde peut voir plus de runs que l'état). Les places dites prises sont celles que le
 * passage suivant comptera : runs vus, lots lancés, lancements en échec qui ont pu démarrer ; « plafond de runs atteint » seulement quand
 * c'est le plafond, pas les places, qui a borné les lancements.
 */
function remplirMachine(p: Passage, m: MachineMoteur, o: { pris: number; libres: number; sousPlafond: number | undefined }): void {
  const permis = Math.min(o.libres, o.sousPlafond ?? o.libres);
  const r = remplir(p, m, permis);
  // L1096 : les places dites prises comptent les lancements de ce passage, aussi quand la place qui reste a une raison valable
  const prises = `machine ${m.id} : ${o.pris + permis - r.reste}/${m.places} places prises${texteDouteux(r.douteux)}`;
  if (r.vide || r.mur) {
    p.lignes.push(`${prises} — libre, ${r.mur ?? `plan sans lot tirable (${r.vide})`}`);
    return majTrou(p, m.id, null);
  }
  if (r.reste === 0) {
    const laissees = o.libres - permis;
    const s = laissees > 1 ? 's' : '';
    p.lignes.push(`${prises}${laissees > 0 ? ` — plafond de runs atteint (${laissees} place${s} laissée${s} libre${s})` : ''}`);
    return majTrou(p, m.id, raisonDePause(p, m.id));
  }
  const cause = r.trou ?? 'place libre sans lancement';
  p.lignes.push(`${prises} — ${r.reste} libre, trou : ${cause}`);
  if (r.trou?.startsWith('lancement') && r.sautes?.length) p.lignes.push(`  projets sautés : ${texteSautes(r.sautes)}`);
  majTrou(p, m.id, cause, r.sautes ?? []);
}

/** La place prise sans run sûr, ou rien ; une au plus par passage : un délai dépassé, ou une coupure de ssh (L1168), arrête la machine. */
const texteDouteux = (n: number): string => (n === 0 ? '' : `, dont ${n} par un lancement en échec qui a pu démarrer`);

/**
 * Un passage du moteur depuis le dossier parent `parent` (`now` : son début ; `horloge` : l'heure réelle, lue à chaque lancement) : lit la clé
 * `moteur:` (refus sans elle), prend le verrou du passage (un autre passage
 * vivant : rien, la ligne le dit), lit les machines, récupère les runs finis, remplit les places libres des machines froides aux heures ouvertes,
 * met les trous à jour et écrit l'état. Rend les lignes à imprimer.
 */
export function passage(
  parent: string, today: Day,
  o: { env: NodeJS.ProcessEnv; now: Date; horloge: () => Date; home: string; depth?: number; identite?: () => string; lancerRevue?: LancerRevue; cli?: Cli },
): string[] {
  const cfg = trouverMoteur(parent);
  if (!cfg) throw new RafError(`moteur : aucune clé moteur: dans le cadence.yaml de ${parent} ni de ses parents (docs/moteur.md)`);
  const rendre = prendreVerrou(o.home);
  if (!rendre) return ['passage déjà en cours (verrou du moteur tenu par un processus vivant) : rien'];
  try {
    const p: Passage = {
      parent, today, now: o.now, horloge: o.horloge, env: o.env, home: o.home, cfg, etat: lireEtat(o.home),
      entries: leadTourEntries(parent, today, undefined, o.depth, 'tirage'),
      lignes: [], ailleurs: new Map(), vusAilleurs: new Map(), debutsFinis: new Map(), refusesIci: new Map(),
      attend: new Map(), ecartes: new Map(), identite: o.identite,
    };
    partirDe(p.etat, resolve(parent)); // L1303 : les noms de projet des clés de l'état partent d'ici
    // L1112 : un gel de release fini (tag publié, 6 h sans écriture) est retiré à chaque passage, lot à intégrer ou non : l'intégrateur du
    // dossier parent ne lit que l'existence du fichier
    for (const e of p.entries) if (e.dir) gelActif(e.dir, p.now);
    reprendreLancements(p);
    let vues = lireMachines(p);
    nommerRuns(p, vues);
    recupererFinis(p, vues);
    noterRuns(p, vues);
    // L1167/t2 : avec le salon, chaque run fini est relu par une session jetable (au plus moteur.revues à la fois)
    if (cfg.revues > 0 && readLeadSalon(parent) === 'on') {
      revues({ ...p, places: murEnVigueur(vues, p) ? 0 : cfg.revues, dirDe: (projet) => dirDe(p, projet), lancer: o.lancerRevue ?? lancerDetache });
      // L1167/t4 : une revue conforme est intégrée (report, tests ciblés, raf review + done, commit du plan) ; au salon, INTÉGRÉ ou SUITE
      // L1325 : le mur est relu quand une éval (facturée) va être jouée, les tests ciblés ont pu tenir des minutes
      const murCourant = (): Mur | null => murEnVigueur(vues, { now: o.horloge(), etat: p.etat }) ?? murRelu(cfg, o.home, o.horloge());
      if (integrations({ ...p, murCourant, dirDe: (projet) => dirDe(p, projet), cli: o.cli, corrige: cfg.machines.some((m) => m.corriger) }) > 0) {
        // les tests ciblés ont pu tenir des minutes : l'heure, le plan et les places sont relus avant tout lancement
        p.now = o.horloge();
        p.entries = leadTourEntries(parent, today, undefined, o.depth, 'tirage');
        vues = lireMachines(p);
        nommerRuns(p, vues);
        recupererFinis(p, vues);
        noterRuns(p, vues);
      }
    }
    // L1250 : tant qu'un run attend la remise à zéro du quota, aucun lancement (ni lot, ni correction, ni revue) ; dit une fois au journal
    const mur = murEnVigueur(vues, p); // sur les machines telles que relues en dernier ; une machine illisible : le mur noté tient
    p.lignes.push(...noterMur(p, mur));
    if (mur) p.mur = raisonDuMur(mur, p.now);
    oublierEcartes(p);
    const ouverte = heureOuverte(cfg.heures, p.now);
    // les sondes ne sont lues qu'une fois, et seulement si une machine a une place libre à l'heure ouverte
    const sondes: { lu?: Disponibilite | null } = {};
    // L1049 : le plafond de runs de lancement: compte les places prises vues ici (runs en cours, lots lancés pas encore montrés)
    const runs = new Map(cfg.machines.map((m): [string, { enCours: number; enGrace: number } | string] => {
      const v = vues.get(m.id)!;
      return [m.id, 'erreur' in v ? v.erreur : prises(p, m, v.runs)];
    }));
    const d = (): Disponibilite | null => {
      if (!('lu' in sondes)) sondes.lu = disponibilite(parent, o.env, { runs });
      return sondes.lu ?? null;
    };
    for (const m of pausesEnDernier(p, cfg.machines)) passerMachine(p, m, vues.get(m.id)!, d, ouverte);
    ecrireEtat(o.home, p.etat);
    return p.lignes;
  } finally {
    rendre();
  }
}

const hhmm = (a: string): string => `${a.slice(11, 16)} UTC`;

/**
 * Les lignes du moteur dans `cadence lead tour` : les trous ouverts (sinon le dernier trou refermé) avec leur cause, puis chaque FINI non
 * lu. Rien quand le moteur n'a jamais tourné sous `home`.
 */
export function tourMoteurLignes(home: string, now: Date): string[] {
  if (!moteurConnu(home)) return [];
  const e = lireEtat(home);
  const lignes = Object.entries(e.trous).map(([m, t]) => `moteur : trou ouvert sur ${m} depuis ${hhmm(t.depuis)} (${minutesEntre(t.depuis, now)} min) : ${t.cause}`);
  if (!lignes.length) {
    const dernier = lireJournal(home).filter((x) => x.type === 'trou').at(-1);
    if (dernier) lignes.push(`moteur : dernier trou sur ${dernier.machine ?? '?'} le ${dernier.a.slice(0, 10)} à ${hhmm(dernier.a)}, ${dernier.minutes ?? 0} min : ${dernier.cause ?? '?'}`);
    else lignes.push('moteur : aucun trou');
  }
  for (const l of e.lances.filter((x) => x.fini && !x.lu)) {
    lignes.push(`moteur : FINI non lu ${l.projet}:${l.lot} sur ${l.machine}${l.run ? ` (run ${l.run})` : ''} à ${hhmm(l.fini!)} — cadence moteur lu ${l.projet}:${l.lot}`);
  }
  return lignes;
}
