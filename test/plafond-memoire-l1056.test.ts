// L1056 : plafond mémoire des sessions de cadence run et des commandes de porte (run.memoryMax, systemd-run --user --scope, MemoryMax, sans swap).
// Sans vraie allocation de Go : les fonctions sont jouées avec une sonde et une lecture du scope simulées ; un seul dépassement réel, à 64M sous un plafond
// de 64M (quelques dizaines de Mo), sauté sur une machine sans systemd utilisateur.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lireRegeneration, lirePlafondMemoire, plafondMemoireDefaut } from '../scripts/regeneration.mjs';
import { ligneRepli, lignePlafondAtteint, ligneSessionTuee, plafondAtteint, plafondDuRun, plafondMemoireDuDepot, plafondMemoireDuFichier, sousPlafond, systemdUtilisateur, VARIABLE_PLAFOND } from '../scripts/plafond-memoire.mjs';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { verifyGate } from '../src/verify/verify-gate.js';
import { run } from '../src/cli.js';
import { gitRepo, tempDir } from './helpers.js';

const OK = { ok: true } as const, KO = { ok: false, raison: 'macOS n\'a ni systemd ni cgroups' } as const;
const depot = (yaml?: string) => { const d = tempDir(); if (yaml !== undefined) writeFileSync(join(d, 'cadence.yaml'), yaml); return d; };
const sansVariable = { } as Record<string, string | undefined>;

describe('run.memoryMax (L1056) : la clé de cadence.yaml', () => {
  it('défaut prudent sans la clé (8G sur une machine de 16 Go ou plus) ; false l\'écarte ; une taille de systemd ou un pourcentage', () => {
    expect(lirePlafondMemoire(undefined, 'f', 32 * 2 ** 30)).toBe('8G');
    expect(lirePlafondMemoire({}, 'f', 32 * 2 ** 30)).toBe('8G');
    expect(lirePlafondMemoire(undefined, 'f')).toBe(plafondMemoireDefaut());
    expect(lirePlafondMemoire({ memoryMax: false }, 'f')).toBeNull();
    for (const v of ['512M', '12G', '1T', '1073741824', '50%', '100%']) expect(lirePlafondMemoire({ memoryMax: v }, 'f'), v).toBe(v);
  });

  it('une forme mal formée est refusée en nommant la clé', () => {
    for (const v of [true, 0, -1, 1.5, Number.NaN, 2 ** 60, '8 Go', '0', '-1G', '8g', '150%', '']) expect(() => lirePlafondMemoire({ memoryMax: v }, 'cadence.yaml'), String(v)).toThrow('cadence.yaml : run.memoryMax : une taille');
  });

  it('la validation de cadence.yaml (run.*) connaît la clé et refuse sa forme mal formée', () => {
    expect(lireRegeneration({ memoryMax: '4G' }, 'f')).toEqual([]);
    expect(() => lireRegeneration({ memoryMax: 'beaucoup' }, 'f')).toThrow('run.memoryMax');
  });

  it('lue dans le cadence.yaml du dépôt ; CADENCE_MEMORY_MAX la remplace (une taille, ou false)', () => {
    expect(plafondMemoireDuDepot(depot(), sansVariable)).toBe(plafondMemoireDefaut());
    expect(plafondMemoireDuDepot(depot('run:\n  memoryMax: 2G\n'), sansVariable)).toBe('2G');
    expect(plafondMemoireDuDepot(depot('run:\n  memoryMax: false\n'), sansVariable)).toBeNull();
    expect(plafondMemoireDuDepot(depot('run:\n  memoryMax: 2G\n'), { [VARIABLE_PLAFOND]: '1G' })).toBe('1G');
    expect(plafondMemoireDuDepot(depot('run:\n  memoryMax: 2G\n'), { [VARIABLE_PLAFOND]: 'false' })).toBeNull();
    expect(() => plafondMemoireDuDepot(depot(), { [VARIABLE_PLAFOND]: 'trop' })).toThrow(`${VARIABLE_PLAFOND} : run.memoryMax`);
    expect(() => plafondMemoireDuFichier(join(depot('run:\n  memoryMax: 8 Go\n'), 'cadence.yaml'), sansVariable)).toThrow('run.memoryMax');
  });

  it('pendant un run, une clé rendue illisible par la session garde le défaut (le run l\'a validée au lancement)', () => {
    expect(plafondDuRun(depot('run:\n  memoryMax: oups\n'), sansVariable)).toBe(plafondMemoireDefaut());
  });
});

