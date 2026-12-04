import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PorteConfig } from './porte-config.js';
import type { VerifyConfig } from './verify-config.js';
import { recordVerdict } from './gate-verdict.js';
import { onTermination } from './proc.js';
import { sharedStateDir } from './state.js';
import { holdRepo, namedFiles, uncommittedFiles } from './repo-held.js';
import { activeLock, REPO_LOCK } from './porte/lock.js';
import { failedTests, hasUnnamedFailure, unloadedSuites } from './porte/baseline.js';
import { TEST_WORKERS_ENV } from './porte/workers.js';
import { delaiSelonWorkers, ligneWorkers, workersSelonCharge } from '../scripts/workers-charge.mjs'; // L812 : les workers d'une porte locale selon la charge de la machine
import { configuredCap } from './registre/status.js';
import { gateLabel, gateReplayable, gateUnnamed, replayGate, runGate, type GateTest } from './porte/gate-parts.js';
import { copyDeps, git, gitFailure, ignoredDeps, isCopiedDep } from './porte/worktree.js';
import { reportCiParity } from './porte/ci-parity.js';
import { tryRemote } from './verify-gate-remote.js';
import { GATE_TIMEOUT_MS, type Ran } from './remote-gate.js';
import { ignorerPerime, lignesPerime, remettreANiveau } from '../scripts/environnement-porte.mjs';
import { lignePlafondAtteint, ligneRepli, plafondAtteint, sousPlafond, type Sonde } from '../scripts/plafond-memoire.mjs'; // L1056 : run.memoryMax, chaque commande dans un scope systemd plafonné
import { lireEtapes } from '../scripts/etapes-porte.mjs'; // L786 (revue r1, M1) : mêmes étapes que la porte de cadence run

/** Lignes de la fin de la sortie montrées quand aucun test n'est identifiable dans une sortie rouge. */
const TAIL_LINES = 10;

/**
 * L764 : l'environnement où la porte va jouer (`dir`), lu avant de la jouer : node_modules en retard sur package-lock.json, Node du PATH hors de .nvmrc ou engines.node.
 * L906 : node_modules en retard, `npm ci` est joué dans le dossier (la copie jetable quand la porte y joue), la sortie le dit avec son temps, puis la porte joue.
 * Encore périmé (npm ci en échec, dit avec sa cause ; Node hors des versions demandées), la porte n'est pas jouée (code 2, pas un verdict) et la sortie dit la remise à niveau ;
 * `CADENCE_PORTE_ENV=jouer` la joue quand même, avec ces lignes.
 * Rend true quand la porte ne doit pas jouer. `repo` : l'arbre principal quand `dir` est une copie jetable (retirée à la fin) : les remises à niveau le nomment
 * (revue L764 r1, M2), ou disent qu'aucune n'est possible quand son package-lock.json n'est pas celui du sha.
 */
function stale(dir: string, short: string, env: Record<string, string | undefined>, out: (line: string) => void, repo = dir): boolean {
  // L906 : un node_modules en retard sur son package-lock.json est remis à niveau ici (npm ci du dossier, dans `dir`) ; seul un échec de npm ci est rendu.
  const problems = remettreANiveau({ qui: `verify --gate ${short}`, racine: dir, env, arbre: repo, out }).problemes;
  if (!problems.length) return false;
  const lines = lignesPerime(`verify --gate ${short}`, problems);
  if (ignorerPerime(env)) {
    lines[0] = `verify --gate ${short} : environnement périmé, porte jouée quand même (CADENCE_PORTE_ENV=jouer) — un rouge peut venir de lui :`;
    for (const l of lines.slice(0, -1)) out(l);
    return false;
  }
  for (const l of lines) out(l);
  return true;
}

function killGroup(pgid: number): void {
  try {
    process.kill(-pgid, 'SIGKILL');
  } catch {
    // groupe déjà vide
  }
}

/** L1056 : le plafond mémoire des commandes (`run.memoryMax`, null : aucun) et où dire qu'une commande l'a atteint. */
interface Memoire { max: string | null; out: (line: string) => void; sonde?: Sonde }

