import { describe, expect, it } from 'vitest';
import { join } from 'node:path';

import { readOrchestrateConfig } from '../src/config.js';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// L328 — le précheck de cadence sur Sonnet, et le motif d'un refus à l'intégration qui nomme les tests rouges.
describe('L328 R1 — le précheck de cadence part sur Sonnet', () => {
  it('R1 — le cadence.yaml du projet active le précheck et ne le confie pas au modèle local', () => {
    const cfg = readOrchestrateConfig(join(ROOT, 'cadence.yaml'));
    expect(cfg.precheck).toBe(true);
    expect(cfg.precheckLocal).toBe(false);
  });
});
