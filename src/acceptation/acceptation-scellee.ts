import { posix } from 'node:path';
import { isAcceptationFile } from './accept.js';
import { tryGit } from '../porte/git.js';

// L990 : la porte refuse un test d'acceptation scellé par la session qui code le lot (vécu 01-12, ol-companion L122 : test scellé et code dans
// le même commit, puis rescellé à la main après modification). Règle de Sylvain (19-11) : les tests d'acceptation sont écrits d'après la fiche
// par une autre session que celle qui code, commités rouges avant le code ; seul le lead les rescelle (`cadence spec reseal --reason`), seul
// `cadence spec green` les scelle. Lu dans l'historique git des commits que le push enverrait (hors de toute référence distante), jamais dans l'arbre.

type Obj = Record<string, unknown>;
type Resceau = { test?: unknown; raison?: unknown; avant?: unknown; apres?: unknown };

/** Un écart relevé : le commit, le fichier d'acceptation, ce qui ne va pas et ce qu'il faut faire. */
interface Ecart {
  sha: string;
  sujet: string;
  acceptation: string;
  lot: string;
  quoi: string;
  faire: string;
}

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Le document JSON d'un fichier à une révision, null s'il n'y est pas ou n'est pas un objet. */
function lire(repo: string, rev: string, path: string): Obj | null {
  const text = tryGit(repo, 'show', `${rev}:${path}`);
  if (text === null) return null;
  try {
    const v = JSON.parse(text) as unknown;
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

/** JSON à clés triées sans `vert` : un changement de la seule clé `vert` est celui de `cadence spec green`. */
const canon = (a: Obj): string => JSON.stringify(Object.fromEntries(Object.entries(a).filter(([k]) => k !== 'vert').sort(([x], [y]) => x.localeCompare(y))));

const empreintesDe = (a: Obj | null): Record<string, string> => (isObj(a?.empreintes) ? (a.empreintes as Record<string, string>) : {});
const fichiersDe = (a: Obj | null): string[] =>
  Array.isArray(a?.fichiers) ? a.fichiers.filter((f): f is string => typeof f === 'string').map((f) => posix.normalize(f)) : [];
const resceauxDe = (a: Obj | null): Resceau[] => (Array.isArray(a?.resceaux) ? (a.resceaux.filter(isObj) as Resceau[]) : []);

const DOSSIERS_DE_TEST = new Set(['test', 'tests', '__tests__', 'e2e', 'fixture', 'fixtures']);

/**
 * La config d'un lanceur de tests (`vitest.config.ts`, `playwright.config.mjs`, `vitest.acceptation.config.ts`…), à toute profondeur :
 * le commit rouge l'écrit pour jouer ses tests (L990/t1, faux positif sur b840e81a d'ol-companion, `frontend/vitest.config.ts`).
 */
const CONFIG_DE_LANCEUR = /^(vitest|vitest\.[\w-]+|playwright|playwright\.[\w-]+|jest|cypress)\.config\.[cm]?[jt]s$|\.acceptation\.config\./;

/** Un fichier de test ou de son outillage (dossier de tests, `*.test.*`, `*.spec.*`, config d'un lanceur de tests) : pas du code du lot. */
function outillageDeTest(f: string): boolean {
  const parts = f.split('/');
  const nom = parts.pop() ?? '';
  return parts.some((p) => DOSSIERS_DE_TEST.has(p)) || ['.test.', '.spec.'].some((m) => nom.includes(m)) || CONFIG_DE_LANCEUR.test(nom);
}

/** Un fichier de suivi de cadence (plan, contrat, brouillon), à la racine du dépôt seulement ; git met entre guillemets un chemin accentué (L1392). */
const SUIVI = /^"?\.cadence\//;

/** Les fichiers du commit qui sont du code : ni une acceptation, ni un test listé, ni sous le dossier des fiches, ni de l'outillage de test, ni du suivi, ni du Markdown. */
function codeDuCommit(fichiers: string[], listes: Set<string>, dir: string): string[] {
  return fichiers.filter(
    (f) => !isAcceptationFile(f) && !listes.has(posix.normalize(f)) && !f.startsWith(`${dir}/`) && !outillageDeTest(f) && !SUIVI.test(f) && !f.endsWith('.md'),
  );
}

/**
 * Les commits que le push de `sha` enverrait et qui touchent `dir` : hors des références distantes ; sans aucune, hors de `main` ou `master`.
 * Le plus ancien d'abord.
 */
function commitsAVerifier(repo: string, sha: string, dir: string): string[] {
  const distantes = tryGit(repo, 'for-each-ref', '--format=%(refname)', 'refs/remotes');
  const base = distantes ? ['--remotes'] : ['main', 'master'].filter((b) => tryGit(repo, 'rev-parse', '--verify', '-q', `refs/heads/${b}`) !== null);
  if (!base.length) return [];
  const out = tryGit(repo, 'rev-list', '--reverse', '--no-merges', sha, '--not', ...base, '--', dir);
  return out ? out.split('\n').filter(Boolean) : [];
}

/** Les empreintes posées ou changées sans le geste du lead, dans un commit qui change l'acceptation `cur` (`prev` : avant le commit, null si elle y naît). */
function sceauxALaMain(prev: Obj | null, cur: Obj): string[] {
  const avant = empreintesDe(prev);
  const neufs = resceauxDe(cur).slice(resceauxDe(prev).length);
  const out: string[] = [];
  for (const [test, apres] of Object.entries(empreintesDe(cur))) {
    if (avant[test] === apres) continue;
    if (avant[test] === undefined) {
      // Seul `spec green` pose une empreinte neuve, et toujours sur une acceptation qui existait déjà et qu'il laisse à vert: true.
      if (prev === null || cur.vert !== true) out.push(`${test} scellé à la main (empreinte posée ${prev === null ? 'à la création du fichier' : 'sur une acceptation rouge'})`);
      continue;
    }
    const journal = neufs.some((r) => r.test === test && r.avant === avant[test] && r.apres === apres && typeof r.raison === 'string' && r.raison.trim() !== '');
    if (!journal) out.push(`${test} rescellé à la main (empreinte changée sans entrée de resceaux ni raison)`);
  }
  return out;
}

const FAIRE_CODE =
  'les tests d\'acceptation sont écrits d\'après la fiche par une autre session que celle qui code, et commités seuls, rouges, avant le code : réécrire ces commits non poussés pour sortir le code du commit qui touche l\'acceptation (ou faire réécrire les tests par une autre session, d\'après la fiche)';
// L990/t2 : un commit de plus qui remet l'empreinte change l'empreinte à son tour (refusé lui aussi, mesuré sur c11a5c2) et laisse le commit
// fautif dans le push : le remède est de réécrire ce commit, encore non poussé.
const FAIRE_SCEAU =
  'réécrire le commit <sha>, non poussé (`git rebase -i <sha>^`, le marquer edit), pour que l\'acceptation y garde empreintes et resceaux de son parent (à la création : sans empreintes, vert: false) — seul `cadence spec green` scelle ; un commit de plus qui remet l\'empreinte ne suffit pas : il est refusé à son tour et <sha> reste dans le push. Un test qui contredit la fiche se corrige puis se rescelle par le lead, hors session : `cadence spec reseal <lot> <test> --reason "…"`';

/** Les écarts d'un commit sur une acceptation qu'il change autrement que par `vert`. */
function ecartsDuCommit(repo: string, c: { sha: string; sujet: string; fichiers: string[] }, path: string, dir: string): Ecart[] {
  const cur = lire(repo, c.sha, path);
  if (!cur) return []; // supprimée ou illisible : le verrou et spec check en parlent
  const prev = lire(repo, `${c.sha}^`, path);
  if (prev && canon(prev) === canon(cur)) return [];
  const lot = typeof cur.lot === 'string' ? cur.lot : '?';
  const base = { sha: c.sha, sujet: c.sujet, acceptation: path, lot };
  const out: Ecart[] = [];
  const code = codeDuCommit(c.fichiers, new Set([...fichiersDe(prev), ...fichiersDe(cur)]), dir);
  if (code.length) out.push({ ...base, quoi: `${prev ? 'modifie' : 'crée'} l'acceptation et le code du lot dans le même commit (${nommer(code)})`, faire: FAIRE_CODE });
  for (const s of sceauxALaMain(prev, cur)) out.push({ ...base, quoi: s, faire: FAIRE_SCEAU });
  return out;
}

const nommer = (fichiers: string[]): string => (fichiers.length <= 3 ? fichiers.join(', ') : `${fichiers.slice(0, 3).join(', ')} et ${fichiers.length - 3} autre(s)`);

/** Les écarts des commits que le push de `sha` enverrait (L990) ; vide si aucun, ou si l'historique est illisible (la porte n'en invente pas). */
export function acceptationsScelleesParLaSession(repo: string, sha: string, dir: string): Ecart[] {
  const n = posix.normalize(dir);
  const d = n.endsWith('/') ? n.slice(0, -1) : n;
  const out: Ecart[] = [];
  for (const commit of commitsAVerifier(repo, sha, d)) {
    const fichiers = (tryGit(repo, 'diff-tree', '--root', '--no-commit-id', '-r', '--name-only', commit) ?? '').split('\n').filter(Boolean);
    const sujet = tryGit(repo, 'log', '-1', '--format=%s', commit) ?? '';
    const acceptations = fichiers.filter((f) => isAcceptationFile(f) && f.startsWith(`${d}/`));
    for (const path of acceptations) out.push(...ecartsDuCommit(repo, { sha: commit, sujet, fichiers }, path, d));
  }
  return out;
}

/** Les lignes du refus : une par écart, suivie de ce qu'il faut faire. */
export function lignesRefus(short: string, ecarts: Ecart[]): string[] {
  const lines = [`✗ acceptation scellée par la session qui code (L990) — ${ecarts.length} écart(s), la porte de ${short} n'est pas jouée :`];
  for (const e of ecarts) {
    lines.push(`  - ${e.sha.slice(0, 7)} « ${e.sujet} » : ${e.acceptation} (lot ${e.lot}) ${e.quoi}`);
    lines.push(`    → ${e.faire.replaceAll('<lot>', e.lot).replaceAll('<sha>', e.sha.slice(0, 7))}`);
  }
  return lines;
}
