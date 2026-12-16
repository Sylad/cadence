// L1099 (D-57) — cadence release refuse de publier tant qu'un lot dont un commit est dans l'intervalle depuis le dernier tag n'a pas de revue
// conforme, et nomme les lots. Vécu 07-12 : banc relancé pour la 3.1.0 alors que main portait ~10 lots non relus intégrés par le moteur.
// git joué pour de vrai (dépôt et remote nu temporaires) ; la porte, l'éval, gh et npm sont simulés par l'exécutant du test.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { releaseMarquee } from '../src/release/release.js';
import { dernierTag, refuserLotsNonRelus } from '../src/release/release-revues.js';
import type { ReviewGuard } from '../src/push/push-review.js';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const DAY = '2026-11-17';
const AT = `${DAY}T10:00:00`;
const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const head = (dir: string) => git(dir, 'rev-parse', 'HEAD');
const short = (sha: string) => sha.slice(0, 7);

async function cli(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: DAY }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(AT) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

function write(dir: string, file: string, text: string): void {
  mkdirSync(join(dir, file, '..'), { recursive: true });
  writeFileSync(join(dir, file), text);
}

/** Un commit qui touche un fichier (un commit vide n'a pas de fichier). */
function change(dir: string, file: string, text: string, message: string): string {
  write(dir, file, text);
  git(dir, 'add', file);
  commit(dir, message, AT);
  return head(dir);
}

/** Le plan et ce que `raf` a écrit, commités (la release refuse un arbre suivi modifié). */
function commitPlan(dir: string, message = 'plan: revue'): void {
  git(dir, 'add', '-A', '.cadence');
  if (git(dir, 'status', '--porcelain', '.cadence')) commit(dir, message, AT);
}

/**
 * Un paquet 1.2.3 publié (tag v1.2.3) avec un plan natif qui exige la revue (`raf review enable`), les lots L1, L2 … L10 démarrés,
 * un remote nu, un fragment de changelog à publier.
 */
async function projet(lots = 2) {
  const dir = gitRepo();
  const remote = tempDir();
  execFileSync('git', ['init', '-q', '--bare', remote]);
  execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: dir });
  write(dir, 'package.json', JSON.stringify({ name: 'acme-tool', version: '1.2.3' }, null, 2) + '\n');
  write(dir, 'CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- A thing (L1).\n\n## [1.2.3] - 2026-10-01\n\n### Fixed\n\n- Old.\n');
  await cli(dir, 'init', '--no-hook');
  await cli(dir, 'review', 'enable');
  for (let i = 1; i <= lots; i++) await cli(dir, 'add', `Lot ${i}`);
  for (let i = 1; i <= lots; i++) await cli(dir, 'start', `L${i}`);
  git(dir, 'add', '-A');
  commit(dir, 'chore: initial', AT);
  git(dir, 'tag', 'v1.2.3');
  return dir;
}

/** La garde comme la construit la commande : le plan relu du disque à chaque appel. */
const garde = (dir: string) => (): ReviewGuard => {
  const loadAt = (path: string) => Plan.load(path);
  return { root: dir, planFile: '.cadence/raf.yaml', loadAt, plan: loadAt(join(dir, '.cadence/raf.yaml')) };
};

