// L1305 (D-131, D-135) — `cadence release` ne demande plus de banc : des lots relus et la CI de la branche verte sur le code publié. Les runs ont la
// forme déjà relevée dans test/deliver-ci-repli-branche-l1028.test.ts (champs fixes de `gh run list --json`, dates du 2 décembre, `[]` rendu à tort par
// un filtre de l'API) ; le workflow est le vrai tests.yml de ce dépôt.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { releaseMarquee } from '../src/release/release.js';
import { garderPublication, workflowsDeBranche, type GardeCI } from '../src/release/release-ci-main.js';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';

afterEach(() => { vi.unstubAllEnvs(); cleanupTempDirs(); });
const TESTS_YML = readFileSync(join(import.meta.dirname, '../.github/workflows/tests.yml'), 'utf8');
const git = (dir: string, ...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

function ecrire(dir: string, fichiers: Record<string, string>, message: string): string {
  for (const [f, t] of Object.entries(fichiers)) {
    mkdirSync(join(dir, f, '..'), { recursive: true });
    writeFileSync(join(dir, f), t);
  }
  git(dir, 'add', '-A');
  commit(dir, message);
  return git(dir, 'rev-parse', 'HEAD');
}

/** Un projet publiable, sans workflow de publication (rien à rejouer), avec le vrai tests.yml comme CI de main. */
function projet(workflows: Record<string, string> = { 'tests.yml': TESTS_YML }) {
  const dir = gitRepo();
  const code = ecrire(dir, {
    'package.json': json({ name: 'acme', version: '1.2.3', private: true }),
    'CHANGELOG.md': '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- A thing (L7).\n\n## [1.2.3] - 2026-10-01\n\n- Old.\n',
    'docs/whats-new.md': "# What's new\n\n## In two lines\n\n- **1.2.4**: a.\n- **1.2.3**: old.\n\n## Version by version\n\nIntro.\n\n**1.2.4**: long.\n\n**1.2.3**: old long.\n",
    'src/a.js': '1;\n',
    ...Object.fromEntries(Object.entries(workflows).map(([f, t]) => [`.github/workflows/${f}`, t])),
  }, 'feat: a');
  return { dir, code };
}

interface Run { headSha: string; headBranch: string; status: string; conclusion: string; createdAt: string; startedAt?: string; databaseId: number; attempt?: number }
const unRun = (headSha: string, plus: Partial<Run> = {}): Run =>
  ({ headSha, headBranch: 'main', status: 'completed', conclusion: 'success', createdAt: '2026-12-02T17:04:00Z', databaseId: 4242, ...plus });

/** Un `gh` qui rend ces runs ; `vide` : les filtres pour lesquels il rend [] à tort (L1028). */
function faux(runs: Run[], vide: string[] = []): GardeCI & { appels: string[] } {
  const appels: string[] = [];
  return { appels, plan: () => null, gh: (a) => { appels.push(a.join(' ')); return JSON.stringify(vide.some((v) => a.includes(v)) ? [] : runs); } };
}
/** La ligne que la garde dit quand la CI est verte ; lève sinon. */
const exigerCI = (dir: string, ci: GardeCI, version: string): string => {
  const dit: string[] = [];
  garderPublication({ root: dir, ci, out: (l) => dit.push(l) }, version);
  return dit.join('\n');
};
const refus = (dir: string, g: GardeCI): string => { try { return `ACCEPTÉ ${exigerCI(dir, g, '1.2.4')}`; } catch (e) { return (e as Error).message; } };

describe('L1305 — la CI de main, état par état', () => {
  it('verte sur HEAD : acceptée, le run est nommé', () => {
    const { dir, code } = projet();
    const g = faux([unRun(code)]);
    expect(exigerCI(dir, g, '1.2.4')).toBe(`CI de main verte : tests.yml (run 4242, commit ${code.slice(0, 7)})`);
    expect(g.appels).toEqual(['run list --workflow tests.yml --branch main --limit 100 --json headSha,headBranch,status,conclusion,createdAt,startedAt,databaseId,attempt']);
  });

  it.each<[string, Partial<Run>, string]>([
    ['rouge', { conclusion: 'failure' }, "CI de main rouge sur SHA : tests.yml (failure, run 4242) ; lire l'échec : gh run view 4242 --log-failed"],
    ['hors délai', { conclusion: 'timed_out' }, 'CI de main rouge sur SHA : tests.yml (timed_out, run 4242)'],
    ['en cours', { status: 'in_progress', conclusion: '' }, 'CI de main en cours sur SHA : tests.yml (in_progress, run 4242) ; attendre sa fin : gh run watch 4242'],
    ['en file', { status: 'queued', conclusion: '' }, 'CI de main en cours sur SHA'],
    ['annulée', { conclusion: 'cancelled' }, 'CI de main annulée sur SHA : tests.yml (cancelled, run 4242) ; la rejouer : gh run rerun 4242'],
    ['d’une autre branche', { headBranch: 'diag/x' }, "CI de main absente sur SHA : tests.yml ; pousser le commit s'il ne l'est pas (git push origin main), sinon lancer la CI (gh workflow run tests.yml --ref main)"],
  ])('%s : refus qui la nomme, avec la commande', (_n, plus, attendu) => {
    const { dir, code } = projet();
    const r = refus(dir, faux([unRun(code, plus)]));
    expect(r).toContain(`release : 1.2.4 non publiée — ${attendu.replace('SHA', code.slice(0, 7))}`);
  });

  it('aucun run, ou seulement celui d’un autre commit : absente', () => {
    const { dir } = projet();
    expect(refus(dir, faux([]))).toContain('CI de main absente');
    expect(refus(dir, faux([unRun('9ab0b56cb18c0000000000000000000000000000')]))).toContain('CI de main absente');
  });

  it('gh en panne ou réponse illisible : injoignable, la cause est citée', () => {
    const { dir } = projet();
    const panne = { plan: () => null, gh: () => { throw new Error('HTTP 503: Service Unavailable'); } };
    expect(refus(dir, panne)).toContain("CI injoignable ou illisible : HTTP 503: Service Unavailable ; vérifier l'accès (gh auth status)");
    expect(refus(dir, { plan: () => null, gh: () => '{}' })).toContain('CI injoignable ou illisible : réponse de gh run list illisible');
  });

  it('le run le plus récent du commit décide, dans les deux sens', () => {
    const { dir, code } = projet();
    const vert = unRun(code, { databaseId: 1 });
    const apres = { createdAt: '2026-12-02T18:00:00Z', databaseId: 2 };
    expect(refus(dir, faux([vert, unRun(code, { ...apres, conclusion: 'failure' })]))).toContain('rouge');
    expect(refus(dir, faux([unRun(code, { databaseId: 1, conclusion: 'failure' }), unRun(code, apres)]))).toContain('ACCEPTÉ');
  });

  it.each<[string, Partial<Run>, Partial<Run>, string]>([
    ['rouge puis un second run en cours', { conclusion: 'failure' }, { status: 'in_progress', conclusion: '' }, 'CI de main rouge'],
    ['rouge puis un second run annulé', { conclusion: 'failure' }, { conclusion: 'cancelled' }, 'CI de main rouge'],
    ['vert puis un second run annulé', {}, { conclusion: 'cancelled' }, 'ACCEPTÉ'],
    ['vert puis un second run en cours', {}, { status: 'in_progress', conclusion: '' }, 'ACCEPTÉ'],
  ])('%s sur le même commit : le dernier run qui conclut décide, un parent vert n’y change rien', (_n, premier, second, attendu) => {
    const { dir, code } = projet();
    const plan = ecrire(dir, { '.cadence/raf.yaml': 'lots: []\n' }, 'plan: x');
    const runs = [unRun(code), unRun(plan, { ...premier, databaseId: 1 }), unRun(plan, { ...second, createdAt: '2026-12-02T18:00:00Z', databaseId: 2 })];
    expect(refus(dir, faux(runs))).toContain(attendu);
  });

  it.each<[string, Partial<Run>, string]>([
    ['rejoué, en cours', { status: 'in_progress', conclusion: '' }, 'CI de main en cours'], ['rejoué puis annulé', { conclusion: 'cancelled' }, 'CI de main annulée'],
  ])('run %s (attempt 2) : sa première conclusion n’est plus lisible, un parent vert ne la remplace pas', (_n, plus, attendu) => {
    const { dir, code } = projet();
    const plan = ecrire(dir, { '.cadence/raf.yaml': 'lots: []\n' }, 'plan: x');
    expect(refus(dir, faux([unRun(code), unRun(plan, { ...plus, attempt: 2 })]))).toContain(attendu);
    expect(refus(dir, faux([unRun(code), unRun(plan, { ...plus, attempt: 1 })]))).toContain('ACCEPTÉ');
  });

  // Relecture (Codex) : un passage rouge relancé perd sa conclusion ; le vert plus ancien du même commit ne la remplace pas.
  it.each<[string, Partial<Run>, string]>([
    ['en cours', { status: 'in_progress', conclusion: '' }, 'CI de main en cours'],
    ['en file', { status: 'queued', conclusion: '' }, 'CI de main en cours'],
    ['annulée', { conclusion: 'cancelled' }, 'CI de main annulée'],
  ])('vert, puis un second run dont la relance est %s : refus, sur HEAD comme sur un parent de même code', (_n, plus, attendu) => {
    const { dir, code } = projet();
    const vert = unRun(code, { databaseId: 1 });
    const relance = unRun(code, { ...plus, databaseId: 2, createdAt: '2026-12-02T18:00:00Z', attempt: 2 });
    expect(refus(dir, faux([vert, relance]))).toContain(`${attendu} sur ${code.slice(0, 7)}`);
    ecrire(dir, { '.cadence/raf.yaml': 'lots: []\n' }, 'plan: x'); // HEAD sans run : la relance est celle du parent
    expect(refus(dir, faux([vert, relance]))).toContain(`${attendu} sur ${code.slice(0, 7)}`);
    const neuf = unRun(code, { databaseId: 3, createdAt: '2026-12-02T19:00:00Z' }); // un run neuf et vert, après elle : le doute est levé
    expect(refus(dir, faux([vert, relance, neuf]))).toContain('ACCEPTÉ');
  });

  it.each<[string, Partial<Run>, string]>([
    ['en cours', { status: 'in_progress', conclusion: '' }, 'CI de main en cours'],
    ['rouge de nouveau', { conclusion: 'failure' }, 'CI de main rouge'],
  ])('un run relancé après un vert créé après lui, %s : la date de la relance compte, pas celle de la création', (_n, plus, attendu) => {
    const { dir, code } = projet();
    const relance = unRun(code, { ...plus, databaseId: 1, attempt: 2, createdAt: '2026-12-02T17:00:00Z', startedAt: '2026-12-02T19:00:00Z' });
    const vert = unRun(code, { databaseId: 2, createdAt: '2026-12-02T18:00:00Z', startedAt: '2026-12-02T18:00:00Z' });
    expect(refus(dir, faux([vert, relance]))).toContain(attendu);
  });

  // Revue de L1368, même faute côté poste : les dates et la conclusion sont celles du vrai run 52754249040 de main (test/fixtures/ci-l1368/runs.json), dont
  // seul le job Node 24 a été relancé. `gh run list` ne dit pas quels jobs d'une relance ont été rejoués.
  it('vert par une relance, avec un rouge créé entre son premier essai et elle : refus, le run rouge est nommé', () => {
    const { dir, code } = projet();
    const relance = unRun(code, { databaseId: 1, attempt: 2, createdAt: '2026-12-30T12:54:41Z', startedAt: '2026-12-30T13:36:01Z' });
    const rouge = (createdAt: string, plus: Partial<Run> = {}) => unRun(code, { databaseId: 2, conclusion: 'failure', createdAt, startedAt: createdAt, ...plus });
    const entre = '2026-12-30T13:25:00Z';
    expect(refus(dir, faux([relance, rouge(entre)]))).toContain("rouge sur " + code.slice(0, 7) + ' : tests.yml (failure, run 2)');
    expect(refus(dir, faux([relance, rouge(entre, { conclusion: 'cancelled' })]))).toContain('ACCEPTÉ');
    expect(refus(dir, faux([relance, rouge('2026-12-30T12:50:00Z')]))).toContain('ACCEPTÉ'); // rouge d'avant le premier essai : tous ses jobs sont plus récents
    expect(refus(dir, faux([{ ...relance, attempt: 1 }, rouge(entre)]))).toContain('ACCEPTÉ'); // premier essai parti tard : tout a été joué après le rouge
    const neuf = unRun(code, { databaseId: 3, createdAt: '2026-12-30T13:30:00Z' }); // un vert entier, après le rouge : il répond
    expect(refus(dir, faux([relance, rouge(entre), neuf]))).toContain('ACCEPTÉ');
  });

  it.each([[['--branch']], [['--branch', '--commit']]])('L1028 : %s rend [] à tort, le run est trouvé par la liste sans filtre', (vide) => {
    const { dir, code } = projet();
    expect(refus(dir, faux([unRun(code)], vide))).toContain('ACCEPTÉ');
  });
});

describe('L1305 — le commit de code publié', () => {
  it('un commit de plan seul par-dessus : la CI du commit de code vaut ; un octet de code : elle ne vaut plus', () => {
    const { dir, code } = projet();
    ecrire(dir, { '.cadence/raf.yaml': 'lots: []\n' }, 'plan: x');
    expect(refus(dir, faux([unRun(code)]))).toContain(`commit ${code.slice(0, 7)}, même contenu de code que HEAD`);
    const autre = ecrire(dir, { 'src/a.js': '2;\n' }, 'fix: octet');
    expect(refus(dir, faux([unRun(code)]))).toContain(`CI de main absente sur ${autre.slice(0, 7)}`);
  });

  it('plan annulé puis verte avant ; rouge sur le plan : c’est le premier run concluant qui décide', () => {
    const { dir, code } = projet();
    const plan = ecrire(dir, { '.cadence/raf.yaml': 'lots: []\n' }, 'plan: x');
    expect(refus(dir, faux([unRun(plan, { conclusion: 'cancelled' }), unRun(code)]))).toContain('ACCEPTÉ');
    expect(refus(dir, faux([unRun(plan, { conclusion: 'failure' }), unRun(code)]))).toContain('rouge');
    expect(refus(dir, faux([unRun(plan, { status: 'queued', conclusion: '' })]))).toContain('en cours');
  });

  it('un état réel sur un parent passe avant l’absence sur HEAD : le run à attendre est nommé', () => {
    const { dir, code } = projet();
    ecrire(dir, { '.cadence/raf.yaml': 'lots: []\n' }, 'plan: x');
    expect(refus(dir, faux([unRun(code, { status: 'in_progress', conclusion: '' })]))).toContain(`CI de main en cours sur ${code.slice(0, 7)}`);
  });

  it('un commit fusionné, même code, hors des premiers parents : son run ne vaut pas pour main', () => {
    const { dir } = projet();
    git(dir, 'checkout', '-q', '-b', 'cote');
    const cote = ecrire(dir, { '.cadence/raf.yaml': 'lots: [1]\n' }, 'plan: cote');
    git(dir, 'checkout', '-q', 'main');
    ecrire(dir, { '.cadence/connaissances.md': 'x\n' }, 'plan: main');
    git(dir, 'merge', '-q', '--no-ff', '-m', 'merge', 'cote');
    expect(refus(dir, faux([unRun(cote)]))).toContain('CI de main absente');
  });

  it('le plan rangé ailleurs est lu par le chemin que la commande donne', () => {
    const { dir, code } = projet();
    ecrire(dir, { 'docs/raf/raf.yaml': 'lots: []\n' }, 'plan: x');
    expect(refus(dir, faux([unRun(code)]))).toContain('absente');
    expect(refus(dir, { ...faux([unRun(code)]), plan: () => 'docs/raf/raf.yaml' })).toContain('ACCEPTÉ');
  });
});

describe('L1305 — les workflows exigés', () => {
  const on = (s: string) => `on:\n${s}jobs: {}\n`;
  it.each<[string, string, boolean]>([
    ['push', 'on: push\n', true], ['liste', 'on: [push, pull_request]\n', true], ['push nu', on('  push:\n'), true], ['pull_request', 'on: pull_request\n', false],
    ['branche main', on('  push:\n    branches: [main]\n'), true], ['autre branche', on("  push:\n    branches: ['diag/**']\n"), false], ['motif', on("  push:\n    branches: ['ma*']\n"), true],
    ['exclue', on("  push:\n    branches: ['**', '!main']\n"), false], ['branches-ignore', on('  push:\n    branches-ignore: [main]\n'), false],
    ['tags seuls', on("  push:\n    tags: ['v*']\n"), false], ['filtre paths', on('  push:\n    paths: [src/**]\n'), false],
    ['filtre paths-ignore', on('  push:\n    paths-ignore: [docs/**]\n'), false],
  ])('%s', (_n, texte, exige) => {
    expect(workflowsDeBranche(projet({ 'x.yml': texte }).dir, 'main')).toEqual(exige ? ['x.yml'] : []);
  });

  it('deux workflows : le rouge du second refuse ; aucun : c’est dit, rien n’est exigé ; non commité : ignoré', () => {
    const { dir, code } = projet({ 'a.yml': 'on: push\n', 'b.yml': 'on: push\n' });
    const gh = (a: string[]) => JSON.stringify([unRun(code, a.includes('b.yml') ? { conclusion: 'failure' } : {})]);
    expect(refus(dir, { plan: () => null, gh })).toContain('b.yml (failure');
    const sans = projet({});
    mkdirSync(join(sans.dir, '.github/workflows'), { recursive: true });
    writeFileSync(join(sans.dir, '.github/workflows/brouillon.yml'), 'on: push\n');
    expect(refus(sans.dir, faux([]))).toContain('ACCEPTÉ CI de main : aucun workflow de .github/workflows ne part au push de cette branche');
  });

  it('depuis une branche que la CI ne joue pas : c’est la CI de main qui est exigée, jamais « rien à exiger »', () => {
    const { dir, code } = projet();
    git(dir, 'checkout', '-q', '-b', 'release-x');
    const r = refus(dir, faux([]));
    expect(r).toContain('CI de main absente');
    expect(r).toContain('git push origin HEAD:main');
    expect(refus(dir, faux([unRun(code)]))).toContain('ACCEPTÉ CI de main verte');
    expect(refus(dir, faux([unRun(code, { headBranch: 'release-x' })]))).toContain('CI de main absente');
  });

  it('une branche jouée par un seul des workflows de main : l’autre est exigé sur main', () => {
    const { dir, code } = projet({ 'lint.yml': 'on: push\n', 'tests.yml': TESTS_YML });
    git(dir, 'checkout', '-q', '-b', 'release-x');
    expect(refus(dir, faux([unRun(code, { headBranch: 'release-x' })]))).toContain('CI de main absente');
    expect(refus(dir, faux([unRun(code, { headBranch: 'release-x' }), unRun(code)]))).toContain('ACCEPTÉ CI de release-x et main verte');
  });

  // Relecture (Codex) : le vrai tests.yml part aussi sur diag/** ; un vert sur diag/x ne dit rien du run de main sur le même commit.
  it('depuis une branche que la CI joue aussi : la CI de main reste exigée, avec celle de la branche', () => {
    const { dir, code } = projet();
    git(dir, 'checkout', '-q', '-b', 'diag/x');
    const deDiag = unRun(code, { headBranch: 'diag/x', databaseId: 2 });
    expect(refus(dir, faux([deDiag, unRun(code, { conclusion: 'failure' })]))).toContain(`CI de main rouge sur ${code.slice(0, 7)}`);
    expect(refus(dir, faux([deDiag]))).toContain('CI de main absente');
    expect(refus(dir, faux([unRun(code, { headBranch: 'diag/x', conclusion: 'failure' }), unRun(code)]))).toContain('CI de diag/x rouge');
    expect(refus(dir, faux([deDiag, unRun(code)]))).toContain('ACCEPTÉ CI de diag/x et main verte');
    git(dir, 'checkout', '-q', '--detach'); // HEAD détachée : la branche principale seule, lue une fois
    const g = faux([unRun(code)]);
    expect(refus(dir, g)).toContain(`ACCEPTÉ CI de main verte : tests.yml (run 4242, commit ${code.slice(0, 7)})`);
    expect(g.appels).toHaveLength(1);
  });

  it('la branche principale est celle que dit origin/HEAD, sinon main, sinon master', () => {
    const { dir } = projet({ 'x.yml': 'on:\n  push:\n    branches: [tronc, master]\n' });
    git(dir, 'checkout', '-q', '-b', 'release-x');
    expect(refus(dir, faux([]))).toContain('rien à exiger');
    git(dir, 'branch', '-m', 'main', 'master');
    expect(refus(dir, faux([]))).toContain('CI de master absente');
    git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/tronc');
    expect(refus(dir, faux([]))).toContain('CI de tronc absente');
  });

  it('CI absente d’un workflow sans workflow_dispatch : le conseil est un commit vide, que la garde accepte une fois vert', () => {
    const { dir } = projet({ 'x.yml': 'on: push\n' });
    const r = refus(dir, faux([]));
    expect(r).not.toContain('gh workflow run');
    const conseil = /sinon lancer la CI \((.*) && git push origin main\)/.exec(r)![1]!;
    execFileSync('sh', ['-c', conseil], { cwd: dir });
    expect(refus(dir, faux([unRun(git(dir, 'rev-parse', 'HEAD'))]))).toContain('ACCEPTÉ');
  });

  it('git en panne : HEAD illisible, sans accuser l’accès à GitHub', () => {
    const vide = gitRepo(); // aucun commit : HEAD ne mène nulle part
    const r = refus(vide, faux([]));
    expect(r).toContain('HEAD illisible');
    expect(r).not.toMatch(/gh auth|CI injoignable/);
    expect(() => workflowsDeBranche(vide, 'main')).toThrow('HEAD illisible');
  });

  it('workflow illisible : refus qui nomme le fichier, sans accuser l’accès à GitHub', () => {
    const r = refus(projet({ 'x.yml': 'on: [\n' }).dir, faux([]));
    expect(r).toMatch(/^release : \.github\/workflows\/x\.yml illisible : .* ; corriger ce fichier et le commiter/);
    expect(r).not.toContain('gh auth');
  });
});

/** Un faux `gh` sur le PATH, pour la vraie commande. */
function ghSurPath(corps: string): void {
  const bin = tempDir();
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\n${corps}\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
}
function cli(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(['release', ...argv], { cwd: dir, env: { RAF_TODAY: '2026-12-30' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-30T09:00:00') }) as number;
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const version = (dir: string) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version as string;

describe('L1305 — cadence release, la vraie commande', () => {
  it('CI verte et aucun banc : une majeure passe, à blanc puis pour de vrai', () => {
    const { dir, code } = projet();
    ghSurPath(`echo '${JSON.stringify([unRun(code)])}'`);
    const blanc = cli(dir, 'major', '--dry-run');
    expect(blanc.err).toBe('');
    expect(blanc.out).toContain('CI de main verte : tests.yml (run 4242');
    writeFileSync(join(dir, 'docs/whats-new.md'), readFileSync(join(dir, 'docs/whats-new.md'), 'utf8').replaceAll('1.2.4', '2.0.0'));
    const vraie = cli(dir, 'major');
    expect(vraie.code, vraie.err + vraie.out).toBe(0);
    expect(version(dir)).toBe('2.0.0');
    expect(`${blanc.out}${vraie.out}`).not.toMatch(/\bbanc\b/);
  });

  it.each<[string, (c: string) => string, string]>([
    ['rouge', (c) => `echo '${JSON.stringify([unRun(c, { conclusion: 'failure' })])}'`, 'CI de main rouge'],
    ['absente', () => "echo '[]'", 'CI de main absente'],
    ['injoignable', () => 'echo "error connecting to api.github.com" >&2; exit 1', 'CI injoignable ou illisible : error connecting to api.github.com'],
  ])('CI %s : code 2, rien d’écrit, à blanc comme pour de vrai', (_n, corps, attendu) => {
    const { dir, code } = projet();
    ghSurPath(corps(code));
    for (const argv of [['patch', '--dry-run'], ['patch']]) {
      const r = cli(dir, ...argv);
      expect(r.code).toBe(2);
      expect(r.err).toContain(attendu);
      expect(version(dir)).toBe('1.2.3');
      expect(git(dir, 'status', '--porcelain')).toBe('');
    }
  });

  it('gh absent du PATH : la cause est dite', () => {
    const { dir } = projet();
    const bin = tempDir();
    for (const o of ['git', 'node', 'npm', 'sh']) execFileSync('ln', ['-s', execFileSync('sh', ['-c', `command -v ${o}`], { encoding: 'utf8' }).trim(), join(bin, o)]);
    vi.stubEnv('PATH', bin);
    expect(cli(dir, 'patch', '--dry-run').err).toContain('CI injoignable ou illisible : gh introuvable (https://cli.github.com) ; installer gh, puis gh auth login');
  });
});

describe('L1305 — la CI relue juste avant chaque effet', () => {
  /** Une garde dont l'état change après `n` lectures. */
  const bascule = (sha: () => string, n: number): GardeCI => {
    let i = 0;
    return { plan: () => null, gh: () => JSON.stringify([unRun(sha(), i++ < n ? {} : { conclusion: 'failure' })]) };
  };
  const appels: string[] = [];
  const executant = (dir: string) => ({
    attendre: () => undefined,
    lancer(argv: string[]) {
      appels.push(argv.join(' '));
      if (argv[0] !== 'git' || argv[1] === 'push') return { code: 0, sortie: '' };
      return { code: 0, sortie: execFileSync('git', argv.slice(1), { cwd: dir, encoding: 'utf8' }) };
    },
  });
  const jouer = (dir: string, rest: string[], ci: GardeCI, suite = false) => {
    appels.length = 0;
    const out: string[] = [];
    try {
      const code = releaseMarquee({ rest, dryRun: false, suite, root: dir, today: '2026-12-30' as never, out: (l) => out.push(l), ci, executant: executant(dir) });
      return { code, texte: out.join('\n') };
    } catch (e) {
      return { code: 2, texte: `${out.join('\n')}\n${(e as Error).message}` };
    }
  };

  it('rouge pendant le rejeu : refus avant toute écriture', () => {
    const { dir, code } = projet();
    const r = jouer(dir, ['patch'], bascule(() => code, 1));
    expect(r.code).toBe(2);
    expect(r.texte).toContain('CI de main rouge');
    expect(version(dir)).toBe('1.2.3');
  });

  it('rouge pendant la porte et l’éval : rien n’est poussé ; la reprise la relit', () => {
    const { dir, code } = projet();
    const r = jouer(dir, ['patch'], bascule(() => code, 2), true);
    expect(r.code).not.toBe(0);
    expect(r.texte).toContain('CI de main rouge');
    expect(appels.some((a) => a.startsWith('git push'))).toBe(false);
    const reprise = jouer(dir, [], bascule(() => code, 0), true);
    expect(reprise.code).not.toBe(0);
    expect(reprise.texte).toContain('CI de main rouge');
    expect(appels).toEqual([]);
    // verte de nouveau, sur le commit de code que recouvre le commit de version : la reprise pousse
    const verte = jouer(dir, [], bascule(() => code, 99), true);
    expect(verte.texte).toContain('même contenu de code que HEAD');
    expect(appels.some((a) => a.startsWith('git push'))).toBe(true);
    expect(existsSync(join(dir, '.git'))).toBe(true);
  });

  it('tag déjà poussé : la reprise suit le run sans relire la CI de main, le tag est parti', () => {
    const { dir, code } = projet();
    expect(jouer(dir, ['patch'], bascule(() => code, 99), true).texte).toContain('CI de main verte');
    const distant = tempDir();
    git(distant, 'init', '-q', '--bare');
    git(dir, 'remote', 'add', 'origin', distant);
    git(dir, 'push', '-q', 'origin', 'main', 'v1.2.4');
    const r = jouer(dir, [], bascule(() => code, 0), true);
    expect(r.texte).toContain('reprise de 1.2.4');
    expect(r.texte).not.toContain('CI de main');
  });
});
