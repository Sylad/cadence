// Le moteur de lots (L1081, D-71) : un passage, joué périodiquement (minuteur), occupe les places libres des machines déclarées (clé `moteur:`)
// avec les lots que rend `cadence suivant`, seul responsable de l'ordre ; le moteur ne fait que boucher les trous. Il voit les runs de chaque
// machine (runs délégués compris, qui tiennent leur dépôt), ne relance jamais un lot qu'il a lancé, passe au lot suivant quand un lancement
// est refusé, saute un lot refusé deux fois, ne tire ni un lot de banc ni un lot dont le travail est dans un autre dépôt, récupère les runs finis
// et signale au lead chaque trou de plus de `signal` minutes avec sa cause et les projets sautés. Un run se reconnaît par son id, jamais par
// son lot. L'état est sur disque : un redémarrage ne perd rien.
import { dirname } from 'node:path';
import type { Day } from '../dates.js';
import { RafError, type Lot } from '../plan/plan-types.js';
import { leadTourEntries, type TourEntry } from './lead.js';
import { prochainLot, type Suivant } from './suivant.js';
import { disponibilite, type Disponibilite } from './lancement.js';
import { heureOuverte, trouverMoteur, type ConfigMoteur, type MachineMoteur } from './moteur-config.js';
import { ecartDeVersion, enCours, enGraceNonVus, etatMachine, jouer, projetsParRacine, vuSur, type Echec, type EtatMachine, type RunVu } from './moteur-machines.js';
import { gitRoot } from '../git.js';
import { identiteDuCode } from '../empreinte-du-code.js';
import { resolve } from 'node:path';
import {
  cleLot, ecrireEtat, journaliser, lireEtat, lireJournal, minutesEntre, moteurConnu, porteurIci, prendreVerrou,
  type EtatMoteur, type Lance, type Saute, type Trou,
} from './moteur-etat.js';

/** Un lot refusé ce nombre de fois n'est plus tiré (jusqu'à `cadence moteur oublier`). */
const REFUS_MAX = 2;

/** Pourquoi le moteur ne tire jamais ce lot (pur), ou null : lot de banc, travail dans un autre dépôt. */
export function horsMoteur(lot: Pick<Lot, 'title' | 'uses' | 'repos'>): string | null {
  if (lot.uses?.includes('banc') || /^banc\b/i.test(lot.title.trim())) return 'lot de banc : lancé par le lead sur la machine du banc';
  if (lot.repos?.length) return 'travail dans un autre dépôt (repos:) : se lance depuis ce dépôt-là';
  return null;
}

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
  /** projet → pourquoi il est tenu (run vu sur une machine, lot lancé à l'instant). */
  tenus: Map<string, string>;
  /** Lots vus sur une machine (en cours ou finis), lancés par d'autres que le moteur : jamais tirés ; `fini` : à intégrer. */
  vusAilleurs: Map<string, 'en cours' | 'fini'>;
  /** Lots refusés pendant ce passage : on passe au suivant. */
  refusesIci: Map<string, string>;
  /** Lots écartés du tirage sans raison valable (refusé deux fois, lancé et fini : à intégrer) → cause : ils font d'une place libre un trou. */
  ecartes: Map<string, string>;
  /** L1073 : l'identité du code du lead (`identiteDuCode`), appelée seulement pour une machine qui a la clé `version`. */
  identite: () => string;
}

const iso = (d: Date): string => d.toISOString();

/** Le dossier d'un projet du tour, sinon celui de la clé `moteur:`. */
const dirDe = (p: Passage, projet: string): string => p.entries.find((e) => e.row.project === projet)?.dir ?? dirname(p.cfg.file);

/**
 * Le lot est-il écarté du tirage du moteur ? Une question est signalée une fois pour un lot refusé deux fois. Un lot de banc ou d'un autre
 * dépôt est écarté pour une raison valable ; un lot refusé deux fois, ou lancé et fini sans être intégré, est noté dans `ecartes` : si la
 * place reste libre, c'est un trou, avec cette cause.
 */
