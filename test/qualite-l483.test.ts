import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('..', import.meta.url));

/** Les fichiers de src/ (hors ref/ et spec.ts) dont L483 a retiré « export » des symboles jamais importés. */
const FICHIERS = [
  'deliver/articles', 'plan/audit', 'plan/check', 'session/clean', 'config/config-set', 'config',
  'corrections/corrections', 'dates', 'deliver/deliver', 'plan/gantt', 'gate-record', 'git', 'lead/hud-context',
  'lead/lead', 'plan/link', 'migrate/migrate', 'news/news', 'perf/perf', 'plan/plan-commit', 'plan/plan',
  'lead/priority', 'proc', 'release/release', 'plan/resources', 'skills', 'plan/stale-notes', 'session/state',
  'verify/verify-gate', 'verify/verify',
].map((f) => `src/${f}.ts`);

describe('L483 — A1 : « export » retiré des symboles de src/ jamais importés', () => {
  // Sans ligne dans la base, le cliquet (probe-L485-bords.test.ts, et la commande build de la porte) refuse le premier export inutilisé de ces fichiers.
  it('A1 — le cliquet ne garde plus aucune ligne knip exports/types pour ces fichiers (il a baissé)', () => {
    const base = JSON.parse(readFileSync(`${REPO}qualite-baseline.json`, 'utf8')) as Record<string, number>;
    const gardees = Object.keys(base).filter((k) => FICHIERS.some((f) => k.startsWith(`knip|${f}|`)));
    expect(gardees).toEqual([]);
  });
});
