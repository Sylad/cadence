// L1094 : les lots neufs (tirables au tour, `todo` au plan) que `cadence suivant` et le moteur de lots ne proposent pas, parce qu'un travail déjà fait
// attend le lead. Vécu 07-12 : fonds-ecran L13 et avatar-pandora L88, finis et en revue, restés `todo` au plan, relancés deux fois.
// Revue L1094 (12-12) : les runs lancés depuis un worktree du dépôt, les commits restés sur une branche locale non intégrée (run délégué rendu
// sur `<machine>/<lot>`, run fini sans intégration) et une revue conforme retiennent aussi le lot ; seule une revue non conforme le rend tirable.
import type { Commit } from '../git.js';
import { headSha, tryGit } from '../git.js';
import { toDay } from '../dates.js';
import type { Lot, Plan } from '../plan/plan.js';
import type { Verdict } from '../plan/plan-types.js';
import { linkCommits } from '../plan/link.js';
import { isNonConformingVerdict, planCommits, unreviewedByLot, workCommitsParLot } from '../plan/audit.js';
import { lastRunByLot, type LastRun } from '../perf/perf-runs.js';
import { runsOfThisPass } from '../plan/recurring.js';
import { patchIds } from '../review/review-copy.js';
import { conforme, shaRevueAuto } from '../../scripts/revue-cle.mjs';

/**
 * Les commits de travail d'un lot sur des branches locales hors de HEAD qui attendent encore le lead : ceux qu'une revue non conforme a relus (la
 * dernière, ou une passe antérieure gardée dans `prior_reviews`) n'en sont plus — le lot a été rendu à refaire, leur branche n'est qu'une archive.
 */
interface BranchWork {
  commits: Commit[];
  /** Les branches qui les portent (les deux premières, dans l'ordre de git). */
  branches: string[];
  /** Tous sont des ancêtres d'un commit relu par la revue du lot, qui n'est pas « non conforme » : relus, à intégrer. */
  reviewed: boolean;
}

const plural = (n: number, word: string): string => `${n} ${word}${n > 1 ? 's' : ''}`;

/**
 * Les lots de `ids` retenus, id → raison (« L1 attend la revue (…) ») : un dernier run non clos qui n'est pas intégré (rendu au lead, fini sans
 * intégration, ou en cours, en attente d'une réponse ou du quota : il se reprend) ; des commits du lot dans HEAD que sa revue ne couvre pas
 * (`unreviewedByLot`, ceux que compte la porte de `raf done`) ; des commits du lot sur une branche locale hors de HEAD dont aucune copie n'est dans
 * HEAD (patch-id) ni relus par une revue non conforme, passes antérieures comprises ; une revue qui n'est pas « non conforme » (conforme : à clore
 * ou à livrer). Un run clos (`cadence run --clore`) ou refusé au lancement (aucune session, rien à relire) ne retient pas le lot. git illisible : aucun commit compté, les runs et la revue décident.
 * L1231 (#90) : un dernier run intégré sans revue postérieure (`revueApres`) retient le lot « en revue depuis HH:MM », commits comptés ou non — avant,
 * un run intégré dont aucun commit n'était compté (git illisible, commits qui ne citent pas le lot) laissait le lot se tirer deux minutes après.
 */
export function inReview(
  plan: Plan, root: string, ids: string[], runs = runsOfThisPass(lastRunByLot(root), plan.lots()), now = new Date(),
): Map<string, string> {
  if (!ids.length) return new Map();
  // Seconde revue L1094 : HEAD est lu UNE fois, et les deux lectures de git partent de ce sha. Lues l'une après l'autre au nom « HEAD », une
  // branche intégrée entre les deux n'était ni dans la première (HEAD d'avant) ni dans la seconde (`--not HEAD` d'après) : le lot se tirait.
  const { lots, parts } = travailEnAttente(plan, root, ids);
  return new Map(ids.flatMap((id) => {
    const lot = lots.get(id);
    const reason = lot ? reviewReason(lot, runs.get(id), parts.get(id) ?? [], { root, now }) : null;
    return reason === null ? [] : [[id, reason] as const];
  }));
}

