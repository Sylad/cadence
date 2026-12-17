// L1213 : les workers d'une porte locale sous un quota CPU. Vu le 17-12 sur dark-blue : run borné à 6 CPU par un scope systemd (cpu.max 600000 100000),
// load average de toute la machine 11,5 (24 cœurs, prod comprise) comparée aux 6 CPU → « 0 cœur libre », le plancher (1 worker), portes au-delà de 30 min
// sur une machine aux deux tiers libre. Les cœurs libres sont désormais min(cœurs du run, cœurs de la machine − charge).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { envRejeu } from '../scripts/rejeu-rouges.mjs';
import { lireMachine, quotaCgroup, workersDeLaMachine, workersSelonCharge } from '../scripts/workers-charge.mjs';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { verifyGate } from '../src/verify/verify-gate.js';
import { gitRepo } from './helpers.js';

const w = (coeurs: number, charge: number, coeursMachine?: number, env: Record<string, string | undefined> = {}) =>
  workersSelonCharge({ env, coeurs, charge, coeursMachine });

describe('L1213 — critère 1 : 6 CPU de quota, 24 cœurs, charge 11,5 → la part pleine', () => {
  it('3 workers (6 ÷ 2 sessions), pas le plancher', () => {
    expect(w(6, 11.5, 24)).toMatchObject({ workers: 3, part: 3 });
    expect(w(6, 11.5, 24).raison).toContain('la part pleine, 6 cœurs ÷ 2 sessions');
    expect(w(6, 11.5)).toMatchObject({ workers: 1 }); // le calcul d'avant, sans les cœurs de la machine : le plancher du 17-12
  });

  it('la machine a encore de quoi : les cœurs libres sont bornés par ceux du run, jamais plus que la part pleine', () => {
    expect(w(6, 0, 24).workers).toBe(3);
    expect(w(6, 0, 24, { CADENCE_MAX_SESSIONS: '1' }).workers).toBe(6); // min(6, 24) = 6, pas 24
    expect(w(6, 15, 24, { CADENCE_MAX_SESSIONS: '1' }).workers).toBe(6); // 9 libres sur la machine, 6 au run
  });
});

describe('L1213 — critère 2 : 6 CPU, 24 cœurs, charge 23 → le plancher', () => {
  it('1 cœur libre sur la machine : le plancher (un quart de 3, arrondi vers le haut)', () => {
    expect(w(6, 23, 24)).toMatchObject({ workers: 1, part: 3 });
    expect(w(6, 23, 24).raison).toContain('1 cœur(s) libre(s) : le plancher');
    expect(w(6, 40, 24).workers).toBe(1); // au-delà des cœurs de la machine : 0 libre, le plancher
  });

  it('entre les deux, les cœurs libres de la machine, sous la part pleine', () => {
    const x = w(6, 22, 24, { CADENCE_MAX_SESSIONS: '1' }); // part 6, plancher 2, 2 libres → plancher ; 21 → 3 libres
    expect(x.workers).toBe(2);
    expect(w(6, 21, 24, { CADENCE_MAX_SESSIONS: '1' })).toMatchObject({ workers: 3, part: 6 });
    expect(w(6, 21, 24, { CADENCE_MAX_SESSIONS: '1' }).raison).toContain(': les 3 cœurs libres, sous la part pleine (6 = 6 ÷ 1 sessions)');
  });

  it('le réglage de l\'humain l\'emporte toujours', () => {
    expect(w(6, 23, 24, { CADENCE_TEST_WORKERS: '5' }).workers).toBe(5);
  });
});

