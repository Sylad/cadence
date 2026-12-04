import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { compareSemver, forgetRegistry, REGISTRY_CACHE_FILE, serviceVersionLines } from '../src/service-version.js';
import { commit, delaiSousCharge, gitRepo, tempDir } from './helpers.js';

// L984 : vécu 01-12, le cadence du PATH (copie en service, L195) resté en 2.0.18 alors que 2.0.22 était publiée.
// lead tour et session start comparent la version en service au dist-tag latest et disent ⚠ avec la commande de mise à jour.

const registre = vi.hoisted(() => ({ tags: null as Record<string, string> | null, appels: 0, delais: [] as (number | undefined)[], reel: false }));
vi.mock('../src/release/release-stable.js', async (orig) => {
  const vrai = await orig<typeof import('../src/release/release-stable.js')>();
  return {
    ...vrai,
    distTags: (pkg: string, env: NodeJS.ProcessEnv, timeoutMs?: number) => {
      registre.appels++;
      registre.delais.push(timeoutMs);
      return registre.reel ? vrai.distTags(pkg, env, timeoutMs) : registre.tags;
    },
  };
});

const PKG = '@sylad/cadence';
const tags = (latest: string | null) => () => (latest ? { latest, stable: '2.0.10' } : null);

/** Une racine de service comme `npm run service` la pose : `service` → `releases/<sha12>`, worktree détaché du dépôt de cadence. */
function service(version: string): { root: string; repo: string } {
  const repo = gitRepo();
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: PKG, version }));
  execFileSync('git', ['add', 'package.json'], { cwd: repo });
  commit(repo, 'chore: version');
  const root = tempDir();
  const dir = join(root, 'releases', 'abc123def456');
  mkdirSync(join(root, 'releases'));
  execFileSync('git', ['worktree', 'add', '-q', '--detach', dir], { cwd: repo });
  symlinkSync(dir, join(root, 'service'));
  return { root, repo: realpathSync(repo) };
}

describe('serviceVersionLines (L984)', () => {
  it('copie en service en retard : ⚠, les deux versions et la commande qui la met à jour depuis le dépôt de cadence', () => {
    const { root, repo } = service('2.0.18');
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root }, tags('2.0.22'))).toEqual([
      `⚠ cadence en service 2.0.18, en retard sur la dernière publiée 2.0.22 — mettre à jour : cd ${repo} && git fetch --tags && npm run service -- v2.0.22`,
    ]);
  });
  it('à jour : une ligne sans ⚠ (la vérification se lit à chaque tour)', () => {
    const { root } = service('2.0.22');
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root }, tags('2.0.22'))).toEqual(['cadence en service 2.0.22 = dernière publiée']);
  });
  it('en avance (version pas encore publiée) : pas de ⚠', () => {
    const { root } = service('2.0.23');
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root }, tags('2.0.22'))).toEqual(['cadence en service 2.0.23, plus récente que la dernière publiée (2.0.22)']);
  });
  it('2.0.9 contre 2.0.10 : comparaison numérique, pas alphabétique', () => {
    const { root } = service('2.0.9');
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root }, tags('2.0.10'))[0]).toMatch(/^⚠ cadence en service 2\.0\.9, en retard sur la dernière publiée 2\.0\.10/);
  });
  it('registre muet : la ligne le dit, elle ne prétend pas la copie à jour', () => {
    const { root } = service('2.0.18');
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root }, tags(null))).toEqual([`cadence en service 2.0.18 · dernière publiée inconnue (le registre n'a pas répondu à npm view ${PKG} dist-tags)`]);
  });
  it('copie hors dépôt git : la commande reste donnée, à jouer dans le dépôt de cadence', () => {
    const root = tempDir();
    const dir = join(root, 'releases', 'x');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: PKG, version: '2.0.18' }));
    symlinkSync(dir, join(root, 'service'));
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root }, tags('2.0.22'))[0]).toMatch(/— mettre à jour : git fetch --tags && npm run service -- v2\.0\.22 \(dans le dépôt de cadence\)$/);
  });
  it('copie au package.json illisible : ⚠, version lancée inconnue', () => {
    const root = tempDir();
    mkdirSync(join(root, 'releases', 'x'), { recursive: true });
    symlinkSync(join(root, 'releases', 'x'), join(root, 'service'));
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root }, tags('2.0.22'))[0]).toMatch(/^⚠ copie de cadence en service illisible .*package\.json\) : version lancée inconnue$/);
  });
  it('sans copie en service, installation npm globale en retard : ⚠ et npm install -g', () => {
    const own = join(tempDir(), 'lib', 'node_modules', '@sylad', 'cadence');
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, 'package.json'), JSON.stringify({ name: PKG, version: '2.0.18' }));
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: tempDir() }, tags('2.0.22'), own)).toEqual([
      `⚠ cadence installé (npm) 2.0.18, en retard sur la dernière publiée 2.0.22 — mettre à jour : npm install -g ${PKG}@2.0.22`,
    ]);
  });
  it('sans copie en service, depuis un dépôt de travail : rien (rien n\'y est en service), et le registre n\'est pas interrogé', () => {
    let asked = false;
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: tempDir() }, () => ((asked = true), null), gitRepo())).toEqual([]);
    expect(asked).toBe(false);
  });
});