/**
 * Le travail de chaque lot de `ids` qui attend le lead, en clair (« 1 commit non revu », « 1 commit sur la branche x, ni revu ni intégré ») : ses
 * commits dans HEAD que sa revue ne couvre pas, et ceux d'une branche locale hors de HEAD (`branchWork`). HEAD est lu UNE fois, les deux lectures
 * partent de ce sha (seconde revue L1094). git illisible : rien.
 */
function travailEnAttente(plan: Plan, root: string, ids: string[]): { lots: Map<string, Lot>; parts: Map<string, string[]> } {
  const tip = headSha(root);
  const head = tip ? headByLot(plan, root, tip) : new Map<string, Commit[]>();
  const unreviewed = safe(() => unreviewedByLot(plan, root, ids, head), new Map<string, Commit[]>());
  const lots = new Map(plan.lots().map((l) => [l.id, l]));
  const branch = tip ? safe(() => branchWork(plan, root, ids, { tip, head, lots }), new Map<string, BranchWork>()) : new Map<string, BranchWork>();
  const parts = new Map(ids.map((id) => [id, [nonRevusTexte(unreviewed.get(id)?.length ?? 0), branchText(branch.get(id))].filter(Boolean)] as const));
  return { lots, parts };
}

/**
 * Seconde revue L1231 (défaut 2) : le travail des lots en cours dont le dernier run est intégré qui attend encore sa revue — un correctif commité
 * après elle. Troisième revue (Codex, majeur 2) : resté sur une branche locale hors de HEAD aussi (`fix(L1): …` sur `correctif`, retour sur main :
 * le lot était dit « à clore »), comme pour un lot neuf (`inReview`, même lecture). id → ce qui attend, en clair ; liste vide : rien.
 */
export function nonRevus(plan: Plan, root: string, ids: string[]): Map<string, string[]> {
  return ids.length ? travailEnAttente(plan, root, ids).parts : new Map();
}

const nonRevusTexte = (n: number): string => (n ? `${plural(n, 'commit')} non revu${n > 1 ? 's' : ''}` : '');

function safe<T>(f: () => T, fallback: T): T {
  try {
    return f();
  } catch {
    return fallback;
  }
}

/** Les commits de chaque lot dans l'histoire de `tip` (le sha de HEAD), d'un seul `git log` ; git illisible : aucun. */
const headByLot = (plan: Plan, root: string, tip: string): Map<string, Commit[]> =>
  safe(() => linkCommits(plan.lots(), planCommits(plan, root, { range: tip }), plan.refs).byLot, new Map());

/**
 * Les commits qu'un verdict dit avoir relus : son `commit`, le sha d'avant le report sur main (`reporte.de`) et celui de la revue automatique qu'il
 * cite (« revue auto 8be56f59 » : la tête de la branche relue, quand `commit` est sa copie reportée sur main).
 */
const reviewedTips = (v: Verdict | undefined): string[] =>
  (v ? [v.commit, v.reporte?.de, shaRevueAuto(v.verdict)] : []).filter((x): x is string => typeof x === 'string' && x.length > 0);

/**
 * Les commits de travail de chaque lot de `ids` sur les branches locales, absents de HEAD (`git log --branches --not HEAD`, un seul appel), moins
 * ceux dont un commit du lot dans HEAD est la copie (même patch-id `--verbatim` : intégré par rebase, la branche n'a pas été retirée).
 */
