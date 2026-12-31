// deliver, verify (et sa porte --gate) et local : la livraison du projet.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readDocsConfig } from '../docsync/docs-config.js';
import { lireConfigDeLaPorte } from '../porte/porte-du-lead.js';
import { PLAN_DEFAULT, readPlanConfig } from '../plan/plan-config.js';
import { ghReel } from '../gh.js';
import { type Day } from '../dates.js';
import { blockProblem } from '../deliver/deliver-blocks.js';
import { deliver, type DeliveredCtx, parseDeliverConfig, realDeps } from '../deliver/deliver.js';
import { constat, readDeployed, realConstatDeps } from '../deliver/deliver-constat.js';
import { planAtSha } from '../deliver/deliver-lots.js';
import { pushedHeadReader } from '../deliver/deliver-tete.js';
import { defaultTarget, realCheckDeps, verifyCommand } from '../verify/verify.js';
import { verifyGate, verifyTests } from '../verify/verify-gate.js';
import { lireConfigAuSha } from '../verify/config-au-sha.js';
import { gitRoot, resolveCommit } from '../git.js';
import { loadEntries } from '../news/news.js';
import { type Lot, Plan, RafError } from '../plan/plan.js';
import { localHolding } from '../repo/repo-busy.js';
import { localCommand } from '../repo/local-task.js';
import { sharedStateDir } from '../session/state.js';
import { type Ctx, type EarlyCtx, type Io, planFileIn } from './context.js';
import { deferredMark, deferredStart } from './attente-commands.js';
import { markDelivered } from '../deliver/deliver-mark.js';
import { refreshArticles } from '../deliver/deliver-articles.js';

/**
 * Ce qu'une livraison verte annonce et ouvre (lots livrés, article à rafraîchir) : pour `cadence deliver` et pour la ligne verte
 * que `cadence verify` inscrit. Sans `public:`, un lot visible tire son titre de sa Nouveauté la plus récente.
 */
function deliveredEffects(p: {
  root: string; configPath: string; planPath: string; loadPlan: () => Plan; newsDir: string; today: Day; io: Io; early?: EarlyCtx;
}): DeliveredCtx {
  const { root, configPath, newsDir, io, early } = p;
  const publicTitle = (lot: Lot) => lot.public ?? (lot.visible ? loadEntries(newsDir).find((e) => e.lots.includes(lot.id))?.title : undefined);
  const plan = existsSync(p.planPath) ? p.loadPlan() : null;
  return { root, plan, today: p.today, articles: readDocsConfig(configPath).articles, publicTitle,
    planCommit: readPlanConfig(configPath, root)?.commit, out: io.out, err: io.err,
    deferMark: early ? (ids, sha) => deferredMark(early, ids, sha) : undefined,
    deferArticles: early ? (ids, sha) => deferredMark(early, ids, sha, '--articles') : undefined };
}

/** `raf deliver --marquer L1,L2 --sha <sha> --jour <jour>`, le marquage livré mis en attente par une livraison, rejoué par raf attente appliquer. */
export function cmdMarquer(c: Ctx): number {
  const { values, io, root, configPath, planPath, loadPlan, newsDir } = c;
  if (values.sha === undefined || values.jour === undefined) throw new RafError('deliver --marquer, --articles : --sha et --jour viennent du plan en attente');
  const effects = deliveredEffects({ root, configPath, planPath, loadPlan, newsDir, today: values.jour as Day, io });
  if (values.marquer !== undefined) markDelivered(effects, values.marquer.split(','), values.sha);
  // `raf deliver --articles L1,L2 --sha <sha> --jour <jour>`, le lot de l'article à rafraîchir mis en attente de même.
  if (values.articles !== undefined) refreshArticles(effects, values.articles.split(','), values.sha);
  return 0;
}

/**
 * `verify --gate --sha rév [--project dossier] [--tests a,b] [--garder]` : la porte du projet rejouée au sha (ou les tests ciblés `--tests`, L1030) ; `--project` est un sous-dossier du dossier courant qui a son propre
 * dépôt.
 */
