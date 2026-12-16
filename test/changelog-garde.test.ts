import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { changelogSectionOf, entreeDuLot, lignesFragmentSansRepli, readsUnreleasedOnly, repoChangelog } from './changelog-section.js';
import { tempDir } from './helpers.js';

const dir = import.meta.dirname;
const root = join(dir, '..');

const LOG = '# Changelog\n\n## [Unreleased]\n\n## [1.2.3] - 2026-10-27\n\n### Added\n\n- une chose (L9)\n\n## [1.2.2] - 2026-10-20\n\n- autre (L8)\n';

describe('lecture du CHANGELOG par les tests (L380)', () => {
  it('R1 — changelogSectionOf rend la section qui porte l\'entrée : [Unreleased] avant le commit de version, la version publiée après', () => {
    const avant = '## [Unreleased]\n\n- une chose (L9)\n\n## [1.2.2] - x\n\n- autre (L8)\n';
    expect(changelogSectionOf(avant, '(L9')).toMatch(/^## \[Unreleased\]/);
    expect(changelogSectionOf(LOG, '(L9')).toMatch(/^## \[1\.2\.3\]/);
    expect(changelogSectionOf(LOG, /\(L8\)/)).toMatch(/^## \[1\.2\.2\]/);
    expect(changelogSectionOf(LOG, '(L7')).toBe('');
  });

  it('R1b — un identifiant de lot se cite seul : `probe-L513` ou `L5130` dans une section plus récente ne la fait pas passer pour celle de L513 (L1106, 3.1.0 du 08-12)', () => {
    const log = '## [Unreleased]\n\n## [3.1.0] - x\n\n- the probe-L513 stays green (L1000).\n- another (L5130).\n\n## [1.4.0] - y\n\n- the lot itself (L513).\n';
    expect(changelogSectionOf(log, 'L513')).toMatch(/^## \[1\.4\.0\]/);
    expect(changelogSectionOf(log, 'L1000')).toMatch(/^## \[3\.1\.0\]/);
    // un marqueur qui n'est pas un identifiant de lot garde la recherche par sous-chaîne
    expect(changelogSectionOf(log, 'probe-L513')).toMatch(/^## \[3\.1\.0\]/);
  });

  it('R2 — la section rendue ne déborde pas sur la suivante', () => {
    expect(changelogSectionOf(LOG, '(L9')).not.toContain('(L8)');
  });

  it('R3 — le détecteur refuse un test qui lit le vrai CHANGELOG.md dans [Unreleased] seul, et laisse passer les autres', () => {
    const mauvais = "const non = read('CHANGELOG.md').split(/\\n(?=## \\[)/).find((s) => s.startsWith('## [Unreleased]')) ?? '';";
    expect(readsUnreleasedOnly(mauvais)).toBe(true);
    expect(readsUnreleasedOnly("readFileSync(join(root, 'CHANGELOG.md'), 'utf8')\n'## [Unreleased]'")).toBe(false);
    expect(readsUnreleasedOnly("changelogSectionOf(read('CHANGELOG.md'), 'L1')")).toBe(false);
    expect(readsUnreleasedOnly("// [Unreleased] cité en commentaire\nread('CHANGELOG.md')")).toBe(false);
    expect(readsUnreleasedOnly("const log = '## [Unreleased]\\n- x'; read(dir, 'CHANGELOG.md')")).toBe(false);
  });

  it('R6 — le détecteur refuse aussi la lecture par split(\'## [Unreleased]\') (L427 : R19 de L426 passait entre les mailles)', () => {
    const mauvais = "const unreleased = read('CHANGELOG.md').split('## [Unreleased]')[1]!.split('\\n## [')[0]!;";
    expect(readsUnreleasedOnly(mauvais)).toBe(true);
    expect(readsUnreleasedOnly("changelogSectionOf(read('CHANGELOG.md'), 'L426')")).toBe(false);
  });

  it('R4 — aucun test du dépôt ne cherche l\'entrée d\'un lot dans [Unreleased] seul hors de l\'utilitaire partagé', () => {
    const fautifs = readdirSync(dir)
      .filter((f) => f.endsWith('.test.ts') && f !== 'changelog-garde.test.ts')
      .filter((f) => readsUnreleasedOnly(readFileSync(join(dir, f), 'utf8')));
    expect(fautifs, 'utiliser changelogSectionOf (test/changelog-section.ts)').toEqual([]);
  });

  it('R5 — R10 de avec-vos-outils lit la section qui porte L363 : le vrai CHANGELOG la trouve', () => {
    expect(changelogSectionOf(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), 'L363')).not.toBe('');
  });

  // L778, correctif de publication : `cadence release` assemble changelog.d/<lot>.md dans CHANGELOG.md et le retire ; un test qui lisait le fragment
  // tombait en ENOENT dans le clone du commit de version (2.0.16 refusée le 18-11).
  describe('entreeDuLot — l\'entrée d\'un lot sous ses deux formes (L778)', () => {
    const ENTREE = '- `cadence sondes <url>`: interaction probes (L778, D-14).\n  Windows are closed by default.';
    const depot = (): string => {
      const d = tempDir();
      writeFileSync(join(d, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n\n## [1.2.2] - 2026-10-20\n\n### Fixed\n\n- autre (L8).\n');
      mkdirSync(join(d, 'changelog.d'));
      writeFileSync(join(d, 'changelog.d', 'L778.md'), `### Added\n\n${ENTREE}\n\n### Fixed\n\n- une suite de revue (L778).\n`);
      writeFileSync(join(d, 'changelog.d', 'L777.md'), '### Added\n\n- every popup is guarded (L777).\n');
      return d;
    };
    /** Ce que fait le commit de version : fragments assemblés, [Unreleased] renommée (une vide au-dessus), fragments retirés. */
    const publier = (d: string): void => {
      writeFileSync(join(d, 'CHANGELOG.md'), repoChangelog(d).replace('## [Unreleased]\n', '## [Unreleased]\n\n## [1.2.3] - 2026-11-18\n'));
      for (const f of ['L778.md', 'L777.md']) rmSync(join(d, 'changelog.d', f));
    };

    it('R7 — avant la publication : le fragment du lot, tel quel', () => {
      const d = depot();
      expect(entreeDuLot(d, 'L778')).toBe(readFileSync(join(d, 'changelog.d', 'L778.md'), 'utf8'));
    });

    it('R8 — après le commit de version (fragment retiré) : les entrées du lot dans la section de CHANGELOG.md, lignes de suite comprises, sans celles des autres lots', () => {
      const d = depot();
      publier(d);
      expect(changelogSectionOf(readFileSync(join(d, 'CHANGELOG.md'), 'utf8'), 'L778')).toMatch(/^## \[1\.2\.3\]/);
      const t = entreeDuLot(d, 'L778');
      expect(t).toBe(`${ENTREE}\n- une suite de revue (L778).\n`);
      expect(t).not.toMatch(/L777|L8\b|every popup|^#/m);
      expect(entreeDuLot(d, 'L8')).toBe('- autre (L8).\n');
    });

    it('R9 — un lot sans fragment ni entrée : une erreur qui nomme les deux endroits, jamais un texte vide', () => {
      expect(() => entreeDuLot(depot(), 'L77')).toThrow(/L77 introuvable : ni changelog\.d\/L77\.md, ni entrée qui cite L77/);
    });

    it('R10 — le vrai dépôt : l\'entrée de L778 se lit, et dit la même chose une fois publiée', () => {
      const avant = entreeDuLot(root, 'L778');
      expect(avant).toContain('cadence sondes');
      const d = tempDir();
      writeFileSync(join(d, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n');
      mkdirSync(join(d, 'changelog.d'));
      writeFileSync(join(d, 'changelog.d', 'L778.md'), avant.startsWith('###') ? avant : `### Added\n\n${avant}`);
      writeFileSync(join(d, 'changelog.d', 'L777.md'), '### Added\n\n- every popup is guarded (L777).\n');
      publier(d);
      const apres = entreeDuLot(d, 'L778');
      for (const ligne of avant.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('###'))) expect(apres).toContain(ligne);
      expect(apres).not.toContain('L777');
    });

    it('R11 — aucun test ne lit le fragment d\'un lot du dépôt par son chemin : il passe par entreeDuLot', () => {
      const fautifs = readdirSync(dir)
        .filter((f) => f.endsWith('.test.ts') && f !== 'changelog-garde.test.ts')
        .filter((f) => /for \(const f of \[[^\]]*'changelog\.d\/L\d+\.md'|read\w*\([^)\n]*(?:root|import\.meta\.dirname)[^)\n]*'changelog\.d\/?'?[^)\n]*L\d+\.md/.test(readFileSync(join(dir, f), 'utf8')));
      expect(fautifs, 'utiliser entreeDuLot (test/changelog-section.ts)').toEqual([]);
    });

    // L917 : 2.0.19 refusée, ENOENT sur changelog.d/L839.md dans le clone du commit de version ; R11 ne voyait pas join(RACINE, 'changelog.d', 'L839.md').
    it('R12 — le détecteur voit toutes les formes d\'une lecture du fragment d\'un lot du dépôt, et laisse passer les fragments des dépôts jetables', () => {
      const fautes = [
        "const fragment = readFileSync(join(RACINE, 'changelog.d', 'L839.md'), 'utf8');",
        "readFileSync(join(root, 'changelog.d/L778.md'), 'utf8')",
        "const F = join(import.meta.dirname, '..', 'changelog.d', 'L12.md');",
        "read(join(racine, FRAGMENTS_DIR, 'L5.md'))",
        "readFileSync(`${root}/${FRAGMENTS_DIR}/L5.md`, 'utf8')",
        "lire('changelog.d/L839.md')",
        "existsSync('changelog.d/L1.md') && readFileSync('changelog.d/L1.md', 'utf8')",
        "readFileSync(join(process.cwd(), 'changelog.d', 'L9.md'), 'utf8')",
      ];
      for (const f of fautes) expect(lignesFragmentSansRepli(f), f).toEqual([f]);
      const permis = [
        "entreeDuLot(RACINE, 'L839')",
        "writeFileSync(join(d, 'changelog.d', 'L778.md'), x);",
        "expect(readFileSync(join(d, 'changelog.d', 'L778.md'), 'utf8')).toBe(y);",
        "put(dir, `${FRAGMENTS_DIR}/L10.md`, '### Fixed');",
        "ecrire('changelog.d/L1.md', '### Changed');",
        "// readFileSync(join(RACINE, 'changelog.d', 'L839.md'))",
        "expect(existsSync(join(root, FRAGMENTS_DIR, 'README.md'))).toBe(true);",
      ];
      for (const p of permis) expect(lignesFragmentSansRepli(p), p).toEqual([]);
    });

    // L917 : l'entrée de L917 nommait L778 en passant ; une fois les deux dans CHANGELOG.md, entreeDuLot('L778') rendait celle de L917.
    it('R14 — après publication, l\'entrée d\'un lot est celle qui le cite entre parenthèses, pas une entrée plus récente qui le nomme en passant', () => {
      const d = depot();
      publier(d);
      writeFileSync(join(d, 'CHANGELOG.md'), readFileSync(join(d, 'CHANGELOG.md'), 'utf8').replace('## [Unreleased]\n',
        '## [Unreleased]\n\n## [1.2.4] - 2026-11-27\n\n### Fixed\n\n- A test read `changelog.d/L778.md`; the guard of L778 missed it (L917, [docs](docs/x.md)).\n- Counts tools (`outils N`, L5, D-34).\n'));
      expect(entreeDuLot(d, 'L778')).toBe(`${ENTREE}\n- une suite de revue (L778).\n`);
      expect(entreeDuLot(d, 'L917')).toMatch(/^- A test read/);
      expect(entreeDuLot(d, 'L5')).toBe('- Counts tools (`outils N`, L5, D-34).\n');
    });

    it('R15 — le vrai dépôt : tous ses fragments publiés ensemble, chaque lot relit les entrées qui le citent, et seulement elles', () => {
      const d = tempDir();
      mkdirSync(join(d, 'changelog.d'));
      writeFileSync(join(d, 'CHANGELOG.md'), readFileSync(join(root, 'CHANGELOG.md'), 'utf8'));
      const lots = readdirSync(join(root, 'changelog.d')).filter((f) => /^L\d+\.md$/.test(f)).map((f) => f.replace(/\.md$/, ''));
      const avant = Object.fromEntries(lots.map((l) => [l, readFileSync(join(root, 'changelog.d', `${l}.md`), 'utf8')]));
      for (const l of lots) writeFileSync(join(d, 'changelog.d', `${l}.md`), avant[l]!);
      writeFileSync(join(d, 'CHANGELOG.md'), repoChangelog(d).replace('## [Unreleased]\n', '## [Unreleased]\n\n## [9.9.9] - 2026-11-27\n'));
      for (const l of lots) rmSync(join(d, 'changelog.d', `${l}.md`));
      const entrees = (t: string) => t.split(/\n(?=- |#{2,3} )/).filter((e) => e.startsWith('- ')).map((e) => e.trimEnd());
      // Une entrée de fragment qui ne cite pas son lot (2e entrée de L796) n'est rattachable à rien une fois publiée : seules comptent celles qui le citent.
      const citees = (l: string) => entrees(avant[l]!).filter((e) => new RegExp(`\\((?:[^()]*,\\s*)?${l}(?=[,)])`).test(e));
      for (const l of lots) {
        const apres = entreeDuLot(d, l);
        expect(citees(l).length, `${l} : au moins une entrée cite son lot`).toBeGreaterThan(0);
        expect(entrees(apres), l).toEqual(expect.arrayContaining(citees(l)));
        // Une entrée rendue cite le lot ; elle peut venir du fragment d'un autre lot quand elle le cite (« (L824) » dans le fragment de L826).
        const cite = new RegExp(`\\((?:[^()]*,\\s*)?${l}(?:/t\\d+)?(?=[,)])`); // un sous-lot (« L1126/t1 ») cite son lot, comme dans entreeDuLot
        expect(entrees(apres).filter((e) => !cite.test(e)), l).toEqual([]);
      }
    });

    // L917 : le fragment de L917 citait « (L778, D-14) » en exemple ; avant publication rien ne changeait (L778 déjà publié), après, la
    // section 2.0.19 portait une entrée qui cite L778 et sondes-interaction-l778 lisait celle-là : rouge seulement dans la CI de publication.
    it('R16 — publier les fragments du dépôt ne change pas l\'entrée d\'un lot déjà publié que lit un test', () => {
      const lus = new Set(readdirSync(dir).filter((f) => f.endsWith('.test.ts'))
        .flatMap((f) => [...readFileSync(join(dir, f), 'utf8').matchAll(/entreeDuLot\((?:root|racine|RACINE),\s*'(L\d+)'\)/g)].map((m) => m[1]!)));
      const publies = [...lus].filter((l) => !existsSync(join(root, 'changelog.d', `${l}.md`)));
      expect(publies.length).toBeGreaterThan(0);
      const d = tempDir();
      mkdirSync(join(d, 'changelog.d'));
      writeFileSync(join(d, 'CHANGELOG.md'), readFileSync(join(root, 'CHANGELOG.md'), 'utf8'));
      for (const f of readdirSync(join(root, 'changelog.d')).filter((x) => /^L\d+\.md$/.test(x))) writeFileSync(join(d, 'changelog.d', f), readFileSync(join(root, 'changelog.d', f), 'utf8'));
      writeFileSync(join(d, 'CHANGELOG.md'), repoChangelog(d).replace('## [Unreleased]\n', '## [Unreleased]\n\n## [9.9.9] - 2026-11-27\n'));
      rmSync(join(d, 'changelog.d'), { recursive: true });
      for (const l of publies) expect(entreeDuLot(d, l), `${l} : un fragment cite ${l} entre parenthèses ; écrire L<n> dans un exemple`).toBe(entreeDuLot(root, l));
    });

    it('R13 — aucun test du dépôt ne lit le fragment d\'un lot sans repli : il passe par entreeDuLot', () => {
      const fautifs = readdirSync(dir)
        .filter((f) => f.endsWith('.ts') && f !== 'changelog-garde.test.ts' && f !== 'changelog-section.ts')
        .flatMap((f) => lignesFragmentSansRepli(readFileSync(join(dir, f), 'utf8')).map((l) => `${f} : ${l}`));
      expect(fautifs, 'utiliser entreeDuLot (test/changelog-section.ts), qui lit la section publiée de CHANGELOG.md une fois le fragment retiré').toEqual([]);
    });
  });
});