function ecarte(p: Passage, projet: string, lot: Lot): boolean {
  const cle = cleLot(projet, lot.id);
  if (p.refusesIci.has(cle) || horsMoteur(lot) !== null) return true;
  const lance = p.etat.lances.find((l) => cleLot(l.projet, l.lot) === cle);
  if (lance?.fini || p.vusAilleurs.get(cle) === 'fini') {
    p.ecartes.set(cle, `${lot.id} lancé, run fini : à intégrer${lance ? ` (fini à ${lance.fini!.slice(11, 16)} UTC sur ${lance.machine})` : ''}`);
    return true;
  }
  if (lance || p.vusAilleurs.has(cle)) return true;
  if ((p.etat.refus[cle] ?? 0) < REFUS_MAX) return false;
  p.ecartes.set(cle, `${lot.id} refusé ${p.etat.refus[cle]} fois (cadence moteur oublier ${cle})`);
  question(p, `refus:${cle}`, { projet, lot: lot.id, cause: `lancement refusé ${p.etat.refus[cle]} fois : lot sauté (cadence moteur oublier ${cle} pour le reprendre)` });
  return true;
}

/** Signale une question au lead une seule fois (journal et sortie). */
function question(p: Passage, cle: string, ev: { projet: string; lot?: string; machine?: string; cause: string }): void {
  if (p.etat.questions.includes(cle)) return;
  p.etat.questions.push(cle);
  journaliser(p.home, { a: iso(p.now), type: 'question', ...ev });
  p.lignes.push(`? ${ev.projet}${ev.lot ? `:${ev.lot}` : ''}${ev.machine ? ` sur ${ev.machine}` : ''} : ${ev.cause}`);
}

/** Lit l'état de chaque machine, une fois par passage. */
function lireMachines(p: Passage): Map<string, EtatMachine> {
  const projets = projetsParRacine(p.entries);
  return new Map(p.cfg.machines.map((m) => [m.id, etatMachine(m, { cwd: dirname(p.cfg.file), env: p.env, home: p.home, projets })]));
}


/**
 * Donne à chaque lot lancé sans run connu l'id du run en cours que sa machine montre pour lui (même projet et même lot, id que ne porte
 * aucun autre lancement) : ensuite il se suit par cet id.
 */
function nommerRuns(p: Passage, vues: Map<string, EtatMachine>): void {
  const pris = new Set(p.etat.lances.flatMap((l) => (l.run ? [l.run] : [])));
  for (const l of p.etat.lances.filter((x) => !x.fini && !x.run)) {
    const v = vues.get(l.machine);
    if (!v || 'erreur' in v) continue;
    const r = enCours(v.runs).find((x) => x.id && !pris.has(x.id) && x.projet === l.projet && x.lot === l.lot);
    if (r?.id) {
      l.run = r.id;
      pris.add(r.id);
    }
  }
}

/**
 * Les lots lancés qui ne sont plus en cours sur leur machine passent finis, et sont récupérés : leur run montré fini (par son id), ou
 * absent de la machine après la grâce. Chaque FINI est dit une fois, reste « non lu » au tour jusqu'à `cadence moteur lu`.
 */
function recupererFinis(p: Passage, vues: Map<string, EtatMachine>): void {
  for (const l of p.etat.lances.filter((x) => !x.fini)) {
    const v = vues.get(l.machine);
    if (!v || 'erreur' in v) continue;
    if (vuSur(l, v.runs)) {
      confirmer(p, l);
      continue;
    }
    const montreFini = l.run !== undefined && v.runs.some((r) => r.id === l.run && r.fini);
    if (!montreFini && minutesEntre(l.a, p.now) < p.cfg.grace) continue;
    if (l.douteux) {
      retirerDouteux(p, l);
      continue;
    }
    l.fini = iso(p.now);
    journaliser(p.home, { a: l.fini, type: 'fini', machine: l.machine, projet: l.projet, lot: l.lot, ...(l.run ? { run: l.run } : {}) });
    p.lignes.push(`FINI ${l.projet}:${l.lot} sur ${l.machine}${l.run ? ` (run ${l.run})` : ''}, lancé à ${l.a.slice(11, 16)} UTC`);
    recuperer(p, l);
  }
}

