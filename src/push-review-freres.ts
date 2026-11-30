// La garde de revue au push (L766) et ses verdicts lus dans l'historique d'un plan ; L978 : le lot d'un commit d'article multi-dépôt, « content(L41 avatar-pandora): … »,
// est celui du projet frère cité, jugé sur le plan de ce projet, pas le lot homonyme du dépôt courant.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { planFileLoader, planLoader, readPorteConfig } from './config.js';
import { fileAt, gitRoot, tryGit, type Commit } from './git.js';
import { isProject } from './lead.js';
import { scopeOf } from './link.js';
import type { Plan, Ref } from './plan.js';

/** Les verdicts d'un plan, lot → texte → nombre. */
type Verdicts = Map<string, Map<string, number>>;

/**
 * Le texte fixe d'une note de verdict d'un plan en lecture seule, lu dans `orchestrate.verdict` : ce qui précède `{verdict}` dans son dernier argument entre guillemets
 * (`python3 scripts/raf.py note {lot} "revue de code : {verdict}"` → `revue de code :`). Null quand il n'y en a pas : aucune note ne se distingue alors d'un verdict.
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
 * Les verdicts de chaque lot, texte → nombre. Plan en lecture seule : les notes qui contiennent la clé (un outil peut préfixer la note, d'une date par exemple) ; un
 * multiensemble, pas un compte : un plan à note unique (maritime, `fields.notes: note`, que `raf.py note` remplace) n'en a jamais plus d'une, et une seconde revue la
 * remplace. Plan natif (`key` null, L978) : la revue du lot (`raf review`), un texte par verdict noté.
 */
export function verdictNotes(plan: Plan, key: string | null): Verdicts {
  const out: Verdicts = new Map();
  for (const lot of plan.lots()) {
    const texts = new Map<string, number>();
    if (key === null) {
      if (lot.review) texts.set(JSON.stringify(lot.review), 1);
    } else for (const n of lot.notes ?? []) if (n.text.includes(key)) texts.set(n.text.trim(), (texts.get(n.text.trim()) ?? 0) + 1);
    out.set(lot.id, texts);
  }
  return out;
}

/** Un verdict du lot apparaît-il de `before` à `after` (un texte plus fréquent qu'avant) ? */
export function verdictAdded(before: Verdicts, after: Verdicts, lot: string): boolean {
  const was = before.get(lot) ?? new Map<string, number>();
  return [...(after.get(lot) ?? new Map<string, number>())].some(([text, n]) => n > (was.get(text) ?? 0));
}

/** Les verdicts du plan `planFile` du dépôt `root` à une révision (un plan absent ou illisible n'en a aucun), lus dans un dossier temporaire qu'efface `dispose`. */
export function planHistory(root: string, planFile: string, loadAt: (path: string) => Plan, key: string | null): { at: (rev: string) => Verdicts; dispose: () => void } {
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
interface SiblingRef {
  lot: string;
  project: string;
}

/**
 * Les lots d'un commit cités avec un projet (L978) : dans la portée du sujet, une partie « <lot> <projet> » (« content(L41 avatar-pandora): … »,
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

/** Ce qu'on sait d'un projet frère cité : son plan et le juge de ses verdicts, ou la raison qui empêche de juger. */
export type Sibling =
  | { ok: true; dir: string; plan: Plan; gesture: (lot: string) => string; judge: (lot: string, c: Commit) => boolean; dispose: () => void }
  | { ok: false; reason: string };

/**
 * Le projet frère `project` du dépôt `root` (L978) : un sous-dossier du dossier parent qui a un plan cadence. Son plan est chargé avec ses propres réglages
 * (`cadence.yaml`) ; un verdict lui est postérieur s'il apparaît dans un commit de son plan daté (commit) au plus tôt du commit jugé, ou dans son arbre de travail
 * au-dessus de HEAD. Plan natif : la revue du lot (`raf review`) ; plan en lecture seule : une note qui contient la clé de son `orchestrate.verdict`, à défaut
 * celle du dépôt courant (`fallbackKey`).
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
  if (plan.readonly && key === null) return { ok: false, reason: `projet « ${project} » : plan en lecture seule sans orchestrate.verdict, aucun verdict lisible` };
  const repo = gitRoot(dir) ?? dir;
  const planFile = relative(repo, plan.path).split('\\').join('/');
  const history = planHistory(repo, planFile, planFileLoader(dir), key);
  const now = verdictNotes(plan, key);
  const head = tryGit(repo, ['rev-parse', '--verify', '-q', 'HEAD']);
  const commits = (tryGit(repo, ['log', '--format=%H %ct', '--', planFile]) ?? '').split('\n').filter(Boolean).map((l) => l.split(' '));
  const judge = (lot: string, c: Commit): boolean => {
    if (head && verdictAdded(history.at(head), now, lot)) return true;
    const when = Number(tryGit(root, ['log', '-1', '--format=%ct', c.sha]) ?? 0);
    return commits.some(([p, ct]) => Number(ct) >= when && verdictAdded(history.at(`${p}^`), history.at(p), lot));
  };
  const gesture = (lot: string) =>
    plan.readonly && config?.verdict ? `(dans ${project}) ${config.verdict.replaceAll('{lot}', lot).replaceAll('{verdict}', '…')}` : `(dans ${project}) raf review ${lot} "verdict"`;
  return { ok: true, dir, plan, gesture, judge, dispose: history.dispose };
}
