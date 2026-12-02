import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { addDays, toDay } from '../src/dates.js';
import { readStat } from '../src/proc.js';
import { assertInside, removeTree } from './tmp-hygiene.js';

const created: string[] = [];

// L812 : délai d'un test lourd dérivé de la charge de la machine (scripts/workers-charge.mjs), le même calcul que testTimeout de vitest.config.ts.
export { delaiSousCharge } from '../scripts/workers-charge.mjs';

/**
 * Le délai d'un test qui lance les vrais ESLint, knip et jscpd (scripts/qualite.mjs), compté en mesures (L1000). Une mesure est du CPU pur :
 * ≈ 1,7 s seule, 10 à 13 s sous une charge de 32 à 48 sur 20 cœurs, jusqu'à 36 s sous 60 à 83 (4 suites et la suite e2e d'un autre projet).
 * Le temps de ces tests ne dépend que de leur nombre de mesures : 40 s par mesure, au-dessus de la pire mesurée, plutôt qu'un délai global relevé.
 * Il remplace, pour ces seuls tests, le délai de delaiSousCharge posé par setup-env.ts (L812) : un délai propre au test l'emporte sur vi.setConfig,
 * et celui-ci est déjà calé sur la pire charge mesurée ; le multiplier encore par la charge ne ferait que gonfler le délai.
 */
export const PAR_MESURE_QUALITE_MS = 40_000;

const QUALITE = fileURLToPath(new URL('../scripts/qualite.mjs', import.meta.url));

/**
 * Un processus attendu sans bloquer le worker (L1000), au lieu de spawnSync : le runner de vitest arme 60 s pour la réponse à son appel
 * « onTaskUpdate », lue seulement quand la boucle d'événements tourne ; un test synchrone de plus de 60 s (mesures réelles sous charge) le faisait
 * expirer (« Timeout calling "onTaskUpdate" », erreur non gérée qui rougit la porte sans nommer de test). Rend le code et les sorties, comme spawnSync.
 */
export function lancer(commande: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((fini, echec) => {
    const p = spawn(commande, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    p.stdout.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
    p.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
    p.on('error', echec);
    p.on('close', (status) => fini({ status, stdout, stderr }));
  });
}

/** `node scripts/qualite.mjs <args>` dans `dir`, attendu sans bloquer le worker (voir lancer). */
export const qualiteCli = (dir: string, args: string[], env?: NodeJS.ProcessEnv) => lancer(process.execPath, [QUALITE, ...args], { cwd: dir, env });

/** La mesure de `dir` (mesurer de scripts/qualite.mjs), prise dans un processus fils pour ne pas bloquer le worker (voir lancer). */
export async function mesurerHors(dir: string): Promise<Record<string, number>> {
  const r = await lancer(process.execPath, ['--input-type=module', '-e', `import { mesurer } from ${JSON.stringify(pathToFileURL(QUALITE).href)}; process.stdout.write(JSON.stringify(mesurer(process.cwd())));`], { cwd: dir });
  if (r.status !== 0) throw new Error(`mesurer a échoué (code ${r.status}) : ${r.stderr}`);
  return JSON.parse(r.stdout) as Record<string, number>;
}

/** Dossier temporaire du test, supprimé à la fin du fichier de test (voir setup-env.ts). */
export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cadence-'));
  created.push(dir);
  return dir;
}

/** Supprime les dossiers créés par tempDir() dans ce fichier de test, droits rendus avant suppression. */
export function cleanupTempDirs(): void {
  for (const dir of created.splice(0)) removeTree(dir);
}

/** Dépôt git jetable ; avec `parent`, un sous-dossier de ce dossier (un lancement de vague « au-dessus du dépôt » sans écrire hors de l'arbre du test). */
export function gitRepo(parent?: string): string {
  const dir = parent ? join(parent, 'depot') : tempDir();
  if (parent) mkdirSync(dir);
  const run = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'test@example.com');
  run('config', 'user.name', 'Test');
  run('config', 'commit.gpgsign', 'false');
  return dir;
}

/**
 * Pas de tâche de fond de git dans les dépôts jetables (L224). Après un commit, git 2.55 peut lancer en arrière-plan
 * `maintenance run --auto --detach` (ou `gc --auto`) : un processus détaché qui écrit dans `.git` pendant que le test le supprime.
 * Sur le runner GitHub (Node 24, git 2.55), un `.git` supprimé par `rmSync` était encore là. À placer avant la commande git.
 */
export const NO_BACKGROUND_GIT = ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false'];

/**
 * Supprime un dossier ET vérifie qu'il a disparu : `rmSync(…, { force: true })` rend la main sans erreur alors que le dossier
 * est encore là (vécu sur le runner GitHub, L224). Réessaie quelques fois, puis échoue en disant ce qui reste.
 */
