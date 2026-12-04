import { describe, expect, it } from 'vitest';
import { tourStaleBranchLines, type TourRow } from '../src/lead/lead.js';
import type { KeptTree } from '../src/porte/worktree.js';

// L676 : le tour du lead marque ⚠ toute branche de lot non intégrée depuis plus de 48 h ; L855 : ces branches viennent des vagues d'avant le retrait, les gestes
// proposés sont ceux qui marchent sans cadence orchestrate (coupé) : cherry-pick, cadence run --lot, git worktree remove et git branch -D.
const NOW = Date.parse('2026-11-07T12:00:00Z');
const H = 3600_000;
const tree = (over: Partial<KeptTree>): KeptTree => ({ lot: 'maritime:B6', wave: '2026-11-01-0800', branch: 'cadence/2026-11-01-0800/maritime--B6', base: 'main', dir: '/x/B6', dirExists: true, created: NOW - 50 * H, unintegrated: 3, ...over });
const rows = (...worktrees: KeptTree[]): TourRow[] => [{ project: 'maritime', worktrees } as TourRow];
const withGestures = (branchGestures: TourRow['branchGestures'], ...worktrees: KeptTree[]): TourRow[] => [{ project: 'maritime', worktrees, branchGestures } as TourRow];

describe('lead tour — branche de lot non intégrée depuis plus de 48 h (L676)', () => {
  it('R2 — une branche à 3 commits non intégrés créée il y a 50 h : ⚠ avec le lot, l\'âge, les commits et les gestes (L855 : cherry-pick, cadence run, retrait par git)', () => {
    const t = tree({});
    const [line, ...rest] = tourStaleBranchLines(withGestures({ [t.branch]: { stale: null } }, t), NOW);
    expect(rest).toEqual([]);
    expect(line).toMatch(/^⚠ maritime · maritime:B6 · /);
    expect(line).toContain('2 j');
    expect(line).toContain('3 commit(s) non intégré(s)');
    expect(line).toBe('⚠ maritime · maritime:B6 · branche créée il y a 2 j, toujours non intégrée (3 commit(s) non intégré(s)) · branche d\'une vague d\'avant le retrait (L850) · reprendre ses commits : git cherry-pick main..cadence/2026-11-01-0800/maritime--B6 · ou relancer le lot : cadence run "<demande>" --lot B6 · puis la retirer : git worktree remove /x/B6 && git branch -D cadence/2026-11-01-0800/maritime--B6');
  });
  it('L855 — worktree disparu (dossier absent ou inconnu de git) : le retrait ne propose que git branch -D', () => {
    for (const t of [tree({ dirExists: false }), tree({ dir: null, dirExists: false })]) {
      const [line] = tourStaleBranchLines(withGestures({ [t.branch]: { stale: null } }, t), NOW);
      expect(line).toContain('· puis la retirer : git branch -D cadence/2026-11-01-0800/maritime--B6');
      expect(line).not.toContain('git worktree remove');
    }
  });
  it('R2 — le ⚠ ne dit pas « sans décision » : l\'âge compte depuis la création, que la reprise garde', () => {
    expect(tourStaleBranchLines(rows(tree({})), NOW)[0]).not.toContain('sans décision');
  });
  it('R2 — branche périmée : la péremption est dite à côté du cherry-pick, conflits à résoudre à la main (L855)', () => {
    const t = tree({});
    const [line] = tourStaleBranchLines(withGestures({ [t.branch]: { stale: 'main a 1617 commit(s) d\'avance et 0 conflit(s), plus de 100 commits d\'avance : branche périmée' } }, t), NOW);
    expect(line).toContain('reprendre ses commits : git cherry-pick main..cadence/2026-11-01-0800/maritime--B6 (main a 1617 commit(s) d\'avance et 0 conflit(s), plus de 100 commits d\'avance : branche périmée : conflits à résoudre à la main)');
    expect(line).not.toContain('orchestrate');
  });
  it('R2 — lot que la config git ne nomme pas (nom de branche à la place) : aucun geste sur un lot inexistant', () => {
    const t = tree({ lot: 'cadence/2026-11-01-0800/maritime--B6' });
    const [line] = tourStaleBranchLines(withGestures({ [t.branch]: { stale: null } }, t), NOW);
    expect(line).toContain('lot non identifié');
    expect(line).not.toContain('orchestrate');
    expect(line).not.toContain('reprendre');
  });
  it('R2 — 48 h pile ou moins : pas de ⚠ (« plus de 48 h »)', () => {
    expect(tourStaleBranchLines(rows(tree({ created: NOW - 48 * H }), tree({ created: NOW - 2 * H })), NOW)).toEqual([]);
  });
  it('R2 — aucun commit non intégré : pas de ⚠, même ancienne', () => {
    expect(tourStaleBranchLines(rows(tree({ unintegrated: 0, created: NOW - 400 * H })), NOW)).toEqual([]);
  });
  it('R2 — date de création inconnue (0) : pas de ⚠ sur une mesure absente', () => {
    expect(tourStaleBranchLines(rows(tree({ created: 0 })), NOW)).toEqual([]);
  });
  it('R2 — un projet sans worktree conservé, ou une liste vide : rien', () => {
    expect(tourStaleBranchLines([{ project: 'a' } as TourRow, ...rows()], NOW)).toEqual([]);
  });
  it('R2 — une ligne par branche vieille, les récentes sont passées', () => {
    const lines = tourStaleBranchLines(rows(tree({}), tree({ lot: 'maritime:DI1', branch: 'cadence/w/maritime--DI1', wave: 'w', created: NOW - 100 * H }), tree({ lot: 'maritime:L1', created: NOW - H })), NOW);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('maritime:DI1');
  });
});