/**
 * Un lancement en échec qui avait pu démarrer (`douteux`) est vu en cours sur sa machine : c'est un lancement comme un autre (journalisé
 * `lance`), et ce n'était pas un refus (son compte est rendu ; le journal n'a qu'une ligne `douteux` pour lui, jamais `refus`).
 */
function confirmer(p: Passage, l: Lance): void {
  if (!l.douteux) return;
  delete l.douteux;
  const cle = cleLot(l.projet, l.lot);
  if ((p.etat.refus[cle] ?? 0) > 1) p.etat.refus[cle]!--;
  else delete p.etat.refus[cle];
  journaliser(p.home, { a: iso(p.now), type: 'lance', machine: l.machine, projet: l.projet, lot: l.lot, ...(l.run ? { run: l.run } : {}) });
  p.lignes.push(`démarré ${cle} sur ${l.machine}${l.run ? ` (run ${l.run})` : ''} : le lancement en échec de ${l.a.slice(11, 16)} UTC avait bien démarré`);
}

/** La cause d'un lot repris d'un passage mort en plein lancement. */
const PASSAGE_ARRETE = 'passage arrêté pendant le lancement';

/**
 * Les lots restés « en lancement » dans l'état : ce passage tient le verrou, donc le passage qui les lançait est mort pendant la commande
 * (machine arrêtée, processus tué), même si son pid a été repris. Le run a pu démarrer ou non : le lot devient `douteux`, comme après un
 * code 255 (place et dépôt tenus pendant la grâce ; vu en cours : un lancement comme un autre ; jamais vu : retiré, ni FINI ni récupération).
 */
function reprendreLancements(p: Passage): void {
  for (const l of p.etat.lances.filter((x) => x.enLancement)) {
    delete l.enLancement;
    if (l.fini) continue;
    l.douteux = PASSAGE_ARRETE;
    const cle = cleLot(l.projet, l.lot);
    p.etat.refus[cle] = (p.etat.refus[cle] ?? 0) + 1;
    journaliser(p.home, { a: iso(p.now), type: 'douteux', machine: l.machine, projet: l.projet, lot: l.lot, cause: PASSAGE_ARRETE });
    p.lignes.push(`⚠ lancement de ${cle} sur ${l.machine} à ${l.a.slice(11, 16)} UTC interrompu (passage arrêté pendant la commande) : le run a peut-être démarré, vérifier sur ${l.machine}`);
  }
}

/**
 * Un lancement douteux que sa machine n'a jamais montré, la grâce passée : il n'a pas démarré. Ni FINI ni récupération ; le lot redevient
 * tirable, et c'est maintenant seulement qu'il est journalisé `refus` (à l'heure du lancement : le bilan le compte ce jour-là).
 */
function retirerDouteux(p: Passage, l: Lance): void {
  p.etat.lances = p.etat.lances.filter((x) => x !== l);
  journaliser(p.home, { a: l.a, type: 'refus', machine: l.machine, projet: l.projet, lot: l.lot, cause: `${l.douteux} — aucun run vu pendant la grâce` });
  p.lignes.push(`non démarré ${cleLot(l.projet, l.lot)} sur ${l.machine} : lancement en échec à ${l.a.slice(11, 16)} UTC, aucun run vu depuis (${p.cfg.grace} min de grâce) — de nouveau tirable`);
}

