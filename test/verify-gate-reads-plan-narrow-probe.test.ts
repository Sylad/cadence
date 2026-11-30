// L854 : sonde des bords de l'ancien rejeu restreint (L566) — ni readsPlan: true ni un test détecté ne lancent testReplay.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupTempDirs } from './helpers.js';
import { porte, porteJouee, PLAN } from './gate-sans-reprise.js';

afterEach(cleanupTempDirs);

describe('L854 sonde — testReplay jamais lancé par verify --gate', () => {
  it('P1 — readsPlan: true, test détecté, deux commits de plan : porte entière', async () => {
    const r = await porte({ planCommits: 2, replay: true, gateYaml: '  gate:\n    readsPlan: true\n', files: { 'test/plan-page.test.ts': `readFileSync('${PLAN}')\n` } });
    expect(r.log).not.toContain('replay');
    porteJouee(r);
  });
  it('P2 — tests rouges sous un commit de plan avec testReplay déclaré : porte rouge (le rejeu ne la sauve pas)', async () => {
    const r = await porte({ planCommits: 1, replay: true, testsCode: 1 });
    expect(r.code).not.toBe(0);
    expect(r.log).toBe('build\ntests\n');
  });
});