function branchWork(plan: Plan, root: string, ids: string[], o: { tip: string; head: Map<string, Commit[]>; lots: Map<string, Lot> }): Map<string, BranchWork> {
  const { head, lots } = o;
  const aside = linkCommits(plan.lots(), planCommits(plan, root, { range: ['--branches', '--not', o.tip] }), plan.refs).byLot;
  const under = (c: Commit, tips: string[]): boolean => tips.some((t) => tryGit(root, ['merge-base', '--is-ancestor', c.sha, t]) !== null);
  const out = new Map<string, BranchWork>();
  const travail = new Map([...workCommitsParLot(plan, root, new Map(ids.map((id) => [id, aside.get(id) ?? []])))].filter(([, work]) => work.length));
  // L1337 : les empreintes de tous les lots en une lecture ; trop grosse pour git (rien n'est rendu), elle se refait lot par lot
  const deTous = patchIds(root, [...new Set([...travail].flatMap(([id, work]) => [...work, ...(head.get(id) ?? [])].map((c) => c.sha)))]);
  for (const [id, work] of travail) {
    const inHead = head.get(id) ?? [];
    const pids = deTous.size ? deTous : patchIds(root, [...work, ...inHead].map((c) => c.sha));
    const copied = new Set(inHead.map((c) => pids.get(c.sha)).filter((x) => x !== undefined));
    const lot = lots.get(id);
    const verdicts = [...(lot?.priorReviews ?? []), ...(lot?.review ? [lot.review] : [])];
    const rejected = verdicts.filter((v) => isNonConformingVerdict(v.verdict)).flatMap(reviewedTips);
    const accepted = lot?.review && !isNonConformingVerdict(lot.review.verdict) ? reviewedTips(lot.review) : [];
    const commits = work.filter((c) => {
      const pid = pids.get(c.sha);
      return (pid === undefined || !copied.has(pid)) && !under(c, rejected);
    });
    if (!commits.length) continue;
    out.set(id, { commits, branches: branchesOf(root, commits[0]!.sha), reviewed: commits.every((c) => under(c, accepted)) });
  }
  return out;
}

/** Les branches locales qui portent `sha` (au plus deux). */
const branchesOf = (root: string, sha: string): string[] =>
  (tryGit(root, ['for-each-ref', '--contains', sha, '--format=%(refname:short)', 'refs/heads']) ?? '').split('\n').filter(Boolean).slice(0, 2);

/** Ce que dit une branche de travail non intégrée (une branche relue non conforme en entier n'est plus un travail en attente : `branchWork`). */
function branchText(b: BranchWork | undefined): string {
  if (!b) return '';
  const where = `sur la branche ${b.branches.join(', ') || '(retirée)'}`;
  const s = b.commits.length > 1 ? 's' : '';
  return `${plural(b.commits.length, 'commit')} ${where}, ${b.reviewed ? `relu${s}, à intégrer` : `ni revu${s} ni intégré${s}`}`;
}

/** Pourquoi un lot neuf attend le lead, ou null : il se tire. */
function reviewReason(lot: Lot, run: LastRun | undefined, parts: string[], at: { root: string; now: Date }): string | null {
  const id = lot.id;
  const suite = parts.length ? ` ; ${parts.join(' ; ')}` : '';
  const open = run && !run.clos && !run.sansSession ? run : undefined;
  if (open && open.etat !== 'integre') return `${id} attend la revue (run ${open.id} ${runState(open)}${suite})`;
  const enRevue = open ? integreEnRevue(lot, open, at) : null;
  if (enRevue) return `${enRevue}${suite})`;
  if (parts.length) return `${id} attend la revue (${parts.join(' ; ')}${open ? `, run ${open.id} intégré` : ''})`;
  return verdictReason(lot);
}

/** Pourquoi la revue d'un lot sans travail en attente le retient (conforme, ou sans verdict tranché), ou null (aucune revue, ou non conforme). */
function verdictReason(lot: Lot): string | null {
  const id = lot.id;
  const verdict = lot.review?.verdict;
  if (verdict === undefined || isNonConformingVerdict(verdict)) return null;
  return conforme(verdict)
    ? `${id} relu conforme : à clore (raf done ${id}) ou à livrer, pas à relancer`
    : `${id} relu sans verdict tranché (${verdictCite(verdict)}) : à trancher, pas à relancer`;
}

const verdictCite = (verdict: string): string => `« ${verdict.slice(0, 40)} »`;

/** L'état d'un run ouvert non intégré : fini sans intégration, rendu au lead, ou en cours (il se reprend). */
function runState(run: LastRun): string {
  if (run.etat === 'fini-sans-integration') return `fini sans intégration : branche ${run.branche ?? '(inconnue)'} à revoir puis intégrer`;
  return run.fini ? `rendu au lead (${run.etat}) : l'intégrer, ou cadence run --clore ${run.id}` : `en ${run.etat}, se reprend par ce run`;
}

