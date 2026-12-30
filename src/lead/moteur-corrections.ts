// L1104 : la correction d'un lot dont la revue jetable a rendu « non conforme » (moteur-integration.ts l'a mise en tête) passe avant tout lot que
// tire `cadence suivant`, sur une machine qui déclare `corriger`. Elle n'est jamais lancée deux fois : elle est « lancée » dès qu'un lancement du
// même lot existe après sa mise en tête (un lancement douteux jamais vu est retiré : elle redevient en attente). Lot passé done ou dropped au plan
// entre-temps : retirée. Refusée `REFUS_MAX` fois : SUITE au lead.
import { planLoader } from '../plan/plan-config.js';
import type { MachineMoteur } from './moteur-config.js';
import type { Echec } from './moteur-machines.js';
import { statutAuPlan } from './moteur-integration.js';
import { revueRefaite } from './moteur-revues.js';
import { cleLot, journaliser, type EtatMoteur, type Lance } from './moteur-etat.js';
import { REFUS_MAX } from './moteur-suivi.js';
import { enCoursParDepot, fitsBeside, parallelOf, pleinTexte, repoHold, unir, type Ailleurs } from './suivant-runs.js';
import { ressourceTenue, taken } from '../plan/ready-free.js';
import { runOfPastPass } from '../plan/recurring.js';
import type { Lot, Plan } from '../plan/plan.js';
import type { TourEntry } from './lead.js';

/** Ce qu'il faut du passage pour choisir et suivre une correction. */
interface PassageCorrections {
  home: string;
  env: NodeJS.ProcessEnv;
  now: Date;
  entries: TourEntry[];
  horloge: () => Date;
  etat: EtatMoteur;
  lignes: string[];
  /** L1096 : les runs de chaque projet (vus sur les machines, lancés), au plafond `parDepot` ; `permise` : l'affinité du projet pour la machine. */
  ailleurs: Ailleurs;
  parDepot: number;
  permise: (projet: string) => boolean;
  vusAilleurs: Map<string, 'en cours' | 'fini'>;
  refusesIci: Map<string, string>;
  /** L1211 : les corrections qui attendent un consommateur (dépôt plein, run voisin sur leurs fichiers, ressource prise) → pourquoi : raison valable, pas un trou. */
  attend: Map<string, string>;
  dirDe: (projet: string) => string;
}

/** Une correction à lancer : le lancement non conforme `de`, et ce que la commande `corriger` reçoit. */
export interface Correction {
  de: Lance;
  next: { project: string; lot: string; title: string; kind: 'neuf'; dir: string };
  revue: string;
  mode: 'reporte' | 'refaire';
}

/** La correction du lancement `l` attend-elle d'être lancée ? En tête, pas abandonnée, et aucun lancement du même lot depuis sa mise en tête. */
export function correctionEnAttente(etat: EtatMoteur, l: Lance): boolean {
  const c = l.correction;
  if (!c || c.cause) return false;
  const depuis = Date.parse(c.a);
  return !etat.lances.some((x) => x !== l && x.projet === l.projet && x.lot === l.lot && Date.parse(x.a) >= depuis);
}

/**
 * La première correction en attente que la machine `m` peut lancer maintenant (elle déclare `corriger`, le projet peut s'y lancer — `moteur.affinite` —,
 * le dépôt du lot est libre et sous son plafond de runs (L1096), aucun run du lot n'est en cours ailleurs, aucun run du dépôt ne touche ses fichiers
 * déclarés ni ne prend sa ressource et aucun autre lot ne tient sa ressource (L1211, `pasACote`), pas refusée à ce passage), ou null. Le plan est relu : un lot clos au plan depuis la revue n'est plus corrigé.
 * L1325 : le fichier de revue aussi (`revueDefaite`).
 */
export function correctionEnTete(p: PassageCorrections, m: MachineMoteur): Correction | null {
  if (!m.corriger) return null;
  for (const de of p.etat.lances.filter((x) => correctionEnAttente(p.etat, x))) {
    const c = correctionDe(p, de);
    if (c) return c;
  }
  return null;
}

/** La correction du lancement `de` si elle peut partir maintenant (voir `correctionEnTete`), sinon null (retirée, au lead ou en attente). */
function correctionDe(p: PassageCorrections, de: Lance): Correction | null {
  const cle = cleLot(de.projet, de.lot);
  // un lancement douteux de la correction jamais vu a été retiré (moteur-suivi.ts) : compté refusé, il la remet en attente
  if ((p.etat.refus[cle] ?? 0) >= REFUS_MAX) {
    auLead(p, de, `correction refusée ${p.etat.refus[cle]} fois`);
    return null;
  }
  if (!p.permise(de.projet) || p.refusesIci.has(cle) || p.vusAilleurs.get(cle) === 'en cours') return null;
  const dir = p.dirDe(de.projet);
  let plan: Plan;
  try {
    plan = planLoader(dir)();
  } catch {
    return null; // plan illisible : la correction attend le passage suivant
  }
  const statut = statutAuPlan(plan, de.lot);
  if (statut === 'done' || statut === 'dropped') {
    de.correction!.cause = `${de.lot} ${statut} au plan : correction retirée`;
    p.lignes.push(`correction de ${cle} retirée : ${de.lot} ${statut} au plan`);
    return null;
  }
  if (revueDefaite(p, de, cle)) return null;
  // une sous-tâche (`L12/t3`) touche les fichiers et prend les ressources de son lot
  const lot = plan.lots().find((l) => l.id === de.lot.split('/')[0]);
  // L1290 : un lot récurrent dont le passage est clos est revenu à todo ; la correction de ce passage n'a plus rien à corriger
  if (runOfPastPass(lot, de.a)) {
    de.correction!.cause = `${de.lot} : passage clos au plan : correction retirée`;
    p.lignes.push(`correction de ${cle} retirée : passage de ${de.lot} clos au plan`);
    return null;
  }
  const pas = pasACote(p, de.projet, dir, plan, lot);
  if (pas) {
    if (pas.valable) p.attend.set(cle, pas.raison);
    return null;
  }
  const c = de.correction!;
  return { de, revue: c.fichier, mode: c.refaire ? 'refaire' : 'reporte', next: { project: de.projet, lot: de.lot, title: `correction n° ${c.n} (revue ${c.fichier})`, kind: 'neuf', dir } };
}

