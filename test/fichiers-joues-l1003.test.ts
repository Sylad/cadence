import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rejouerRouges } from '../scripts/rejeu-rouges.mjs';
import { JOURNAL_ENV, comparer, lireJournal, messageRestes, noterFichierJoue, suiteComplete } from './fichiers-joues.js';
import { tempDir } from './helpers.js';

const REPO = process.cwd();
const MODULE = join(REPO, 'test', 'fichiers-joues.ts');

describe('L1003 — fichiers joués par la porte = fichiers de test déclarés', () => {
  it('R1 — seule la suite complète est comparée : `vitest run` sans filtre, options de réglage permises', () => {
    expect(suiteComplete(['run'])).toBe(true);
    expect(suiteComplete(['run', '--reporter=json', '--outputFile=/tmp/x.json', '--maxWorkers=3'])).toBe(true);
    // rejeu d'un rouge (porte.testReplay), fast gate, liste, watch, projet ou nom de test : pas la suite complète
    expect(suiteComplete(['run', 'test/a.test.ts'])).toBe(false);
    expect(suiteComplete(['run', '--minWorkers=1', '--maxWorkers=1', 'test/a.test.ts'])).toBe(false);
    expect(suiteComplete(['run', '--maxWorkers', '3'])).toBe(false); // valeur séparée : prise pour un filtre, le contrôle se tait
    expect(suiteComplete(['related', 'src/a.ts'])).toBe(false);
    expect(suiteComplete(['list', '--filesOnly'])).toBe(false);
    expect(suiteComplete([])).toBe(false);
    for (const o of ['--project=lourds', '--project', '-t', '--testNamePattern=x', '--changed', '--shard=1/2', '--bail=1', '--watch']) {
      expect(suiteComplete(['run', o]), o).toBe(false);
    }
  });

  it('R2 — comparer nomme chaque fichier déclaré absent du journal ; un doublon compte une fois, un fichier non déclaré est ignoré', () => {
    const d = (f: string) => join(REPO, f);
    const declares = ['test/a.test.ts', 'test/b.test.ts', 'test/lourd.test.ts'].map(d);
    expect(comparer(REPO, declares, declares)).toEqual({ ligne: '[tests] 3 fichier(s) de test joué(s) sur 3 déclaré(s) (L1003)', manquants: [] });
    const r = comparer(REPO, declares, [d('test/a.test.ts'), d('test/a.test.ts'), d('test/b.test.ts'), '/ailleurs/imbrique.test.ts']);
    expect(r.manquants).toEqual(['test/lourd.test.ts']);
    expect(r.ligne).toContain('2 fichier(s) de test joué(s) sur 3 déclaré(s)');
  });

  it('R3 — le journal : une ligne par fichier noté, rien sans journal posé ni sans chemin', () => {
    const journal = join(tempDir(), 'journal');
    noterFichierJoue('/x/a.test.ts', { [JOURNAL_ENV]: journal });
    noterFichierJoue(undefined, { [JOURNAL_ENV]: journal });
    noterFichierJoue('/x/b.test.ts', {});
    noterFichierJoue('/x/c.test.ts', { [JOURNAL_ENV]: journal });
    expect(lireJournal(journal)).toEqual(['/x/a.test.ts', '/x/c.test.ts']);
    expect(lireJournal(join(tempDir(), 'absent'))).toEqual([]);
  });

  /**
   * Une suite à deux projets comme vitest.config.ts (« lourds » : un seul fork, isolate false), branchée sur le même journal et le même contrôle
   * de fin de run que test/setup-env.ts et test/global-setup.ts.
   */
  function suiteMiniature(lourd: string, bail = 0): string {
    const dir = tempDir();
    symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'), 'dir');
    writeFileSync(
      join(dir, 'vitest.config.mjs'),
      `// L1149 : ordre fixé (groupe, puis chemin). Celui de vitest dépend de son cache de tailles : sous charge, d (qui tue le fork partagé) passait avant c.
const ordre = (a, b) => a.project.config.sequence.groupOrder - b.project.config.sequence.groupOrder || (a.moduleId < b.moduleId ? -1 : 1);
class ParChemin { async shard(f) { return f; } async sort(f) { return [...f].sort(ordre); } }
export default { test: { globalSetup: ['gs.ts'], sequence: { sequencer: ParChemin }, projects: [
        { test: { bail: ${bail}, name: 'principal', include: ['p/*.test.mjs'], setupFiles: ['se.ts'], sequence: { groupOrder: 0 } } },
        { test: { bail: ${bail}, name: 'lourds', include: ['l/*.test.mjs'], setupFiles: ['se.ts'], pool: 'forks', maxWorkers: 1, isolate: false, sequence: { groupOrder: 1 } } },
      ] } };\n`,
    );
    writeFileSync(
      join(dir, 'gs.ts'),
      `import { join } from 'node:path';
import { JOURNAL_ENV, controlerFichiersJoues, lireJournal, suiteComplete, suivreBail } from ${JSON.stringify(MODULE)};
export default function setup(project) {
  const journal = join(${JSON.stringify(dir)}, 'journal');
  process.env[JOURNAL_ENV] = journal;
  const complete = suiteComplete(process.argv.slice(2));
  const arreteeParBail = suivreBail(project);
  return async () => {
    const e = await controlerFichiersJoues({ racine: ${JSON.stringify(dir)}, project, complete, joues: lireJournal(journal), arreteeParBail: arreteeParBail() });
    if (e) throw new Error(e);
  };
}\n`,
    );
    writeFileSync(
      join(dir, 'se.ts'),
      `import { afterAll, expect } from 'vitest';\nimport { noterFichierJoue } from ${JSON.stringify(MODULE)};\nafterAll(() => noterFichierJoue(expect.getState().testPath));\n`,
    );
    const vert = `import { it, expect } from 'vitest';\nit('vert', () => expect(1).toBe(1));\n`;
    for (const f of ['p/a.test.mjs', 'p/b.test.mjs', 'l/c.test.mjs']) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), vert);
    }
    writeFileSync(join(dir, 'l/d.test.mjs'), lourd);
    return dir;
  }
  const vitest = (dir: string, args: string[]) => {
    const r = spawnSync(process.execPath, [join(REPO, 'node_modules/vitest/vitest.mjs'), ...args, '--reporter=default'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 120_000,
      env: { ...process.env, [JOURNAL_ENV]: '', CI: '1', AI_AGENT: '', CLAUDECODE: '' },
    });
    return { code: r.status, sortie: `${r.stdout}${r.stderr}` };
  };

  it('R4 — suite complète jouée : la fin de run compte les fichiers des deux projets, « lourds » compris, et passe', () => {
    const dir = suiteMiniature(`import { it, expect } from 'vitest';\nit('vert', () => expect(1).toBe(1));\n`);
    const r = vitest(dir, ['run']);
    expect(r.sortie).toContain('[tests] 4 fichier(s) de test joué(s) sur 4 déclaré(s) (L1003)');
    expect(r.code, r.sortie).toBe(0);
    expect(readFileSync(join(dir, 'journal'), 'utf8').split('\n').filter(Boolean)).toHaveLength(4);
  }, 150_000);

  it('R5 — un fichier « lourd » qui ne va pas au bout (son processus tué) rougit la suite et la fin de run le nomme', () => {
    const dir = suiteMiniature(`import { it } from 'vitest';\nit('tue son fork', () => { process.kill(process.pid, 'SIGKILL'); });\n`);
    const r = vitest(dir, ['run']);
    expect(r.code).not.toBe(0);
    expect(r.sortie).toMatch(/3 fichier\(s\) de test joué\(s\) sur 4 déclaré\(s\)[^\n]*non joué/);
    expect(r.sortie).toMatch(/^\s+l\/d\.test\.mjs$/m);
  }, 150_000);

  it('R6 — un rejeu restreint (un fichier) ne compare rien : pas de ligne de compte, pas de rouge pour les fichiers non demandés', () => {
    const dir = suiteMiniature(`import { it, expect } from 'vitest';\nit('vert', () => expect(1).toBe(1));\n`);
    const r = vitest(dir, ['run', 'p/a.test.mjs']);
    expect(r.code, r.sortie).toBe(0);
    expect(r.sortie).not.toContain('(L1003)');
  }, 150_000);

  // espacés : vitest compte les rouges d'après des rapports envoyés par paquets, trois rouges instantanés d'un même fichier ne l'arrêteraient pas
  const ROUGES = `import { it, expect } from 'vitest';\nfor (const n of [1, 2, 3, 4]) it('rouge ' + n, async () => { await new Promise((r) => setTimeout(r, 1000)); expect(1).toBe(2); });\n`;
  const LONG = `import { it } from 'vitest';\nfor (const n of [1, 2, 3, 4, 5, 6, 7, 8]) it('long ' + n, () => new Promise((r) => setTimeout(r, 800)));\n`;
  const VERT = `import { it } from 'vitest';\nit('vert', () => {});\n`;

  it('une suite que bail arrête (L1375) le dit, sans nommer les fichiers qui n\'ont pas eu leur tour, et le rejeu de la porte n\'en excuse aucun rouge', () => {
    const dir = suiteMiniature(VERT, 3);
    writeFileSync(join(dir, 'p/a.test.mjs'), ROUGES);
    writeFileSync(join(dir, 'p/b.test.mjs'), LONG);
    const r = vitest(dir, ['run']);
    expect(r.code, r.sortie).toBe(1);
    expect(r.sortie).toContain('[tests] suite arrêtée tôt sur ses tests rouges (bail, L1375) : 2 fichier(s) de test sur 4 n\'ont pas eu leur tour, d\'autres ont pu être coupés en route');
    expect(r.sortie).not.toContain('non joué');
    expect(r.sortie).toMatch(/Tests .*2 failed.*skipped/); // b, en cours, est coupé lui aussi
    // CI=true exportée jusqu'à une porte locale : les rouges verts seuls y rendraient verte une suite à peine jouée
    const rejoue = rejouerRouges(r.sortie, { forme: 'essai', cible: () => ({ commande: 'true', fichier: null }) }, () => { throw new Error('un rouge a été rejoué'); });
    expect(rejoue.raison).toContain('ne rattache à aucun test');
    expect(rejoue.sensibles).toEqual([]);
  }, 150_000);

  it('bail tombé quand tous les fichiers ont commencé : la suite coupée ne se dit pas complète (L1375)', () => {
    const dir = suiteMiniature(VERT, 3);
    for (const f of ['p/b.test.mjs', 'l/c.test.mjs', 'l/d.test.mjs']) rmSync(join(dir, f));
    writeFileSync(join(dir, 'p/a.test.mjs'), ROUGES);
    const r = vitest(dir, ['run']);
    expect(r.code, r.sortie).toBe(1);
    expect(r.sortie).toContain('suite arrêtée tôt sur ses tests rouges (bail, L1375) : 0 fichier(s) de test sur 1 ');
    expect(r.sortie).not.toContain('joué(s) sur 1 déclaré(s)');
  }, 150_000);

  it('dossiers temporaires restés : un rouge qui les nomme, sauf quand bail a arrêté la suite avant son ménage (L1375)', () => {
    // restes réels : suite de cadence arrêtée par bail 3 sur un test rouge posé exprès, 01-01-2027 (7 dossiers de tests coupés en route, aucun fautif)
    const restes = ['cadence-6tFMED', 'golden-cache-node-2gxMZp', 'l1051-tmpdir-TlWkhY'];
    const dites: string[] = [];
    const dire = (l: string) => dites.push(l);
    expect(messageRestes(restes, false, dire)).toMatch(/^La suite laisse 3 dossier[^]*golden-cache-node-2gxMZp[^]*tempDir\(\)/);
    expect(messageRestes([], true, dire)).toBeNull();
    expect(dites).toEqual([]);
    expect(messageRestes(restes, true, dire)).toBeNull();
    expect(dites).toEqual([expect.stringContaining('3 dossier(s)/fichier(s) temporaire(s) supprimé(s) sans être jugé(s)')]);
  });

  it('R7 — aucun fichier n\'est entièrement conditionnel : sans navigateur il serait sauté en entier, donc « non joué » (31-12, L1314)', () => {
    const fichiers = ['test', 'v2/test'].flatMap((d) => readdirSync(join(REPO, d)).filter((f) => f.endsWith('.test.ts')).map((f) => `${d}/${f}`));
    const sautes = fichiers.filter((f) => {
      const t = readFileSync(join(REPO, f), 'utf8');
      return /^(describe|it|test)\.(skipIf|runIf)\(/m.test(t) && !/^(describe|it|test)(\.each\(.*|\.concurrent|\.sequential)?\(/m.test(t);
    });
    expect(sautes).toEqual([]);
  });
});
