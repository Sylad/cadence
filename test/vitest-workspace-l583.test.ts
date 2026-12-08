import { describe, expect, it, vi } from 'vitest';
import { loadConfigFromFile } from 'vite';
import { join } from 'node:path';
import { existsSync, readdirSync } from 'node:fs';

type Projet = { test: Record<string, any> };

// L583 : deux projets vitest. « lourds » (probe-L539-bords, mise-en-service L195) mesurés par L579 : 2 à 3 s seuls, 12 à 13 s sous une charge
// moyenne de 127 ; joués après les autres dans un seul fork, ils ne se disputent plus la machine avec le reste de la suite.
const LOURDS = ['test/probe-L539-bords.test.ts', 'test/mise-en-service.test.ts'];
// L630 : la famille des tests de signal de verify et verify-gate les rejoint.
const SIGNAL = readdirSync(join(process.cwd(), 'test')).filter((f) => /^verify.*\.test\.ts$/.test(f)).concat('porte-deportee-creneau-l624.test.ts').map((f) => `test/${f}`);
// L769 : porte-mod (mod cadence-hud) les rejoint, plus de 5 s sous la charge d'une porte complète.
const MOD = ['test/porte-mod.test.ts'];
const TOUS = [...LOURDS, ...MOD, ...SIGNAL];

async function projets(): Promise<Projet[]> {
  return (await import('../vitest.config.js')).default.test!.projects as unknown as Projet[];
}
/** Les projets lus sous une part de machine donnée (CADENCE_TEST_WORKERS, L350 ; `undefined` : sans part) : la porte pose cette part (1 sur une
 * machine chargée), et le réglage propre des projets ne doit pas se lire à travers elle. */
async function projetsSous(part: string | undefined): Promise<Projet[]> {
  const avant = process.env.CADENCE_TEST_WORKERS;
  if (part === undefined) delete process.env.CADENCE_TEST_WORKERS; else process.env.CADENCE_TEST_WORKERS = part;
  try {
    vi.resetModules();
    return await projets();
  } finally {
    if (avant === undefined) delete process.env.CADENCE_TEST_WORKERS; else process.env.CADENCE_TEST_WORKERS = avant;
    vi.resetModules();
  }
}
const nom = (p: Projet) => p.test.name as string;

describe('L583 — les projets de vitest.config.ts (vitest.workspace.ts jusqu\'à vitest 3, L994) : deux projets, les lourds joués après les autres dans un seul fork', () => {
  it('R1 — le workspace a deux projets, « principal » et « lourds »', async () => {
    expect((await projets()).map(nom)).toEqual(['principal', 'lourds']);
  });

  it('R2 — « lourds » joue exactement probe-L539-bords, mise-en-service, porte-mod (L769) et la famille verify* (L630)', async () => {
    const lourds = (await projets()).find((p) => nom(p) === 'lourds')!;
    expect([...lourds.test.include].sort()).toEqual([...TOUS].sort());
    expect(SIGNAL).toHaveLength(13);
  });

  it('R3 — « lourds » tourne dans un seul fork, après les autres projets', async () => {
    const [principal, lourds] = await projetsSous(undefined); // sans la part de la session : la porte joue sous CADENCE_TEST_WORKERS=1
    // L994 (vitest 4) : maxWorkers 1 et isolate false remplacent poolOptions.forks.singleFork ; sequence.groupOrder joue « lourds » après « principal »
    expect(lourds.test.maxWorkers).toBe(1);
    expect(lourds.test.isolate).toBe(false);
    expect(lourds.test.pool).toBe('forks');
    expect(lourds.test.sequence.groupOrder).toBeGreaterThan(principal.test.sequence?.groupOrder ?? 0);
    expect(principal.test.maxWorkers).not.toBe(1);
    // sous une part de machine (L350), « principal » la reprend et « lourds » reste à un seul fork
    const [sous3, lourds3] = await projetsSous('3');
    expect([sous3.test.maxWorkers, lourds3.test.maxWorkers]).toEqual([3, 1]);
  });

  it('R3 bis — « principal » prend la part de machine de la session (L350), jamais un seul fork imposé ; « lourds » reste à 1 quelle que soit la part', async () => {
    // La porte joue la suite sous CADENCE_TEST_WORKERS (1 au rejeu des rouges, L842) : la règle se vérifie à part fixée, pas sous l'environnement du moment.
    for (const [part, attendu] of [[undefined, undefined], ['4', 4], ['1', 1], ['0', undefined], ['abc', undefined]] as const) {
      const [principal, lourds] = await projetsSous(part);
      expect(principal.test.maxWorkers, `CADENCE_TEST_WORKERS=${part}`).toBe(attendu);
      expect(lourds.test.maxWorkers, `CADENCE_TEST_WORKERS=${part}`).toBe(1);
    }
  });

  it('R4 — « principal » ne joue pas les lourds, et chaque test de la suite est joué par un projet et un seul', async () => {
    const [principal, lourds] = (await projets()) as Projet[];
    for (const f of TOUS) {
      expect(principal.test.exclude).toContain(f);
      expect(existsSync(join(process.cwd(), f))).toBe(true); // le fichier existe : un renommage ne vide pas « lourds » en silence
    }
    expect(principal.test.exclude).toEqual(expect.arrayContaining(['plugins/**', '**/node_modules/**']));
    expect(lourds.test.include.filter((f: string) => principal.test.exclude.includes(f))).toHaveLength(TOUS.length);
  });

  it('R5 — chaque projet reprend le réglage de vitest.config.ts (tsconfigRaw, délais, setup, workers) sans le globalSetup, porté une seule fois par la racine', async () => {
    const racine = (await loadConfigFromFile({ command: 'serve', mode: 'test' }, join(process.cwd(), 'vitest.config.ts')))!.config as any;
    expect(racine.test.globalSetup).toEqual(['test/global-setup.ts']);
    for (const p of (await projets()) as any[]) {
      expect(p.esbuild.tsconfigRaw).toBe('{}');
      expect(p.test.testTimeout).toBe(racine.test.testTimeout);
      expect(p.test.hookTimeout).toBe(racine.test.hookTimeout);
      expect(p.test.setupFiles).toEqual(racine.test.setupFiles);
      expect(p.test.globalSetup).toBeUndefined();
    }
  });
});