async function cad(cwd: string, env: NodeJS.ProcessEnv, ...argv: string[]): Promise<string> {
  const out: string[] = [];
  await run(argv, { cwd, env: { RAF_TODAY: '2026-12-01', ...env }, out: (l) => out.push(l), err: () => {}, now: () => new Date('2026-12-01T09:00:00') });
  return out.join('\n');
}

function projet(parent: string, nom?: string): string {
  const dir = nom ? join(parent, nom) : gitRepo(parent);
  if (nom) {
    mkdirSync(dir);
    for (const args of [['init', '-q', '-b', 'main'], ['config', 'user.email', 'test@example.com'], ['config', 'user.name', 'Test'], ['config', 'commit.gpgsign', 'false']]) execFileSync('git', args, { cwd: dir });
  }
  const plan = Plan.create(join(dir, '.cadence/raf.yaml'), nom ?? 'depot', 'L', '2026-11-01');
  plan.add('Un lot', '2026-11-01');
  plan.save();
  execFileSync('git', ['add', '.'], { cwd: dir });
  commit(dir, 'plan: init');
  return dir;
}

describe('lead tour et session start disent la version en service (L984)', () => {
  beforeEach(() => {
    registre.tags = { latest: '2.0.22' };
    registre.appels = 0;
    forgetRegistry();
  });
  it('lead tour : la ligne ⚠ avant les lignes de projets', async () => {
    const parent = tempDir();
    projet(parent);
    const { root, repo } = service('2.0.18');
    const lines = (await cad(parent, { CADENCE_SERVICE_ROOT: root }, 'lead', 'tour')).split('\n');
    const i = lines.findIndex((l) => l.startsWith('⚠ cadence en service'));
    expect(lines[i]).toBe(`⚠ cadence en service 2.0.18, en retard sur la dernière publiée 2.0.22 — mettre à jour : cd ${repo} && git fetch --tags && npm run service -- v2.0.22`);
    expect(lines.findIndex((l) => l.startsWith('depot · '))).toBeGreaterThan(i);
  });
  it('lead tour à jour : la ligne sans ⚠', async () => {
    const parent = tempDir();
    projet(parent);
    const { root } = service('2.0.22');
    expect((await cad(parent, { CADENCE_SERVICE_ROOT: root }, 'lead', 'tour')).split('\n')).toContain('cadence en service 2.0.22 = dernière publiée');
  });
  it('session start : une section « Version de cadence » en tête du rapport', async () => {
    const parent = tempDir();
    const dir = projet(parent);
    const { root } = service('2.0.18');
    const out = await cad(dir, { CADENCE_SERVICE_ROOT: root }, 'session', 'start');
    expect(out).toMatch(/— reprise du 2026-12-01\n\nVersion de cadence\n {2}⚠ cadence en service 2\.0\.18, en retard sur la dernière publiée 2\.0\.22 — mettre à jour : /);
  });
  it('session start --all : le registre n\'est interrogé qu\'une fois pour tous les projets', async () => {
    const parent = tempDir();
    projet(parent);
    projet(parent, 'b');
    const { root } = service('2.0.18');
    const out = await cad(parent, { CADENCE_SERVICE_ROOT: root }, 'session', 'start', '--all');
    expect(out.match(/⚠ cadence en service 2\.0\.18/g)).toHaveLength(2);
    expect(registre.appels).toBe(1);
  });
  it('sans copie en service (racine vide) : rien, et pas d\'appel au registre', async () => {
    const parent = tempDir();
    projet(parent);
    const out = await cad(parent, { CADENCE_SERVICE_ROOT: tempDir() }, 'lead', 'tour');
    expect(out).not.toContain('cadence en service');
    expect(registre.appels).toBe(0);
  });
});