describe('L1213 — critère 3 : machine sans quota, comportement inchangé', () => {
  it('cœurs de la machine absents, égaux ou moins que ceux du run : le même résultat, raison comprise, que sans eux', () => {
    for (const coeurs of [1, 2, 6, 12, 24, 32]) {
      for (const charge of [0, 0.4, 3, 11.5, 20, 23, 40, 79, Number.NaN, -1]) {
        for (const sessions of ['1', '2', '4']) {
          const env = { CADENCE_MAX_SESSIONS: sessions };
          const avant = w(coeurs, charge, undefined, env);
          for (const m of [coeurs, coeurs - 1, 0, Number.NaN, Number.POSITIVE_INFINITY, coeurs + 0.5]) expect(w(coeurs, charge, m, env), `${coeurs}/${charge}/${m}`).toEqual(avant);
        }
      }
    }
  });

  it('cœurs du run illisibles : les cœurs de la machine ne font pas croire à un quota (1 cœur, comme avant)', () => {
    expect(w(Number.NaN, 0, 24)).toEqual(w(Number.NaN, 0));
    expect(w(0, 30, 24)).toEqual(w(0, 30));
  });

  it('lue sur la machine sans quota ni affinité : cœurs du run = cœurs de la machine, le calcul d\'avant', () => {
    expect(lireMachine({ dispo: 20, quota: null, tous: 20, charge: 4 })).toEqual({ coeurs: 20, coeursMachine: 20, charge: 4 });
    expect(workersDeLaMachine({}, lireMachine({ dispo: 20, quota: null, tous: 20, charge: 4 }))).toEqual(w(20, 4));
    expect(workersDeLaMachine({}, { coeurs: 32, charge: 79 })).toEqual(w(32, 79)); // appelant d'avant, sans coeursMachine
    expect(envRejeu({}, 32, 79).CADENCE_TEST_WORKERS).toBe('4');
  });
});

describe('L1213 — critère 4 : la raison imprimée nomme les deux nombres de cœurs', () => {
  it('sous un quota : les 24 cœurs de la machine et les 6 du run', () => {
    for (const charge of [11.5, 21, 23]) {
      const r = w(6, charge, 24).raison;
      expect(r).toContain('sur les 24 cœurs de la machine');
      expect(r).toContain('6 cœurs pour ce run (quota cgroup ou affinité)');
    }
    expect(w(6, 11.5, 24).raison).toBe('charge 11,5 sur les 24 cœurs de la machine, 6 cœurs pour ce run (quota cgroup ou affinité) : la part pleine, 6 cœurs ÷ 2 sessions');
  });

  it('sans quota : un seul nombre, la ligne d\'avant', () => {
    expect(w(32, 6, 32).raison).toBe('charge 6 sur 32 cœurs : la part pleine, 32 cœurs ÷ 2 sessions');
  });
});

