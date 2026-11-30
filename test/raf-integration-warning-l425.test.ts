import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// L425 — raf add / note / done prévenaient quand une intégration du dépôt était en cours ; L853 (retrait des vagues R4) : plus personne ne pose
// le verrou d'intégration, l'avertissement est retiré avec ses cas (add, note, done, sans intégration, porteur mort, worktree). Reste la doc,
// qui décrit encore la tolérance de L673 jusqu'à sa réécriture (R7) : ce test la garde telle qu'elle est.

describe('L425, L673 — la doc de l\'intégration (retirée en R7)', () => {
  it('L673 — docs/raf.md et agents/livreur.md disent la tolérance : la doc ne demande plus au lead de committer tout de suite, le livreur sait pourquoi il commite quand même', () => {
    const raf = readFileSync(join(import.meta.dirname, '..', 'docs', 'raf.md'), 'utf8');
    expect(raf).toContain('leave the plan uncommitted until the integration ends');
    expect(raf).not.toMatch(/Commit the plan right away/);
    const livreur = readFileSync(join(import.meta.dirname, '..', 'agents', 'livreur.md'), 'utf8');
    expect(livreur).toContain('since L673 the integration tolerates the modified plan');
  });
});
