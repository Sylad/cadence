// La garde de revue au push et ses verdicts lus dans l'historique d'un plan. Le lot d'un commit d'article multi-dépôt, « content(L41 avatar-pandora): … »,
// est celui du projet frère cité, jugé sur le plan de ce projet, pas le lot homonyme du dépôt courant.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { planFileLoader, planLoader } from '../plan/plan-config.js';
import { readPorteConfig } from '../porte/porte-config.js';
import { toDay } from '../dates.js';
import { fileAt, gitRoot, isAncestor, tryGit, type Commit } from '../git.js';
import { isProject } from '../lead/lead.js';
import { scopeOf } from '../plan/link.js';
import type { Plan, Ref } from '../plan/plan.js';
import { isNonConformingVerdict } from '../plan/verdict.js';

/** Les verdicts d'un plan, lot → texte → nombre. */
type Verdicts = Map<string, Map<string, number>>;

/**
 * Le texte fixe d'une note de verdict d'un plan en lecture seule, lu dans `porte.verdict` : ce qui précède `{verdict}`
 * dans son dernier argument entre guillemets (`python3 scripts/raf.py note {lot} "revue de code : {verdict}"` →
 * `revue de code :`). Null quand il n'y en a pas : aucune note ne se distingue alors d'un verdict.
 */
export function verdictKey(command: string | undefined): string | null {
  const at = command?.indexOf('{verdict}') ?? -1;
  if (!command || at < 0) return null;
  const before = command.slice(0, at);
  const quote = Math.max(before.lastIndexOf('"'), before.lastIndexOf("'"));
  const key = quote < 0 ? '' : before.slice(quote + 1).trim();
  return key === '' || key.includes('{lot}') ? null : key;
}

/**
 * Les verdicts de chaque lot, texte → nombre. Plan en lecture seule : les notes qui contiennent la clé (un outil peut
 * préfixer la note, d'une date par exemple) ; un multiensemble, pas un compte : un plan à note unique (maritime,
 * `fields.notes: note`, que `raf.py note` remplace) n'en a jamais plus d'une, et une seconde revue la remplace. Plan
 * natif (`key` null) : la revue du lot (`raf review`), un texte par verdict noté.
 */
export function verdictNotes(plan: Plan, key: string | null): Verdicts {
  const out: Verdicts = new Map();
  for (const lot of plan.lots()) {
    const texts = new Map<string, number>();
    // Plan natif : la revue du lot, unique ; une dernière revue « non conforme » ne couvre rien (`lastVerdictNonConforming`, lu par le juge).
    if (key === null) {
      if (lot.review) texts.set(JSON.stringify(lot.review), 1);
    } else {
      // L1099 (revue) : une note « non conforme » n'est pas un verdict ajouté — sans quoi, remplacée par une autre note (plan à note unique), elle
      // couvrirait encore les commits d'avant elle.
      for (const n of lot.notes ?? []) {
        if (!n.text.includes(key) || isNonConformingVerdict(noteVerdict(n.text, key))) continue;
        texts.set(n.text.trim(), (texts.get(n.text.trim()) ?? 0) + 1);
      }
    }
    out.set(lot.id, texts);
  }
  return out;
}

/** Le verdict d'une note qui porte la clé : le texte qui suit la clé (« revue de code : non conforme, … » → « non conforme, … »). */
const noteVerdict = (text: string, key: string): string => text.slice(text.indexOf(key) + key.length).trim();

/**
 * L1099 (revue) : le dernier verdict du lot `lot` dans le plan tel qu'il est est-il « non conforme » ? Plan en lecture seule : la dernière note qui porte
 * la clé ; plan natif (`key` null) : la revue du lot. Une revue non conforme plus récente reprend ce que couvrait une conforme d'avant, comme `raf review`.
 */
export function lastVerdictNonConforming(plan: Plan, key: string | null, lot: string): boolean {
  const l = plan.lots().find((x) => x.id === lot);
  if (!l) return false;
  if (key === null) return !!l.review && isNonConformingVerdict(l.review.verdict);
  const last = (l.notes ?? []).filter((n) => n.text.includes(key)).at(-1);
  return !!last && isNonConformingVerdict(noteVerdict(last.text, key));
}

/** Un verdict du lot apparaît-il de `before` à `after` (un texte plus fréquent qu'avant) ? */
export function verdictAdded(before: Verdicts, after: Verdicts, lot: string): boolean {
  const was = before.get(lot) ?? new Map<string, number>();
  return [...(after.get(lot) ?? new Map<string, number>())].some(([text, n]) => n > (was.get(text) ?? 0));
}

