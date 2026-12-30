// La garde de revue au push : un commit de lot poussé sans verdict de revue de code postérieur est refusé par le hook pre-push.
import { basename } from 'node:path';
import { isNonConformingVerdict, isPlanSideOnly, workCommits } from '../plan/audit.js';
import { isAncestor, readCommits, tryGit, type Commit } from '../git.js';
import { linkCommits } from '../plan/link.js';
import { rebasedCopies } from '../review/review-copy.js';
import type { Lot, Plan, Ref } from '../plan/plan.js';
import { lastVerdictNonConforming, mainCheckout, openSibling, planHistory, siblingProjects, verdictAdded, verdictKey, verdictNotes, type Sibling } from './push-review-freres.js';
import { commitOfPastPass, unopenedPass } from '../plan/recurring.js';
import { subjectLots } from './sujet-lots.js';

export { verdictKey } from './push-review-freres.js';

/** La variable qui passe outre la garde de revue au push, comme `CADENCE_PUSH_UNGATED` pour la porte. */
export const UNREVIEWED_ENV = 'CADENCE_PUSH_UNREVIEWED';

const ZERO = /^0+$/;
/** Commits de la plage essayés, du plus récent au plus ancien, pour proposer le dernier sha poussable. */
const SAFE_SEARCH = 200;

export interface ReviewGuard {
  /** Le plan tel qu'il est maintenant dans le dépôt : le verdict noté après le commit poussé y est, même s'il n'est pas poussé (push du sha seul). */
  plan: Plan;
  root: string;
  /** Chemin du plan relatif à la racine du dépôt, lu à chaque commit pour un plan en lecture seule. */
  planFile: string;
  /** Charge un fichier de plan avec les réglages du projet (format d'un plan en lecture seule compris). */
  loadAt: (path: string) => Plan;
  /** `porte.verdict` : la commande qui note le verdict d'un plan en lecture seule ; son texte fixe avant `{verdict}` est la clé du verdict. */
  verdictCommand?: string;
}

/** Les commits qu'un push emporte : `distant..local`, ou, pour une branche neuve ou un distant inconnu ici, ceux qu'aucune réf du distant n'a déjà. */
function pushedCommits(root: string, local: string, remote: string | null, remoteName: string): Commit[] {
  return readCommits(root, { range: remote ? [`${remote}..${local}`] : [local, '--not', `--remotes=${remoteName}`] });
}

/** Le sha distant de la ligne du hook, s'il est connu ici (un distant pas encore récupéré ne borne rien). */
const knownRemote = (root: string, sha: string | undefined): string | null => (sha && !ZERO.test(sha) && tryGit(root, ['cat-file', '-e', `${sha}^{commit}`]) !== null ? sha : null);

/** Le juge : le commit `c` du lot, emporté par un push dont la tête locale est `tip`, a-t-il un verdict de revue postérieur ? */
type Judge = (lot: Lot, c: Commit, tip: string) => boolean;

/**
 * Le juge d'un commit de lot : a-t-il un verdict de revue postérieur ? Plan natif : la revue du lot (`raf review`) a relu ce commit ou un descendant
 * (`review.commit`) ; un verdict écrit à la main sans commit relu vaut, comme pour `raf done`. Plan en lecture seule : un commit du plan
 * descendant du commit (vers HEAD ou la tête poussée), ou l'arbre de travail au-dessus de HEAD, ajoute au lot une note de verdict (texte qui contient la clé de
 * `porte.verdict`, champ `notes` mappé par `plan.fields`) absente de son parent. L'historique du plan, pas son état d'aujourd'hui : une seconde revue
 * qui remplace la note unique compte, et une autre note posée ensuite n'efface pas la revue.
 */
