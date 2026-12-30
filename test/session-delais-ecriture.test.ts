import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { realClaude } from '../src/session-claude/launch.js';
import { tempDir } from './helpers.js';

describe('L298 — délai des étapes d’écriture', () => {

  describe.concurrent('prolongation tant que la session commite', () => {
    const slow = (dir: string): string => {
      const bin = join(dir, 'fake-claude.sh');
      writeFileSync(bin, `#!/bin/sh\nsleep 60\n`, { mode: 0o755 });
      return bin;
    };

    it('R5 — à l’échéance, une session qui a commité reçoit du temps de plus et finit sans être coupée', async () => {
      const dir = tempDir();
      const bin = join(dir, 'fake.sh');
      writeFileSync(bin, `#!/bin/sh\nsleep 2.2\necho '{}'\n`, { mode: 0o755 });
      let asked = 0;
      const out = await realClaude(bin, process.env)([], { cwd: dir, env: {}, timeoutMs: 1_000, extend: { progressed: () => ++asked <= 2, ms: 1_000, max: 5 } });
      expect(out.timedOut).toBe(false);
      expect(out.code).toBe(0);
      expect(asked).toBe(2);
    }, 15_000);

    it('R6 — sans commit depuis la dernière échéance, la session est coupée', async () => {
      const dir = tempDir();
      const out = await realClaude(slow(dir), process.env)([], { cwd: dir, env: {}, timeoutMs: 1_000, extend: { progressed: () => false, ms: 1_000, max: 5 } });
      expect(out.timedOut).toBe(true);
    }, 15_000);

    it('R7 — la prolongation a un plafond : une session qui commite sans fin est coupée après `max` prolongations', async () => {
      const dir = tempDir();
      const t0 = performance.now(); // horloge monotone, celle des minuteries : l'horloge murale se recale sous la charge (WSL) et faisait lire 2,35 s pour 3 s de minuteries
      let asked = 0;
      const out = await realClaude(slow(dir), process.env)([], { cwd: dir, env: {}, timeoutMs: 1_000, extend: { progressed: () => (asked++, true), ms: 1_000, max: 2 } });
      expect(out.timedOut).toBe(true);
      expect(asked).toBe(2); // le plafond : deux échéances ont demandé une prolongation, la troisième coupe sans demander (L686 : compteur, pas une borne haute de durée)
      expect(performance.now() - t0).toBeGreaterThanOrEqual(2_900); // 1 s + 2 prolongations de 1 s : une borne basse ne dépend pas de la charge
    }, 15_000);
  });
});
