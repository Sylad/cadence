// L1301 : hors des tests de L1127, une porte jouée par la suite n'écrit aucun avis d'horloge, que l'horloge saute ou non. Vécu le 30-12 (CI de main) :
// l'horloge du runner a sauté pendant test/porte-deportee.test.ts, l'avis « … un rouge de minuterie … » a rendu rouge un test qui interdisait « rouge ».
// Les sauts sont simulés (celui de Big-Blue, +2,4 s, plan L1127) : l'horloge de la machine qui joue ces tests n'y change rien.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lireVeilleHote, scriptVeilleHote } from '../scripts/horloge-machine.mjs';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { verifyGate } from '../src/verify/verify-gate.js';
import { jouerCommandes } from '../v2/src/run/rejeu.js';
import { fakeRemote } from './fake-ssh.js';
import { cleanupTempDirs, gitRepo, tempDir, testPackage } from './helpers.js';

afterEach(cleanupTempDirs);

const VECU = 2400, AVIS = 'horloge de la machine';
const quiSaute = () => ({ sauts: () => [VECU], inconnu: () => null, arreter: () => {} });

function projet(test: string, gate = ''): { repo: string; sha: string } {
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: ${JSON.stringify(test)}\n${gate}verify:\n  inPlace: false\n`);
  const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  git('add', '.');
  git('commit', '-q', '-m', 'porte');
  return { repo, sha: git('rev-parse', 'HEAD') };
}

/** Un hôte dont l'heure murale saute de 2,4 s à chaque lecture ; une porte rouge, qui n'a fini qu'après trois lectures (donc deux sauts vus par la veille). */
function hoteQuiSaute() {
  const remote = fakeRemote(), bin = join(remote.dir, 'bin'), lectures = join(remote.dir, 'lectures');
  writeFileSync(lectures, '');
  writeFileSync(join(bin, 'date'), `#!/bin/sh\necho >> ${lectures}; read -r a b < /proc/uptime; echo $((1765000000000 + \${a%.*}\${a#*.}0 + ${VECU} * $(wc -l < ${lectures})))\n`);
  chmodSync(join(bin, 'date'), 0o755);
  return { remote, bin, test: `while [ $(wc -l < ${lectures}) -lt 3 ]; do sleep 0.1; done; exit 1` };
}

describe('L1301 — une porte de la suite ne dit rien de l\'horloge', () => {
  it('porte locale rouge, horloge qui saute : le verdict, aucun avis', async () => {
    const p = projet('exit 1'), l: string[] = [], y = join(p.repo, 'cadence.yaml');
    expect(await verifyGate({ ...p, config: readPorteConfig(y), verify: readVerifyConfig(y), out: (x) => l.push(x), horloge: quiSaute })).toBe(1);
    expect(l.join('\n')).toContain('✗');
    expect(l.filter((x) => x.includes(AVIS))).toEqual([]);
  });

  it('porte de cadence run rouge, horloge qui saute : le verdict, aucun avis au journal ni dans la sortie', () => {
    const l: string[] = [], w = tempDir();
    const r = jouerCommandes(['exit 1'], { worktree: w }, (x) => l.push(x), 60_000, { workers: { workers: 1, part: 1, raison: 'test' }, horloge: quiSaute });
    expect(r.p.ok).toBe(false);
    expect([...l, r.p.sortie].filter((x) => x.includes(AVIS))).toEqual([]);
  });

  describe.skipIf(!existsSync('/proc/uptime'))('sur un hôte simulé dont l\'heure saute', () => {
    it('la veille de l\'hôte voit bien ces sauts (témoin)', () => {
      const h = hoteQuiSaute(), wt = join(h.remote.dir, 'wt');
      mkdirSync(wt);
      const r = spawnSync('sh', ['-c', `( ${h.test.replace('exit 1', `rmdir ${wt}`)} ) & while [ -d ${wt} ]; do sleep 0.1; done | ${scriptVeilleHote(wt)}`], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, ...h.remote.env } });
      expect(lireVeilleHote(r.stdout).sauts.length).toBeGreaterThan(0);
    });

    it('porte déportée rouge : le verdict, aucun avis', async () => {
      const h = hoteQuiSaute(), p = projet(h.test, '  gate:\n    host: machine\n'), l: string[] = [], y = join(p.repo, 'cadence.yaml');
      expect(await verifyGate({ ...p, config: readPorteConfig(y), verify: readVerifyConfig(y), env: h.remote.env, out: (x) => l.push(x) })).toBe(1);
      expect(l.filter((x) => x.includes(AVIS))).toEqual([]);
    });

    it('la même par bin/cadence.js du paquet jetable, un vrai processus : aucun avis', () => {
      const h = hoteQuiSaute(), p = projet(h.test, '  gate:\n    host: machine\n');
      const r = spawnSync(process.execPath, [join(testPackage(), 'bin/cadence.js'), 'verify', '--gate', '--sha', p.sha], { cwd: p.repo, encoding: 'utf8', timeout: 60_000, env: h.remote.env as NodeJS.ProcessEnv });
      expect(r.status, r.stderr).toBe(1);
      expect(`${r.stdout}${r.stderr}`).toContain('✗');
      expect(`${r.stdout}${r.stderr}`).not.toContain(AVIS);
    });
  });

  it('cadence run lancé depuis les sources (v2/test/fond/ts.mjs), un vrai processus : aucun avis', () => {
    const src = new URL('../v2/src/run/rejeu.ts', import.meta.url).href, ts = new URL('../v2/test/fond/ts.mjs', import.meta.url).pathname;
    const f = join(tempDir(), 'porte.mjs');
    writeFileSync(f, `import { jouerCommandes } from ${JSON.stringify(src)};\nconst r = jouerCommandes(['exit 1'], { worktree: ${JSON.stringify(tempDir())} }, console.log, 60000, `
      + `{ workers: { workers: 1, part: 1, raison: 'test' }, horloge: () => ({ sauts: () => [${VECU}], inconnu: () => null, arreter: () => {} }) });\nconsole.log('ok=' + r.p.ok, r.p.sortie);\n`);
    const r = spawnSync(process.execPath, ['--import', ts, f], { encoding: 'utf8', timeout: 30_000 });
    expect(r.stdout, r.stderr).toContain('ok=false');
    expect(r.stdout).not.toContain(AVIS);
  });
});

describe('L1301 — l\'usage réel garde sa veille', () => {
  it('ni le produit ni ses scripts ne connaissent l\'horloge stable de la suite', () => {
    const r = spawnSync('git', ['grep', '-lE', 'horloge-stable|horloge-machine-vraie', '--', 'src', 'v2/src', 'scripts', 'bin', 'package.json'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
    expect([r.status, r.stdout]).toEqual([1, '']);
    expect(readFileSync(new URL('../scripts/horloge-machine.mjs', import.meta.url), 'utf8')).toContain('export function suivreHorloge(qui, veille = veillerHorloge())');
  });
});
