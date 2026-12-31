// L1363 : le dossier d'essai de l'inquisition : un dossier parent, un projet « alpha » avec son plan, ses états de run réels anonymisés.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { commit, readJsonLines, tempDir } from './helpers.js';

const FIXTURES = join(import.meta.dirname, 'fixtures', 'run-etats-l795');
const FINS = JSON.parse(readFileSync(join(FIXTURES, 'fins.json'), 'utf8')) as Record<string, string>;
/** Le jour qui suit les six états réels du 17 au 23-11 (test/fixtures/run-etats-l795). */
export const MAINTENANT = new Date('2026-11-24T12:00:00.000Z');

export interface LotDuPlan { id: string; status?: string; review?: { verdict: string; commit: string; date?: string; instant?: string } }

export const git = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function initGit(dir: string): void {
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'commit.gpgsign', 'false');
}

/** Un dépôt git avec son plan, dans <parent>/<nom>. */
export function projet(parent: string, nom: string, lots: LotDuPlan[] = []): string {
  const dir = join(parent, nom);
  mkdirSync(join(dir, '.cadence'), { recursive: true });
  initGit(dir);
  ecrirePlan(dir, lots);
  git(dir, 'add', '.');
  commit(dir, 'chore: base');
  return dir;
}

export function ecrirePlan(dir: string, lots: LotDuPlan[]): void {
  const corps = lots.map((l) => `  - id: ${l.id}\n    title: "t"\n    status: ${l.status ?? 'doing'}\n    estimate: 1\n    created: 2026-11-10${l.status === 'done' ? '\n    finished: 2026-11-23' : ''}${
    l.review ? `\n    review: { date: ${l.review.date ?? '2026-11-23'}, verdict: ${l.review.verdict}, commit: "${l.review.commit}"${l.review.instant ? `, instant: "${l.review.instant}"` : ''} }` : ''}\n`).join('');
  writeFileSync(join(dir, '.cadence', 'raf.yaml'), `version: 1\nproject: "p"\nprefix: L\nlots:${lots.length ? `\n${corps}` : ' []\n'}`);
}

/** Copie les états réels d'alpha sous <parent>/.cadence-run, à la date de dernière écriture qu'ils avaient. */
export function etatsReels(parent: string): void {
  for (const f of readdirSync(FIXTURES).filter((x) => x.startsWith('alpha-'))) poserEtat(parent, f, readFileSync(join(FIXTURES, f), 'utf8').replaceAll('@PARENT@', parent), FINS[f]!);
}

export function poserEtat(parent: string, fichier: string, etat: string | object, ecrit: string): string {
  const dossier = join(parent, '.cadence-run'), f = join(dossier, fichier);
  mkdirSync(dossier, { recursive: true });
  writeFileSync(f, typeof etat === 'string' ? etat : JSON.stringify(etat));
  utimesSync(f, new Date(ecrit), new Date(ecrit));
  return f;
}

/** Le faux juge (test/fixtures/faux-juge.mjs) : ses réponses, dans l'ordre, et ce que chaque appel a reçu. */
export interface AppelJuge { args: string[]; env: NodeJS.ProcessEnv; contexte: string; cwd: string }
export function fauxJuge(reponses: object[]): { env: NodeJS.ProcessEnv; appels: () => AppelJuge[] } {
  const dir = tempDir(), journal = join(dir, 'appels.jsonl');
  writeFileSync(join(dir, 'reponses.json'), JSON.stringify(reponses));
  return { env: { CADENCE_CLAUDE_BIN: join(FIXTURES, '..', 'faux-juge.mjs'), FAUX_JUGE: dir }, appels: () => (existsSync(journal) ? readJsonLines(journal) as AppelJuge[] : []) };
}

export interface Appel { cwd: string; env?: NodeJS.ProcessEnv; now?: Date }
export async function cadence(args: string[], o: Appel): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [], err: string[] = [];
  const code = await run(args, { cwd: o.cwd, env: { PATH: process.env.PATH, HOME: tempDir(), CADENCE_HOME: process.env.CADENCE_HOME, CADENCE_SERVICE_ROOT: process.env.CADENCE_SERVICE_ROOT, ...o.env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => o.now ?? MAINTENANT });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
