// Le suivi des lots lancés par le moteur de lots (L1081), sorti de moteur.ts (borne de lignes) : donner à chaque lot l'id de son run,
// reprendre les lancements d'un passage mort, confirmer ou retirer un lancement douteux, passer finis et récupérer les runs terminés.
import { dirname } from 'node:path';
import { lotsDuRun } from '../../scripts/fournee-run.mjs';
import type { TourEntry } from './lead.js';
import type { ConfigMoteur } from './moteur-config.js';
import { enCours, jouer, vuSur, type EtatMachine, type RunVu } from './moteur-machines.js';
import { leverPause } from './moteur-pause.js';
import { cleLot, ecrireEtat, journaliser, minutesEntre, RECUP_MAX, recuperationEnAttente, type EtatMoteur, type Lance } from './moteur-etat.js';

/** Un lot refusé ce nombre de fois n'est plus tiré (jusqu'à `cadence moteur oublier`). */
export const REFUS_MAX = 2;

/** Ce que le suivi lit et écrit d'un passage (le passage de moteur.ts en est un). */
interface Suivi {
  now: Date;
  env: NodeJS.ProcessEnv;
  home: string;
  cfg: ConfigMoteur;
  etat: EtatMoteur;
  entries: TourEntry[];
  lignes: string[];
}

const iso = (d: Date): string => d.toISOString();

/**
 * Donne à chaque lot lancé sans run connu l'id du run en cours que sa machine montre pour lui (même projet et même lot, id que ne porte
 * aucun autre lancement) : ensuite il se suit par cet id.
 */
export function nommerRuns(p: Suivi, vues: Map<string, EtatMachine>): void {
  const pris = new Set(p.etat.lances.flatMap((l) => (l.run ? [l.run] : [])));
  for (const l of p.etat.lances.filter((x) => !x.fini && !x.run)) {
    const v = vues.get(l.machine);
    if (!v || 'erreur' in v) continue;
    const r = enCours(v.runs).find((x) => x.id && !pris.has(x.id) && x.projet === l.projet && lotsDuRun(x).includes(l.lot));
    if (r?.id) {
      l.run = r.id;
      pris.add(r.id);
    }
  }
}

/** L1290 : la machine dit ce run commencé avant le lancement (faux quand elle ne dit pas son début). */
const commenceAvant = (r: RunVu, l: Lance): boolean => Date.parse(r.debut ?? '') < Date.parse(l.a);

/**
 * Le run fini que la machine montre pour ce lot lancé (revue L1049 du 12-12). Run connu : par son id, jamais par le lot. Run inconnu (le lot
 * n'a jamais été vu en cours : lancement douteux, run plus court que l'intervalle des passages) : un run fini du même projet ET du même lot
 * que le lead n'a pas fait oublier — c'est le sien : un run fini de ce lot présent avant le lancement aurait écarté le lot du tirage (seul un
 * run oublié, `runsIgnores`, ne le retient pas). Un run fini sans lot, d'un autre lot ou d'un autre projet n'est pas le sien, ni (L1104) celui
 * qu'un autre lancement du même lot porte déjà (la correction d'un lot relancée après une revue non conforme) : par son id, ou, sans id, un
 * run fini par lancement du lot déjà fini sans id sur la même machine ; ni (L1290) un run que sa machine dit commencé avant ce lancement (passage
 * précédent d'un lot récurrent).
 */
function runFini(p: Suivi, l: Lance, runs: RunVu[]): RunVu | undefined {
  if (l.run !== undefined) return runs.find((r) => r.fini && r.id === l.run);
  // L1104 : le run fini d'un autre lancement du même lot (celui que la correction corrige) n'est pas le sien
  const freres = p.etat.lances.filter((x) => x !== l && x.projet === l.projet && x.lot === l.lot);
  const autres = new Set(freres.flatMap((x) => (x.run ? [x.run] : [])));
  const finis = runs.filter((r) => r.fini && r.projet === l.projet && lotsDuRun(r).includes(l.lot)
    && !commenceAvant(r, l) && !(r.id && (p.etat.runsIgnores.includes(r.id) || autres.has(r.id))));
  // revue 1 de L1104 : un run fini sans id ne se distingue pas d'un autre ; chaque lancement du lot déjà fini sans id de run sur cette machine en
  // tient un, celui-ci n'a le sien que s'il en reste un de plus (sinon : la grâce, puis fini comme un run absent)
  const tenus = freres.filter((x) => x.machine === l.machine && x.fini && x.run === undefined).length;
  return finis.find((r) => r.id) ?? finis.filter((r) => !r.id)[tenus];
}

/**
 * Les lots lancés qui ne sont plus en cours sur leur machine passent finis, et sont récupérés : leur run montré fini (par son id, sinon le
 * run fini que la machine montre pour ce lot), ou absent de la machine après la grâce. Chaque FINI est dit une fois, reste « non lu » au
 * tour jusqu'à `cadence moteur lu`. Un lancement douteux montré fini a démarré : confirmé puis FINI et récupéré comme un autre ; jamais
 * montré après la grâce : retiré.
 */
