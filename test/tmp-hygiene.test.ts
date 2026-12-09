import { describe, expect, it } from 'vitest';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { hostname, tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanupTempDirs, removeDryRunBriefs, tempDir } from './helpers.js';
import { PID_FILE, ROOT_PREFIX, findStaleRoots, isStaleRoot, leftovers, pidFileText, pickRootBase, placeLibre, removeStaleRoots, removeTree, type Place } from './tmp-hygiene.js';

/**
 * isStaleRoot dans un processus enfant à délai : un fichier pid FIFO ferait bloquer un readFileSync dans le worker,
 * que le délai de Vitest ne peut pas interrompre (npm test figé, sans message). Ici le blocage devient un échec nommé.
 */
function isStaleRootIsolated(dir: string, label: string): boolean {
  const here = dirname(fileURLToPath(import.meta.url));
  const script = join(tempDir(), 'is-stale-root.ts');
  writeFileSync(
    script,
    `import { isStaleRoot } from ${JSON.stringify(join(here, 'tmp-hygiene.ts'))};\n` +
      `process.stdout.write(String(isStaleRoot(process.argv[2]!, { alive: () => false })));\n`,
  );
  try {
    return execFileSync(resolve(here, '../node_modules/.bin/vite-node'), [script, dir], { timeout: 20_000, killSignal: 'SIGKILL', encoding: 'utf8' }) === 'true';
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ETIMEDOUT') throw new Error(`isStaleRoot bloque sur le cas « ${label} » (fichier pid non ordinaire lu sans lstat)`);
    throw e;
  }
}

