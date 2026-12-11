// Aiguillage de modèle de cadence run (décision du propriétaire : garder l'« intelligence » des vagues). Aucune branche vers un modèle plus petit :
// à la mesure, il n'est ni moins cher ni plus rapide. Opus par défaut ; Fable automatiquement à la 3e passe de correction d'un lot ou après deux revues
// non conformes. Les passes et les revues se comptent sur les runs du même lot (`--lot`, états de ../.cadence-run/) et sur la revue de code du plan
// (raf list --json) au lancement : le lead relance un run du lot après une revue non conforme. S'y ajoutent les revues du lot mises en attente
// (.cadence/plan-en-attente.yaml) quand un autre programme tenait la branche : sans elles, deux revues se comptent pour une. L874 : la revue UX du plan
// (`raf ux`, plan et plan en attente) compte comme la revue de code — deux revues UX non conformes passent le run suivant sur Fable. L1005 : sur un plan en
// lecture seule (sans raf review), chaque relance après un run intégré du lot est une passe de correction, et la 3e passe part en Fable.
// L1140 : les revues non conformes que le plan garde (prior_reviews : runs délégués compris) et les runs lancés depuis un worktree du dépôt comptent aussi.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import { PLAN_EN_ATTENTE } from '../../../scripts/arbre-non-commite.mjs';
import { OPTIONS_RAF } from '../../../scripts/options-raf.mjs';
import type { Jetons } from '../../../scripts/jetons-session.mjs';
import { departAuPlafond, type Plafond } from '../../../scripts/plafond-escalade.mjs'; // plafond de coût du lot avant Fable
import { escaladeLectureSeule, planEnLectureSeule, runsIntegres } from '../../../scripts/plan-lecture-seule.mjs'; // L1005
import { depotPrincipal, revuesDuLotListe, runsDuLot as lireRuns } from '../../../scripts/runs-du-lot.mjs'; // L1140

export { depotPrincipal }; export const PASSE_FABLE = 3;
export const REVUES_FABLE = 2;
/** `en_attente` : lue dans le plan en attente au lancement, pas encore appliquée au plan ; `ux` : revue UX (`raf ux`), sinon revue de code. */
export interface Revue { date: string; verdict: string; commit?: string | null; en_attente?: boolean; ux?: true }
/** Ce que l'état d'un run garde pour l'aiguillage (sous-ensemble de Etat, run.ts). */
export interface RunDuLot {
  id: string; repo: string; depot?: string; lot?: string; etat: string; debut?: string; corrections?: unknown[]; cout_usd?: number;
  correction_revue?: boolean; revue?: Revue; revue_ux?: Revue;
}
/** Une session du run : ce qu'elle a fait, sur quel modèle, et pourquoi ce modèle. Issue #61 : `id_modele`, l'identifiant exact que la session
 * a dit utiliser (system/init de sa sortie, ex. claude-fable-5-2), jamais l'alias demandé ; absent tant qu'elle n'a rien rendu, ou si sa sortie ne le dit pas.
 * L820 : `jetons`, ceux de la session (scripts/jetons-session.mjs), lus par cadence perf ; absents d'une session sans result (arrêtée avant) ou d'un état plus ancien. */
export interface Passe { quoi: string; modele: string; raison: string; id_modele?: string; jetons?: Jetons }

/** Même règle que isNonConformingVerdict (src/plan/audit.ts) : le verdict COMMENCE par « non conforme » / « not compliant ». */
export const nonConforme = (verdict: string) => /^[^\p{L}\p{N}]*(?:non[\s-]*conforme|not\s+compliant|non[\s-]*compliant)/iu.test(verdict);
/** Une revue est son jour et le commit revu, pas son texte (verdict précisé par raf review). Le commit seul quand il est connu,
 * car une revue en attente, datée de sa mise en attente, peut être appliquée au plan le lendemain ; son commit, figé à la mise en attente, ne change pas.
 * Une revue UX n'a ni commit ni heure, et prend la date de son application : elle est son verdict et l'état qu'elle a regardé, le dernier run intégré
 * avant le run qui la voit (`ancre`, revue L874) — deux « non conforme » identiques séparés par un run intégré sont deux revues. */
