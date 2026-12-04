// L854 : sous des commits de plan seuls, verify --gate joue la porte entière (L444, L450 retirés). La clé orchestrate.gate.readsPlan reste lue et
// validée par cadence.yaml jusqu'à R6 (Q5) : ses cas de validation sont gardés ici.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { tempDir } from './helpers.js';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupTempDirs } from './helpers.js';
import { porte, porteJouee, PLAN } from './gate-sans-reprise.js';

afterEach(cleanupTempDirs);

describe('L854 — commits de plan seuls au-dessus du sha enregistré : porte jouée', () => {
  it('R1 — un commit de plan, sans readsPlan : la porte est jouée au sha demandé', async () => {
    const r = await porte({ planCommits: 1 });
    expect(r.code).toBe(0);
    expect(r.sha).not.toBe(r.recorded);
    porteJouee(r);
  });
  it('R2 — readsPlan: true : la porte est jouée, sans message readsPlan', async () => {
    porteJouee(await porte({ planCommits: 1, gateYaml: '  gate:\n    readsPlan: true\n' }));
  });
});

function project(gateYaml: string): string {
  const repo = tempDir();
  writeFileSync(join(repo, 'cadence.yaml'), `orchestrate:\n  test: echo tests\n${gateYaml}`);
  return repo;
}
const cfgOf = (repo: string) => readPorteConfig(join(repo, 'cadence.yaml'));

describe('orchestrate.gate.readsPlan : validation de cadence.yaml (L450, L566)', () => {
  it('valeurs refusées : liste vide, chemin absolu ou avec « .., texte, clé inconnue sous gate', () => {
    for (const v of ['[]', '[/abs/x.ts]', '[../x.ts]', '["  "]', '[1]', 'oui', '{}']) {
      const repo = project(`  gate:\n    readsPlan: ${v}\n`);
      expect(() => cfgOf(repo), v).toThrow(/gate\.readsPlan/);
      rmSync(repo, { recursive: true, force: true });
    }
    expect(() => cfgOf(project('  gate:\n    lit: true\n'))).toThrow(/gate/);
    expect(() => cfgOf(project('  gate: true\n'))).toThrow(/gate/);
  });
  it('readsPlan: false seul : config.gate non posé', () => {
    expect(cfgOf(project('  gate:\n    readsPlan: false\n')).gate).toBeUndefined();
  });
  it('readsPlan: true et une liste de chemins relatifs sont acceptés', () => {
    expect(cfgOf(project('  gate:\n    readsPlan: true\n')).gate?.readsPlan).toBe(true);
    expect(cfgOf(project('  gate:\n    readsPlan: [test/a.test.ts]\n')).gate?.readsPlan).toEqual(['test/a.test.ts']);
  });
});
