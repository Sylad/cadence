// Porte déportée : build et tests joués par ssh sur l'hôte `porte.gate.host`, au sha poussé dans un dépôt nu, avec un
// cache de dépendances par empreinte (lockfiles, fichiers Python, gate.install). Ce module ne connaît ni nom de machine ni nom de dépôt : l'hôte
// vient de la config, le dossier de travail distant est dérivé du dossier du projet (`.cadence-gate/<projet>`).

import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { onTermination } from '../proc.js';
import { causeVenvMortes, declarePython, fichiersCites, scriptVenvMortes } from './remote-venv.js';
import { git, gitFailure, ignoredDeps, isCopiedDep } from './worktree.js';
import type { VeilleHorloge } from '../../scripts/horloge-machine.mjs';
import { veilleHote } from './remote-horloge.js';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';

/** Les lockfiles que l'empreinte couvre, à tout niveau du dépôt (R18). */
const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'poetry.lock', 'uv.lock', 'Pipfile.lock', 'Cargo.lock', 'go.sum'];

/**
 * Au-delà de cet âge, un worktree ou un cache temporaire laissé sur l'hôte est un orphelin (aucune commande de la porte
 * ne dure autant) : le prochain appel le retire (R17, R19).
 */
const ORPHAN_MIN = 360;

/** Délai de chaque commande de la porte. */
export const GATE_TIMEOUT_MS = 30 * 60_000;

/** Délai de connexion de la sonde (R4) puis des autres appels ssh. */
const PROBE_CONNECT_S = 5;
const CONNECT_S = 10;

/** Un nom de commit sûr à insérer dans une commande : hexadécimal de 4 à 64 caractères (R18). */
export const isSha = (s: string): boolean => /^[0-9a-f]{4,64}$/i.test(s);

/**
 * Une valeur entre apostrophes pour `sh`, apostrophes internes échappées (R18) : le sha, l'hôte et les chemins insérés
 * dans une commande ssh passent par là.
 */
export const shq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/** Le fichier `f` au sha, liens symboliques suivis ; null quand le sha ne l'a pas, ou quand le lien mène hors du dépôt (ou nulle part). */
function blobAuSha(repo: string, sha: string, f: string): Buffer | null {
  const { stdout } = gitSpawnSync(['cat-file', '--batch', '--follow-symlinks'], { cwd: repo, maxBuffer: 1 << 28, input: `${sha}:${f}\n` });
  const fin = stdout.indexOf('\n');
  const taille = / blob (\d+)$/.exec(stdout.subarray(0, fin).toString())?.[1];
  return taille ? stdout.subarray(fin + 1, fin + 1 + Number(taille)) : null;
}

/** Le contenu du fichier `f` au sha ; un lien qui mène hors du dépôt (ou nulle part) rend son propre texte. */
const contenuAuSha = (repo: string, sha: string, f: string): Buffer =>
  blobAuSha(repo, sha, f) ?? gitSpawnSync(['show', `${sha}:${f}`], { cwd: repo, maxBuffer: 1 << 28 }).stdout;

/** Le même contenu lu sur le disque, sous `dir` ; null si le fichier manque. */
function contenuDuDisque(dir: string, f: string): Buffer | null {
  const p = join(dir, f);
  const lien = lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink();
  if (lien && (!existsSync(p) || relative(realpathSync(dir), realpathSync(p)).startsWith('..'))) return Buffer.from(readlinkSync(p));
  return existsSync(p) ? readFileSync(p) : null;
}

const estLockfile = (f: string): boolean => LOCKFILES.includes(basename(f));

/**
 * Empreinte des lockfiles et des fichiers de dépendances Python du sha (R3, R18), des fichiers que ceux-ci ou `install` citent, et de la commande
 * `install` qui les installe (L1351) ; null quand le sha n'a aucun de ces fichiers (pas de cache). `files` : leurs chemins dans le dépôt, triés.
 */
