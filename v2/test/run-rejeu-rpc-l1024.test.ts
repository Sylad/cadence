// L1024 (étude L1019 § 6, 7 passes « L1001-like ») : une porte rouge du seul « Timeout calling "onTaskUpdate" », l'appel interne de vitest qui expire
// sous la charge, ne nomme aucun test ; rien n'était rejoué et une passe de correction partait sans rien à corriger. Les fichiers en cours lors de
// l'erreur (« This error originated in ») sont rejoués une fois, entiers, à workers réduits : verts, la porte passe sans correction ; rouges, correction.
import { execFileSync } from 'node:child_process';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VARIABLES_AGENT } from '../../scripts/rouges-porte.mjs';
import { fichiersEnCoursRpc, jouerRejeu, rejeuDeLaCommande, rejouerRouges, WORKERS_REDUITS, type Joue } from '../../scripts/rejeu-rouges.mjs';
import { executerRun, type Etat } from '../src/run/run.js';
import { ligneSensible } from '../src/run/rejeu.js';
import { commite, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

/** La section « Unhandled Errors » de vitest 4, une erreur par entrée : [message, fichier en cours (ou null)]. */
function erreurs(liste: [string, string | null][]): string {
  const blocs = liste.map(([m, f]) => `⎯⎯⎯⎯ Unhandled Rejection ⎯⎯⎯⎯⎯
Error: ${m}
 ❯ Timeout._onTimeout node_modules/vitest/dist/chunks/index.Chj8NDwU.js:66:63
${f ? `\nThis error originated in "${f}" test file. It doesn't mean the error was thrown inside the file itself, but while it was running.` : ''}`);
  return `
⎯⎯⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯⎯⎯

Vitest caught ${liste.length} unhandled error${liste.length > 1 ? 's' : ''} during the test run.
This might cause false positive tests. Resolve unhandled errors to make sure your tests are not affected.

${blocs.join('\n')}
⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯

 Test Files  2 passed (2)
      Tests  5 passed (5)
     Errors  ${liste.length} error${liste.length > 1 ? 's' : ''}
`;
}
const RPC4 = '[birpc] timeout on calling "onTaskUpdate"';
const RPC3 = '[vitest-worker]: Timeout calling "onTaskUpdate" with "[]"';
const joue = (code: number, sortie: string): Joue => ({ code, sortie, ms: 1500 });

describe('les fichiers en cours lors d\'un appel interne de vitest expiré (L1024)', () => {
  it('vitest 4 et 3 : chaque erreur RPC nomme son fichier, sans doublon ; l\'appel est dit', () => {
    expect(fichiersEnCoursRpc(erreurs([[RPC4, 'test/a.test.ts']]))).toEqual({ fichiers: ['test/a.test.ts'], appel: 'Timeout calling "onTaskUpdate"' });
    expect(fichiersEnCoursRpc(erreurs([[RPC3, 'a.test.ts'], [RPC4, 'b.test.ts'], [RPC4, 'a.test.ts']]))?.fichiers).toEqual(['a.test.ts', 'b.test.ts']);
    expect(fichiersEnCoursRpc(erreurs([['[birpc] timeout on calling "onCollected"', 'a.test.ts']]))?.appel).toBe('Timeout calling "onCollected"');
  });
  it('rien à rejouer : une autre erreur non gérée, une erreur sans fichier en cours, un compte qui ne tombe pas juste, un autre échec sans nom', () => {
    expect(fichiersEnCoursRpc(erreurs([[RPC4, 'a.test.ts'], ['TypeError: x is not a function', 'b.test.ts']]))).toBeNull();
    expect(fichiersEnCoursRpc(erreurs([[RPC4, null]]))).toBeNull();
    expect(fichiersEnCoursRpc(erreurs([[RPC4, 'a.test.ts']]).replace('caught 1 unhandled error', 'caught 2 unhandled errors'))).toBeNull();
    expect(fichiersEnCoursRpc(`${erreurs([[RPC4, 'a.test.ts']])} FAIL  c.test.ts [ c.test.ts ]\n`)).toBeNull();
    expect(fichiersEnCoursRpc(`${erreurs([[RPC4, 'a.test.ts']])}ERROR: Coverage for lines (80%) does not meet global threshold (90%)\n`)).toBeNull();
    expect(fichiersEnCoursRpc(' FAIL  a.test.ts > s > c\n')).toBeNull();
  });
});

describe('rejeu des fichiers en cours (L1024)', () => {
  const r = rejeuDeLaCommande('npx vitest run', undefined, '/nulle-part');
  it('chaque fichier en cours rejoué une fois, entier, à workers réduits ; vert : sensible, avec l\'appel expiré', () => {
    const vus: [string, unknown][] = [];
    const j = rejouerRouges(erreurs([[RPC4, 'test/a.test.ts'], [RPC4, 'test/b.test.ts']]), r, (c, o) => {
      vus.push([c, o]);
      return joue(0, ` ✓ ${c.split(' ').pop()} (3 tests)\n Tests  3 passed (3)`);
    });
    expect(vus).toEqual([['npx vitest run test/a.test.ts', { workers: WORKERS_REDUITS }], ['npx vitest run test/b.test.ts', { workers: WORKERS_REDUITS }]]);
    expect(WORKERS_REDUITS).toBe(1);
    expect(j).toEqual({ sensibles: [
      { test: 'test/a.test.ts', ms: 1500, erreur: 'Timeout calling "onTaskUpdate"' },
      { test: 'test/b.test.ts', ms: 1500, erreur: 'Timeout calling "onTaskUpdate"' },
    ], rouges: [] });
  });
  it('rouge au rejeu (une erreur encore, aucun test réussi) : le fichier reste rouge ; un rouge nommé à côté est rejoué comme avant', () => {
    const sortie = `${erreurs([[RPC4, 'a.test.ts']])} FAIL  b.test.ts > s > c\n`;
    const vus: [string, unknown][] = [];
    const j = rejouerRouges(sortie, r, (c, o) => { vus.push([c, o]); return c.endsWith('a.test.ts') ? joue(1, erreurs([[RPC4, 'a.test.ts']])) : joue(0, ' ✓ b.test.ts\n Tests  1 passed (1)'); });
    expect(vus).toEqual([['npx vitest run a.test.ts', { workers: 1 }], ['npx vitest run b.test.ts', undefined]]);
    expect(j).toEqual({ sensibles: [{ test: 'b.test.ts > s > c', ms: 1500 }], rouges: ['a.test.ts'] });
  });
  it('une autre erreur non gérée : rien n\'est rejoué, la raison d\'avant est dite ; sans façon de filtrer, le fichier en cours reste rouge et la raison est dite', () => {
    const jamais = () => { throw new Error('rejoué'); };
    expect(rejouerRouges(erreurs([['TypeError: x', 'a.test.ts']]), r, jamais).raison).toMatch(/ne rattache à aucun test/);
    expect(rejouerRouges(erreurs([[RPC4, 'a.test.ts']]), rejeuDeLaCommande('make', undefined, '/x'), jamais))
      .toMatchObject({ sensibles: [], rouges: ['a.test.ts'], raison: expect.stringMatching(/lanceur non reconnu/) });
  });
  it('la ligne du journal dit le fichier, l\'appel expiré et le lot', () => {
    expect(ligneSensible({ test: 'a.test.ts', ms: 2100, commande: 'npx vitest run', erreur: 'Timeout calling "onTaskUpdate"' }))
      .toBe('fichier sensible à la charge : a.test.ts — en cours lors de l\'erreur vitest non rattachée à un test « Timeout calling "onTaskUpdate" », vert rejoué seul à 1 worker (2.1 s) : compté vert, aucune correction pour lui (L1024)');
  });
});

describe('avec un vrai vitest (L1024)', () => {
  // GITHUB_ACTIONS ajoute le rapporteur github-actions au vitest du test : sa sortie n'est plus celle d'une porte locale (CI de publication 3.2.0)
  beforeEach(() => { for (const v of [...VARIABLES_AGENT, 'GITHUB_ACTIONS']) vi.stubEnv(v, undefined); });
  afterEach(() => vi.unstubAllEnvs());

  it('l\'erreur RPC lancée pendant un test rougit la suite sans nommer de test ; le fichier en cours, vert rejoué, est sensible', () => {
    const d = dossierTemp('rejeu-rpc-');
    symlinkSync(join(import.meta.dirname, '..', '..', 'node_modules'), join(d, 'node_modules'));
    writeFileSync(join(d, 'vitest.config.mjs'), 'export default {};\n');
    // la 1re fois seulement, la rejection que le worker de vitest lève quand son appel onTaskUpdate expire
    writeFileSync(join(d, 'a.test.ts'), `import { existsSync, writeFileSync } from 'node:fs';\nimport { expect, it } from 'vitest';
it('long', async () => {
  if (!existsSync('vu')) { writeFileSync('vu', ''); void Promise.reject(new Error('${RPC4.replaceAll('"', '\\"')}')); }
  await new Promise((r) => setTimeout(r, 50));
  expect(1).toBe(1);
});\n`);
    writeFileSync(join(d, 'b.test.ts'), `import { expect, it } from 'vitest';\nit('autre', () => expect(1).toBe(1));\n`);
    const { FORCE_COLOR: _f, ...env } = process.env;
    let suite = '';
    try { execFileSync('npx', ['vitest', 'run'], { cwd: d, env: { ...env, NO_COLOR: '1' }, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { suite = `${(e as { stdout: string }).stdout}${(e as { stderr: string }).stderr}`; }
    expect(suite).toContain('This error originated in "a.test.ts"');
    const workers: unknown[] = [];
    const j = rejouerRouges(suite, rejeuDeLaCommande('npx vitest run', undefined, d), (c, o) => { workers.push(o?.workers); return jouerRejeu(c, d, null, o); });
    expect(workers).toEqual([1]);
    expect(j).toEqual({ sensibles: [{ test: 'a.test.ts', ms: expect.any(Number), erreur: 'Timeout calling "onTaskUpdate"' }], rouges: [] });
  }, 60_000);
});

/** Un dépôt dont la porte est un faux lanceur : sans argument il imprime l'erreur RPC (fichier en cours a.test.ts) ; avec un fichier il le rejoue
 * (`seul` : code 0 ou 1) et écrit les workers reçus dans workers.txt. */
function depotRpc(seul: 0 | 1): string {
  const r = dossierTemp('run-rpc-'), repo = join(r, 'projet');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'suite.txt'), erreurs([[RPC4, 'a.test.ts']]));
  writeFileSync(join(repo, 'lanceur.sh'), `if [ -f fait.txt ]; then echo ' Tests  3 passed (3)'; exit 0; fi
if [ $# -eq 0 ]; then cat suite.txt; exit 1; fi
echo "$CADENCE_TEST_WORKERS" > ../workers.txt
if [ ${seul} -eq 0 ]; then echo " ✓ $1 (3 tests)"; echo ' Tests  3 passed (3)'; exit 0; fi
cat suite.txt; exit 1\n`);
  writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: bash lanceur.sh\n  testReplay: bash lanceur.sh {files}\n');
  git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
  return repo;
}
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;

describe('cadence run : une porte rouge du seul appel interne expiré ne lance plus de correction (L1024, mesure : 0 passe L1001-like)', () => {
  it('fichier en cours vert rejoué à 1 worker : porte verte, aucune passe de correction, dit au journal, à l\'état et au détail', () => {
    const repo = depotRpc(0), { l, out } = io(), appels: unknown[] = [];
    const e = relire(executerRun({ repo, demande: 'x', exec: fauxClaude([commite('autre.txt')], appels as never), out }));
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(1); // la session du travail seule
    expect(e.corrections).toBeUndefined();
    expect(e.sensibles_charge).toEqual([{ test: 'a.test.ts', ms: expect.any(Number), commande: 'bash lanceur.sh', erreur: 'Timeout calling "onTaskUpdate"' }]);
    expect(readFileSync(join(e.worktree, '..', 'workers.txt'), 'utf8').trim()).toBe('1');
    const ligne = /fichier sensible à la charge : a\.test\.ts — en cours lors de l'erreur vitest non rattachée à un test « Timeout calling "onTaskUpdate" », vert rejoué seul à 1 worker \(\d+\.\d s\) : compté vert, aucune correction pour lui \(L1024\)/;
    expect(l.join('\n')).toMatch(ligne);
    expect(e.detail).toMatch(ligne);
  });
  it('rouge au rejeu aussi : correction comme avant, la sortie rendue dit le fichier encore rouge', () => {
    const repo = depotRpc(1), { out } = io();
    const e = relire(executerRun({ repo, demande: 'x', exec: fauxClaude([commite('autre.txt'), commite('fait.txt')]), out }));
    expect(e.sensibles_charge).toBeUndefined();
    expect(e.corrections).toHaveLength(1);
    expect(e.corrections![0].rouge).toContain('encore rouge(s) seul(s) : a.test.ts');
  });
});
