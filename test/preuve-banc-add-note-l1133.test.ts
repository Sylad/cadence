import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { RUN_SESSION_VAR } from '../src/proc.js';
import { holdRepo, readPending } from '../src/repo/repo-held.js';
import { git } from './session-harness.js';
import { gitRepo } from './helpers.js';

// L1133 (revue de 12849e59e) : raf add --note écrit la première note d'un lot. Une session de run n'y pose pas la preuve de banc que raf note lui
// refuse (L1136) : sinon elle passe la garde de raf done sans que le lead ait joué le banc.

function cli(repo: string, argv: string[], env: NodeJS.ProcessEnv = {}) {
  const out: string[] = [];
  const err: string[] = [];
  let code: number;
  try {
    code = run(argv, { cwd: repo, env: { RAF_TODAY: '2026-12-16', ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-16T10:00:00') }) as number;
  } catch (e) {
    err.push((e as Error).message);
    code = 1;
  }
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const SESSION = { [RUN_SESSION_VAR]: 'run-x' };
const REFUS = 'preuve de banc refusée dans une session de run (run-x)';

/** Un dépôt au plan commité, avec le lot L1 « Salle » ; rend le dépôt et la preuve à son HEAD. */
function depot(): { repo: string; preuve: string; plan: () => ReturnType<Plan['lots']> } {
  const repo = gitRepo();
  cli(repo, ['init', '--project', 'demo']);
  cli(repo, ['add', 'Salle']);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'chore: plan');
  return { repo, preuve: `banc ${git(repo, 'rev-parse', 'HEAD')} : vert`, plan: () => Plan.load(join(repo, '.cadence/raf.yaml')).lots() };
}

describe('L1133 — une session de run ne pose pas de preuve de banc par raf add --note', () => {
  it.each<[string, (preuve: string) => string[]]>([
    ['un lot', (p) => ['add', 'Export vérifié sur le banc', '--note', p]],
    ['un sous-lot, --note=', (p) => ['add', '--under', 'L1', `--note=${p}`, '--', 'Horloge vérifiée au banc']],
    ['une sous-tâche', (p) => ['add', 'Horloge', '--parent', 'L1', '--note', p]],
    ['un contrôle récurrent', (p) => ['add', 'Contrôle vérifié au banc', '--every', '7', '--note', p]],
    ['un lot ordinaire, banc exigé plus tard', (p) => ['add', 'Export CSV', '--note', p]],
    ['la dernière de deux --note', (p) => ['add', 'Export CSV', '--note', 'à jouer', '--note', `  ${p}`]],
  ])('refusé, rien d\'écrit : %s', (_, argv) => {
    const { repo, preuve, plan } = depot();
    const avant = JSON.stringify(plan());
    const r = cli(repo, argv(preuve), SESSION);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(REFUS);
    expect(JSON.stringify(plan())).toBe(avant);
  });

  it('refusé avec --id (plan.idPattern), la preuve au commit de travail qui cite déjà le lot : raf done reste impossible', () => {
    const { repo, plan } = depot();
    writeFileSync(join(repo, 'cadence.yaml'), 'plan:\n  idPattern: AB-[0-9]+\n');
    writeFileSync(join(repo, 'a.ts'), 'a\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'feat(AB-12): export');
    const preuve = `banc ${git(repo, 'rev-parse', 'HEAD')} : vert`;
    expect(cli(repo, ['add', 'Export vérifié sur le banc', '--id', 'AB-12', '--note', preuve], SESSION).err).toContain(REFUS);
    expect(plan().map((l) => l.id)).toEqual(['L1']);
    expect(cli(repo, ['done', 'AB-12']).code).not.toBe(0);
  });

  it('refusé aussi avant la mise en attente : une porte tient le dépôt, rien n\'entre au plan en attente', () => {
    const { repo, preuve } = depot();
    const liberer = holdRepo(repo, 'porte', 'tests');
    try {
      expect(cli(repo, ['add', 'Export vérifié au banc', '--note', preuve], SESSION).err).toContain(REFUS);
      expect(readPending(repo)).toEqual([]);
    } finally {
      liberer();
    }
  });

  it('une autre note passe en session de run ; le lead, lui, pose la preuve avec le lot', () => {
    const { repo, preuve, plan } = depot();
    expect(cli(repo, ['add', 'Export', '--note', 'le banc reste à jouer'], SESSION).code).toBe(0);
    expect(cli(repo, ['add', 'Export vérifié au banc', '--note', preuve]).code).toBe(0);
    expect(plan().map((l) => l.notes.map((n) => n.text))).toEqual([[], ['le banc reste à jouer'], [preuve]]);
  });
});
