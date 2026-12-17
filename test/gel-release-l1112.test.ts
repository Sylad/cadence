// L1112 : `cadence release` gèle le projet (<git-common-dir>/cadence/gel-<projet>.json) jusqu'au push de son tag ; aucune intégration automatique
// ne déplace HEAD pendant la publication. Vécu 08-12 : la porte de la 3.1.1 non probante, HEAD bougé.
// Ici : le fichier du gel (lecture, échéance, push du tag, retrait), la release qui le pose et le retire, et le hook reference-transaction qui
// refuse l'avance rapide d'un cadence run sur la branche gelée. Le moteur qui attend le gel : test/moteur-integration-l1167.test.ts.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { releaseMarquee } from '../src/release/release.js';
import { gelerLaRelease } from '../src/release/release-gel.js';
import { fichierGel, GEL_TTL_MS, gelActif, leverGel, poserGel, type Gel } from '../src/repo/gel-release.js';
import { installHook } from '../src/hook/hook.js';
import { processStart } from '../src/proc.js';
import { HELD_DIR } from '../src/repo/repo-held.js';
import { publicationEnCours } from '../src/repo/tenue.js';
import { commit, gitRepo, tempDir, testPackage } from './helpers.js';

const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const common = (dir: string) => git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir');

const vivants: number[] = [];
afterEach(() => {
  for (const pid of vivants.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // déjà mort
    }
  }
});
/** Un processus vivant qui n'est l'ancêtre de rien ici (le moteur d'une autre session, un autre cadence release). */
function etranger(): number {
  const c = spawn('sleep', ['120'], { stdio: 'ignore' });
  vivants.push(c.pid!);
  return c.pid!;
}

/** Un dépôt `main` à un commit, avec un remote nu `origin`. */
function depotSimple(): { dir: string; remote: string } {
  const dir = gitRepo();
  const remote = tempDir();
  execFileSync('git', ['init', '-q', '--bare', remote]);
  git(dir, 'remote', 'add', 'origin', remote);
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  git(dir, 'add', '.');
  commit(dir, 'a');
  return { dir, remote };
}

/** Écrit un gel tel quel (d'un autre processus, d'une autre heure). */
function ecrireGel(dir: string, g: Partial<Gel>): string {
  const f = fichierGel(dir);
  mkdirSync(join(f, '..'), { recursive: true });
  writeFileSync(f, JSON.stringify({ version: '1.2.4', branche: 'main', pid: process.pid, label: 'cadence release 1.2.4', since: new Date().toISOString(),
    maj: new Date().toISOString(), ...g }));
  return f;
}

