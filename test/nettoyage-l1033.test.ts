import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkLinks } from '../scripts/check-links.mjs';

// L1033 (sous-lot b du nettoyage L1029, docs/etudes/nettoyage-L1029.md §3.2 b) : fichiers jetables et configuration périmée.
// Chaque retrait a sa preuve d'inutilité dans docs/etudes/nettoyage-L1029.md §6 ; ce test empêche leur retour.
const racine = join(import.meta.dirname, '..');
const suivis = (motif: string): string[] =>
  execFileSync('git', ['ls-files', '-z', '--', `:(glob)${motif}`], { cwd: racine, encoding: 'utf8' }).split('\0').filter(Boolean);

const JETABLES = ['v2/scripts/migrer-bancs-essai.sh', 'v2/scripts/micro-banc.mjs', 'v2/scripts/banc-parallele.sh', 'v2/scripts/banc-parallele-bilan.py'];

describe('L1033 — scripts de banc jetables retirés', () => {
  it.each(JETABLES)('%s n’est plus suivi', (f) => {
    expect(suivis(f)).toEqual([]);
  });

  it('les scripts de banc vivants restent (le retrait ne déborde pas)', () => {
    expect(suivis('v2/scripts/banc-mini-blue.sh')).toEqual(['v2/scripts/banc-mini-blue.sh']);
    expect(suivis('v2/scripts/banc-mini-blue-distant.sh')).toHaveLength(1);
  });
});

describe('L1033 — docs/superpowers rangé dans docs/etudes/superpowers', () => {
  it('plus aucun fichier sous docs/superpowers, les 16 sous docs/etudes/superpowers', () => {
    expect(suivis('docs/superpowers/**')).toEqual([]);
    expect(suivis('docs/etudes/superpowers/**')).toHaveLength(16);
  });

  it('aucune page vivante ni aucun test ne cite l’ancien chemin', () => {
    // Restent hors du compte : l'historique (CHANGELOG publié, plan et archive), la fixture d'un cadence.yaml d'avant la 3.0.0,
    // l'étude qui décrit l'état mesuré avant ce lot, et ce test.
    const r = spawnSync('git', ['grep', '-l', 'docs/superpowers', '--', '.', ':!CHANGELOG.md', ':!.cadence/**', ':!test/fixtures/**',
      ':!docs/etudes/nettoyage-L1029.md', ':!test/nettoyage-l1033.test.ts'], { cwd: racine, encoding: 'utf8' });
    expect(r.status, r.stderr).not.toBe(128); // git grep : 0 trouvé, 1 rien trouvé, 128 erreur
    expect(r.stdout.trim()).toBe('');
  });

  it('les liens relatifs des pages déplacées et des pages qui y renvoient mènent à un fichier existant', () => {
    const pages = [...suivis('docs/etudes/superpowers/**/*.md'), 'docs/ref.md', 'docs/spec.md', 'docs/mesures/etape-spec-2026-10-12.md',
      'docs/mesures/etape-spec-back-2026-10-16.md'];
    expect(pages.length).toBeGreaterThan(4);
    expect(checkLinks(racine, pages)).toEqual([]);
  });

  it('les pages qui citaient la conception la citent à son nouvel emplacement', () => {
    expect(readFileSync(join(racine, 'docs/ref.md'), 'utf8')).toContain('etudes/superpowers/specs/2026-10-23-ref-documents-de-reference-design.md');
    expect(readFileSync(join(racine, 'docs/spec.md'), 'utf8')).toContain('etudes/superpowers/specs/2026-10-10-etape-spec-design.md');
  });
});

describe('L1033 — migrate.keep de cadence.yaml sans motif périmé', () => {
  const keep = (parse(readFileSync(join(racine, 'cadence.yaml'), 'utf8')) as { migrate: { keep: string[] } }).migrate.keep;

  it('chaque chemin ou motif de migrate.keep désigne au moins un fichier suivi', () => {
    expect(keep.length).toBeGreaterThan(10);
    expect(keep.filter((m) => suivis(m).length === 0)).toEqual([]);
  });

  it('la mesure voit un motif qui ne désigne rien (garde du test ci-dessus)', () => {
    expect(suivis('docs/orchestrate.md')).toEqual([]);
    expect(suivis('docs/superpowers/**')).toEqual([]);
    expect(suivis('docs/etudes/**').length).toBeGreaterThan(0);
  });
});
