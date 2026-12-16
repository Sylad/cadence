// L1136 : un lot qui cite le banc (« vérifié sur le banc » dans son titre, son objectif, ses cas ou ses notes) ne se clôt pas sans preuve de banc
// au sha de son dernier commit de travail : la dernière note `banc <sha> : <ce que le banc a montré>` du lot. Vécu 10-12 (compte pro) : 4 corrections
// de revue sur 8 pour un banc non joué ou un test -banc manquant. `raf done` le refuse (--force : avertissement) ; le moteur laisse un tel lot
// intégré « banc dû » au lead, sans raf review ni raf done (moteur-integration.ts).
import { tryGit } from '../git.js';
import { lotWork } from './audit.js';
import type { Lot, Plan } from './plan.js';

/** « vérifié sur le banc », « vérifiée au banc », « à vérifier sur le banc », sans accent compris. */
const CITE_BANC = /v[ée]rifi[a-zé]*\s+(?:sur|au)\s+(?:le\s+)?banc\b/i;
/** Les guillemets ouvrants et leur fermant : le texte entre eux cite la phrase sans la dire du lot (le titre de L1136 lui-même). */
const GUILLEMETS: Record<string, string> = { '«': '»', '"': '"', '“': '”' };

/**
 * Le texte sans ses passages entre guillemets, en un seul parcours. Un guillemet jamais fermé ne cite rien (`écran 27" vérifié sur le banc`) :
 * le texte qui le suit est gardé.
 */
function horsCitations(texte: string): string {
  let out = '';
  let cite = '';
  let ferme: string | null = null;
  for (const ch of texte) {
    if (ferme === null && ch in GUILLEMETS) [ferme, cite] = [GUILLEMETS[ch]!, ch];
    else if (ferme === null) out += ch;
    else if (ch === ferme) [ferme, cite] = [null, ''];
    else cite += ch;
  }
  return `${out} ${cite}`;
}

/** Une note de preuve : `banc <sha, 7 à 40 hexa> : <texte non vide>`. */
const PREUVE = /^\s*banc\s+([0-9a-f]{7,40})\s*:\s*\S/i;

/** Le texte dit-il, hors citation entre guillemets, que le lot est vérifié sur le banc ? */
export const citeLeBanc = (texte: string): boolean => CITE_BANC.test(horsCitations(texte));

/** Le lot cite-t-il le banc (titre, objectif, cas, notes hors notes de preuve) ? */
export function lotCiteLeBanc(lot: Pick<Lot, 'title' | 'goal' | 'cas' | 'notes'>): boolean {
  return [lot.title, lot.goal ?? '', ...(lot.cas ?? []), ...lot.notes.filter((n) => !estPreuveDeBanc(n.text)).map((n) => n.text)].some(citeLeBanc);
}

/** Le sha (en minuscules) qu'une note de preuve de banc nomme, ou null quand la note n'en est pas une. */
export function shaDePreuve(texte: string): string | null {
  return PREUVE.exec(texte)?.[1]?.toLowerCase() ?? null;
}

export const estPreuveDeBanc = (texte: string): boolean => shaDePreuve(texte) !== null;

/**
 * Pourquoi `lotId` ne peut pas être clos faute de preuve de banc, ou null. Seule la DERNIÈRE note de preuve compte (une note plus ancienne au bon
 * sha ne rattrape pas une preuve plus récente sur un autre) ; son sha doit désigner, sans ambiguïté, le dernier commit de travail du lot dans
 * `root` (un commit venu après le banc le rend périmé ; une copie rebasée ou reportée est un autre commit : le banc se rejoue sur le code intégré).
 * Sans commit de travail ici (lot sans code, travail dans un dépôt voisin), la preuve doit nommer un commit qui existe.
 */
export function bancDu(plan: Plan, root: string, lotId: string): string | null {
  if (plan.readonly) return null;
  const lot = plan.lots().find((l) => l.id === lotId);
  if (!lot || !lotCiteLeBanc(lot)) return null;
  const tete = lotWork(plan, root, lotId)[0]?.sha ?? null;
  const attendu = tete ? tete.slice(0, 12) : '<sha joué>';
  const commande = `raf note ${lotId} "banc ${attendu} : <ce que le banc a montré>"`;
  const preuve = [...lot.notes].reverse().find((n) => estPreuveDeBanc(n.text));
  const cite = `${lotId} cite le banc (« vérifié sur le banc »)`;
  if (!preuve) return `${cite} sans preuve de banc : jouer le banc${tete ? ` au commit ${attendu}` : ''}, puis ${commande}`;
  const nomme = shaDePreuve(preuve.text)!;
  // --verify refuse un préfixe ambigu : deux commits qui commencent pareil ne valent pas preuve
  const resolu = tryGit(root, ['rev-parse', '--verify', '--quiet', `${nomme}^{commit}`]);
  if (!resolu) return `${cite} : la preuve de banc du ${preuve.date} nomme ${nomme}, commit inconnu ou ambigu ici — jouer le banc puis ${commande}`;
  if (tete && resolu !== tete) {
    return `${cite} : la preuve de banc du ${preuve.date} est à ${resolu.slice(0, 12)}, le dernier commit du lot est ${attendu} — rejouer le banc puis ${commande}`;
  }
  return null;
}
