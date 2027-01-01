// L1363 : le guet, un passage lancé par un minuteur. Il joue les contrôles des sentences ouvertes, lit les faits et n'appelle le juge que pour du neuf : une
// cause au-dessus de son seuil de minutes, ou un refus de publication, d'intégration, de livraison ou de mise en service.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isObject } from '../config/yaml-keys.js';
import { toDay } from '../dates.js';
import { RafError } from '../plan/plan-types.js';
import { releaseLock, takeLock } from '../porte/lock.js';
import type { ClaudeFn } from '../session-claude/launch.js';
import { commande, type ConfigInquisition, seuilDe } from './inquisition-config.js';
import { type Faits, lireFaits } from './faits.js';
import { juger, lirePassages } from './juge.js';
import { dossierEtat, ecrireJson, expier, lireRegistre } from './registre.js';
import { nomDeCause } from './texte.js';

const JOUR_MS = 86_400_000;
export const FENETRE_JOURS = 7;
interface Declencheur { cle: string; dit: string }
/** Ce que le juge a déjà vu : la clé d'un déclencheur et la date de son jugement ; `lu` : le dernier passage qui n'a rien laissé en attente. */
interface Vus { lu?: string; cles: Record<string, string> }

/** Les déclencheurs des faits : une cause d'un lot n'en est un qu'une fois, son dépassement grandit sans rappeler le juge. */
function declencheursDe(f: Faits, seuils: Record<string, number>): Declencheur[] {
  const causes = f.lots.flatMap((l) => l.causes.filter((c) => c.minutes > seuilDe(c.cause, seuils)).map((c) => ({
    cle: JSON.stringify(['minutes', l.depot, l.lot, c.cause]), dit: `${l.projet}:${l.lot} — ${nomDeCause(c.cause)} ${c.minutes} min, seuil ${seuilDe(c.cause, seuils)}`,
  })));
  return [...causes, ...f.refus.map((r) => ({ cle: r.id, dit: `refus (${r.type}) ${r.projet}${r.lot ? `:${r.lot}` : ''} le ${r.a} — ${r.motif || 'motif non noté'}` }))];
}

function lireVus(f: string): Vus {
  if (!existsSync(f)) return { cles: {} };
  let v: unknown;
  try { v = JSON.parse(readFileSync(f, 'utf8')); } catch { v = null; }
  if (isObject(v) && isObject(v.cles)) return v as unknown as Vus;
  throw new RafError(`${f} illisible : le guet ne sait plus ce que le juge a vu ; le supprimer rejuge les faits des ${FENETRE_JOURS} derniers jours`);
}

/** Le début de la fenêtre : 7 jours, plus loin si le dernier passage est plus ancien ou si un seuil demande plus d'attente. */
function debut(now: Date, vus: Vus, seuils: Record<string, number>): Date {
  const parSeuil = now.getTime() - Math.max(...Object.values(seuils)) * 60_000 - JOUR_MS, dernier = Date.parse(vus.lu ?? '');
  return new Date(Math.min(now.getTime() - FENETRE_JOURS * JOUR_MS, parSeuil, Number.isNaN(dernier) ? Infinity : dernier - JOUR_MS));
}

interface OptsGuet { claude: ClaudeFn; home: string; env: NodeJS.ProcessEnv; now: () => Date; depth: number; dire: (l: string) => void }

/** Les passages que le guet a déjà demandés au juge aujourd'hui, quand le plafond est posé et atteint ; null sinon. */
function plafondAtteint(c: ConfigInquisition, o: OptsGuet, now: Date): number | null {
  if (c.passagesParJour === undefined) return null;
  const n = lirePassages(o.home, c.racine).filter((p) => p.origine === 'guet' && toDay(new Date(p.a)) === toDay(now)).length;
  return n >= c.passagesParJour ? n : null;
}

async function passer(c: ConfigInquisition, o: OptsGuet, etat: string): Promise<boolean> {
  const now = o.now(), fichier = join(etat, 'guet.json'), vus = lireVus(fichier);
  (await expier(c, { home: o.home, env: o.env, now })).forEach(o.dire);
  const faits = lireFaits(c.racine, { env: o.env, now, depuis: debut(now, vus, c.seuils), depth: o.depth });
  faits.erreurs.forEach((e) => o.dire(`non lu : ${e}`));
  const expiees = lireRegistre(c).sentences.filter((s) => s.etat === 'expiée').map((s) => s.id);
  if (expiees.length) o.dire(`à purger ou rouvrir par le juge : ${expiees.join(', ')} (${commande(c, 'juger')})`);
  const neufs = declencheursDe(faits, c.seuils).filter((d) => !Object.hasOwn(vus.cles, d.cle));
  neufs.forEach((d) => o.dire(`déclencheur : ${d.dit}`));
  if (!neufs.length) {
    o.dire('guet : rien de neuf, juge non appelé');
    ecrireJson(fichier, { ...vus, lu: now.toISOString() });
    return true;
  }
  const plafond = plafondAtteint(c, o, now);
  if (plafond !== null) {
    o.dire(`guet : plafond atteint (${plafond} passage(s) aujourd'hui, inquisition.passagesParJour: ${c.passagesParJour}), juge non appelé ; ${neufs.length} déclencheur(s) gardé(s)`);
    return true;
  }
  const rendu = await juger(c, faits, { ...o, origine: 'guet', declencheurs: neufs.map((d) => d.dit) });
  if (rendu) ecrireJson(fichier, { lu: now.toISOString(), cles: { ...vus.cles, ...Object.fromEntries(neufs.map((d) => [d.cle, now.toISOString()])) } });
  else o.dire(`guet : ${neufs.length} déclencheur(s) non jugé(s), repris au prochain passage`);
  return rendu;
}

/** Un passage du guet, un seul à la fois par dossier ; faux seulement si le juge appelé n'a rien rendu. */
export async function guetter(c: ConfigInquisition, o: OptsGuet): Promise<boolean> {
  const etat = dossierEtat(o.home, c.racine), verrou = join(etat, 'guet.lock');
  const pris = takeLock(verrou, { pid: process.pid, wave: 'guet', started: o.now().toISOString() });
  if (!pris.ok) {
    o.dire(`guet : un passage est déjà en cours (processus ${pris.held.pid}, depuis ${pris.held.started}), rien à faire`);
    return true;
  }
  try {
    return await passer(c, o, etat);
  } finally {
    releaseLock(verrou, process.pid);
  }
}