describe('L1213 — critère 5 : la lecture des cœurs (cgroup v2, affinité)', () => {
  const fs = (fichiers: Record<string, string>) => (p: string): string => {
    if (!(p in fichiers)) throw new Error(`ENOENT ${p}`);
    return fichiers[p]!;
  };
  const SCOPE = '/user.slice/user-1000.slice/user@1000.service/app.slice/run.scope';
  const proc = { '/proc/self/cgroup': `0::${SCOPE}\n` };
  const R = '/sys/fs/cgroup';

  it('le scope du 17-12 (cpu.max 600000 100000) : 6 cœurs', () => {
    expect(quotaCgroup(fs({ ...proc, [`${R}${SCOPE}/cpu.max`]: '600000 100000\n', [`${R}/user.slice/cpu.max`]: 'max 100000\n' }), R)).toBe(6);
  });

  it('le quota le plus serré du cgroup et de ses ancêtres', () => {
    expect(quotaCgroup(fs({ ...proc, [`${R}${SCOPE}/cpu.max`]: 'max 100000', [`${R}/user.slice/cpu.max`]: '400000 100000' }), R)).toBe(4);
    expect(quotaCgroup(fs({ ...proc, [`${R}${SCOPE}/cpu.max`]: '600000 100000', [`${R}/user.slice/cpu.max`]: '1200000 100000' }), R)).toBe(6);
  });

  it('quota fractionnaire : arrondi vers le bas, 1 au moins', () => {
    expect(quotaCgroup(fs({ ...proc, [`${R}${SCOPE}/cpu.max`]: '250000 100000' }), R)).toBe(2);
    expect(quotaCgroup(fs({ ...proc, [`${R}${SCOPE}/cpu.max`]: '50000 100000' }), R)).toBe(1);
  });

  it('sans quota, sans cgroup v2 ou illisible : null', () => {
    expect(quotaCgroup(fs({ ...proc, [`${R}${SCOPE}/cpu.max`]: 'max 100000' }), R)).toBeNull();
    expect(quotaCgroup(fs({ '/proc/self/cgroup': '12:cpu,cpuacct:/user.slice\n' }), R)).toBeNull(); // cgroup v1 seul
    expect(quotaCgroup(fs({}), R)).toBeNull();
    expect(quotaCgroup(fs({ ...proc, [`${R}${SCOPE}/cpu.max`]: 'n\'importe quoi' }), R)).toBeNull();
    expect(quotaCgroup(fs({ ...proc, [`${R}${SCOPE}/cpu.max`]: '0 100000' }), R)).toBeNull();
  });

  it('lue sur la machine : quota ou affinité ramènent les cœurs du run, la machine garde les siens', () => {
    expect(lireMachine({ dispo: 24, quota: 6, tous: 24, charge: 11.5 })).toEqual({ coeurs: 6, coeursMachine: 24, charge: 11.5 });
    expect(lireMachine({ dispo: 6, quota: null, tous: 24, charge: 1 })).toEqual({ coeurs: 6, coeursMachine: 24, charge: 1 }); // affinité (taskset)
    expect(lireMachine({ dispo: 4, quota: 6, tous: 24, charge: 1 }).coeurs).toBe(4); // le plus petit des deux
    expect(lireMachine({ dispo: 8, quota: null, tous: 0, charge: 1 }).coeursMachine).toBe(8); // cpus() vide : jamais moins que le run
    expect(workersDeLaMachine({}, lireMachine({ dispo: 24, quota: 6, tous: 24, charge: 11.5 })).workers).toBe(3);
  });

  it('le rejeu seul des rouges suit le même calcul', () => {
    expect(envRejeu({}, 6, 11.5, 24).CADENCE_TEST_WORKERS).toBe('3');
    expect(envRejeu({}, 6, 23, 24).CADENCE_TEST_WORKERS).toBe('1');
  });

  it('lue pour de vrai : des nombres utilisables', () => {
    const l = lireMachine();
    expect(l.coeurs).toBeGreaterThanOrEqual(1);
    expect(l.coeursMachine).toBeGreaterThanOrEqual(l.coeurs);
  });
});

describe('L1213 — verify --gate dit et passe les workers sous un quota', () => {
  function projet(): { repo: string; sha: string } {
    const repo = gitRepo();
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: echo workers=$CADENCE_TEST_WORKERS\nverify:\n  inPlace: true\n');
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 'porte'], { cwd: repo });
    return { repo, sha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim() };
  }
  const env = (): Record<string, string | undefined> => {
    const e = { ...process.env };
    delete e.CADENCE_TEST_WORKERS;
    delete e.CADENCE_MAX_SESSIONS;
    return e;
  };

  it('6 cœurs de run, 24 de machine, charge 11,5 : CADENCE_TEST_WORKERS=3, la ligne nomme les deux', async () => {
    const { repo, sha } = projet(), lignes: string[] = [];
    const code = await verifyGate({ repo, sha, config: readPorteConfig(join(repo, 'cadence.yaml')), env: env(), out: (l) => lignes.push(l), cores: 6, machineCores: 24, load: 11.5 });
    expect(code).toBe(0);
    const tout = lignes.join('\n');
    expect(tout).toContain('CADENCE_TEST_WORKERS=3 — charge 11,5 sur les 24 cœurs de la machine, 6 cœurs pour ce run');
  });

  it('cores posé seul (sans machineCores) : aucun quota supposé, le calcul d\'avant', async () => {
    const { repo, sha } = projet(), lignes: string[] = [];
    await verifyGate({ repo, sha, config: readPorteConfig(join(repo, 'cadence.yaml')), env: env(), out: (l) => lignes.push(l), cores: 6, load: 11.5 });
    expect(lignes.join('\n')).toContain('CADENCE_TEST_WORKERS=1 — charge 11,5 sur 6 cœurs, 0 cœur(s) libre(s)');
  });
});