const cle = (r: Revue, ancre: string) => (r.ux ? `ux|${ancre}|${r.verdict}` : r.commit ? `@${r.commit}` : `${r.date}|`);
/** Le début du dernier run intégré du lot lancé avant `avant` (tous sans `avant`) ; '' sans run intégré. */
const ancre = (runs: RunDuLot[], avant?: string) =>
  runs.filter((r) => r.etat === 'integre' && (avant === undefined || (r.debut ?? '') < avant)).map((r) => r.debut ?? '').sort().at(-1) ?? '';

/** La revue qu'écrira un `raf review <lot> <verdict…> --vu <sha|aucun>` mis en attente (format de src/repo/repo-held.ts), ou null. L'argv est celui
 * que raf a reçu : il se lit avec la table d'options de raf, sans quoi la valeur d'une option (--file x.yaml) se prendrait pour le lot. */
function revueEnAttente(w: { date: string; argv: string[] }, lot: string): Revue | null {
  const d = new Date(w.date), jour = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
  const { values, positionals } = parseArgs({ args: w.argv, allowPositionals: true, options: OPTIONS_RAF });
  const [cmd, id, ...mots] = positionals, vu = values.vu;
  if (cmd === 'ux' && id === lot && mots.length) return { date: jour, verdict: mots.join(' '), en_attente: true, ux: true };
  return cmd === 'review' && id === lot && mots.length ? { date: jour, verdict: mots.join(' '), commit: !vu || vu === 'aucun' ? null : vu, en_attente: true } : null;
}

/** Les `raf review` et `raf ux` du lot mises en attente, dans l'ordre ; `erreur` si le fichier ne se lit pas. */
export function revuesEnAttente(repo: string, lot: string): { revues: Revue[]; erreur?: string } {
  const f = join(repo, PLAN_EN_ATTENTE);
  try {
    const tout: unknown = existsSync(f) ? parse(readFileSync(f, 'utf8')) ?? [] : [];
    if (!Array.isArray(tout)) throw new Error('ce n\'est pas une liste');
    return { revues: tout.flatMap((w) => (Array.isArray(w?.argv) && typeof w.date === 'string' ? [revueEnAttente(w, lot) ?? []].flat() : [])) };
  } catch (x) { return { revues: [], erreur: `plan en attente illisible (${PLAN_EN_ATTENTE} : ${(x as Error).message.replace(/\s+/g, ' ').trim()})` }; }
}

/** Les revues du lot au lancement : `revue` (de code) et `ux`, celles qui vaudront une fois l'attente appliquée ; `precedentes`, les non conformes
 * qu'elles remplaceront, écrites après la dernière revue conforme de leur sorte ; `lectureSeule` : plan tenu par un autre outil (L1005). */
export interface RevuesDuPlan { revue?: Revue; ux?: Revue; precedentes?: Revue[]; erreur?: string; lectureSeule?: boolean }

/** La dernière revue d'une sorte et les non conformes qu'elle remplace : une revue conforme remplace celles d'avant, comme au plan. */
function chaine(toutes: Revue[]): { derniere?: Revue; precedentes: Revue[] } {
  return { derniere: toutes.at(-1), precedentes: toutes.slice(toutes.reduce((k, r, i) => (nonConforme(r.verdict) ? k : i), -1) + 1, -1) };
}

