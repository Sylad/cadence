import { describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { canalLine } from '../src/release/release-stable.js';
import { commit, gitRepo, tempDir } from './helpers.js';

// L972 (avis du compte pro, D-30) : le canal stable avance une fois par semaine, latest garde son rythme ; rien n'est publié par ces tests.

const PKG = '@acme/tool';
const OWN = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { name: string; version: string };

function project(): string {
  const dir = gitRepo();
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name: PKG, version: '1.4.0' }, null, 2)}\n`);
  writeFileSync(join(dir, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n\n### Added\n\n- A thing (L1).\n\n## [1.4.0] - 2026-11-20\n\n### Fixed\n\n- Old.\n');
  execFileSync('git', ['add', '.'], { cwd: dir });
  commit(dir, 'chore: initial');
  for (const v of ['1.1.0', '1.2.0', '1.3.0', '1.4.0']) execFileSync('git', ['tag', `v${v}`], { cwd: dir });
  return dir;
}

/** Une avance de stable passée, datée comme le ferait le lead ce jour-là. */
function stableTag(dir: string, version: string, day: string): void {
  const date = `${day}T18:00:00`;
  execFileSync('git', ['tag', '-a', `stable/v${version}`, '-m', `stable: ${version}`, `v${version}`], {
    cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: date },
  });
}

function cadence(dir: string, argv: string[], env: NodeJS.ProcessEnv = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, {
    cwd: dir, env: { RAF_TODAY: '2026-12-05', ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-05T09:00:00'),
  }) as number;
  return { code, out: out.join('\n'), err: err.join('\n') };
}

describe('L972 — cadence release stable', () => {
  it('R1 — première avance : imprime le tag stable/v<x.y.z>, son push et le npm dist-tag add, sans rien écrire ni poser', () => {
    const dir = project();
    const r = cadence(dir, ['release', 'stable', '1.4.0']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain('release stable : (aucune) → 1.4.0');
    expect(r.out).toContain('git tag -a stable/v1.4.0 -m "stable: 1.4.0 — avance de la semaine, après le banc du samedi" v1.4.0');
    expect(r.out).toContain('git push origin stable/v1.4.0');
    expect(r.out).toContain(`npm dist-tag add ${PKG}@1.4.0 stable`);
    expect(r.out).toContain(`npm view ${PKG} dist-tags.stable    (doit répondre 1.4.0)`);
    expect(execFileSync('git', ['tag', '--list', 'stable/*'], { cwd: dir, encoding: 'utf8' }).trim()).toBe('');
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' })).toBe('');
  });

  it('R2 — une semaine après la précédente (samedi → samedi), l\'avance passe', () => {
    const dir = project();
    stableTag(dir, '1.2.0', '2026-11-28');
    const r = cadence(dir, ['release', 'stable', '1.4.0']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('release stable : 1.2.0 → 1.4.0');
    expect(r.out).toContain('7 j après 1.2.0');
  });

  it('R3 — à moins de 6 jours de la précédente, refus qui donne la date suivante et la voie du correctif', () => {
    const dir = project();
    stableTag(dir, '1.2.0', '2026-12-01');
    const r = cadence(dir, ['release', 'stable', '1.4.0']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('stable a avancé le 2026-12-01 (1.2.0), il y a 4 j');
    expect(r.err).toContain('prochaine à partir du 2026-12-07');
    expect(r.err).toContain('--reason');
  });

  it('R4 — un correctif bloquant avance stable à part, sa raison dans le message du tag', () => {
    const dir = project();
    stableTag(dir, '1.2.0', '2026-12-04');
    const r = cadence(dir, ['release', 'stable', '1.3.0', '--reason', 'raf done perd le verdict (issue 81)']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('release stable : 1.2.0 → 1.3.0 (correctif : raf done perd le verdict (issue 81))');
    expect(r.out).toContain('-m "stable: 1.3.0 — correctif : raf done perd le verdict (issue 81)" v1.3.0');
  });

  it('R5 — en arrière ou sur place sans raison : refus ; avec raison (retour en arrière après incident) : permis', () => {
    const dir = project();
    stableTag(dir, '1.3.0', '2026-11-20');
    const back = cadence(dir, ['release', 'stable', '1.2.0']);
    expect(back.code).toBe(2);
    expect(back.err).toContain("1.2.0 n'est pas plus récente que la stable en cours (1.3.0)");
    expect(cadence(dir, ['release', 'stable', '1.2.0', '--reason', '1.3.0 casse cadence run']).code).toBe(0);
  });

  it('R6 — refus : version sans tag v<x.y.z>, déjà stable, forme invalide, raison vide', () => {
    const dir = project();
    stableTag(dir, '1.3.0', '2026-11-20');
    expect(cadence(dir, ['release', 'stable', '1.9.0']).err).toContain("v1.9.0 n'est pas un tag du dépôt");
    expect(cadence(dir, ['release', 'stable', '1.3.0', '--reason', 'x']).err).toContain('1.3.0 est déjà la stable en cours');
    expect(cadence(dir, ['release', 'stable']).err).toContain('usage : cadence release stable <x.y.z>');
    expect(cadence(dir, ['release', 'stable', 'v1.4.0']).err).toContain('usage : cadence release stable <x.y.z>');
    expect(cadence(dir, ['release', 'stable', '1.4.0', '--reason', '  ']).err).toContain('--reason vide');
  });

  it('R10 (revue r1) — retour à une ancienne stable dont le tag est posé : refusé sans raison, permis avec, sous un tag de retour', () => {
    const dir = project();
    stableTag(dir, '1.2.0', '2026-11-21');
    stableTag(dir, '1.3.0', '2026-11-28');
    const sans = cadence(dir, ['release', 'stable', '1.2.0']);
    expect(sans.code).toBe(2);
    expect(sans.err).toContain('déjà passée sur stable (tag stable/v1.2.0)');
    expect(sans.err).toContain('--reason');
    const avec = cadence(dir, ['release', 'stable', '1.2.0', '--reason', '1.3.0 casse cadence run']);
    expect(avec.err).toBe('');
    expect(avec.code).toBe(0);
    expect(avec.out).toContain('release stable : 1.3.0 → 1.2.0 (correctif : 1.3.0 casse cadence run)');
    expect(avec.out).toContain('git tag -a stable/v1.2.0-retour2 -m "stable: 1.2.0 — correctif : 1.3.0 casse cadence run" v1.2.0');
    expect(avec.out).toContain('git push origin stable/v1.2.0-retour2');
    expect(avec.out).toContain(`npm dist-tag add ${PKG}@1.2.0 stable`);
  });

  it('R11 (revue r1) — le tag de retour compte : 1.2.0 redevient la stable en cours, même posé le jour de 1.3.0', () => {
    const dir = project();
    stableTag(dir, '1.2.0', '2026-11-21');
    stableTag(dir, '1.3.0', '2026-12-05');
    execFileSync('git', ['tag', '-a', 'stable/v1.2.0-retour2', '-m', 'stable: 1.2.0 — correctif : x', 'v1.2.0'], {
      cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: '2026-12-05T20:00:00' },
    });
    const r = cadence(dir, ['release', 'stable', '1.4.0', '--reason', '1.4.0 corrige 1.3.0']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('release stable : 1.2.0 → 1.4.0');
    expect(r.out).toContain('git tag -a stable/v1.4.0 ');
    const encore = cadence(dir, ['release', 'stable', '1.2.0', '--reason', 'x']);
    expect(encore.code).toBe(2);
    expect(encore.err).toContain('1.2.0 est déjà la stable en cours');
    const troisieme = cadence(dir, ['release', 'stable', '1.3.0', '--reason', 'retour sur 1.3.0']);
    expect(troisieme.code).toBe(0);
    expect(troisieme.out).toContain('git tag -a stable/v1.3.0-retour2 ');
    execFileSync('git', ['tag', '-a', 'stable/v1.3.0-retour2', '-m', 'r', 'v1.3.0'], {
      cwd: dir, env: { ...process.env, GIT_COMMITTER_DATE: '2026-12-05T21:00:00' },
    });
    expect(cadence(dir, ['release', 'stable', '1.2.0', '--reason', 'encore']).out).toContain('git tag -a stable/v1.2.0-retour3 ');
  });

  it('R7 — cadence release patch dit que la publication avance latest seul, et comment avancer stable', () => {
    const dir = project();
    const r = cadence(dir, ['release', 'patch', '--dry-run']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('la publication avance le dist-tag latest seul ; le canal stable, s\'il est tenu, avance à part : cadence release stable 1.4.1');
  });
});

describe('L972 — cadence --version --canal', () => {
  it('R8 — la ligne dit le canal de la version installée', () => {
    expect(canalLine('1.4.0', PKG, { latest: '1.6.0', stable: '1.4.0' })).toBe('1.4.0 — canal stable (latest : 1.6.0)');
    expect(canalLine('1.6.0', PKG, { latest: '1.6.0', stable: '1.4.0' })).toBe('1.6.0 — canal latest (stable : 1.4.0)');
    expect(canalLine('1.6.0', PKG, { latest: '1.6.0' })).toBe('1.6.0 — canal latest (stable : aucune)');
    expect(canalLine('1.6.0', PKG, { latest: '1.6.0', stable: '1.6.0' })).toBe('1.6.0 — canal stable (latest est la même version)');
    expect(canalLine('1.5.0', PKG, { latest: '1.6.0', stable: '1.4.0' })).toBe('1.5.0 — hors canal (stable : 1.4.0, latest : 1.6.0)');
    expect(canalLine('1.5.0', PKG, null)).toContain('canal inconnu');
  });

  it('R9 — --canal lit les dist-tags au registre (npm view), --version seul ne le contacte pas', () => {
    const bin = tempDir();
    const log = join(bin, 'appels');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$@" >> "${log}"\necho '{"latest":"9.9.9","stable":"${OWN.version}"}'\n`);
    chmodSync(join(bin, 'npm'), 0o755);
    const env = { PATH: `${bin}:${process.env.PATH ?? ''}` };
    const plain = cadence(tempDir(), ['--version'], env);
    expect(plain.out).toBe(OWN.version);
    const r = cadence(tempDir(), ['--version', '--canal'], env);
    expect(r.code).toBe(0);
    expect(r.out).toBe(`${OWN.version} — canal stable (latest : 9.9.9)`);
    expect(readFileSync(log, 'utf8').trim()).toBe(`view ${OWN.name} dist-tags --json`);
  });
});
