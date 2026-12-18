// L1233 (suite Codex prouvée de L1224) : un run --fond --sans-integration lancé en HEAD détachée (depuis un tag) a pour cible « HEAD » ; l'ancien
// dernierCommit excluait `--not HEAD` dans son worktree, se comparait à lui-même, ne voyait aucun commit du run et --liste levait une fausse ⚠ de silence.
// Le dernier commit exclut le sha de départ (base), et la cible seulement par refs/heads/<cible> quand elle existe. Ici : le scénario de la revue de bout en
// bout (la ⚠ de --liste), et la famille voisine (branche supprimée, worktree sur sha, cible retirée pendant la lecture, HEAD du dépôt qui a bougé).
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dernierCommit, horodatageZone, noteSilence } from '../../scripts/battement-run.mjs';
import { depot, git } from './run-outils.js';

const MIN = 60_000;
const commit = (cwd: string, f: string, msg: string, date: string) => {
  writeFileSync(join(cwd, f), msg);
  git(cwd, 'add', f);
  spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', msg], { cwd, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
};
const gitReel = (cwd: string, a: string[]) => {
  const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
};

/** Un run lancé comme executerRun le pose ; `detache` : le dépôt est en HEAD détachée sur l'étiquette v1, la cible notée est alors « HEAD ». */
function run(detache: boolean) {
  const repo = depot(), worktree = join(dirname(repo), 'wt');
  if (detache) { git(repo, 'tag', 'v1'); git(repo, 'checkout', '-q', '--detach', 'v1'); }
  const cible = git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'); // ce que run.ts note comme cible
  git(repo, 'worktree', 'add', '-q', '-b', 'cadence/run-x', worktree);
  const base = git(worktree, 'rev-parse', 'HEAD'), journal = join(dirname(repo), 'fond-x.log'), maintenant = Date.now();
  return { repo, worktree, maintenant,
    e: { id: 'x', repo, worktree, branche: 'cadence/run-x', cible, base, journal, debut: new Date(maintenant - 120 * MIN).toISOString(), etat: 'en-cours' } };
}
const bat = (ms: number) => `battement (${horodatageZone(new Date(ms))}) : run en-cours ; aucun commit du run ; aucune commande en cours`;

describe('L1233 : run --fond --sans-integration en HEAD détachée (le scénario de la revue de L1224)', () => {
  it('la cible notée est « HEAD » ; un commit du run il y a 10 min sous un battement vieux de 50 min : pas de ⚠, le commit est nommé', () => {
    const { worktree, e, maintenant } = run(true), o = { maintenant, estDuFond: () => true };
    expect(e.cible).toBe('HEAD');
    writeFileSync(e.journal, bat(maintenant - 50 * MIN));
    commit(worktree, 'r.txt', 'travail du run détaché', new Date(maintenant - 10 * MIN).toISOString());
    expect(noteSilence(e, 'en-cours', { pid: 42 }, o)).toBe('');
    expect(dernierCommit(e)).toMatchObject({ lisible: true, sujet: 'travail du run détaché' });
  });

  it('le même run muet depuis 40 min : ⚠ qui cite son vrai dernier commit, pas « aucun commit du run »', () => {
    const { worktree, e, maintenant } = run(true), o = { maintenant, estDuFond: () => true };
    writeFileSync(e.journal, bat(maintenant - 50 * MIN));
    commit(worktree, 'r.txt', 'travail ancien', new Date(maintenant - 40 * MIN).toISOString());
    const n = noteSilence(e, 'en-cours', { pid: 42 }, o);
    expect(n).toMatch(/^⚠ ni battement ni commit depuis 40 min/);
    expect(n).toContain('« travail ancien »');
    expect(n).not.toContain('aucun commit du run');
  });

  it('le dépôt quitte sa HEAD détachée et avance après le lancement : ses commits ne passent pas pour ceux du run (donnée relue, pas celle du départ)', () => {
    const { repo, worktree, e, maintenant } = run(true), o = { maintenant, estDuFond: () => true };
    writeFileSync(e.journal, bat(maintenant - 50 * MIN));
    git(repo, 'checkout', '-q', 'main');
    commit(repo, 'b.txt', 'avance de main', new Date(maintenant - 1 * MIN).toISOString());
    expect(dernierCommit(e)).toEqual({ lisible: true, aucun: true });
    expect(noteSilence(e, 'en-cours', { pid: 42 }, o)).toMatch(/^⚠ .*aucun commit du run/);
    commit(worktree, 'r.txt', 'travail', new Date(maintenant - 5 * MIN).toISOString());
    expect(noteSilence(e, 'en-cours', { pid: 42 }, o)).toBe('');
  });
});

describe('L1233 : la famille voisine', () => {
  it('branche du run supprimée, worktree présent sur son sha : le commit est lu dans le worktree ; worktree retiré ensuite : illisible, jamais « aucun commit »', () => {
    const { repo, worktree, e, maintenant } = run(true);
    commit(worktree, 'r.txt', 'travail', new Date(maintenant - 5 * MIN).toISOString());
    git(worktree, 'checkout', '-q', '--detach');
    git(repo, 'branch', '-D', 'cadence/run-x');
    expect(dernierCommit(e)).toMatchObject({ lisible: true, sujet: 'travail' });
    git(repo, 'worktree', 'remove', '--force', worktree);
    expect(dernierCommit(e)).toEqual({ lisible: false });
  });

  it('cible « HEAD » : ni rev-parse ni exclusion de HEAD, le log exclut le seul départ', () => {
    const { worktree, e, maintenant } = run(true), appels: string[][] = [];
    commit(worktree, 'r.txt', 'travail', new Date(maintenant - 5 * MIN).toISOString());
    const espion = (cwd: string, a: string[]) => (appels.push(a), gitReel(cwd, a));
    expect(dernierCommit(e, espion)).toMatchObject({ lisible: true, sujet: 'travail' });
    expect(appels.some((a) => a.includes('HEAD^{commit}') || a.includes('refs/heads/HEAD^{commit}'))).toBe(false);
    expect(appels.at(-1)?.slice(-2)).toEqual(['--not', e.base]);
  });

  it('cible supprimée par un autre entre sa lecture et le log : relu sur le seul départ, pas « illisible »', () => {
    const { repo, worktree, e, maintenant } = run(false);
    commit(worktree, 'r.txt', 'travail', new Date(maintenant - 5 * MIN).toISOString());
    const espion = (cwd: string, a: string[]) => {
      const r = gitReel(cwd, a);
      if (a[0] === 'rev-parse' && r) { git(repo, 'checkout', '-q', '--detach'); git(repo, 'branch', '-D', 'main'); } // la course : après le rev-parse
      return r;
    };
    expect(dernierCommit(e, espion)).toMatchObject({ lisible: true, sujet: 'travail' });
  });

  it('le log échoue aussi sur le seul départ (dépôt cassé) : illisible, sans troisième essai', () => {
    const { e } = run(false), appels: string[][] = [];
    const espion = (_cwd: string, a: string[]) => (appels.push(a), a[0] === 'rev-parse' ? 'sha' : null);
    expect(dernierCommit(e, espion)).toEqual({ lisible: false });
    expect(appels.filter((a) => a[0] === 'log').map((a) => a.slice(a.indexOf('--not') + 1))).toEqual([[e.base, 'refs/heads/main'], [e.base]]);
  });
});
