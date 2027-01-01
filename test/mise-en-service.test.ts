import { execFile, execFileSync, spawn } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkAccepted, checkLotsDone, copiesDesVaguesNonFinies, direMod, direPurge, fingerprint, lanceursConnus, mettreEnService, versionPubliee } from '../scripts/mise-en-service.mjs';
import { cleanupTempDirs, delaiSousCharge, tempDir } from './helpers.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
afterAll(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
const plan = (statuses: Record<string, string>) =>
  `version: 1\nproject: "x"\nprefix: L\nlots:\n${Object.entries(statuses).map(([id, s]) => `  - { id: ${id}, title: "t", status: ${s}, estimate: 1, created: 2026-10-01 }`).join('\n')}\n`;

/**
 * Lance scripts/mise-en-service.mjs sans bloquer le worker : le script compile pour de vrai (tsc de src/ puis de v2/, deux passes
 * depuis 2.0.2), plus de 60 s sous charge ; en spawnSync, vitest perdait la réponse à onTaskUpdate (même cause que L480 et L567).
 */
const miseEnServiceCli = (args: string[], env: NodeJS.ProcessEnv) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const p = spawn('node', [join(REPO, 'scripts/mise-en-service.mjs'), ...args], { env });
    let stdout = '';
    let stderr = '';
    p.stdout.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
    p.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
    p.on('error', reject);
    p.on('close', (status) => resolve({ status, stdout, stderr }));
  });