/** Joue la commande `recuperer` de la machine d'un lot fini, s'il y en a une ; un échec est journalisé et dit. */
function recuperer(p: Passage, l: Lance): void {
  const m = p.cfg.machines.find((x) => x.id === l.machine);
  if (!m?.recuperer) return;
  const dir = dirDe(p, l.projet);
  const erreur = jouer(m.recuperer, { projet: l.projet, lot: l.lot, dir, machine: l.machine }, { cwd: dir, env: p.env })?.cause;
  journaliser(p.home, {
    a: iso(p.now), type: 'recupere', machine: l.machine, projet: l.projet, lot: l.lot, ...(l.run ? { run: l.run } : {}), ...(erreur ? { cause: erreur } : {}),
  });
  if (erreur) p.lignes.push(`⚠ récupération de ${l.projet}:${l.lot} sur ${l.machine} en échec : ${erreur}`);
}

/** Un run vu sur `machine` : il tient son projet, son lot n'est pas tiré, sa question est signalée une fois ; rend la clé de sa question. */
function noterRun(p: Passage, machine: string, r: RunVu): string | null {
  // un run fini dont le lead a oublié le lot ne le retient plus (reconnu par son id)
  if (r.fini && r.id && p.etat.runsIgnores.includes(r.id)) return null;
  if (r.lot) {
    const cle = cleLot(r.projet, r.lot);
    if (p.vusAilleurs.get(cle) !== 'en cours') p.vusAilleurs.set(cle, r.fini ? 'fini' : 'en cours');
  }
  if (r.fini) return null;
  p.tenus.set(r.projet, r.lot ? `run ${r.lot} en cours sur ${machine}` : `run en cours sur ${machine}`);
  if (!r.question) return null;
  const cle = `question:${cleLot(r.projet, r.lot ?? '')}`;
  question(p, cle, { projet: r.projet, ...(r.lot ? { lot: r.lot } : {}), machine, cause: r.question });
  return cle;
}

/** Les runs vus sur les machines, puis les lots lancés par le moteur que leur machine ne montre pas encore : chacun tient son projet. */
function noterRuns(p: Passage, vues: Map<string, EtatMachine>): void {
  const questions = new Set<string>();
  ignorerOublies(p, vues);
  for (const [machine, v] of vues) {
    if ('erreur' in v) continue;
    for (const r of v.runs) {
      const q = noterRun(p, machine, r);
      if (q) questions.add(q);
    }
  }
  // une question répondue sort de la liste : la suivante du même run sera signalée
  p.etat.questions = p.etat.questions.filter((q) => !q.startsWith('question:') || questions.has(q));
  for (const l of p.etat.lances.filter((x) => !x.fini)) if (!p.tenus.has(l.projet)) p.tenus.set(l.projet, `${l.lot} lancé sur ${l.machine} à ${l.a.slice(11, 16)} UTC`);
}

/**
 * Les lots oubliés par le lead (`cadence moteur oublier`) : les runs finis que les machines montrent pour eux, reconnus par leur id, ne
 * retiendront plus le lot (un run fini sans id le retient toujours). L'oubli est consommé quand toutes les machines ont été lues.
 */