describe('registre : délai court et cache disque daté (revue L984, 2)', () => {
  beforeEach(() => {
    registre.tags = { latest: '2.0.22' };
    registre.appels = 0;
    registre.delais = [];
    registre.reel = false;
    forgetRegistry();
  });
  it('la question au registre porte un délai de 3 s au plus', () => {
    const { root } = service('2.0.18');
    serviceVersionLines({ CADENCE_SERVICE_ROOT: root });
    expect(registre.delais).toHaveLength(1);
    expect(registre.delais[0]).toBeLessThanOrEqual(3_000);
  });
  // 3 s : le délai de la question au registre ; 2 s : la marge des processus lancés (git, npm), qui suit la charge de la machine (L812) :
  // 5 s sur une machine libre, 6,1 s mesurées sous une charge de 47 pour 32 cœurs ; un npm attendu sans délai (15 s par défaut, 30 s ici) reste rouge.
  it('registre qui ne répond pas (npm qui pend) : la ligne arrive en 3 s et la marge des processus (5 s sur machine libre), et dit le registre muet', () => {
    registre.reel = true;
    const { root } = service('2.0.18');
    const bin = tempDir();
    writeFileSync(join(bin, 'npm'), '#!/bin/sh\nexec sleep 30\n');
    chmodSync(join(bin, 'npm'), 0o755);
    // horloge monotone : sous la charge de la suite, l'horloge murale de WSL saute de +2,5 à +2,8 s toutes les ~32 s (relevé L1013, 02-12),
    // et Date.now() voyait 5,7 s quand vitest en mesurait 3,05 pour tout le test
    const t0 = performance.now();
    const lines = serviceVersionLines({ CADENCE_SERVICE_ROOT: root, PATH: `${bin}:/usr/bin:/bin` });
    expect(performance.now() - t0).toBeLessThan(3_000 + delaiSousCharge(2_000));
    expect(lines[0]).toMatch(/dernière publiée inconnue/);
    expect(existsSync(join(root, REGISTRY_CACHE_FILE))).toBe(false); // une absence de réponse n'est pas gardée
  }, 15_000);
  it('une réponse est gardée une heure sur disque : la commande suivante ne repose pas la question', () => {
    const { root } = service('2.0.18');
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root })[0]).toMatch(/^⚠ .* 2\.0\.22/);
    expect(registre.appels).toBe(1);
    const cache = JSON.parse(readFileSync(join(root, REGISTRY_CACHE_FILE), 'utf8')) as Record<string, { tags: Record<string, string>; at: string }>;
    expect(cache[PKG].tags.latest).toBe('2.0.22');
    expect(Math.abs(Date.parse(cache[PKG].at) - Date.now())).toBeLessThan(60_000);
    forgetRegistry(); // nouvelle commande
    registre.tags = { latest: '2.0.23' };
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root })[0]).toMatch(/dernière publiée 2\.0\.22/);
    expect(registre.appels).toBe(1);
  });
  it('cache de plus d\'une heure : la question est reposée et le cache réécrit', () => {
    const { root } = service('2.0.18');
    const vieux = new Date(Date.now() - 61 * 60 * 1000).toISOString();
    writeFileSync(join(root, REGISTRY_CACHE_FILE), JSON.stringify({ [PKG]: { tags: { latest: '2.0.20' }, at: vieux } }));
    registre.tags = { latest: '2.0.23' };
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root })[0]).toMatch(/dernière publiée 2\.0\.23/);
    expect(registre.appels).toBe(1);
    const cache = JSON.parse(readFileSync(join(root, REGISTRY_CACHE_FILE), 'utf8')) as Record<string, { tags: Record<string, string>; at: string }>;
    expect(cache[PKG].tags.latest).toBe('2.0.23');
    expect(cache[PKG].at).not.toBe(vieux);
  });
  it('cache de moins d\'une heure : lu sans question ; cache illisible : question posée', () => {
    const { root } = service('2.0.18');
    writeFileSync(join(root, REGISTRY_CACHE_FILE), JSON.stringify({ [PKG]: { tags: { latest: '2.0.20' }, at: new Date(Date.now() - 59 * 60 * 1000).toISOString() } }));
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root })[0]).toMatch(/dernière publiée 2\.0\.20/);
    expect(registre.appels).toBe(0);
    forgetRegistry();
    writeFileSync(join(root, REGISTRY_CACHE_FILE), '{pas du json');
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root })[0]).toMatch(/dernière publiée 2\.0\.22/);
    expect(registre.appels).toBe(1);
  });
});

describe('préversions : comparaison semver (revue L984, 3)', () => {
  it('3.0.0-rc.1 en service, 3.0.0 publiée : ⚠ en retard', () => {
    const { root } = service('3.0.0-rc.1');
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root }, tags('3.0.0'))[0]).toMatch(/^⚠ cadence en service 3\.0\.0-rc\.1, en retard sur la dernière publiée 3\.0\.0 — /);
  });
  it('ordre semver : préversion avant la version, identifiants numériques par valeur, build ignoré, hors semver non comparable', () => {
    expect(compareSemver('3.0.0-rc.1', '3.0.0')).toBeLessThan(0);
    expect(compareSemver('3.0.0', '3.0.0-rc.1')).toBeGreaterThan(0);
    expect(compareSemver('3.0.0-rc.2', '3.0.0-rc.10')).toBeLessThan(0);
    expect(compareSemver('3.0.0-alpha', '3.0.0-alpha.1')).toBeLessThan(0);
    expect(compareSemver('3.0.0-1', '3.0.0-alpha')).toBeLessThan(0);
    expect(compareSemver('3.0.0-rc.1', '2.9.9')).toBeGreaterThan(0);
    expect(compareSemver('2.0.22+build.5', '2.0.22')).toBe(0);
    expect(compareSemver('2.0.x', '2.0.22')).toBeNull();
  });
  it('version hors semver : ni en retard ni à jour, dit non comparable', () => {
    const { root } = service('dev');
    expect(serviceVersionLines({ CADENCE_SERVICE_ROOT: root }, tags('2.0.22'))).toEqual(['cadence en service dev · dernière publiée 2.0.22 : versions non comparables (hors semver)']);
  });
});
