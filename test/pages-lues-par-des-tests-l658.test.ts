import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { pagesCited, readersOf, readersText, testsReading } from '../src/doc-readers.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L658 : le brief d'un lot qui nomme une page reçoit les tests qui la lisent, et la porte ciblée les joue quand le lot touche la page.

afterEach(cleanupTempDirs);
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});
const briefed: Array<() => void> = [];
afterEach(() => {
  for (const f of briefed.splice(0)) f();
});

/** Un dépôt avec deux pages et des tests qui les lisent (un imbriqué, un qui n'en lit aucune). */
function repo(): string {
  const root = tempDir();
  mkdirSync(join(root, 'docs'));
  mkdirSync(join(root, 'test/sub'), { recursive: true });
  writeFileSync(join(root, 'docs/cycle.md'), '# cycle\n');
  writeFileSync(join(root, 'docs/autre.md'), '# autre\n');
  writeFileSync(join(root, 'test/lit-cycle.test.ts'), "read('docs/cycle.md')\n");
  writeFileSync(join(root, 'test/sub/lit-cycle-aussi.test.ts'), "join('docs', 'cycle.md')\n");
  writeFileSync(join(root, 'test/rien.test.ts'), 'expect(1)\n');
  writeFileSync(join(root, 'test/cycle.md.helper.ts'), "'cycle.md'\n"); // pas un test
  return root;
}

describe('L658 — les tests qui lisent une page', () => {
  it('R1 — un test qui cite le nom de la page la lit, imbriqué compris ; un fichier qui n’est pas un test, non', () => {
    const root = repo();
    expect(testsReading(root, ['docs/cycle.md']).get('docs/cycle.md')?.sort()).toEqual(['test/lit-cycle.test.ts', 'test/sub/lit-cycle-aussi.test.ts']);
  });
  it('R1 — page sans lecteur, sans page, sans dossier test : rien', () => {
    const root = repo();
    expect(readersOf(root, ['docs/autre.md'])).toEqual([]);
    expect(readersOf(root, [])).toEqual([]);
    expect(readersOf(tempDir(), ['docs/cycle.md'])).toEqual([]);
  });
  it('R2 — les pages citées par le texte du lot : existantes seulement, nom seul résolu sous docs/, sans doublon', () => {
    const root = repo();
    expect(pagesCited(root, 'vider docs/cycle.md puis cycle.md et ./docs/autre.md ; absente.md')).toEqual(['docs/cycle.md', 'docs/autre.md']);
    expect(pagesCited(root, 'aucune page')).toEqual([]);
  });
  it('R2 — la consigne liste page et tests ; vide quand aucune page citée n’a de lecteur', () => {
    const root = repo();
    expect(readersText(root, 'déplacer une section de docs/cycle.md')).toContain('- `docs/cycle.md`: `test/lit-cycle.test.ts`, `test/sub/lit-cycle-aussi.test.ts`');
    expect(readersText(root, 'docs/autre.md')).toBe('');
  });
});
