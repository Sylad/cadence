import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleDuTexte, REFUS_ANCIENNE_CLE, REFUS_DEUX_CLES } from '../scripts/cle-porte.mjs';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { recordVerdict } from '../src/porte/gate-verdict.js';
import { ciParityGaps, ciParityText } from '../src/porte/ci-parity.js';
import { noTestGate, noTestText } from '../src/porte/no-test.js';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

// L1040/t1 (revue r1 de L1040) : la clé orchestrate: refusée ne laisse plus passer le pre-push en silence, la fumée de release écrit porte:,
// et les lecteurs qui avalaient le refus (cadence suivant, porte de tests absente, parité porte ↔ CI) le disent en nommant cadence migrate.

const fileHome = process.env.CADENCE_HOME;
let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
  cleanupTempDirs();
});

const ZERO = '0'.repeat(40);
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

async function cli(dir: string, stdin: string, env: Record<string, string>, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-05', HOME: home, ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-05T10:00:00'), stdin: () => stdin });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Dépôt à deux commits dont cadence.yaml est `yaml` ; rend la tête et son parent. */
function depot(yaml: string) {
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), yaml);
  writeFileSync(join(repo, 'a.txt'), '1\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  const first = git(repo, 'rev-parse', 'HEAD');
  writeFileSync(join(repo, 'a.txt'), '2\n');
  git(repo, 'commit', '-qam', 'deux');
  return { repo, first, head: git(repo, 'rev-parse', 'HEAD') };
}

const push = (sha: string, remote = ZERO, ref = 'refs/heads/main') => `${ref} ${sha} ${ref} ${remote}\n`;
const ANCIENNE = 'orchestrate:\n  test: "false"\n';

describe('pre-push : orchestrate: refusée refuse le push, jamais une config illisible qui passe (L1040/t1, bloquant 1)', () => {
  it('orchestrate: seule, sha sans verdict : refus (code 3) qui dit le refus de la clé et nomme cadence migrate', async () => {
    const { repo, first, head } = depot(ANCIENNE);
    const r = await cli(repo, push(head, first), {}, 'hook', 'pre-push');
    expect(r.code).toBe(3);
    expect(r.err).toContain('push refusé');
    expect(r.err).toContain(REFUS_ANCIENNE_CLE);
    expect(r.err).toContain('cadence migrate');
    expect(r.err).toContain('CADENCE_PUSH_UNGATED=1');
  });

  it('orchestrate: seule et un verdict vert noté pour ce sha (une cadence d\'avant 3.1.0) : refusé quand même, la clé n\'est pas lue', async () => {
    const { repo, first, head } = depot(ANCIENNE);
    recordVerdict(repo, head, 0, new Date('2026-12-05T09:00:00'));
    const r = await cli(repo, push(head, first), {}, 'hook', 'pre-push');
    expect(r.code).toBe(3);
    expect(r.err).toContain('cadence migrate');
  });

  it('la même config sous porte: et un verdict vert : le push passe (le refus ne vient que de l\'ancienne clé)', async () => {
    const { repo, first, head } = depot('porte:\n  test: "false"\n');
    recordVerdict(repo, head, 0, new Date('2026-12-05T09:00:00'));
    const r = await cli(repo, push(head, first), {}, 'hook', 'pre-push');
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
  });

  it('porte: et orchestrate: ensemble : refusé aussi, avec la fusion à la main', async () => {
    const { repo, first, head } = depot('porte:\n  test: "true"\norchestrate:\n  test: "false"\n');
    recordVerdict(repo, head, 0, new Date('2026-12-05T09:00:00'));
    const r = await cli(repo, push(head, first), {}, 'hook', 'pre-push');
    expect(r.code).toBe(3);
    expect(r.err).toContain(REFUS_DEUX_CLES);
  });

  it('CADENCE_PUSH_UNGATED=1 passe outre, et le dit', async () => {
    const { repo, first, head } = depot(ANCIENNE);
    const r = await cli(repo, push(head, first), { CADENCE_PUSH_UNGATED: '1' }, 'hook', 'pre-push');
    expect(r.code).toBe(0);
    expect(r.err).toContain('push passé outre');
    expect(r.err).toContain('cadence migrate');
  });

  it('rien à pousser d\'une branche (un tag, une suppression) : passe, comme sous porte:', async () => {
    const { repo, head } = depot(ANCIENNE);
    expect((await cli(repo, push(head, ZERO, 'refs/tags/v1'), {}, 'hook', 'pre-push')).code).toBe(0);
    expect((await cli(repo, `refs/heads/vieille ${ZERO} refs/heads/vieille ${head}\n`, {}, 'hook', 'pre-push')).code).toBe(0);
  });

  it('une porte: que la lecture refuse pour une autre raison (test: 3) laisse toujours passer (règle du hook inchangée)', async () => {
    const { repo, first, head } = depot('porte:\n  test: 3\n');
    expect(() => readPorteConfig(join(repo, 'cadence.yaml'))).toThrow();
    expect((await cli(repo, push(head, first), {}, 'hook', 'pre-push')).code).toBe(0);
  });
});

describe('fumée de release : aucun script de fumée n\'écrit orchestrate: (L1040/t1, bloquant 2)', () => {
  const dir = join(import.meta.dirname, '..', 'scripts', 'fumee');

  it('run-leger.sh écrit un cadence.yaml que la porte de cadence run lit : porte: avec son test, aucun refus', () => {
    const texte = readFileSync(join(dir, 'run-leger.sh'), 'utf8');
    const m = /printf '([^']*)' > cadence\.yaml/.exec(texte);
    expect(m).not.toBeNull();
    const lue = cleDuTexte(m![1]!.replace(/\\n/g, '\n'));
    expect(lue.refus).toBeUndefined();
    expect(lue.valeur).toEqual({ test: 'test -f fait.txt' });
  });

  it('aucun script de scripts/fumee/ n\'écrit la clé orchestrate:', () => {
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(/orchestrate:/);
  });
});