/**
 * L1231 (#90) : la revue de code du lot est-elle postérieure au run intégré `run` ? Seule la dernière revue (`lot.review`) compte : une plus ancienne
 * a relu un autre travail. Postérieure quand le sha intégré par le run est dans l'histoire d'un commit qu'elle a relu (`reviewedTips`), ou quand
 * elle a été tapée STRICTEMENT après la fin du run (`tapeeAuPlusTot` : au même instant, rien ne les départage, le lot reste en revue). Un état
 * d'avant les étapes (10-12, sans « fin ») : seule une revue tapée plus de 24 h après le DÉBUT du run l'est (sa fin est inconnue). Ni sha ni
 * moment lisibles, ou fin illisible : pas postérieure — retenir un lot à tort se voit et se lève par une revue, le relancer à tort coûte un run.
 */
function revueApres(lot: Pick<Lot, 'review'>, run: Pick<LastRun, 'fin' | 'integre' | 'debut'>, root: string): boolean {
  const v = lot.review;
  if (!v) return false;
  const integre = run.integre;
  if (integre && reviewedTips(v).some((t) => tryGit(root, ['merge-base', '--is-ancestor', integre, t]) !== null)) return true;
  const tapee = tapeeAuPlusTot(v);
  const borne = run.fin ? Date.parse(run.fin) : Date.parse(run.debut ?? '') + 24 * HEURE;
  return tapee !== null && !Number.isNaN(borne) && tapee > borne;
}

const HEURE = 3_600_000;

/**
 * Troisième revue L1231 (Codex, majeur 1) : le moment le plus tôt où le verdict a pu être tapé, en ms, ou null (jour illisible). Son `instant`
 * (UTC, écrit par raf review) le dit exactement, quel que soit le fuseau du lecteur. Sans lui (verdict plus ancien, ou écrit à la main), `date` et
 * `time` sont une heure murale dont le fuseau n'est écrit nulle part : lue dans celui du lecteur, une revue de 19:10 à Paris passait, sur un
 * moteur en UTC, pour postérieure à un run fini à 18:54Z. Elle vaut alors pour le fuseau le plus en avance (UTC+14), où la même heure murale
 * sonne le plus tôt ; sans heure, 00:00.
 */
function tapeeAuPlusTot(v: Verdict): number | null {
  if (v.instant !== undefined) return Date.parse(v.instant);
  const mur = Date.parse(`${v.date}T${v.time ?? '00:00'}:00Z`);
  return Number.isNaN(mur) ? null : mur - 14 * HEURE;
}

const hhmm = (d: Date): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** « depuis 19:54 » (heure locale) le jour même de `now`, « depuis le 17-12 19:54 » un autre jour ; vide sans fin connue. */
function depuisTexte(fin: string | undefined, now: Date): string {
  if (!fin || Number.isNaN(Date.parse(fin))) return '';
  const d = new Date(fin);
  return toDay(d) === toDay(now) ? ` depuis ${hhmm(d)}` : ` depuis le ${toDay(d).slice(8, 10)}-${toDay(d).slice(5, 7)} ${hhmm(d)}`;
}

/**
 * L1231 : « L308 en revue depuis 19:54 (run <id> intégré, aucune revue depuis » — parenthèse ouverte, que l'appelant ferme après ses compléments —
 * quand le dernier run du lot, ni clos ni refusé au lancement, est intégré sans revue postérieure ; null sinon.
 */
function integreEnRevue(lot: Pick<Lot, 'id' | 'review'>, run: LastRun, at: { root: string; now: Date }): string | null {
  if (run.etat !== 'integre' || run.clos || run.sansSession || revueApres(lot, run, at.root)) return null;
  return `${lot.id} en revue${depuisTexte(run.fin, at.now)} (run ${run.id} intégré, aucune revue depuis`;
}

/**
 * L1231 : pourquoi un lot EN COURS dont le dernier run (ni clos ni refusé au lancement) est intégré n'est pas à reprendre — en revue depuis la fin
 * du run (`integreEnRevue`, parenthèse fermée), ou relu depuis : le verdict dit quoi faire, jamais une reprise par le brief générique d'un lot en
 * cours (une revue non conforme se corrige avec son verdict, par la correction du moteur ou par le lead). null : run d'un autre état, ou clos.
 * Seconde revue L1231 : `unreviewed`, le travail du lot que la revue ne couvre pas (`nonRevus` : un correctif commité après elle, dans HEAD ou sur
 * une branche locale) passe avant le
 * verdict — « attend la revue », jamais « à clore » ; un verdict ni conforme ni non conforme (« indécis : … ») est « à trancher », jamais « à clore ».
 */