export function recupererFinis(p: Suivi, vues: Map<string, EtatMachine>): void {
  for (const l of p.etat.lances.filter((x) => !x.fini)) {
    const v = vues.get(l.machine);
    if (v && !('erreur' in v)) suivre(p, l, v.runs, vues);
  }
  // L1096 : une récupération en échec (ssh coupé) est rejouée, tant que la revue du lot n'est pas partie — une fois par passage (le passage
  // relit les machines après une intégration : pas de second essai dans la même minute)
  const rejouer = (x: Lance): boolean => !!x.fini && !x.revue && recuperationEnAttente(x) && minutesEntre(x.recuperation!.a, p.now) >= 1;
  for (const l of p.etat.lances.filter(rejouer)) recuperer(p, l);
}

/** Un lot lancé non fini, d'après les runs que sa machine (lue) montre : en cours, fini, ou absent. */
function suivre(p: Suivi, l: Lance, runs: RunVu[], vues: Map<string, EtatMachine>): void {
  if (vuSur(l, runs)) return confirmer(p, l);
  const fini = runFini(p, l, runs);
  if (!fini && minutesEntre(l.a, p.now) < p.cfg.grace) return;
  if (l.douteux && !fini) return retirerDouteux(p, l, vues);
  if (fini?.id) l.run = fini.id;
  confirmer(p, l);
  l.fini = iso(p.now);
  // L1169 : écrit avant le journal et la récupération : un passage coupé ensuite ne redit pas FINI, et la récupération due (0 essai) est jouée au suivant
  if (p.cfg.machines.some((m) => m.id === l.machine && m.recuperer)) l.recuperation = { essais: 0, cause: RECUP_ARRETEE, a: l.fini };
  ecrireEtat(p.home, p.etat);
  journaliser(p.home, { a: l.fini, type: 'fini', machine: l.machine, projet: l.projet, lot: l.lot, ...(l.run ? { run: l.run } : {}) });
  p.lignes.push(`FINI ${l.projet}:${l.lot} sur ${l.machine}${l.run ? ` (run ${l.run})` : ''}, lancé à ${l.a.slice(11, 16)} UTC`);
  recuperer(p, l);
}

/**
 * Un lancement en échec qui avait pu démarrer (`douteux`) est vu sur sa machine, en cours ou fini : c'est un lancement comme un autre
 * (journalisé `lance`), et ce n'était pas un refus (son compte est rendu ; le journal n'a qu'une ligne `douteux` pour lui, jamais `refus`).
 * L'état est écrit aussitôt : un passage coupé ensuite (récupération, sondes, lancement) ne le confirme pas une seconde fois au journal.
 */
function confirmer(p: Suivi, l: Lance): void {
  if (!l.douteux) return;
  delete l.douteux;
  const cle = cleLot(l.projet, l.lot);
  if (l.sansRefus) {
    // L1168 : un 255 de ssh n'a rien compté au lot ; son run est là, donc la machine a bien reçu le lancement
    delete l.sansRefus;
    leverPause({ ...p, horloge: () => p.now }, l.machine);
  } else if ((p.etat.refus[cle] ?? 0) > 1) p.etat.refus[cle]!--;
  else delete p.etat.refus[cle];
  journaliser(p.home, { a: iso(p.now), type: 'lance', machine: l.machine, projet: l.projet, lot: l.lot, ...(l.run ? { run: l.run } : {}) });
  ecrireEtat(p.home, p.etat);
  p.lignes.push(`démarré ${cle} sur ${l.machine}${l.run ? ` (run ${l.run})` : ''} : le lancement en échec de ${l.a.slice(11, 16)} UTC avait bien démarré`);
}

/** La cause d'un lot repris d'un passage mort en plein lancement. */
const PASSAGE_ARRETE = 'passage arrêté pendant le lancement';

/**
 * Les lots restés « en lancement » dans l'état : ce passage tient le verrou, donc le passage qui les lançait est mort pendant la commande
 * (machine arrêtée, processus tué), même si son pid a été repris. Le run a pu démarrer ou non : le lot devient `douteux`, comme après un
 * code 255 (place et dépôt tenus pendant la grâce ; vu sur sa machine, en cours ou fini : un lancement comme un autre ; jamais vu : retiré,
 * ni FINI ni récupération).
 */
export function reprendreLancements(p: Suivi): void {
  for (const l of p.etat.lances.filter((x) => x.enLancement)) {
    delete l.enLancement;
    if (l.fini) continue;
    l.douteux = PASSAGE_ARRETE;
    const cle = cleLot(l.projet, l.lot);
    p.etat.refus[cle] = (p.etat.refus[cle] ?? 0) + 1;
    ecrireEtat(p.home, p.etat); // L1169 : un passage coupé ensuite ne reprend pas ce lancement une seconde fois
    journaliser(p.home, { a: iso(p.now), type: 'douteux', machine: l.machine, projet: l.projet, lot: l.lot, cause: PASSAGE_ARRETE });
    p.lignes.push(`⚠ lancement de ${cle} sur ${l.machine} à ${l.a.slice(11, 16)} UTC interrompu (passage arrêté pendant la commande) : le run a peut-être démarré, vérifier sur ${l.machine}`);
  }
}

