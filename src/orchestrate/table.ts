import { isPlanOnly, lotWork } from '../audit.js';
import { planLoader } from '../config.js';
export { resumeCommand } from './geste.js';
import { gitRoot, isAncestor } from '../git.js';
import { repoWork } from '../repos.js';
import { quotaReset } from './result.js';
import { resumeCommand } from './geste.js';
import type { LotState } from './state.js';

export const LABEL: Record<LotState['status'], string> = {
  queued: 'en attente',
  implementing: 'implémentation',
  reviewing: 'revue',
  fixing: 'correction',
  question: 'question',
  ready: 'prêt à livrer',
  'handed-back': 'rendu au lead',
  failed: 'échec',
  suspended: 'suspendu',
};

/**
 * Sha abrégés des commits de `l` dans `repo` que git lui attribue — dans le dépôt de son projet (commits qui citent le lot) ou, quand `repo` est
 * l'un de ses dépôts voisins (clé `repos:`, L62), dans ce voisin (`repoWork` : commits qui citent le lot, dans sa période, et sa chaîne `cite:`).
 * Contrairement à `gitCommitsOf`, une lecture impossible LÈVE : plan du projet illisible ou qui ne connaît pas le lot, dépôt qui n'est plus un dépôt
 * git. « Aucun commit » et « commits illisibles » ne se confondent pas ici : la garde de `deliver --sha` refuse le second.
 */
export function gitCommitsIn(l: LotState, repo: string): string[] {
  const plan = planLoader(l.repo)();
  if (!plan.lots().some((x) => x.id === l.lot)) throw new Error(`le plan de ${l.repo} ne connaît pas le lot ${l.lot}`);
  const neighbour = l.repo === repo ? undefined : (l.repos ?? []).find((r) => r.path === repo);
  const where = neighbour ? neighbour.path : l.repo;
  if (!gitRoot(where)) throw new Error(`${where} n'est pas un dépôt git`);
  const work = neighbour ? repoWork(plan, neighbour, l.lot) : lotWork(plan, l.repo, l.lot);
  return work.map((c) => c.sha.slice(0, 7)).reverse();
}

/** Sha des commits que les étapes de `l` ont notés dans `repo` : entrées `<sha> <sujet>` pour son dépôt, `[rel] <sha> <sujet>` pour un voisin. */
function stepCommits(l: LotState, repo: string): string[] {
  const entries = l.steps.flatMap((s) => s.commits ?? []);
  const prefixes = l.repo === repo ? [] : (l.repos ?? []).filter((r) => r.path === repo).map((r) => `[${r.rel}] `);
  if (prefixes.length === 0) return entries.filter((c) => !c.startsWith('[')).map((c) => c.split(' ')[0]);
  return entries.flatMap((c) => prefixes.filter((p) => c.startsWith(p)).map((p) => c.slice(p.length).split(' ')[0]));
}

/**
 * Un commit noté par une étape qui ne change que le plan du lot (« plan: L639 démarré », L643) n'est pas du code : git ne l'attribue pas au lot (`workCommits`),
 * la garde de livraison ne le compte pas non plus. Un plan illisible ou un sha inconnu ne l'écarte pas : le commit reste bloquant.
 */
function planOnlyCommit(l: LotState, repo: string, sha: string): boolean {
  try {
    return isPlanOnly(sha, planLoader(l.repo)(), repo);
  } catch {
    return false;
  }
}

/** Ce que la garde de `deliver --sha` a établi sur les lots de la vague : ceux qui empêchent de livrer, et ceux dont on n'a pu vérifier les commits. */
export interface WaveGuard {
  blocking: LotState[];
  unreadable: LotState[];
}

/**
 * Livrer au fil de l'eau (L277) : les lots de la vague qui empêchent de livrer `sha` dans `repo` — ceux qui ne sont pas prêts (en cours, en file,
 * en question, suspendus, rendus, échoués) et dont un commit est dans l'histoire de `sha`. `blocking` vide ET `unreadable` vide : tous les commits de
 * `sha` qui citent un lot de la vague citent des lots prêts, revus (« prêt » est l'état d'un lot dont la revue est conforme) ; `sha` est
 * « livrable jusqu'à » de la vague. Un lot sans commit ne bloque rien.
 *
 * Les commits d'un lot pas prêt sont l'union de ce que git lui attribue (`read`) et de ce que ses étapes ont noté : les entrées d'étape ne sont
 * écrites qu'à la fin d'une session au rapport valide, git voit tout de suite le commit d'une session en cours, coupée par le quota ou échouée,
 * dans son dépôt comme dans un voisin. Un lot dont les commits n'ont pu être lus (`read` lève) et dont aucun commit déjà connu ne bloque est
 * `unreadable` : on ne laisse passer que ce qu'on a pu vérifier.
 */
export function blockingLots(lots: LotState[], repo: string, sha: string, ancestor: (repo: string, a: string, b: string) => boolean = isAncestor, read: (l: LotState, repo: string) => string[] = gitCommitsIn): WaveGuard {
  const guard: WaveGuard = { blocking: [], unreadable: [] };
  for (const l of lots) {
    if (l.status === 'ready') continue;
    let found: string[] = [];
    let readable = true;
    try {
      found = read(l, repo);
    } catch {
      readable = false;
    }
    if ([...found, ...stepCommits(l, repo).filter((c) => !planOnlyCommit(l, repo, c))].some((c) => ancestor(repo, c, sha))) guard.blocking.push(l);
    else if (!readable) guard.unreadable.push(l);
  }
  return guard;
}

/** La commande qui répond à une question (L309) : `resumeCommand` avec `--answer`. */
export function resumeAnswerHint(waveId: string, l: Pick<LotState, 'project' | 'lot'>): string {
  return resumeCommand(waveId, '--answer', `${l.project}:${l.lot}`, '"…"');
}

const two = (n: number) => String(n).padStart(2, '0');

/** Le message de quota lisible : sans l'horodatage brut après « | », avec l'heure de remise locale quand il la donne. */
export function quotaText(message: string): string {
  const reset = quotaReset(message);
  const text = message.trim().replace(/\|\d{9,}\s*$/, '').trim();
  if (!reset) return text;
  return `${text} — remise le ${reset.getFullYear()}-${two(reset.getMonth() + 1)}-${two(reset.getDate())} à ${two(reset.getHours())}:${two(reset.getMinutes())}`;
}