describe('L1112 — le fichier du gel', () => {
  it('un seul fichier pour le dépôt et tous ses worktrees, nommé par le projet, hors de l\'arbre (git status reste vide)', () => {
    const { dir } = depotSimple();
    const wt = join(tempDir(), 'autre-nom');
    git(dir, 'worktree', 'add', '-q', '-b', 'cadence/run-x', wt);
    expect(fichierGel(wt)).toBe(fichierGel(dir));
    expect(fichierGel(dir)).toBe(join(common(dir), 'cadence', `gel-${basename(dir)}.json`));
    poserGel(dir, '1.2.4', 'main', new Date());
    expect(git(dir, 'status', '--porcelain', '--untracked-files=all')).toBe('');
    expect(gelActif(wt, new Date())?.gel).toMatchObject({ version: '1.2.4', branche: 'main', pid: process.pid, label: 'cadence release 1.2.4' });
    // deux dépôts du même nom ailleurs : deux fichiers distincts (chacun sous son .git)
    const ailleurs = join(tempDir(), basename(dir));
    mkdirSync(ailleurs);
    git(ailleurs, 'init', '-q', '-b', 'main');
    expect(fichierGel(ailleurs)).not.toBe(fichierGel(dir));
    expect(gelActif(ailleurs, new Date())).toBeNull();
  });

  it('échu GEL_TTL_MS après sa dernière écriture (6 h juste : il tient encore) ; illisible ou incomplet : aucun gel', () => {
    const { dir } = depotSimple();
    const t = new Date('2026-12-17T10:00:00Z');
    ecrireGel(dir, { maj: t.toISOString() });
    expect(gelActif(dir, new Date(t.getTime() + GEL_TTL_MS))).not.toBeNull();
    expect(gelActif(dir, new Date(t.getTime() + GEL_TTL_MS + 1))).toBeNull();
    writeFileSync(fichierGel(dir), '{ pas du json');
    expect(gelActif(dir, t)).toBeNull();
    ecrireGel(dir, { pid: undefined as never });
    expect(gelActif(dir, new Date())).toBeNull();
    expect(gelActif(tempDir(), new Date())).toBeNull(); // hors dépôt
  });

  it('levé par le push du tag v<version> (le tag local seul, ou poussé d\'une autre version, ne le lève pas)', () => {
    const { dir } = depotSimple();
    poserGel(dir, '1.2.4', 'main', new Date());
    git(dir, 'tag', 'v1.2.4');
    expect(gelActif(dir, new Date())).not.toBeNull();
    git(dir, 'tag', 'v1.2.40');
    git(dir, 'push', '-q', 'origin', 'v1.2.40', 'v1.2.4'); // les tags seuls : aucune branche distante ne porte le commit de version
    expect(gelActif(dir, new Date())).not.toBeNull();
    git(dir, 'push', '-q', 'origin', 'main');
    expect(gelActif(dir, new Date())).toBeNull();
    // un tag sur un commit que main distant ne contient pas : le gel tient
    const { dir: d2 } = depotSimple();
    git(d2, 'push', '-q', 'origin', 'main');
    poserGel(d2, '2.0.0', 'main', new Date());
    writeFileSync(join(d2, 'b.txt'), 'b\n');
    git(d2, 'add', '.');
    commit(d2, 'b');
    git(d2, 'tag', 'v2.0.0');
    git(d2, 'push', '-q', 'origin', 'v2.0.0');
    expect(gelActif(d2, new Date())).not.toBeNull();
    git(d2, 'push', '-q', 'origin', 'main');
    expect(gelActif(d2, new Date())).toBeNull();
  });

  it('rafraîchi pour la même version : son départ est gardé ; une autre version repart de zéro', () => {
    const { dir } = depotSimple();
    const t0 = new Date('2026-12-17T10:00:00Z');
    poserGel(dir, '1.2.4', 'main', t0);
    poserGel(dir, '1.2.4', 'main', new Date(t0.getTime() + 60_000));
    expect(gelActif(dir, t0)?.gel).toMatchObject({ since: t0.toISOString(), maj: new Date(t0.getTime() + 60_000).toISOString() });
    poserGel(dir, '1.3.0', 'main', new Date(t0.getTime() + 120_000));
    expect(gelActif(dir, t0)?.gel).toMatchObject({ version: '1.3.0', since: new Date(t0.getTime() + 120_000).toISOString() });
  });

  it('retiré par son processus seulement (un autre cadence release l\'a réécrit : il reste), ou par la fin d\'une publication quel qu\'en soit l\'auteur', () => {
    const { dir } = depotSimple();
    const f = ecrireGel(dir, { pid: etranger() });
    leverGel(dir, '1.2.4');
    expect(existsSync(f)).toBe(true);
    leverGel(dir, '1.2.5', true); // une autre version
    expect(existsSync(f)).toBe(true);
    leverGel(dir, '1.2.4', true);
    expect(existsSync(f)).toBe(false);
    poserGel(dir, '1.2.4', 'main', new Date());
    leverGel(dir, '1.2.4');
    expect(existsSync(f)).toBe(false);
  });
});

/** Le dépôt d'un paquet à publier (comme test/release-suite-l924.test.ts) : 1.2.3, une entrée sous [Unreleased], un remote nu. */
function depotRelease(): string {
  const dir = gitRepo();
  const remote = tempDir();
  execFileSync('git', ['init', '-q', '--bare', remote]);
  git(dir, 'remote', 'add', 'origin', remote);
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'acme-tool', version: '1.2.3' }, null, 2) + '\n',
    'package-lock.json': JSON.stringify({ name: 'acme-tool', version: '1.2.3', lockfileVersion: 3, packages: { '': { name: 'acme-tool', version: '1.2.3' } } }, null, 2) + '\n',
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- A thing (L7).\n\n## [1.2.3] - 2026-10-01\n\n### Fixed\n\n- Old.\n',
  };
  for (const [f, t] of Object.entries(files)) writeFileSync(join(dir, f), t);
  git(dir, 'add', '.');
  commit(dir, 'chore: initial');
  return dir;
}