function ignorerOublies(p: Passage, vues: Map<string, EtatMachine>): void {
  if (!p.etat.oublies.length) return;
  for (const v of vues.values()) {
    if ('erreur' in v) continue;
    for (const r of v.runs) {
      if (r.fini && r.id && r.lot && p.etat.oublies.includes(cleLot(r.projet, r.lot)) && !p.etat.runsIgnores.includes(r.id)) p.etat.runsIgnores.push(r.id);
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

/** Une raison du plafond de runs (L1049), pas de la chaleur. */
const raisonDeRuns = (r: string): boolean => / runs vivants ≥ plafond |^runs vivants non comptés/.test(r);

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
 * Les projets que le tirage a sautés, avec leur cause : ceux de `cadence suivant` (dépôt tenu, plan illisible, porte refusée), ses lots en
 * cours qui attendent la revue (lancés, à intégrer), et les lots que le moteur a écartés sans raison valable (refusé deux fois, à intégrer).
 * Vide : la place libre a une raison valable (plan sans lot tirable) ; sinon c'est un trou.
 */
function sautes(p: Passage, s: Suivant): Saute[] {
  return [
    ...s.skipped.map((k) => ({ projet: k.project, cause: k.reason })),
    ...s.waiting.map((w) => ({ projet: w.project, cause: w.reason })),
    ...[...p.ecartes].map(([cle, cause]) => ({ projet: cle.slice(0, cle.lastIndexOf(':')), cause })),
  ];
}

/** « alpha (dépôt tenu : …) ; beta (plan illisible : …) » */
const texteSautes = (l: Saute[]): string => l.map((x) => `${x.projet} (${x.cause})`).join(' ; ');

/** Ce qui reste d'une machine après le remplissage : places libres, et pourquoi (raison valable `vide`, ou trou `trou` avec les projets sautés). */
interface Reste {
  reste: number;
  vide?: string;
  trou?: string;
  sautes?: Saute[];
}

/** Plus de lot à tirer : un refus de ce passage ou un projet sauté laisse un trou ; sinon la place libre a une raison valable. */
function sansLot(p: Passage, s: Suivant, reste: number, refus: string | undefined): Reste {
  const sa = sautes(p, s);
  if (refus) return { reste, trou: refus, sautes: sa };
  if (sa.length) return { reste, trou: `aucun lot tirable, projets sautés : ${texteSautes(sa)}`, sautes: sa };
  return { reste, vide: s.reason ?? 'aucun lot tirable' };
}

/**
 * L1049 : le lancement en échec a-t-il pu démarrer le run ? Oui pour un délai dépassé (groupe tué, le run a pu partir) et pour le code 255
 * de ssh (connexion coupée avant ou après le démarrage) ; non pour un refus franc (code 1, 127, refus de la garde, commande non formée).
 */
const aPuDemarrer = (echec: Echec): boolean => echec.delai === true || /^code 255\b/.test(echec.cause);

/** Un lancement refusé : compté, journalisé, dit ; sa cause va dans `refusesIci`. Après un délai, plus rien n'est tiré sur la machine. */
function noterRefus(p: Passage, m: MachineMoteur, x: { projet: string; lot: string }, echec: Echec): void {
  const cle = cleLot(x.projet, x.lot);
  p.etat.refus[cle] = (p.etat.refus[cle] ?? 0) + 1;
  // L1049 : ssh rend 255 quand la connexion tombe, avant ou après que le run distant a démarré : ne pas dire « refusé » seulement
  const cause = /^code 255\b/.test(echec.cause) ? `${echec.cause} (connexion ssh coupée : le run a peut-être démarré, vérifier sur ${m.id})` : echec.cause;
  p.refusesIci.set(cle, cause);
  // un lancement qui a pu démarrer n'est pas encore un refus (docs/moteur.md) : `douteux`, puis `lance` s'il est vu, `refus` s'il ne l'est jamais
  journaliser(p.home, { a: iso(p.horloge()), type: aPuDemarrer(echec) ? 'douteux' : 'refus', machine: m.id, ...x, cause });
  const suite = echec.delai ? `plus de lancement sur ${m.id} à ce passage` : 'lot suivant';
  p.lignes.push(`refusé ${cle} sur ${m.id} (${p.etat.refus[cle]}/${REFUS_MAX}) : ${cause} — ${suite}`);
}

/**
 * L1073 : pourquoi rien n'est lancé sur `m` à cause de sa cadence (identité relue des deux côtés à chaque appel, jamais gardée), ou null.
 * Revue du 10-12 : l'identité du lead n'est calculée que pour une machine qui a la clé `version` ; un calcul en échec (dist/ pas reconstruit, fichier
 * retiré par un git pull pendant la lecture) est un trou qui le dit, jamais une exception qui ferait perdre les lancements déjà faits du passage.
 */
function ecartDeCadence(p: Passage, m: MachineMoteur): string | null {
  if (!m.version) return null;
  let ici: string;
  try {
    ici = p.identite();
  } catch (e) {
    return `identité du code du lead illisible (${String(e instanceof Error ? e.message : e).split('\n')[0]}) : rien lancé sur ${m.id}, sa cadence ne peut pas être comparée à celle du lead`;
  }
  return ecartDeVersion(m, ici, { cwd: dirname(p.cfg.file), env: p.env });
}

/**
 * Tire et lance des lots sur la machine jusqu'à remplir `libres` places ; rend ce qui reste libre et pourquoi. Un lancement refusé passe
 * au lot suivant ; un lancement sans réponse dans le délai de la machine (groupe tué) arrête la machine pour ce passage : un second lot
 * n'y est pas tiré. Plus de lot : raison valable seulement si aucun projet n'a été sauté. `douteux` : les places prises par un lancement
 * en échec qui a pu démarrer.
 * L1073 : la cadence de la machine est relue avant chaque lancement après le premier (la première, par `passerMachine`) : un lancement dure
 * jusqu'au délai de la machine, la machine a pu changer de code entre deux.
 */
function remplir(p: Passage, m: MachineMoteur, libres: number): Reste & { douteux: number } {
  let reste = libres;
  let douteux = 0;
  let refus: string | undefined;
  let premier = true;
  while (reste > 0) {
    const ecart = premier ? null : ecartDeCadence(p, m);
    premier = false;
    if (ecart) return { reste, trou: ecart, douteux };
    p.ecartes.clear();
    const s: Suivant = prochainLot(p.parent, p.today, {
      cap: Number.POSITIVE_INFINITY, env: p.env, now: p.now, entries: p.entries, tenus: p.tenus, ecarte: (projet, lot) => ecarte(p, projet, lot),
    });
    if (!s.next) return { ...sansLot(p, s, reste, refus), douteux };
    const echec = lancer(p, m, s.next);
    if (echec === null || aPuDemarrer(echec)) reste--;
    if (echec === null) continue;
    refus = `lancement de ${cleLot(s.next.project, s.next.lot)} refusé : ${p.refusesIci.get(cleLot(s.next.project, s.next.lot))}`;
    if (aPuDemarrer(echec)) douteux++;
    if (echec.delai) return { reste, trou: refus, sautes: sautes(p, s), douteux };
  }
  return { reste, douteux };
}

/**
 * Lance un lot sur la machine ; rend l'échec du lancement, ou null. Revues L1049 du 11-12 : le lot est écrit dans l'état AVANT que la commande
 * joue, « en lancement » (`enLancement` : ce passage) et daté de l'heure réelle, pas du début du passage. La commande peut attendre `delai`
 * (600 s), plus que la grâce : `cadence suivant` et le plafond de runs, qui lisent l'état sans verrou, comptent ce lot tant qu'il est en
 * lancement. Au retour il n'est plus en lancement et sa grâce part de là : lancé (code 0), retiré (refus franc), ou gardé `douteux` (code 255,
 * délai : il a pu démarrer, il tient sa place et son dépôt, avec ou sans plafond).
 */
function lancer(p: Passage, m: MachineMoteur, x: NonNullable<Suivant['next']>): Echec | null {
  const { project: projet, lot, dir } = x;
  const l: Lance = { projet, lot, machine: m.id, a: iso(p.horloge()), depot: resolve(gitRoot(dir) ?? dir), enLancement: porteurIci() };
  p.etat.lances.push(l);
  ecrireEtat(p.home, p.etat);
  // L930 : le lot vient du tirage dans l'ordre priority: ; CADENCE_RUN_ORDRE dit à la garde de cadence run de ne pas le refaire (lancement local)
  const echec = jouer(m.lancer, { projet, lot, dir, machine: m.id }, { cwd: dir, env: { ...p.env, CADENCE_RUN_ORDRE: 'moteur' }, delaiS: m.delai });
  delete l.enLancement;
  l.a = iso(p.horloge());
  if (!echec) {
    p.tenus.set(projet, `${lot} lancé sur ${m.id} à l'instant`);
    journaliser(p.home, { a: l.a, type: 'lance', machine: m.id, projet, lot });
    ecrireEtat(p.home, p.etat);
    p.lignes.push(`lancé ${cleLot(projet, lot)} sur ${m.id}${x.kind === 'en cours' ? ' (en cours sans run ni commit : à reprendre)' : ''} · ${x.title}`);
    return null;
  }
  noterRefus(p, m, { projet, lot }, echec);
  if (aPuDemarrer(echec)) {
    l.douteux = echec.cause;
    p.tenus.set(projet, `${lot} lancé sur ${m.id} à l'instant (lancement en échec, le run a pu démarrer)`);
  } else p.etat.lances = p.etat.lances.filter((y) => y !== l);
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
  const pris = total(prises(p, m, v.runs));
  const libres = m.places - pris;
  const etatLigne = `machine ${m.id} : ${pris}/${m.places} places prises`;
  const libre = (raison: string, trou: string | null): void => {
    p.lignes.push(`${etatLigne} — libre, ${raison}`);
    majTrou(p, m.id, trou);
  };
  if (libres <= 0) {
    p.lignes.push(etatLigne);
    return majTrou(p, m.id, null);
  }
  if (!ouverte) return libre('heure fermée', null);
  const c = chaleur(d(), m.id);
  if (c.chaude) return libre(c.chaude, null);
  if (c.inconnue) return libre(c.inconnue, c.inconnue);
  // L1073 : relue à chaque passage, jamais gardée : une machine mise à jour entre deux passages est vue au suivant
  const version = ecartDeCadence(p, m);
  if (version) return libre(version, version);
  remplirMachine(p, m, { pris, libres, sousPlafond: c.sousPlafond, etatLigne });
}

/**
 * Remplit les places libres d'une machine froide à l'heure ouverte, et dit ce qui reste. L1049 : sous un plafond de runs, pas plus de
 * lancements qu'il n'en reste sous le plafond (la sonde peut voir plus de runs que l'état). Les places dites prises sont celles que le
 * passage suivant comptera : runs vus, lots lancés, lancements en échec qui ont pu démarrer ; « plafond de runs atteint » seulement quand
 * c'est le plafond, pas les places, qui a borné les lancements.
 */
function remplirMachine(p: Passage, m: MachineMoteur, o: { pris: number; libres: number; sousPlafond: number | undefined; etatLigne: string }): void {
  const permis = Math.min(o.libres, o.sousPlafond ?? o.libres);
  const r = remplir(p, m, permis);
  if (r.vide) {
    p.lignes.push(`${o.etatLigne} — libre, plan sans lot tirable (${r.vide})`);
    return majTrou(p, m.id, null);
  }
  const prises = `machine ${m.id} : ${o.pris + permis - r.reste}/${m.places} places prises${texteDouteux(r.douteux)}`;
  if (r.reste === 0) {
    const laissees = o.libres - permis;
    const s = laissees > 1 ? 's' : '';
    p.lignes.push(`${prises}${laissees > 0 ? ` — plafond de runs atteint (${laissees} place${s} laissée${s} libre${s})` : ''}`);
    return majTrou(p, m.id, null);
  }
  const cause = r.trou ?? 'place libre sans lancement';
  p.lignes.push(`${prises} — ${r.reste} libre, trou : ${cause}`);
  if (r.trou?.startsWith('lancement') && r.sautes?.length) p.lignes.push(`  projets sautés : ${texteSautes(r.sautes)}`);
  majTrou(p, m.id, cause, r.sautes ?? []);
}

/** « , dont 1 par un lancement en échec qui a pu démarrer » : les places prises sans run sûr ; rien à zéro. */
const texteDouteux = (n: number): string =>
  n === 0 ? '' : `, dont ${n} par ${n > 1 ? 'des lancements en échec qui ont pu démarrer' : 'un lancement en échec qui a pu démarrer'}`;

/**
 * Un passage du moteur depuis le dossier parent `parent` (`now` : son début ; `horloge` : l'heure réelle, lue à chaque lancement) : lit la clé
 * `moteur:` (refus sans elle), prend le verrou du passage (un autre passage
 * vivant : rien, la ligne le dit), lit les machines, récupère les runs finis, remplit les places libres des machines froides aux heures ouvertes,
 * met les trous à jour et écrit l'état. Rend les lignes à imprimer.
 */
export function passage(
  parent: string, today: Day, o: { env: NodeJS.ProcessEnv; now: Date; horloge: () => Date; home: string; depth?: number; identite?: () => string },
): string[] {
  const cfg = trouverMoteur(parent);
  if (!cfg) throw new RafError(`moteur : aucune clé moteur: dans le cadence.yaml de ${parent} ni de ses parents (docs/moteur.md)`);
  const rendre = prendreVerrou(o.home);
  if (!rendre) return ['passage déjà en cours (verrou du moteur tenu par un processus vivant) : rien'];
  try {
    const p: Passage = {
      parent, today, now: o.now, horloge: o.horloge, env: o.env, home: o.home, cfg, etat: lireEtat(o.home),
      entries: leadTourEntries(parent, today, undefined, o.depth),
      lignes: [], tenus: new Map(), vusAilleurs: new Map(), refusesIci: new Map(), ecartes: new Map(), identite: o.identite ?? (() => identiteDuCode()),
    };
    reprendreLancements(p);
    const vues = lireMachines(p);
    nommerRuns(p, vues);
    recupererFinis(p, vues);
    noterRuns(p, vues);
    const ouverte = heureOuverte(cfg.heures, o.now);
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
    // L1073 (revue du 10-12) : l'état est écrit même quand une machine lève : un lot déjà lancé à ce passage reste noté, il n'est pas relancé au suivant
    try {
      for (const m of cfg.machines) passerMachine(p, m, vues.get(m.id)!, d, ouverte);
    } finally {
      ecrireEtat(o.home, p.etat);
    }
    return p.lignes;
  } finally {
    rendre();
  }
}

/** Joue `f` sur l'état, sous le verrou du passage ; `geste` nomme la commande dans le refus. */
function sousVerrou<T>(home: string, geste: string, f: (e: EtatMoteur) => T): T {
  const rendre = prendreVerrou(home);
  if (!rendre) throw new RafError(`moteur ${geste} : un passage est en cours, réessayer dans un instant`);
  try {
    const e = lireEtat(home);
    const r = f(e);
    ecrireEtat(home, e);
    return r;
  } finally {
    rendre();
  }
}

/**
 * Oublie un lot (lancements, refus, et les runs finis que les machines montrent pour lui, reconnus par leur id au prochain passage) :
 * le moteur pourra le tirer de nouveau. Rend vrai s'il y avait quelque chose à oublier.
 */
export function oublier(home: string, cle: string): boolean {
  return sousVerrou(home, 'oublier', (e) => {
    const avant = e.lances.length + Object.keys(e.refus).length + e.questions.length;
    e.lances = e.lances.filter((l) => cleLot(l.projet, l.lot) !== cle);
    delete e.refus[cle];
    e.questions = e.questions.filter((q) => q !== `refus:${cle}`);
    if (!e.oublies.includes(cle)) e.oublies.push(cle);
    return e.lances.length + Object.keys(e.refus).length + e.questions.length < avant;
  });
}

/** Marque lus les FINI d'un lot (`projet:lot`), ou tous (`tout`) : le tour ne les montre plus. Rend le nombre marqué. */
export function marquerLus(home: string, cible: string, now: Date): number {
  return sousVerrou(home, 'lu', (e) => {
    const lus = e.lances.filter((l) => l.fini && !l.lu && (cible === 'tout' || cleLot(l.projet, l.lot) === cible));
    for (const l of lus) l.lu = iso(now);
    return lus.length;
  });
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
