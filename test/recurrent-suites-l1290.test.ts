import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { deliveryLots } from '../src/plan/audit.js';
import { PENDING_PLAN, readPending } from '../src/repo/repo-held.js';
import { cad, commit, depot, git, L746, lePlan, plan } from './recurrent-commun-l1290.js';
import { tempDir } from './helpers.js';

// L1290, revue du 30-12 (non conforme au sha fa57c2b96), défaut 1 : raf start retirait de la revue des commits que raf done devait voir relus.
// Une suite du passage clos est un commit écrit avant l'échéance ET présent à l'ouverture du passage suivant (`passed.followups`), jamais une heure.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});

const DONE = '2026-12-30T12:00:00Z', ECHU = '2027-01-29T10:00:00Z', REVUE = 'reviewSince: 2026-10-03\n';
const projet = (texte = L746, yaml?: string): string => depot(join(tempDir(), 'cadence'), plan(texte, REVUE), yaml);
const L = (dir: string) => lePlan(dir).lot('L746');
const aRelire = async (dir: string, a: string) => (await cad(dir, a, 'commits', 'L746', '--revue')).out;

/** Le passage de décembre clos, plan commité. */
async function clos(texte = L746, yaml?: string): Promise<string> {
  const dir = projet(texte, yaml);
  expect((await cad(dir, DONE, 'done', 'L746')).code).toBe(0);
  commit(dir, 'plan: clos', '2026-12-30T12:01:00Z');
  return dir;
}

