// Les gestes du lead sur l'état du moteur : `cadence moteur oublier` et `cadence moteur lu` (L1081), sous le verrou du passage.
// L1303 (ticket #105) : la clé tapée est cherchée parmi celles que le moteur connaît. Avant, `project:L12` tapé pour `parent/project:L12` répondait
// « rien à oublier » avec le code 0, et le lot restait hors de la file sans que rien le dise.
import { dirname } from 'node:path';
import { RafError } from '../plan/plan-types.js';
import { lireRunsVus } from './finis-vus.js';
import { trouverMoteur } from './moteur-config.js';
import { etatMachine } from './moteur-machines.js';
import { cleLot, ecrireEtat, lireEtat, prendreVerrou, type EtatMoteur } from './moteur-etat.js';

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

/** Les clés que désigne `tapee` : elle-même si elle est connue, sinon celles qui finissent par `/<tapee>` (le dossier du projet a été omis). */
function designees(cles: Iterable<string>, tapee: string): string[] {
  const connues = [...new Set(cles)];
  return connues.includes(tapee) ? [tapee] : connues.filter((k) => k.endsWith(`/${tapee}`));
}

const LISTE_MAX = 10;

/** La seule clé que désigne `tapee`, ou un refus (code 2) qui liste les clés possibles, chacune en commande à taper. */
function laCle(geste: string, cles: Iterable<string>, tapee: string): string {
  const connues = [...new Set(cles)].sort((a, b) => a.localeCompare(b));
  const vues = designees(connues, tapee);
  if (vues.length === 1) return vues[0]!;
  const debut = `moteur ${geste} : ${tapee}`;
  if (!connues.length) throw new RafError(`${debut} : aucun lot connu du moteur, rien n'est fait`);
  // aucune : d'abord celles du même lot ou du même projet (dernier dossier de son nom), sinon toutes
  const lot = tapee.slice(tapee.lastIndexOf(':'));
  const nom = (k: string): string => k.slice(k.lastIndexOf('/', k.lastIndexOf(':')) + 1, k.lastIndexOf(':'));
  const proches = connues.filter((k) => k.endsWith(lot) || nom(k) === nom(tapee));
  const liste = vues.length ? vues : proches.length ? proches : connues;
  const quoi = vues.length ? `désigne ${vues.length} lots, rien n'est fait ; taper la clé entière` : 'inconnu du moteur, rien n\'est fait ; clés possibles';
  const reste = liste.length > LISTE_MAX ? [`  … et ${liste.length - LISTE_MAX} autres`] : [];
  throw new RafError([`${debut} ${quoi} :`, ...liste.slice(0, LISTE_MAX).map((k) => `  cadence moteur ${geste} ${k}`), ...reste].join('\n'));
}

/** Les lots que le moteur retient, d'après son état et le dernier relevé gardé de chaque machine (runs finis) ; un oubli déjà demandé n'en est pas un. */
function clesRetenues(home: string, e: EtatMoteur): string[] {
  return [
    ...e.lances.map((l) => cleLot(l.projet, l.lot)), ...Object.keys(e.refus), ...Object.keys(e.ecartes ?? {}),
    ...e.questions.filter((q) => q.startsWith('refus:')).map((q) => q.slice('refus:'.length)),
    ...[...lireRunsVus(home).values()].flatMap((r) => r.runs.filter((x) => !x.enCours && !(x.run && e.runsIgnores.includes(x.run))).map((x) => x.cle)),
  ];
}

/** Les lots des runs finis que montrent les machines de la clé `moteur:` trouvée depuis `cwd` ; sans clé, ou machine illisible : aucun. */
function clesDesMachines(home: string, o: { cwd: string; env: NodeJS.ProcessEnv }): string[] {
  const cfg = trouverMoteur(o.cwd);
  return (cfg?.machines ?? []).flatMap((m) => {
    const v = etatMachine(m, { cwd: dirname(cfg!.file), env: o.env, home, projets: new Map() });
    return 'erreur' in v ? [] : v.runs.flatMap((r) => (r.fini && r.lot ? [cleLot(r.projet, r.lot)] : []));
  });
}

/**
 * Les clés que les machines ajoutent à celles de l'état, pour `tapee` : une clé courte peut en désigner une de plus chez elles ; une clé entière
 * connue de l'état, aucune. Lues (ssh) avant de prendre le verrou. `oublier` et `lu` cherchent ainsi dans les mêmes clés.
 */
function clesEnPlus(home: string, tapee: string, o: { cwd: string; env: NodeJS.ProcessEnv }): string[] {
  return clesRetenues(home, lireEtat(home)).includes(tapee) ? [] : clesDesMachines(home, o);
}

/**
 * Oublie un lot (lancements, refus, et les runs finis que les machines montrent pour lui, reconnus par leur id au prochain passage) :
 * le moteur pourra le tirer de nouveau. Rend la clé entière oubliée ; `tapee` inconnue ou ambiguë : refus, rien n'est écrit (`laCle`).
 */
export function oublier(home: string, tapee: string, o: { cwd: string; env: NodeJS.ProcessEnv }): string {
  const vues = clesEnPlus(home, tapee, o);
  return sousVerrou(home, 'oublier', (e) => {
    const cle = laCle('oublier', [...clesRetenues(home, e), ...vues], tapee);
    e.lances = e.lances.filter((l) => cleLot(l.projet, l.lot) !== cle);
    delete e.refus[cle];
    delete e.ecartes?.[cle];
    e.questions = e.questions.filter((q) => q !== `refus:${cle}`);
    if (!e.oublies.includes(cle)) e.oublies.push(cle);
    return cle;
  });
}

/** Marque lus les FINI d'un lot (`projet:lot`), ou tous (`tout`) : le tour ne les montre plus. Rend la clé entière et le nombre marqué. */
export function marquerLus(home: string, cible: string, now: Date, o: { cwd: string; env: NodeJS.ProcessEnv }): { cle: string; lus: number } {
  const vues = cible === 'tout' ? [] : clesEnPlus(home, cible, o);
  return sousVerrou(home, 'lu', (e) => {
    const finis = e.lances.filter((l) => l.fini);
    const cle = cible === 'tout' ? cible : laCle('lu', [...clesRetenues(home, e), ...vues], cible);
    const lus = finis.filter((l) => !l.lu && (cible === 'tout' || cleLot(l.projet, l.lot) === cle));
    for (const l of lus) l.lu = now.toISOString();
    return { cle, lus: lus.length };
  });
}
