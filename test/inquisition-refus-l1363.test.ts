// L1363 : les refus que rien d'autre ne note, provoqués pour de vrai : cadence release, cadence release stable, cadence deliver et scripts/mise-en-service.mjs.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lireRefus } from '../scripts/refus-journal.mjs';
import { commit, tempDir } from './helpers.js';
import { cadence, git, projet } from './inquisition-helpers.js';

let home: string, dir: string;
beforeEach(() => {
  home = tempDir();
  dir = projet(tempDir(), 'alpha', [{ id: 'L11' }]);
  vi.stubEnv('CADENCE_HOME', home); // deliver et release stable lisent l'environnement du processus, comme en service
});
afterEach(() => { vi.unstubAllEnvs(); });

const poser = (yaml: string) => {
  writeFileSync(join(dir, 'cadence.yaml'), yaml);
  writeFileSync(join(dir, 'package.json'), '{"name":"acme-tool","version":"1.2.3"}\n');
  git(dir, 'add', '.');
  commit(dir, 'chore: config');
};
const jouer = (...args: string[]) => cadence(args, { cwd: dir, env: { CADENCE_HOME: home } });
const types = () => lireRefus(home).map((r) => [r.type, r.depot]);
const DELIVER = 'deliver: { script: "true" }\n';

describe('refus notés', () => {
  it('deliver : commit non poussé, noté avec la clé, jamais sans, ni en simulation, ni pour un appel mal formé', async () => {
    poser(DELIVER);
    expect((await jouer('deliver')).code).toBe(2);
    expect(types()).toEqual([]);
    poser(`inquisition: on\n${DELIVER}`);
    expect((await jouer('deliver', '--dry-run')).code).toBe(2);
    expect((await jouer('deliver', '--sha', 'abcdef1')).err).toContain('introuvable');
    expect(types()).toEqual([]);
    const r = await jouer('deliver');
    expect(r.err).toContain('non poussé');
    expect(types()).toEqual([['livraison', dir]]);
    expect(r.err).toContain(lireRefus(home)[0]!.motif);
  });

  it('release : un refus est noté avec le motif affiché ; usage et --dry-run ne le sont pas', async () => {
    poser('inquisition: on\n');
    writeFileSync(join(dir, 'package.json'), '{"name":"acme-tool","version":"1.2.4"}\n'); // fichier modifié non commité
    for (const a of [['release'], ['release', 'enorme'], ['release', '--suite', '--force-niveau', 'x'], ['release', 'patch', '--dry-run']]) expect((await jouer(...a)).code, a.join(' ')).not.toBe(0);
    expect(types()).toEqual([]);
    const r = await jouer('release', 'patch');
    expect(r.code).toBe(2);
    expect(types()).toEqual([['publication', dir]]);
    expect(r.err.replaceAll('\n', ' ')).toContain(lireRefus(home)[0]!.motif!.slice(0, 40));
  });

  it('release stable : le refus de la semaine est noté, une version inconnue ne l\'est pas', async () => {
    poser('inquisition: on\n');
    for (const t of ['v1.2.3', 'v1.2.2', 'stable/v1.2.3']) git(dir, 'tag', '-a', t, '-m', t);
    expect((await jouer('release', 'stable', '9.9.9')).code).toBe(2);
    expect(types()).toEqual([]);
    expect((await jouer('release', 'stable', '1.2.2')).code).toBe(2);
    expect(types()).toEqual([['publication', dir]]);
    // revue (4) : le refus voisin, une version déjà passée sur stable redemandée sans raison
    vi.stubEnv('GIT_COMMITTER_DATE', '2026-01-01T00:00:00Z'); // passée avant la stable en cours
    git(dir, 'tag', '-a', 'stable/v1.2.2', '-m', 'stable', 'v1.2.2');
    vi.stubEnv('GIT_COMMITTER_DATE', undefined as never);
    const r = await jouer('release', 'stable', '1.2.2');
    expect([r.code, r.err]).toEqual([2, expect.stringContaining('1.2.2 est déjà passée sur stable')]);
    expect(lireRefus(home).map((x) => [x.type, x.version, x.motif])).toEqual([['publication', '1.2.2', expect.any(String)], ['publication', '1.2.2', expect.stringContaining('release stable : 1.2.2 est déjà passée sur stable (tag stable/v1.2.2)')]]);
  });

  it('mise en service : refusée, notée avec son motif ; sans la clé, le même refus ne note rien', () => {
    const lancer = () => spawnSync(process.execPath, [join(import.meta.dirname, '..', 'scripts', 'mise-en-service.mjs'), '--repo', dir, '--service', join(home, 'service'), '--rev', 'absente'], { cwd: dir, encoding: 'utf8', env: { ...process.env, CADENCE_HOME: home, CADENCE_SERVICE_ROOT: join(home, 'service') } });
    poser('');
    const sans = lancer();
    expect([sans.status, types()]).toEqual([1, []]);
    poser('inquisition: on\n');
    const avec = lancer();
    expect([avec.status, types()]).toEqual([1, [['mise-en-service', dir]]]);
    expect(avec.stderr).toContain(lireRefus(home)[0]!.motif);
  });
});
