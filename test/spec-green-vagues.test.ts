import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { REPO_LOCK } from '../src/orchestrate/lock.js';
import { type WaveState } from './etat-de-vague.js';
import { VagueSurDisque } from './vague-sur-disque.js';
import { sharedStateDir } from '../src/state.js';
import { git } from './orchestrate-harness.js';
import { ecritAcceptation } from './accept-helpers.js';
import { gitRepo, tempDir } from './helpers.js';
import { etatDeLot, sceller } from './montage-sans-vague.js';

// L366 : les refus de `spec green` parlent de spec green, pas du rescellé. L853 (retrait des vagues R4) : plus aucune vague ne refuse spec green
// (orchestrate est coupé depuis L850) ; seule une tâche locale du dépôt (`local:<lot>`, L519) le refuse encore.

const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

const WAVE = '2026-10-26-1000';

function cli(repo: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: repo, env: { RAF_TODAY: '2026-10-26' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-10-26T10:00:00') });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un dépôt dont L1 (en cours) a une acceptation scellée à vert: false, avec une commande d'acceptation verte. */
function depot() {
  const repo = gitRepo();
  const a = ecritAcceptation(repo);
  sceller(repo, a.json);
  git(repo, 'add', '--', a.json);
  git(repo, 'commit', '-q', '-m', 'test(L1): acceptation scellée', '--', a.json);
  cli(repo, 'init', '--project', 'demo');
  cli(repo, 'add', 'Lot un');
  cli(repo, 'start', 'L1');
  writeFileSync(join(repo, 'cadence.yaml'), 'orchestrate:\n  precheck: false\n  accept: "true"\n');
  const paths = ['.cadence/raf.yaml', '.cadence/notes/.gitkeep', '.gitignore', 'cadence.yaml'];
  git(repo, 'add', '--', ...paths);
  git(repo, 'commit', '-q', '-m', 'plan: L1', '--', ...paths);
  return { repo, a };
}

/** Une vague dont L1 attend une réponse. */
function vague(repo: string, status: WaveState['status']) {
  const store = VagueSurDisque.reserve(repo, WAVE)!;
  store.writeWave({ id: store.id, status, created: 'x', lots: ['ici:L1'] } as never);
  store.writeLot({ ...etatDeLot({ project: 'ici', repo, lot: 'L1', title: 't', visible: false, small: false, model: 'sonnet' as never, readOnlyPlan: false }), status: 'question' });
}

const vertDe = (repo: string, json: string) => JSON.parse(readFileSync(join(repo, json), 'utf8')).vert;

describe('spec green et le verrou du dépôt (L366, L853)', () => {
  it('R6 — une tâche locale tient le dépôt : le refus nomme spec green et la tâche locale, jamais le rescellé ; rien n\'est changé', () => {
    const { repo, a } = depot();
    writeFileSync(join(sharedStateDir(repo), REPO_LOCK), JSON.stringify({ pid: process.pid, wave: 'local:L2', started: 'x' }));
    try {
      const r = cli(repo, 'spec', 'green', 'L1');
      expect(r.code).toBe(2);
      expect(r.err).toContain('spec green : ');
      expect(r.err).toContain('tâche locale');
      expect(r.err).toContain('L2');
      expect(r.err).not.toMatch(/reseal|rescellé/);
      expect(vertDe(repo, a.json)).toBe(false);
    } finally {
      rmSync(join(sharedStateDir(repo), REPO_LOCK), { force: true });
    }
  });

  it('L853 — reste d\'une vague arrêtée qui garde L1 en question : spec green ne la lit plus et passe', () => {
    const { repo, a } = depot();
    vague(repo, 'interrupted');
    const r = cli(repo, 'spec', 'green', 'L1');
    expect(r.err).not.toContain('vague');
    expect(r.code).toBe(0);
    expect(vertDe(repo, a.json)).toBe(true);
  });

  it('L853 — verrou laissé par une vague (porteur vivant, nom qui n\'est pas local:) : il ne refuse plus spec green', () => {
    const { repo, a } = depot();
    vague(repo, 'running' as never);
    writeFileSync(join(sharedStateDir(repo), REPO_LOCK), JSON.stringify({ pid: process.pid, wave: WAVE, started: 'x' }));
    try {
      const r = cli(repo, 'spec', 'green', 'L1');
      expect(r.err).not.toContain('vague');
      expect(r.code).toBe(0);
      expect(vertDe(repo, a.json)).toBe(true);
    } finally {
      rmSync(join(sharedStateDir(repo), REPO_LOCK), { force: true });
    }
  });
});
