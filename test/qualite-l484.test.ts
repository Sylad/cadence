import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('..', import.meta.url));

const FICHIERS = [
  'ref/add', 'ref/analyse', 'ref/corpus-render', 'ref/coverage', 'ref/diff', 'ref/evaluate', 'ref/figures', 'ref/measure',
  'ref/pdf', 'ref/regard', 'ref/session', 'ref/store', 'ref/tools',
].map((f) => `src/${f}.ts`).concat([
  'accept-helpers', 'fake-app', 'session-harness', 'worktree-harness', 'path-hygiene', 'ref-fixture', 'spec-helpers', 'tmp-hygiene',
].map((f) => `test/${f}.ts`));

describe('L484 — A2 : « export » retiré des symboles de src/ref/ et test/ jamais importés', () => {
  it('A2 — le type mort Exclusion n’est plus déclaré', () => {
    expect(readFileSync(`${REPO}src/ref/coverage.ts`, 'utf8')).not.toMatch(/\bExclusion\b/);
  });

  // Sans ligne dans la base, le cliquet (probe-L485-bords.test.ts, et la commande build de la porte) refuse le premier export inutilisé de ces fichiers.
  it('A2 — le cliquet ne garde plus aucune ligne knip exports/types pour ces fichiers (il a baissé)', () => {
    const base = JSON.parse(readFileSync(`${REPO}qualite-baseline.json`, 'utf8')) as Record<string, number>;
    const gardees = Object.keys(base).filter((k) => FICHIERS.some((f) => k.startsWith(`knip|${f}|`)));
    expect(gardees).toEqual([]);
  });
});