describe('L1290 défaut 1 — à l\'échéance et après, un commit est du passage à faire, avec ou sans raf start', () => {
  it('commit à l\'échéance, puis le raf start que le hook conseille : raf done, le push et la livraison exigent toujours la revue', async () => {
    const dir = await clos();
    const base = git(dir, 'rev-parse', 'HEAD');
    const sha = commit(dir, 'chore(L746): janvier', ECHU, 'a.txt');
    expect((await cad(dir, '2027-01-29T10:00:01Z', 'hook', 'post-commit')).err).toContain('raf start L746');
    expect((await cad(dir, '2027-01-29T10:05:00Z', 'start', 'L746')).code).toBe(0);
    expect(await aRelire(dir, '2027-01-29T10:06:00Z')).toContain('1 commit non revu');
    const refus = await cad(dir, '2027-01-29T10:10:00Z', 'done', 'L746');
    expect(refus.code).toBe(2);
    expect(refus.err).toContain('L746 a 1 commit(s) : revue de code attendue avant done');
    expect(deliveryLots(lePlan(dir), dir, sha, base)).toMatchObject([{ id: 'L746', blocking: true }]);
    const err: string[] = [];
    const code = await run(['hook', 'pre-push', 'origin'], { cwd: dir, env: { RAF_TODAY: '2027-01-29', CADENCE_PUSH_UNGATED: '1' }, out: () => {}, err: (l) => err.push(l), now: () => new Date(ECHU), stdin: () => `refs/heads/main ${sha} refs/heads/main ${base}\n` });
    expect(code, err.join('\n')).toBe(3);
  });

  it('`last:` posé à la main, sans `passed:` : commit le jour de l\'échéance, raf start le lendemain, la revue reste due', async () => {
    const dir = projet(L746 + '    last: 2026-12-30\n');
    commit(dir, 'fix(L746): janvier', ECHU, 'a.txt');
    expect((await cad(dir, '2027-01-30T10:00:00Z', 'done', 'L746')).code).toBe(2);
    expect((await cad(dir, '2027-01-30T10:00:00Z', 'start', 'L746')).code).toBe(0);
    expect((await cad(dir, '2027-01-30T10:00:00Z', 'done', 'L746')).code).toBe(2);
  });

  it('passage ouvert en avance : un commit de la même seconde que le raf start est du passage ouvert', async () => {
    const dir = await clos();
    expect((await cad(dir, '2027-01-10T17:00:00.700Z', 'start', 'L746')).code).toBe(0);
    commit(dir, 'chore(L746): tout de suite', '2027-01-10T17:00:00Z', 'a.txt');
    expect(await aRelire(dir, '2027-01-10T17:05:00Z')).toContain('1 commit non revu');
    expect((await cad(dir, '2027-01-10T17:10:00Z', 'done', 'L746')).code).toBe(2);
  });

  it('passage remis par raf todo, relancé, puis le travail réappliqué par cherry-pick : il est du passage ouvert', async () => {
    const dir = await clos();
    expect((await cad(dir, '2027-01-10T10:00:00Z', 'start', 'L746')).code).toBe(0);
    commit(dir, 'plan: ouvert', '2027-01-10T10:01:00Z');
    git(dir, 'checkout', '-qb', 'cote');
    const travail = commit(dir, 'chore(L746): à côté', '2027-01-10T11:00:00Z', 'a.txt');
    git(dir, 'checkout', '-q', 'main');
    expect((await cad(dir, '2027-01-10T11:30:00Z', 'todo', 'L746')).code).toBe(0);
    expect((await cad(dir, '2027-01-10T12:00:00Z', 'start', 'L746')).code).toBe(0);
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'cherry-pick', travail], { cwd: dir, stdio: 'ignore', env: { ...process.env, GIT_COMMITTER_DATE: '2027-01-10T13:00:00Z' } });
    expect(await aRelire(dir, '2027-01-10T13:05:00Z')).toContain('1 commit non revu');
    expect((await cad(dir, '2027-01-10T13:10:00Z', 'done', 'L746')).code).toBe(2);
  });

  it('la suite du passage clos présente au raf start est listée au plan, et elle seule', async () => {
    const dir = await clos();
    const suite = commit(dir, 'fix(L746): décembre', '2026-12-30T16:00:00Z', 'a.txt');
    expect((await cad(dir, '2026-12-30T17:00:00Z', 'start', 'L746')).code).toBe(0);
    expect(L(dir).passed).toEqual({ at: '2026-12-30T12:00:00.000Z', followups: [suite] });
    expect(await aRelire(dir, '2026-12-30T17:05:00Z')).not.toContain('commit non revu');
  });

  it('raf start mis en attente : un commit écrit après sa frappe n\'est pas une suite, même présent à l\'application', async () => {
    const dir = await clos();
    git(dir, 'config', 'user.name', 't');
    git(dir, 'config', 'user.email', 't@t');
    commit(dir, 'chore(L746): du run', '2026-12-30T14:00:00Z', 'a.txt');
    writeFileSync(join(dir, PENDING_PLAN), stringify([{ date: '2026-12-30T13:00:00.000Z', tenu: 'cadence run L746', argv: ['start', 'L746'] }]));
    expect((await cad(dir, '2026-12-30T15:00:00Z', 'attente', 'appliquer')).code).toBe(0);
    expect(L(dir).status).toBe('doing');
    expect(await aRelire(dir, '2026-12-30T15:05:00Z')).toContain('1 commit non revu');
  });

  it('done mis en attente sur des états qui exigent un start : le start joué pour lui ne retire aucun commit de la revue', async () => {
    const yaml = 'porte:\n  test: "true"\nplan:\n  states: { prevu: todo, en_cours: doing, livre: done, caduc: dropped }\n  transitions:\n    prevu: [en_cours, caduc]\n    en_cours: [livre, prevu, caduc]\n';
    const dir = projet(L746, yaml);
    expect((await cad(dir, '2026-12-30T11:00:00Z', 'start', 'L746')).code).toBe(0);
    expect((await cad(dir, DONE, 'done', 'L746')).code).toBe(0);
    commit(dir, 'plan: clos', '2026-12-30T12:01:00Z');
    git(dir, 'config', 'user.name', 't');
    git(dir, 'config', 'user.email', 't@t');
    commit(dir, 'chore(L746): en avance', '2027-01-20T10:00:00Z', 'a.txt');
    writeFileSync(join(dir, PENDING_PLAN), stringify([{ date: '2027-01-20T11:00:00.000Z', tenu: 'cadence run L746', argv: ['done', 'L746'] }]));
    await cad(dir, '2027-01-20T12:00:00Z', 'attente', 'appliquer');
    expect(L(dir)).toMatchObject({ status: 'todo', last: '2026-12-30' });
    expect(readPending(dir).map((w) => w.argv)).toEqual([['done', 'L746']]);
  });
});
