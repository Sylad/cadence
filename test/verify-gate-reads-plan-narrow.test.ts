// L854 : le rejeu restreint sous commit de plan (L566) est retiré ; testReplay déclaré ne remplace jamais la porte de verify --gate.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupTempDirs } from './helpers.js';
import { porte, porteJouee, PLAN } from './gate-sans-reprise.js';

afterEach(cleanupTempDirs);

describe('L854 — testReplay et readsPlan en liste : la porte entière, jamais le rejeu', () => {
  it('R1 — readsPlan liste + testReplay + vague verte dessous : build et tests joués, testReplay jamais lancé', async () => {
    const r = await porte({ planCommits: 1, replay: true, gateYaml: '  gate:\n    readsPlan: [test/plan-page.test.ts]\n', files: { 'test/plan-page.test.ts': `readFileSync('${PLAN}')\n` } });
    expect(r.code).toBe(0);
    expect(r.log).not.toContain('replay');
    porteJouee(r);
  });
});