describe('dossiers temporaires de la suite (L45)', () => {
  it('la suite travaille dans une racine temporaire privée (globalSetup) que sa fin de run vérifie vide', () => {
    const root = process.env.CADENCE_TEST_TMP_ROOT;
    expect(root).toBeTruthy();
    expect(tmpdir()).toBe(root);
    // os.tmpdir() lit TEMP/TMP sous win32 : les trois variables pointent la racine privée (L45/t3).
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) expect(process.env[name]).toBe(root);
    expect(tempDir().startsWith(`${root}${sep}`)).toBe(true);
  });

  it('npm lancé sous la racine privée n\'y laisse rien (cache de compilation de Node désactivé, L112)', () => {
    const dir = tempDir();
    const out = execFileSync('npm', ['--version'], { env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir }, encoding: 'utf8', timeout: 30_000 });
    expect(out.trim()).toMatch(/^\d+\.\d+\.\d+/);
    expect(leftovers(dir)).toEqual([]);
  });

  it('cleanupTempDirs supprime les dossiers de tempDir(), même sans droits', () => {
    const a = tempDir();
    const b = tempDir();
    mkdirSync(join(a, 'ferme/dedans'), { recursive: true });
    writeFileSync(join(a, 'ferme/dedans/x'), 'x');
    chmodSync(join(a, 'ferme'), 0o000);
    cleanupTempDirs();
    expect(existsSync(a)).toBe(false);
    expect(existsSync(b)).toBe(false);
  });

  it('leftovers voit ce qui reste ; removeTree le supprime', () => {
    const root = mkdtempSync(join(tempDir(), 'racine-'));
    expect(leftovers(root)).toEqual([]);
    mkdirSync(join(root, 'cadence-oublie'));
    expect(leftovers(root)).toEqual(['cadence-oublie']);
    removeTree(join(root, 'cadence-oublie'));
    expect(leftovers(root)).toEqual([]);
    expect(leftovers(join(root, 'inexistant'))).toEqual([]);
  });

  it('removeDryRunBriefs supprime le dossier des briefs nommés dans la sortie de --dry-run', () => {
    const dir = mkdtempSync(join(tempDir(), 'cadence-orchestrate-'));
    writeFileSync(join(dir, 'a--L1--implement.md'), 'x');
    removeDryRunBriefs(`  implement : claude -p\n    brief : ${join(dir, 'a--L1--implement.md')}\n`);
    expect(existsSync(dir)).toBe(false);
  });

  it('removeDryRunBriefs : un chemin temporaire avec espace ne fait supprimer que le dossier des briefs (L45/t1)', () => {
    const base = join(tempDir(), 'Dossier avec espace');
    const briefs = join(base, 'cadence-orchestrate-abc');
    mkdirSync(briefs, { recursive: true });
    writeFileSync(join(briefs, 'a--L1--implement.md'), 'x');
    const canary = join(tempDir(), 'canari');
    writeFileSync(canary, 'vivant');
    const voisin = join(base, 'voisin');
    writeFileSync(voisin, 'vivant');
    removeDryRunBriefs(`  implement : claude -p\n    brief : ${join(briefs, 'a--L1--implement.md')}\n`);
    expect(existsSync(briefs)).toBe(false);
    expect(existsSync(voisin)).toBe(true);
    expect(existsSync(canary)).toBe(true);
  });

  it('removeDryRunBriefs refuse une sortie qui désigne un dossier hors de la racine privée, sans rien supprimer', () => {
    const dehors = mkdtempSync(join(realTmpOutsideRoot(), 'cadence-orchestrate-'));
    try {
      writeFileSync(join(dehors, 'b.md'), 'x');
      expect(() => removeDryRunBriefs(`    brief : ${join(dehors, 'b.md')}\n`)).toThrow(/hors de la racine/);
      expect(existsSync(join(dehors, 'b.md'))).toBe(true);
    } finally {
      rmSync(dehors, { recursive: true, force: true });
    }
  });

  it('removeDryRunBriefs refuse un dossier de la racine qui n\'est pas cadence-orchestrate-*, et la racine elle-même', () => {
    const autre = tempDir();
    writeFileSync(join(autre, 'c.md'), 'x');
    expect(() => removeDryRunBriefs(`    brief : ${join(autre, 'c.md')}\n`)).toThrow(/cadence-orchestrate-/);
    expect(existsSync(autre)).toBe(true);
    const root = process.env.CADENCE_TEST_TMP_ROOT!;
    expect(() => removeDryRunBriefs(`    brief : ${join(root, 'x.md')}\n`)).toThrow();
    expect(existsSync(root)).toBe(true);
  });

  it('findStaleRoots ne désigne que les racines à nous (préfixe + fichier pid) dont le processus est mort (L45/t2)', () => {
    const tmp = tempDir();
    const make = (name: string, pid: string | null): string => {
      const dir = join(tmp, name);
      mkdirSync(dir);
      writeFileSync(join(dir, 'reste'), 'x');
      if (pid !== null) writeFileSync(join(dir, PID_FILE), /^\d+$/.test(pid) ? pidFileText(Number(pid)) : pid);
      return dir;
    };
    const morte = make(`${ROOT_PREFIX}morte`, '111');
    const vivante = make(`${ROOT_PREFIX}vivante`, '222');
    const sansPid = make(`${ROOT_PREFIX}sanspid`, null);
    const pidIllisible = make(`${ROOT_PREFIX}illisible`, 'abc');
    const autrePrefixe = make('autre-morte', '111');
    writeFileSync(join(tmp, `${ROOT_PREFIX}fichier`), 'x'); // un fichier, pas un dossier
    const alive = (pid: number): boolean => pid === 222;
    expect(findStaleRoots(tmp, { alive })).toEqual([morte]);
    expect(removeStaleRoots(tmp, { alive })).toEqual([morte]);
    expect(existsSync(morte)).toBe(false);
    for (const d of [vivante, sansPid, pidIllisible, autrePrefixe]) expect(existsSync(d)).toBe(true);
    expect(removeStaleRoots(join(tmp, 'inexistant'), { alive })).toEqual([]);
  });

  it('une racine périmée n\'est supprimée que si elle appartient à l\'utilisateur courant et n\'est pas un lien (L45/t5)', () => {
    const tmp = tempDir();
    const morte = join(tmp, `${ROOT_PREFIX}morte`);
    mkdirSync(morte);
    writeFileSync(join(morte, PID_FILE), pidFileText(111));
    const dead = (): boolean => false;
    const me = process.getuid?.();
    // Propriétaire différent (simulé) : on n'y touche pas.
    if (me !== undefined) {
      expect(findStaleRoots(tmp, { alive: dead, uid: () => me + 1 })).toEqual([]);
      expect(removeStaleRoots(tmp, { alive: dead, uid: () => me + 1 })).toEqual([]);
      expect(existsSync(join(morte, PID_FILE))).toBe(true);
    }
    // Sous win32, getuid n'existe pas : la vérification du propriétaire est sautée.
    expect(findStaleRoots(tmp, { alive: dead, uid: () => undefined })).toEqual([morte]);
    // Un lien au bon préfixe vers une racine morte n'est pas une racine : ni lui ni sa cible ne sont supprimés.
    const cible = join(tmp, 'cible');
    mkdirSync(cible);
    writeFileSync(join(cible, PID_FILE), pidFileText(111));
    rmSync(morte, { recursive: true });
    symlinkSync(cible, join(tmp, `${ROOT_PREFIX}lien`));
    expect(removeStaleRoots(tmp, { alive: dead })).toEqual([]);
    expect(existsSync(join(cible, PID_FILE))).toBe(true);
  });

  it('removeStaleRoots revérifie chaque racine juste avant de la supprimer (L45/t5)', () => {
    const tmp = tempDir();
    const dir = join(tmp, `${ROOT_PREFIX}revit`);
    mkdirSync(dir);
    writeFileSync(join(dir, PID_FILE), pidFileText(111));
    let calls = 0;
    const flips = (): boolean => calls++ > 0; // mort au relevé, vivant à la revérification
    expect(removeStaleRoots(tmp, { alive: flips })).toEqual([]);
    expect(existsSync(dir)).toBe(true);
    expect(calls).toBe(2);
  });

  it('un fichier pid qui est un lien, un dossier ou un FIFO, ou qui a des lignes en trop, ne prouve rien (L45/t8)', () => {
    const tmp = tempDir();
    const dead = (): boolean => false;
    const make = (name: string, fill: (pidFile: string, dir: string) => void): string => {
      const dir = join(tmp, `${ROOT_PREFIX}${name}`);
      mkdirSync(dir);
      fill(join(dir, PID_FILE), dir);
      return dir;
    };
    const bon = make('bon', (f) => writeFileSync(f, pidFileText(111)));
    const vrai = join(tmp, 'vrai-pid');
    writeFileSync(vrai, pidFileText(111));
    const lien = make('lien', (f) => symlinkSync(vrai, f));
    const dossier = make('dossier', (f) => mkdirSync(f));
    const fifo = make('fifo', (f) => execFileSync('mkfifo', [f]));
    const enTrop = make('entrop', (f) => writeFileSync(f, `${pidFileText(111)}en trop\n`));
    const enTropVide = make('entropvide', (f) => writeFileSync(f, `${pidFileText(111)}\nquelque chose`));
    expect(isStaleRoot(bon, { alive: dead })).toBe(true);
    for (const d of [lien, dossier, enTrop, enTropVide]) expect(isStaleRoot(d, { alive: dead }), d).toBe(false);
    expect(isStaleRootIsolated(fifo, 'FIFO')).toBe(false);
    expect(isStaleRootIsolated(bon, 'témoin')).toBe(true);
  });

  it('une racine périmée n\'est supprimée que si son fichier pid nomme cette machine (L45/t6)', () => {
    const tmp = tempDir();
    const make = (name: string, text: string): string => {
      const dir = join(tmp, `${ROOT_PREFIX}${name}`);
      mkdirSync(dir);
      writeFileSync(join(dir, PID_FILE), text);
      return dir;
    };
    const ici = make('ici', pidFileText(111));
    const ailleurs = make('ailleurs', pidFileText(111, 'autre-machine'));
    const ancien = make('ancien', '111'); // format d'avant L45/t6 : machine inconnue
    const dead = (): boolean => false;
    expect(findStaleRoots(tmp, { alive: dead })).toEqual([ici]);
    expect(findStaleRoots(tmp, { alive: dead, host: 'autre-machine' })).toEqual([ailleurs]);
    expect(removeStaleRoots(tmp, { alive: dead })).toEqual([ici]);
    expect(existsSync(join(ailleurs, PID_FILE))).toBe(true);
    expect(existsSync(join(ancien, PID_FILE))).toBe(true);
  });

  it('globalSetup a écrit le pid de ce processus dans la racine privée, que leftovers ignore', () => {
    const root = process.env.CADENCE_TEST_TMP_ROOT!;
    expect(existsSync(join(root, PID_FILE))).toBe(true);
    expect(readFileSync(join(root, PID_FILE), 'utf8').split('\n')).toEqual([expect.stringMatching(/^\d+$/), hostname(), '']);
    expect(leftovers(root)).not.toContain(PID_FILE);
  });

  it('un lien sous la racine vers un dossier extérieur ne fait rien supprimer dehors (L45/t4)', () => {
    const dehors = mkdtempSync(join(realTmpOutsideRoot(), 'cadence-l45-dehors-'));
    try {
      mkdirSync(join(dehors, 'cadence-orchestrate-x'));
      writeFileSync(join(dehors, 'cadence-orchestrate-x', 'b.md'), 'x');
      mkdirSync(join(dehors, 'victime'));
      writeFileSync(join(dehors, 'victime', 'v'), 'x');
      chmodSync(dehors, 0o750);
      const sous = tempDir();
      symlinkSync(dehors, join(sous, 'lien'));
      // Entrée 1 : removeDryRunBriefs, le chemin lu passe par le lien.
      expect(() => removeDryRunBriefs(`    brief : ${join(sous, 'lien', 'cadence-orchestrate-x', 'b.md')}\n`)).toThrow(/hors de la racine/);
      expect(existsSync(join(dehors, 'cadence-orchestrate-x', 'b.md'))).toBe(true);
      // Entrée 2 : removeTree, racine par défaut puis racine explicite (cas d'une racine périmée).
      expect(() => removeTree(join(sous, 'lien', 'victime'))).toThrow(/hors de la racine/);
      expect(() => removeTree(join(sous, 'lien', 'victime'), sous)).toThrow(/hors de la racine/);
      expect(existsSync(join(dehors, 'victime', 'v'))).toBe(true);
      // Le lien lui-même est supprimé comme un lien ; ce qu'il désigne reste intact (droits compris).
      removeTree(sous);
      expect(existsSync(sous)).toBe(false);
      expect(existsSync(join(dehors, 'victime', 'v'))).toBe(true);
      expect(statSync(dehors).mode & 0o777).toBe(0o750);
    } finally {
      rmSync(dehors, { recursive: true, force: true });
    }
  });

  it('removeTree sur un lien de la racine ne supprime que le lien (L45/t4)', () => {
    const dehors = mkdtempSync(join(realTmpOutsideRoot(), 'cadence-l45-dehors-'));
    try {
      writeFileSync(join(dehors, 'v'), 'x');
      const lien = join(tempDir(), 'cadence-orchestrate-lien');
      symlinkSync(dehors, lien);
      removeDryRunBriefs(`    brief : ${join(lien, 'b.md')}\n`);
      expect(existsSync(lien)).toBe(false);
      expect(existsSync(join(dehors, 'v'))).toBe(true);
    } finally {
      rmSync(dehors, { recursive: true, force: true });
    }
  });

  it('removeTree refuse tout chemin hors de la racine privée', () => {
    const dehors = mkdtempSync(join(realTmpOutsideRoot(), 'cadence-hors-'));
    try {
      expect(() => removeTree(dehors)).toThrow(/hors de la racine/);
      expect(existsSync(dehors)).toBe(true);
      expect(() => removeTree(join(tempDir(), '..', '..'))).toThrow();
    } finally {
      rmSync(dehors, { recursive: true, force: true });
    }
  });
});