function reviewJudge(g: ReviewGuard, key: string | null): Judge {
  if (!g.plan.readonly) {
    const copies = new Map<string, Set<string>>();
    return (lot, c, tip) => {
      // Comme `raf done`, seul un verdict conforme couvre des commits ; un « non conforme », noté ou en attente, n'ouvre pas le push.
      if (!lot.review || isNonConformingVerdict(lot.review.verdict)) return false;
      const at = lot.review.commit;
      if (at === null) return false;
      if (at === undefined || isAncestor(g.root, c.sha, at)) return true;
      // Relu sur la branche de son run avant l'intégration, le lot a été recopié par le rebase : chacun de ses commits dans la tête poussée doit
      // être la copie (même diff) d'un commit relu ; un commit d'ailleurs (main pendant le run) ou changé au rebase reste à relire.
      const key = `${lot.id} ${at} ${tip}`;
      if (!copies.has(key)) copies.set(key, isAncestor(g.root, at, tip)
        ? new Set()
        : rebasedCopies(g.root, lotShas(g, lot.id, [at, `^${tip}`]), lotShas(g, lot.id, [tip, `^${at}`])));
      return copies.get(key)!.has(c.sha);
    };
  }
  const now = verdictNotes(g.plan, key);
  const head = tryGit(g.root, ['rev-parse', '--verify', '-q', 'HEAD']);
  const { at: notesAt, dispose } = planHistory(g.root, g.planFile, g.loadAt, key);
  /** Les commits de plan descendants de `sha` (HEAD et la tête poussée), du plus ancien au plus récent. */
  const planCommits = (sha: string, tips: string[]): string[] =>
    (tryGit(g.root, ['log', '--format=%H', '--ancestry-path', '--reverse', `^${sha}`, ...tips, '--', g.planFile]) ?? '').split('\n').filter(Boolean);
  const judge = (lot: Lot, c: Commit, tip: string) => {
    // Comme pour un plan natif, une dernière revue « non conforme » ne laisse rien couvert (L1099, revue) ; une note non conforme n'est jamais un verdict ajouté.
    if (lastVerdictNonConforming(g.plan, key, lot.id)) return false;
    // Le verdict noté dans l'arbre de travail, pas encore commité, au-dessus de HEAD.
    if (head && (head === c.sha || isAncestor(g.root, c.sha, head)) && verdictAdded(notesAt(head), now, lot.id)) return true;
    return planCommits(c.sha, [...new Set([tip, head ?? tip])]).some((p) => verdictAdded(notesAt(`${p}^`), notesAt(p), lot.id));
  };
  return Object.assign(judge, { dispose });
}

/** Les commits du lot sur la plage `range` (du plus récent au plus ancien). */
function lotShas(g: ReviewGuard, lotId: string, range: string[]): string[] {
  return (linkCommits(g.plan.lots(), readCommits(g.root, { range }), g.plan.refs).byLot.get(lotId) ?? []).map((c) => c.sha);
}

/** Le geste qui note le verdict d'un lot : `raf review` ou la commande `porte.verdict` du projet. */
function verdictGesture(g: ReviewGuard, lot: string): string {
  if (!g.plan.readonly) return `raf review ${lot} "verdict"`;
  return g.verdictCommand!.replaceAll('{lot}', lot).replaceAll('{verdict}', '…');
}

/**
 * Les commits non relus d'un push, groupés par lot (`<projet>:<lot>` pour le lot d'un projet frère), le geste qui note
 * chaque verdict, et les citations qu'on ne peut juger.
 */
interface Unreviewed {
  byLot: Map<string, Commit[]>;
  gestures: Map<string, string>;
  unjudged: string[];
  /** Les lots dont le verdict noté est « non conforme » : relus, mais rien n'est couvert. */
  nonConforming: Set<string>;
}

/**
 * Les commits de lots non relus parmi `commits`, groupés par lot (ordre du log). Les lots d'un commit sont ceux de son SUJET : la portée
 * « fix(L770): … » quand elle en cite, sinon le préfixe « L770 : … », sinon les identifiants du sujet (« … (L769) »), aucun pour un `plan:` ou un
 * `registre:` ; les lots cités dans le corps n'y comptent pas. Un lot d'un projet frère (« content(L41 avatar-pandora): … », « … — lot du plan
 * d'evatosorus », « L41 d'evatosorus ») est jugé sur le plan de ce projet (`sibling`), jamais sur le lot homonyme d'ici (`subjectLots`, L806).
 */