/** Ce que rend une commande tuée au plafond mémoire (L1056) : la ligne qui le dit est aussi écrite, la porte le dit même sans test nommé ; revue r2 :
 * jamais un code 0 (un lanceur qui survit à son worker tué peut sortir en 0 avant que systemd n'arrête le scope). */
function auPlafond(cmd: string, output: string, code: number | null, mem: Memoire): Ran & { plafond: true } {
  mem.out(`verify --gate : ${lignePlafondAtteint(`« ${cmd} »`, mem.max ?? '')}`);
  return { code: code || 137, output: `${output}\n${lignePlafondAtteint('la commande', mem.max ?? '')}`, plafond: true };
}

/**
 * Une commande `sh -c` dans `cwd`, sortie standard et d'erreur réunies ; au délai, tout son groupe de processus est tué.
 * `group` reçoit le groupe en cours : le nettoyage d'un signal reçu par cadence le tue avant de retirer le worktree.
 * L1056 : sous le plafond `mem.max`, la commande joue dans un scope systemd (systemd-run, MemoryMax, sans swap) ; tuée au plafond, la sortie le dit.
 */
function sh(cmd: string, cwd: string, o: { timeoutMs: number; group: { pgid?: number }; env: Record<string, string | undefined>; mem: Memoire }): Promise<Ran & { plafond?: true }> {
  const { timeoutMs, group, env, mem } = o;
  const { argv: [bin, ...args], unite } = sousPlafond(mem.max, 'porte', ['sh', '-c', cmd], { sonde: mem.sonde });
  return new Promise((resolve) => {
    const child = spawn(bin, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    const pgid = child.pid;
    if (pgid === undefined) {
      child.once('error', (e) => resolve({ code: 127, output: e.message }));
      return;
    }
    group.pgid = pgid;
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d: Buffer) => (output += d.toString()));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(pgid);
    }, timeoutMs);
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      killGroup(pgid); // ce que la commande a laissé en arrière-plan ne survit pas à elle
      group.pgid = undefined;
      if (!timedOut && plafondAtteint(unite, { status: code, signal })) return resolve(auPlafond(cmd, output, code, mem));
      resolve({ code: timedOut ? 124 : (code ?? 1), output: timedOut ? `${output}\ndélai dépassé (${Math.round(timeoutMs / 60_000)} min)` : output });
    });
  });
}

export interface GateCtx {
  /** Racine du dépôt vivant : ses dépendances non suivies (node_modules, .venv) sont copiées dans le worktree (`copyDeps`). */
  repo: string;
  sha: string;
  config: PorteConfig;
  /** Clé `verify:` de cadence.yaml (L389) : où jouer la porte (défaut : `{}`, au mieux selon l'état de l'arbre principal). */
  verify?: VerifyConfig;
  out: (line: string) => void;
  /** Délai de chaque commande (défaut : 30 min). */
  timeoutMs?: number;
  /** Environnement des commandes et réglages lus pour la part de la machine (défaut : celui du processus). */
  env?: Record<string, string | undefined>;
  /** L'horloge qui date le verdict noté (défaut : l'heure du système). */
  now?: () => Date;
  /** Cœurs de la machine (défaut : ceux du système) ; sert au calcul de CADENCE_TEST_WORKERS. */
  cores?: number;
  /** L1056 : plafond mémoire de chaque commande locale (`run.memoryMax`, lu par la commande verify) ; absent ou null : aucun. */
  memoryMax?: string | null;
  /** L1056 (revue r2) : la sonde du systemd de l'utilisateur, pour les tests (défaut : essayée avec les options exactes du lancement). */
  memoryProbe?: Sonde;
  /** Charge de la machine, load average à 1 min (défaut : celle du système) ; sert au calcul de CADENCE_TEST_WORKERS d'une porte locale (L812). */
  load?: number;
}

/** Pourquoi l'arbre principal ne peut pas porter la porte au sha : non propre ou à un autre commit ; null s'il le peut. */
function mainTreeObstacle(repo: string, sha: string): string | null {
  try {
    const head = git(repo, 'rev-parse', 'HEAD');
    if (head !== sha) return `l'arbre principal est à ${head.slice(0, 7)}, pas au sha demandé`;
    // L722 : le dossier 2.0.4 écrit pendant une porte (13-11) ; ce qui n'est pas commité au départ est nommé (refus de verify.inPlace, ligne de la copie jetable).
    const dirty = uncommittedFiles(repo);
    if (dirty === null) throw new Error('git status a échoué');
    if (dirty.length) return `l'arbre principal a des modifications non commitées ou des fichiers non suivis (hors plan en attente) : ${namedFiles(dirty)}`;
    return null;
  } catch (e) {
    return `l'état de l'arbre principal est illisible (${gitFailure(e)})`;
  }
}

