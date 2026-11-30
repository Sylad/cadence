import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');

describe("un fichier de sonde indexé et non commité est retiré de l'index et supprimé (L614, issue #39)", () => {

  it("R4 — la documentation décrit le fichier indexé retiré et ses cas rouges repris en constats", () => {
    expect(readFileSync(join(root, 'docs/orchestrate-gate.md'), 'utf8')).toContain('issue #39');
    expect(readFileSync(join(root, 'CHANGELOG.md'), 'utf8')).toContain('#39');
  });
});
