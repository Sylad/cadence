import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { run } from '../src/cli.js';
import { REPO_LOCK } from '../src/porte/lock.js';
import { type LotState } from './etat-de-vague.js';
import { VagueSurDisque } from './vague-sur-disque.js';
import { sharedStateDir } from '../src/session/state.js';
import { commit, gitRepo, tempDir } from './helpers.js';
import { etatDeLot } from './montage-sans-vague.js';

async function cli(dir: string, stdin: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-10-28' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-10-28T10:00:00'), stdin: () => stdin });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const sha = (dir: string, rev: string) => execFileSync('git', ['rev-parse', rev], { cwd: dir, encoding: 'utf8' }).trim();

/** Un dépôt : commit de plan P, puis A (L1), B (L2), C (L1) ; une vague vivante qui tient le verrou du dépôt avec les lots donnés. */
async function vague(statuses: Record<string, LotState['status']>) {
  const dir = gitRepo();
  await cli(dir, '', 'init', '--no-hook');
  for (const t of ['Un', 'Deux']) await cli(dir, '', 'add', `${t} lot`);
  for (const l of ['L1', 'L2']) await cli(dir, '', 'start', l);
  execFileSync('git', ['add', '.'], { cwd: dir });
  commit(dir, 'chore: plan');
  const shas: Record<string, string> = { P: sha(dir, 'HEAD') };
  for (const [name, lot] of [['A', 'L1'], ['B', 'L2'], ['C', 'L1']]) {
    writeFileSync(join(dir, `${name}.ts`), `export const ${name} = 1;\n`);
    execFileSync('git', ['add', `${name}.ts`], { cwd: dir });
    commit(dir, `feat(${lot}): ${name}`, '2026-10-28T10:00:00');
    shas[name] = sha(dir, 'HEAD');
  }
  const launch = tempDir();
  const home = tempDir();
  const store = VagueSurDisque.reserve(launch, 'w9')!;
  store.writeWave({ id: 'w9', status: 'running', created: 'x', lots: Object.keys(statuses) } as never);
  for (const [key, status] of Object.entries(statuses)) {
    const [project, lot] = key.split(':');
    store.writeLot({ ...etatDeLot({ project, repo: dir, lot, title: 't', visible: false, small: false, model: 'sonnet' as never, readOnlyPlan: false }), status });
  }
  mkdirSync(sharedStateDir(dir), { recursive: true });
  writeFileSync(join(sharedStateDir(dir), REPO_LOCK), JSON.stringify({ pid: process.pid, wave: 'w9', started: 'x' }));
  mkdirSync(join(home, 'waves'), { recursive: true }); // le registre d'avant L850 : un reste qu'aucun lecteur ne lit plus
  writeFileSync(join(home, 'waves', `${process.pid}.json`), JSON.stringify({ pid: process.pid, wave: 'w9', started: 'x', cwd: launch, repos: [dir] }));
  return { dir, shas, home };
}

/** La ligne que git écrit sur l'entrée standard d'un pre-push. */
const line = (local: string, remote: string, ref = 'refs/heads/main', remoteRef = ref) => `${ref} ${local} ${remoteRef} ${remote}\n`;

// L405 : le hook pre-push refusait un push qui emportait le commit d'un lot pas prêt d'une vague vivante qui tenait le dépôt. L853 (retrait des
// vagues R4) : orchestrate est coupé depuis L850, cette garde est retirée avec ses cas (R1 à R16 : lot nommé, commande sûre, branche créée ou
// supprimée, tag annoté, lot illisible, état illisible). Reste la preuve qu'un reste de vague ne bloque plus aucun push ; la porte (verdict
// de verify --gate, L426) est testée ailleurs (push-gate-verdict, push-plan-seul-l784-l786).
describe('hook pre-push sans garde de vague (L405 retiré en L853)', () => {
  let saved: string | undefined;
  afterEach(() => {
    process.env.CADENCE_HOME = saved;
  });

  it('L853 — reste d\'une vague « vivante » qui tient le dépôt avec un lot pas prêt : le push passe, aucun refus de vague', async () => {
    const w = await vague({ 'ici:L1': 'ready', 'ici:L2': 'implementing' });
    saved = process.env.CADENCE_HOME;
    process.env.CADENCE_HOME = w.home;
    const r = await cli(w.dir, line(w.shas.C!, w.shas.P!), 'hook', 'pre-push');
    expect(r.err).not.toContain('vague');
    expect(r.code).toBe(0);
  });
});