/**
 * L1325 : la revue a pu être refaite depuis la mise en tête de la correction (mur de quota, dépôt tenu) : son fichier est relu juste avant de lancer
 * (`revueRefaite`), jamais de correction sur un verdict défait. Encore en cours : la correction attend son verdict (raison valable), comme
 * l'intégration ; autre écart : correction retirée, SUITE au lead (le code non conforme est peut-être déjà reporté). Rend vrai quand elle ne part pas.
 */
function revueDefaite(p: PassageCorrections, de: Lance, cle: string): boolean {
  const ecart = revueRefaite(de);
  if (!ecart) return false;
  if (ecart.enCours) p.attend.set(cle, ecart.dit);
  else {
    const code = de.correction!.refaire ? 'code non reporté' : 'code déjà reporté sur la branche courante';
    auLead(p, de, `revue refaite depuis son verdict « ${de.revue!.verdict} » (${ecart.dit}) : correction retirée, ${code}`);
  }
  return true;
}

/**
 * L1211 : pourquoi la correction du lot ne part pas maintenant dans le dépôt `dir`, ou null. Les règles du tirage (`cadence suivant`) : dépôt
 * tenu (tâche locale, livraison, publication, banc, porte), plafond de runs atteint (runs du registre et d'ailleurs, L1096), un run du dépôt qui
 * touche ses fichiers déclarés ou prend une de ses ressources, ou une ressource tenue par un autre lot (lot `doing`, run vivant ou vu ailleurs,
 * dans ce dépôt ou un dépôt qui la partage). Avant, seul le plafond comptait : la correction de L2 partait à côté de L1 sur le même fichier.
 * `valable` : la correction attend un run ou un lot (L1096 : une raison valable de place libre) ; un dépôt tenu reste un trou, comme au tirage.
 */
function pasACote(p: PassageCorrections, projet: string, dir: string, plan: Plan, lot: Lot | undefined): { raison: string; valable: boolean } | null {
  const held = repoHold(dir, p.env, p.now, p.home);
  if ('reason' in held) return { raison: `dépôt tenu : ${held.reason}`, valable: false };
  const runs = unir(held.runs, p.ailleurs.get(projet) ?? []);
  const plein = pleinTexte(runs, p.parDepot);
  if (plein) return { raison: `dépôt tenu : ${plein}`, valable: true };
  if (!lot) return null;
  if (runs.length && !fitsBeside(lot, parallelOf(runs, plan))) {
    return { raison: `à côté de ${runs.map((r) => r.quoi).join(', ')} : fichiers déclarés ou ressource en commun`, valable: true };
  }
  if (!lot.uses?.length) return null;
  const pris = taken([dir], p.home, enCoursParDepot(p.ailleurs, (x) => p.entries.find((e) => e.row.project === x)?.dir));
  const r = ressourceTenue(pris, dir, lot);
  return r ? { raison: `ressource ${r.ressource} tenue par ${r.par}`, valable: true } : null;
}

/**
 * Après le lancement d'une correction : lancée, ou en échec mais peut-être démarrée (code 255, délai : le lancement douteux la porte), rien à
 * faire ; refusée franchement `REFUS_MAX` fois, SUITE au lead.
 */
export function apresCorrection(p: Pick<PassageCorrections, 'home' | 'horloge' | 'etat' | 'lignes'>, c: Correction, echec: Echec | null): void {
  const cle = cleLot(c.de.projet, c.de.lot);
  if (!echec || !correctionEnAttente(p.etat, c.de) || (p.etat.refus[cle] ?? 0) < REFUS_MAX) return;
  auLead(p, c.de, `correction refusée ${p.etat.refus[cle]} fois (${echec.cause})`);
}

/** La correction de `de` ne sera pas lancée : sa cause, au journal et au salon (SUITE au lead). */
function auLead(p: Pick<PassageCorrections, 'home' | 'horloge' | 'etat' | 'lignes'>, de: Lance, cause: string): void {
  de.correction!.cause = cause;
  journaliser(p.home, { a: p.horloge().toISOString(), type: 'suite', projet: de.projet, lot: de.lot, cause });
  p.lignes.push(`SUITE ${cleLot(de.projet, de.lot)} au lead : ${cause}`);
}