/** git joué pour de vrai ; la porte, gh et npm rendent ce que le test leur donne (0 par défaut) ; `pendant` joue à la porte. */
function executant(dir: string, o: { porte?: number; pendant?: () => void } = {}) {
  return {
    attendre: () => undefined,
    lancer(argv: string[]) {
      if (argv[0] === 'git') {
        const r = spawnSync('git', argv.slice(1), { cwd: dir, encoding: 'utf8' });
        return { code: r.status ?? 1, sortie: r.stdout };
      }
      if (argv.includes('verify')) {
        o.pendant?.();
        return { code: o.porte ?? 0, sortie: '' };
      }
      if (argv[0] === 'gh') return { code: 0, sortie: '4242\n' };
      if (argv[0] === 'npm') return { code: 0, sortie: '1.2.4\n' };
      return { code: 0, sortie: '' };
    },
  };
}

function release(dir: string, rest: string[], o: { suite?: boolean; home?: string; x?: ReturnType<typeof executant> } = {}) {
  const out: string[] = [];
  const home = o.home ?? tempDir();
  const code = releaseMarquee({ rest, dryRun: false, suite: o.suite ?? true, root: dir, today: '2026-10-26' as never, out: (l) => out.push(l),
    executant: o.x ?? executant(dir), marque: { home, now: () => new Date() } });
  return { code, out: out.join('\n'), home };
}

/** La marque d'intégration d'un moteur vivant (src/repo/integration-moteur.ts), d'un autre processus que la release. */
function moteurIntegre(dir: string): string {
  const d = join(common(dir), 'cadence', 'integration');
  mkdirSync(d, { recursive: true });
  const pid = etranger();
  const f = join(d, `${pid}.json`);
  writeFileSync(f, JSON.stringify({ pid, start: processStart(pid) ?? undefined, label: 'le moteur intègre acme:L8', since: '2026-12-17T14:00:00.000Z' }));
  return f;
}

