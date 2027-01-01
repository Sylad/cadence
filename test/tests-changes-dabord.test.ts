import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { gitSpawnSync } from '../scripts/git-tampon.mjs';
import { tempDir } from './helpers.js';
import { TestsChangesDabord, testsChanges, type Git } from './tests-changes-dabord.js';

const REPO = process.cwd();
// Vraie source : `git diff --name-only 356e223df12..91462edbb58^` de ce dépôt, soit tout ce qui a changé entre la version 3.5.0 (commit « release: 3.5.0 »)
// et le parent du correctif de L1374, écrit après le refus de la 3.6.0 (run GitHub 53119150830, trois fichiers rouges sus après 43 min).
const DIFF = readFileSync(join(REPO, 'test/fixtures/ci-l1375/fichiers-changes.txt'), 'utf8').split('\n').filter(Boolean);
const VECU = ['test/hook-pipe-corrige-l1280.test.ts', 'test/fournee-tirage-l1346.test.ts', 'test/porte-coupee-delai-l1345.test.ts'];
// De vrais tests du dépôt, inchangés depuis la 3.5.0, et un du projet « lourds ».
const INCHANGES = ['test/changelog.test.ts', 'test/deliver.test.ts'];
const LOURD = 'test/verify.test.ts';

const git = (dir: string, ...args: string[]) => {
  const r = gitSpawnSync(['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout;
};
const ecrire = (dir: string, fichiers: readonly string[], texte: string) => {
  for (const f of fichiers) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), texte);
  }
};
const VERT = "import { it } from 'vitest';\nit('vert', () => {});\n";

/** Un dépôt : les tests inchangés (plus gros, que l'ordre de vitest met devant) au tag v3.5.0, puis les fichiers `changes` dans un commit suivant. */
function depot(changes: readonly string[]): string {
  const dir = tempDir();
  git(dir, 'init', '-q');
  ecrire(dir, [...INCHANGES, LOURD], `${VERT}// ${'x'.repeat(5000)}\n`);
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'release: 3.5.0');
  git(dir, 'tag', 'v3.5.0');
  ecrire(dir, changes, VERT);
  git(dir, 'add', '-f', '.');
  git(dir, 'commit', '-qm', 'lots');
  return dir;
}

/** Le vrai vitest.config.ts, lu avec cette valeur de CI. */
const configSous = async (ci: string | undefined) => {
  vi.resetModules();
  vi.stubEnv('CI', ci);
  return (await import('../vitest.config.js')).default.test as any;
};
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe('les fichiers de test changés depuis la dernière version', () => {
  it('cas vécu : des 419 chemins du diff réel, seuls les test/*.test.ts sont gardés, les trois rouges du run 53119150830 compris', () => {
    const attendus = DIFF.filter((f) => f.startsWith('test/') && f.endsWith('.test.ts') && f.split('/').length === 2);
    expect(attendus).toHaveLength(70);
    const r = testsChanges(depot(DIFF));
    expect(r).toEqual({ tag: 'v3.5.0', fichiers: attendus });
    expect(attendus).toEqual(expect.arrayContaining(VECU));
  });

  it('sur un run de tag, HEAD porte déjà la version publiée : le diff part de la version d\'avant', () => {
    const dir = depot(VECU);
    git(dir, 'tag', 'v3.6.0');
    expect(testsChanges(dir)).toMatchObject({ tag: 'v3.5.0', fichiers: [...VECU].sort() });
  });

  it('la dernière version se lit dans l\'ordre des versions, sans les tags voisins qui n\'en sont pas', () => {
    const dir = depot(VECU);
    for (const t of ['v3.10.0', 'v3.9.0', 'v4', 'v9.0.0-rc.1', 'vitrine', '9.9.9']) git(dir, 'tag', t, 'HEAD~1');
    expect(testsChanges(dir)).toMatchObject({ tag: 'v3.10.0' });
  });

  it('un nom accentué, que git citerait, reste reconnu ; un test de sous-dossier ou de v2/ n\'est pas un test/*.test.ts', () => {
    const r = testsChanges(depot(['test/été.test.ts', 'test/fixtures/a.test.ts', 'v2/test/a.test.ts', 'test/a.test.tsx']));
    expect(r).toMatchObject({ fichiers: ['test/été.test.ts'] });
  });

  it('sans tag, hors dépôt git, ou quand le tag disparaît entre sa lecture et le diff : la raison, celle de git quand git a échoué', () => {
    const dir = depot(VECU);
    const tagRetire: Git = (racine, args) => {
      if (args[0] === 'tag') return { sortie: 'v3.5.0\n' };
      git(racine, 'tag', '-d', 'v3.5.0');
      const r = gitSpawnSync(args, { cwd: racine, encoding: 'utf8' });
      return r.status === 0 ? { sortie: r.stdout } : { echec: r.stderr.trim().split('\n')[0] };
    };
    expect(testsChanges(dir, tagRetire)).toEqual({ raison: expect.stringContaining('v3.5.0..HEAD') });
    expect(testsChanges(dir)).toEqual({ raison: 'aucun tag de version v<x.y.z> avant HEAD' });
    expect(testsChanges(tempDir())).toEqual({ raison: expect.stringContaining('not a git repository') });
  });
});