const refus = (dir: string, version = '1.2.4'): string | null => {
  try {
    refuserLotsNonRelus(dir, garde(dir), version);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

async function relire(dir: string, lot: string, verdict = 'conforme') {
  const r = await cli(dir, 'review', lot, verdict);
  expect(r.code, r.err).toBe(0);
  commitPlan(dir, `plan: ${lot} relu`);
}

/** Le nom d'un appel de l'exécutant : `verify --gate …` pour la porte (node bin/cadence.js), la commande entière sinon. */
const nom = (argv: string[]) => (argv[0] === process.execPath && basename(argv[1] ?? '') === 'cadence.js' ? argv.slice(2).join(' ')
  : argv[0] === process.execPath ? `node ${argv.slice(1).join(' ')}` : argv.join(' '));

/** git joué pour de vrai ; la porte joue `pendant` (un lot intégré pendant qu'elle tourne), le reste rend 0. */
function executant(dir: string, pendant?: () => void) {
  const appels: string[] = [];
  return {
    appels,
    attendre: () => undefined,
    lancer(argv: string[]) {
      const n = nom(argv);
      appels.push(n);
      if (argv[0] === 'git') {
        const r = spawnSync('git', argv.slice(1), { cwd: dir, encoding: 'utf8' });
        return { code: r.status ?? 1, sortie: r.stdout };
      }
      if (n.startsWith('verify --gate')) pendant?.();
      if (n.startsWith('gh run list')) return { code: 0, sortie: '4242\n' };
      if (n.startsWith('npm view')) return { code: 0, sortie: '1.2.4\n' };
      return { code: 0, sortie: '' };
    },
  };
}

function releaseSuite(dir: string, rest: string[], x: ReturnType<typeof executant>) {
  const out: string[] = [];
  const code = releaseMarquee({ rest, dryRun: false, suite: true, root: dir, today: DAY as never, out: (l) => out.push(l), executant: x, revues: garde(dir) });
  return { code, out: out.join('\n') };
}

describe('L1099 — cadence release refuse un lot sans revue conforme dans l’intervalle depuis le dernier tag', () => {
  it('un lot sans revue après le tag : refus qui nomme le lot, son commit, le tag et le geste ; rien n’est écrit (commande réelle)', async () => {
    const dir = await projet();
    const a = change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    const avant = head(dir);
    const r = await cli(dir, 'release', 'patch');
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('1.2.4 non publiée');
    expect(r.err).toContain('depuis v1.2.3');
    expect(r.err).toContain(`L1 (${short(a)})`);
    expect(r.err).toContain('raf review L1 "verdict"');
    // rien n'a bougé : ni version écrite, ni commit, ni tag
    expect(git(dir, 'status', '--porcelain', '--untracked-files=no')).toBe('');
    expect(head(dir)).toBe(avant);
    expect(git(dir, 'tag', '--list')).toBe('v1.2.3');
    // --dry-run refuse de même
    expect((await cli(dir, 'release', 'patch', '--dry-run')).err).toContain(`L1 (${short(a)})`);
  });

  it('relu conforme : la commande réelle passe la garde et prépare la version', async () => {
    const dir = await projet();
    change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    await relire(dir, 'L1');
    const r = await cli(dir, 'release', 'patch', '--dry-run');
    expect(r.err).not.toContain('non publiée');
    expect(r.code, `${r.out}\n${r.err}`).toBe(0);
    expect(r.out).toContain('1.2.3 → 1.2.4');
  });

  it('seul l’intervalle compte : un commit non relu d’avant le tag ne bloque pas ; un commit d’après la revue, si', () => {
    return (async () => {
      const dir = await projet();
      const vieux = change(dir, 'src/v.ts', '1\n', 'feat(L2): ancien');
      git(dir, 'tag', 'v1.2.4');
      expect(refus(dir, '1.2.5')).toBeNull();
      const a = change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
      await relire(dir, 'L1');
      expect(refus(dir, '1.2.5')).toBeNull();
      const b = change(dir, 'src/a.ts', '2\n', 'fix(L1): cache vidé');
      const m = refus(dir, '1.2.5')!;
      expect(m).toContain(`L1 (${short(b)})`);
      expect(m).not.toContain(short(a));
      expect(m).not.toContain(short(vieux));
      expect(m).toContain('depuis v1.2.4');
    })();
  });

  it('un verdict « non conforme » ne couvre rien, et le message le dit', async () => {
    const dir = await projet();
    const a = change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    await relire(dir, 'L1', 'non conforme : cas limite oublié');
    expect(refus(dir)).toContain(`L1 (${short(a)} ; relu non conforme)`);
  });

  it('plusieurs lots : chacun nommé, L1 et L10 ne se confondent pas (L10 relu, L1 non)', async () => {
    const dir = await projet(10);
    const a = change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    change(dir, 'src/j.ts', '1\n', 'feat(L10): dix');
    const c = change(dir, 'src/b.ts', '1\n', 'feat(L2): légende');
    expect(refus(dir)).toMatch(/3 lots ont des commits depuis v1\.2\.3/);
    await relire(dir, 'L10');
    const m = refus(dir)!;
    expect(m).toContain(`L1 (${short(a)})`);
    expect(m).toContain(`L2 (${short(c)})`);
    expect(m).not.toContain('L10');
  });

  it('commits de plan, de version et sans lot passent ; sans revue exigée ou sans plan, rien n’est vérifié', async () => {
    const dir = await projet();
    change(dir, 'notes.txt', 'n\n', 'docs: notes');
    change(dir, 'package.json', JSON.stringify({ name: 'acme-tool', version: '1.2.3', description: 'x' }) + '\n', 'chore: description');
    expect(refus(dir)).toBeNull();
    // un projet sans reviewSince
    const off = gitRepo();
    await cli(off, 'init', '--no-hook');
    await cli(off, 'add', 'Lot');
    await cli(off, 'start', 'L1');
    git(off, 'add', '-A');
    commit(off, 'chore: initial', AT);
    change(off, 'src/a.ts', '1\n', 'feat(L1): cache');
    expect(refus(off)).toBeNull();
    // sans plan : la garde rend null
    expect(() => refuserLotsNonRelus(off, () => null, '1.2.4')).not.toThrow();
  });

  it('donnée périmée : la garde relit le plan à chaque appel — une revue notée après un premier refus compte au second', async () => {
    const dir = await projet();
    change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    const g = garde(dir);
    expect(() => refuserLotsNonRelus(dir, g, '1.2.4')).toThrow(/L1/);
    await relire(dir, 'L1');
    expect(() => refuserLotsNonRelus(dir, g, '1.2.4')).not.toThrow();
  });

  it('séquence concurrente : un lot non relu intégré pendant la porte de --suite arrête avant le push, tag retiré, rien poussé', async () => {
    const dir = await projet();
    change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    await relire(dir, 'L1');
    let tard = '';
    // le moteur intègre L2 (non relu) sur la branche pendant que la porte tourne sur le commit de version
    const x = executant(dir, () => { if (!tard) tard = change(dir, 'src/b.ts', '1\n', 'feat(L2): légende'); });
    const r = releaseSuite(dir, ['patch'], x);
    expect(r.code).toBe(1);
    expect(tard).not.toBe('');
    expect(r.out).toContain(`L2 (${short(tard)})`);
    expect(r.out).toContain('tag v1.2.4 retiré, rien n\'est poussé');
    expect(x.appels.some((a) => a.startsWith('git push'))).toBe(false);
    expect(git(dir, 'tag', '--list')).toBe('v1.2.3');
    expect(git(dir, 'ls-remote', '--tags', 'origin')).toBe('');
  });

  it('reprise --suite : un lot non relu dans l’intervalle refuse avant la porte ; relu, la reprise publie', async () => {
    const dir = await projet();
    change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    await relire(dir, 'L1');
    let tard = '';
    const x1 = executant(dir, () => { if (!tard) tard = change(dir, 'src/b.ts', '1\n', 'feat(L2): légende'); });
    expect(releaseSuite(dir, ['patch'], x1).code).toBe(1);
    // reprise sans revue de L2 : refus levé avant toute étape
    const x2 = executant(dir);
    expect(() => releaseSuite(dir, [], x2)).toThrow(new RegExp(`L2 \\(${short(tard)}\\)`));
    expect(x2.appels).toEqual([]);
    await relire(dir, 'L2');
    const x3 = executant(dir);
    const r = releaseSuite(dir, [], x3);
    expect(r.code, r.out).toBe(0);
    expect(x3.appels).toContain('git push origin main v1.2.4');
    expect(git(dir, 'ls-remote', '--tags', 'origin')).toContain('refs/tags/v1.2.4');
  });
});

describe('L1099 — dernierTag : le dernier tag de version publié dans l’histoire de HEAD', () => {
  it('ordre numérique (v1.10.0 après v1.9.0), suffixes ignorés, tag hors de HEAD ignoré, tag exclu ignoré', () => {
    const dir = gitRepo();
    commit(dir, 'a', AT);
    git(dir, 'tag', 'v1.9.0');
    commit(dir, 'b', AT);
    git(dir, 'tag', 'v1.10.0');
    commit(dir, 'c', AT);
    git(dir, 'tag', 'v2.0.0-rc1');
    git(dir, 'tag', 'vieux');
    git(dir, 'checkout', '-q', '-b', 'autre');
    commit(dir, 'd', AT);
    git(dir, 'tag', 'v9.0.0');
    git(dir, 'checkout', '-q', 'main');
    expect(dernierTag(dir)).toBe('v1.10.0');
    expect(dernierTag(dir, 'v1.10.0')).toBe('v1.9.0');
    expect(dernierTag(gitRepo())).toBeNull();
  });

  it('sans tag, tout HEAD est l’intervalle : un lot non relu est nommé « aucun tag vX.Y.Z »', async () => {
    const dir = await projet();
    git(dir, 'tag', '-d', 'v1.2.3');
    change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    expect(refus(dir)).toContain('aucun tag vX.Y.Z');
  });
});
