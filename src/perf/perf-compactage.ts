// L1304 (#106) : le temps de compactage des runs dans `cadence perf`. Lu dans la mesure que `cadence run` note à la fin de chaque run (`compactages` de
// l'état, scripts/compactages-run.mjs) : un run d'avant cette mesure, ou sans transcription lisible, est « non mesuré », jamais 0.
import { aDireCompactages, compactagePerdu, direCompactages, type Compactages } from '../../scripts/compactages-run.mjs';
import { toDay, type Day } from '../dates.js';
import type { Windows } from './perf.js';
import { finDuRun, sansSessionJouee, type ProjectRun } from './perf-runs.js';

/** Ce que la mesure lit d'un état de run (sous-ensemble de `ProjectRun`, perf-runs.ts). */
type CompactageState = Pick<ProjectRun, 'id' | 'project' | 'lot' | 'etat' | 'debut' | 'fin' | 'etapes' | 'clos' | 'compactages'
  | 'lancement' | 'perime_au_lancement' | 'interrompu_au_lancement' | 'connexion_au_lancement' | 'plafond'>;
/** Un run nommé dans `--json` ; `lot` : `projet:lot`, null pour un run sans lot. */
interface RunNomme { id: string; lot: string | null }
/** Un run qui a compacté, ou dont une session n'a pas pu être lue ; `perdu` : ses minutes passent le seuil de son projet. */
interface RunCompacte extends RunNomme { mesure: Compactages; perdu: boolean }
/** Les compactages d'une fenêtre ; `runs` : les runs mesurables, chacun dans une seule des trois listes ; `minutes` et `minutesPerdues` : les durées connues seulement, `sansDuree` compte les autres. */
interface CompactageRuns {
  runs: number; mesures: number; nombre: number; minutes: number; sansDuree: number;
  auDela: number; minutesPerdues: number; parRun: RunCompacte[];
  /** Les runs mesurés à zéro, et ceux sans mesure : un 0 ne se confond pas avec une mesure absente. */
  sansCompactage: RunNomme[]; nonMesures: RunNomme[];
}
export interface CompactagesFenetres { current: CompactageRuns | null; previous: CompactageRuns | null }

const minutes = (ms: number) => Math.round(ms / 6000) / 10;
const jour = (s: CompactageState): Day | null => {
  const t = Date.parse(finDuRun(s) ?? s.debut);
  return Number.isNaN(t) ? null : toDay(new Date(t));
};

const nomme = (s: CompactageState): RunNomme => ({ id: s.id, lot: s.lot ? `${s.project}:${s.lot}` : null });
/** `lancement` : tué pendant la vérification du lancement. Lu ici et pas dans `sansSessionJouee` : `cadence suivant` tient pour ouvert un run qui se lance. */
const sansSession = (s: CompactageState): boolean => sansSessionJouee(s) || !!s.lancement;
/** Faux pour un run qui n'a rien à mesurer : en cours (la mesure s'écrit à sa fin ; celle d'un tour d'avant compte), ou sans session (refusé ou tué au lancement). */
const mesurable = (s: CompactageState): boolean => !!s.compactages || !(sansSession(s) || (s.etat === 'en-cours' && !s.clos));

function mesure(tous: CompactageState[]): CompactageRuns | null {
  const states = tous.filter(mesurable);
  if (states.length === 0) return null;
  const mesures = states.flatMap((s): RunCompacte[] => {
    const c = s.compactages;
    return c ? [{ ...nomme(s), mesure: c, perdu: compactagePerdu(c) }] : [];
  });
  const parRun = mesures.filter((r) => aDireCompactages(r.mesure)).sort((a, b) => b.mesure.ms - a.mesure.ms), perdus = parRun.filter((r) => r.perdu);
  const somme = (rs: RunCompacte[], f: (c: Compactages) => number) => rs.reduce((n, r) => n + f(r.mesure), 0);
  return { runs: states.length, mesures: mesures.length, nombre: somme(parRun, (c) => c.nombre), minutes: minutes(somme(parRun, (c) => c.ms)),
    sansDuree: somme(parRun, (c) => c.sans_duree), auDela: perdus.length, minutesPerdues: minutes(somme(perdus, (c) => c.ms)), parRun,
    sansCompactage: mesures.filter((r) => !aDireCompactages(r.mesure)).map(({ id, lot }) => ({ id, lot })),
    nonMesures: states.filter((s) => !s.compactages).map(nomme) };
}

/** Les compactages de chaque fenêtre, les runs datés de leur fin (à défaut de leur clôture, de leur début) ; null : aucun run mesurable dans la fenêtre. */
export function compactagesDesRuns(states: CompactageState[], windows: Windows): CompactagesFenetres {
  const dans = (w: Windows['current']) => states.filter((s) => { const d = jour(s); return d !== null && w.days > 0 && d >= w.from && d <= w.to; });
  return { current: mesure(dans(windows.current)), previous: mesure(dans(windows.previous)) };
}

const RUNS_DITS = 10;
/** « 25 en 58.1 min, dont 1 de durée inconnue » ; tout sans durée : « 3, durée inconnue ». */
const total = (c: CompactageRuns): string => {
  if (c.nombre === 0) return '0';
  if (c.sansDuree === c.nombre) return `${c.nombre}, durée inconnue`;
  return `${c.nombre} en ${c.minutes} min${c.sansDuree ? `, dont ${c.sansDuree} de durée inconnue` : ''}`;
};
/** Les lignes de `cadence perf` : rien sans run mesurable dans la fenêtre courante ; au plus dix runs, le plus lourd d'abord. */
export function compactagesLines(m: CompactagesFenetres | undefined): string[] {
  const c = m?.current;
  if (!c) return [];
  const avant = ` · précédente ${m.previous?.mesures ? total(m.previous) : 'n/d'}`;
  if (c.mesures === 0) return ['', 'Compactages (cadence run, L1304)', `  non mesurés (${c.runs} run(s))${avant}`];
  const reste = c.parRun.length - RUNS_DITS;
  return ['', 'Compactages (cadence run, L1304)', `  ${total(c)} (${c.mesures} run(s) mesuré(s) sur ${c.runs})${avant}`,
    `  au-delà du seuil (run.compactLossPercent) : ${c.auDela} run(s), ${c.minutesPerdues} min perdues`,
    ...c.parRun.slice(0, RUNS_DITS).map((r) => `  ${r.lot ?? 'sans lot'} (${r.id}) : ${direCompactages(r.mesure)}`),
    ...(reste > 0 ? [`  +${reste} autre(s) run(s) (--json)`] : [])];
}
