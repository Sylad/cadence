import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sharedStateDir } from '../session/state.js';
import { shellArg } from '../porte/workers.js';
import { failedTests, hasUnnamedFailure, unloadedSuites } from '../porte/baseline.js';
import type { GateRan, PartRan } from '../porte/gate-parts.js';

/** Lignes de la fin de sortie imprimées sous une étape rouge sans test nommé (L387). */
const TAIL_LINES = 10;

/**
 * L1209 (issue #84) : la sortie entière d'une étape rouge de `verify --gate` que la sortie ne rattache à aucun test, écrite à côté de l'état
 * du dépôt (`.git/cadence/verify-gate/`, commun aux worktrees) : les 10 lignes imprimées d'un Maven multi-module ne sont que le résumé du
 * réacteur, la cause du module en échec est plus haut.
 */
export const DETAIL_DIR = 'verify-gate';

/** Fichiers détail gardés par dépôt : au-delà, les plus anciens partent (le dossier ne grossit pas sans fin). */
export const DETAIL_KEEP = 20;

/**
 * Écrit `output` tel quel dans un fichier neuf et rend son chemin ; lève si l'écriture échoue. Le nom commence par l'heure (`now`), puis le sha
 * court, l'étape, le pid et un suffixe aléatoire : deux portes du même sha, à la même seconde ou dans deux processus, n'écrivent jamais le même
 * fichier (`wx` refuse un fichier déjà là plutôt que de l'écraser). Puis les plus anciens au-delà de DETAIL_KEEP sont retirés, jamais celui-ci.
 */
function ecrireDetail(repo: string, short: string, step: string, output: string, now: Date): string {
  const dir = join(sharedStateDir(repo), DETAIL_DIR);
  mkdirSync(dir, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const etape = step.replace(/[^A-Za-z0-9_-]+/g, '_') || 'etape';
  const name = `${stamp}-${short}-${etape}-${process.pid}-${randomBytes(4).toString('hex')}.txt`;
  const file = join(dir, name);
  writeFileSync(file, output, { flag: 'wx' });
  elaguer(dir, name);
  return file;
}

/** Les fichiers détail au-delà des DETAIL_KEEP plus récents (ordre des noms, qui commencent par l'heure), sauf `garde` ; un retrait raté ne fait rien. */
function elaguer(dir: string, garde: string): void {
  try {
    const autres = readdirSync(dir).filter((n) => n.endsWith('.txt') && n !== garde).sort();
    for (const n of autres.slice(0, Math.max(0, autres.length - (DETAIL_KEEP - 1)))) rmSync(join(dir, n), { force: true });
  } catch {
    // dossier illisible : rien n'est retiré, le fichier écrit reste
  }
}

/** Le nombre de lignes de `output` tel que `wc -l` les compte, plus une dernière ligne sans fin de ligne. */
function lignesDe(output: string): number {
  if (!output) return 0;
  const n = output.split('\n').length;
  return output.endsWith('\n') ? n - 1 : n;
}

/**
 * La ligne sous le rouge qui nomme le fichier détail, ou dit pourquoi il manque : jamais un chemin qui n'a pas été écrit.
 * `ecrire` rend le chemin écrit (ou lève) ; le chemin est aussi passé à `ecrit` (la porte sur l'hôte retire ceux d'une tentative perdue).
 */
function ligneDetail(ecrire: () => string, output: string, ecrit?: (file: string) => void): string {
  try {
    const file = ecrire();
    ecrit?.(file);
    return `  sortie entière de l'étape (${lignesDe(output)} ligne(s)) : ${file}`;
  } catch (e) {
    return `  sortie entière de l'étape non écrite (${(e as Error).message}) — seule la fin ci-dessus est gardée`;
  }
}

/** La ligne sous une étape rouge qui nomme le fichier détail de sa sortie entière, ou dit pourquoi il manque. */
export type Detail = (step: string, output: string) => string;

/** Le fichier détail des étapes rouges d'une porte de `ctx.repo` au sha `short` ; `ecrits` reçoit chaque chemin écrit. */
export function detailDe(ctx: { repo: string; now?: () => Date }, short: string, ecrits?: string[]): Detail {
  const now = ctx.now ?? (() => new Date());
  return (step, output) => ligneDetail(() => ecrireDetail(ctx.repo, short, step, output, now()), output, (f) => ecrits?.push(f));
}

/** Retire les fichiers détail d'une tentative sur l'hôte perdue en route : ses lignes, qui les nommaient, ne sont jamais écrites. */
export function retirerDetails(ecrits: string[]): void {
  for (const f of ecrits.splice(0)) rmSync(f, { force: true });
}

/** Au rouge d'une porte dans une copie jetable, ce qu'il advient de la copie : gardée (`--garder`) et où, ou retirée et comment la garder. */
export function ligneCopie(repo: string, short: string, dir: string, gardee: boolean): string {
  return gardee
    ? `verify --gate ${short} : copie jetable gardée au rouge (--garder) : ${dir} — à retirer ensuite : git -C ${shellArg(repo)} worktree remove --force ${shellArg(dir)}`
    : `verify --gate ${short} : copie jetable retirée ; --garder la garde au rouge (rapports de tests, journaux du build)`;
}

/** `--garder` au rouge d'une porte sans copie jetable locale : jouée sur l'hôte, ou dans l'arbre principal. */
export function ligneGarderSansEffet(short: string, ou: 'hote' | 'place', detailEcrit = false): string {
  return ou === 'hote'
    ? `verify --gate ${short} : --garder sans effet, la porte a joué sur l'hôte (sa copie y est retirée)${detailEcrit ? ' ; la sortie entière de l\'étape rouge est dans le fichier détail ci-dessus' : ''}`
    : `verify --gate ${short} : --garder sans effet, la porte a joué dans l'arbre principal (verify.inPlace: true), rien n'y est retiré`;
}

/** Les parties rouges dont la sortie ne nomme aucun test rouge ni fichier qui ne se charge pas (compilation, lanceur planté) : leur cause est à montrer. */
function partiesSansNom(r: GateRan): PartRan[] {
  return (r.parts ?? []).filter((p) => p.code !== 0 && p.output.trim() !== '' && failedTests(p.output).length === 0 && unloadedSuites(p.output).length === 0);
}

/**
 * Sous une étape rouge, quand un échec n'est rattaché à aucun test (aucun nommé, un échec sans nom, ou une partie rouge qui n'en nomme aucun) : les
 * TAIL_LINES dernières lignes, puis la ligne du fichier détail de la sortie entière (`detail`). `nommes` : tests rouges et fichiers non chargés listés.
 * Avec des parties sans test nommé, la fin imprimée est la leur : la cause d'un Maven rouge n'est pas dans la fin d'une autre partie (revue L1209).
 */
export function direSortie(out: (line: string) => void, r: GateRan, nommes: number, detail: (output: string) => string): void {
  const sansNom = partiesSansNom(r);
  if (nommes > 0 && !hasUnnamedFailure(r.output, true) && sansNom.length === 0) return;
  if (nommes > 0) out(`  (au moins un échec que la sortie ne rattache à aucun test${sansNom.length ? ` : ${sansNom.map((p) => p.part.dir).join(', ')}` : ''})`);
  if (!r.output.trim()) return;
  const fin = sansNom.length ? sansNom.map((p) => `[${p.part.dir}]\n${p.output.trimEnd()}`).join('\n') : r.output;
  for (const l of fin.trimEnd().split('\n').slice(-TAIL_LINES)) out(`  | ${l}`);
  out(detail(r.output));
}