export function lockfileFingerprint(repo: string, sha: string, install?: string): { fp: string; files: string[] } | null {
  const suivis = git(repo, 'ls-tree', '-r', '--name-only', '-z', sha).split('\0').filter(Boolean);
  const declares = suivis.filter((f) => (estLockfile(f) || declarePython(f)) && !f.split('/').includes('node_modules'));
  const lire = (f: string): string | null => blobAuSha(repo, sha, f)?.toString() ?? (suivis.includes(f) ? '' : null);
  const files = [...new Set([...declares, ...fichiersCites(declares.filter(declarePython), install, lire)])].sort();
  if (!files.length) return null;
  const h = createHash('sha256');
  for (const f of files) {
    h.update(`${f}\0`);
    h.update(contenuAuSha(repo, sha, f));
    h.update('\0');
  }
  if (install) h.update(`gate.install\0${install}\0`);
  return { fp: h.digest('hex'), files };
}

/** Empreinte des mêmes fichiers dans le dossier `dir` du disque (R16) ; null si l'un manque. */
function diskFingerprint(dir: string, files: string[]): string | null {
  const h = createHash('sha256');
  for (const f of files) {
    const contenu = contenuDuDisque(dir, f);
    if (!contenu) return null;
    h.update(`${f}\0`);
    h.update(contenu);
    h.update('\0');
  }
  return h.digest('hex');
}

/** Le premier de ces fichiers dont le disque n'a pas le contenu du sha, dit à l'humain. */
function fichierDifferent(o: OpenOpts, files: string[]): string {
  const f = files.find((x) => !contenuDuDisque(o.depsFrom, x)?.equals(contenuAuSha(o.repo, o.sha, x)));
  return !f || estLockfile(f) ? 'lockfile' : f;
}

const archOf = (m: string): string => ({ x86_64: 'x64', amd64: 'x64', aarch64: 'arm64', arm64: 'arm64' })[m] ?? m;

/** Système et architecture de cette machine, écrits comme ceux de l'hôte (relevés par la sonde) : `linux-x64`, `darwin-arm64` (R16). */
const localPlatform = (): string => `${process.platform}-${process.arch}`;

/** ssh a perdu la connexion pendant une commande de la porte déportée (code 255, R6) : la porte est rejouée en local. */
export class ConnectionLost extends Error {}

export interface Ran {
  code: number;
  output: string;
  /** ssh a perdu la connexion (code 255) : la commande n'a pas rendu de verdict (R6). */
  lost?: boolean;
}

type Env = Record<string, string | undefined>;

interface SshCall {
  host: string;
  script: string;
  env: Env;
  connectS?: number;
  /** Terminal alloué (`-tt`) : l'arrêt de la connexion ferme le tty de la commande distante (R19). */
  tty?: boolean;
  timeoutMs?: number;
  /** Flux envoyé sur l'entrée de ssh (tar des dépendances). */
  stdin?: NodeJS.ReadableStream;
  /** La sortie au fil de l'eau, et l'arrêt du ssh local avant sa fin (veille de l'horloge, L1127). */
  suivre?: (texte: string) => void;
  arret?: AbortSignal;
}

const sshArgs = (c: SshCall): string[] => ['-o', 'BatchMode=yes', '-o', `ConnectTimeout=${c.connectS ?? CONNECT_S}`, ...(c.tty ? ['-tt'] : []), '--', c.host, c.script];

function killGroup(pgid: number): void {
  try {
    process.kill(-pgid, 'SIGKILL');
  } catch {
    // groupe déjà vide
  }
}

/** Les groupes des ssh locaux en cours : un signal reçu par cadence les tue (R10), y compris pendant gate.install. */
const liveSsh = new Set<number>();

/**
 * Un appel ssh non interactif (jamais de mot de passe : BatchMode). Le délai tue le ssh local et son groupe ; 255 est
 * une connexion perdue (`lost`), 124 un délai.
 */