describe('l\'ordre joué par un vrai vitest', () => {
  /**
   * Joue les deux projets avec un seul worker, et rend les fichiers dans l'ordre où ils ont tourné. Groupes 1 et 2, pas 0 et 1 : vitest joue en dernier
   * un projet de groupe 0 à un seul worker (cas absent de la CI, qui en a plusieurs).
   */
  function jouer(dir: string, bail = 0): { ordre: string[]; code: number | null; sortie: string } {
    symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'));
    writeFileSync(join(dir, 'note.ts'), `import { appendFileSync } from 'node:fs';\nimport { expect } from 'vitest';\nappendFileSync(${JSON.stringify(join(dir, 'ordre'))}, expect.getState().testPath + '\\n');\n`);
    writeFileSync(join(dir, 'vitest.config.ts'), `import { TestsChangesDabord } from ${JSON.stringify(join(REPO, 'test/tests-changes-dabord.ts'))};
const lourds = [${JSON.stringify(LOURD)}];
const commun = { setupFiles: ['note.ts'], maxWorkers: 1, bail: ${bail} };
export default { cacheDir: 'cache', test: { sequence: { sequencer: TestsChangesDabord }, projects: [
  { test: { ...commun, name: 'principal', include: ['test/*.test.ts'], exclude: lourds, sequence: { groupOrder: 1 } } },
  { test: { ...commun, name: 'lourds', include: lourds, pool: 'forks', isolate: false, sequence: { groupOrder: 2 } } },
] } };\n`);
    const r = spawnSync(process.execPath, [join(REPO, 'node_modules/vitest/vitest.mjs'), 'run', '--reporter=default'], { cwd: dir, encoding: 'utf8', timeout: 120_000 });
    const ordre = readFileSync(join(dir, 'ordre'), 'utf8').split('\n').filter(Boolean).map((f) => f.slice(f.lastIndexOf('/test/') + 1));
    return { ordre, code: r.status, sortie: r.stdout + r.stderr };
  }

  it('les trois fichiers du cas vécu passent devant les inchangés, chacun une fois ; « lourds » reste dernier, même changé', () => {
    const r = jouer(depot([...VECU, LOURD]));
    expect(r.code, r.sortie).toBe(0);
    expect(r.ordre.slice(0, 3).sort()).toEqual([...VECU].sort());
    expect(r.ordre.slice(3, 5).sort()).toEqual([...INCHANGES].sort());
    expect(r.ordre.slice(5)).toEqual([LOURD]);
    expect(r.sortie).toContain("[tests] 3 fichier(s) changé(s) depuis v3.5.0 joué(s) d'abord (L1375)");
  }, 150_000);

  it('sans tag : l\'ordre ordinaire de vitest (les plus gros devant), la suite verte et la raison dite', () => {
    const dir = depot(VECU);
    git(dir, 'tag', '-d', 'v3.5.0');
    const r = jouer(dir);
    expect(r.code, r.sortie).toBe(0);
    expect(r.ordre.slice(0, 2).sort()).toEqual([...INCHANGES].sort());
    expect(r.ordre.slice(2, 5).sort()).toEqual([...VECU].sort());
    expect(r.ordre.slice(5)).toEqual([LOURD]);
    expect(r.sortie).toContain('[tests] ordre ordinaire, tests changés inconnus : aucun tag de version');
  }, 150_000);

  // Vraie source : le rouge de la CI de main au sha 719a6959d (run GitHub 53157020189), noté au plan (.cadence/raf.yaml, L1393) : ce fichier, ces valeurs.
  const ROUGE = 'test/fichiers-joues-l1003.test.ts';
  const UN_ROUGE = "import { expect, it } from 'vitest';\nit('R7', () => { expect(['test/copies-tenues.test.ts']).toEqual([]); });\n";

  it('un seul test rouge, avec le bail de vitest.config.ts sous CI=true : le fichier suivant n\'est pas joué (L1395) ; avec 3, tous le seraient', async () => {
    const { bail } = (await configSous('true')).projects[0].test;
    const avec = (valeur: number) => {
      const dir = depot([ROUGE]);
      writeFileSync(join(dir, ROUGE), UN_ROUGE);
      return jouer(dir, valeur);
    };
    const r = avec(bail);
    expect(r.code, r.sortie).toBe(1);
    expect(r.ordre, r.sortie).toEqual([ROUGE]);
    const trois = avec(3);
    expect(trois.code, trois.sortie).toBe(1);
    expect([...trois.ordre].sort()).toEqual([ROUGE, ...INCHANGES, LOURD].sort());
  }, 300_000);
});

