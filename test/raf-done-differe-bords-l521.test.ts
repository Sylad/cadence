import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { gitRepo, tempDir } from './helpers.js';

// L521 — bords de « raf done différé ». L853 (retrait des vagues R4) : le refus « done différé » (une session de vague dans l'arbre principal) est retiré
// avec les vagues, et ses cas (sous-dossier, répétition, --now qui passe outre, états de lot, worktree, lot déjà done) avec lui. Restent les bords
// qui ne dépendaient pas d'une vague : usage, lot inconnu, refus lead-only sous CADENCE_ORCHESTRATED, et --now, retiré en R7 (L856) : sans vague il n'avait plus d'objet.

const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

function raf(dir: string, env: Record<string, string> = {}, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-10-31', ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-10-31T10:00:00') }) as number;
  return { code, out: out.join('\n'), err: err.join('\n') };
}

function projet() {
  const dir = gitRepo();
  raf(dir, {}, 'init', '--project', 'demo', '--no-hook');
  raf(dir, {}, 'add', 'un');
  raf(dir, {}, 'start', 'L1');
  return dir;
}

describe('raf done — bords hors vague (L521, L853)', () => {
  it('B4 — identifiant absent : usage (code 2), pas le refus différé', () => {
    const r = raf(projet(), {}, 'done');
    expect(r.code).toBe(2);
    expect(r.err).not.toMatch(/done différé/);
  });
  it('B5 — lot inconnu : « lot inconnu »', () => {
    const r = raf(projet(), {}, 'done', 'L99', '--force');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/lot inconnu/);
  });
  it('B7 — depuis une session orchestrée (CADENCE_ORCHESTRATED) : le refus est celui du lead-only', () => {
    const r = raf(projet(), { CADENCE_ORCHESTRATED: '1' }, 'done', 'L1', '--force');
    expect(r.err).toMatch(/refusé dans une session de run/);
  });
  it('B9 — --now (L856 : retiré avec les vagues) est une option inconnue sur done, note ou drop (code 2)', () => {
    for (const argv of [['done', '--now', '--force', 'L1'], ['note', 'L1', 'x', '--now'], ['drop', 'L1', '--now']]) {
      const dir = projet();
      const r = raf(dir, {}, ...argv);
      expect(r.code, argv[0]).toBe(2);
      expect(r.err, argv[0]).toMatch(/now/);
    }
  });
  it('B10 — l\'aide ne mentionne plus --now pour raf done', () => {
    const r = raf(projet(), {}, '--help');
    expect(r.out + r.err).toMatch(/raf done <id> \[--force\]/);
    expect(r.out + r.err).not.toContain('--now');
  });
});
