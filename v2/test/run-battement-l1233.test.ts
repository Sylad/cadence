// L1233 (suite Codex prouvée de L1224) : un run --fond --sans-integration lancé en HEAD détachée (depuis un tag) a pour cible « HEAD » ; l'ancien
// dernierCommit excluait `--not HEAD` dans son worktree, se comparait à lui-même, ne voyait aucun commit du run et --liste levait une fausse ⚠ de silence.
// Le dernier commit exclut le sha de départ (base), et la cible seulement par refs/heads/<cible> quand elle existe. Ici : le scénario de la revue de bout en
// bout (la ⚠ de --liste), et la famille voisine (branche supprimée, worktree sur sha, cible retirée pendant la lecture, HEAD du dépôt qui a bougé).
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dernierBattement, dernierCommit, horodatageZone, noteSilence } from '../../scripts/battement-run.mjs';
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
    let fait = false;
    const espion = (cwd: string, a: string[]) => {
      const r = gitReel(cwd, a);
      if (!fait && a[0] === 'rev-parse' && r) { fait = true; git(repo, 'checkout', '-q', '--detach'); git(repo, 'branch', '-D', 'main'); } // la course : après le rev-parse
      return r;
    };
    expect(dernierCommit(e, espion)).toMatchObject({ lisible: true, sujet: 'travail' });
  });

  it('le log échoue aussi sur le seul départ (dépôt cassé) : illisible, sans troisième essai', () => {
    const { e } = run(false), appels: string[][] = [];
    let cible = 'sha'; // la cible existe à la première vérification, plus à la seconde (la relecture revérifie tout)
    const espion = (_cwd: string, a: string[]) => {
      appels.push(a);
      if (a[0] !== 'rev-parse') return null;
      if (a.at(-1) !== 'refs/heads/main^{commit}') return 'sha';
      const r = cible; cible = ''; return r || null;
    };
    expect(dernierCommit(e, espion)).toEqual({ lisible: false });
    expect(appels.filter((a) => a[0] === 'log').map((a) => a.slice(a.indexOf('--not') + 1))).toEqual([[e.base, 'refs/heads/main'], [e.base]]);
  });
});

// Revue de L1233 (second avis Codex, 18-12) : les trois défauts, chacun par son scénario, puis les courses de la lecture (D-87).
describe('L1233 (revue) : les scénarios du second avis', () => {
  it('défaut 1 (majeur) : rebase arrêté sur un conflit dans le worktree, la tête détachée est sur la cible — le commit du run est vu, pas « aucun commit »', () => {
    const { repo, worktree, e, maintenant } = run(false), o = { maintenant, estDuFond: () => true, veilleurBat: () => true };
    commit(worktree, 'x', 'travail', new Date(maintenant - 5 * MIN).toISOString());
    commit(repo, 'x', 'autre', new Date(maintenant - 4 * MIN).toISOString());
    expect(gitReel(worktree, ['rebase', 'main'])).toBeNull(); // conflit : le rebase s'arrête
    expect(gitReel(worktree, ['status', '--short'])).toMatch(/^(UU|AA) x$/); // conflit sur x
    expect(dernierCommit(e)).toMatchObject({ lisible: true, sujet: 'travail' });
    writeFileSync(e.journal, `${bat(maintenant - 50 * MIN)}\n`);
    expect(noteSilence(e, 'en-cours', { pid: 42 }, o)).toBe('');
  });

  it('défaut 1, l\'autre côté : rebase en conflit d\'un run sans commit à lui (branche = départ) : « aucun commit du run »', () => {
    const { repo, worktree, e } = run(false);
    commit(repo, 'x', 'autre', new Date().toISOString());
    commit(worktree, 'y', 'à moi', new Date().toISOString());
    git(worktree, 'reset', '-q', '--hard', e.base); // la branche revient au départ : aucun commit du run
    expect(dernierCommit(e)).toEqual({ lisible: true, aucun: true });
  });

  /** Un dépôt dont la branche et une étiquette s'appellent « release » : run.ts note alors la cible « heads/release » (rev-parse --abbrev-ref HEAD). */
  function homonyme() {
    const repo = depot(), worktree = join(dirname(repo), 'wt');
    git(repo, 'checkout', '-q', '-b', 'release'); git(repo, 'tag', 'release');
    const cible = git(repo, 'rev-parse', '--abbrev-ref', 'HEAD');
    git(repo, 'worktree', 'add', '-q', '-b', 'cadence/run-x', worktree);
    const base = git(worktree, 'rev-parse', 'HEAD');
    return { repo, worktree, e: { id: 'x', repo, worktree, branche: 'cadence/run-x', cible, base, debut: new Date().toISOString() } };
  }

  it('défaut 2 : branche et étiquette « release », le rebase élimine le changement déjà intégré — le commit de la cible n\'est pas attribué au run', () => {
    const { repo, worktree, e } = homonyme();
    expect(e.cible).toBe('heads/release');
    commit(worktree, 'x', 'travail', new Date().toISOString());
    commit(repo, 'x', 'travail', new Date().toISOString()); // le même changement, déjà sur la cible
    commit(repo, 'z', 'autre', new Date().toISOString());
    git(worktree, 'rebase', '-q', 'refs/heads/release');
    expect(git(repo, 'rev-list', '--count', 'refs/heads/release..cadence/run-x')).toBe('0');
    expect(dernierCommit(e)).toEqual({ lisible: true, aucun: true });
    git(repo, 'worktree', 'remove', '--force', worktree); // lu sur la branche, dans le dépôt : pareil
    expect(dernierCommit(e)).toEqual({ lisible: true, aucun: true });
  });

  it('défaut 2, l\'autre côté : avec la cible « heads/release » le vrai commit du run reste vu ; la cible supprimée, l\'étiquette ne la remplace pas', () => {
    const { repo, worktree, e } = homonyme();
    commit(repo, 'z', 'autre', new Date().toISOString());
    commit(worktree, 'x', 'travail du run', new Date().toISOString());
    git(worktree, 'rebase', '-q', 'refs/heads/release');
    expect(dernierCommit(e)).toMatchObject({ lisible: true, sujet: 'travail du run' });
    git(repo, 'checkout', '-q', '--detach'); git(repo, 'branch', '-D', 'release');
    git(repo, 'tag', '-f', 'release', git(worktree, 'rev-parse', 'HEAD')); // l'étiquette sur la tête du run : l'exclure cacherait son travail
    expect(dernierCommit(e)).toMatchObject({ lisible: true, sujet: 'travail du run' });
  });

  it('défaut 2 : une branche nommée littéralement « heads/release » reste la cible (refs/heads/heads/release, essayée d\'abord)', () => {
    const appels: string[][] = [];
    const espion = (_cwd: string, a: string[]) => (appels.push(a), a[0] === 'rev-parse' ? (a.at(-1) === 'refs/heads/heads/release^{commit}' ? 'sha' : null) : '');
    expect(dernierCommit({ repo: '/nulle-part', worktree: '', branche: 'b', cible: 'heads/release', base: 'b0', debut: '' }, espion)).toEqual({ lisible: true, aucun: true });
    expect(appels.filter((a) => a[0] === 'rev-parse').map((a) => a.at(-1))).toEqual(['refs/heads/heads/release^{commit}']);
    expect(appels.at(-1)?.slice(-3)).toEqual(['--not', 'b0', 'refs/heads/heads/release']);
  });

  it('défaut 2 : une cible sans « heads/ » n\'essaie jamais refs/<cible> (une étiquette ou une autre ref du même nom ne compte pas)', () => {
    const appels: string[][] = [];
    const espion = (_cwd: string, a: string[]) => (appels.push(a), a[0] === 'rev-parse' ? null : '');
    dernierCommit({ repo: '/nulle-part', worktree: '', branche: 'b', cible: 'tags/v1', base: 'b0', debut: '' }, espion);
    expect(appels.filter((a) => a[0] === 'rev-parse').map((a) => a.at(-1))).toEqual(['refs/heads/tags/v1^{commit}']);
  });

  it('défaut 3 : une dernière ligne coupée juste après « : » (sans texte ni fin de ligne) ne repousse pas l\'alerte', () => {
    const t = 'battement (2026-12-18 10:00:00 +00:00) : run en-cours\nbattement (2026-12-18 10:40:00 +00:00) : ';
    expect(new Date(dernierBattement(t) ?? 0).toISOString()).toBe('2026-12-18T10:00:00.000Z');
    expect(new Date(dernierBattement(`${t}run en-cours\n`) ?? 0).toISOString()).toBe('2026-12-18T10:40:00.000Z'); // la même ligne finie compte
    expect(dernierBattement('battement (2026-12-18 10:40:00 +00:00) : \n')).toBeNull(); // finie mais vide après l'heure
  });
});