describe('systemd de l\'utilisateur (L1056) : appliqué quand il est là, repli dit sinon', () => {
  it('macOS et un autre système : pas de systemd, sans rien lancer', () => {
    const lancer = () => { throw new Error('jamais lancé'); };
    expect(systemdUtilisateur({ plateforme: 'darwin', lancer })).toEqual(KO);
    expect(systemdUtilisateur({ plateforme: 'win32', lancer })).toEqual({ ok: false, raison: 'pas de systemd sur win32' });
  });

  it('Linux : un scope plafonné essayé ; systemd-run absent, ou sans bus utilisateur (WSL sans systemd, conteneur), la raison est dite', () => {
    const appels: string[][] = [];
    expect(systemdUtilisateur({ plateforme: 'linux', lancer: (c, a) => { appels.push([c, ...a]); return { status: 0 }; } })).toEqual(OK);
    expect(appels[0]).toEqual(['systemd-run', '--user', '--scope', '--quiet', '-p', 'MemoryMax=1G', '-p', 'MemorySwapMax=0', '-p', 'OOMPolicy=stop', 'true']);
    const absent = Object.assign(new Error('spawnSync systemd-run ENOENT'), { code: 'ENOENT' });
    expect(systemdUtilisateur({ plateforme: 'linux', lancer: () => ({ status: null, error: absent }) })).toEqual({ ok: false, raison: 'systemd-run introuvable' });
    expect(systemdUtilisateur({ plateforme: 'linux', lancer: () => ({ status: 1, stderr: 'Failed to connect to user scope bus via local transport\nautre' }) }))
      .toEqual({ ok: false, raison: 'systemd de l\'utilisateur indisponible pour MemoryMax=1G MemorySwapMax=0 OOMPolicy=stop (Failed to connect to user scope bus via local transport)' });
  });

  it('la commande sous le plafond : systemd-run devant, MemoryMax, sans swap ; la porte s\'arrête entière (stop), la session continue (continue)', () => {
    const p = sousPlafond('8G', 'porte', ['bash', '-c', 'npx vitest run'], { sonde: OK });
    expect(p.unite).toMatch(/^cadence-porte-\d+-\d+-\d+\.scope$/);
    expect(p.argv).toEqual(['systemd-run', '--user', '--scope', '--quiet', `--unit=${p.unite}`, '-p', 'MemoryMax=8G', '-p', 'MemorySwapMax=0', '-p', 'OOMPolicy=stop', '--', 'bash', '-c', 'npx vitest run']);
    const s = sousPlafond('8G', 'session', ['claude'], { sonde: OK });
    expect(s.argv).toContain('OOMPolicy=continue');
    expect(s.argv.slice(-2)).toEqual(['--', 'claude']);
    expect(s.unite).not.toBe(p.unite);
  });

  it('sans plafond (false) ou sans systemd : la commande telle quelle ; le repli porte sa raison et se dit en une ligne', () => {
    expect(sousPlafond(null, 'porte', ['bash', '-c', 'x'], { sonde: OK })).toEqual({ argv: ['bash', '-c', 'x'] });
    expect(sousPlafond('8G', 'porte', ['bash', '-c', 'x'], { sonde: KO })).toEqual({ argv: ['bash', '-c', 'x'], repli: KO.raison });
    expect(ligneRepli('cadence run 1', '8G', { sonde: OK })).toBeNull();
    expect(ligneRepli('cadence run 1', null, { sonde: KO })).toBeNull();
    expect(ligneRepli('cadence run 1', '8G', { sonde: KO })).toBe('cadence run 1 : plafond mémoire 8G NON appliqué — macOS n\'a ni systemd ni cgroups ; '
      + 'une commande qui s\'emballe peut prendre toute la mémoire de la machine (run.memoryMax, L1056)');
  });
});