/** Les revues d'un lot du plan : la dernière de chaque sorte et, L1140, les non conformes remplacées (`avant`, `avantUx`) ; ou l'erreur de lecture. */
interface DuPlan { revue?: Revue; ux?: Revue; avant?: Revue[]; avantUx?: Revue[]; erreur?: string }
/** Les revues du lot dans le plan (code et UX), lues par raf, puis celles du plan en attente ; `erreur` si l'un ne se lit pas (le run part quand même, sans le compter). */
export function revueDuPlan(repo: string, lot: string, raf: string): RevuesDuPlan {
  const attente = revuesEnAttente(repo, lot), avec = (p: DuPlan): RevuesDuPlan => {
    const code = chaine([...(p.avant ?? []), ...(p.revue ? [p.revue] : []), ...attente.revues.filter((r) => !r.ux)]);
    const ux = chaine([...[...(p.avantUx ?? []), ...(p.ux ? [p.ux] : [])].map((r) => ({ ...r, ux: true as const })), ...attente.revues.filter((r) => r.ux)]);
    const precedentes = [...code.precedentes, ...ux.precedentes], erreur = [p.erreur, attente.erreur].filter(Boolean).join(' ; ');
    return { ...(code.derniere ? { revue: code.derniere } : {}), ...(ux.derniere ? { ux: ux.derniere } : {}),
      ...(precedentes.length ? { precedentes } : {}), ...(erreur ? { erreur } : {}), ...(planEnLectureSeule(repo) ? { lectureSeule: true } : {}) };
  };
  const r = spawnSync(process.execPath, [raf, 'list', '--json'], { cwd: repo, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 << 20 });
  if (r.status !== 0) return avec({ erreur: `plan illisible (raf list : ${`${r.stderr ?? ''}`.trim().split('\n')[0] || r.error?.message || `code ${r.status}`})` });
  try {
    const l = (JSON.parse(r.stdout) as { id: string; review?: Revue; ux?: Revue }[]).find((x) => x.id === lot);
    return avec(l ? revuesDuLotListe(l) : { erreur: `lot ${lot} absent du plan` });
  } catch (x) { return avec({ erreur: `plan illisible (raf list : ${(x as Error).message.replace(/\s+/g, ' ').trim()})` }); } // sur une ligne : elle va à la ligne de lancement
}

/** Les runs précédents du lot dans ce dépôt, hors `id` ; L1140 : ceux lancés depuis un worktree du dépôt compris (scripts/runs-du-lot.mjs). */
export const runsDuLot = (dossier: string, repo: string, lot: string, id: string) => lireRuns(dossier, repo, lot, id) as RunDuLot[];

/** Passes de correction déjà jouées sur le lot : chaque run relancé sur une revue non conforme neuve (correction après revue), plus chaque correction de porte rouge. */
export const correctionsAvant = (runs: RunDuLot[]) => runs.reduce((n, r) => n + (r.correction_revue ? 1 : 0) + (r.corrections?.length ?? 0), 0);

/** Les revues qu'un run a vues au lancement : de code et UX. */
const vues = (r: RunDuLot) => [r.revue, r.revue_ux && { ...r.revue_ux, ux: true as const }].filter((x): x is Revue => !!x);
/** Les revues non conformes distinctes du lot : celles qu'ont vues les runs précédents, plus celles du plan et du plan en attente au lancement. */
export function revuesNonConformes(runs: RunDuLot[], revue?: Revue | Revue[], precedentes: Revue[] = []): Revue[] {
  const maintenant = ancre(runs), toutes = [...runs.flatMap((x) => vues(x).map((r) => [cle(r, ancre(runs, x.debut ?? '')), r] as const)),
    ...[...precedentes, ...[revue ?? []].flat()].map((r) => [cle(r, maintenant), r] as const)].filter(([, r]) => nonConforme(r.verdict));
  return [...new Map(toutes).values()];
}

/**
 * Le run corrige après revue si la revue non conforme du plan est postérieure au dernier run intégré du lot, c'est-à-dire qu'aucun run
 * lancé jusqu'à lui ne l'a vue. Un lot livré en plusieurs runs sans revue, ou relancé sur une revue déjà traitée, n'est pas une correction.
 */
export function revueApresIntegre(runs: RunDuLot[], revue?: Revue): boolean {
  const integre = runs.filter((r) => r.etat === 'integre').map((r) => r.debut ?? '').sort().at(-1);
  if (!revue || integre === undefined) return false;
  const c = cle(revue, ancre(runs));
  return !runs.some((r) => (r.debut ?? '') <= integre && vues(r).some((v) => cle(v, ancre(runs, r.debut ?? '')) === c));
}