async function verifyGateCommand(
  values: { sha?: string; project?: string; retry?: string; config?: string; tests?: string; garder?: boolean }, io: Io,
): Promise<number> {
  if (values.sha === undefined) throw new RafError('verify --gate : --sha obligatoire (le sha à re-vérifier, jamais une tête mouvante)');
  if (values.retry !== undefined) throw new RafError('verify --gate : --retry ne va qu\'à verify seul (deliver.verify)');
  const dir = values.project === undefined ? io.cwd : resolve(io.cwd, values.project);
  if (values.project !== undefined && !existsSync(dir)) throw new RafError(`verify --gate : --project ${values.project} : dossier introuvable sous ${io.cwd}`);
  const top = gitRoot(dir);
  if (!top) throw new RafError('verify --gate : à lancer dans un dépôt git (ou --project vers le dossier d\'un projet)');
  if (values.project !== undefined && realpathSync(top) !== realpathSync(dir)) throw new RafError(`verify --gate : ${values.project} n'a pas son propre dépôt git (dépôt parent : ${top})`);
  const sha = resolveCommit(top, values.sha);
  if (!sha) throw new RafError(`verify --gate : --sha ${values.sha} : commit introuvable dans ${top}`);
  // la porte, verify: et run.memoryMax (défaut 8G, CADENCE_MEMORY_MAX le remplace) du cadence.yaml du sha vérifié (L928) ;
  // --config nomme un autre fichier, lu tel quel ; le tirage lit le même (L1073, porte-du-lead.ts)
  const lu = values.config === undefined ? lireConfigAuSha(top, sha, io.out, lireConfigDeLaPorte) : lireConfigDeLaPorte(resolve(io.cwd, values.config));
  const ctx = { repo: top, sha, ...lu, now: io.now, out: io.out, garder: values.garder === true };
  // L1030 : --tests, les tests ciblés d'une revue, joués là où joue la porte, sans verdict noté
  if (values.tests !== undefined) return verifyTests(ctx, values.tests.split(',').map((f) => f.trim()).filter(Boolean));
  // L1354 : la CI de la branche, lue pour le seul commit de version ; le plan du projet, dont les commits ne changent pas le code
  const config = values.config === undefined ? join(top, 'cadence.yaml') : resolve(io.cwd, values.config);
  const plan = () => planFileIn(top, resolve(top, readPlanConfig(config, top)?.path ?? PLAN_DEFAULT));
  return verifyGate({ ...ctx, ci: { gh: ghReel(top), plan } });
}

/**
 * `cadence deliver --constat [<sha>]` : inscrit au journal un sha déjà déployé hors de cadence deliver, sans rien déployer ; le sha vient de
 * l'argument, de --sha ou de `deliver.deployed`. Permis pendant une tâche locale : il ne déploie rien, il dit ce qui tourne.
 */
export function cmdConstat(c: Ctx): Promise<number> {
  const { rest, values, io, today, root, configPath, planPath, loadPlan, newsDir } = c;
  if (!gitRoot(io.cwd)) throw new RafError('deliver --constat : à lancer dans un dépôt git');
  if (rest.length > 1) throw new RafError(`deliver --constat : un seul sha à constater, pas ${rest.length} (${rest.join(' ')})`);
  if (rest.length === 1 && values.sha !== undefined) throw new RafError('deliver --constat : le sha se donne une fois, en argument ou par --sha');
  if (!existsSync(configPath)) throw new RafError(`pas de configuration de livraison : ${configPath} (voir « cadence.yaml » dans docs/deliver.md du paquet @sylad/cadence)`);
  const config = parseDeliverConfig(readFileSync(configPath, 'utf8'), configPath);
  const refused = values.block === undefined ? null : blockProblem(values.block, config);
  if (refused) throw new RafError(`deliver --constat : ${refused}`);
  const effects = deliveredEffects({ root, configPath, planPath, loadPlan, newsDir, today, io });
  // Un constat vise souvent un sha antérieur à la tête : les lots se lisent aussi dans le plan de ce sha.
  const planAt = planAtSha(root, planPath, (path) => Plan.load(path, { ...c.planConfig?.settings, config: configPath }));
  const ctx = { ...effects, planAt, state: sharedStateDir(root), config, deployed: readDeployed(configPath),
    sha: rest[0] ?? values.sha, block: values.block, dryRun: !!values['dry-run'] };
  return constat(ctx, realConstatDeps(root, realCheckDeps(root)));
}