/** Les fichiers non commités de l'arbre principal (L722), dits quand la porte joue dans une copie pour une autre raison (verify.inPlace: false, vague vivante). */
function sayDirty(repo: string, short: string, out: (l: string) => void): void {
  const dirty = uncommittedFiles(repo);
  if (dirty?.length) out(`verify --gate ${short} : l'arbre principal a aussi des modifications non commitées (hors plan en attente) : ${namedFiles(dirty)} — la copie joue ${short} sans elles`);
}

/**
 * Ce qui a changé dans l'arbre principal depuis le début d'une porte en place (L393) : HEAD n'est plus au sha et/ou `git status --porcelain` n'est plus vide ; null si rien n'a bougé.
 * Relu à la fin de la porte, après toutes les étapes, y compris rouges.
 */
function mainTreeMoved(repo: string, sha: string): string | null {
  try {
    const head = git(repo, 'rev-parse', 'HEAD');
    const status = git(repo, 'status', '--porcelain');
    const changes: string[] = [];
    if (head !== sha) changes.push(`HEAD est passé de ${sha.slice(0, 7)} à ${head.slice(0, 7)}`);
    if (status) changes.push(`git status n'est plus vide (${status.split('\n').length} entrée(s))`);
    return changes.length ? changes.join(' ; ') : null;
  } catch (e) {
    return `l'état de l'arbre principal est illisible (${gitFailure(e)})`;
  }
}

/**
 * `cadence verify --gate` (L348) : la porte du projet (`porte.build`, puis `porte.test`, dans l'ordre de la vague : les tests lisent ce que le build produit)
 * rejouée au `sha` (L389) dans l'arbre principal quand il est propre et à ce sha (les outils qui refusent un `node_modules` venu d'un autre arbre y tournent chez eux) ;
 * sinon (arbre non propre ou à un autre commit, ou vague d'orchestration vivante sur le dépôt, L431) dans un worktree jetable, hors du dépôt, dont les dépendances non suivies sont copiées depuis le dépôt vivant (`porte.worktreeDeps`,
 * sinon les `node_modules` de tout niveau et le `.venv` ; les autres dossiers ignorés (données, `.env`) sont absents de la copie, L455 ; la copie est asynchrone pour que Ctrl-C la coupe). `verify.inPlace` impose l'un (`true`, refus si l'arbre n'est pas propre au sha) ou l'autre (`false`).
 * Une ligne `parité porte ↔ CI` (L499) vient d'abord quand la CI joue un test que la porte ne joue pas ; la première ligne qui suit dit où la porte a tourné ; en place, HEAD et `git status` sont relus après les étapes et, si l'arbre a bougé (HEAD avancé, status sale), la sortie dit ce qui a changé, que le verdict n'est pas celui du sha et sort en code 2, rouge ou vert ; la ligne « vert » / « rouge » n'est alors pas écrite. Les deux commandes sont rejouées même si la première est rouge : le compte rendu est entier.
 * Chaque commande reçoit `CADENCE_TEST_WORKERS` (L350, L387) : la valeur de l'environnement de l'appelant si c'est un entier positif, sinon cœurs ÷ plafond de sessions (`CADENCE_MAX_SESSIONS`, 2 par défaut) ramené aux cœurs que la charge laisse libres, un quart de cette part au moins (L812, scripts/workers-charge.mjs, dit en une ligne avant les étapes) ;
 * le délai de chaque commande (GATE_TIMEOUT_MS pour la part pleine) est allongé d'autant, quatre fois au plus (L812/t1) ;
 * sans elle le rejeu `--maxWorkers=$CADENCE_TEST_WORKERS` de `porte.testReplay` sortirait en erreur et ne prouverait rien.
 * La porte est toujours jouée : la reprise du verdict d'une vague au même sha (L397, L444, L450, L566) est retirée avec les vagues (L854).
 * Le verdict (0 ou 1, pas 2) est noté par sha dans l'état partagé du dépôt (`gate-verdict.ts`, L426) : le hook pre-push refuse un push dont le sha n'a pas de verdict vert.
 * Le worktree est retiré dans tous les cas. 0 vert, 1 rouge (avec les tests en échec), 2 rien à rejouer, worktree impossible ou environnement périmé (L764, rien joué).
 */
