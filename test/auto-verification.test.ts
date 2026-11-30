import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const TITRE = 'Auto-verification once the tests are green';

describe('auto-vérification en fin de session (L236)', () => {

  it('R9 — le README et le CHANGELOG disent que fix ne relit que ses commits de correction', () => {
    const readme = read('../docs/overview.md').split('\n').find((l) => l.includes('**auto-verification**'))!;
    expect(readme).toContain('of its fix commits, in `fix`');
    const log = read('../CHANGELOG.md').split('\n').find((l) => /^- Auto-verification at the end/.test(l))!;
    expect(log).toContain('of its fix commits, in `fix`');
  });
});