function ssh(c: SshCall): Promise<Ran> {
  return new Promise((resolveRan) => {
    const child = spawn('ssh', sshArgs(c), { env: c.env, stdio: [c.stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'], detached: true });
    child.once('error', (e) => resolveRan({ code: 127, output: e.message }));
    const pgid = child.pid;
    if (pgid === undefined) return;
    liveSsh.add(pgid);
    c.stdin?.pipe(child.stdin!).on('error', () => {});
    let output = '';
    for (const s of [child.stdout!, child.stderr!]) s.on('data', (d: Buffer) => (output += d.toString()));
    if (c.suivre) child.stdout!.on('data', (d: Buffer) => c.suivre!(d.toString()));
    const arreter = () => killGroup(pgid);
    c.arret?.addEventListener('abort', arreter);
    // Un terminal écrit « \r\n » : la sortie de la porte est celle d'une commande locale.
    const text = () => output.replace(/\r\n/g, '\n');
    // Au délai le ssh local est tué et la porte n'attend pas la fermeture de ses tubes : ce qui tourne encore sur l'hôte est arrêté par le nettoyage (R19).
    const timer = c.timeoutMs
      ? setTimeout(() => {
          killGroup(pgid);
          liveSsh.delete(pgid);
          resolveRan({ code: 124, output: `${text()}\ndélai dépassé (${(c.timeoutMs ?? 0) < 60_000
            ? `${Math.round((c.timeoutMs ?? 0) / 1000)} s`
            : `${Math.round((c.timeoutMs ?? 0) / 60_000)} min`})` });
        }, c.timeoutMs)
      : undefined;
    child.once('close', (code) => {
      clearTimeout(timer);
      c.arret?.removeEventListener('abort', arreter); // le numéro du groupe peut resservir
      killGroup(pgid);
      liveSsh.delete(pgid);
      resolveRan({ code: code ?? 1, output: text(), lost: code === 255 });
    });
  });
}

/** La dernière ligne utile d'une sortie d'échec : la cause dite à l'humain. */
const causeOf = (r: Ran): string => r.output.trim().split('\n').filter(Boolean).slice(-1)[0] ?? `code ${r.code}`;

interface OpenOpts {
  host: string;
  /** `porte.gate.install` : remplit un cache absent, sur l'hôte (R15). */
  install?: string;
  /** `porte.gate.refs` : références locales poussées avec le sha. */
  refs?: string[];
  /** Dépôt local qui porte le sha. */
  repo: string;
  sha: string;
  /** Dossier du disque qui porte les dépendances non suivies (le dépôt vivant) : source de la copie d'un cache (R16). */
  depsFrom: string;
  /** `porte.worktreeDeps` : les dossiers de dépendances ; absent, les `node_modules` de tout niveau et le `.venv`. */
  worktreeDeps?: string[];
  env: Env;
  /** Délai de l'installation d'un cache. */
  timeoutMs: number;
  /** CADENCE_TEST_WORKERS d'une commande de la porte, d'après les cœurs de l'hôte (R13). */
  workers: (hostCores: number) => number;
  /** Sonde déjà faite (préflight d'un lot) : l'ouverture ne sonde pas une seconde fois. */
  probed?: HostProbe;
}

/** Ce que la sonde apprend de l'hôte. */
interface HostProbe {
  platform: string;
  cores: number;
}

interface RemoteGate {
  host: string;
  /**
   * Comment le cache a servi, pour la première ligne de la porte (R10) : « cache utilisé (empreinte 1a2b3c4d) », «
   * cache rempli … », « sans cache (aucun lockfile …) ».
   */
  cache: string;
  /** Une commande de la porte, dans le worktree de l'hôte au sha. */
  run(command: string, timeoutMs: number): Promise<Ran>;
  /** Surveille l'horloge de l'hôte jusqu'à son arrêt ; rendue une fois la première mesure reçue (L1127). */
  veillerHorloge(): Promise<VeilleHorloge>;
  /**
   * Arrête ce qui tourne encore sur l'hôte et y retire le worktree (R10, R19) ; rend la cause si l'hôte n'a pas pu être
   * nettoyé. Synchrone : appelable depuis un signal.
   */
  close(): string | null;
}

type Opened = { ok: true; gate: RemoteGate } | { ok: false; stage: 'host' | 'push' | 'cache'; cause: string };

/**
 * Sonde l'hôte, y pousse le sha, prépare le cache de dépendances et le worktree (R3-R5, R15-R18). Un échec avant la
 * première commande de la porte rend `ok: false` avec son étape : l'appelant se replie sur la porte locale, jamais un
 * rouge (R4, R5). Le sha doit être hexadécimal (R18) : refusé avant toute commande ssh.
 */
export async function openRemoteGate(o: OpenOpts): Promise<Opened> {
  if (!isSha(o.sha)) throw new Error(`sha invalide pour la porte déportée : ${o.sha}`);
  // Dès la préparation (gate.install dure jusqu'à 30 min) et jusqu'à `close`, Ctrl-C ou un signal arrête ce qui tourne
  // sur l'hôte et en retire le worktree (R10, R19). Inscrit avant la sonde de l'hôte (ssh jusqu'à 30 s) : un signal tue
  // déjà ce ssh ; l'hôte n'est nettoyé qu'une fois son dossier de travail connu.
  let work: Work | undefined;
  let forget = onTermination(() => {
    // Le ssh local d'abord (sonde, gate.install, commande de la porte), puis l'hôte : un nettoyage qui échoue ne laisse pas le ssh tourner.
    for (const pgid of liveSsh) killGroup(pgid);
    if (work) cleanupHost(o, work);
  });
  try {
    const opened = await prepare(o, (w) => {
      work = w;
    });
    if (!opened.ok) forget();
    else {
      const close = opened.gate.close;
      opened.gate.close = () => {
        forget();
        return close();
      };
    }
    return opened;
  } catch (e) {
    forget();
    // Une erreur locale (sha absent du dépôt, git illisible) n'est pas un rouge : la porte se replie en local, avec la cause (R5).
    return { ok: false, stage: 'host', cause: e instanceof Error ? e.message.split('\n')[0] : String(e) };
  }
}

/**
 * Ce que les appels ssh d'une porte partagent : le dossier de travail de l'hôte (absolu : `git -C` change de dossier,
 * un chemin relatif au répertoire de connexion y deviendrait relatif au dépôt nu) et l'identifiant de la porte.
 */
interface Work {
  id: string;
  root: string;
  head: string;
  bare: string;
  wt: string;
}

/** Sonde l'hôte (R4) : sa plateforme et ses cœurs, ou la cause de son silence. */
async function probeHost(host: string, env: Env, connectS: number, timeoutMs: number): Promise<HostProbe | string> {
  const probe = await ssh({ host, env, connectS, timeoutMs, script: 'uname -s; uname -m; nproc 2>/dev/null || getconf _NPROCESSORS_ONLN' });
  if (probe.code !== 0) return causeOf(probe);
  // Une bannière de connexion (motd, .bashrc bavard) précède la sortie : les trois dernières lignes sont celles de la sonde.
  const [os = '', arch = '', cores = ''] = probe.output.trim().split('\n').map((l) => l.trim()).slice(-3);
  const nproc = Number.parseInt(cores, 10);
  return { platform: `${os.toLowerCase()}-${archOf(arch)}`, cores: Number.isFinite(nproc) && nproc >= 1 ? nproc : 1 };
}

/**
 * Les références de `gate.refs` en refspecs `+<sha>:<nom complet>` (`refs/heads/main`, `refs/remotes/origin/main`) : le
 * nom complet garde le sens d'`origin/main` côté hôte ; rend la cause d'une référence introuvable en local.
 */
function refspecsOf(o: OpenOpts): string[] | string {
  const out: string[] = [];
  for (const name of o.refs ?? []) {
    const git = (...args: string[]) => gitSpawnSync(['rev-parse', '--verify', '--quiet', ...args], { cwd: o.repo, env: o.env, encoding: 'utf8' });
    const sha = git(`${name}^{commit}`);
    const full = git('--symbolic-full-name', name);
    if (sha.status !== 0 || !sha.stdout.trim() || !full.stdout.trim()) return `référence « ${name} » introuvable en local`;
    out.push(`+${sha.stdout.trim()}:${full.stdout.trim()}`);
  }
  return out;
}

/**
 * Crée le dossier de travail de l'hôte (dépôt nu créé à part puis renommé : deux portes simultanées ne s'y disputent
 * pas, orphelins retirés même si le renommage échoue, R17, R19) et y pousse le sha (R5) ; rend la cause d'un échec.
 */
async function pushSha(o: OpenOpts, w: Work): Promise<string | null> {
  const { host, env } = o;
  const refspecs = refspecsOf(o);
  if (typeof refspecs === 'string') return refspecs;
  const { head, bare, root } = w;
  const init = await ssh({
    host,
    env,
    script: `${head}set -e; mkdir -p "$R/deps" "$R/wt"; [ -d ${bare} ] || { git init --bare -q ${bare}.init-$$ && mv ${bare}.init-$$ ${bare} 2>/dev/null || true; }; rm -rf ${bare}.init-$$ ${bare}/repo.git.init-$$; [ -d ${bare} ]; ` +
      `find "$R/wt" -mindepth 1 -maxdepth 1 -mmin +${ORPHAN_MIN} -exec rm -rf {} + 2>/dev/null || true; ` +
      `find "$R/deps" -mindepth 1 -maxdepth 1 -name '.tmp-*' -mmin +${ORPHAN_MIN} -exec rm -rf {} + 2>/dev/null || true; git -C ${bare} worktree prune 2>/dev/null || true`,
  });
  if (init.code !== 0) return `dépôt de travail impossible : ${causeOf(init)}`;
  const push = await new Promise<Ran>((res) => {
    const child = spawn('git', ['push', '-q', '--no-verify', `${host}:${root}/repo.git`, `${o.sha}:refs/cadence-gate/${o.sha}`, ...refspecs], {
      cwd: o.repo, env: { ...env, GIT_SSH_COMMAND: `ssh -o BatchMode=yes -o ConnectTimeout=${CONNECT_S}`, GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'], detached: true,
    });
    // Le groupe du push (git et son ssh) est inscrit comme un ssh local : un SIGTERM ou SIGHUP reçu par cadence seul le tue aussi.
    const pgid = child.pid;
    if (pgid !== undefined) liveSsh.add(pgid);
    let output = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (d: Buffer) => (output += d.toString()));
    child.once('error', (e) => res({ code: 127, output: e.message }));
    child.once('close', (code) => {
      if (pgid !== undefined) {
        killGroup(pgid);
        liveSsh.delete(pgid);
      }
      res({ code: code ?? 1, output });
    });
  });
  if (push.code === 0) return null;
  // Deux pushes simultanés du même sha (deux verify --gate en parallèle) se disputent la même référence : le perdant échoue alors que le sha est arrivé.
  const there = await ssh({ host, env, script: `${head}git -C ${bare} cat-file -e ${shq(`${o.sha}^{commit}`)}` });
  return there.code === 0 ? null : `push du sha impossible : ${causeOf(push)}`;
}

/**
 * Arrête ce qui tourne encore de cette porte sur l'hôte et en retire les worktrees et le cache temporaire (R10, R19) ;
 * rend la cause si l'hôte n'a pas pu être nettoyé.
 */
function cleanupHost(o: OpenOpts, w: Work): string | null {
  const { head, bare, id } = w;
  // Un fichier pid par commande distante (`<id>.<n>.pid`) et un pour l'installation (`<id>-i.pid`) : tous lus, le groupe de chacun tué.
  const script = `${head}for f in "$R/wt/${id}".*pid "$R/wt/${id}-i.pid"; do if [ -f "$f" ]; then p=$(cat "$f"); kill -s KILL -- "-$p" 2>/dev/null || true; rm -f "$f"; fi; done; ` +
    `for i in ${id} ${id}-i; do git -C ${bare} worktree remove --force "$R/wt/$i" 2>/dev/null || rm -rf "$R/wt/$i"; done; rm -rf "$R/deps/.tmp-${id}" "$R/deps/.tmp-${id}-morte" "$R/deps/.tmp-${id}-paths"; git -C ${bare} worktree prune 2>/dev/null || true`;
  const r = spawnSync('ssh', sshArgs({ host: o.host, env: o.env, script }), { env: o.env, encoding: 'utf8', timeout: 30_000 });
  return r.status === 0 ? null : `${(r.stderr || r.stdout || `code ${r.status}`).trim().split('\n').slice(-1)[0]}`;
}

/** Le cache lu sur l'hôte : absent, ou copié dans le worktree avec son identité et la cause de ses .venv mortes. */
type Lu = { hit: false } | { hit: true; id: string; morte: string | null };

/**
 * Copie le cache `cache` dans le worktree. D'autres portes tournent en même temps : un cache échangé pendant la copie (son `.id` change) est relu, et
 * ce qu'une copie précédente a laissé (`.tmp-<id>-paths`) est retiré d'abord, sinon `cp -R` écrirait dans l'ancienne .venv.
 */
async function lireCache(o: OpenOpts, w: Work, cache: string): Promise<Lu | { cause: string }> {
  const { wt } = w;
  const poses = `"$R/deps/.tmp-${w.id}-paths"`;
  const script = `${w.head}id() { cat ${cache}/.id 2>/dev/null || true; }; ` +
    `copie() { while IFS= read -r p; do mkdir -p ${wt}/"$(dirname "$p")" && cp -R ${cache}/"$p" ${wt}/"$p" || return 1; done < ${poses}; }; ` +
    `n=0; while :; do n=$((n + 1)); ` +
    `if [ -f ${poses} ]; then while IFS= read -r p; do rm -rf ${wt}/"$p"; done < ${poses}; rm -f ${poses}; fi; ` +
    `if [ ! -d ${cache} ]; then echo MISS; exit 0; fi; a=$(id); e=0; { cp ${cache}/.paths ${poses} && copie; } || e=1; ` +
    `if [ -d ${cache} ] && [ "$(id)" = "$a" ]; then break; fi; [ $n -lt 5 ] || { echo "cache remplacé $n fois pendant sa lecture"; exit 1; }; done; ` +
    `[ $e = 0 ] || exit 1; printf 'ID\\t%s\\n' "$a"; ${scriptVenvMortes(wt, poses)}`;
  const r = await ssh({ host: o.host, env: o.env, script });
  if (r.code !== 0) return { cause: `lecture du cache impossible : ${causeOf(r)}` };
  const lignes = r.output.split('\n');
  if (lignes.includes('MISS')) return { hit: false };
  return { hit: true, id: lignes.find((l) => l.startsWith('ID\t'))?.slice(3) ?? '', morte: causeVenvMortes(r.output, o.host, !!o.install) };
}

/**
 * Retire de l'hôte le cache jugé mort, et lui seul : le nom peut porter entre-temps le cache sain d'une autre porte. Il quitte son nom d'un coup
 * (renommage), son `.id` est relu après, et un cache pris à tort est remis. Rend la suite à dire en cas d'échec, sinon vide.
 */
async function retirerCache(o: OpenOpts, w: Work, cache: string, id: string): Promise<string> {
  const tmp = `"$R/deps/.tmp-${w.id}-morte"`;
  const estLui = (d: string): string => `[ "$(cat ${d}/.id 2>/dev/null)" = ${shq(id)} ]`;
  const script = `${w.head}if [ -d ${cache} ] && ${estLui(cache)}; then if mv ${cache} ${tmp}; then ` +
    `if ! ${estLui(tmp)} && [ ! -e ${cache} ]; then mv ${tmp} ${cache}; fi; rm -rf ${tmp}; elif [ -d ${cache} ]; then exit 1; fi; fi`;
  const r = await ssh({ host: o.host, env: o.env, script });
  return r.code === 0 ? '' : ` ; retrait du cache impossible : ${causeOf(r)}`;
}

/**
 * Le cache de dépendances du sha dans le worktree de l'hôte (R3) : copié s'il existe, sinon rempli (R15, R16) puis
 * copié ; rend la ligne qui dit son état, ou `{ cause }`. Pas de cache sans lockfile ni fichier de dépendances Python au sha, ni avec les seuls
 * fichiers Python quand gate.install est absent. L'empreinte porte gate.install : un cache rempli par copie n'est jamais repris une fois la clé
 * déclarée (L1351). Un cache dont une .venv vise un interpréteur absent de l'hôte est retiré puis rempli ; encore mort, il est refusé avec la cause.
 */
async function prepareCache(o: OpenOpts, w: Work, hostPlatform: string): Promise<string | { cause: string }> {
  const prints = lockfileFingerprint(o.repo, o.sha, o.install);
  if (!prints) return o.install ? 'sans cache (aucun lockfile ni fichier de dépendances Python au sha : gate.install non jouée)' : 'sans cache (aucun lockfile au sha)';
  if (!o.install && !prints.files.some(estLockfile)) return 'sans cache (aucun lockfile au sha, gate.install absent)';
  const cache = `"$R/deps/"${shq(o.install ? `${prints.fp}-${hostPlatform}` : prints.fp)}`;
  return suivreCache(o, w, cache, prints.fp.slice(0, 8), () =>
    o.install ? fillByInstall(o, `${prints.fp}-${hostPlatform}`, w.id, w.head, w.bare) : fillByCopy(o, prints, hostPlatform, w.id, w.head));
}

/** La ligne d'un cache prêt : repris, ou rempli par cette porte. */
function cachePret(o: OpenOpts, short: string, rempli: boolean): string {
  if (!rempli) return `cache utilisé (empreinte ${short})`;
  return `cache rempli ${o.install ? 'par gate.install' : 'par copie des dépendances locales'} (empreinte ${short})`;
}

/** Lit le cache, le remplit s'il manque, le retire s'il est mort ; borné, car une autre porte peut retirer celui qu'on vient de remplir. */
async function suivreCache(o: OpenOpts, w: Work, cache: string, short: string, remplir: () => Promise<null | string>): Promise<string | { cause: string }> {
  let rempli = false;
  let morte = '';
  for (let tour = 0; tour < 5; tour++) {
    const r = await lireCache(o, w, cache);
    if ('cause' in r) return r;
    if (!r.hit) {
      const refus = await remplir();
      if (refus) return { cause: morte + refus };
      rempli = true;
    } else if (r.morte) {
      const echec = await retirerCache(o, w, cache, r.id);
      if (echec || rempli) return { cause: r.morte + echec };
      morte = `${r.morte} ; cache retiré, non refait : `;
    } else return cachePret(o, short, rempli);
  }
  return { cause: 'cache introuvable après remplissage' };
}

/** Les dépendances non suivies du disque à copier (R16), ou la cause quand elles sont illisibles. */
function localDeps(o: OpenOpts): string[] | string {
  try {
    return o.worktreeDeps ? o.worktreeDeps.filter((n) => existsSync(join(o.depsFrom, n))) : ignoredDeps(o.depsFrom).filter(isCopiedDep);
  } catch (e) {
    return `dépendances locales illisibles (${gitFailure(e)})`;
  }
}

async function prepare(o: OpenOpts, onWork: (w: Work) => void): Promise<Opened> {
  const { host, env } = o;
  const probe = o.probed ?? (await probeHost(host, env, PROBE_CONNECT_S, 30_000));
  if (typeof probe === 'string') return { ok: false, stage: 'host', cause: probe };
  const id = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  const root = `.cadence-gate/${basename(resolve(o.repo))}`;
  const w: Work = { id, root, head: `R="$PWD"/${shq(root)}; `, bare: '"$R/repo.git"', wt: `"$R/wt/${id}"` };
  onWork(w);
  const pushed = await pushSha(o, w);
  if (pushed) return { ok: false, stage: 'push', cause: pushed };
  const fail = (cause: string, stage: 'host' | 'cache'): Opened => {
    cleanupHost(o, w);
    return { ok: false, stage, cause };
  };
  const add = await ssh({ host, env, script: `${w.head}set -e; git -C ${w.bare} worktree add -q --detach ${w.wt} ${shq(o.sha)}` });
  if (add.code !== 0) return fail(`worktree impossible : ${causeOf(add)}`, 'host');
  const cache = await prepareCache(o, w, probe.platform);
  if (typeof cache !== 'string') return fail(cache.cause, 'cache');
  const workers = o.workers(probe.cores);
  let runs = 0;
  const gate: RemoteGate = {
    host,
    cache,
    run: (command, timeoutMs) => {
      const pid = `"$R/wt/${id}.${++runs}.pid"`;
      return ssh({ host, env, tty: true, timeoutMs, script: `${w.head}echo $$ > ${pid}; cd ${w.wt} && export CADENCE_TEST_WORKERS=${workers} && exec sh -c ${shq(command)}` });
    },
    veillerHorloge: () => veilleHote((c) => ssh({ host, env, ...c, script: `${w.head}echo $$ > "$R/wt/${id}.${++runs}.pid"; ${c.script}` }), w.wt),
    close: () => cleanupHost(o, w),
  };
  return { ok: true, gate };
}

/** Remplit le cache `key` en jouant `gate.install` sur l'hôte, dans un worktree au sha (R15) ; rend la cause d'un échec. */
async function fillByInstall(o: OpenOpts, key: string, id: string, head: string, bare: string): Promise<null | string> {
  const iw = `"$R/wt/${id}-i"`;
  const tmp = `"$R/deps/.tmp-${id}"`;
  const dirs = o.worktreeDeps
    ? `for p in ${o.worktreeDeps.map(shq).join(' ')}; do [ -e "$p" ] && echo "$p"; done`
    : `find . -name .git -prune -o \\( -name node_modules -o -name .venv \\) -type d -print -prune`;
  const script =
    `${head}echo $$ > "$R/wt/${id}-i.pid"; set -e; git -C ${bare} worktree add -q --detach ${iw} ${shq(o.sha)}; cd ${iw}; sh -c ${shq(o.install!)}; ` +
    `mkdir -p ${tmp}; echo ${id} > ${tmp}/.id; : > ${tmp}/.paths; (${dirs}) | while IFS= read -r p; do p="\${p#./}"; mkdir -p ${tmp}/"$(dirname "$p")"; cp -R "$p" ${tmp}/"$p"; echo "$p" >> ${tmp}/.paths; done; ` +
    `cd "$R"; git -C ${bare} worktree remove --force ${iw} || true; mv ${tmp} "$R/deps/${key}" 2>/dev/null || true; rm -rf "$R/deps/${key}/.tmp-${id}" ${tmp}; [ -d "$R/deps/${key}" ]`;
  const r = await ssh({ host: o.host, env: o.env, tty: true, timeoutMs: o.timeoutMs, script });
  return r.code === 0 ? null : `gate.install en échec sur ${o.host} (code ${r.code}) : ${causeOf(r)}`;
}

/**
 * Remplit le cache par copie des dépendances locales, seulement si elles méritent l'empreinte du sha et viennent de la
 * même plateforme que l'hôte (R16) ; rend la cause d'un refus ou d'un échec.
 */
async function fillByCopy(o: OpenOpts, prints: { fp: string; files: string[] }, hostPlatform: string, id: string, head: string): Promise<null | string> {
  if (localPlatform() !== hostPlatform) return `gate.install absent et plateforme locale ${localPlatform()} différente de celle de l'hôte ${hostPlatform} : dépendances locales non copiées`;
  if (diskFingerprint(o.depsFrom, prints.files) !== prints.fp) return `gate.install absent et ${fichierDifferent(o, prints.files)} local différent de celui du sha : dépendances locales non copiées`;
  const paths = localDeps(o);
  if (typeof paths === 'string') return paths;
  if (!paths.length) return 'gate.install absent et aucune dépendance locale à copier';
  const tmp = `"$R/deps/.tmp-${id}"`;
  const tar = spawn('tar', ['-cf', '-', '-C', o.depsFrom, ...paths], { stdio: ['ignore', 'pipe', 'pipe'] });
  const tarDone = new Promise<number>((res) => {
    tar.once('error', () => res(127));
    tar.once('close', (c) => res(c ?? 1));
  });
  const up = await ssh({ host: o.host, env: o.env, timeoutMs: o.timeoutMs, stdin: tar.stdout!, script: `${head}set -e; mkdir -p ${tmp}; tar -xf - -C ${tmp}` });
  const tarCode = await tarDone;
  if (up.code !== 0 || tarCode !== 0) return `copie des dépendances locales impossible : ${tarCode !== 0 ? `tar code ${tarCode}` : causeOf(up)}`;
  const key = prints.fp;
  const publish = await ssh({
    host: o.host,
    env: o.env,
    script: `${head}set -e; printf '%s\\n' ${paths.map(shq).join(' ')} > ${tmp}/.paths; echo ${id} > ${tmp}/.id; mv ${tmp} "$R/deps/${key}" 2>/dev/null || true; rm -rf "$R/deps/${key}/.tmp-${id}" ${tmp}; [ -d "$R/deps/${key}" ]`,
  });
  return publish.code === 0 ? null : `publication du cache impossible : ${causeOf(publish)}`;
}