/** Dossier réel hors de la racine privée (le TMPDIR d'origine, conservé par le globalSetup). */
function realTmpOutsideRoot(): string {
  const real = process.env.CADENCE_TEST_REAL_TMP;
  expect(real).toBeTruthy();
  return real!;
}

describe('L360 — la racine temporaire ne dépend pas de l\'endroit où TMPDIR pointe', () => {
  /** Un dossier d'où « yaml » se résout : un node_modules/yaml dans le dossier, comme celui d'un dépôt qui contient TMPDIR. */
  function withYaml(): string {
    const dirty = tempDir();
    mkdirSync(join(dirty, 'node_modules/yaml'), { recursive: true });
    writeFileSync(join(dirty, 'node_modules/yaml/package.json'), '{"name":"yaml","main":"index.js"}\n');
    writeFileSync(join(dirty, 'node_modules/yaml/index.js'), 'module.exports = {};\n');
    return dirty;
  }

  it('R1 — un TMPDIR sous un dossier qui a node_modules/yaml est écarté : la racine part du premier candidat d\'où « yaml » ne se résout pas', () => {
    const dirty = withYaml();
    const under = join(dirty, 'sous', 'tmp');
    mkdirSync(under, { recursive: true });
    const clean = tempDir();
    expect(pickRootBase([under, clean])).toBe(clean);
  });

  it('R2 — un TMPDIR propre est gardé tel quel (premier candidat)', () => {
    const clean = tempDir();
    expect(pickRootBase([clean, tempDir()])).toBe(clean);
  });

  it('R3 — aucun candidat propre : erreur qui nomme les dossiers écartés, jamais une suite lancée sur un TMPDIR qui fausse les tests', () => {
    const dirty = withYaml();
    expect(() => pickRootBase([dirty])).toThrow(new RegExp(`yaml.*${dirty.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  });

  // L960 (porte du 09-12) : /tmp en tmpfs à 89 % de ses inodes (node-compile-cache), quatre ENOSPC dans mise-en-service.test.ts.
  it('R7 — un candidat propre sans place libre (inodes ou octets) est écarté et dit ; aucun n\'en a : le plus libre en inodes, dit aussi', () => {
    const plein = tempDir(), petit = tempDir(), large = tempDir();
    const places: Record<string, Place> = { [plein]: { inodes: 117_965, octets: 15 * 1024 ** 3 }, [petit]: { inodes: 5_000_000, octets: 1024 ** 3 }, [large]: { inodes: 5_971_525, octets: 24 * 1024 ** 3 } };
    const lignes: string[] = [];
    expect(pickRootBase([plein, petit, large], { libre: (d) => places[d], avertir: (l) => lignes.push(l) })).toBe(large);
    expect(lignes).toEqual([
      expect.stringMatching(new RegExp(`^\\[tests\\] ${plein} écarté pour la racine temporaire : 117\\s965 inodes et 15\\.0 Gio libres, il en faut 300\\s000 inodes et 2\\.0 Gio ; racine sous ${large}$`)),
      expect.stringContaining(`${petit} écarté`),
    ]);
    const seuls: string[] = [];
    expect(pickRootBase([petit, plein], { libre: (d) => places[d], avertir: (l) => seuls.push(l) })).toBe(petit);
    expect(seuls).toEqual([expect.stringContaining('des ENOSPC sont possibles')]);
    // place illisible : le candidat n'est pas écarté pour la place ; un dossier assez libre ne dit rien
    const rien: string[] = [];
    expect(pickRootBase([plein], { libre: () => null, avertir: (l) => rien.push(l) })).toBe(plein);
    expect(pickRootBase([large], { libre: (d) => places[d], avertir: (l) => rien.push(l) })).toBe(large);
    expect(rien).toEqual([]);
    expect(placeLibre(large)).toEqual({ inodes: expect.any(Number), octets: expect.any(Number) });
    expect(placeLibre(join(large, 'absent'))).toBeNull();
  });

  it('R5 — un NODE_PATH qui fournit « yaml » n\'écarte aucun candidat : seuls les node_modules des dossiers parents comptent', () => {
    const np = withYaml();
    const clean = tempDir();
    const here = dirname(fileURLToPath(import.meta.url));
    const script = join(tempDir(), 'pick-root-base.ts');
    writeFileSync(
      script,
      `import { pickRootBase } from ${JSON.stringify(join(here, 'tmp-hygiene.ts'))};\n` +
        `process.stdout.write(pickRootBase([process.argv[2]!]));\n`,
    );
    const out = execFileSync(resolve(here, '../node_modules/.bin/vite-node'), [script, clean], {
      env: { ...process.env, NODE_PATH: join(np, 'node_modules') },
      encoding: 'utf8',
    });
    expect(out.trim()).toBe(clean);
  });

  // L1032 (porte du 03-12) : un /tmp/.git vide (point de montage laissé par un bac à sable) faisait croire à scanStale que tout /tmp était
  // dans un dépôt git : 23 rouges dans clean, clean-io et session. Un candidat sous une entrée .git (dossier ou fichier) est écarté.
  it('R6 — un candidat sous une entrée .git (dossier vide ou fichier, à lui ou à un parent) est écarté et nommé ; sans .git il est gardé', () => {
    for (const entree of ['dossier', 'fichier'] as const) {
      const sale = tempDir();
      if (entree === 'dossier') mkdirSync(join(sale, '.git'));
      else writeFileSync(join(sale, '.git'), 'gitdir: /nulle-part\n');
      const dessous = join(sale, 'sous', 'tmp');
      mkdirSync(dessous, { recursive: true });
      const propre = tempDir();
      expect(pickRootBase([sale, dessous, propre]), entree).toBe(propre);
      expect(() => pickRootBase([dessous]), entree).toThrow(new RegExp(`\\.git.*${join(sale, '.git').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    }
    const propre = tempDir();
    mkdirSync(join(propre, 'git'));
    writeFileSync(join(propre, '.gitignore'), 'x\n');
    expect(pickRootBase([propre])).toBe(propre);
  });

  it('R4 — un candidat absent est sauté', () => {
    const clean = tempDir();
    expect(pickRootBase([join(clean, 'absent'), clean])).toBe(clean);
  });
});