export async function verifyGate(ctx: GateCtx): Promise<number> {
  const code = await playGate(ctx);
  // Seuls 0 (vert) et 1 (rouge) sont des verdicts du sha ; 2 (rien à rejouer, verdict non probant) n'en est pas un. Le hook pre-push les lit (L426).
  if (code === 0 || code === 1) {
    try {
      recordVerdict(ctx.repo, ctx.sha, code, (ctx.now ?? (() => new Date()))());
    } catch (e) {
      // Un verdict qu'on ne peut pas noter ne change jamais le code de la porte : le push sera refusé faute de verdict, et la sortie dit pourquoi.
      ctx.out(`verify --gate ${ctx.sha.slice(0, 7)} : verdict non noté (${(e as Error).message}) — le hook pre-push refusera ce sha tant qu'il n'a pas de verdict`);
    }
  }
  return code;
}

/**
 * `cmd` est le libellé de l'étape ; `gate` ce qui est joué : pour des parties (L512), chacune dans son dossier.
 * Les étapes et leur ordre viennent de scripts/etapes-porte.mjs, la même lecture que la porte de `cadence run` (L786, revue r1 M1).
 */
function gateSteps(config: PorteConfig): Step[] {
  return (lireEtapes(config).etapes ?? []).map((e) => ({ name: e.nom, cmd: e.nom === 'tests' ? gateLabel(e.porte) : (e.porte as string), gate: e.porte }));
}

/** Ce qui tient le dépôt (une tâche locale du lead, une vague d'avant 3.0.0 encore vivante), null sinon ou si le verrou est illisible. */
function repoHolderOf(repo: string): string | null {
  try {
    return activeLock(join(sharedStateDir(repo), REPO_LOCK))?.wave ?? null;
  } catch {
    return null; // verrou illisible : comme si rien ne tenait le dépôt
  }
}

/** Les dépendances non suivies copiées dans la copie jetable : `porte.worktreeDeps` (celles absentes de l'arbre principal sont dites), sinon les node_modules et le .venv. */
async function copyGateDeps(repo: string, dir: string, config: PorteConfig): Promise<{ copied: string[]; missing: string[] }> {
  if (!config.worktreeDeps) {
    // Seules les dépendances sont copiées ; les autres dossiers ignorés (données, .env) ne sont ni copiés ni reliés (L455) : un lien rendrait à un test qui compare des chemins par realpath l'arbre principal.
    return { copied: await copyDeps(repo, dir, ignoredDeps(repo).filter(isCopiedDep)), missing: [] };
  }
  const present = config.worktreeDeps.filter((n) => existsSync(join(repo, n)));
  return { copied: await copyDeps(repo, dir, present), missing: config.worktreeDeps.filter((n) => !present.includes(n)) };
}

/**
 * L812 : l'environnement d'une porte locale, CADENCE_TEST_WORKERS compris : la part de la machine (cœurs ÷ plafond de sessions, L350) réduite aux cœurs que la
 * charge laisse libres, la valeur de l'appelant l'emporte. `ready(cwd, from)` : faux si l'environnement du dossier est périmé (L764, dit par `stale`), sinon
 * la ligne des workers est dite, juste avant les étapes. Une porte sur l'hôte calcule la sienne (R13).
 */