/** Un dépôt avec cadence.yaml et des fichiers. */
function projet(yaml: string, files: Record<string, string> = {}): string {
  const dir = join(tempDir(), 'p');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'cadence.yaml'), yaml);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(dir, f, '..'), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
}

const WF = 'name: ci\non: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx playwright test\n';

describe('porte de tests absente et parité CI : le refus est dit, jamais tu (L1040/t1, mineurs)', () => {
  it('noTestGate : orchestrate: refusée rend le refus, et la phrase nomme cadence migrate', () => {
    const g = noTestGate(projet('orchestrate:\n  test: npx vitest run\n', { 'package.json': '{"scripts":{"test":"vitest run"}}' }));
    expect(g).toEqual({ probable: null, refus: REFUS_ANCIENNE_CLE });
    expect(noTestText(g!)).toBe(`porte refusée, cadence.yaml : ${REFUS_ANCIENNE_CLE}`);
  });

  it('noTestGate : sous porte: avec un test, rien ; sans test, la phrase d\'avant ; illisible, rien', () => {
    expect(noTestGate(projet('porte:\n  test: npx vitest run\n'))).toBeNull();
    const g = noTestGate(projet('porte:\n  build: tsc\n'));
    expect(g).toEqual({ probable: null });
    expect(noTestText(g!)).toMatch(/^porte de tests absente/);
    expect(noTestGate(projet('porte:\n  test: 3\n'))).toBeNull();
  });

  it('ciParityGaps : orchestrate: refusée avec des workflows : un écart « non vérifiée » qui nomme cadence migrate', () => {
    const gaps = ciParityGaps(projet('orchestrate:\n  test: npx vitest run\n', { '.github/workflows/ci.yml': WF }));
    expect(gaps).toEqual([{ command: '', workflow: '', refus: REFUS_ANCIENNE_CLE }]);
    expect(ciParityText(gaps[0]!)).toBe(`parité porte ↔ CI non vérifiée : porte refusée, cadence.yaml : ${REFUS_ANCIENNE_CLE}`);
  });

  it('ciParityGaps : orchestrate: refusée sans workflows, rien (pas de CI à comparer) ; sous porte:, l\'écart réel', () => {
    expect(ciParityGaps(projet('orchestrate:\n  test: npx vitest run\n'))).toEqual([]);
    expect(ciParityGaps(projet('porte:\n  test: npx vitest run\n', { '.github/workflows/ci.yml': WF }))).toEqual([{ command: 'npx playwright test', workflow: 'ci.yml' }]);
  });

  it('lead tour : la ligne du projet dit le refus (une ligne qui nomme cadence migrate)', async () => {
    const parent = tempDir();
    const dir = join(parent, 'vieux');
    mkdirSync(dir);
    git(dir, 'init', '-q', '-b', 'main');
    const plan = Plan.create(join(dir, '.cadence/raf.yaml'), 'vieux', 'L', '2026-12-01');
    plan.add('un', '2026-12-01', { estimate: 1 });
    plan.save();
    writeFileSync(join(dir, 'cadence.yaml'), 'orchestrate:\n  test: npx vitest run\n');
    const r = await cli(parent, '', {}, 'lead', 'tour');
    expect(r.out).toContain(`vieux · porte refusée, cadence.yaml : ${REFUS_ANCIENNE_CLE}`);
  });
});

describe('cadence suivant : un projet sous orchestrate: est sauté, le refus dit (L1040/t1, mineur)', () => {
  /** Un projet `name` sous `parent`, un lot tirable, et `yaml` pour cadence.yaml. */
  async function projetTirable(parent: string, name: string, yaml: string): Promise<void> {
    const dir = join(parent, name);
    mkdirSync(dir, { recursive: true });
    await cli(dir, '', {}, 'init', '--project', name, '--no-hook');
    git(dir, 'init', '-q', '-b', 'main');
    const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
    plan.add(`Lot ${name}`, '2026-12-05', { estimate: 1 });
    plan.save();
    writeFileSync(join(dir, 'cadence.yaml'), yaml);
  }

  const suivant = async (parent: string) => {
    const r = await cli(parent, '', { CADENCE_MAX_SESSIONS: '3' }, 'suivant', '--json');
    return JSON.parse(r.out) as { next: { project: string; lot: string } | null; skipped: { project: string; reason: string }[] };
  };

  it('orchestrate: : le projet est sauté avec le refus (cadence migrate), le suivant dans l\'ordre est rendu', async () => {
    const parent = tempDir();
    await projetTirable(parent, 'alpha', 'orchestrate:\n  test: "true"\n');
    await projetTirable(parent, 'beta', 'porte:\n  test: "true"\n');
    const s = await suivant(parent);
    expect(s.next).toMatchObject({ project: 'beta', lot: 'L1' });
    expect(s.skipped).toEqual([{ project: 'alpha', reason: `porte refusée, cadence.yaml : ${REFUS_ANCIENNE_CLE}` }]);
  });

  it('sous porte:, le même projet est tiré (l\'ordre alphabétique reprend)', async () => {
    const parent = tempDir();
    await projetTirable(parent, 'alpha', 'porte:\n  test: "true"\n');
    await projetTirable(parent, 'beta', 'porte:\n  test: "true"\n');
    const s = await suivant(parent);
    expect(s.next).toMatchObject({ project: 'alpha', lot: 'L1' });
    expect(s.skipped).toEqual([]);
  });
});