/**
 * Les verdicts du plan `planFile` du dépôt `root` à une révision (un plan absent ou illisible n'en a aucun), lus dans
 * un dossier temporaire qu'efface `dispose`.
 */
export function planHistory(
  root: string, planFile: string, loadAt: (path: string) => Plan, key: string | null,
): { at: (rev: string) => Verdicts; dispose: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'cadence-push-review-'));
  const cache = new Map<string, Verdicts>();
  const at = (rev: string): Verdicts => {
    if (cache.has(rev)) return cache.get(rev)!;
    const text = fileAt(root, rev, planFile);
    let notes: Verdicts = new Map();
    if (text !== null) {
      const file = join(dir, `${cache.size}-${basename(planFile)}`);
      writeFileSync(file, text);
      try {
        notes = verdictNotes(loadAt(file), key);
      } catch {
        // Un plan illisible à cette révision : rien n'y est lisible, le commit qui le suit dit seul ce qu'il ajoute.
      }
    }
    cache.set(rev, notes);
    return notes;
  };
  return { at, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Un lot cité avec le projet frère qui le porte : « L41 avatar-pandora » dans la portée du sujet. */
export interface SiblingRef {
  lot: string;
  project: string;
}

/**
 * Les lots d'un commit cités avec un projet : dans la portée du sujet, une partie « <lot> <projet> » (« content(L41 avatar-pandora): … »,
 * « fix(L41 avatar-pandora, L12): … »). Rend aussi le sujet à rattacher au plan courant : la portée sans ces parties, ou un sujet vide quand elle n'a plus rien
 * (sans quoi le « L41 » du sujet entier serait lu comme le lot homonyme du dépôt courant). Le projet courant cité par son nom compte comme un lot ordinaire.
 */
export function siblingRefs(subject: string, refsOf: (text: string) => Ref[], current: string): { refs: SiblingRef[]; subject: string } {
  const scope = scopeOf(subject);
  if (scope === null) return { refs: [], subject };
  const refs: SiblingRef[] = [];
  const parts = scope.split(',').map((p) => p.trim());
  const kept: string[] = [];
  for (const part of parts) {
    const words = part.split(/\s+/);
    const lot = words.length === 2 ? refsOf(words[0]) : [];
    if (lot.length !== 1 || refsOf(words[1]).length > 0 || !/^\w[\w.-]*$/.test(words[1])) kept.push(part);
    else if (words[1] === current) kept.push(words[0]);
    else refs.push({ lot: lot[0].lot, project: words[1] });
  }
  if (refs.length === 0 && kept.every((k, i) => k === parts[i])) return { refs, subject };
  return { refs, subject: kept.length ? subject.replace(`(${scope})`, `(${kept.join(', ')})`) : '' };
}

/** Le dossier du dépôt principal (un worktree est ailleurs, `.cadence-run/…`) : son nom est celui du projet, son parent porte les projets frères. */
export function mainCheckout(root: string): string {
  const common = tryGit(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return common && basename(common) === '.git' ? dirname(common) : root;
}

/** Le prédicat « un dossier voisin de ce nom porte un plan cadence » pour le dépôt `root` (un worktree compte comme son dépôt principal). */
export function siblingProjects(root: string): (name: string) => boolean {
  const parent = dirname(mainCheckout(root));
  const known = new Map<string, boolean>();
  return (name) => {
    if (!known.has(name)) known.set(name, !name.startsWith('.') && dirname(resolve(parent, name)) === parent && isProject(resolve(parent, name)));
    return known.get(name)!;
  };
}

/** Le chemin réel d'un dossier (liens résolus), ou le chemin donné quand il n'existe pas. */
function realpathOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Le sha que la revue d'un lot du projet frère `dir` a relu dans le dépôt courant `here` (`review.repos`, clé = chemin déclaré par le lot, relatif à `dir`) :
 * le sha, null si la revue n'y a relu aucun commit, undefined si elle ne déclare pas ce dépôt.
 */
function reviewedHere(dir: string, repos: Record<string, string | null> | undefined, here: string): string | null | undefined {
  for (const [rel, sha] of Object.entries(repos ?? {})) {
    const at = resolve(dir, rel);
    if (realpathOr(gitRoot(at) ?? at) === here) return sha;
  }
  return undefined;
}

/** Ce qu'on sait d'un projet frère cité : son plan et le juge de ses verdicts, ou la raison qui empêche de juger. */
export type Sibling =
  | {
    ok: true; dir: string; plan: Plan; gesture: (lot: string) => string; judge: (lot: string, c: Commit) => boolean; dispose: () => void;
    /** Le dernier verdict du lot dans ce plan est « non conforme » (le refus le dit). */
    nonConforming: (lot: string) => boolean;
  }
  | { ok: false; reason: string };

/**
 * Le projet frère `project` du dépôt `root` : un sous-dossier du dossier parent qui a un plan cadence. Son plan est chargé avec ses propres réglages
 * (`cadence.yaml`). Plan natif : la revue du lot (`raf review`) ; plan en lecture seule : une note qui contient la clé de son `porte.verdict`, à défaut
 * celle du dépôt courant (`fallbackKey`). Le verdict doit être postérieur au commit jugé :
 * - preuve par sha : la revue d'un lot qui déclare ce dépôt dans ses `repos:` a relu ici un sha (`review.repos`) ; elle couvre le commit s'il en est l'ancêtre,
 *   jamais sinon, quelle que soit la date ;
 * - sinon, preuve par date : le verdict entre dans un commit du plan dont la date d'AUTEUR est au plus tôt la date du
 *   commit jugé (un rebase ou un amend du plan
 *   frère garde la date d'auteur, il ne rajeunit pas un verdict ancien), et la revue du lot n'est pas datée d'un jour antérieur au commit jugé. Un verdict de
 *   l'arbre de travail, sans date, ne compte pas : il faut commiter le plan.
 */
export function openSibling(root: string, project: string, fallbackKey: string | null): Sibling {
  const parent = dirname(mainCheckout(root));
  const dir = resolve(parent, project);
  if (project.startsWith('.') || dirname(dir) !== parent || !isProject(dir)) return { ok: false, reason: `projet « ${project} » inconnu : aucun projet frère de ce nom avec un plan cadence dans ${parent}` };
  let plan: Plan;
  let config: ReturnType<typeof readPorteConfig> | null = null;
  try {
    plan = planLoader(dir)();
  } catch (e) {
    return { ok: false, reason: `plan du projet « ${project} » illisible : ${(e as Error).message}` };
  }
  try {
    config = readPorteConfig(join(dir, 'cadence.yaml'));
  } catch {
    // Config illisible : la clé du dépôt courant sert.
  }
  const key = plan.readonly ? (verdictKey(config?.verdict) ?? fallbackKey) : null;
  if (plan.readonly && key === null) return { ok: false, reason: `projet « ${project} » : plan en lecture seule sans porte.verdict, aucun verdict lisible` };
  const repo = gitRoot(dir) ?? dir;
  const planFile = relative(repo, plan.path).split('\\').join('/');
  const history = planHistory(repo, planFile, planFileLoader(dir), key);
  // La date d'auteur (%at) du commit de plan : un rebase ou un amend la garde, la date de commit (%ct) non.
  const commits = (tryGit(repo, ['log', '--format=%H %at', '--', planFile]) ?? '').split('\n').filter(Boolean).map((l) => l.split(' '));
  const here = realpathOr(mainCheckout(root));
  const judge = (lot: string, c: Commit): boolean => {
    if (lastVerdictNonConforming(plan, key, lot)) return false;
    const review = plan.readonly ? undefined : plan.lots().find((l) => l.id === lot)?.review;
    const seen = reviewedHere(dir, review?.repos, here);
    if (seen !== undefined) return seen !== null && (seen === c.sha || isAncestor(root, c.sha, seen));
    const when = Number(tryGit(root, ['log', '-1', '--format=%ct', c.sha]) ?? 0);
    if (review && review.date < toDay(new Date(when * 1000))) return false;
    return commits.some(([p, at]) => Number(at) >= when && verdictAdded(history.at(`${p}^`), history.at(p), lot));
  };
  const gesture = (lot: string) =>
    `(dans ${project}) ${plan.readonly && config?.verdict ? config.verdict.replaceAll('{lot}', lot).replaceAll('{verdict}', '…') : `raf review ${lot} "verdict"`} puis commiter le plan`;
  return { ok: true, dir, plan, gesture, judge, dispose: history.dispose, nonConforming: (lot) => lastVerdictNonConforming(plan, key, lot) };
}
