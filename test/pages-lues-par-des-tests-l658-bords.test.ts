import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { readersOf, readersText } from '../src/doc-readers.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L658 — bords : la liste des tests d'une page ne contient que ceux qui la lisent, et une page supprimée par le lot compte comme touchée.

afterEach(cleanupTempDirs);

describe('L658 bords — page lue', () => {
  it('R1 — le nom d’une autre page qui finit par le même nom (orchestrate-spec.md) ne fait pas de ce test un lecteur de spec.md', () => {
    const root = tempDir();
    mkdirSync(join(root, 'docs'));
    mkdirSync(join(root, 'test'));
    writeFileSync(join(root, 'docs/spec.md'), '# spec\n');
    writeFileSync(join(root, 'docs/orchestrate-spec.md'), '# os\n');
    writeFileSync(join(root, 'test/lit-autre.test.ts'), "read('docs/orchestrate-spec.md')\n");
    expect(readersOf(root, ['docs/spec.md'])).toEqual([]);
    expect(readersText(root, 'vider docs/spec.md')).toBe('');
    expect(readersOf(root, ['docs/orchestrate-spec.md'])).toEqual(['test/lit-autre.test.ts']);
  });
});