export function removeDirSync(path: string): void {
  for (let attempt = 0; attempt < 10 && existsSync(path); attempt++) {
    if (attempt > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    rmSync(path, { recursive: true, force: true });
  }
  if (existsSync(path)) throw new Error(`${path} est encore là après 10 suppressions : ${readdirSync(path).join(',')}`);
}

export function commit(dir: string, message: string, date = '2026-09-28T10:00:00'): void {
  execFileSync('git', [...NO_BACKGROUND_GIT, 'commit', '-q', '--allow-empty', '-m', message], {
    cwd: dir,
    stdio: 'ignore',
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  });
}

/*
 * Le nettoyage mesure l'âge sur max(mtime, ctime) et le ctime d'un fichier ne se fixe pas : il vaut
 * toujours « maintenant ». Les tests ne peuvent donc pas vieillir un fichier en 2026-09 comme avant ;
 * ils placent « aujourd'hui » 30 jours dans le futur et datent les fichiers par rapport à lui
 * (le mtime, bien plus récent que le ctime réel, décide alors de l'âge).
 */
export const CLEAN_TODAY = addDays(toDay(new Date()), 30);
/** Date du jour CLEAN_TODAY décalé de `offset` jours (négatif = passé). */
export const cleanAt = (offset: number, time = '10:00:00'): Date => new Date(`${addDays(CLEAN_TODAY, offset)}T${time}`);

/**
 * `cadence orchestrate --dry-run` laisse exprès un dossier /tmp/cadence-orchestrate-* pour que l'humain relise
 * les briefs (comportement du produit). Un test qui le lance supprime le sien : il passe la sortie de la commande,
 * on retrouve les lignes « brief : <chemin> » et on supprime le dossier qui les contient.
 */
export function removeDryRunBriefs(output: string): void {
  const root = process.env.CADENCE_TEST_TMP_ROOT;
  // Ligne entière (un chemin temporaire peut contenir des espaces : /Users/John Doe/tmp, C:\\Users\\Sylvain Ladoire\\…).
  const targets = [...output.matchAll(/^\s*brief : (.+?)\s*$/gm)].map((m) => dirname(m[1]!));
  // Tout est validé AVANT la première suppression : une seule cible suspecte et rien n'est supprimé.
  for (const dir of targets) {
    assertInside(dir, root);
    if (!basename(dir).startsWith('cadence-orchestrate-')) {
      throw new Error(`Suppression refusée : ${dir} n'est pas un dossier cadence-orchestrate-*.`);
    }
  }
  for (const dir of targets) removeTree(dir);
}

/** Paquet jetable construit depuis src/ par le global-setup (jamais le dist/ en service) : voir test/global-setup.ts. */
export function testPackage(): string {
  const pkg = process.env.CADENCE_TEST_PACKAGE;
  if (!pkg) throw new Error('CADENCE_TEST_PACKAGE absent : le global-setup de vitest construit le paquet jetable.');
  return pkg;
}

/**
 * Journal JSONL d'un faux `claude` (une ligne `JSON + '\n'` par appel, ajoutée par appendFileSync). Le test le relit
 * pendant qu'un fils y écrit encore : seules les lignes terminées comptent, la dernière, sans « \n », est en cours
 * d'écriture et sera relue au tour suivant. Une ligne terminée mais illisible lève toujours.
 */
export function readJsonLines<T = any>(path: string): T[] {
  const text = readFileSync(path, 'utf8');
  return text.slice(0, text.lastIndexOf('\n') + 1).split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);
}

/**
 * Le processus tourne-t-il encore ? Un zombie (mort, pas encore recueilli par son parent) répond à `kill(pid, 0)` : on le compte pour mort,
 * c'est la mort du processus qu'on veut lire, pas le recueil par son parent.
 * Un pid qui n'est pas un entier strictement positif n'est pas un processus : `kill(0, 0)` et `kill(-n, 0)` visent un groupe.
 * L732 : pendant son recueil, un zombie passe par l'état X (« dead ») puis disparaît de /proc ; recueilli entre `kill(pid, 0)` et la lecture
 * de `/proc/<pid>/stat`, il laisse un stat illisible. Comptés vivants, ces deux cas faisaient repasser à « vivant » un processus déjà vu mort
 * (162 orphelins sur 300). Sous Linux, stat illisible après le signal 0 : il vient de partir. Sans `procRoot` (macOS), le signal 0 fait foi.
 */
export const isRunning = (pid: number): boolean => processRunning(pid, '/proc');

/** isRunning sur une racine de /proc donnée (tests de ses bords). */
export function processRunning(pid: number, procRoot: string): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  const st = readStat(procRoot, pid);
  return st ? st.state !== 'Z' && st.state !== 'X' : !existsSync(procRoot);
}

/**
 * Le rapport de croissance d'un traitement entre deux tailles d'entrée (L686) : la plus courte de `rounds` mesures par taille, alternées, pour que la
 * charge de la machine pèse sur les deux de la même façon. Linéaire : proche de big/small ; en carré : proche de (big/small)². Se compare à une
 * borne de rapport, jamais à une durée : la vitesse de la machine s'annule.
 */
export async function growthRatio(run: (n: number) => void | Promise<void>, small: number, big: number, rounds = 3): Promise<number> {
  const best = { small: Infinity, big: Infinity };
  for (let i = 0; i < rounds; i++) {
    for (const [k, n] of [['small', small], ['big', big]] as const) {
      const t0 = performance.now();
      await run(n);
      best[k] = Math.min(best[k], performance.now() - t0);
    }
  }
  return best.big / Math.max(best.small, 0.01);
}