describe('plafond atteint (L1056) : la porte le dit', () => {
  it('lu au résultat du scope : oom-kill seul compte ; une commande verte ou sans scope jamais', () => {
    const lus: string[] = [];
    const lire = (r: string) => (u: string) => { lus.push(u); return r; };
    expect(plafondAtteint('u.scope', { status: 137, signal: null }, lire('oom-kill'))).toBe(true);
    expect(plafondAtteint('u.scope', { status: 1, signal: null }, lire('success'))).toBe(false);
    expect(plafondAtteint('u.scope', { status: 1, signal: null }, lire('exit-code'))).toBe(false);
    expect(plafondAtteint('u.scope', { status: 0, signal: null }, lire('oom-kill'))).toBe(true); // revue r2 : un lanceur qui survit au worker tué sort en 0
    expect(plafondAtteint('u.scope', { status: 0, signal: null }, lire('success'))).toBe(false);
    expect(plafondAtteint(undefined, { status: 137, signal: null }, lire('oom-kill'))).toBe(false);
    expect(lus).toEqual(['u.scope', 'u.scope', 'u.scope', 'u.scope', 'u.scope']);
  });

  it('systemctl illisible : une fin par SIGKILL (signal ou code 137) compte comme le plafond', () => {
    expect(plafondAtteint('u.scope', { status: null, signal: 'SIGKILL' }, () => null)).toBe(true);
    expect(plafondAtteint('u.scope', { status: 137, signal: null }, () => null)).toBe(true);
    expect(plafondAtteint('u.scope', { status: 1, signal: null }, () => null)).toBe(false);
    expect(plafondAtteint('u.scope', { status: 0, signal: null }, () => null)).toBe(false);
  });

  it('les lignes disent « plafond mémoire atteint », le plafond, et que la machine reste debout', () => {
    expect(lignePlafondAtteint('« npx stryker run »', '8G')).toMatch(/^plafond mémoire atteint \(run\.memoryMax = 8G, L1056\) : « npx stryker run » tuée par le noyau .*la machine reste debout/);
    expect(ligneSessionTuee('8G')).toContain('plafond mémoire atteint probablement');
    expect(ligneSessionTuee('8G')).toContain('cadence run --reponse');
  });
});

describe('verify --gate sous le plafond (L1056)', () => {
  const avant = process.env[VARIABLE_PLAFOND];
  beforeEach(() => { delete process.env[VARIABLE_PLAFOND]; });
  afterEach(() => { process.env[VARIABLE_PLAFOND] = avant; });

  function projet(test: string, memoire = ''): { repo: string; sha: string } {
    const repo = gitRepo();
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: ${test}\n${memoire}verify:\n  inPlace: true\n`);
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 'porte'], { cwd: repo });
    return { repo, sha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim() };
  }

  it('run.memoryMax mal formé : verify --gate refuse avant de jouer la porte', async () => {
    const { repo, sha } = projet('exit 0', 'run:\n  memoryMax: 8 Go\n'), out: string[] = [], err: string[] = [];
    const code = await run(['verify', '--gate', '--sha', sha], { cwd: repo, env: process.env, now: () => new Date(), out: (l: string) => out.push(l), err: (l: string) => err.push(l) });
    expect(code).not.toBe(0);
    expect([...out, ...err].join('\n')).toContain('verify --gate : cadence.yaml : run.memoryMax');
  });

  it.skipIf(!systemdUtilisateur().ok)('dépassement réel à 64M : la commande est tuée, la porte est rouge et dit « plafond mémoire atteint »', async () => {
    const alloue = 'node -e "const a=[];for(;;)a.push(Buffer.alloc(1<<20,1))"';
    const { repo, sha } = projet(`'${alloue}'`), lignes: string[] = [];
    const code = await verifyGate({ repo, sha, config: readPorteConfig(join(repo, 'cadence.yaml')), memoryMax: '64M', out: (l) => lignes.push(l), cores: 4, load: 0 });
    expect(code).toBe(1);
    expect(lignes.join('\n')).toContain('verify --gate : plafond mémoire atteint (run.memoryMax = 64M, L1056)');
    expect(lignes.join('\n')).toContain('✗ tests');
  });

  it.skipIf(!systemdUtilisateur().ok)('sous le plafond, une porte verte reste verte', async () => {
    const { repo, sha } = projet('exit 0');
    expect(await verifyGate({ repo, sha, config: readPorteConfig(join(repo, 'cadence.yaml')), memoryMax: '64M', out: () => {}, cores: 4, load: 0 })).toBe(0);
  });
});
