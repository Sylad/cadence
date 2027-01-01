import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PorteConfig } from '../porte/porte-config.js';
import type { VerifyConfig } from './verify-config.js';
import { recordVerdict } from '../porte/gate-verdict.js';
import { onTermination } from '../proc.js';
import { sharedStateDir } from '../session/state.js';
import { namedFiles, uncommittedFiles } from '../repo/repo-held.js';
import { holdInPlaceGate } from '../repo/integration-moteur.js';
import { activeLock, releaseLock, REPO_LOCK, takeLock } from '../porte/lock.js';
import { failedTests, unloadedSuites } from '../porte/baseline.js';
import { shellArg, TEST_WORKERS_ENV } from '../porte/workers.js';
import { delaiSelonWorkers, ligneWorkers, coeursPosesOuLus, workersSelonCharge } from '../../scripts/workers-charge.mjs'; // les workers d'une porte locale selon la charge de la machine
import { configuredCap } from '../registre/status.js';
import { cadenceHome } from '../registre/registry.js';
import { etapePublication } from '../repo/tenue.js';
import { gateCoupee, gateLabel, gateReplayable, gateUnnamed, replayGate, runGate, type GateTest } from '../porte/gate-parts.js';
import { git, gitFailure } from '../porte/worktree.js';
import { signalDit } from '../../scripts/signal-porte.mjs';
import { copyGateDeps } from './verify-gate-copie.js';
import { avantLaPorte } from './verify-gate-avant.js';
import { sansSuiteDejaVerte } from './suite-verdict.js';
import { sansSuiteVerteSurGitHub } from '../release/release-ci-preuve.js';
import type { GardeCI } from '../release/release-ci-main.js';
import { watchGateTree } from './verify-gate-sentinelle.js';
import type { MachineDePorte } from '../lead/lancement.js';
import { tryRemote } from './verify-gate-remote.js';
import { GATE_TIMEOUT_MS, type Ran } from '../porte/remote-gate.js';
import { ignorerPerime, lignesPerime, remettreANiveau } from '../../scripts/environnement-porte.mjs';
import { codeDeSortieJuge, ligneSansOutil, preparerCopie, type Preparation } from '../../scripts/preparation-copie.mjs'; // L1377 : porte.gate.install dans la copie jetable
import { envSansAgent } from '../../scripts/rouges-porte.mjs';
import { referenceParDefaut } from '../../scripts/verrou-lot.mjs'; // L963 : la référence des verrous changés par le lot
import { lignePlafondAtteint, ligneRepli, plafondAtteint, sousPlafond, type Sonde } from '../../scripts/plafond-memoire.mjs'; // run.memoryMax, chaque commande dans un scope systemd plafonné
import { suivreHorloge, type SuiviHorloge, type VeilleHorloge } from '../../scripts/horloge-machine.mjs'; // L1127 : une horloge qui saute, dite avant les tests et à côté d'un rouge
import { lireEtapes } from '../../scripts/etapes-porte.mjs'; // mêmes étapes que la porte de cadence run
import { detailDe, direSortie, ligneCopie, ligneGarderSansEffet, retirerDetails, type Detail } from './verify-gate-detail.js'; // L1209 : sortie entière, --garder
import { chronometrer, lignesDelai, type Temps } from './verify-gate-delai.js'; // L1331 : une étape verte près de son délai

/** Lignes de la fin de la sortie montrées quand aucun test n'est identifiable dans une sortie rouge. */

/**
 * L'environnement où la porte va jouer (`dir`), lu avant de la jouer : node_modules en retard sur package-lock.json,
 * Node du PATH hors de .nvmrc ou engines.node. node_modules en retard : `npm ci` est joué dans le dossier (la copie
 * jetable quand la porte y joue), la sortie le dit avec son temps, puis la porte joue. Encore périmé (npm ci en échec,
 * dit avec sa cause ; Node hors des versions demandées), la porte n'est pas jouée (code 2, pas un verdict) et la sortie
 * dit la remise à niveau ; `CADENCE_PORTE_ENV=jouer` la joue quand même, avec ces lignes. Rend true quand la porte ne
 * doit pas jouer. `repo` : l'arbre principal quand `dir` est une copie jetable (retirée à la fin) : les remises à
 * niveau le nomment ou disent qu'aucune n'est possible quand son package-lock.json n'est pas celui du sha.
 */