function commitAll(dir: string, message: string, ...paths: string[]) {
  git(dir, 'add', '--', ...paths);
  git(dir, 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

/** Dépôt de travail : copie du paquet (sources, bin, scripts/qualite.mjs, scripts npm) avec un plan, node_modules du dépôt réel en lien. */
function workRepo(statuses: Record<string, string> = { L1: 'done' }) {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  for (const n of ['src', 'bin', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.build.json']) cpSync(join(REPO, n), join(dir, n), { recursive: true });
  // 09-11 : prepare compile aussi v2/ (cadence run), sans ses node_modules ni son dist
  cpSync(join(REPO, 'v2'), join(dir, 'v2'), { recursive: true, filter: (p) => !/[\\/]v2[\\/](node_modules|dist)(?:[\\/]|$)/.test(p) });
  // L538 : src/orchestrate/integrate.ts importe ../../scripts/qualite.mjs, sans quoi le tsc de l'installation échoue ; L722 : src/repo/repo-held.ts, ../scripts/arbre-non-commite.mjs.
  // Tous les scripts que « files » publie.
  mkdirSync(join(dir, 'scripts'));
  for (const f of (JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { files: string[] }).files.filter((n) => n.startsWith('scripts/'))) cpSync(join(REPO, f), join(dir, f));
  mkdirSync(join(dir, '.cadence'), { recursive: true });
  writeFileSync(join(dir, '.cadence/raf.yaml'), plan(statuses));
  writeFileSync(join(dir, '.gitignore'), 'dist/\nnode_modules/\n');
  symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'), 'dir');
  const first = commitAll(dir, 'feat(L1): premier', 'src', 'bin', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.build.json', 'scripts', '.cadence/raf.yaml', '.gitignore', 'v2');
  return { dir, first };
}

/**
 * Installation de test : les dépendances viennent du dépôt réel (pas de réseau), la compilation est la vraie — faite UNE fois par fichier
 * puis copiée (L480). Les sources mises en service sont toujours celles du paquet (workRepo les copie, les commits suivants n'ajoutent que
 * des .txt), donc le dist est le même pour toutes. Un tsc par mise en service bloquait le worker en synchrone plusieurs secondes, cinq de
 * suite dans un test plus de 60 s sous charge : vitest n'attend que 60 s la réponse de son processus principal à onTaskUpdate (birpc),
 * et l'échec remontait en « Unhandled Rejection : [vitest-worker]: Timeout calling "onTaskUpdate" », le fichier perdant son rapport.
 */
let distCompile: string | undefined;
const compiler = (dir: string) => {
  const out = join(tempDir(), 'dist');
  execFileSync(join(REPO, 'node_modules/.bin/tsc'), ['-p', join(dir, 'tsconfig.build.json'), '--outDir', out], { cwd: dir, stdio: 'pipe' });
  return out;
};
// L812 : la compilation unique se fait avant les tests, sous son propre délai : sinon le premier test qui installe la paie dans le sien (un test rejoué
// seul ou filtré aussi), et sous charge elle seule prend des dizaines de secondes. Les sources sont celles du dépôt, que workRepo copie.
beforeAll(() => { distCompile = compiler(REPO); }, delaiSousCharge(180_000));
const install = (dir: string) => {
  symlinkSync(join(REPO, 'node_modules'), join(dir, 'node_modules'), 'dir');
  distCompile ??= compiler(dir);
  cpSync(distCompile, join(dir, 'dist'), { recursive: true });
};

/** Met en service un commit par nom (un fichier ajouté), dans l'ordre ; rend leurs shas. */
const enService = (dir: string, root: string, binDir: string, names: string[], extra: Record<string, unknown> = {}) =>
  names.map((n) => {
    writeFileSync(join(dir, `${n}.txt`), n);
    const sha = commitAll(dir, `feat(L1): ${n}`, `${n}.txt`);
    mettreEnService({ repo: dir, rev: sha, root, binDir, install, ...extra });
    return sha;
  });

const places = () => ({ root: join(tempDir(), 'share'), binDir: join(tempDir(), 'bin') });

describe('le code en service est une copie séparée du dépôt de travail (L195)', () => {
  it('construit un worktree détaché, bascule service/ et les liens raf et cadence du bin-dir', () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    const r = mettreEnService({ repo: dir, rev: first, root, binDir, install });
    expect(r.sha).toBe(first);
    expect(existsSync(join(root, 'service', 'dist', 'cli.js'))).toBe(true);
    expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(first);
    expect(git(join(root, 'service'), 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD'); // détaché
    for (const n of ['raf', 'cadence']) {
      expect(lstatSync(join(binDir, n)).isSymbolicLink()).toBe(true);
      expect(realpathSync(join(binDir, n))).toBe(realpathSync(join(root, 'service', 'bin', `${n}.js`)));
    }
    expect(execFileSync(join(binDir, 'cadence'), ['--version'], { encoding: 'utf8' }).trim()).toMatch(/^\d+\.\d+\.\d+/);
    expect(realpathSync(join(binDir, 'raf'))).not.toContain(realpathSync(dir));
  });

  it("npm run build, un build:service-like, prepare et un fichier src modifié dans le dépôt de travail laissent l'empreinte du service inchangée", async () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    const before = fingerprint(join(root, 'service'));

    // L567 : trois tsc complets à la suite ; en asynchrone pour ne pas bloquer le worker (vitest attend 60 s sa réponse à onTaskUpdate), avec un délai à la mesure de leur coût sous charge (29 s sur 30 relevés avec quatre suites en parallèle)
    const npmRun = (script: string) => promisify(execFile)('npm', ['run', '--silent', script], { cwd: dir });
    await npmRun('build');
    await npmRun('prepare'); // écrit dist/ du dépôt de travail
    appendFileSync(join(dir, 'src/dates.ts'), '\nexport const nonRevu = 1;\n');
    appendFileSync(join(dir, 'bin/raf.js'), '\n// non revu\n');
    await npmRun('prepare');
    commitAll(dir, 'feat(L2): non revu', 'src', 'bin');

    expect(fingerprint(join(root, 'service'))).toBe(before);
    expect(readFileSync(join(root, 'service', 'bin', 'raf.js'), 'utf8')).not.toContain('non revu');
    expect(readFileSync(join(root, 'service', 'dist', 'dates.js'), 'utf8')).not.toContain('nonRevu');
  }, delaiSousCharge(180_000));

  it("npm ci (réinstallation des dépendances) dans le dépôt de travail ne touche pas non plus au service", () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    const before = fingerprint(join(root, 'service'));
    // le service a ses propres dépendances : on supprime celles du dépôt de travail, comme le fait npm ci
    rmSync(join(dir, 'node_modules'), { recursive: true, force: true });
    expect(existsSync(join(root, 'service', 'node_modules', 'yaml', 'package.json'))).toBe(true);
    expect(fingerprint(join(root, 'service'))).toBe(before);
    expect(execFileSync(join(binDir, 'cadence'), ['--version'], { encoding: 'utf8' }).trim()).toMatch(/^\d+/);
  });

  it("refuse un sha qui n'est pas un ancêtre de HEAD ou qui n'existe pas, sans rien changer", () => {
    const { dir, first } = workRepo();
    git(dir, 'checkout', '-q', '-b', 'autre');
    writeFileSync(join(dir, 'x.txt'), 'x');
    const off = commitAll(dir, 'feat(L1): ailleurs', 'x.txt');
    git(dir, 'checkout', '-q', 'main');
    const { root, binDir } = places();
    expect(() => mettreEnService({ repo: dir, rev: off, root, binDir, install })).toThrow(/pas un ancêtre de HEAD/);
    expect(() => mettreEnService({ repo: dir, rev: 'inconnu', root, binDir, install })).toThrow(/pas un commit/);
    expect(existsSync(join(root, 'service'))).toBe(false);
    expect(existsSync(join(binDir, 'raf'))).toBe(false);
    expect(checkAccepted(dir, first)).toBe(first);
  });

  it("refuse un sha dont les commits citent un lot non rendu (doing), même ancêtre de HEAD", () => {
    const { dir } = workRepo({ L1: 'done', L2: 'doing' });
    writeFileSync(join(dir, 'a.txt'), 'a');
    const sha = commitAll(dir, 'feat(L2): en cours', 'a.txt');
    const { root, binDir } = places();
    expect(() => mettreEnService({ repo: dir, rev: sha, root, binDir, install })).toThrow(/L2 \(doing\)/);
    expect(existsSync(join(root, 'service'))).toBe(false);
  });

  it("accepte un sha dont le lot est rendu même avec un lot rendu non conforme au-dessus ; les commits « plan: » ne comptent pas", () => {
    const { dir, first } = workRepo({ L1: 'done', L2: 'doing' });
    writeFileSync(join(dir, 'a.txt'), 'a');
    const accepted = commitAll(dir, 'plan: L2 démarré', 'a.txt');
    writeFileSync(join(dir, 'b.txt'), 'b');
    commitAll(dir, 'feat(L2): au-dessus, non accepté', 'b.txt');
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: accepted, root, binDir, install });
    expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(accepted);
    expect(() => mettreEnService({ repo: dir, rev: 'HEAD', root, binDir, install })).toThrow(/L2 \(doing\)/);
    expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(accepted); // le service n'a pas bougé
    expect(first).toBeTruthy();
  });

  describe('L984 — un tag v<x.y.z> publié passe sans la porte des lots, un sha quelconque la passe toujours', () => {
    const version = (JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { version: string }).version;
    const nom = (JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { name: string }).name;
    /** Une copie en service (« 2.0.18 »), puis un commit d'un lot non clos et le tag de release posé dessus (comme v2.0.22 sur L968…). */
    const publieAvecLotsOuverts = (annote = false) => {
      const { dir, first } = workRepo({ L1: 'done', L2: 'doing', L3: 'todo' });
      const { root, binDir } = places();
      mettreEnService({ repo: dir, rev: first, root, binDir, install });
      writeFileSync(join(dir, 'a.txt'), 'a');
      commitAll(dir, 'feat(L2): en cours', 'a.txt');
      writeFileSync(join(dir, 'b.txt'), 'b');
      const release = commitAll(dir, 'fix(L3): à faire', 'b.txt');
      if (annote) git(dir, 'tag', '-a', `v${version}`, '-m', `release ${version}`);
      else git(dir, 'tag', `v${version}`);
      return { dir, root, binDir, first, release };
    };
    /** Registre simulé : `<nom>@<version>` y est publié depuis le commit `gitHead`. */
    const registre = (gitHead: string, demandes: string[] = []) => (n: string, v: string) => (demandes.push(`${n}@${v}`), { gitHead });
    const REFUS = /mise en service refusée : lot non accepté[^\n]*\nexception « version publiée » non appliquée à v[^\n]* ; la porte des lots s'applique/;

    it('vrai tag (léger) au commit que le registre donne, lots non clos dessous : accepté, la version du tag est en service', () => {
      const { dir, root, binDir, release } = publieAvecLotsOuverts();
      const demandes: string[] = [];
      const r = mettreEnService({ repo: dir, rev: `v${version}`, root, binDir, install, gitHeadPublie: registre(release, demandes) });
      expect(demandes).toEqual([`${nom}@${version}`]);
      expect(r.published).toEqual({ version, ref: `refs/tags/v${version}`, proof: 'registre npm' });
      expect(r.refus).toBeUndefined();
      expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(release);
    });

    it("tag annoté d'une version que le registre ne connaît pas : refusé par la porte des lots (un tag annoté ne prouve aucune publication)", () => {
      const { dir, root, binDir, first } = publieAvecLotsOuverts(true);
      const inconnu = () => ({ raison: `le registre npm ne connaît pas ${nom}@${version}` });
      expect(() => mettreEnService({ repo: dir, rev: `v${version}`, root, binDir, install, gitHeadPublie: inconnu })).toThrow(REFUS);
      expect(() => mettreEnService({ repo: dir, rev: `v${version}`, root, binDir, install, gitHeadPublie: inconnu })).toThrow(/le registre npm ne connaît pas/);
      expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(first);
    });

    it('tag annoté au commit publié : accepté par le registre, comme un tag léger (le sha comparé est celui du commit)', () => {
      const { dir, root, binDir, release } = publieAvecLotsOuverts(true);
      const r = mettreEnService({ repo: dir, rev: `v${version}`, root, binDir, install, gitHeadPublie: registre(release) });
      expect(r.published?.proof).toBe('registre npm');
      expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(release);
    });

    it('tag léger déplacé sur un autre commit que celui publié (même version dans package.json) : refusé par la porte des lots', () => {
      const { dir, root, binDir, first, release } = publieAvecLotsOuverts();
      writeFileSync(join(dir, 'c.txt'), 'c');
      const apres = commitAll(dir, 'feat(L2): après la release, non revu', 'c.txt');
      git(dir, 'tag', '-f', `v${version}`, apres);
      expect(versionPubliee(dir, `v${version}`, registre(release))).toEqual({
        version,
        ref: `refs/tags/v${version}`,
        refus: `le tag v${version} pointe ${apres.slice(0, 7)}, le registre npm donne ${release.slice(0, 7)} pour ${nom}@${version}`,
      });
      expect(() => mettreEnService({ repo: dir, rev: `v${version}`, root, binDir, install, gitHeadPublie: registre(release) })).toThrow(REFUS);
      expect(() => mettreEnService({ repo: dir, rev: `v${version}`, root, binDir, install, gitHeadPublie: registre(release) })).toThrow(new RegExp(`pointe ${apres.slice(0, 7)}, le registre npm donne ${release.slice(0, 7)}`));
      expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(first);
    });

    it('le même commit donné par son sha (non publié) : toujours refusé par la porte des lots, sans interroger le registre', () => {
      const { dir, root, binDir, first, release } = publieAvecLotsOuverts();
      const demandes: string[] = [];
      expect(() => mettreEnService({ repo: dir, rev: release, root, binDir, install, gitHeadPublie: registre(release, demandes) })).toThrow(/L2 \(doing\), L3 \(todo\)|L3 \(todo\), L2 \(doing\)/);
      expect(demandes).toEqual([]);
      expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(first);
    });

    it.each([
      ['registre injoignable', () => ({ raison: 'registre npm injoignable' }), /registre npm injoignable/],
      ['version publiée sans gitHead', () => ({}), /le registre npm ne donne pas de gitHead pour/],
      ["gitHead qui n'est pas un sha complet", () => ({ gitHead: 'abc1234' }), /le registre npm ne donne pas de gitHead pour/],
    ])("%s : pas d'exception, la porte des lots s'applique et le message le dit", (_nom, gitHeadPublie, raison) => {
      const { dir, root, binDir, first } = publieAvecLotsOuverts();
      expect(() => mettreEnService({ repo: dir, rev: `v${version}`, root, binDir, install, gitHeadPublie })).toThrow(REFUS);
      expect(() => mettreEnService({ repo: dir, rev: `v${version}`, root, binDir, install, gitHeadPublie })).toThrow(raison);
      expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(first);
    });

    it("tag de version sans preuve mais lots tous clos : la porte des lots passe, le résultat dit que l'exception n'a pas joué", () => {
      const { dir } = workRepo({ L1: 'done' });
      const { root, binDir } = places();
      git(dir, 'tag', `v${version}`);
      const r = mettreEnService({ repo: dir, rev: `v${version}`, root, binDir, install, gitHeadPublie: () => ({ raison: 'registre npm injoignable' }) });
      expect(r.published).toBeNull();
      expect(r.refus).toBe(`exception « version publiée » non appliquée à v${version} : registre npm injoignable ; la porte des lots s'applique`);
    });

    it("L964 : tag publié hors de HEAD (dépôt du lead pas tiré, seulement git fetch --tags) : accepté, la version du tag est en service", () => {
      const { dir, root, binDir, release } = publieAvecLotsOuverts();
      git(dir, 'reset', '-q', '--hard', 'HEAD~2'); // HEAD revient avant la release : le tag n'est plus un ancêtre de HEAD
      expect(() => git(dir, 'merge-base', '--is-ancestor', release, 'HEAD')).toThrow();
      const r = mettreEnService({ repo: dir, rev: `v${version}`, root, binDir, install, gitHeadPublie: registre(release) });
      expect(r.published?.proof).toBe('registre npm');
      expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(release);
    });

    it("L964 : tag hors de HEAD sans preuve de publication : toujours refusé (code non accepté)", () => {
      const { dir, root, binDir, first } = publieAvecLotsOuverts();
      git(dir, 'reset', '-q', '--hard', 'HEAD~2');
      expect(() => mettreEnService({ repo: dir, rev: `v${version}`, root, binDir, install, gitHeadPublie: () => ({ raison: 'registre npm injoignable' }) })).toThrow(/n'est pas un ancêtre de HEAD/);
      expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(first);
    });

    it("L964 : tag de version absent du dépôt local : le refus dit git fetch --tags", () => {
      const { dir } = workRepo();
      const { root, binDir } = places();
      expect(() => mettreEnService({ repo: dir, rev: 'v99.0.0', root, binDir, install, gitHeadPublie: registre('0'.repeat(40)) })).toThrow(/« v99\.0\.0 » n'est pas un commit du dépôt \(tag d'une version publiée absent d'ici : git fetch --tags d'abord\)/);
      expect(() => mettreEnService({ repo: dir, rev: 'nimporte', root, binDir, install })).toThrow(/n'est pas un commit du dépôt$/);
    });

    it('versionPubliee : un tag dont le package.json ne porte pas la version, un nom hors forme ou une branche ne sont pas des tags de version', () => {
      const { dir, first } = workRepo();
      git(dir, 'tag', '-a', 'v0.0.1', '-m', 'faux');
      expect(versionPubliee(dir, 'v0.0.1', registre(first))).toBeNull();
      git(dir, 'tag', '-a', 'release', '-m', 'x');
      expect(versionPubliee(dir, 'release', registre(first))).toBeNull();
      git(dir, 'branch', `v${version}`);
      expect(versionPubliee(dir, `v${version}`, registre(first))).toBeNull();
      expect(versionPubliee(dir, 'HEAD', registre(first))).toBeNull();
    });
  });

  it("un lot abandonné (dropped) dont chaque commit est annulé par un git revert sous le sha ne bloque plus (L207)", () => {
    const { dir } = workRepo({ L1: 'done', L2: 'dropped' });
    writeFileSync(join(dir, 'a.txt'), 'a');
    commitAll(dir, 'feat(L2): travail', 'a.txt');
    git(dir, 'revert', '--no-edit', 'HEAD');
    const { root, binDir } = places();
    const r = mettreEnService({ repo: dir, rev: 'HEAD', root, binDir, install });
    expect(r.sha).toBe(git(dir, 'rev-parse', 'HEAD'));
  });

  it("un lot abandonné dont un commit n'est pas annulé bloque toujours (L207)", () => {
    const { dir } = workRepo({ L1: 'done', L2: 'dropped' });
    writeFileSync(join(dir, 'a.txt'), 'a');
    commitAll(dir, 'feat(L2): annulé', 'a.txt');
    git(dir, 'revert', '--no-edit', 'HEAD');
    writeFileSync(join(dir, 'b.txt'), 'b');
    commitAll(dir, 'fix(L2): resté', 'b.txt');
    expect(() => checkLotsDone(dir, 'HEAD', undefined)).toThrow(/L2 \(dropped\)/);
    // un lot abandonné sans aucun revert bloque aussi
    const seul = workRepo({ L1: 'done', L3: 'dropped' });
    writeFileSync(join(seul.dir, 'c.txt'), 'c');
    commitAll(seul.dir, 'feat(L3): jamais annulé', 'c.txt');
    expect(() => checkLotsDone(seul.dir, 'HEAD', undefined)).toThrow(/L3 \(dropped\)/);
  });

  it('un lot à refaire dont les commits sont annulés un à un ne bloque plus les suivants, un travail resté bloque toujours (L1358)', () => {
    const { dir } = workRepo({ L1: 'done', L2: 'todo' });
    const base = git(dir, 'rev-parse', 'HEAD');
    writeFileSync(join(dir, 'a.txt'), 'a');
    commitAll(dir, 'feat(L2): annulé', 'a.txt');
    expect(() => checkLotsDone(dir, 'HEAD', base)).toThrow(/L2 \(todo\)/);
    git(dir, 'revert', '--no-edit', 'HEAD');
    expect(() => checkLotsDone(dir, 'HEAD', base)).not.toThrow();
    writeFileSync(join(dir, 'b.txt'), 'b');
    commitAll(dir, 'fix(L2): resté', 'b.txt');
    expect(() => checkLotsDone(dir, 'HEAD', base)).toThrow(/L2 \(todo\)/);
  });

  it('L246 — checkLotsDone lit le plan à .cadence/raf.yaml (le docs/plan/raf.yaml hérité n\'est plus lu depuis 3.1.0, L1040)', () => {
    const { dir } = workRepo({ L1: 'done', L3: 'dropped' });
    writeFileSync(join(dir, 'c.txt'), 'c');
    commitAll(dir, 'feat(L3): jamais annulé', 'c.txt');
    expect(() => checkLotsDone(dir, 'HEAD', undefined)).toThrow(/L3 \(dropped\)/);
  });

  it('L396 — checkLotsDone lit les lots archivés (.cadence/archive/<année>.yaml) comme ceux du plan : un lot done archivé passe, un dropped archivé non annulé bloque', () => {
    const { dir } = workRepo({ L1: 'done', L2: 'dropped', L3: 'todo' });
    mkdirSync(join(dir, '.cadence/archive'), { recursive: true });
    writeFileSync(join(dir, '.cadence/raf.yaml'), plan({ L3: 'todo' }));
    writeFileSync(join(dir, '.cadence/archive/2025.yaml'), plan({ L1: 'done' }));
    writeFileSync(join(dir, '.cadence/archive/2026.yaml'), plan({ L2: 'dropped' }));
    commitAll(dir, 'plan: L1 2 lot(s) archivé(s)', '.cadence');
    writeFileSync(join(dir, 'a.txt'), 'a');
    commitAll(dir, 'fix(L1): suite du lot archivé', 'a.txt');
    expect(() => checkLotsDone(dir, 'HEAD', undefined)).not.toThrow();
    writeFileSync(join(dir, 'b.txt'), 'b');
    commitAll(dir, 'feat(L2): jamais annulé', 'b.txt');
    expect(() => checkLotsDone(dir, 'HEAD', undefined)).toThrow(/L2 \(dropped\)/);
    expect(() => checkLotsDone(dir, 'HEAD', undefined)).not.toThrow(/absent du plan/);
  });

  it("une installation qui échoue ne change rien : ni service/, ni liens, ni worktree restant", () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    const ok = mettreEnService({ repo: dir, rev: first, root, binDir, install });
    writeFileSync(join(dir, 'c.txt'), 'c');
    const second = commitAll(dir, 'feat(L1): second', 'c.txt');
    expect(() => mettreEnService({ repo: dir, rev: second, root, binDir, install: () => { throw new Error('npm ci en échec'); } })).toThrow(/rien n'a changé/);
    expect(readlinkSync(join(root, 'service'))).toBe(ok.dir);
    expect(existsSync(join(root, 'releases', second.slice(0, 12)))).toBe(false);
    expect(git(dir, 'worktree', 'list')).not.toContain(second.slice(0, 12));
  });

  it('met à jour : la nouvelle version prend service/ et la précédente reste pour un retour en arrière', () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    const shas = [first, ...enService(dir, root, binDir, ['b'])];
    expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(shas[1]);
    expect(existsSync(join(root, 'releases', shas[0].slice(0, 12)))).toBe(true);
  });

  it('L330 — garde la version servie et les 3 précédentes, retire les autres (worktree remove + prune)', () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    const shas = [first, ...enService(dir, root, binDir, ['b', 'c', 'd', 'e', 'f'])];
    const present = (sha: string) => existsSync(join(root, 'releases', sha.slice(0, 12)));
    expect(shas.map(present)).toEqual([false, false, true, true, true, true]);
    const listed = git(dir, 'worktree', 'list', '--porcelain');
    expect(listed).not.toContain(shas[0].slice(0, 12));
    expect(listed).toContain(shas[2].slice(0, 12));
  }, delaiSousCharge(120_000));

  it("L330 — la rétention suit l'ordre de mise en service, pas la date de l'installation ni l'âge", () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    const shas = [first, ...enService(dir, root, binDir, ['b', 'c', 'd'])];
    // retour en arrière sur la plus ancienne : elle redevient la servie, donc la plus récente de l'ordre ; la plus ancienne par l'ordre part ensuite
    mettreEnService({ repo: dir, rev: shas[0], root, binDir, install });
    expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(shas[0]);
    const [e] = enService(dir, root, binDir, ['e']);
    const present = (sha: string) => existsSync(join(root, 'releases', sha.slice(0, 12)));
    // ordre : b, c, d, a (retour), e -> gardées : e, a, d, c ; b retirée
    expect([shas[0], shas[1], shas[2], shas[3], e].map(present)).toEqual([true, false, true, true, true]);
  }, delaiSousCharge(120_000));

  it('L330 — une copie vieille de plusieurs semaines mais dans les 4 dernières mises en service reste', () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    const longAgo = new Date(Date.now() - 60 * 24 * 3600 * 1000);
    utimesSync(join(root, 'releases', first.slice(0, 12), '.mise-en-service-ok'), longAgo, longAgo);
    enService(dir, root, binDir, ['b', 'c']);
    expect(existsSync(join(root, 'releases', first.slice(0, 12)))).toBe(true);
  }, delaiSousCharge(120_000));

  it("L330 — jamais une copie qu'un processus vivant utilise : son cwd, ou son script en argument", async () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    const second = enService(dir, root, binDir, ['b'])[0];
    const cwdUser = spawn('sleep', ['60'], { cwd: join(root, 'releases', first.slice(0, 12)), stdio: 'ignore' });
    const scriptUser = spawn('node', ['-e', 'setTimeout(() => {}, 60000)', join(root, 'releases', second.slice(0, 12), 'bin', 'raf.js')], { stdio: 'ignore' });
    try {
      await observable(() => cwdDe(cwdUser.pid) === join(root, 'releases', first.slice(0, 12)) && cmdlineDe(scriptUser.pid).includes(join('releases', second.slice(0, 12), 'bin', 'raf.js')));
      const rest = enService(dir, root, binDir, ['c', 'd', 'e', 'f']);
      expect(existsSync(join(root, 'releases', first.slice(0, 12)))).toBe(true);
      expect(existsSync(join(root, 'releases', second.slice(0, 12)))).toBe(true);
      expect(existsSync(join(root, 'releases', rest[0].slice(0, 12)))).toBe(true);
      cwdUser.kill();
      scriptUser.kill();
      await Promise.all([sorti(cwdUser), sorti(scriptUser)]);
      enService(dir, root, binDir, ['g']);
      expect(existsSync(join(root, 'releases', first.slice(0, 12)))).toBe(false);
      expect(existsSync(join(root, 'releases', second.slice(0, 12)))).toBe(false);
    } finally {
      cwdUser.kill();
      scriptUser.kill();
    }
  }, delaiSousCharge(120_000));

  it("L330 — une vague vivante garde sa copie : son processus tourne sur tool/bin/cadence.js, dont node_modules renvoie à la copie", async () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    const copieA = join(root, 'releases', first.slice(0, 12));
    mkdirSync(join(copieA, 'node_modules'), { recursive: true });
    const tool = join(tempDir(), 'tool');
    mkdirSync(join(tool, 'bin'), { recursive: true });
    writeFileSync(join(tool, 'bin', 'cadence.js'), 'setTimeout(() => {}, 60000);\n');
    symlinkSync(join(copieA, 'node_modules'), join(tool, 'node_modules'));
    const wave = spawn('node', [join(tool, 'bin', 'cadence.js')], { stdio: 'ignore' });
    try {
      await observable(() => cmdlineDe(wave.pid).includes(join(tool, 'bin', 'cadence.js')));
      enService(dir, root, binDir, ['b', 'c', 'd', 'e']);
      expect(existsSync(copieA)).toBe(true);
      wave.kill();
      await sorti(wave);
      enService(dir, root, binDir, ['f']);
      expect(existsSync(copieA)).toBe(false);
    } finally {
      wave.kill();
    }
  }, delaiSousCharge(120_000));

  it("L330 — jamais une copie qu'un processus vivant utilise, même quand la racine passe par un lien symbolique", async () => {
    const { dir, first } = workRepo();
    const { root: reel, binDir } = places();
    // --root (ou le home) atteint par un lien : /proc/<pid>/cwd donne le chemin réel, la purge compare au chemin du lien
    const lien = join(tempDir(), 'lien');
    mkdirSync(reel, { recursive: true });
    symlinkSync(reel, lien, 'dir');
    mettreEnService({ repo: dir, rev: first, root: lien, binDir, install });
    const user = spawn('sleep', ['60'], { cwd: join(reel, 'releases', first.slice(0, 12)), stdio: 'ignore' });
    try {
      await observable(() => cwdDe(user.pid) === join(realpathSync(reel), 'releases', first.slice(0, 12)));
      enService(dir, lien, binDir, ['b', 'c', 'd', 'e']);
      expect(existsSync(join(reel, 'releases', first.slice(0, 12)))).toBe(true);
      user.kill();
      await sorti(user);
      enService(dir, lien, binDir, ['f']);
      expect(existsSync(join(reel, 'releases', first.slice(0, 12)))).toBe(false);
    } finally {
      user.kill();
    }
  }, delaiSousCharge(120_000));

  /** Attend que le processus lancé soit observable par la purge (/proc) : sous charge, 100 ms ne suffisent pas à ce que le fils ait fait son chdir/exec. */
  // Un processus tué peut sortir avant qu'on s'abonne à 'exit' (sous charge, le second des deux tués d'un coup sort pendant qu'on attend le premier) :
  // l'événement passé ne revient plus et l'attente durait jusqu'au délai du test (porte de L1043). Déjà sorti : rien à attendre.
  const sorti = (p: { exitCode: number | null; signalCode: NodeJS.Signals | null; once: (e: 'exit', f: () => void) => unknown }) =>
    new Promise<void>((r) => {
      if (p.exitCode !== null || p.signalCode !== null) return r();
      p.once('exit', () => r());
    });
  const observable = async (ok: () => boolean, tours = 400) => {
    for (let i = 0; i < tours && !ok(); i++) await new Promise((r) => setTimeout(r, 25));
    expect(ok()).toBe(true);
  };
  const cwdDe = (pid: number | undefined) => {
    try {
      return readlinkSync(`/proc/${pid}/cwd`);
    } catch {
      return '';
    }
  };
  const cmdlineDe = (pid: number | undefined) => {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, 'utf8');
    } catch {
      return '';
    }
  };

  /** Un dépôt de projet dont la porte (`porte.test`) est `porte`, et un faux claude : sa 1re session commite fait.txt, les suivantes corrige.txt. */
  const projet = (porte: (trace: string) => string) => {
    const haut = tempDir(), repo = join(haut, 'projet'), bin = join(haut, 'bin'), trace = join(haut, 'trace');
    for (const d of [repo, bin, trace]) mkdirSync(d, { recursive: true });
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: ${porte(trace)}\n`);
    git(repo, 'init', '-q', '-b', 'main');
    for (const [k, v] of [['user.email', 't@example.com'], ['user.name', 'T'], ['commit.gpgsign', 'false']]) git(repo, 'config', k, v);
    commitAll(repo, 'base', 'cadence.yaml');
    writeFileSync(join(bin, 'claude'), `#!/bin/bash
f=corrige.txt; [ -f "${trace}/vu" ] || f=fait.txt; touch "${trace}/vu"
echo ok > $f; git add -A; git commit -qm "ajoute $f"
printf '{"session_id":"s","total_cost_usd":0,"result":"=== FINI ===","subtype":"success"}'
`, { mode: 0o755 });
    return { repo, trace, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } };
  };

  // Vécu du 01-01, 14 h 07 (note du lot L1389 au plan) : run de L1385 perdu après 54 min, ENOENT releases/c85c1b6f4a99/v2/briefs/bras-A.md. Ce brief n'est lu
  // qu'à la correction d'une porte rouge, longtemps après le départ. Les mises en service tombent pendant la porte : pendant une session, la sauvegarde
  // programmée du run (scripts/sauvegarde-run.mjs) nomme la copie et la garde par hasard ; pendant la porte, plus rien ne la nomme.
  it('L1389 — un vrai cadence run lancé par le lien garde sa copie après six mises en service, et va au bout de sa correction', async () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    const v2Dist = join(tempDir(), 'dist');
    await promisify(execFile)(join(REPO, 'node_modules/.bin/tsc'), ['-p', join(REPO, 'v2/tsconfig.json'), '--outDir', v2Dist]);
    const avecV2 = (d: string) => { install(d); cpSync(v2Dist, join(d, 'v2', 'dist'), { recursive: true }); };
    mettreEnService({ repo: dir, rev: first, root, binDir, install: avecV2 });
    const copie = join(root, 'releases', first.slice(0, 12)), attente = join(tempDir(), 'porte.sh');
    writeFileSync(attente, 'touch "$1/porte"; for i in $(seq 1800); do [ -f "$1/go" ] && break; sleep 0.1; done; test -f corrige.txt\n');
    const p = projet((trace) => `bash ${attente} ${trace}`);
    const run = spawn(join(binDir, 'cadence'), ['run', 'Crée fait.txt'], { cwd: p.repo, env: p.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let sortie = '';
    for (const flux of [run.stdout, run.stderr]) flux.setEncoding('utf8').on('data', (d: string) => { sortie += d; });
    try {
      await observable(() => existsSync(join(p.trace, 'porte')), 2400);
      enService(dir, root, binDir, ['b', 'c', 'd', 'e', 'f', 'g'], { install: avecV2 });
      expect(existsSync(copie)).toBe(true);
      writeFileSync(join(p.trace, 'go'), '');
      await sorti(run);
      expect(sortie).not.toContain('ENOENT');
      expect(run.exitCode, sortie).toBe(0);
      expect(git(p.repo, 'log', '--format=%s', '-2')).toBe('ajoute corrige.txt\najoute fait.txt');
      enService(dir, root, binDir, ['h'], { install: avecV2 });
      expect(existsSync(copie)).toBe(false); // fini : sa copie part à la mise en service suivante
    } finally {
      run.kill('SIGKILL');
    }
  }, delaiSousCharge(240_000));

  it('L1389 — cadence verify --gate lancée par le lien garde sa copie ; tuée, elle ne la garde plus', async () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    const copie = join(root, 'releases', first.slice(0, 12)), p = projet((trace) => `touch ${trace}/porte && sleep 120`);
    const porte = spawn(join(binDir, 'cadence'), ['verify', '--gate', '--sha', git(p.repo, 'rev-parse', 'HEAD')], { cwd: p.repo, env: { ...p.env, TMPDIR: tempDir() }, stdio: 'ignore', detached: true });
    try {
      await observable(() => existsSync(join(p.trace, 'porte')), 2400);
      enService(dir, root, binDir, ['b', 'c', 'd', 'e', 'f']);
      expect(existsSync(copie)).toBe(true);
      process.kill(-porte.pid!, 'SIGKILL');
      await sorti(porte);
      enService(dir, root, binDir, ['g']);
      expect(existsSync(copie)).toBe(false);
    } finally {
      try { process.kill(-porte.pid!, 'SIGKILL'); } catch { /* déjà mort */ }
    }
  }, delaiSousCharge(180_000));

  it('L1389 — le lien bascule pendant l\'installation (autre mise en service) : la copie notée est celle servie juste avant la bascule, pas au départ', async () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    const [b] = enService(dir, root, binDir, ['b']);
    mettreEnService({ repo: dir, rev: first, root, binDir, install }); // retour en arrière : first est servie quand la suivante commence
    writeFileSync(join(dir, 'c.txt'), 'c');
    const c = commitAll(dir, 'feat(L1): c', 'c.txt');
    let p: ReturnType<typeof spawn> | undefined;
    try {
      mettreEnService({ repo: dir, rev: c, root, binDir, install: (d: string) => {
        install(d);
        mettreEnService({ repo: dir, rev: b, root, binDir, install, inUse: () => new Set([c.slice(0, 12)]) }); // npm ci, en cours, tient c par son cwd
        p = spawn('node', ['-e', 'setTimeout(() => {}, 60000)', join(binDir, 'cadence')], { stdio: 'ignore' });
        for (const fin = Date.now() + 10_000; !cmdlineDe(p.pid).includes(binDir) && Date.now() < fin;) execFileSync('sleep', ['0.02']);
      } });
      const [note] = readdirSync(join(root, 'tenues')).filter((n) => n.startsWith(`${p!.pid}-`));
      const { copies } = JSON.parse(readFileSync(join(root, 'tenues', note), 'utf8')) as { copies: string[] };
      expect(copies).toContain(b.slice(0, 12));
      expect(copies).not.toContain(first.slice(0, 12));
    } finally {
      p?.kill();
    }
  }, delaiSousCharge(120_000));

  it('L1389 — une note qui ne s\'écrit pas arrête la mise en service avant la bascule : la version servie ne change pas', async () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    const ok = mettreEnService({ repo: dir, rev: first, root, binDir, install });
    writeFileSync(join(root, 'tenues'), ''); // un fichier à la place du dossier
    const p = spawn('node', ['-e', 'setTimeout(() => {}, 60000)', join(binDir, 'cadence')], { stdio: 'ignore' });
    try {
      await observable(() => cmdlineDe(p.pid).includes(binDir));
      expect(() => enService(dir, root, binDir, ['b'])).toThrow(/mise en service interrompue, rien n'a changé : .*tenues/);
      expect(readlinkSync(join(root, 'service'))).toBe(ok.dir);
    } finally {
      p.kill();
    }
  });

  /** Une vague de `launch` : `<launch>/.cadence/runs/<id>/` avec son wave.json et, si `modules`, l'instantané dont tool/node_modules y renvoie. */
  const faussVague = (launch: string, id: string, status: string, modules?: string) => {
    const w = join(launch, '.cadence', 'runs', id);
    mkdirSync(join(w, 'tool'), { recursive: true });
    writeFileSync(join(w, 'wave.json'), JSON.stringify({ id, status }));
    if (modules) symlinkSync(modules, join(w, 'tool', 'node_modules'), 'dir');
  };

  it("L330 — une vague non terminée sans processus vivant garde la copie que vise son tool/node_modules ; une vague terminée non", () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    const copieA = join(root, 'releases', first.slice(0, 12));
    mkdirSync(join(copieA, 'node_modules'), { recursive: true });
    const [second] = enService(dir, root, binDir, ['b']);
    const copieB = join(root, 'releases', second.slice(0, 12));
    mkdirSync(join(copieB, 'node_modules'), { recursive: true });
    const launch = tempDir();
    faussVague(launch, 'suspendue', 'suspended-budget', join(copieA, 'node_modules'));
    faussVague(launch, 'finie', 'done', join(copieB, 'node_modules'));
    const launchDirs = [launch];
    // 5 mises en service de plus, aucun processus : A et B sortent des 4 gardées
    enService(dir, root, binDir, ['c', 'd', 'e', 'f', 'g'], { launchDirs });
    expect(existsSync(copieA)).toBe(true); // la vague suspendue en a encore besoin
    expect(existsSync(copieB)).toBe(false); // la vague terminée n'en a plus besoin
    // la vague se termine : la copie part à la mise en service suivante
    writeFileSync(join(launch, '.cadence/runs/suspendue/wave.json'), JSON.stringify({ id: 'suspendue', status: 'done' }));
    enService(dir, root, binDir, ['h'], { launchDirs });
    expect(existsSync(copieA)).toBe(false);
  }, delaiSousCharge(180_000));

  it("L330 — copiesDesVaguesNonFinies : interrompue, suspendue et wave.json illisible comptent, terminée et dossier sans wave.json non ; lien pendu lu sans planter", () => {
    const { root } = places();
    const releases = join(root, 'releases');
    for (const n of ['a', 'b', 'c', 'd', 'e']) mkdirSync(join(releases, n, 'node_modules'), { recursive: true });
    const launch = tempDir();
    faussVague(launch, 'v1', 'interrupted', join(releases, 'a', 'node_modules'));
    faussVague(launch, 'v2', 'suspended-quota', join(releases, 'b', 'node_modules'));
    faussVague(launch, 'v3', 'done', join(releases, 'c', 'node_modules'));
    faussVague(launch, 'v4', 'x', join(releases, 'd', 'node_modules'));
    writeFileSync(join(launch, '.cadence/runs/v4/wave.json'), '{pas du json');
    mkdirSync(join(launch, '.cadence/runs/orphelin/tool'), { recursive: true });
    symlinkSync(join(releases, 'e', 'node_modules'), join(launch, '.cadence/runs/orphelin/tool/node_modules'), 'dir');
    rmSync(join(releases, 'b'), { recursive: true }); // lien pendu : lu sans être suivi, il ne plante pas (son nom est noté, la copie n'existe plus)
    expect([...copiesDesVaguesNonFinies(releases, [launch, join(launch, 'absent')])].sort()).toEqual(['a', 'b', 'd']);
  });

  it("L330 — lanceursConnus : le dépôt et le dossier de chaque vague du registre (CADENCE_HOME), vivante ou non", () => {
    const home = tempDir();
    mkdirSync(join(home, 'waves'));
    writeFileSync(join(home, 'waves', '1.json'), JSON.stringify({ pid: 1, wave: 'w', cwd: '/lanceur/un' }));
    writeFileSync(join(home, 'waves', '2.json'), '{illisible');
    expect(lanceursConnus('/depot', { CADENCE_HOME: home }).sort()).toEqual(['/depot', '/lanceur/un']);
    expect(lanceursConnus('/depot', { CADENCE_HOME: join(home, 'absent') })).toEqual(['/depot']);
  });

  it("L330 — une purge qui échoue après la bascule est un avertissement : la version est en service, rien n'est lancé en erreur", () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    enService(dir, root, binDir, ['b', 'c', 'd']); // la purge n'a des candidats (donc ne lit les processus) qu'à la 5e version
    writeFileSync(join(dir, 'e.txt'), 'e');
    const second = commitAll(dir, 'feat(L1): e', 'e.txt');
    const r = mettreEnService({ repo: dir, rev: second, root, binDir, install, inUse: () => { throw new Error('EACCES: permission denied, scandir'); } });
    expect(r.purge).toMatchObject({ removed: 0, kept: 0, freedBytes: 0, error: expect.stringContaining('EACCES') });
    expect(direPurge(r.purge)).toMatch(/^avertissement : purge des anciennes copies interrompue \(EACCES.*la nouvelle version est en service/);
    expect(readlinkSync(join(root, 'service'))).toBe(r.dir);
    expect(r.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  }, delaiSousCharge(120_000));

  it.skipIf(process.getuid?.() === 0)("L330 — la ligne de commande : une copie illisible à la purge (EACCES) donne un avertissement sur stderr, l'empreinte, le code de sortie 0 et le lien service basculé", async () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    enService(dir, root, binDir, ['b', 'c', 'd']);
    // npm et npx de substitution : pas de réseau ; la compilation est la vraie
    const shim = tempDir();
    writeFileSync(join(shim, 'npm'), `#!/bin/sh\nln -s '${join(REPO, 'node_modules')}' node_modules\n`, { mode: 0o755 });
    writeFileSync(join(shim, 'npx'), `#!/bin/sh\nshift\nexec '${join(REPO, 'node_modules/.bin/tsc')}' "$@"\n`, { mode: 0o755 });
    writeFileSync(join(dir, 'e.txt'), 'e');
    const fifth = commitAll(dir, 'feat(L1): e', 'e.txt');
    const oldest = join(root, 'releases', first.slice(0, 12));
    chmodSync(oldest, 0o000);
    try {
      const r = await miseEnServiceCli([fifth, '--root', root, '--bin-dir', binDir, '--repo', dir], { ...process.env, PATH: `${shim}:${process.env.PATH}`, CADENCE_HOME: join(tempDir(), 'home') });
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toContain('empreinte : ');
      expect(r.stderr).toContain('avertissement : purge des anciennes copies interrompue');
      expect(git(join(root, 'service'), 'rev-parse', 'HEAD')).toBe(fifth);
    } finally {
      chmodSync(oldest, 0o755);
    }
  }, delaiSousCharge(180_000));

  it('L330 — la purge est dite : n copies retirées, place libérée, copies gardées parce qu\'utilisées', () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    enService(dir, root, binDir, ['b', 'c', 'd']);
    writeFileSync(join(dir, 'e.txt'), 'e');
    const r = mettreEnService({ repo: dir, rev: commitAll(dir, 'feat(L1): e', 'e.txt'), root, binDir, install });
    expect(r.purge.removed).toBe(1);
    expect(r.purge.kept).toBe(0);
    expect(r.purge.freedBytes).toBeGreaterThan(0);
    expect(direPurge(r.purge)).toMatch(/^purge : 1 copie retirée, \d/);
    expect(direPurge({ removed: 0, kept: 0, freedBytes: 0 })).toBe('purge : aucune copie retirée');
    expect(direPurge({ removed: 2, kept: 1, freedBytes: 2.5 * 1024 ** 3 })).toBe('purge : 2 copies retirées, 2,5 Go libérés ; 1 gardée, un processus ou une vague non terminée l\'utilise encore');
  }, delaiSousCharge(120_000));

  it('checkLotsDone ne regarde que les commits au-dessus du sha déjà en service (le seul sha, au premier service)', () => {
    const { dir, first } = workRepo({ L1: 'done', L0: 'doing' });
    writeFileSync(join(dir, 'z.txt'), 'z');
    const old = commitAll(dir, 'feat(L0): ancien en cours', 'z.txt');
    writeFileSync(join(dir, 'y.txt'), 'y');
    const next = commitAll(dir, 'feat(L1): suite', 'y.txt');
    expect(() => checkLotsDone(dir, old, undefined)).toThrow(/L0/);
    expect(() => checkLotsDone(dir, next, undefined)).not.toThrow();
    expect(() => checkLotsDone(dir, next, first)).toThrow(/L0/);
    expect(() => checkLotsDone(dir, next, old)).not.toThrow();
    expect(first).toBeTruthy();
  });

  it("L1180 — un commit qui ne touche que le plan (.cadence/raf.yaml, plan.onWrite.files) passe même s'il cite un lot todo ; un commit de code citant ce lot est toujours refusé", () => {
    const { dir } = workRepo({ L1: 'done', L2: 'todo' });
    writeFileSync(join(dir, '.cadence/raf.yaml'), `${plan({ L1: 'done', L2: 'todo' })}# note\n`);
    const planSeul = commitAll(dir, 'registre: D-65 précisé (L2)', '.cadence/raf.yaml');
    expect(() => checkLotsDone(dir, planSeul, undefined)).not.toThrow();
    writeFileSync(join(dir, 'cadence.yaml'), 'plan:\n  onWrite:\n    command: "true"\n    files: [docs/plan.md]\n');
    commitAll(dir, 'config: plan.onWrite', 'cadence.yaml');
    mkdirSync(join(dir, 'docs'));
    writeFileSync(join(dir, 'docs/plan.md'), '# plan\n');
    const derive = commitAll(dir, 'docs(L2): plan publié régénéré', 'docs/plan.md');
    expect(() => checkLotsDone(dir, derive, undefined)).not.toThrow();
    writeFileSync(join(dir, 'code.txt'), 'c');
    const code = commitAll(dir, 'feat(L2): du code', 'code.txt', '.cadence/raf.yaml');
    expect(() => checkLotsDone(dir, code, undefined)).toThrow(/L2 \(todo\)/);
  });

  it('refuse aussi les commits de sous-tâches (fix(L2/t1), listes, « fix: L2/t1 ») d\'un lot non rendu', () => {
    for (const [n, subject] of [['a', 'fix(L2/t1): correction non revue'], ['b', 'fix(L1/t1, L2/t2,t3): liste'], ['c', 'fix: L2/t1 sans portée'], ['d', 'chore(L1,L2): plusieurs lots']]) {
      const { dir } = workRepo({ L1: 'done', L2: 'doing' });
      writeFileSync(join(dir, `${n}.txt`), n);
      const sha = commitAll(dir, subject, `${n}.txt`);
      const { root, binDir } = places();
      expect(() => mettreEnService({ repo: dir, rev: sha, root, binDir, install }), subject).toThrow(/L2 \(doing\)/);
    }
  });

  it('une installation interrompue (dossier resté sans marqueur) est refaite à la relance, jamais mise en service telle quelle', () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    // interruption simulée : le worktree existe, l'installation n'a pas fini (ni node_modules ni dist)
    git(dir, 'worktree', 'add', '--detach', join(root, 'releases', first.slice(0, 12)), first);
    mettreEnService({ repo: dir, rev: first, root, binDir, install });
    expect(existsSync(join(root, 'service', 'dist', 'cli.js'))).toBe(true);
    expect(existsSync(join(root, 'service', 'node_modules'))).toBe(true);
    expect(execFileSync(join(binDir, 'cadence'), ['--version'], { encoding: 'utf8' }).trim()).toMatch(/^\d+/);
  }, delaiSousCharge(120_000));
});

