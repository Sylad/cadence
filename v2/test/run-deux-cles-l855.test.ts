// Revue L855 r1 (M1) : porte: et orchestrate: ensemble dans le cadence.yaml du run. Avant, porte: l'emportait et la porte du run perdait en silence le test
// et le build d'orchestrate: ; elle refuse maintenant, comme verify --gate (scripts/cle-porte.mjs, REFUS_DEUX_CLES) : rien n'est joué, aucun verdict.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REFUS_ANCIENNE_CLE } from '../../scripts/cle-porte.mjs';
import { verdictPour } from '../../scripts/verdicts-porte.mjs';
import { executerRun } from '../src/run/run.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';

describe('cadence run : porte: et orchestrate: ensemble (revue L855 r1, M1)', () => {
  it('le cas du rapport (porte: { prodAccess } posé à côté d\'orchestrate: { test, build }) : sans-porte, la raison dite, aucun verdict', () => {
    const repo = depot();
    writeFileSync(join(repo, 'cadence.yaml'), 'orchestrate:\n  test: test -f fait.txt\n  build: "true"\nporte:\n  prodAccess: true\n');
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'deux clés');
    const { out } = io();
    const e = executerRun({ repo, demande: 'Fais-le', lot: 'L9', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('sans-porte');
    expect(e.detail).toContain('cadence.yaml du run : porte: et orchestrate: (son ancien nom, plus lu depuis 3.1.0) sont là toutes deux : la porte est refusée');
    expect(e.detail).toContain('fusionner à la main sous porte:, puis retirer orchestrate:');
    expect(verdictPour(repo, git(e.worktree, 'rev-parse', 'HEAD'))).toBeNull();
  });

  it('orchestrate: seule (plus lue depuis 3.1.0, L1040) : sans-porte, la raison et cadence migrate dits, aucun verdict ; jamais une porte jouée sans test ni build', () => {
    const repo = depot();
    writeFileSync(join(repo, 'cadence.yaml'), 'orchestrate:\n  test: test -f absent.txt\n  build: "true"\n');
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'ancien nom');
    const { out } = io();
    const e = executerRun({ repo, demande: 'Fais-le', lot: 'L9', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('sans-porte');
    expect(e.detail).toContain(`cadence.yaml du run : ${REFUS_ANCIENNE_CLE}`);
    expect(verdictPour(repo, git(e.worktree, 'rev-parse', 'HEAD'))).toBeNull();
  });
});
