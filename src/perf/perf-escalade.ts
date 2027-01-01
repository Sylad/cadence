// La mesure du plafond de coût avant l'escalade vers Fable, dans `cadence perf`. Lue dans les états de `cadence run` (perf-runs.ts) : la part de la
// dépense des runs qui ont escaladé vers Fable (3e passe de correction du lot, deux revues non conformes), et les lots rendus au lead pour plafond.
// Une mesure a trouvé 26 % de la dépense pour 8 % des runs escaladés : d'où le plafond, et cette mesure pour le suivre.
import { toDay, type Day } from '../dates.js';
import type { PerfResult, Windows } from './perf.js';
import type { CompactagesFenetres } from './perf-compactage.js';
import { finDuRun, type ProjectRun } from './perf-runs.js';

/** Ce que la mesure lit d'un état de run (sous-ensemble de `Etat`, v2/src/run/run.ts). */
interface EscaladeState {
  project: string;
  lot?: string;
  debut: string;
  fin?: string;
  etat?: string;
  etapes?: ProjectRun['etapes'];
  clos?: { date?: string };
  cout_usd?: number;
  modele?: string;
  modele_raison?: string;
  passes?: { modele?: string; raison?: string }[];
  plafond?: unknown;
}

/** La dépense des runs d'une fenêtre (en dollars, `cout_usd`), celle des runs escaladés vers Fable, et les lots rendus pour plafond. */
interface EscaladeRuns {
  runs: number;
  depense: number;
  escalades: number;
  depenseEscalade: number;
  /** Part de la dépense en escalade ; null sans dépense. */
  part: number | null;
  /** Lots dont un run a été rendu au lead pour plafond de coût. */
  lotsPlafond: number;
}

/** Les raisons d'escalade d'escalade.ts ; jamais `--modele`, `CADENCE_RUN_MODELE` ni la limite Opus. */
const ESCALADE = /revues non conformes|e passe de correction/;
const escalade = (s: EscaladeState): boolean =>
  (s.passes ?? []).some((p) => p.modele === 'fable' && ESCALADE.test(p.raison ?? '')) || (s.modele === 'fable' && ESCALADE.test(s.modele_raison ?? ''));
const cout = (s: EscaladeState) => (typeof s.cout_usd === 'number' && Number.isFinite(s.cout_usd) ? s.cout_usd : 0);
const jour = (s: EscaladeState): Day | null => {
  const t = Date.parse(finDuRun(s) ?? s.debut);
  return Number.isNaN(t) ? null : toDay(new Date(t));
};

type ParFenetre = { current: EscaladeRuns | null; previous: EscaladeRuns | null };
/**
 * Le résultat de `cadence perf` lu dans un dossier (perf-read.ts) : `escaladeRuns`, la mesure du plafond de coût, en
 * plus ; rendue par `escaladeLines` après `renderPerf` ; `compactagesRuns` (L1304), par `compactagesLines` ensuite.
 */
export type PerfAvecEscalade = PerfResult & { escaladeRuns?: ParFenetre; compactagesRuns?: CompactagesFenetres };

function mesure(states: EscaladeState[]): EscaladeRuns | null {
  if (states.length === 0) return null;
  const esc = states.filter(escalade), depense = states.reduce((n, s) => n + cout(s), 0), depenseEscalade = esc.reduce((n, s) => n + cout(s), 0);
  const lots = new Set(states.filter((s) => s.plafond && s.lot).map((s) => `${s.project}\0${s.lot}`));
  return { runs: states.length, depense, escalades: esc.length, depenseEscalade, part: depense > 0 ? depenseEscalade / depense : null, lotsPlafond: lots.size };
}

/** La mesure de chaque fenêtre : les runs datés de leur fin (à défaut de leur clôture, de leur début) ; null : aucun run dans la fenêtre. */
export function escaladeDesRuns(states: EscaladeState[], windows: Windows): ParFenetre {
  const dans = (w: Windows['current']) => states.filter((s) => { const d = jour(s); return d !== null && w.days > 0 && d >= w.from && d <= w.to; });
  return { current: mesure(dans(windows.current)), previous: mesure(dans(windows.previous)) };
}

const pct = (v: number | null) => (v === null ? 'n/d' : `${Math.round(v * 100)} %`);
/** Les lignes de `cadence perf` : rien sans run dans la fenêtre courante. */
export function escaladeLines(m: ParFenetre | undefined): string[] {
  const c = m?.current;
  if (!c) return [];
  const pluriel = c.escalades > 1 ? 's' : '';
  return ['', 'Escalade vers Fable (cadence run, L971)',
    `  part de la dépense en escalade : ${pct(c.part)} (${c.depenseEscalade.toFixed(2)} $ sur ${c.depense.toFixed(2)} $ ; ${c.escalades} run${pluriel} escaladé${pluriel} sur ${c.runs}) · précédente ${pct(m?.previous?.part ?? null)}`,
    `  lots rendus au lead pour plafond de coût (run.escalationCostCap) : ${c.lotsPlafond} · précédente ${m?.previous ? m.previous.lotsPlafond : 'n/d'}`];
}
