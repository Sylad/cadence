// Les outils communs aux tests de L1094 (revues du 12-12) : un dossier parent, des projets au plan neuf, des commits, des revues, des états de run.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';

export const T0 = new Date('2026-11-27T10:00:00Z');

/** Le CADENCE_HOME du test en cours (posé par son `beforeEach`). */
const home = (): string => process.env.CADENCE_HOME!;

export async function cad(dir: string, argv: string[], now = T0) {
  const out: string[] = [];
  const err: string[] = [];
  const env = { RAF_TODAY: '2026-11-27', HOME: home(), CADENCE_HOME: home(), CADENCE_MAX_SESSIONS: '3' };
  const code = await run(argv, { cwd: dir, env, out: (l) => out.push(l), err: (l) => err.push(l), now: () => now });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

export const git = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' }).trim();

export async function project(parent: string, name: string, titles: string[]): Promise<string> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, ['init', '--project', name, '--no-hook']);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const t of titles) plan.add(t, '2026-11-27', { estimate: 1 });
  plan.save();
  commit(dir, 'plan initial');
  return dir;
}

let n = 0;
/** Un commit `subject` ; `file`/`content` : le fichier qu'il écrit (un fichier neuf sinon). */
export function commit(dir: string, subject: string, file?: string, content?: string): string {
  if (file) writeFileSync(join(dir, file), content ?? '');
  else writeFileSync(join(dir, `f${n++}.txt`), subject);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', subject);
  return git(dir, 'rev-parse', 'HEAD');
}

export function review(dir: string, lot: string, verdict: string, sha: string | null) {
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  plan.recordReview(lot, verdict, '2026-11-27', sha);
  plan.save();
  commit(dir, `plan: revue de ${lot}`);
}

export function runState(dir: string, id: string, lot: string, etat: string, extra: Record<string, unknown> = {}) {
  const runs = join(dir, '..', '.cadence-run');
  mkdirSync(runs, { recursive: true });
  writeFileSync(join(runs, `x-${id}.json`), JSON.stringify({ id, repo: dir, lot, etat, debut: '2026-11-27T09:00:00.000Z', ...extra }));
}

type S = { next: { project: string; lot: string; kind: string } | null; reason?: string; waiting: { project: string; lot: string; reason: string }[] };
export const suivant = async (parent: string, now = T0): Promise<S> => JSON.parse((await cad(parent, ['suivant', '--json'], now)).out) as S;