function unreviewedByLot(g: ReviewGuard, commits: Commit[], judge: Judge, tip: string, sibling: (project: string) => Sibling): Unreviewed {
  const since = g.plan.readonly ? undefined : g.plan.reviewSince;
  const lots = new Map(g.plan.lots().map((l) => [l.id, l]));
  const out: Unreviewed = { byLot: new Map(), gestures: new Map(), unjudged: [], nonConforming: new Set() };
  const current = basename(mainCheckout(g.root));
  /** Commits de plan, de version, acquittés, ignorés ou d'avant l'adoption du plan : rien à relire (`workCommits`, la même règle que `raf done`) ; un commit
   * qui ne touche que le plan, `.cadence/` (registre des demandes) et les fichiers que `plan.onWrite` régénère n'est pas du code du lot qu'il cite. */
  const work = (cs: Commit[]) => workCommits(g.plan, g.root, cs).filter((c) => !isPlanSideOnly(c.sha, g.plan, g.root) && (!since || c.day >= since));
  const add = (id: string, gesture: string, late: Commit[]) => {
    if (!late.length) return;
    out.byLot.set(id, [...(out.byLot.get(id) ?? []), ...late]);
    out.gestures.set(id, gesture);
  };
  // Le corps ne désigne pas les lots du commit : « depuis L679 », « règle L586 » y sont des renvois, pas des lots relus avec lui (`subjectLots`).
  const isSibling = siblingProjects(g.root);
  const split = commits.map((c) => ({ c, ...subjectLots(c.subject, g.plan.refs, current, isSibling, c.body) }));
  for (const { c, siblings } of split) {
    for (const ref of siblings) judgeSibling(out, c, ref, sibling(ref.project), { work, add });
  }
  for (const [id, linked] of byLocalLot(g.plan, split)) {
    const late = work(linked).filter((c) => !judge(lots.get(id)!, c, tip));
    add(id, verdictGesture(g, id), late);
    if (late.length && lastVerdictNonConforming(g.plan, g.plan.readonly ? verdictKey(g.verdictCommand) : null, id)) out.nonConforming.add(id);
  }
  return out;
}

/** Le commit `c` cité pour le lot `lot` du projet frère `project` : jugé sur le plan de ce projet, ou noté « ne se juge pas » avec la raison. */
function judgeSibling(
  out: Unreviewed, c: Commit, { lot, project }: { lot: string; project: string }, s: Sibling,
  { work, add }: { work: (cs: Commit[]) => Commit[]; add: (id: string, gesture: string, late: Commit[]) => void },
): void {
  const short = c.sha.slice(0, 7);
  if (!s.ok) return void out.unjudged.push(`${short} (${lot} ${project}) : ${s.reason}`);
  const theirs = s.plan.lots().find((l) => l.id === lot);
  if (!theirs) return void out.unjudged.push(`${short} (${lot} ${project}) : ${lot} absent du plan de ${project}`);
  if (commitOfPastPass(unopenedPass(theirs), c)) return; // passage clos d'un lot récurrent (L1290) : relu avant son `raf done`
  const late = work([c]).filter((w) => !s.judge(lot, w));
  add(`${project}:${lot}`, s.gesture(lot), late);
  if (late.length && s.nonConforming(lot)) out.nonConforming.add(`${project}:${lot}`);
}

/** Les commits de chaque lot du plan courant (ordre du log), d'après les lots de leur sujet ; un lot ou une tâche absents du plan ne comptent pas. */
function byLocalLot(plan: Plan, split: { c: Commit; local: Ref[] }[]): Map<string, Commit[]> {
  const lots = new Map(plan.lots().map((l) => [l.id, l]));
  const out = new Map<string, Commit[]>();
  for (const { c, local } of split) {
    const ids = new Set(local.filter((r) => lots.has(r.lot) && (!r.task || lots.get(r.lot)!.tasks.some((t) => t.id === r.task))).map((r) => r.lot));
    for (const id of ids) if (!commitOfPastPass(unopenedPass(lots.get(id)!), c)) out.set(id, [...(out.get(id) ?? []), c]);
  }
  return out;
}

/** Le plus récent commit de la plage (premier parent) dont l'histoire ne porte aucun commit non relu : ce qu'on peut pousser seul. */
function safeSha(root: string, local: string, remote: string | null, late: Commit[]): string | null {
  const range = tryGit(root, ['rev-list', '--first-parent', `-n${SAFE_SEARCH}`, remote ? `${remote}..${local}` : local]) ?? '';
  return range.split('\n').filter(Boolean).find((c) => late.every((u) => !isAncestor(root, u.sha, c))) ?? null;
}