/** Dépôt de travail qui porte le mod : plugins/cadence-hud avec un fichier de hooks et un .claude-plugin/plugin.json. */
function repoAvecMod(hook: string) {
  const w = workRepo();
  mkdirSync(join(w.dir, 'plugins/cadence-hud/hooks'), { recursive: true });
  mkdirSync(join(w.dir, 'plugins/cadence-hud/.claude-plugin'), { recursive: true });
  writeFileSync(join(w.dir, 'plugins/cadence-hud/hooks/lots.ts'), hook);
  writeFileSync(join(w.dir, 'plugins/cadence-hud/.claude-plugin/plugin.json'), '{"name":"cadence-hud"}\n');
  const sha = commitAll(w.dir, 'feat(L1): mod', 'plugins');
  return { ...w, sha };
}

describe('L419 — la mise en service met aussi à jour la copie locale du mod cadence-hud', () => {
  it('R1 — la copie du mod reçoit les fichiers de la version mise en service, un fichier retiré du dépôt disparaît', () => {
    const { dir, sha } = repoAvecMod('// v2\n');
    const { root, binDir } = places();
    const modDir = join(tempDir(), 'cadence-hud');
    mkdirSync(join(modDir, 'hooks'), { recursive: true });
    writeFileSync(join(modDir, 'hooks/lots.ts'), '// v1 ancien\n');
    writeFileSync(join(modDir, 'hooks/retire.ts'), '// n existe plus\n');
    const r = mettreEnService({ repo: dir, rev: sha, root, binDir, install, modDir });
    expect(readFileSync(join(modDir, 'hooks/lots.ts'), 'utf8')).toBe('// v2\n');
    expect(readFileSync(join(modDir, '.claude-plugin/plugin.json'), 'utf8')).toContain('cadence-hud');
    expect(existsSync(join(modDir, 'hooks/retire.ts'))).toBe(false);
    expect(r.mod).toEqual({ updated: true, dir: modDir });
  }, delaiSousCharge(120_000));

  it('R2 — .claude-plugin/types, généré par Claude Code dans la copie, est laissé en place', () => {
    const { dir, sha } = repoAvecMod('// v2\n');
    const { root, binDir } = places();
    const modDir = join(tempDir(), 'cadence-hud');
    mkdirSync(join(modDir, '.claude-plugin/types'), { recursive: true });
    writeFileSync(join(modDir, '.claude-plugin/types/index.d.ts'), 'généré');
    mettreEnService({ repo: dir, rev: sha, root, binDir, install, modDir });
    expect(readFileSync(join(modDir, '.claude-plugin/types/index.d.ts'), 'utf8')).toBe('généré');
  }, delaiSousCharge(120_000));

  it("R3 — la source est la version mise en service, pas le dépôt de travail", () => {
    const { dir, sha } = repoAvecMod('// accepté\n');
    const { root, binDir } = places();
    const modDir = join(tempDir(), 'cadence-hud');
    mkdirSync(modDir, { recursive: true });
    writeFileSync(join(dir, 'plugins/cadence-hud/hooks/lots.ts'), '// non revu\n'); // modifié, pas commité
    mettreEnService({ repo: dir, rev: sha, root, binDir, install, modDir });
    expect(readFileSync(join(modDir, 'hooks/lots.ts'), 'utf8')).toBe('// accepté\n');
  }, delaiSousCharge(120_000));

  it("R4 — sans copie locale du mod (dossier absent), rien n'est créé et la mise en service réussit en le disant", () => {
    const { dir, sha } = repoAvecMod('// v2\n');
    const { root, binDir } = places();
    const modDir = join(tempDir(), 'absent', 'cadence-hud');
    const r = mettreEnService({ repo: dir, rev: sha, root, binDir, install, modDir });
    expect(existsSync(modDir)).toBe(false);
    expect(r.mod).toEqual({ updated: false, dir: modDir, reason: 'absente' });
    expect(direMod(r.mod)).toBe(`mod cadence-hud : copie locale absente (${modDir}), non mise à jour`);
  }, delaiSousCharge(120_000));

  it("R5 — un échec de la synchronisation est un avertissement : la version reste en service", () => {
    const { dir, sha } = repoAvecMod('// v2\n');
    const { root, binDir } = places();
    const modDir = join(tempDir(), 'cadence-hud');
    mkdirSync(modDir, { recursive: true });
    const r = mettreEnService({ repo: dir, rev: sha, root, binDir, install, modDir, syncMod: () => { throw new Error('rsync: boom'); } });
    expect(r.mod).toMatchObject({ updated: false, error: expect.stringContaining('boom') });
    expect(direMod(r.mod)).toMatch(/^avertissement : mod cadence-hud non mis à jour \(.*boom.*\)/);
    expect(readlinkSync(join(root, 'service'))).toBe(r.dir);
  }, delaiSousCharge(120_000));

  it("R6 — une version sans plugins/cadence-hud ne touche pas à la copie du mod", () => {
    const { dir, first } = workRepo();
    const { root, binDir } = places();
    const modDir = join(tempDir(), 'cadence-hud');
    mkdirSync(modDir, { recursive: true });
    writeFileSync(join(modDir, 'garde.txt'), 'g');
    const r = mettreEnService({ repo: dir, rev: first, root, binDir, install, modDir });
    expect(existsSync(join(modDir, 'garde.txt'))).toBe(true);
    expect(r.mod).toMatchObject({ updated: false, reason: 'sans source' });
  }, delaiSousCharge(120_000));

  it("R7 — la ligne de commande dit la mise à jour du mod et accepte --mod-dir", async () => {
    const { dir, sha } = repoAvecMod('// v2\n');
    const { root, binDir } = places();
    const modDir = join(tempDir(), 'cadence-hud');
    mkdirSync(modDir, { recursive: true });
    const shim = tempDir();
    writeFileSync(join(shim, 'npm'), `#!/bin/sh\nln -s '${join(REPO, 'node_modules')}' node_modules\n`, { mode: 0o755 });
    writeFileSync(join(shim, 'npx'), `#!/bin/sh\nshift\nexec '${join(REPO, 'node_modules/.bin/tsc')}' "$@"\n`, { mode: 0o755 });
    const r = await miseEnServiceCli([sha, '--root', root, '--bin-dir', binDir, '--repo', dir, '--mod-dir', modDir], { ...process.env, PATH: `${shim}:${process.env.PATH}`, CADENCE_HOME: join(tempDir(), 'home') });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`mod cadence-hud : copie locale mise à jour (${modDir})`);
    expect(readFileSync(join(modDir, 'hooks/lots.ts'), 'utf8')).toBe('// v2\n');
  }, delaiSousCharge(120_000));
});