/**
 * Ce qui attend le lot d'un lancement douteux retiré, pour que la ligne dise vrai : retenu par un run que montre une machine (une autre : lancé
 * à la main entre-temps ; sur la sienne il aurait été vu ; un run fini oublié par le lead ne retient pas), sauté après `REFUS_MAX` refus, sinon de nouveau tirable.
 */
function suiteDuRetrait(p: Suivi, l: Lance, vues: Map<string, EtatMachine>): string {
  for (const [machine, v] of vues) {
    if ('erreur' in v) continue;
    const r = v.runs.find((x) => x.projet === l.projet && lotsDuRun(x).includes(l.lot) && !(x.fini && x.id && p.etat.runsIgnores.includes(x.id)));
    if (r) return `pas tiré de nouveau : ${machine} montre un run ${r.fini ? 'fini' : 'en cours'} de ce lot`;
  }
  const cle = cleLot(l.projet, l.lot);
  const refus = p.etat.refus[cle] ?? 0;
  return refus >= REFUS_MAX ? `refusé ${refus} fois : lot sauté (cadence moteur oublier ${cle} pour le reprendre)` : 'de nouveau tirable';
}

/**
 * Un lancement douteux que sa machine n'a jamais montré (ni en cours ni fini), la grâce passée : il n'a pas démarré. Ni FINI ni
 * récupération ; c'est maintenant seulement qu'il est journalisé `refus` (à l'heure du lancement : le bilan le compte ce jour-là), et l'état
 * est écrit aussitôt (un passage coupé ensuite ne le compte pas refusé deux fois). La ligne dit ce qui attend le lot (`suiteDuRetrait`).
 * L1168 : coupé par ssh (`sansRefus`), il n'est pas un refus : journalisé `pause`.
 */
function retirerDouteux(p: Suivi, l: Lance, vues: Map<string, EtatMachine>): void {
  p.etat.lances = p.etat.lances.filter((x) => x !== l);
  journaliser(p.home, { a: l.a, type: l.sansRefus ? 'pause' : 'refus', machine: l.machine, projet: l.projet, lot: l.lot, cause: `${l.douteux} — aucun run vu pendant la grâce` });
  ecrireEtat(p.home, p.etat);
  const debut = `non démarré ${cleLot(l.projet, l.lot)} sur ${l.machine} : lancement en échec à ${l.a.slice(11, 16)} UTC, aucun run vu depuis`;
  p.lignes.push(`${debut} (${p.cfg.grace} min de grâce) — ${suiteDuRetrait(p, l, vues)}`);
}

/** Le dossier d'un projet du tour, sinon celui de la clé `moteur:`. */
export const dirDe = (p: Pick<Suivi, 'entries' | 'cfg'>, projet: string): string => p.entries.find((e) => e.row.project === projet)?.dir ?? dirname(p.cfg.file);

/** La cause d'une récupération dont le passage est mort avant de savoir si elle a réussi. */
const RECUP_ARRETEE = 'passage arrêté pendant la récupération';

/**
 * Joue la commande `recuperer` de la machine d'un lot fini, s'il y en a une ; un échec est journalisé, dit, et compté dans `l.recuperation`
 * (rejouée au passage suivant jusqu'à RECUP_MAX essais, L1096). Une commande qui écrit puis perd le réseau est rejouée : elle doit pouvoir
 * l'être (un push et un fetch le sont). L1169 : l'essai est écrit dans l'état avant la commande et son résultat aussitôt après ; un passage coupé
 * pendant la commande laisse un essai compté, repris au passage suivant, et une récupération finie n'est jamais rejouée.
 */
function recuperer(p: Suivi, l: Lance): void {
  const m = p.cfg.machines.find((x) => x.id === l.machine);
  if (!m?.recuperer) return;
  const dir = dirDe(p, l.projet);
  const valeurs = { projet: l.projet, lot: l.lot, dir, machine: l.machine, ...(l.run ? { run: l.run } : {}) };
  const essais = (l.recuperation?.essais ?? 0) + 1;
  l.recuperation = { essais, cause: RECUP_ARRETEE, a: iso(p.now) };
  ecrireEtat(p.home, p.etat);
  const erreur = jouer(m.recuperer, valeurs, { cwd: dir, env: p.env })?.cause;
  if (erreur) l.recuperation.cause = erreur;
  else delete l.recuperation;
  ecrireEtat(p.home, p.etat);
  journaliser(p.home, {
    a: iso(p.now), type: 'recupere', machine: l.machine, projet: l.projet, lot: l.lot, ...(l.run ? { run: l.run } : {}), ...(erreur ? { cause: erreur } : {}),
  });
  if (!erreur) return;
  const suite = essais < RECUP_MAX ? 'nouvel essai au passage suivant' : 'abandonnée';
  p.lignes.push(`⚠ récupération de ${l.projet}:${l.lot} sur ${l.machine} en échec (${essais}/${RECUP_MAX}, ${suite}) : ${erreur}`);
}
