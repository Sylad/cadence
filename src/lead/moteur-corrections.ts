// L1104 : la correction d'un lot dont la revue jetable a rendu « non conforme » (moteur-integration.ts l'a mise en tête) passe avant tout lot que
// tire `cadence suivant`, sur une machine qui déclare `corriger`. Elle n'est jamais lancée deux fois : elle est « lancée » dès qu'un lancement du
// même lot existe après sa mise en tête (un lancement douteux jamais vu est retiré : elle redevient en attente). Lot passé done ou dropped au plan
// entre-temps : retirée. Refusée `REFUS_MAX` fois : SUITE au lead.
import { planLoader } from '../plan/plan-config.js';
import type { MachineMoteur } from './moteur-config.js';
import type { Echec } from './moteur-machines.js';
import { statutAuPlan } from './moteur-integration.js';
import { cleLot, journaliser, type EtatMoteur, type Lance } from './moteur-etat.js';
import { REFUS_MAX } from './moteur-suivi.js';
import { pleinTexte, type Ailleurs } from './suivant-runs.js';

/** Ce qu'il faut du passage pour choisir et suivre une correction. */
interface PassageCorrections {
  home: string;
  horloge: () => Date;
  etat: EtatMoteur;
  lignes: string[];
  /** L1096 : les runs de chaque projet (vus sur les machines, lancés), au plafond `parDepot` ; `permise` : l'affinité du projet pour la machine. */
  ailleurs: Ailleurs;
  parDepot: number;
  permise: (projet: string) => boolean;
  vusAilleurs: Map<string, 'en cours' | 'fini'>;
  refusesIci: Map<string, string>;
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
 * le dépôt du lot est sous son plafond de runs (L1096), aucun run du lot n'est en cours ailleurs, pas refusée à ce passage), ou null. Le plan est relu : un lot clos au plan depuis la revue n'est plus corrigé.
 */
export function correctionEnTete(p: PassageCorrections, m: MachineMoteur): Correction | null {
  if (!m.corriger) return null;
  for (const de of p.etat.lances.filter((x) => correctionEnAttente(p.etat, x))) {
    const cle = cleLot(de.projet, de.lot);
    // un lancement douteux de la correction jamais vu a été retiré (moteur-suivi.ts) : compté refusé, il la remet en attente
    if ((p.etat.refus[cle] ?? 0) >= REFUS_MAX) {
      auLead(p, de, `correction refusée ${p.etat.refus[cle]} fois`);
      continue;
    }
    const plein = pleinTexte(p.ailleurs.get(de.projet) ?? [], p.parDepot) !== null;
    if (!p.permise(de.projet) || plein || p.refusesIci.has(cle) || p.vusAilleurs.get(cle) === 'en cours') continue;
    const dir = p.dirDe(de.projet);
    let statut: string | undefined;
    try {
      statut = statutAuPlan(planLoader(dir)(), de.lot);
    } catch {
      continue; // plan illisible : la correction attend le passage suivant
    }
    if (statut === 'done' || statut === 'dropped') {
      de.correction!.cause = `${de.lot} ${statut} au plan : correction retirée`;
      p.lignes.push(`correction de ${cle} retirée : ${de.lot} ${statut} au plan`);
      continue;
    }
    const c = de.correction!;
    return { de, revue: c.fichier, mode: c.refaire ? 'refaire' : 'reporte', next: { project: de.projet, lot: de.lot, title: `correction n° ${c.n} (revue ${c.fichier})`, kind: 'neuf', dir } };
  }
  return null;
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
