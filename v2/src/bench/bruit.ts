// Le passage A contre A (`A` et son jumeau `A-bis`, sans juge) qui mesure le bruit de temps des bancs : en série pour le seuil de chaque banc
// (L738), en parallèle pour décider si le court et les répétitions des séquences peuvent tourner en même temps (L902). Ni vert ni rouge pour la garde.
import { join } from 'node:path';
import type { Io } from '../io.js';
import { listerBancs, racineBanc } from './banc.js';
import { chargerBras, executeurClaude } from './bras.js';
import { nombreCoeurs, seuilCharge } from './charge.js';
import { depotMesure, empreinte, jumeau, lirePassages, passage, pretAPasser, REPO, type Enfants } from './cli.js';
import { decisionParallele, PARALLELES_BRUIT, REPETITIONS_BRUIT_PARALLELE, type DecisionParallele } from './parallele.js';
import { preparer } from './preparer.js';
import { BANCS_COURT, bancsARemesurer, PUBLIE } from './verdict.js';

/** Les numéros des bancs du court que le banc complet remesure (`bancsARemesurer`). */
export const numerosARemesurer = (racine: string, maintenant: Date): string[] =>
  bancsARemesurer(lirePassages(racine), maintenant, listerBancs(racine, BANCS_COURT)).map((id) => id.split('-')[0]);

/** La décision du parallèle sur les bancs du court de la racine (L902). */
export const decisionCourt = (racine: string, maintenant: Date): DecisionParallele =>
  decisionParallele(lirePassages(racine), maintenant, listerBancs(racine, BANCS_COURT));
/** Sa ligne : admis, ou en série et pourquoi. */
export const ligneDecision = (d: DecisionParallele): string => `${d.admis ? 'admis' : 'en série'} — ${d.raison}`;

/** Comment jouer le passage : `compte` (banc complet seulement : `-bruit` ou `-bruit-parallele`, comptés), bancs `paralleles` à la fois, `repetitions`. */
type Mode = { compte: boolean; paralleles: number; repetitions: number };
const SERIE: Mode = { compte: false, paralleles: 1, repetitions: 1 };

/** Le refus du passage A contre A (bras A absent, A-bis réservé, empreinte inconnue, dépôt non prêt), ou null. */
function refusBruit(racine: string, emp: string, repo: string): string | null {
  const ref = PUBLIE.reference, cand = jumeau(ref);
  try {
    const tous = chargerBras(racine);
    if (!tous[ref]) return `bras ${ref} absent de ${racine}/bras.yaml`;
    if (tous[cand]) return `bras ${cand} déjà défini dans ${racine}/bras.yaml : il est réservé au jumeau de ${ref}`;
    return emp === 'inconnue' ? 'empreinte inconnue (pas de dépôt git)' : pretAPasser(repo, { [ref]: tous[ref] }, racine);
  } catch (e) { return e instanceof Error ? e.message : String(e); }
}

/** Les bancs à jouer : ceux donnés, le court entier en parallèle (L902), sinon ceux du court à remesurer. */
function numerosBruit(racine: string, bancs: string | undefined, m: Mode, io: Io): string[] {
  if (bancs) return bancs.split(',').filter(Boolean);
  return m.paralleles > 1 ? BANCS_COURT : numerosARemesurer(racine, io.now());
}

/**
 * `cadence2 bench bruit [--bancs 3,7]`, passage A contre A sans juge (A et son jumeau, même empreinte de bras), sur les bancs donnés ou ceux à
 * remesurer. 0 si chaque banc a mesuré son écart, 1 sinon, 2 si refusé ; rien à remesurer : 0. À la main, le passage est `-bruit-main`
 * (`-bruit-parallele-main` en parallèle), jamais compté ; `compte` (appelé par `complet` seulement, aucune sous-commande) le nomme `-bruit`
 * (`-bruit-parallele`), compté. En parallèle, chaque banc dans son processus, avec ses ports, puis la ligne de la décision (L902).
 */
async function remesurerBruit(racine: string, bancs: string | undefined, repo: string, io: Io, m: Mode): Promise<number> {
  const numeros = numerosBruit(racine, bancs, m, io), emp = empreinte(repo);
  if (!numeros.length) { io.out('bruit : aucun banc à remesurer (aucun banc bruité, aucun bruit qui expire dans les 7 jours)'); return 0; }
  const refus = refusBruit(racine, emp, repo);
  if (refus) { io.err(`bench bruit refusé : ${refus}`); return 2; }
  const enfants: Enfants | undefined = m.paralleles > 1 ? { lanceur: [process.execPath, join(repo, 'v2', 'bin', 'cadence2.js')], paralleles: m.paralleles } : undefined;
  const v = await passage({ racine, numeros, niveau: 'bruit', ref: PUBLIE.reference, cand: jumeau(PUBLIE.reference), hebdo: false, juge: 'opus',
    exec: executeurClaude, prep: preparer, maintenant: io.now(), empreinte: emp, home: io.env.HOME ?? '', out: io.out, depot: depotMesure(repo),
    bruitCompte: m.compte, repetitions: m.repetitions, reglagesCharge: { seuil: seuilCharge(nombreCoeurs(), io.env) }, ...(enfants && { enfants }) });
  if (enfants) io.out(`parallèle (L902) : ${ligneDecision(decisionCourt(racine, io.now()))}`);
  return v.vert ? 0 : 1;
}

const entier = (args: string[], nom: string): number | null => {
  const i = args.indexOf(`--${nom}`);
  if (i < 0) return 1;
  return /^[1-9]\d*$/.test(args[i + 1] ?? '') ? Number(args[i + 1]) : null;
};

/** `cadence2 bench bruit [--bancs 3,7] [--paralleles N] [--repetitions N]`, à la main : jamais compté (ni pour le seuil, ni pour la décision). */
export function commandeBruit(racine: string, args: string[], io: Io, repo = REPO): Promise<number> {
  const paralleles = entier(args, 'paralleles'), repetitions = entier(args, 'repetitions'), i = args.indexOf('--bancs');
  if (paralleles === null || repetitions === null) {
    io.err('usage : cadence2 bench bruit [--bancs 3,7] [--paralleles N] [--repetitions N] (entiers ≥ 1)');
    return Promise.resolve(2);
  }
  return remesurerBruit(racine, i >= 0 ? args[i + 1] : undefined, repo, io, { ...SERIE, paralleles, repetitions });
}

/** Le passage A contre A du banc complet, seul compté pour le bruit ; à la main, `bench bruit` ne peut pas débloquer la garde de publication. */
export const bruitDuSamedi = (numeros: string[], io: Io, repo = REPO): Promise<number> =>
  remesurerBruit(racineBanc(io.env), numeros.join(','), repo, io, { ...SERIE, compte: true });

/** Le passage A contre A du banc complet joué en parallèle (L902), seul compté pour décider du parallèle : les bancs du court, PARALLELES_BRUIT à
 * la fois, REPETITIONS_BRUIT_PARALLELE répétitions (autant de paires par banc qu'en demande la décision). */
export const bruitParalleleDuComplet = (io: Io, repo = REPO): Promise<number> =>
  remesurerBruit(racineBanc(io.env), BANCS_COURT.join(','), repo, io, { compte: true, paralleles: PARALLELES_BRUIT, repetitions: REPETITIONS_BRUIT_PARALLELE });