describe('vitest.config.ts', () => {
  it('CI=true : bail 1 dans chaque projet (vitest ne transmet pas celui de la racine), tri branché à la racine, « lourds » après « principal »', async () => {
    const t = await configSous('true');
    expect([t.bail, ...t.projects.map((p: any) => p.test.bail)]).toEqual([1, 1, 1]);
    expect(t.sequence.sequencer.name).toBe(TestsChangesDabord.name);
    expect(t.projects.map((p: any) => [p.test.name, p.test.sequence.groupOrder])).toEqual([['principal', 0], ['lourds', 1]]);
  });

  it.each([undefined, '', 'false', '1'])('CI=%j : bail 0 et l\'ordre de vitest', async (ci) => {
    const t = await configSous(ci);
    expect([t.bail, ...t.projects.map((p: any) => p.test.bail)]).toEqual([0, 0, 0]);
    expect(t.sequence).toBeUndefined();
  });
});

it('après une suite rouge, aucune étape de la CI ne continue : ni condition qui passe outre un échec, ni échec toléré ; npm attend le vert (L1395)', () => {
  type Tache = { needs?: string; if?: string; 'continue-on-error'?: unknown; steps?: Tache[] };
  const jobs = ['tests.yml', 'publish.yml'].map((f) => (parse(readFileSync(join(REPO, '.github/workflows', f), 'utf8')) as { jobs: Record<string, Tache> }).jobs);
  const taches = jobs.flatMap((j) => Object.values(j)).flatMap((t) => [t, ...(t.steps ?? [])]);
  // sans always(), failure(), cancelled() ni success() dans sa condition, GitHub saute l'étape dès qu'une précédente est rouge
  const passeOutre = (t: Tache) => /\b(always|failure|cancelled|success)\s*\(/i.test(String(t.if ?? '')) || (t['continue-on-error'] ?? false) !== false;
  for (const si of ['always()', '${{ failure() }}', '!cancelled()', "success() || github.ref_type == 'branch'", 'Always ()']) expect(passeOutre({ if: si }), si).toBe(true);
  expect(passeOutre({ 'continue-on-error': true })).toBe(true);
  expect(taches.filter(passeOutre)).toEqual([]);
  expect(jobs[1]!.publish!.needs).toBe('node-minimal');
});

it('tests.yml joue la suite par une étape sans nom « npm test », que GitHub appelle « Run npm test » : scripts/suite-verte.mjs lit ce nom', () => {
  const etapes = readFileSync(join(REPO, '.github/workflows/tests.yml'), 'utf8').split('\n').filter((l) => /^ {6}- run: npm test$/.test(l));
  expect(etapes).toHaveLength(1);
  expect(readFileSync(join(REPO, 'scripts/suite-verte.mjs'), 'utf8')).toContain("const ETAPE = 'Run npm test';");
});
