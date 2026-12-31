// Les questions que le moteur signale au lead (L1081) et les runs qui les posent (L1138) : une question est dite une fois par clé, et de nouveau
// quand un autre run que ceux du passage d'avant la pose ; l'état garde, par clé, les runs qui la posent maintenant (`demandeurs`).
import { cleLot, journaliser, type Demandeur, type EtatMoteur } from './moteur-etat.js';
import type { RunVu } from './moteur-machines.js';

/** Ce qu'un passage prête : son état, son journal (`home`), son heure de début et ses lignes de sortie. */
interface Porteur {
  etat: EtatMoteur;
  home: string;
  now: Date;
  lignes: string[];
}

/**
 * Signale une question au lead une seule fois (journal et sortie). `nouveau` (L1138) : la clé est connue mais c'est un autre run qui la pose
 * (le run d'avant remplacé par un autre du même lot, sur une autre machine) : sa question est signalée, le journal dit sa machine.
 */
export function question(p: Porteur, cle: string, ev: { projet: string; lot?: string; machine?: string; cause: string }, nouveau = false): void {
  if (p.etat.questions.includes(cle) && !nouveau) return;
  if (!p.etat.questions.includes(cle)) p.etat.questions.push(cle);
  journaliser(p.home, { a: p.now.toISOString(), type: 'question', ...ev });
  p.lignes.push(`? ${ev.projet}${ev.lot ? `:${ev.lot}` : ''}${ev.machine ? ` sur ${ev.machine}` : ''} : ${ev.cause}`);
}

/**
 * La question `cause` du run `r` vu sur `machine` : signalée une fois, et de nouveau quand c'est un autre run que ceux du passage d'avant
 * (`avant`) qui la pose ; le run est noté parmi ceux qui la posent maintenant (`demandeurs` de l'état). Un état d'avant L1138 n'a pas de
 * demandeurs : sa question déjà signalée ne l'est pas une 2e fois. Rend la clé de la question.
 */
export function noterQuestion(p: Porteur, machine: string, r: RunVu, cause: string, avant: Record<string, Demandeur[]>): string {
  const cle = `question:${cleLot(r.projet, r.lot ?? '')}`;
  const nouveau = avant[cle] !== undefined && !avant[cle].some((d) => d.machine === machine && d.run === r.id);
  question(p, cle, { projet: r.projet, ...(r.lot ? { lot: r.lot } : {}), machine, cause }, nouveau);
  const demandeurs = p.etat.demandeurs ?? {};
  demandeurs[cle] = [...(demandeurs[cle] ?? []), { machine, ...(r.id ? { run: r.id } : {}), cause }];
  p.etat.demandeurs = demandeurs;
  return cle;
}

/**
 * Machine illisible à ce passage : on ne sait pas si ses runs ont eu leur réponse. Ses demandeurs du passage d'avant sont gardés tels
 * quels et leur question reste notée : elle ne quitte pas le tour, et n'est pas signalée une 2e fois quand la machine est relue.
 * Rend les clés gardées.
 */
export function reporterDemandeurs(etat: EtatMoteur, machine: string, avant: Record<string, Demandeur[]>): string[] {
  const cles: string[] = [];
  for (const [cle, qui] of Object.entries(avant)) {
    const gardes = qui.filter((d) => d.machine === machine);
    if (!gardes.length || !etat.questions.includes(cle)) continue;
    etat.demandeurs = { ...etat.demandeurs, [cle]: [...(etat.demandeurs?.[cle] ?? []), ...gardes] };
    cles.push(cle);
  }
  return cles;
}
