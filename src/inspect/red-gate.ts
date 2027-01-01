// L1386 (#107) : ce que coûte une porte rouge. Vécu : 6,6 min annoncées (la porte rouge seule) quand la session corrigeait puis rejouait une porte de
// 14 min. Le temps perdu va de la porte rouge au verdict vert suivant du même run, en trois parts : la porte rouge, la correction et les attentes, la
// porte rejouée.
import { finEcrite, type ProjectRun } from '../perf/perf-runs.js';

/** Les trois parts d'une porte rouge, en minutes ; leur somme est la perte. Exactes par porte, arrondies une seule fois, à la cause (`roundParts`). */
export interface RedGateParts {
  /** La porte rouge elle-même. */
  gate: number;
  /** De son verdict au départ de la porte suivante (ou à la fin du run) : correction, attente du quota, d'une réponse, d'un créneau. */
  fix: number;
  /** La porte verte qui clôt la perte ; 0 quand la porte suivante est rouge (elle a sa propre perte) ou qu'aucune ne suit. */
  replay: number;
}
interface RedGate {
  parts: RedGateParts;
  /** Aucune porte verte ne suit dans le run : la perte va jusqu'à la fin du run. */
  noGreen: boolean;
}

const tenth = (n: number) => Math.round(n * 10) / 10;
export const sumParts = (p: RedGateParts): number => p.gate + p.fix + p.replay;
export const addParts = (a: RedGateParts, b: RedGateParts): RedGateParts => ({ gate: a.gate + b.gate, fix: a.fix + b.fix, replay: a.replay + b.replay });
/** Au dixième, en arrondissant les cumuls sous `total` (la perte affichée) : aucune part négative, et leur somme affichée égale ce total. */
export function roundParts(p: RedGateParts, total: number): RedGateParts {
  const toReplay = Math.min(total, tenth(p.gate + p.fix)), gate = Math.min(toReplay, tenth(p.gate));
  return { gate, fix: tenth(toReplay - gate), replay: tenth(total - toReplay) };
}

const instant = (v: unknown): number => (typeof v === 'string' ? Date.parse(v) : NaN);
const length = (v: unknown): number => (typeof v === 'number' && v >= 0 ? v * 1000 : NaN);

/** Le moment où le run a fini : sa dernière étape « fin », qu'il écrit lui-même ; sinon `end` (une clôture à la main vient parfois des jours après). */
function runEnd(s: ProjectRun, after: number, end: number): number {
  const written = instant(finEcrite(s));
  return written >= after ? written : end;
}

/**
 * Une entrée par porte rouge du run, dans l'ordre ; null : durée non mesurée (porte sans heure de fin, d'un état d'avant la 3.6.0, ou heures qui se
 * contredisent). Une porte rouge suivie d'une autre rouge s'arrête au départ de celle-ci : bout à bout, elles couvrent le temps jusqu'au vert, une fois.
 */
export function redGates(s: ProjectRun, end: number): (RedGate | null)[] {
  const gates = s.portes ?? [];
  return gates.flatMap((red, i) => {
    if (red.ok !== false) return [];
    const next = gates[i + 1], verdict = instant(red.fin), gate = length(red.duree_s);
    const replay = next?.ok === true ? length(next.duree_s) : 0;
    const nextStart = next ? instant(next.fin) - length(next.duree_s) : runEnd(s, verdict, end);
    const fix = nextStart - verdict;
    if (!Number.isFinite(gate + fix) || fix < -1000) return [null]; // 1 s : `duree_s` est arrondie, `fin` est écrite juste après elle
    const parts = { gate: gate / 60_000, fix: Math.max(0, fix) / 60_000, replay: replay / 60_000 };
    return [{ parts, noGreen: !gates.slice(i + 1).some((g) => g.ok === true) }];
  });
}