describe('L1112 — cadence release pose le gel et le retire', () => {
  it('--suite : le gel tient pendant la porte du commit de version (branche, version, ce processus), retiré une fois poussé', () => {
    const dir = depotRelease();
    let vu: Gel | undefined;
    const r = release(dir, ['patch'], { x: executant(dir, { pendant: () => { vu = gelActif(dir, new Date())?.gel; } }) });
    expect(r.code, r.out).toBe(0);
    expect(vu).toMatchObject({ version: '1.2.4', branche: 'main', pid: process.pid, label: 'cadence release 1.2.4' });
    expect(existsSync(fichierGel(dir))).toBe(false);
  });

  it('préparée sans --suite : le gel reste pour les étapes du lead, et ne tient plus une fois le tag poussé', () => {
    const dir = depotRelease();
    const r = release(dir, ['patch'], { suite: false });
    expect(r.code, r.out).toBe(0);
    expect(gelActif(dir, new Date())?.gel.version).toBe('1.2.4');
    git(dir, 'commit', '-qam', 'release: 1.2.4');
    git(dir, 'tag', 'v1.2.4');
    expect(gelActif(dir, new Date())).not.toBeNull();
    git(dir, 'push', '-q', 'origin', 'main', 'v1.2.4');
    expect(gelActif(dir, new Date())).toBeNull();
  });

  it('porte rouge : le commit de version est fait, le gel reste ; la reprise --suite le rafraîchit et le retire une fois poussée', () => {
    const dir = depotRelease();
    const r = release(dir, ['patch'], { x: executant(dir, { porte: 1 }) });
    expect(r.code).toBe(1);
    const g = gelActif(dir, new Date());
    expect(g?.gel.version).toBe('1.2.4');
    let vu: Gel | undefined;
    const repris = release(dir, [], { home: r.home, x: executant(dir, { pendant: () => { vu = gelActif(dir, new Date())?.gel; } }) });
    expect(repris.code, repris.out).toBe(0);
    expect(vu?.since).toBe(g!.gel.since);
    expect(existsSync(fichierGel(dir))).toBe(false);
  });

  it('le moteur intègre dans le dépôt (marque d\'un autre processus vivant) : refusée, rien écrit, gel retiré, la publication le dit', () => {
    const dir = depotRelease();
    const marque = moteurIntegre(dir);
    const home = tempDir();
    expect(() => release(dir, ['patch'], { home })).toThrow(/release : le moteur intègre acme:L8 \(pid \d+, depuis 2026-12-17T14:00:00.000Z\) dans .* — HEAD y bouge pendant son report ; rien n'est écrit, relancer cadence release à sa fin/);
    expect(git(dir, 'status', '--porcelain')).toBe('');
    expect(git(dir, 'log', '-1', '--format=%s')).toBe('chore: initial');
    expect(existsSync(fichierGel(dir))).toBe(false);
    expect(publicationEnCours(home, dir, new Date())?.etape).toMatch(/^cadence release refusé : le moteur intègre acme:L8/);
    // la marque partie, la même release passe
    execFileSync('rm', [marque]);
    expect(release(dir, ['patch'], { home }).code).toBe(0);
  });

  it('reprise --suite pendant que le moteur intègre : aucune étape jouée, le gel reste (les fichiers de version sont écrits)', () => {
    const dir = depotRelease();
    const r = release(dir, ['patch'], { x: executant(dir, { porte: 1 }) });
    expect(r.code).toBe(1);
    moteurIntegre(dir);
    expect(() => release(dir, [], { home: r.home })).toThrow(/aucune étape jouée, relancer cadence release --suite à sa fin/);
    expect(gelActif(dir, new Date())?.gel.version).toBe('1.2.4');
    expect(git(dir, 'tag', '--list')).toBe('');
  });

  it('refus levé après l\'écriture des fichiers de version (une étape qui casse) : le gel reste, le lead reprend la release', () => {
    const dir = depotRelease();
    const x = executant(dir);
    const casse = { ...x, lancer: (argv: string[]) => {
      if (argv[0] === 'git' && argv[1] === 'commit') throw new Error('git introuvable');
      return x.lancer(argv);
    } };
    expect(() => release(dir, ['patch'], { x: casse })).toThrow(/git introuvable/);
    expect(git(dir, 'status', '--porcelain')).toMatch(/CHANGELOG\.md/);
    expect(gelActif(dir, new Date())?.gel.version).toBe('1.2.4');
  });

  it('--dry-run, ou sans marque de publication : aucun gel', () => {
    const dir = depotRelease();
    expect(releaseMarquee({ rest: ['patch'], dryRun: true, root: dir, today: '2026-10-26' as never, out: () => {}, marque: { home: tempDir(), now: () => new Date() } })).toBe(0);
    expect(existsSync(fichierGel(dir))).toBe(false);
  });

  it('HEAD bougé entre la lecture du dépôt et le gel (une intégration finie juste avant) : refus, rien écrit ; une reprise ne compare pas la tête', () => {
    const dir = depotRelease();
    const avant = git(dir, 'rev-parse', 'HEAD');
    writeFileSync(join(dir, 'lot.txt'), 'lot\n');
    git(dir, 'add', '.');
    commit(dir, 'feat(L8): intégré par le moteur');
    expect(() => gelerLaRelease(dir, '1.2.4', { avant, now: new Date() }))
      .toThrow(new RegExp(`release : HEAD est passé de ${avant.slice(0, 7)} à ${git(dir, 'rev-parse', 'HEAD').slice(0, 7)} pendant la lecture du dépôt`));
    expect(() => gelerLaRelease(dir, '1.2.4', { avant, now: new Date(), reprise: true })).not.toThrow();
    expect(() => gelerLaRelease(dir, '1.2.4', { avant: git(dir, 'rev-parse', 'HEAD'), now: new Date() })).not.toThrow();
  });
});

/** `raf` réel (paquet jetable) en tête du PATH, pour le hook reference-transaction. */
function rafEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const bin = tempDir();
  writeFileSync(join(bin, 'raf'), `#!/bin/sh\nexec node "${join(testPackage(), 'bin/raf.js')}" "$@"\n`);
  chmodSync(join(bin, 'raf'), 0o755);
  return { ...process.env, PATH: `${bin}:${process.env.PATH}`, RAF_TODAY: '2026-12-17', ...extra };
}
const sh = (cwd: string, env: NodeJS.ProcessEnv, ...args: string[]) => spawnSync('git', args, { cwd, env, encoding: 'utf8' });

/** main (a.txt) et la branche d'un run, un commit au-delà ; hooks raf installés ; `pid` tient le dépôt en cadence run (sur `branche`, main par défaut). */
function depotDuRun(pid: number, branche = 'main'): { dir: string; wt: string; env: NodeJS.ProcessEnv } {
  const { dir } = depotSimple();
  const env = rafEnv();
  const wt = join(tempDir(), 'run');
  sh(dir, env, 'worktree', 'add', '-q', '-b', 'cadence/run-r', wt, 'main');
  writeFileSync(join(wt, 'r.txt'), 'du run\n');
  sh(wt, env, 'add', 'r.txt');
  sh(wt, env, 'commit', '-qm', 'r');
  installHook(dir);
  const d = join(common(dir), 'cadence', HELD_DIR);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, `run-${pid}.json`), JSON.stringify({ pid, start: processStart(pid) ?? undefined, kind: 'run', label: 'cadence run 20261217-r',
    branch: branche, since: '2026-12-17T14:00:00.000Z', worktree: wt }));
  return { dir, wt, env };
}