function localGate(ctx: GateCtx, base: Record<string, string | undefined>, short: string): { env: Record<string, string | undefined>; timeoutMs: number; ready: (cwd: string, from?: string) => boolean; mem: Memoire } {
  const workers = workersSelonCharge({ env: { ...base, CADENCE_MAX_SESSIONS: String(configuredCap(base)) }, coeurs: ctx.cores ?? availableParallelism(), charge: ctx.load ?? loadavg()[0] });
  const env = { ...base, [TEST_WORKERS_ENV]: String(workers.workers) };
  // L812/t1 : moins de workers, plus de temps ; GATE_TIMEOUT_MS vaut pour la part pleine (un délai passé par l'appelant reste le sien)
  const timeoutMs = ctx.timeoutMs ?? delaiSelonWorkers(GATE_TIMEOUT_MS, workers);
  const ready = (cwd: string, from?: string): boolean => {
    if (stale(cwd, short, env, ctx.out, from)) return false;
    ctx.out(ligneWorkers(`verify --gate ${short}`, workers, timeoutMs));
    const repli = ligneRepli(`verify --gate ${short}`, ctx.memoryMax ?? null, { sonde: ctx.memoryProbe }); // L1056 : sans systemd utilisateur, dit une fois
    if (repli) ctx.out(repli);
    return true;
  };
  return { env, timeoutMs, ready, mem: { max: ctx.memoryMax ?? null, out: ctx.out, sonde: ctx.memoryProbe } };
}

async function playGate(ctx: GateCtx): Promise<number> {
  const { repo, sha, config, out } = ctx;
  const allSteps = gateSteps(config);
  const short = sha.slice(0, 7);
  const base = ctx.env ?? process.env;
  const { env, timeoutMs, ready, mem } = localGate(ctx, base, short);
  if (allSteps.length === 0) {
    out('verify --gate : ni porte.test ni porte.build déclarés dans cadence.yaml — rien à rejouer');
    return 2;
  }
  // L499 : ce que la CI joue et que la porte ne joue pas, dit avant le verdict.
  reportCiParity(repo, out);
  const obstacle = mainTreeObstacle(repo, sha);
  const mode = ctx.verify?.inPlace;
  const remote = await tryRemote(ctx, short, (exec, emit) => runSteps(allSteps, exec, emit, config, short));
  if (remote !== null) return remote;
  if (mode === true && obstacle) {
    out(`verify --gate : verify.inPlace demande l'arbre principal, mais ${obstacle} — rien n'est joué`);
    return 2;
  }
  // Un dépôt tenu (tâche locale du lead) voit HEAD et le plan bouger : l'arbre principal n'est pas un lieu stable, la porte joue dans une copie (L431) ; `verify.inPlace: true` reste obéi.
  const holder = repoHolderOf(repo);
  const inPlace = mode === true || (mode === undefined && obstacle === null && holder === null);
  if (inPlace) {
    out(`verify --gate ${short} : porte jouée dans l'arbre principal ${repo} (propre, au sha)`);
    if (!ready(repo)) return 2;
    const group: { pgid?: number } = {};
    // L695 : un commit du lead sur la branche pendant la porte la rendrait non probante (06-11, porte de release) : le pre-commit le refuse tant qu'elle tourne.
    const unhold = holdRepo(repo, 'porte', `cadence verify --gate ${short}`);
    const forget = onTermination(() => {
      unhold();
      if (group.pgid !== undefined) killGroup(group.pgid);
    });
    try {
      const { code, summary } = await runSteps(allSteps, (cmd) => sh(cmd, repo, { timeoutMs, group, env, mem }), ctx.out, config, short);
      // Une vague intègre ses lots par fast-forward dans cet arbre et y commite son plan : s'il a bougé pendant la porte, les commandes ont lu un mélange de commits.
      const moved = mainTreeMoved(repo, sha);
      if (moved === null) {
        out(summary);
        return code;
      }
      out(`verify --gate ${short} : verdict non probant — ${moved} pendant la porte (un lot a pu être intégré ou le plan commité pendant qu'elle tournait, ou une commande a écrit hors des dossiers ignorés) ; les ✓/✗ ci-dessus ne sont pas ceux de ${short} ; la rejouer`);
      return 2;
    } finally {
      unhold();
      forget();
    }
  }
  const dir = mkdtempSync(join(tmpdir(), 'cadence-verify-'));
  const group: { pgid?: number } = {};
  const cleanup = (): void => {
    if (group.pgid !== undefined) killGroup(group.pgid);
    try {
      git(repo, 'worktree', 'remove', '--force', dir);
    } catch {
      rmSync(dir, { recursive: true, force: true });
    }
    try {
      git(repo, 'worktree', 'prune');
    } catch {
      // rien à élaguer
    }
  };
  // Ctrl-C, SIGTERM ou raccrochage reçu par cadence : la commande est tuée et le worktree retiré avant de mourir du signal.
  const forget = onTermination(cleanup);
  try {
    try {
      git(repo, 'worktree', 'add', '--detach', '-f', dir, sha);
    } catch (e) {
      out(`verify --gate : worktree de ${short} impossible — ${gitFailure(e)}`);
      return 2;
    }
    const { copied, missing } = await copyGateDeps(repo, dir, config);
    const why = mode === false ? 'verify.inPlace: false' : (obstacle ?? `le dépôt est tenu (${holder}) : HEAD et le plan y bougent`);
    out(`verify --gate ${short} : porte jouée dans une copie jetable ${dir} (${why}) ; dépendances copiées : ${copied.length ? copied.join(', ') : 'aucune'}`);
    // L722 : sans verify.inPlace: false ni vague vivante, `why` les nomme déjà ; sinon la ligne qui suit.
    if (why !== obstacle) sayDirty(repo, short, out);
    if (!ready(dir, repo)) return 2;
    if (missing.length) out(`dépendances déclarées absentes de l'arbre principal, non copiées : ${missing.join(', ')}`);
    const done = await runSteps(allSteps, (cmd) => sh(cmd, dir, { timeoutMs, group, env, mem }), out, config, short);
    out(done.summary);
    return done.code;
  } finally {
    forget();
    cleanup();
  }
}

