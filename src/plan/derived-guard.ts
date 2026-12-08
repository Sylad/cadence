// La garde du pre-commit sur les fichiers dérivés (L939) : un commit qui touche le plan ou une entrée des Nouveautés sans le fichier
// que le projet en dérive laisse la copie publiée périmée, et c'est la porte du livreur qui rougit, un commit plus tard. Vécu le 27-11 :
// codex L113 (entrée docs/nouveautes commitée sans frontend/public/nouveautes-data/nouveautes.json régénéré) et ol-companion L273
// (« git commit -- .cadence/raf.yaml » sans frontend/public/plan-data/plan.json, que plan.onWrite venait de régénérer).
import { relative, sep } from 'node:path';
import { git, stagedFiles, tryGit } from '../git.js';
import { newsData, parseEntry } from '../news/news.js';
import type { Plan } from './plan.js';

const list = (out: string): string[] => out.split('\0').filter(Boolean);
const rel = (root: string, f: string): string => relative(root, f).split(sep).join('/');

/** Parmi `paths`, ceux que l'arbre de travail a changés par rapport à l'index du commit, ou qu'il a créés sans les suivre. */
function unstaged(root: string, paths: string[]): string[] {
  if (paths.length === 0) return [];
  const changed = list(git(root, ['-c', 'core.quotepath=off', 'diff', '--name-only', '-z', '--', ...paths]));
  const created = list(git(root, ['-c', 'core.quotepath=off', 'ls-files', '-z', '--others', '--exclude-standard', '--', ...paths]));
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

/** Les `nouveautes.json` au format de `cadence news build` parmi les chemins dérivés, lus dans l'index du commit. */
function publishedNews(root: string, derived: string[]): Map<string, Published[]> {
  const out = new Map<string, Published[]>();
  for (const f of list(git(root, ['-c', 'core.quotepath=off', 'ls-files', '-z', '--', ...derived])).filter((p) => p.endsWith('nouveautes.json'))) {
    try {
      const data = JSON.parse(tryGit(root, ['show', `:${f}`]) ?? '') as { entries?: unknown };
      if (Array.isArray(data.entries)) out.set(f, data.entries as Published[]);
    } catch { /* pas au format de cadence news build : la règle de repli s'applique */ }
  }
  return out;
}

/** Les entrées du commit (chemins du dépôt) que `entries` ne publie pas telles qu'elles sont dans l'index : ajoutée absente, changée, retirée encore là. */
function staleEntries(root: string, files: string[], entries: Published[]): string[] {
  return files.filter((f) => {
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
 * Un `nouveautes.json` de `cadence news build` parmi les dérivés est comparé entrée par entrée (le texte de l'index, rendu comme le build le rend) ;
 * sans lui, on ne sait pas lire le dérivé : au moins un des chemins dérivés doit être dans le commit.
 */
function newsWithoutDerived(root: string, plan: Plan, newsDir: string, staged: string[]): string | null {
  const dir = rel(root, newsDir);
  const files = staged.filter((f) => f.startsWith(`${dir}/`) && !f.slice(dir.length + 1).includes('/') && f.endsWith('.md') && !/\/readme\.md$/i.test(f));
  const derived = [...new Set([...(plan.settings.onWrite?.files ?? []), ...(plan.settings.generated ?? [])])].filter((f) => f !== rel(root, plan.path));
  if (files.length === 0 || derived.length === 0) return null;
  const regenerate = plan.settings.regenerate ? `régénérer (${plan.settings.regenerate}) puis ` : '';
  const published = [...publishedNews(root, derived)].map(([json, entries]) => ({ json, stale: staleEntries(root, files, entries) }));
  if (published.length > 0) {
    const late = published.filter((p) => p.stale.length > 0);
    if (late.length === 0) return null;
    const jsons = late.map((p) => p.json).join(', ');
    return `commit de ${[...new Set(late.flatMap((p) => p.stale))].join(', ')} sans ${jsons} à jour (l'entrée n'y est pas telle qu'elle part) : `
      + `${regenerate}ajouter ${jsons} au commit`;
  }
  if (staged.some((f) => derived.some((d) => f === d || f.startsWith(`${d}/`)))) return null;
  return `commit de ${files.join(', ')} sans fichier dérivé des Nouveautés (${derived.join(', ')}) : ${regenerate}l'ajouter au commit`;
}

/**
 * Pre-commit : le refus d'un commit qui emporte le plan ou une entrée des Nouveautés sans le fichier dérivé à jour, ou null.
 * Rien à vérifier sans dérivé déclaré (`plan.onWrite.files`, `plan.generated`) ; un plan tenu par un autre outil n'a pas de `plan.onWrite`.
 */
export function derivedRefusal(root: string, plan: Plan, newsDir: string): string | null {
  const staged = stagedFiles(root);
  if (staged.length === 0) return null;
  const found = planWithoutOnWrite(root, plan, new Set(staged)) ?? newsWithoutDerived(root, plan, newsDir, staged);
  return found ? `${found} (--no-verify pour passer outre)` : null;
}
