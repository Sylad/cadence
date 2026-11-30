import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './helpers.js';

// L632 (issue #42) : un lot dont l'objectif n'a pas pu être vérifié ne ressort pas « prêt » en silence.

const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

const lire = (f: string) => readFileSync(join(import.meta.dirname, '..', f), 'utf8');

describe('L632 — documentation', () => {
  it('README / docs et CHANGELOG décrivent l\'alerte, la mention et la ligne des briefs', () => {
    const docs = lire('docs/orchestrate-cycle.md');
    expect(docs).toContain('objectif non vérifié');
    expect(docs).toContain('sans accès cluster');
    expect(lire('CHANGELOG.md')).toContain('L632');
  });
});