/** La branche poussée d'une ligne du hook (`refs/heads/`, suppression et tag exceptés) : sha local, réf visée et sha distant connu ici ; null sinon. */
function pushedBranch(root: string, entry: string): { local: string; target: string; remote: string | null } | null {
  const [ref, local, remoteRef, remoteSha] = entry.trim().split(/\s+/);
  if (!ref || !local || ZERO.test(local) || !/^[0-9a-f]{7,64}$/.test(local)) return null;
  const target = remoteRef || ref;
  return target.startsWith('refs/heads/') ? { local, target, remote: knownRemote(root, remoteSha) } : null;
}

/** Le message du refus d'une branche poussée : d'abord les projets cités qu'on ne sait pas juger, puis les lots sans verdict. */
function refusalText(g: ReviewGuard, branch: { local: string; target: string; remote: string | null }, u: Unreviewed, remoteName: string): string {
  const { local, target, remote } = branch;
  const override = `${UNREVIEWED_ENV}=1 git push … pour passer outre`;
  if (u.unjudged.length) return `push refusé — ${local.slice(0, 7)} emporte des commits qui citent un lot d'un projet frère introuvable : ${u.unjudged.join(' ; ')} ; corriger le sujet (« type(L<n> <projet>): … », <projet> = un dossier voisin qui a un plan cadence) ; ${override}`;
  const named = [...u.byLot].map(([lot, cs]) => `${lot} (${cs.map((c) => c.sha.slice(0, 7)).join(', ')}${u.nonConforming.has(lot) ? ' ; relu non conforme' : ''})`).join(', ');
  const safe = safeSha(g.root, local, remote, [...u.byLot.values()].flat());
  const alone = safe ? ` ; ou pousser seulement le relu : git push ${remoteName} ${safe.slice(0, 7)}:${target.replace(/^refs\/heads\//, '')}` : '';
  return `push refusé — ${local.slice(0, 7)} emporte des commits de lots sans verdict de revue postérieur : ${named} ; relire puis noter le verdict : ${[...u.gestures.values()].join(' ; ')}${alone} ; ${override}`;
}

/**
 * Le refus d'un push qui emporte un commit citant un lot sans verdict de revue postérieur à ce commit, ou null. Pour chaque branche poussée
 * (`refs/heads/`, suppression exceptée), les commits de la plage sont rattachés à leurs lots ; les commits de plan, de version et sans lot passent.
 * La garde ne vaut que si le projet exige la revue : plan natif avec `reviewSince` (`raf review enable`), plan en lecture seule avec un `porte.verdict`
 * dont on lit la clé. Le message nomme les lots et leurs commits, le geste qui note le verdict, le sha qu'on peut pousser seul et la variable qui passe outre.
 */
export function reviewRefusal(g: ReviewGuard, input: string, remoteName = 'origin'): string | null {
  return withJudges(g, (judge, sibling) => {
    for (const entry of input.split('\n')) {
      const branch = pushedBranch(g.root, entry);
      if (!branch) continue;
      const u = unreviewedByLot(g, pushedCommits(g.root, branch.local, branch.remote, remoteName), judge, branch.local, sibling);
      if (u.byLot.size || u.unjudged.length) return refusalText(g, branch, u, remoteName);
    }
    return null;
  });
}

/**
 * Les lots dont un commit de `commits` (emportés par la tête `tip`) n'a pas de revue conforme postérieure, jugés comme au push ; null quand le
 * projet n'exige pas la revue (ni `reviewSince`, ni clé de `porte.verdict`). La garde de `cadence release` (L1099, D-57) sur l'intervalle depuis le dernier tag.
 */
export function unreviewedCommits(g: ReviewGuard, commits: Commit[], tip: string): Unreviewed | null {
  return withJudges(g, (judge, sibling) => unreviewedByLot(g, commits, judge, tip, sibling));
}

/** Joue `f` avec le juge du plan et ceux des projets frères, libérés ensuite ; null sans revue exigée. */
function withJudges<T>(g: ReviewGuard, f: (judge: Judge, sibling: (project: string) => Sibling) => T): T | null {
  const key = g.plan.readonly ? verdictKey(g.verdictCommand) : null;
  if (g.plan.readonly ? key === null : !g.plan.reviewSince) return null;
  const judge = reviewJudge(g, key);
  const siblings = new Map<string, Sibling>();
  const sibling = (project: string) => siblings.get(project) ?? siblings.set(project, openSibling(g.root, project, key)).get(project)!;
  try {
    return f(judge, sibling);
  } finally {
    (judge as { dispose?: () => void }).dispose?.();
    for (const s of siblings.values()) if (s.ok) s.dispose();
  }
}