export function enRevueIntegre(lot: Pick<Lot, 'id' | 'review'>, run: LastRun, at: { root: string; now: Date }, unreviewed: string[] = []): string | null {
  if (run.etat !== 'integre' || run.clos || run.sansSession) return null;
  const commits = unreviewed.join(' ; ');
  const r = integreEnRevue(lot, run, at);
  if (r) return `${r}${commits ? ` ; ${commits}` : ''})`;
  if (commits) return `${lot.id} attend la revue (${commits}, run ${run.id} intégré)`;
  const verdict = lot.review?.verdict ?? '';
  if (isNonConformingVerdict(verdict)) return `${lot.id} relu non conforme après son run ${run.id} intégré : à corriger avec ce verdict, pas à reprendre`;
  return conforme(verdict)
    ? `${lot.id} relu après son run ${run.id} intégré : à clore (raf done ${lot.id}) ou à livrer, pas à relancer`
    : `${lot.id} relu sans verdict tranché (${verdictCite(verdict)}) après son run ${run.id} intégré : à trancher, pas à relancer`;
}

/** L1231 : un lot que le tour montre en revue — son dernier run, fini et ni clos ni refusé au lancement, attend le lead. */
export interface LotEnRevue {
  id: string;
  run: string;
  /** L'état de fin du run : `integre` (sans revue postérieure), ou rendu au lead (`porte-rouge`, `echec`, `conflit`, `fini-sans-integration`…). */
  etat: string;
  /** L'heure ISO de fin du run, absente d'un état plus ancien que les étapes. */
  fin?: string;
}

/**
 * L1231 (#90) : parmi `lots` (en cours et prêts), ceux que le tour montre en revue et retire des tirables : dernier run intégré sans revue
 * postérieure (`revueApres`), ou dernier run rendu au lead (porte rouge, échec, conflit, fini sans intégration…) que le lead n'a pas clos
 * (`cadence run --clore`). Un run en cours ou en attente n'y est pas : il se reprend par lui-même (le tour le compte déjà en cours).
 */
function lotsEnRevue(lots: Pick<Lot, 'id' | 'review'>[], runs: Map<string, LastRun>, root: string): LotEnRevue[] {
  return lots.flatMap((l) => {
    const r = runs.get(l.id);
    if (!r || !r.fini || r.clos || r.sansSession) return [];
    if (r.etat === 'integre' && revueApres(l, r, root)) return [];
    return [{ id: l.id, run: r.id, etat: r.etat, ...(r.fin ? { fin: r.fin } : {}) }];
  });
}

/** La ligne du tour d'un lot en revue : « L308 depuis 19:54 » (intégré), « L12 rendu au lead (porte-rouge) » sinon. */
export const enRevueCourt = (e: LotEnRevue, now: Date): string =>
  e.etat === 'integre' ? `${e.id}${depuisTexte(e.fin, now) || ' (intégré)'}` : `${e.id} rendu au lead (${e.etat})`;

/** L1231 : les lots prêts du tour sans ceux en revue (`lotsEnRevue`, lus avec les lots en cours) ; `champ` : `enRevue` du tour, absent sans lot en revue. */
export function horsRevue<L extends Pick<Lot, 'id' | 'review' | 'every' | 'last' | 'passed'>>(
  root: string, doing: L[], ready: L[],
): { champ: { enRevue?: LotEnRevue[] }; ready: L[] } {
  // Seconde revue L1231, mineur 2 : un projet sans lot en cours ni prêt ne relit pas les états de run du dossier parent
  const enRevue = doing.length || ready.length ? lotsEnRevue([...doing, ...ready], runsOfThisPass(lastRunByLot(root), [...doing, ...ready]), root) : [];
  if (!enRevue.length) return { champ: {}, ready };
  const retenus = new Set(enRevue.map((e) => e.id));
  return { champ: { enRevue }, ready: ready.filter((l) => !retenus.has(l.id)) };
}
