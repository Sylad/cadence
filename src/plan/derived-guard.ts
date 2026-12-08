// La garde du pre-commit sur les fichiers dérivés (L939) : un commit qui touche le plan ou une entrée des Nouveautés sans le fichier
// que le projet en dérive laisse la copie publiée périmée, et c'est la porte du livreur qui rougit, un commit plus tard. Vécu le 27-11 :
// codex L113 (entrée docs/nouveautes commitée sans frontend/public/nouveautes-data/nouveautes.json régénéré) et ol-companion L273
// (« git commit -- .cadence/raf.yaml » sans frontend/public/plan-data/plan.json, que plan.onWrite venait de régénérer).
import { relative, sep } from 'node:path';
import { git, gitRoot, stagedFiles, tryGit } from '../git.js';
import { newsData, parseEntry } from '../news/news.js';
import type { Plan } from './plan.js';

const list = (out: string): string[] => out.split('\0').filter(Boolean);
const rel = (root: string, f: string): string => relative(root, f).split(sep).join('/');
const files = (root: string, args: string[]): string[] => list(git(root, ['-c', 'core.quotepath=off', ...args]));

// `root` est la racine git (`gitRoot(cwd)`, src/cli.ts), même lancé depuis un sous-dossier : les chemins déclarés (relatifs à cadence.yaml,
// à cette racine), ceux de `git diff --cached --name-only` et ceux de `git ls-files` lancé à la racine se comparent tels quels (revue L939, mineur 5).

/** Parmi `paths`, ceux que l'arbre de travail a changés par rapport à l'index du commit, ou qu'il a créés sans les suivre. */
function unstaged(root: string, paths: string[]): string[] {
  if (paths.length === 0) return [];
  const changed = files(root, ['diff', '--name-only', '-z', '--', ...paths]);
  const created = files(root, ['ls-files', '-z', '--others', '--exclude-standard', '--', ...paths]);
  return [...new Set([...changed, ...created])].sort();
}

/** Le plan (ou son archive) part dans le commit, et ce que `plan.onWrite` en a régénéré reste hors de l'index : la ligne du refus, sinon null. */
function planWithoutOnWrite(root: string, plan: Plan, staged: Set<string>): string | null {
  const produced = plan.settings.onWrite?.files ?? [];
  const held = [plan.path, ...plan.archiveFiles()].map((f) => rel(root, f));
  if (produced.length === 0 || !held.some((f) => staged.has(f))) return null;
  const left = unstaged(root, produced);
  if (left.length === 0) return null;
  return `commit du plan sans ${left.join(', ')}, que plan.onWrite a régénéré : la copie publiée partirait périmée — `
    + `l'ajouter au commit : git add -- ${left.join(' ')} (ou le nommer dans git commit -- …)`;
}

/** Une entrée des Nouveautés publiée telle que `cadence news build` l'écrit (nouveautes.json, clé `entries`). */
type Published = ReturnType<typeof newsData>['entries'][number];

/** Les entrées d'un `nouveautes.json` de l'index au format de `cadence news build`, sinon null. */
function readPublished(root: string, f: string): Published[] | null {
  try {
    const data = JSON.parse(tryGit(root, ['show', `:${f}`]) ?? '') as { entries?: unknown };
    return Array.isArray(data.entries) ? data.entries as Published[] : null;
  } catch {
    return null;
  }
}

/** Les Nouveautés que le projet publie : les `nouveautes.json` de `cadence news build` (chemins relatifs à la racine du dépôt) et, faute d'eux, les chemins de `plan.generated`. */
interface NewsDerived { jsons: Map<string, Published[]>; generated: string[] }

/**
 * Où le projet publie ses Nouveautés (L939). Un `nouveautes.json` au format de `cadence news build` est cherché dans l'index :
 * - sous un chemin déclaré, quelle que soit la clé : `plan.generated`, `plan.onWrite.files` ou `plan.files` (ol-companion et warhammer40k
 *   déclarent leur nouveautes.json dans `plan.files`, leur `plan.onWrite.files` ne porte que plan.json) ;
 * - ailleurs dans le dépôt, sans rien déclarer (codex), quand il publie au moins une entrée et que toutes sont des fichiers de `newsDir`
 *   (dans HEAD ou l'index) : c'est la copie de ce dossier, pas un fichier d'essai d'un autre.
 * Un `plan.onWrite.files` qui n'est pas un nouveautes.json (plan.json) ne dérive pas des Nouveautés : une entrée n'y change rien.
 */
