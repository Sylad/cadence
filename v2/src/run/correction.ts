// L938 (D-45, piste 3) : la correction après porte rouge d'un run léger se fait dans une session neuve, avec un résumé du travail, au lieu de
// reprendre la session du travail et de relire tout son contexte à chaque appel (bilan d'usage du 27-11 : 175k jetons en moyenne par appel de run).
// Un run complet garde la reprise : la session neuve devrait relire en entier chaque pièce avant d'écrire (hook « lecture obligatoire », par session).
// `run.session.freshFix: false` (cadence.yaml) rend la reprise à tous les runs.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { leverPourCadence, testsTouchesDuBrief } from '../../../scripts/commandes-du-brief.mjs';
import { CONSIGNE_FINI } from '../rapport.js';
import { briefRegistre } from '../registre.js';
import { optionsDuRun, type EtatChargement } from '../socle.js';
import { BRAS_LEGER } from './aiguillage.js';
import { retirerRegenerations } from './regenerer.js';

/** Ce que la passe de correction lit de l'état du run ; `session` est remplacée quand la session est neuve. */
interface EtatCorrection extends EtatChargement { id: string; worktree: string; base: string; branche: string; demande: string; mode: 'complet' | 'leger'; session: string;
  lot?: string; registre?: string; spec_check?: boolean; rapport?: string }

/** Les `max` premières lignes de la sortie de git (vide si git échoue), et le nombre de celles qui restent. */
function lignesGit(cwd: string, max: number, ...a: string[]): string {
  const l = (spawnSync('git', a, { cwd, encoding: 'utf8' }).stdout ?? '').split('\n').filter(Boolean);
  return [...l.slice(0, max), ...(l.length > max ? [`… (${l.length - max} de plus)`] : [])].join('\n') || '(aucun)';
}
const coupe = (t: string, max: number) => (t.length > max ? `${t.slice(0, max)}\n… (${t.length - max} caractères de plus)` : t);

/** Le résumé du travail déjà fait que reçoit la session neuve : la demande, les commits et fichiers du run depuis son départ, le rapport de la session. */
export function resumeDuTravail(e: EtatCorrection): string {
  return [`Demande d'origine :\n${coupe(e.demande, 3000)}`, `Commits du run depuis ${e.base.slice(0, 7)} :\n${lignesGit(e.worktree, 30, 'log', '--oneline', `${e.base}..HEAD`)}`,
    `Fichiers touchés :\n${lignesGit(e.worktree, 40, 'diff', '--stat=120', `${e.base}..HEAD`)}`,
    `Rapport de la session du travail :\n${e.rapport ? coupe(e.rapport, 3000) : '(aucun rapport)'}`].join('\n\n');
}

/**
 * La consigne de correction après porte rouge, et si la session est neuve. Neuve (run léger, `freshFix`) : `e.session` prend un id neuf, les commits de
 * régénération sont retirés comme avant toute reprise, et la consigne est le brief du run léger dont la demande est la correction, avec le résumé du
 * travail. Sinon : la consigne de toujours, à la session du travail.
 */
export function passeCorrection(e: EtatCorrection, sortie: string, suite: string): { prompt: string; neuve: boolean } {
  const rouge = `La porte ${suite} est rouge après ton travail :\n${sortie}\nCorrige la cause (sans affaiblir aucun test), commite, ${CONSIGNE_FINI}.`;
  if (e.mode !== 'leger' || !optionsDuRun(e).freshFix) return { prompt: rouge, neuve: false };
  e.session = crypto.randomUUID();
  retirerRegenerations(e.worktree, e.id, e.base);
  const demande = `Passe de correction (session neuve) : le travail résumé plus bas est déjà fait et commité sur la branche ${e.branche} ; ne le refais pas. `
    + `Ta seule tâche : rendre verte la porte ${suite}, rouge après ce travail.\n\nLa porte ${suite} est rouge :\n${sortie}\n\n`
    + 'Corrige la cause (sans affaiblir aucun test), commite.\n\n'
    + `${e.lot ? `Lot du plan : ${e.lot}. Cite-le dans chaque message de commit, selon les conventions de commit du dépôt (par exemple fix(${e.lot}): …).\n\n` : ''}`
    + `Résumé du travail déjà fait :\n\n${resumeDuTravail(e)}`;
  const o = { specCheck: e.spec_check, porteRapide: testsTouchesDuBrief(e.worktree) };
  const brief = briefRegistre(e.registre)(leverPourCadence(readFileSync(BRAS_LEGER.brief, 'utf8'), o));
  return { prompt: brief.replaceAll('{{DEMANDE}}', () => demande).replaceAll('{{CLONE}}', e.worktree).replaceAll('{{QUESTION}}', `${e.worktree}.question.md`), neuve: true };
}