function stale(dir: string, short: string, env: Record<string, string | undefined>, out: (line: string) => void, repo = dir): boolean {
  // Un node_modules en retard sur son package-lock.json est remis à niveau ici (npm ci du dossier, dans `dir`) ; seul un échec de npm ci est rendu.
  // L963 : un package-lock.json changé contre origin/main (ou main) fait jouer npm ci, la porte joue sur les node_modules de ce verrou comme la CI
  const problems = remettreANiveau({ qui: `verify --gate ${short}`, racine: dir, env, arbre: repo, out, reference: referenceParDefaut(dir) }).problemes;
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

/** Le plafond mémoire des commandes (`run.memoryMax`, null : aucun) et où dire qu'une commande l'a atteint. */
interface Memoire { max: string | null; out: (line: string) => void; sonde?: Sonde }

/** Ce que rend une commande tuée au plafond mémoire : la ligne qui le dit est aussi écrite, la porte le dit même sans test nommé ;
 * jamais un code 0 (un lanceur qui survit à son worker tué peut sortir en 0 avant que systemd n'arrête le scope). */
function auPlafond(cmd: string, output: string, code: number | null, mem: Memoire): Ran & { plafond: true } {
  mem.out(`verify --gate : ${lignePlafondAtteint(`« ${cmd} »`, mem.max ?? '')}`);
  return { code: code || 137, output: `${output}\n${lignePlafondAtteint('la commande', mem.max ?? '')}`, plafond: true };
}

/**
 * Une commande `sh -c` dans `cwd`, sortie standard et d'erreur réunies ; au délai, tout son groupe de processus est tué.
 * `group` reçoit le groupe en cours : le nettoyage d'un signal reçu par cadence le tue avant de retirer le worktree.
 * Sous le plafond `mem.max`, la commande joue dans un scope systemd (systemd-run, MemoryMax, sans swap) ; tuée au plafond, la sortie le dit.
 */
function sh(
  cmd: string, cwd: string, o: { timeoutMs: number; group: { pgid?: number }; env: Record<string, string | undefined>; mem: Memoire },
): Promise<Ran & { plafond?: true }> {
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
  /** Clé `verify:` de cadence.yaml : où jouer la porte (défaut : `{}`, au mieux selon l'état de l'arbre principal). */
  verify?: VerifyConfig;
  out: (line: string) => void;
  /** Délai de chaque commande (défaut : 30 min). */
  timeoutMs?: number;
  /** Environnement des commandes et réglages lus pour la part de la machine (défaut : celui du processus). */
  env?: Record<string, string | undefined>;
  /** L'horloge qui date le verdict noté (défaut : l'heure du système). */
  now?: () => Date;
  /** Cœurs du run (défaut : ceux du système, ramenés au quota du cgroup) ; sert au calcul de CADENCE_TEST_WORKERS. */
  cores?: number;
  /**
   * L1213 : cœurs de toute la machine, à qui se compare la charge quand ils dépassent `cores` (un quota CPU). Défaut : ceux du système quand `cores`
   * est lu aussi ; avec `cores` posé seul, aucun quota.
   */
  machineCores?: number;
  /** Plafond mémoire de chaque commande locale (`run.memoryMax`, lu par la commande verify) ; absent ou null : aucun. */
  memoryMax?: string | null;
  /** La sonde du systemd de l'utilisateur, pour les tests (défaut : essayée avec les options exactes du lancement). */
  memoryProbe?: Sonde;
  /** L1030 : la machine de la porte selon la clé `lancement:` (défaut : les sondes de cette clé, lancées seulement si une machine déclare `porte`). */
  machineDePorte?: (start: string, env: NodeJS.ProcessEnv) => MachineDePorte | null;
  /** Charge de la machine, load average à 1 min (défaut : celle du système) ; sert au calcul de CADENCE_TEST_WORKERS d'une porte locale. */
  load?: number;
  /** L1127 : la veille de l'horloge d'une porte locale, pour les tests (défaut : celle de cette machine). */
  horloge?: () => VeilleHorloge;
  /** L1331 : l'horloge monotone (ms) qui mesure chaque commande, pour les tests (défaut : `performance.now`). */
  chrono?: () => number;
  /** L1354 : `gh` et le plan, pour lire la CI du commit de version ; absente (tests) : aucune preuve cherchée sur GitHub, la suite est jouée. */
  ci?: GardeCI;
  /** L1354, posée par la porte elle-même : la raison pour laquelle la preuve qui remplace la suite ne vaut plus, null si elle tient. */
  relire?: () => string | null;
  /** L1209 (`--garder`) : au rouge, la copie jetable locale est gardée et son chemin dit, au lieu d'être retirée. */
  garder?: boolean;
}

/** Pourquoi l'arbre principal ne peut pas porter la porte au sha : non propre ou à un autre commit ; null s'il le peut. */
function mainTreeObstacle(repo: string, sha: string): string | null {
  try {
    const head = git(repo, 'rev-parse', 'HEAD');
    if (head !== sha) return `l'arbre principal est à ${head.slice(0, 7)}, pas au sha demandé`;
    // Ce qui n'est pas commité au départ est nommé (refus de verify.inPlace, ligne de la copie jetable) : un dossier écrit pendant une porte se voit ainsi.
    const dirty = uncommittedFiles(repo);
    if (dirty === null) throw new Error('git status a échoué');
    if (dirty.length) return `l'arbre principal a des modifications non commitées ou des fichiers non suivis (hors plan en attente) : ${namedFiles(dirty)}`;
    return null;
  } catch (e) {
    return `l'état de l'arbre principal est illisible (${gitFailure(e)})`;
  }
}

/** Les fichiers non commités de l'arbre principal, dits quand la porte joue dans une copie pour une autre raison (verify.inPlace: false, dépôt tenu). */
function sayDirty(repo: string, short: string, out: (l: string) => void): void {
  const dirty = uncommittedFiles(repo);
  if (dirty?.length) out(`verify --gate ${short} : l'arbre principal a aussi des modifications non commitées (hors plan en attente) : ${namedFiles(dirty)} — la copie joue ${short} sans elles`);
}

/**
 * Ce qui a changé dans l'arbre principal depuis le début d'une porte en place : HEAD n'est
 * plus au sha et/ou `git status --porcelain` n'est plus vide ; null si rien n'a bougé.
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
 * `cadence verify --gate` : la porte du projet (`porte.build`, puis `porte.test`, dans cet ordre : les tests lisent ce que le build produit)
 * rejouée au `sha` dans un worktree jetable, hors du dépôt, même quand l'arbre principal est propre et à ce sha (L1008 : un commit de plan,
 * un cherry-pick ou un raf du lead pendant la porte ne la rend plus « non probante » ; la ligne dit pourquoi la copie : arbre non propre ou à un
 * autre commit, dépôt tenu, ou arbre propre qui peut bouger),
 * dont les dépendances non suivies sont copiées depuis le dépôt vivant (`porte.worktreeDeps`, sinon les `node_modules` de tout niveau et le `.venv` ;
 * les autres dossiers ignorés (données, `.env`) sont absents de la copie, sauf ceux que nomme `porte.worktreeFiles`, copiés ;
 * la copie est asynchrone pour que Ctrl-C la coupe).
 * `verify.inPlace: true` la joue dans l'arbre principal (refus s'il n'est pas propre au sha ; les outils qui refusent un `node_modules` venu d'un
 * autre arbre y tournent chez eux) ; `false` dit la copie, comme l'absence.
 * Une ligne `parité porte ↔ CI` vient d'abord quand la CI joue un test que la porte ne joue pas ; la première ligne qui suit dit où la porte a tourné.
 * En place (`inPlace: true`), HEAD et `git status` sont relus après les étapes, et pendant (L1062, verify-gate-sentinelle.ts : une écriture
 * rendue avant la fin compte) ; si l'arbre a bougé (HEAD avancé, status sale), la sortie dit ce qui a changé,
 * que le verdict n'est pas celui du sha, et sort en code 2, rouge ou vert ; la ligne « vert » / « rouge » n'est alors pas écrite.
 * Les deux commandes sont rejouées même si la première est rouge : le compte rendu est entier.
 * Chaque commande reçoit `CADENCE_TEST_WORKERS` : la valeur de l'environnement de l'appelant si c'est un entier positif, sinon cœurs ÷ plafond de sessions
 * (`CADENCE_MAX_SESSIONS`, 2 par défaut) ramené aux cœurs que la charge laisse libres, un quart de cette part au moins
 * (scripts/workers-charge.mjs, dit en une ligne avant les étapes) ;
 * le délai de chaque commande (GATE_TIMEOUT_MS pour la part pleine) est allongé d'autant, quatre fois au plus ;
 * sans elle le rejeu `--maxWorkers=$CADENCE_TEST_WORKERS` de `porte.testReplay` sortirait en erreur et ne prouverait rien.
 * La porte est toujours jouée, jamais reprise d'un verdict au même sha ; seule sa suite est sautée quand le clone neuf de `cadence release` l'a jouée,
 * verte, sur le même contenu (L1305, src/verify/suite-verdict.ts), ou, pour le commit de version, quand la CI de la branche l'a jouée verte sur ce
 * code (L1354, src/release/release-ci-preuve.ts).
 * Une seule porte locale à la fois par dépôt (L934, verrou `GATE_LOCK` de l'état commun aux worktrees) : une seconde, lancée pendant qu'une première
 * tourne, est refusée en code 2 sans rien jouer ni noter, et la sortie nomme celle qui tourne. Les portes jouées sur l'hôte (`gate.host`) n'en prennent pas.
 * Le verdict (0 ou 1, pas 2) est noté par sha dans l'état partagé du dépôt
 * (`gate-verdict.ts`) : le hook pre-push refuse un push dont le sha n'a pas de verdict vert.
 * L990 : avant toute étape, une acceptation scellée par la session qui code dans les commits que le push enverrait
 * (`verify-gate-avant.ts`) la rend rouge (code 1, noté), sans rien jouer.
 * L1331 : avant le verdict, une ligne par étape verte dont une commande a pris plus de 70 % de son délai (verify-gate-delai.ts) ; le code n'en dépend pas.
 * L1377 : `porte.gate.install` déclarée est jouée d'abord dans la copie jetable (jamais en place), sur une copie à part des dépendances quand elles sont les mêmes ; une porte dont tous les rouges sortent alors en code 127
 * (outil introuvable) n'a rien jugé : code 2, aucun verdict.
 * Le worktree est retiré dans tous les cas. 0 vert, 1 rouge (avec les tests en
 * échec), 2 rien à rejouer, worktree impossible ou environnement périmé (rien joué).
 */
export async function verifyGate(ctx: GateCtx): Promise<number> {
  const short = ctx.sha.slice(0, 7);
  marquerEtape(ctx, `porte ${short}`);
  const code = await playGate(ctx);
  marquerEtape(ctx, code === 0 ? `porte ${short} verte, évals puis push` : code === 1 ? `porte ${short} rouge` : `porte ${short} non jouée ou non probante`);
  // Seuls 0 (vert) et 1 (rouge) sont des verdicts du sha ; 2 (rien à rejouer, verdict non probant) n'en est pas un. Le hook pre-push les lit.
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

/** L956 : la porte d'une publication ouverte (src/repo/tenue.ts) en avance l'étape ; une marque illisible ne change jamais la porte. */
function marquerEtape(ctx: GateCtx, etape: string): void {
  try {
    etapePublication(cadenceHome(ctx.env ?? process.env), ctx.repo, etape, (ctx.now ?? (() => new Date()))());
  } catch {
    // le tour et la bande gardent l'étape d'avant
  }
}

/**
 * `cmd` est le libellé de l'étape ; `gate` ce qui est joué : pour des parties, chacune dans son dossier.
 * Les étapes et leur ordre viennent de scripts/etapes-porte.mjs, la même lecture que la porte de `cadence run`.
 */
function gateSteps(config: PorteConfig): Step[] {
  return (lireEtapes(config).etapes ?? []).map((e) => ({ name: e.nom, cmd: e.nom === 'tests' ? gateLabel(e.porte) : (e.porte as string), gate: e.porte }));
}

/**
 * Pourquoi la porte joue dans la copie jetable, dit sur sa première ligne : `verify.inPlace: false`, l'obstacle de l'arbre principal, le dépôt tenu,
 * sinon (arbre propre au sha, L1008) que l'arbre principal peut bouger pendant la porte sans toucher à la copie.
 */
function copyReason(repo: string, mode: boolean | undefined, obstacle: string | null): string {
  if (mode === false) return 'verify.inPlace: false';
  if (obstacle) return obstacle;
  const holder = repoHolderOf(repo);
  if (holder !== null) return `le dépôt est tenu (${holder}) : HEAD et le plan y bougent`;
  return "l'arbre principal est propre au sha, mais un commit de plan, un cherry-pick ou un raf peut y arriver pendant la porte : la copie n'en voit rien";
}

/** Ce qui tient le dépôt (une tâche locale du lead, ou un porteur d'avant 3.0.0 encore vivant), null sinon ou si le verrou est illisible. */
function repoHolderOf(repo: string): string | null {
  try {
    return activeLock(join(sharedStateDir(repo), REPO_LOCK))?.wave ?? null;
  } catch {
    return null; // verrou illisible : comme si rien ne tenait le dépôt
  }
}

/**
 * L'environnement d'une porte locale, CADENCE_TEST_WORKERS compris : la part de la machine (cœurs ÷ plafond de sessions) réduite aux cœurs que la
 * charge laisse libres, la valeur de l'appelant l'emporte. `ready(cwd, from)` : faux si l'environnement du dossier est périmé (dit par `stale`), sinon
 * la ligne des workers est dite, juste avant les étapes. Une porte sur l'hôte calcule la sienne (R13).
 */
function localGate(
  ctx: GateCtx, base: Record<string, string | undefined>, short: string,
): { env: Record<string, string | undefined>; timeoutMs: number; ready: (cwd: string, from?: string) => boolean; mem: Memoire } {
  const workers = workersSelonCharge({ ...coeursPosesOuLus({ coeurs: ctx.cores, charge: ctx.load, coeursMachine: ctx.machineCores }), // L1213 : quota CPU
    env: { ...base, CADENCE_MAX_SESSIONS: String(configuredCap(base)) } }); // cœurs du run (cgroup, affinité) et de la machine, à qui se compare la charge
  // L1002 : sans les variables d'agent, la porte et ses rejeux écrivent la sortie d'une CI ; sous le reporter « agent » de vitest ≥ 4.1, un fichier rejoué
  // vert n'est pas nommé et replayRanFile ne prouverait jamais le vert
  const env = { ...envSansAgent(base), [TEST_WORKERS_ENV]: String(workers.workers) };
  // Moins de workers, plus de temps ; GATE_TIMEOUT_MS vaut pour la part pleine (un délai passé par l'appelant reste le sien)
  const timeoutMs = ctx.timeoutMs ?? delaiSelonWorkers(GATE_TIMEOUT_MS, workers);
  const ready = (cwd: string, from?: string): boolean => {
    if (stale(cwd, short, env, ctx.out, from)) return false;
    ctx.out(ligneWorkers(`verify --gate ${short}`, workers, timeoutMs));
    const repli = ligneRepli(`verify --gate ${short}`, ctx.memoryMax ?? null, { sonde: ctx.memoryProbe }); // sans systemd utilisateur, dit une fois
    if (repli) ctx.out(repli);
    return true;
  };
  return { env, timeoutMs, ready, mem: { max: ctx.memoryMax ?? null, out: ctx.out, sonde: ctx.memoryProbe } };
}

/** Le verrou des portes d'un dépôt (L934), dans l'état commun aux worktrees : une seule `verify --gate` locale à la fois par dépôt. */
export const GATE_LOCK = 'verify-gate.lock';

/**
 * Pose le verrou des portes du dépôt (L934) ; rend la fonction qui le retire, ou null quand une autre porte tourne déjà sur ce dépôt (la sortie le
 * dit : son sha, son pid, son heure de départ). Deux portes en même temps sur le même dépôt se disputent la machine (la première finit en dépassement,
 * code 124, et rend un rouge à tort) : la seconde est refusée sans rien jouer ni noter (code 2). Le verrou d'un processus mort est repris.
 */
function takeGateLock(ctx: GateCtx): (() => void) | null {
  const short = ctx.sha.slice(0, 7);
  const file = join(sharedStateDir(ctx.repo), GATE_LOCK);
  const taken = takeLock(file, { pid: process.pid, wave: `verify --gate ${short}`, started: (ctx.now ?? (() => new Date()))().toISOString() });
  if (!taken.ok) {
    const h = taken.held;
    ctx.out(`verify --gate ${short} : refusée, rien n'est joué — une porte tourne déjà sur ce dépôt (${h.wave}, pid ${h.pid}, depuis ${h.started}) ;`
      + ' deux portes en même temps se disputent la machine et la première peut finir en dépassement : attendre la fin de celle-ci et lire son code, ne pas en relancer une');
    return null;
  }
  const release = (): void => releaseLock(file, process.pid);
  const forget = onTermination(release);
  return () => {
    forget();
    release();
  };
}

async function playGate(ctx: GateCtx): Promise<number> {
  const allSteps = gateSteps(ctx.config);
  // Rien à rejouer, la parité porte ↔ CI, une acceptation scellée par la session qui code (L990) : dits avant de jouer.
  const avant = avantLaPorte({ repo: ctx.repo, sha: ctx.sha, config: ctx.config, steps: allSteps.length, out: ctx.out });
  if (avant !== null) return avant;
  // L1354 : pour le commit de version, la suite que GitHub a jouée verte sur ce code n'est pas rejouée ; la preuve est relue avant que le vert soit noté
  const { etapes, relire } = sansSuiteVerteSurGitHub(ctx, sansSuiteDejaVerte(ctx.repo, ctx.sha, allSteps, ctx.out));
  return playSteps({ ...ctx, relire }, etapes, ctx.config, true);
}

/**
 * Les étapes jouées sur l'hôte (`gate.host`, ou la machine que retient `lancement:`, L1030), sinon sur cette machine ; `verrou` : une porte locale
 * à la fois par dépôt (L934) ; les portes sur un hôte jouent en parallèle par conception (L403 R17, L515).
 */
async function playSteps(ctx: GateCtx, allSteps: Step[], config: PorteConfig, verrou: boolean): Promise<number> {
  const { repo, sha } = ctx;
  const short = sha.slice(0, 7);
  const { env, timeoutMs, ready, mem } = localGate(ctx, ctx.env ?? process.env, short);
  const obstacle = mainTreeObstacle(repo, sha);
  const mode = ctx.verify?.inPlace;
  // Les fichiers détail d'une tentative sur l'hôte perdue en route sont retirés : ses lignes, qui les nommaient, ne sont jamais écrites.
  const ecrits: string[] = [];
  const remote = await tryRemote(ctx, short, async (exec, emit, horloge) => {
    const done = await runSteps(allSteps, exec, emit, config, { short, horloge, detail: detailDe(ctx, short, ecrits), relire: ctx.relire });
    // Émise avec les lignes des étapes, avant le verdict de l'hôte, qui reste la dernière ligne ; le fichier détail n'est cité que s'il a été écrit.
    if (done.code === 1 && ctx.garder) emit(ligneGarderSansEffet(short, 'hote', ecrits.length > 0));
    return done;
  });
  if (remote !== null) return remote;
  retirerDetails(ecrits);
  const release = verrou ? takeGateLock(ctx) : () => {};
  if (!release) return 2;
  const horloge = suivreHorloge(`verify --gate ${short}`, ctx.horloge?.()); // dès la copie et le build : un saut peut être vu avant les tests
  try {
    return await playLocal({ ...ctx, config }, { allSteps, short, env, timeoutMs, ready, mem, obstacle, mode, horloge });
  } finally {
    horloge.fin();
    release();
  }
}

/**
 * `cadence verify --gate --sha <sha> --tests a,b` (L1030) : les tests ciblés d'une revue, joués là où la porte joue (`gate.host`, la machine que
 * retient `lancement:`, sinon une copie jetable de cette machine) au sha, par `porte.testReplay` où `{files}` devient les fichiers donnés. Ni build,
 * ni rejeu des rouges, ni verdict noté : ce n'est pas la porte du sha, le hook pre-push n'en lit rien. 0 vert, 1 rouge, 2 rien joué (pas de
 * `testReplay`, liste vide ou chemin refusé).
 */
export async function verifyTests(ctx: GateCtx, files: string[]): Promise<number> {
  const short = ctx.sha.slice(0, 7);
  const replay = ctx.config.testReplay;
  if (!replay) {
    ctx.out(`verify --gate ${short} --tests : porte.testReplay absent de cadence.yaml (commande à {files}) — rien n'est joué`);
    return 2;
  }
  const refuse = files.find((f) => !f || f.startsWith('/') || f.startsWith('-') || f.split('/').includes('..'));
  if (!files.length || refuse !== undefined) {
    ctx.out(`verify --gate ${short} --tests : ${files.length ? `chemin refusé « ${refuse} » (relatif au dépôt, sans « .. »)` : 'aucun fichier'} — rien n'est joué`);
    return 2;
  }
  const cmd = replay.replaceAll('{files}', () => files.map(shellArg).join(' ')); // comme le rejeu seul des rouges (workers.ts)
  ctx.out(`verify --gate ${short} --tests : ${files.length} fichier(s) de test, porte.testReplay ; aucun verdict noté pour le sha`);
  // sans testReplay dans la config jouée : un rouge ciblé n'est pas rejoué seul, il est le résultat demandé
  return playSteps(ctx, [{ name: 'tests', cmd, gate: cmd }], { ...ctx.config, testReplay: undefined }, false);
}

/** La porte jouée dans l'arbre principal (`verify.inPlace: true`), relu après les étapes et pendant (sentinelle). */
async function playInPlace(ctx: GateCtx, o: Parameters<typeof playLocal>[1]): Promise<number> {
  const { repo, sha, config, out } = ctx;
  const { allSteps, short, env, timeoutMs, ready, mem, horloge } = o;
  // Un commit, un cherry-pick ou un merge du lead sur la branche pendant la porte la rendrait non probante : le pre-commit et le hook
  // reference-transaction (L1062, ref-guard.ts) les refusent tant qu'elle tourne ; le report du moteur, lui, la fait reculer (revue L1109) ;
  // dit « porte jouée dans l'arbre principal », ou pourquoi rien n'est joué ; dépendances pas prêtes (`ready`) : rien n'est joué, tenue rendue.
  const unhold = holdInPlaceGate(repo, short, out, ready);
  if (!unhold) return 2;
  const group: { pgid?: number } = {};
  // Une écriture rendue avant la fin (cherry-pick refusé puis git reset --merge, cherry-pick -n) : la relecture de fin ne la voit plus, la sentinelle si.
  const sentinel = watchGateTree(repo, sha);
  const forget = onTermination(() => {
    unhold();
    if (group.pgid !== undefined) killGroup(group.pgid);
  });
  try {
    const { code, summary } = await runSteps(
      allSteps, chronometrer((cmd) => sh(cmd, repo, { timeoutMs, group, env, mem }), timeoutMs, ctx.chrono), ctx.out, config, { short, horloge, detail: detailDe(ctx, short), relire: ctx.relire },
    );
    // Un autre processus peut avancer cet arbre ou y commiter le plan : s'il a bougé pendant la porte, les commandes ont lu un mélange de commits.
    const moved = mainTreeMoved(repo, sha) ?? sentinel.moved();
    if (moved === null) {
      if (code === 1 && ctx.garder) out(ligneGarderSansEffet(short, 'place'));
      out(summary);
      return code;
    }
    out(`verify --gate ${short} : verdict non probant — ${moved} pendant la porte (un lot a pu être intégré ou le plan commité pendant qu'elle tournait, ou une commande a écrit hors des dossiers ignorés) ; les ✓/✗ ci-dessus ne sont pas ceux de ${short} ; la rejouer`);
    return 2;
  } finally {
    sentinel.stop();
    unhold();
    forget();
  }
}

/** La porte jouée sur cette machine, en place ou dans une copie jetable, verrou des portes du dépôt tenu. */
async function playLocal(ctx: GateCtx, o: {
  allSteps: Step[]; short: string; env: Record<string, string | undefined>; timeoutMs: number; ready: (cwd: string, from?: string) => boolean;
  mem: Memoire; obstacle: string | null; mode: boolean | undefined; horloge: SuiviHorloge;
}): Promise<number> {
  const { repo, sha, config, out } = ctx;
  const { allSteps, short, env, timeoutMs, ready, mem, obstacle, mode, horloge } = o;
  if (mode === true && obstacle) {
    out(`verify --gate : verify.inPlace demande l'arbre principal, mais ${obstacle} — rien n'est joué`);
    return 2;
  }
  // L1008 : sans `verify.inPlace: true`, la porte joue toujours dans une copie jetable, même l'arbre principal propre au sha : un commit de plan,
  // un cherry-pick ou un raf du lead pendant qu'elle tourne n'y change rien, le verdict reste celui du sha (en place, il serait « non probant »).
  const inPlace = mode === true;
  if (inPlace) return playInPlace(ctx, o);
  const dir = mkdtempSync(join(tmpdir(), 'cadence-verify-'));
  const group: { pgid?: number } = {};
  let gardee = false; // L1209 : --garder au rouge, la copie reste (un signal reçu après l'avoir dit ne la retire plus)
  const cleanup = (): void => {
    if (group.pgid !== undefined) killGroup(group.pgid);
    if (gardee) return;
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
    const { copied, notes } = await copyGateDeps(repo, dir, config);
    const why = copyReason(repo, mode, obstacle);
    out(`verify --gate ${short} : porte jouée dans une copie jetable ${dir} (${why}) ; dépendances copiées : ${copied.length ? copied.join(', ') : 'aucune'}`);
    // Sans verify.inPlace: false ni dépôt tenu, `why` les nomme déjà ; sinon la ligne qui suit.
    if (why !== obstacle) sayDirty(repo, short, out);
    const lancer = (cmd: string): Promise<Ran & { plafond?: true }> => sh(cmd, dir, { timeoutMs, group, env, mem });
    const preparation = await preparerCopie({ qui: `verify --gate ${short}`, racine: dir, principal: repo, commande: config.gate?.install, out }, lancer);
    if (!ready(dir, repo)) return 2;
    for (const l of notes) out(l);
    const jouer = chronometrer(lancer, timeoutMs, ctx.chrono);
    const done = await runSteps(allSteps, jouer, out, config, { short, horloge, detail: detailDe(ctx, short), relire: ctx.relire, preparation });
    gardee = done.code === 1 && ctx.garder === true;
    if (done.code === 1) out(ligneCopie(repo, short, dir, gardee));
    out(done.summary);
    return done.code;
  } finally {
    forget();
    cleanup();
  }
}

/**
 * Les étapes de la porte jouées par `exec` (une commande locale dans un dossier, ou sur l'hôte) ; le code de sortie (0
 * vert, 1 rouge) et la ligne de verdict, écrite par l'appelant une fois sûr qu'elle vaut pour le sha. Les lignes
 * passent par `out` ; `exec` qui rend `lost` (connexion perdue, R6) interrompt la porte par `ConnectionLost`.
 */
type Step = { name: string; cmd: string; gate: GateTest };

/** Ce que la ligne d'une étape rouge ajoute quand une de ses commandes a été tuée au plafond mémoire : la commande d'origine
 * (`avant` : aucun rejeu n'a eu lieu), ou un rejeu (`apres` seul). */
function ditPlafond(avant: boolean, apres: boolean): string {
  if (avant) return ' — plafond mémoire atteint (L1056), rien n\'est rejoué ni excusé';
  return apres ? ' — plafond mémoire atteint pendant un rejeu (L1056), aucun rouge n\'est excusé' : '';
}

/** Ce que la ligne d'une étape rouge ajoute quand une de ses commandes a été tuée à son délai ou par un signal (`code` : `gateCoupee`, L1345). */
function ditCoupee(code: number | null): string {
  if (code === null) return '';
  return ` — une commande a ${code === 124 ? 'dépassé son délai (code 124)' : `été tuée par un signal (${signalDit(code)})`} : elle n'est pas allée au bout, rien n'est rejoué ni excusé`;
}

/** Une commande jouée par la porte, avec son temps (L1331) ; `plafond` : tuée au plafond mémoire. */
type Jouee = Ran & { temps: Temps; plafond?: true };

/** Les commandes d'une étape (parties, rejeux) par `run`, en retenant si l'une a été tuée au plafond mémoire (`atteint`) et le temps de chacune (`temps`). */
function suiviCommandes(run: (cmd: string) => Promise<Jouee>): { exec: (cmd: string) => Promise<Ran>; atteint: () => boolean; temps: Temps[] } {
  let atteint = false;
  const temps: Temps[] = [];
  const exec = async (cmd: string): Promise<Ran> => {
    const p = await run(cmd);
    if (p.plafond) atteint = true;
    temps.push(p.temps);
    return p;
  };
  return { exec, atteint: () => atteint, temps };
}

/**
 * `porte.testReplay` : un rouge nommé est rejoué seul avant d'être compté ; vert au rejeu, il est instable sous charge.
 * Un échec que la sortie ne rattache à aucun test, ou un fichier qui ne se charge pas, n'est jamais rejoué.
 * Porte en parties : une partie rouge sans test nommé, ou à échec sans nom, bloque
 * tout rejeu (`gateUnnamed`) : l'instable d'une autre partie n'excuse jamais la porte.
 * Une étape dont une commande a été tuée à son délai ou par un signal (`gateCoupee`) n'est jamais rejouée : le reste de sa suite n'a pas été joué (L1345).
 * Une étape dont une commande a été tuée au plafond mémoire (`plafond`) n'est jamais rejouée : elle reste rouge.
 * L'indicateur est relu après les rejeux (`runSteps`) ; un dépassement à n'importe quel rejeu laisse l'étape rouge, même si un rejeu suivant passe.
 */
function replayableStep(
  step: Step, config: PorteConfig, r: Awaited<ReturnType<typeof runGate>>, failed: { names: string[]; unloaded: string[] }, plafond: boolean,
): boolean {
  return !plafond && step.name === 'tests' && gateReplayable(step.gate, config.testReplay)
    && failed.names.length > 0 && failed.unloaded.length === 0 && !gateUnnamed(r) && gateCoupee(r) === null;
}

/** Sous une étape rouge : les tests verts rejoués seuls (instables sous charge) ; après un rejeu tué au plafond (`depasse`), ils n'excusent rien, dit. */
function direInstables(out: (line: string) => void, unstable: string[], depasse: boolean): void {
  if (!unstable.length) return;
  if (depasse) out('  le plafond mémoire a été atteint pendant un rejeu : ces verts rejoués seuls n\'excusent pas l\'étape');
  out(`  ${unstable.length} autre(s) test(s) rouge(s) sous charge, verts rejoués seuls (instables sous charge) :`);
  for (const n of unstable) out(`    - ${n}`);
}

/** Le code à juger de chaque commande d'une étape : un par partie, ou le seul. */
const codesDe = (r: Awaited<ReturnType<typeof runGate>>): number[] => (r.parts ?? [r]).map((p) => codeDeSortieJuge(p.code, p.output)!);

/** Le code et la dernière ligne d'une porte à `red` étapes rouges ; `codes` et `sorties` : ceux des commandes de ces étapes. */
function verdictDesEtapes(red: number, total: number, codes: number[], o: { short: string; relire: GateCtx['relire']; preparation?: Preparation; sorties: string[] }): { code: number; summary: string } {
  const { short, relire, preparation, sorties } = o;
  const absent = ligneSansOutil(preparation, codes, sorties);
  if (absent) {
    const apres = preparation?.cause ? "une fois l'environnement réparé" : "la commande corrigée ou l'outil posé";
    return { code: 2, summary: `verify --gate ${short} : ${absent} — aucun verdict noté, la rejouer ${apres} : cadence verify --gate --sha ${short}` };
  }
  if (red > 0) return { code: 1, summary: `verify --gate ${short} : rouge (${red} étape${red > 1 ? 's' : ''} sur ${total})` };
  const perdue = relire?.() ?? null; // L1354 : lue avant de dire « vert », qu'une preuve perdue rendrait faux
  return perdue === null ? { code: 0, summary: `verify --gate ${short} : vert` }
    : { code: 2, summary: `verify --gate ${short} : verdict non probant, rien n'est noté — la preuve de la suite a changé pendant la porte : ${perdue} ; relancer : cadence verify --gate --sha ${short}` };
}

async function runSteps(
  steps: Step[], run: (cmd: string) => Promise<Jouee>, out: (line: string) => void, config: PorteConfig,
  { short, detail, horloge, relire, preparation }: { short: string; detail: Detail; horloge: SuiviHorloge; relire: GateCtx['relire']; preparation?: Preparation },
): Promise<{ code: number; summary: string }> {
  let red = 0;
  const codes: number[] = [], sorties: string[] = []; // un code par commande des étapes rouges, parties comprises (L1377) ; une étape excusée au rejeu n'en est pas une
  const delais: string[] = []; // L1331 : dites à la fin, après les lignes des étapes et avant le verdict
  for (const step of steps) {
    // Une commande tuée au plafond mémoire sort rouge (`sh`, jamais 0) et l'étape n'est alors jamais rejouée ni excusée ; un rejeu tué au plafond reste rouge
    // Revue L1127 : l'alerte d'horloge part avant CHAQUE commande (partie de la porte, rejeu), pas seulement en tête d'étape : `runGate` joue toutes les parties
    const { exec, atteint, temps } = suiviCommandes((cmd) => (horloge.avant(out), run(cmd)));
    const r = await runGate(exec, step.gate);
    const delai = lignesDelai(short, step, temps); // avant les rejeux, qui ont chacun leur délai ; gardées si l'étape est verte
    if (r.code === 0) {
      out(`✓ ${step.name} (${step.cmd})`);
      delais.push(...delai);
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
    // Relu APRÈS les rejeux : sinon un rejeu tué au plafond puis un rejeu vert classerait le test instable et la porte sortirait verte
    const depasse = atteint();
    const saut = [horloge.rouge()].filter(Boolean); // L1127 : dit aussi quand le rouge est vert au rejeu, la charge n'est alors pas la seule cause possible
    if (replayable && still.length === 0 && !depasse) {
      out(`✓ ${step.name} (${step.cmd}) — ${unstable.length} test(s) rouge(s) sous charge, verts rejoués seuls (instables sous charge) :`);
      for (const n of [...unstable.map((u) => `- ${u}`), ...saut]) out(`  ${n}`);
      delais.push(...delai);
      continue;
    }
    red++;
    codes.push(...codesDe(r)); sorties.push(r.output);
    out(`✗ ${step.name} (${step.cmd}) — code ${r.code}${ditPlafond(plafond, depasse) || ditCoupee(gateCoupee(r))}`);
    if (r.parts) out(`  parties rouges : ${r.parts.filter((p) => p.code !== 0).map((p) => `${p.part.dir} (code ${p.code})`).join(', ')}`);
    for (const n of still) out(`  - ${n}`);
    for (const n of unloaded) out(`  - ${n} (ne se charge pas)`);
    // Un rejeu a eu lieu : dire lequel, pour qu'un rejeu en échec pour une autre raison qu'un vrai rouge (commande
    // cassée, aucun test exécuté) ne passe pas pour une confirmation du rouge.
    if (replays.length) out(`  rejeu seul (porte.testReplay) : ${replays.length} rejeu(x), dernier code ${replays[replays.length - 1]} — ${names.length - still.length} test(s) confirmé(s) vert(s) sur ${names.length} ; un rejeu en échec ou sans test exécuté ne prouve rien`);
    direInstables(out, unstable, depasse);
    for (const l of saut) out(`  ${l}`);
    direSortie(out, r, still.length + unloaded.length, (output) => detail(step.name, output));
  }
  for (const l of delais) out(l);
  return verdictDesEtapes(red, steps.length, codes, { short, relire, preparation, sorties });
}
