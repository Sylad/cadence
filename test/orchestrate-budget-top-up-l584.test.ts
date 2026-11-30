import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { readOrchestrateConfig } from '../src/config.js';
import { tempDir } from './helpers.js';

describe("budget de lot : prélèvement à la dernière passe (L584)", () => {

  it("R10 — orchestrate.budgetTopUp : 300000 par défaut, un entier ≥ 0, refusé sinon", () => {
    const read = (yaml: string) => {
      const f = join(tempDir(), 'cadence.yaml');
      writeFileSync(f, yaml);
      return readOrchestrateConfig(f);
    };
    expect(readOrchestrateConfig('/nope').budgetTopUp).toBe(300_000);
    expect(read('orchestrate:\n  budgetTopUp: 120000\n').budgetTopUp).toBe(120_000);
    expect(read('orchestrate:\n  budgetTopUp: 0\n').budgetTopUp).toBe(0);
    for (const bad of ['-1', '1.5', '"300k"', 'true']) expect(() => read(`orchestrate:\n  budgetTopUp: ${bad}\n`), bad).toThrow(/budgetTopUp/);
  });
});