/** `plafond`, l'escalade refusée au plafond de coût du lot ; `rendu` : modèle par défaut, le run ne lance aucune session (scripts/plafond-escalade.mjs). */
export interface Depart {
  modele: string; raison: string; correctionRevue: boolean; correctionsAvant: number; revue?: Revue; revueUx?: Revue; plafond?: Plafond; rendu?: boolean;
}
/**
 * Le modèle de la première session. `choisi` : celui de --modele, de CADENCE_RUN_MODELE ou du défaut, avec sa source. Sans lot, rien ne se compte.
 * Un run relancé sur une revue non conforme (de code ou UX) postérieure au dernier run intégré du lot est une passe de correction (après revue) ;
 * à la 3e, ou dès deux revues non conformes, Fable — sauf au plafond de coût du lot (`plafond` : run.escalationCostCap ; null : aucun). Sur un plan en
 * lecture seule, qui ne reçoit pas de raf review (L1005), un run relancé après un run intégré du lot est une passe de correction ; la 3e passe du lot, Fable.
 */
export function modeleDeDepart(choisi: { modele: string; raison: string }, lot: string | undefined, runs: RunDuLot[], plan: RevuesDuPlan, plafond: number | null = null): Depart {
  if (!lot) return { ...choisi, correctionRevue: false, correctionsAvant: 0 };
  const nc = (r?: Revue) => (r && nonConforme(r.verdict) ? r : undefined), revue = nc(plan.revue), revueUx = nc(plan.ux);
  const actuelles = [revue, revueUx].filter((r): r is Revue => !!r);
  const correctionRevue = actuelles.some((r) => revueApresIntegre(runs, r)) || (!!plan.lectureSeule && runsIntegres(runs) > 0);
  const avant = correctionsAvant(runs);
  const revues = revuesNonConformes(runs, actuelles, plan.precedentes);
  const d = { correctionRevue, correctionsAvant: avant, ...(revue ? { revue } : {}), ...(revueUx ? { revueUx } : {}) };
  if (choisi.modele === 'fable') return { ...choisi, ...d };
  const dite = (r: Revue) => `${r.date}${r.ux ? ' UX' : ''}${r.en_attente ? ' en attente' : ''}`;
  const escalade = revues.length >= REVUES_FABLE ? `${revues.length} revues non conformes du lot ${lot} (${revues.map(dite).join(', ')})`
    : correctionRevue && avant + 1 >= PASSE_FABLE ? `${avant + 1}e passe de correction du lot ${lot}`
    : plan.lectureSeule ? escaladeLectureSeule(lot, runs, PASSE_FABLE) : null;
  return departAuPlafond(choisi, escalade, d, { plafond, runs, erreur: plan.erreur });
}
/** Le départ d'un run du lot `lot` : ses runs précédents (états de `dossier`) et la revue du plan (raf `raf`) ; sans lot, rien ne se compte. */
export const departDuLot = (choisi: { modele: string; raison: string }, lot: string | undefined, l: { dossier: string; repo: string; id: string; raf: string; plafond: number | null }) =>
  modeleDeDepart(choisi, lot, lot ? runsDuLot(l.dossier, l.repo, lot, l.id) : [], lot ? revueDuPlan(l.repo, lot, l.raf) : {}, l.plafond);

/** Le numéro, parmi les passes de correction du lot, de la dernière correction de porte rouge ouverte (ou de la correction après revue s'il n'y en a pas). */
export const numeroCorrection = (e: { corrections_avant?: number; correction_revue?: boolean; corrections?: unknown[] }) =>
  (e.corrections_avant ?? 0) + (e.correction_revue ? 1 : 0) + (e.corrections?.length ?? 0);

const Nom = (m: string) => `${m[0].toUpperCase()}${m.slice(1)}`;
/** « Fable (3e passe de correction du lot L12) » */
export const modeleDit = (modele: string, raison: string) => `${Nom(modele)} (${raison})`;
/** La ligne du rapport : chaque passe, son modèle et pourquoi, puis l'identifiant exact lu dans la sortie de la session, « id non lu » sinon. */
export const lignePasses = (passes: Passe[]) => `modèles : ${passes.map((p) => `${p.quoi} : ${modeleDit(p.modele, p.raison)} → ${p.id_modele ?? 'id non lu'}`).join(' · ')}`;
