// L1382 (P6) : les runs passés d'une machine, ceux des 14 derniers jours, finis ou clos : ce que les moyennes, les coûts et l'histoire d'un lot lisent
// (docs/salle.md, « Calculations »). Rendus par `cadence salle --etat` et la lecture locale, jamais envoyés à la page.
import { champLots } from '../../scripts/fournee-run.mjs';
import { finDuRun, passagesDe, projetDuRun, type EtatBrut } from './salle-etapes.js';
import { estPrincipale } from './salle-projets.js';
import type { PassageRun, PasseRun } from './salle-types.js';

/** 14 × 24 h, sur la fin du run. */
const PASSES_MS = 14 * 24 * 3600_000;
/** Un run dans un de ces états n'est pas fini ; clos (--clore), il l'est quel que soit son état. */
const OUVERTS = new Set(['en-cours', 'attente', 'quota']);

/** Le run passé d'un état ; null : il n'est pas fini, ou son état ne dit pas quand il l'a été (rien n'est supposé). */
function passeBrute(e: EtatBrut): PasseRun | null {
  const fin = e.clos || !OUVERTS.has(e.etat) ? finDuRun(e) : undefined;
  if (!fin) return null;
  const principale = e.integre && e.cible ? estPrincipale(e.repo, e.cible) : undefined;
  return { id: e.id, projet: projetDuRun(e), ...(e.lot ? { lot: e.lot } : {}), ...champLots(e), debut: e.debut, fin, etat: e.etat,
    ...(typeof e.cout_usd === 'number' ? { cout: e.cout_usd } : {}), ...(principale === undefined ? {} : { principale }), passages: passagesDe(e).passages ?? [] };
}

/** Les passes dont la fin a moins de 14 jours, de la plus ancienne à la plus récente ; `avant` revient quand rien n'a changé : ce qui s'en tire reste gardé. */
export function passesRecentes(passes: readonly PasseRun[], maintenant: Date, avant?: PasseRun[]): PasseRun[] {
  const depuis = maintenant.getTime() - PASSES_MS;
  const gardees = passes.filter((p) => Date.parse(p.fin) >= depuis).sort((a, b) => a.fin.localeCompare(b.fin) || a.id.localeCompare(b.id));
  return avant && avant.length === gardees.length && avant.every((p, i) => p === gardees[i]) ? avant : gardees;
}

const date = (x: unknown): x is string => typeof x === 'string' && !Number.isNaN(Date.parse(x));
const estPassage = (x: unknown): x is PassageRun => {
  const p = x as Partial<PassageRun> | null;
  return !!p && typeof p.nom === 'string' && date(p.debut) && (p.fin === undefined || date(p.fin));
};
const estPasse = (x: unknown): x is PasseRun => {
  const p = x as Partial<PasseRun> | null;
  return !!p && typeof p.id === 'string' && typeof p.projet === 'string' && date(p.debut) && date(p.fin) && Array.isArray(p.passages) && p.passages.every(estPassage)
    && (p.lot === undefined || typeof p.lot === 'string') && (p.cout === undefined || typeof p.cout === 'number')
    && (p.lots === undefined || (Array.isArray(p.lots) && p.lots.every((l) => typeof l === 'string')));
};

/** Le run passé d'un état ; un état mal formé (étapes illisibles, heure impossible) n'en a pas : seul, il ne rend pas sa machine illisible. */
export function passeDeEtat(e: EtatBrut): PasseRun | null {
  try { const p = passeBrute(e); return estPasse(p) ? p : null; } catch { return null; }
}

/** Les passes qu'une autre machine rend ; absentes (une version plus ancienne) : rien n'en est su. Une passe mal formée est écartée, les autres restent. */
export const passesLues = (x: unknown): { passes?: PasseRun[] } => (Array.isArray(x) ? { passes: x.filter(estPasse) } : {});