export function newsDerived(root: string, plan: Plan, newsDir: string): NewsDerived {
  const s = plan.settings;
  const generated = s.generated ?? [];
  const jsons = new Map<string, Published[]>();
  if (!gitRoot(root)) return { jsons, generated };
  const declared = [...new Set([...generated, ...(s.onWrite?.files ?? []), ...(s.files ?? [])])].filter((f) => f !== rel(root, plan.path));
  const isJson = (f: string) => f === 'nouveautes.json' || f.endsWith('/nouveautes.json');
  for (const f of declared.length ? files(root, ['ls-files', '-z', '--', ...declared]).filter(isJson) : []) {
    const entries = readPublished(root, f);
    if (entries) jsons.set(f, entries);
  }
  const dir = rel(root, newsDir);
  const tree = list(tryGit(root, ['-c', 'core.quotepath=off', 'ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', dir]) ?? '');
  const slugs = new Set([...files(root, ['ls-files', '-z', '--', dir]), ...tree].filter((f) => f.endsWith('.md')).map((f) => f.slice(f.lastIndexOf('/') + 1, -3)));
  for (const f of files(root, ['ls-files', '-z', '--', ':(glob)**/nouveautes.json']).filter((p) => !jsons.has(p))) {
    const entries = readPublished(root, f);
    if (entries && entries.length > 0 && entries.every((e) => slugs.has(e.slug))) jsons.set(f, entries);
  }
  return { jsons, generated };
}

/** Ce qui doit partir avec une entrée des Nouveautés : les nouveautes.json hors de `plan.generated`, puis `plan.generated`. */
export function newsPaths(d: NewsDerived): string[] {
  const covered = (f: string) => d.generated.some((g) => f === g || f.startsWith(`${g}/`));
  return [...[...d.jsons.keys()].filter((f) => !covered(f)), ...d.generated];
}

/** Les entrées du commit (chemins du dépôt) que `entries` ne publie pas telles qu'elles sont dans l'index : ajoutée absente, changée, retirée encore là. */
function staleEntries(root: string, staged: string[], entries: Published[]): string[] {
  return staged.filter((f) => {
    const slug = f.slice(f.lastIndexOf('/') + 1).replace(/\.md$/, '');
    const shown = entries.find((e) => e.slug === slug);
    const text = tryGit(root, ['show', `:${f}`]);
    if (text === null) return shown !== undefined; // retirée par le commit
    const expected = newsData('', [parseEntry(`${slug}.md`, `${text}\n`)], '').entries[0];
    return JSON.stringify(shown) !== JSON.stringify(expected);
  });
}

/**
 * Des entrées des Nouveautés partent dans le commit et le fichier publié qui en dérive n'est pas à jour dans l'index : la ligne du refus, sinon null.
 * Un `nouveautes.json` de `cadence news build` (voir `newsDerived`) est comparé entrée par entrée (le texte de l'index, rendu comme le build le rend) ;
 * sans lui, on ne sait pas lire le dérivé : au moins un des chemins de `plan.generated` doit être dans le commit.
 */
function newsWithoutDerived(root: string, plan: Plan, newsDir: string, staged: string[]): string | null {
  const dir = rel(root, newsDir);
  const entries = staged.filter((f) => f.startsWith(`${dir}/`) && !f.slice(dir.length + 1).includes('/') && f.endsWith('.md') && !/\/readme\.md$/i.test(f));
  if (entries.length === 0) return null;
  const d = newsDerived(root, plan, newsDir);
  const regenerate = plan.settings.regenerate ? `régénérer (${plan.settings.regenerate}) puis ` : '';
  const named = (fs: string[]) => fs.join(', ');
  if (d.jsons.size > 0) {
    const late = [...d.jsons].map(([json, published]) => ({ json, stale: staleEntries(root, entries, published) })).filter((p) => p.stale.length > 0);
    if (late.length === 0) return null;
    const jsons = named(late.map((p) => p.json));
    return `commit de ${named([...new Set(late.flatMap((p) => p.stale))])} sans ${jsons} à jour (l'entrée n'y est pas telle qu'elle part) : `
      + `${regenerate}ajouter ${jsons} au commit`;
  }
  if (d.generated.length === 0 || staged.some((f) => d.generated.some((g) => f === g || f.startsWith(`${g}/`)))) return null;
  return `commit de ${named(entries)} sans fichier dérivé des Nouveautés (${named(d.generated)}) : ${regenerate}l'ajouter au commit`;
}

/**
 * Pre-commit : le refus d'un commit qui emporte le plan ou une entrée des Nouveautés sans le fichier dérivé à jour, ou null.
 * Rien à vérifier sans dérivé (`plan.onWrite.files` pour le plan ; un nouveautes.json ou `plan.generated` pour les Nouveautés).
 */
export function derivedRefusal(root: string, plan: Plan, newsDir: string): string | null {
  const staged = stagedFiles(root);
  if (staged.length === 0) return null;
  const found = planWithoutOnWrite(root, plan, new Set(staged)) ?? newsWithoutDerived(root, plan, newsDir, staged);
  return found ? `${found} (--no-verify pour passer outre)` : null;
}
