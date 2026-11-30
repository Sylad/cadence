import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { legacyLotSlug } from '../src/orchestrate/worktree.js';
import { tempDir } from './helpers.js';

// L581 (issue #38) — la branche gardée d'un lot sous l'ancien nom du projet (`<repo>--<lot>`) est retrouvée sous le nom actuel (`<org>__<repo>--<lot>`).
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

describe('R1 — la forme ancienne du nom de branche est celle du projet sans son organisation', () => {
  it('R1 — « org/repo » : l\'ancienne forme est « repo--lot » ; un id de lot avec « / » devient « __ » comme dans la forme actuelle', () => {
    expect(legacyLotSlug('org/repo', 'L1')).toBe('repo--L1');
    expect(legacyLotSlug('org/repo', 'Q4/accueil-4')).toBe('repo--Q4__accueil-4');
    expect(legacyLotSlug('a/b/c', 'L1')).toBe('c--L1');
  });
  it('R1 — projet sans « / » (ou « . » de la racine) : pas d\'ancienne forme distincte', () => {
    expect(legacyLotSlug('a', 'L1')).toBeNull();
    expect(legacyLotSlug('.', 'L1')).toBeNull();
  });
});
