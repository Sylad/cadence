import { describe, expect, it } from 'vitest';

import { measure } from '../src/corrections/corrections.js';

describe('L522 R10 — la mesure lit la ligne sans-constat, classification inchangée', () => {
  it('R10 — cadence corrections --json compte toujours une passe sans constat dans sans-constat (classification inchangée)', () => {
    const data = { lots: [{ project: 'p', lot: 'L1', visible: false, fixes: 1 }], passes: [{ key: 'w/p--L1/2', project: 'p', lot: 'L1', visible: false, findings: [], commits: [] }] };
    const m = measure(data, new Map());
    expect(m.byCause['sans-constat']).toBe(1);
  });
});