describe('L1112 — le hook refuse l\'intégration d\'un cadence run sur la branche gelée', () => {
  it('merge --ff-only du run, update-ref de main depuis son worktree : refusés avant l\'arbre, avec la reprise ; le tag poussé, la même avance passe', () => {
    const { dir, wt, env } = depotDuRun(process.pid); // le run (ce test) est l'ancêtre de git
    const f = poserGel(dir, '1.2.4', 'main', new Date());
    const avant = git(dir, 'rev-parse', 'HEAD');
    const merge = sh(dir, env, 'merge', '-q', '--ff-only', 'cadence/run-r');
    expect(merge.status).not.toBe(0);
    expect(merge.stderr).toMatch(new RegExp(`raf: git merge refusé : la branche main est gelée par cadence release 1\\.2\\.4 \\(depuis \\d\\d:\\d\\d UTC\\) jusqu'au push du tag v1\\.2\\.4 — l'intégration d'un run y déplacerait HEAD pendant la publication et rendrait sa porte non probante \\(gel : ${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)\\.`));
    expect(merge.stderr).toMatch(/Rien n'a changé, ni la branche ni l'arbre\. À faire : rien à la main — le run finit en refus-integration, son worktree et sa branche gardés ; une fois le tag v1\.2\.4 poussé, cadence run --reponse 20261217-r "intègre" l'intègre et le clôt\./);
    const upd = sh(wt, env, 'update-ref', 'refs/heads/main', 'cadence/run-r');
    expect(upd.status).not.toBe(0);
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(avant);
    expect(git(dir, 'status', '--porcelain')).toBe('');
    git(dir, 'tag', 'v1.2.4');
    git(dir, 'push', '-q', 'origin', 'main', 'v1.2.4');
    const apres = sh(dir, env, 'merge', '-q', '--ff-only', 'cadence/run-r');
    expect(apres.status, apres.stderr).toBe(0);
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(git(dir, 'rev-parse', 'cadence/run-r'));
  });

  it('passent : le lead sous le gel (il joue la release), le run vers une autre branche, un gel échu ou retiré, CADENCE_PASSER_TENUE=1 (dit)', () => {
    // le lead : le run qui tient le dépôt est un autre processus (sur une autre branche : la règle de L1062 ne s'en mêle pas)
    const lead = depotDuRun(etranger(), 'autre');
    poserGel(lead.dir, '1.2.4', 'main', new Date());
    expect(sh(lead.dir, lead.env, 'merge', '-q', '--ff-only', 'cadence/run-r').status).toBe(0);
    // le run, gel d'une autre branche
    const autre = depotDuRun(process.pid);
    poserGel(autre.dir, '1.2.4', 'release/1.2', new Date());
    expect(sh(autre.dir, autre.env, 'merge', '-q', '--ff-only', 'cadence/run-r').status).toBe(0);
    // gel échu
    const echu = depotDuRun(process.pid);
    ecrireGel(echu.dir, { maj: new Date(Date.now() - GEL_TTL_MS - 60_000).toISOString() });
    expect(sh(echu.dir, echu.env, 'merge', '-q', '--ff-only', 'cadence/run-r').status).toBe(0);
    // passé outre, et dit
    const outre = depotDuRun(process.pid);
    poserGel(outre.dir, '1.2.4', 'main', new Date());
    const r = sh(outre.dir, { ...outre.env, CADENCE_PASSER_TENUE: '1' }, 'merge', '-q', '--ff-only', 'cadence/run-r');
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/raf: git merge passé outre \(CADENCE_PASSER_TENUE=1\) : la branche main est gelée par cadence release 1\.2\.4/);
    // gel retiré
    const retire = depotDuRun(process.pid);
    poserGel(retire.dir, '1.2.4', 'main', new Date());
    leverGel(retire.dir, '1.2.4');
    expect(readFileSync(join(retire.dir, 'a.txt'), 'utf8')).toBe('a\n');
    expect(sh(retire.dir, retire.env, 'merge', '-q', '--ff-only', 'cadence/run-r').status).toBe(0);
  });
});
