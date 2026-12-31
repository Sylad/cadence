// L1168 : une machine injoignable (la commande de lancement rend 255, le code de ssh quand la connexion tombe) est mise en pause, elle et pas les
// lots : aucun refus compté au lot, plus de lancement sur elle, puis un seul lancement d'essai par période (`grace`) jusqu'à ce qu'un lancement
// lui parvienne. Avant, chaque passage y lançait autant de lots que de places ; refusés deux fois, ils restaient hors de la file jusqu'à
// `cadence moteur oublier`. La pause est dans l'état du moteur, le code de sortie est un champ (`Echec.code`), jamais lu dans un texte.
import { journaliser, minutesEntre, type EtatMoteur } from './moteur-etat.js';
import type { Echec } from './moteur-machines.js';

/** Ce que la pause lit et écrit d'un passage. */
interface Pausable {
  home: string;
  now: Date;
  horloge: () => Date;
  cfg: { grace: number };
  etat: EtatMoteur;
  lignes: string[];
}

/** ssh a rendu 255 : la connexion est tombée, avant ou après que le run distant a démarré. */
export const sshCoupe = (echec: Echec | null): boolean => echec?.code === 255;

/** La machine a reçu le lancement et l'a refusé : un code de sortie, autre que celui d'une coupure. Une commande non formée ou un délai n'en ont pas. */
export const parvenu = (echec: Echec): boolean => echec.code !== undefined && !sshCoupe(echec);

const hhmm = (a: string): string => `${a.slice(11, 16)} UTC`;

/** Pourquoi rien n'est lancé sur la machine en pause, ou null quand elle ne l'est pas ; c'est la cause de son trou. */
export function raisonDePause(p: Pick<Pausable, 'etat' | 'cfg'>, machine: string): string | null {
  const x = p.etat.pauses?.[machine];
  return x ? `machine en pause : ssh coupé depuis ${hhmm(x.depuis)} (${x.cause}), un lancement d'essai toutes les ${p.cfg.grace} min` : null;
}

/** Les machines dans l'ordre déclaré, celles en pause après les autres : leur lancement d'essai ne prend pas un lot qu'une machine joignable peut lancer. */
export function pausesEnDernier<M extends { id: string }>(p: Pick<Pausable, 'etat'>, machines: M[]): M[] {
  const enPause = (m: M): number => (p.etat.pauses?.[m.id] ? 1 : 0);
  return [...machines].sort((a, b) => enPause(a) - enPause(b));
}

/** La machine est en pause et son prochain essai n'est pas encore dû : la période court depuis le dernier essai. */
export function essaiPasDu(p: Pick<Pausable, 'etat' | 'cfg'>, machine: string, now: Date): boolean {
  const x = p.etat.pauses?.[machine];
  return x !== undefined && minutesEntre(x.essai, now) < p.cfg.grace;
}

/**
 * Un lancement a rendu 255 : la machine entre en pause, ou y reste. Le premier est journalisé `douteux` (dit au lead), les essais suivants `pause` :
 * une machine coupée une nuit ne remplit pas le tour du lead, son trou signalé le dit une fois.
 */
export function mettreEnPause(p: Pausable, machine: string, x: { projet: string; lot: string }, cause: string): void {
  const a = p.horloge().toISOString();
  const avant = p.etat.pauses?.[machine];
  p.etat.pauses = { ...p.etat.pauses, [machine]: { depuis: avant?.depuis ?? a, essai: a, cause } };
  const dit = `${cause} (connexion ssh coupée : le run a peut-être démarré, vérifier sur ${machine})`;
  journaliser(p.home, { a, type: avant ? 'pause' : 'douteux', machine, ...x, cause: dit });
  p.lignes.push(`douteux ${x.projet}:${x.lot} sur ${machine} : ${dit} — ${machine} en pause, prochain essai dans ${p.cfg.grace} min ; aucun refus compté au lot`);
}

/** Un lancement est parvenu à la machine (parti, ou refusé par elle) : sa pause est levée. */
export function leverPause(p: Pausable, machine: string): void {
  const x = p.etat.pauses?.[machine];
  if (!x) return;
  delete p.etat.pauses![machine];
  const minutes = minutesEntre(x.depuis, p.horloge());
  journaliser(p.home, { a: p.horloge().toISOString(), type: 'pause', machine, cause: 'levée : la machine répond', minutes });
  p.lignes.push(`machine ${machine} : ssh répond, pause levée après ${minutes} min`);
}