/** cadence deliver : refusé pendant une tâche locale du lead, puis la livraison du projet. */
export function cmdDeliver(c: Ctx): number | Promise<number> {
  const { rest, values, io, today, root, configPath, planPath, loadPlan, newsDir } = c;
  if (!gitRoot(io.cwd)) throw new RafError('deliver : à lancer dans un dépôt git');
  localHolding(root, 'deliver');
  if (!existsSync(configPath)) throw new RafError(`pas de configuration de livraison : ${configPath} (voir « cadence.yaml » dans docs/deliver.md du paquet @sylad/cadence)`);
  const config = parseDeliverConfig(readFileSync(configPath, 'utf8'), configPath);
  // Refusé avant toute étape (aucun script, aucune ligne de journal) : un bloc inconnu livrerait sans filtre.
  const refused = values.block === undefined ? null : blockProblem(values.block, config);
  if (refused) {
    io.err(`deliver : ${refused}`);
    return 1;
  }
  const effects = deliveredEffects({ root, configPath, planPath, loadPlan, newsDir, today, io, early: c });
  return deliver({ ...effects, state: sharedStateDir(root), config, dryRun: !!values['dry-run'], sha: values.sha, block: values.block, args: rest }, realDeps(root));
}

/** cadence verify [--gate] : rejoue deliver.verify, ou la porte du projet. */
export function cmdVerify(c: Ctx): number | Promise<number> {
  const { values, io, today, root, configPath, planPath, loadPlan, newsDir } = c;
  if (values.gate) return verifyGateCommand(values, io);
  if (values.tests !== undefined) throw new RafError('verify : --tests ne va qu\'avec --gate --sha (les tests ciblés d\'une revue, L1030)');
  if (values.garder) throw new RafError('verify : --garder ne va qu\'avec --gate (la copie jetable de la porte, gardée au rouge, L1209)');
  if (!gitRoot(io.cwd)) throw new RafError('verify : à lancer dans un dépôt git');
  if (!existsSync(configPath)) throw new RafError(`pas de configuration : ${configPath} (voir « cadence.yaml » dans docs/deliver.md du paquet @sylad/cadence)`);
  const retry = values.retry === undefined ? 0 : Number(values.retry);
  if (!Number.isFinite(retry) || retry < 0) throw new RafError(`--retry invalide : ${values.retry} (secondes, 0 ou plus)`);
  const config = parseDeliverConfig(readFileSync(configPath, 'utf8'), configPath);
  const target = values.sha ? { sha: resolveCommit(root, values.sha) ?? '', note: null } : defaultTarget(root, config);
  if (values.sha && !target.sha) throw new RafError(`--sha ${values.sha} : commit introuvable`);
  // Une ligne verte écrite par verify est une livraison : mêmes effets que deliver (lots annoncés, article à rafraîchir).
  // Une tâche locale du lead n'empêche pas de rejouer les vérifications.
  const effects = () => deliveredEffects({ root, configPath, planPath, loadPlan, newsDir, today, io, early: c });
  // Un plan illisible n'empêche pas de rejouer les vérifications au sha demandé ; il est lu une fois, et seulement devant une tête au-dessus.
  const plan = (): Plan | null => {
    try {
      return existsSync(planPath) ? loadPlan() : null;
    } catch (e) {
      io.out(`verify : plan non lu, seule la version de ${target.sha.slice(0, 7)} est cherchée — ${(e as Error).message.split('\n')[0]}`);
      return null;
    }
  };
  return verifyCommand(
    { config, sha: target.sha, note: target.note, pushed: pushedHeadReader(root, config, plan, target.sha), retry, out: io.out, journal: { dir: sharedStateDir(root), day: today, effects } },
    realCheckDeps(root),
  );
}

/** cadence local start|done|abort : la tâche locale du lead. */
export function cmdLocal(c: Ctx): number | Promise<number> {
  const { rest, values, io, today, root, loadPlan } = c;
  return localCommand(rest, values.ttl, { repo: gitRoot(root) ?? root, loadPlan, today, now: io.now,
    gate: (sha) => verifyGateCommand({ sha }, io), out: io.out, err: io.err,
    deferStart: (lot) => deferredStart(c, lot) });
}
