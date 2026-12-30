import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { moduleStable } from './horloge-stable.mjs';
import { JOURNAL_ENV, JOURNAL_NOM, controlerFichiersJoues, lireJournal, suiteComplete } from './fichiers-joues.js';
import { runCompiler } from './run-tsc.js';
import { GIT_REPO_VARS } from './git-env-hygiene.js';
import { sanitizePath } from './path-hygiene.js';
import { PID_FILE, ROOT_PREFIX, leftovers, pickRootBase, pidFileText, removeStaleRoots, removeTree } from './tmp-hygiene.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));

/**
 * Paquet jetable construit depuis src/ (et non le dist/ en service) : les tests qui relancent un fils
 * (instantané d'une vague, bin/cadence.js) testent ainsi le code source courant, sans dépendre d'un `npm run build`.
 * Même forme qu'un paquet installé : dist/ (tsc -p tsconfig.build.json), bin/, templates/, agents/, skills/, scripts/qualite.mjs, package.json, node_modules lié.
 */
function buildThrowawayPackage(into: string): string {
  const pkg = join(into, 'package-jetable');
  mkdirSync(pkg);
  runCompiler(process.execPath, [join(REPO, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json', '--outDir', join(pkg, 'dist')], REPO);
  for (const n of ['bin', 'templates', 'agents', 'skills', 'package.json']) cpSync(join(REPO, n), join(pkg, n), { recursive: true });
  // L538 : integrate.ts importe scripts/qualite.mjs, que le paquet publié embarque (package.json « files ») ; L722 : repo-held.ts, scripts/arbre-non-commite.mjs.
  // Tous les scripts que « files » publie, comme le paquet installé.
  mkdirSync(join(pkg, 'scripts'));
  const published = (JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { files: string[] }).files.filter((f) => f.startsWith('scripts/'));
  for (const f of published) cpSync(join(REPO, f), join(pkg, f));
  // L1301 : la porte qu'un test joue par ce paquet ne dit rien de l'horloge de la machine ; le vrai module y reste, sous un autre nom.
  renameSync(join(pkg, 'scripts/horloge-machine.mjs'), join(pkg, 'scripts/horloge-machine-vraie.mjs'));
  cpSync(join(REPO, 'test/horloge-stable.mjs'), join(pkg, 'scripts/horloge-stable.mjs'));
  writeFileSync(join(pkg, 'scripts/horloge-machine.mjs'), moduleStable('./horloge-machine-vraie.mjs', './horloge-stable.mjs'));
  symlinkSync(join(REPO, 'node_modules'), join(pkg, 'node_modules'), 'dir');
  return pkg;
}

/**
 * Toute la suite travaille dans une racine temporaire PRIVÉE (TMPDIR hérité par les workers et par les
 * processus enfants) : on mesure ainsi ce que CE run laisse, sans être trompé par un autre processus qui
 * écrit dans /tmp au même moment, et sans toucher aux dossiers laissés par les runs précédents.
 * En fin de run, tout ce qui reste est supprimé ET fait échouer la suite, bruyamment : un test qui crée
 * un dossier temporaire sans le nettoyer ne passe plus inaperçu.
 */
export default function setup(project?: TestProject): () => Promise<void> {
  // L355 : NODE_PATH (posé par une session de vague, jamais par un shell) fait résoudre « yaml » depuis n'importe quel paquet jetable :
  // les tests « yaml introuvable » du fichier paquet-jetable-hermetique passaient au vert dans un shell et au rouge en session. Les workers héritent de l'environnement nettoyé.
  // L677 : GIT_DIR, GIT_INDEX_FILE, GIT_WORK_TREE (exportés par git à un hook) retirés avant tout test ; restaurés en fin de run.
  const gitVars = Object.fromEntries(GIT_REPO_VARS.map((n) => [n, process.env[n]]));
  for (const n of GIT_REPO_VARS) delete process.env[n];
  const nodePath = process.env.NODE_PATH;
  delete process.env.NODE_PATH;
  // L360 : un TMPDIR sous un dossier qui a node_modules/yaml donne les trois rouges « yaml introuvable » du 26-10 (reproduit hors vague, docs/mesures/orchestrate-snapshot-session-2026-10-26.md) : écarté. L1032 : un TMPDIR sous une entrée .git (un /tmp/.git vide, le 03-12) aussi. Sans candidat propre, la suite refuse de partir.
  const realTmp = pickRootBase([...new Set([tmpdir(), '/tmp', '/var/tmp'])], { avertir: (l) => console.warn(l) }); // L960 : un /tmp sans place libre est écarté
  // Un run précédent interrompu (Ctrl-C, kill, OOM) a laissé sa racine : on le dit, une ligne, puis on la supprime.
  const stale = removeStaleRoots(realTmp);
  if (stale.length) {
    console.warn(`[tests] ${stale.length} racine(s) temporaire(s) d'un run interrompu supprimée(s) : ${stale.join(', ')}`);
  }
  const root = mkdtempSync(join(realTmp, ROOT_PREFIX));
  writeFileSync(join(root, PID_FILE), pidFileText());
  // os.tmpdir() lit TMPDIR sous POSIX mais TEMP puis TMP sous win32 : on pose les trois.
  // npm ≥ 11.5 active le cache de compilation de Node et y laisse node-compile-cache : on le coupe pour les workers et les enfants.
  const names = ['TMPDIR', 'TEMP', 'TMP', 'NODE_DISABLE_COMPILE_CACHE'] as const;
  const previous = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  for (const n of names) process.env[n] = n === 'NODE_DISABLE_COMPILE_CACHE' ? '1' : root;
  process.env.CADENCE_TEST_TMP_ROOT = root;
  // L384 : ni raf ni cadence installés dans le PATH des tests (voir path-hygiene.ts) ; les miroirs vivent sous la racine privée et sont retirés avant le contrôle des restes.
  const previousPath = process.env.PATH;
  const mirrors = join(root, 'path-miroirs');
  mkdirSync(mirrors);
  if (previousPath !== undefined) process.env.PATH = sanitizePath(previousPath, REPO, mirrors).path;
  process.env.CADENCE_TEST_PACKAGE = buildThrowawayPackage(root);
  process.env.CADENCE_TEST_REAL_TMP = realTmp;
  // L1003 : le journal des fichiers joués jusqu'au bout (test/setup-env.ts), comparé en fin de run aux fichiers que la config déclare.
  const journal = join(root, JOURNAL_NOM);
  process.env[JOURNAL_ENV] = journal;
  // lu au départ : la ligne de commande de CE vitest (le globalSetup tourne dans son processus principal)
  const complete = suiteComplete(process.argv.slice(2));
  return async () => {
    delete process.env[JOURNAL_ENV];
    const joues = lireJournal(journal);
    removeTree(journal);
    for (const n of GIT_REPO_VARS) if (gitVars[n] !== undefined) process.env[n] = gitVars[n];
    if (nodePath !== undefined) process.env.NODE_PATH = nodePath;
    for (const n of names) {
      if (previous[n] === undefined) delete process.env[n];
      else process.env[n] = previous[n];
    }
    delete process.env.CADENCE_TEST_PACKAGE;
    if (previousPath !== undefined) process.env.PATH = previousPath;
    removeTree(mirrors);
    removeTree(join(root, 'package-jetable'));
    const left = leftovers(root);
    removeTree(root);
    const erreurs: string[] = [];
    const nonJoues = await controlerFichiersJoues({ racine: REPO, project, complete, joues });
    if (nonJoues) erreurs.push(nonJoues);
    if (left.length) {
      erreurs.push(
        `La suite laisse ${left.length} dossier(s)/fichier(s) temporaire(s) (supprimés par cette vérification) :\n  ${left.join('\n  ')}\n` +
          'Un test doit créer ses dossiers avec tempDir() (test/helpers.ts) et nettoyer ce que le produit crée ailleurs.',
      );
    }
    if (erreurs.length) throw new Error(erreurs.join('\n'));
  };
}