/**
 * Les étapes de la porte jouées par `exec` (une commande locale dans un dossier, ou sur l'hôte) ; le code de sortie (0 vert, 1 rouge) et la ligne de verdict, écrite par l'appelant une fois sûr qu'elle vaut pour le sha.
 * Les lignes passent par `out` ; `exec` qui rend `lost` (connexion perdue, R6) interrompt la porte par `ConnectionLost`.
 */
type Step = { name: string; cmd: string; gate: GateTest };

/** L1056 (revue r2, M2) : ce que la ligne d'une étape rouge ajoute quand une de ses commandes a été tuée au plafond mémoire : la commande d'origine
 * (`avant` : aucun rejeu n'a eu lieu), ou un rejeu (revue r3 : `apres` seul). */
function ditPlafond(avant: boolean, apres: boolean): string {
  if (avant) return ' — plafond mémoire atteint (L1056), rien n\'est rejoué ni excusé';
  return apres ? ' — plafond mémoire atteint pendant un rejeu (L1056), aucun rouge n\'est excusé' : '';
}

/** L1056 (revue r2, M2) : les commandes d'une étape (parties, rejeux) par `run`, en retenant si l'une a été tuée au plafond mémoire (`atteint`). */
function suiviPlafond(run: (cmd: string) => Promise<Ran & { plafond?: true }>): { exec: (cmd: string) => Promise<Ran>; atteint: () => boolean } {
  let atteint = false;
  const exec = async (cmd: string): Promise<Ran> => {
    const p = await run(cmd);
    if (p.plafond) atteint = true;
    return p;
  };
  return { exec, atteint: () => atteint };
}

/**
 * `porte.testReplay` comme la porte d'une vague (L354, L387) : un rouge nommé est rejoué seul avant d'être compté ; vert au rejeu, il est instable sous charge.
 * Un échec que la sortie ne rattache à aucun test, ou un fichier qui ne se charge pas, n'est jamais rejoué.
 * Porte en parties (L512) : une partie rouge sans test nommé, ou à échec sans nom, bloque tout rejeu (`gateUnnamed`) : l'instable d'une autre partie n'excuse jamais la porte.
 * L1056 (revue r2, M2) : une étape dont une commande a été tuée au plafond mémoire (`plafond`) n'est jamais rejouée : elle reste rouge.
 * Revue r3 : l'indicateur est relu après les rejeux (`runSteps`) ; un dépassement à n'importe quel rejeu laisse l'étape rouge, même si un rejeu suivant passe.
 */