describe('L1233 : les courses de la lecture (un autre retire une ref entre sa vérification et le log)', () => {
  it('branche du run supprimée entre sa vérification et le log : relu sans elle, le commit du worktree est vu', () => {
    const { repo, worktree, e, maintenant } = run(false);
    commit(worktree, 'r.txt', 'travail', new Date(maintenant - 5 * MIN).toISOString());
    let fait = false;
    const espion = (cwd: string, a: string[]) => {
      const r = gitReel(cwd, a);
      if (!fait && a[0] === 'rev-parse' && a.at(-1) === `refs/heads/${e.branche}^{commit}`) {
        fait = true; git(worktree, 'checkout', '-q', '--detach'); git(repo, 'branch', '-D', e.branche);
      }
      return r;
    };
    expect(dernierCommit(e, espion)).toMatchObject({ lisible: true, sujet: 'travail' });
  });

  it('worktree retiré entre son existence et le log : relu sur la branche dans le dépôt', () => {
    const { repo, worktree, e, maintenant } = run(false);
    commit(worktree, 'r.txt', 'travail', new Date(maintenant - 5 * MIN).toISOString());
    let fait = false;
    const espion = (cwd: string, a: string[]) => {
      if (!fait && a[0] === 'log') { fait = true; git(repo, 'worktree', 'remove', '--force', worktree); }
      return gitReel(cwd, a);
    };
    expect(dernierCommit(e, espion)).toMatchObject({ lisible: true, sujet: 'travail' });
  });

  it('cible recréée ailleurs entre deux lectures (donnée périmée) : la seconde lecture exclut la cible du moment, pas celle d\'avant', () => {
    const { repo, worktree, e, maintenant } = run(false);
    commit(worktree, 'r.txt', 'travail', new Date(maintenant - 5 * MIN).toISOString());
    expect(dernierCommit(e)).toMatchObject({ sujet: 'travail' });
    git(repo, 'checkout', '-q', '--detach'); git(repo, 'branch', '-f', 'main', git(worktree, 'rev-parse', 'HEAD')); // main pointe sur la tête du run
    expect(dernierCommit(e)).toEqual({ lisible: true, aucun: true }); // intégré : plus rien qui soit au run seul
  });
});
