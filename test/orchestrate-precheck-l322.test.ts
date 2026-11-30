import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AGENTS_DIR } from '../src/skills.js';

describe('L322 R3 — le local fiable, ou écarté vite', () => {

  it('R5 — le prompt de l\'agent precheck-reader ne demande pas de lire le plan : il le laisse au brief (sinon le local reçoit deux ordres contraires)', () => {
    const prompt = readFileSync(join(AGENTS_DIR, 'precheck-reader.md'), 'utf8');
    expect(prompt).not.toMatch(/read the lot in the plan/i);
    expect(prompt).toMatch(/brief tells you how to get the lot/);
  });
});