function replayableStep(step: Step, config: PorteConfig, r: Awaited<ReturnType<typeof runGate>>, failed: { names: string[]; unloaded: string[] }, plafond: boolean): boolean {
  return !plafond && step.name === 'tests' && gateReplayable(step.gate, config.testReplay) && failed.names.length > 0 && failed.unloaded.length === 0 && !gateUnnamed(r);
}

/** Sous une étape rouge : les tests verts rejoués seuls (instables sous charge) ; L1056 (revue r3) : après un rejeu tué au plafond (`depasse`), ils n'excusent rien, dit. */
function direInstables(out: (line: string) => void, unstable: string[], depasse: boolean): void {
  if (!unstable.length) return;
  if (depasse) out('  le plafond mémoire a été atteint pendant un rejeu : ces verts rejoués seuls n\'excusent pas l\'étape');
  out(`  ${unstable.length} autre(s) test(s) rouge(s) sous charge, verts rejoués seuls (instables sous charge) :`);
  for (const n of unstable) out(`    - ${n}`);
}

async function runSteps(steps: Step[], run: (cmd: string) => Promise<Ran & { plafond?: true }>, out: (line: string) => void, config: PorteConfig, short: string): Promise<{ code: number; summary: string }> {
  let red = 0;
  for (const step of steps) {
    // L1056 (revue r2, M2) : une commande tuée au plafond mémoire sort rouge (`sh`, jamais 0) et l'étape n'est alors jamais rejouée ni excusée ; un rejeu tué au plafond reste rouge
    const { exec, atteint } = suiviPlafond(run);
    const r = await runGate(exec, step.gate);
    if (r.code === 0) {
      out(`✓ ${step.name} (${step.cmd})`);
      continue;
    }
    const tests = step.name === 'tests';
    const names = tests ? failedTests(r.output) : [];
    const unloaded = tests ? unloadedSuites(r.output) : [];
    const plafond = atteint(), replayable = replayableStep(step, config, r, { names, unloaded }, plafond);
    const replays: number[] = [];
    const { red: still, unstable } = replayable
      ? await replayGate(async (c) => {
          const p = await exec(c);
          replays.push(p.code);
          return p;
        }, config.testReplay, names, r)
      : { red: names, unstable: [] as string[] };
    // L1056 (revue r3) : relu APRÈS les rejeux — un rejeu tué au plafond puis un rejeu vert classait le test instable et la porte sortait verte
    const depasse = atteint();
    if (replayable && still.length === 0 && !depasse) {
      out(`✓ ${step.name} (${step.cmd}) — ${unstable.length} test(s) rouge(s) sous charge, verts rejoués seuls (instables sous charge) :`);
      for (const n of unstable) out(`  - ${n}`);
      continue;
    }
    red++;
    out(`✗ ${step.name} (${step.cmd}) — code ${r.code}${ditPlafond(plafond, depasse)}`);
    if (r.parts) out(`  parties rouges : ${r.parts.filter((p) => p.code !== 0).map((p) => `${p.part.dir} (code ${p.code})`).join(', ')}`);
    for (const n of still) out(`  - ${n}`);
    for (const n of unloaded) out(`  - ${n} (ne se charge pas)`);
    // Un rejeu a eu lieu : dire lequel, pour qu'un rejeu en échec pour une autre raison qu'un vrai rouge (commande cassée, aucun test exécuté) ne passe pas pour une confirmation du rouge.
    if (replays.length) out(`  rejeu seul (porte.testReplay) : ${replays.length} rejeu(x), dernier code ${replays[replays.length - 1]} — ${names.length - still.length} test(s) confirmé(s) vert(s) sur ${names.length} ; un rejeu en échec ou sans test exécuté ne prouve rien`);
    direInstables(out, unstable, depasse);
    if (still.length + unloaded.length === 0 || hasUnnamedFailure(r.output, true)) {
      if (still.length + unloaded.length) out('  (au moins un échec que la sortie ne rattache à aucun test)');
      if (r.output.trim()) for (const l of r.output.trimEnd().split('\n').slice(-TAIL_LINES)) out(`  | ${l}`);
    }
  }
  return { code: red === 0 ? 0 : 1, summary: red === 0 ? `verify --gate ${short} : vert` : `verify --gate ${short} : rouge (${red} étape${red > 1 ? 's' : ''} sur ${steps.length})` };
}
