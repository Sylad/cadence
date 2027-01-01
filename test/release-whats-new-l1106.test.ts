import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { liensCasses } from '../scripts/check-links.mjs';
import { run } from '../src/cli.js';
import { mentionsPlanHerite } from '../src/migrate/migrate.js';
import { controleDesFormes, defautsDesFormes, formesEcrites } from '../src/news/whats-new-controle.js';
import { versionSection } from '../src/news/changelog-fragments.js';
import { changelogEntries, draftWhatsNew, entryHead, LONG_PARAGRAPH_MAX, longParagraph, relinkForDocs } from '../src/news/whats-new-forms.js';
import { changelogSectionOf } from './changelog-section.js';
import { commit, gitRepo, tempDir } from './helpers.js';

// L1106 : le 08-12, la 3.1.0 a été refusée dans son clone de release pour son brouillon de docs/whats-new.md : un lien de fragment écrit depuis
// changelog.d/ (`../docs/qualite.md`) devenait `../../docs/qualite.md`, l'entrée de L1040 recopiait le chemin hérité du plan (R7 de migrate), et le
// paragraphe long faisait 86 533 caractères. Formes écrites à la main (1476d5e2). Ici : liens résolus, défauts vus avant la CI, paragraphe borné.

const racine = join(import.meta.dirname, '..');
const SECTION_310 = changelogSectionOf(readFileSync(join(racine, 'CHANGELOG.md'), 'utf8'), /^## \[3\.1\.0\]/);
const WHATS_NEW = "# What's new\n\n## In two lines\n\n- **1.2.3**: the old release.\n\n## Version by version\n\nIntro.\n\n**1.2.3**: the old release, in a long paragraph.\n";

describe('L1106 — les liens d’une entrée réécrits pour docs/', () => {
  it('un lien écrit depuis changelog.d/ (`../docs/x.md`) et le même écrit depuis la racine donnent le même lien, ancre gardée', () => {
    expect(relinkForDocs('[q](../docs/qualite.md)')).toBe('[q](qualite.md)');
    expect(relinkForDocs('[q](docs/qualite.md#where-it-runs) [r](./docs/qualite.md#where-it-runs)')).toBe('[q](qualite.md#where-it-runs) [r](qualite.md#where-it-runs)');
    expect(relinkForDocs('[c](../CHANGELOG.md#x) [s](docs/etudes/a.md) [t](src/cli.ts)')).toBe('[c](../CHANGELOG.md#x) [s](etudes/a.md) [t](../src/cli.ts)');
  });

  it('une cible qui sort encore du dépôt, une URL, une ancre seule, un chemin absolu : inchangés', () => {
    const tels = '[a](../../docs/x.md) [b](https://x.y/z) [c](#ici) [d](/abs) [e](mailto:a@b.c)';
    expect(relinkForDocs(tels)).toBe(tels);
  });

  it('régression 3.1.0 : le brouillon tiré de la vraie section n’a aucun lien cassé dans le dépôt, ni `../../`', () => {
    expect(SECTION_310).not.toBe('');
    const long = longParagraph('3.1.0', changelogEntries(SECTION_310))!;
    expect(long).not.toContain('](../../');
    expect(liensCasses(racine, 'docs/whats-new.md', long)).toEqual([]);
    // sans borne (toutes les entrées), le lien de L1051 aussi
    const toutes = changelogEntries(SECTION_310).map(relinkForDocs).join(' ');
    expect(toutes).toContain('See [docs/qualite.md](qualite.md)');
    expect(liensCasses(racine, 'docs/whats-new.md', toutes)).toEqual([]);
  });
});

describe('L1106 — le contrôle des liens ne confond pas le dépôt et un voisin au nom plus long', () => {
  it('`clone` et `clone-2` : un lien vers le voisin sort du dépôt', () => {
    const base = tempDir();
    mkdirSync(join(base, 'clone', 'docs'), { recursive: true });
    mkdirSync(join(base, 'clone-2'), { recursive: true });
    writeFileSync(join(base, 'clone-2', 'x.md'), '# x\n');
    expect(liensCasses(join(base, 'clone'), 'docs/whats-new.md', '[v](../../clone-2/x.md)')).toEqual(['docs/whats-new.md : ../../clone-2/x.md sort du dépôt']);
  });
});

describe('L1106 — les mentions du plan hérité, comme planMigration les relève', () => {
  it('le chemin complet et un autre fichier du dossier sont relevés, avec un extrait ; un nom plus long ne l’est pas', () => {
    const dir = tempDir();
    const texte = `${'x '.repeat(50)}The legacy plan \`docs/plan/raf.yaml\` is gone; docs/plan/autre.yaml too. docs/plans and docs/planning.md are not.`;
    const m = mentionsPlanHerite(dir, 'docs/whats-new.md', texte);
    expect(m).toHaveLength(2);
    expect(m[0]).toMatch(/^ligne 1 : …(x )+The legacy plan `docs\/plan\/raf\.yaml` is gone/);
    expect(m[0]!.length).toBeLessThan(160);
    expect(m[1]).toContain('docs/plan/autre.yaml');
    expect(mentionsPlanHerite(dir, 'docs/whats-new.md', 'docs/plans, docs/planning.md, docs/plan.md')).toEqual([]);
  });

  it('un fichier gardé (migrate.keep) ou d’historique n’a aucune mention', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'cadence.yaml'), 'migrate:\n  keep:\n    - docs/whats-new.md\n');
    expect(mentionsPlanHerite(dir, 'docs/whats-new.md', 'docs/plan/raf.yaml')).toEqual([]);
    expect(mentionsPlanHerite(dir, 'CHANGELOG.md', 'docs/plan/raf.yaml')).toEqual([]);
    expect(mentionsPlanHerite(dir, 'docs/autre.md', 'docs/plan/raf.yaml')).toHaveLength(1);
  });

  it('régression 3.1.0 : le brouillon de la vraie section cite le chemin hérité, relevé hors de migrate.keep', () => {
    const d = draftWhatsNew(WHATS_NEW, '3.1.0', SECTION_310);
    const formes = formesEcrites(d, '3.1.0');
    expect(formes.map((f) => f.nom)).toEqual(['ligne de « In two lines »', 'paragraphe long']);
    const defauts = defautsDesFormes(tempDir(), formes);
    expect(defauts.some((x) => x.startsWith('paragraphe long : ancien emplacement du plan') && x.includes('`docs/plan/raf.yaml`'))).toBe(true);
    // cadence garde docs/whats-new.md (migrate.keep, 3.2.0) : dans le dépôt, aucune mention n'est relevée et aucun lien n'est cassé
    expect(defautsDesFormes(racine, formes)).toEqual([]);
  });
});

describe('L1106 — le refus dit vrai sur le brouillon', () => {
  const body = '\n### Fixed\n\n- See [x](docs/absente.md) (L20).\n';

  it('sans défaut, le contrôle passe ; sans forme écrite, il n’y a pas de contrôle', () => {
    const clone = tempDir();
    mkdirSync(join(clone, 'docs'));
    writeFileSync(join(clone, 'docs/absente.md'), '# x\n');
    expect(() => controleDesFormes(draftWhatsNew(WHATS_NEW, '1.2.4', body), '1.2.4', clone)!(clone)).not.toThrow();
    const present = WHATS_NEW.replace('- **1.2.3**', '- **1.2.4**: x.\n- **1.2.3**').replace('**1.2.3**: the old release, in', '**1.2.4**: x.\n\n**1.2.3**: the old release, in');
    expect(controleDesFormes(draftWhatsNew(present, '1.2.4', body), '1.2.4', clone)).toBeUndefined();
  });

  it('le brouillon impossible à poser (dossier temporaire absent) : le refus ne nomme aucun fichier, il dit d’écrire les formes à la main', () => {
    const clone = tempDir();
    mkdirSync(join(clone, 'docs'));
    const lead = tempDir();
    const ailleurs = tempDir();
    // revue L1106 : le dossier personnel est essayé après le dossier temporaire ; ni l'un ni l'autre n'existe ici
    vi.stubEnv('TMPDIR', join(ailleurs, 'absent', 'dossier'));
    vi.stubEnv('HOME', join(ailleurs, 'absent', 'maison'));
    try {
      expect(() => controleDesFormes(draftWhatsNew(WHATS_NEW, '1.2.4', body), '1.2.4', lead)!(clone))
        .toThrow(/le brouillon n'a pas pu être posé hors du dépôt : écrire ces formes à la main dans docs\/whats-new\.md/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('L1106 — le paragraphe long borné', () => {
  const entree = (i: number) => `Entry ${i} does a thing (L${i}, [docs/a.md](docs/a.md)): ${'detail '.repeat(30)}end`;

  it('sous la borne : toutes les entrées entières, sans renvoi', () => {
    expect(longParagraph('1.0.0', ['A (L1)', 'B.'])).toBe('**1.0.0**: A (L1). B.');
  });

  it('au-delà : têtes d’abord, puis des entrées entières dans l’ordre tant qu’il reste de la place ; renvoi au CHANGELOG ; jamais plus de la borne', () => {
    const entries = Array.from({ length: 60 }, (_, i) => entree(i + 1));
    const p = longParagraph('2.0.0', entries)!;
    expect(p.length).toBeLessThanOrEqual(LONG_PARAGRAPH_MAX);
    expect(p).toMatch(/^\*\*2\.0\.0\*\*: Entry 1 does a thing \(L1, \[docs\/a\.md\]\(a\.md\)\): detail/);
    // chaque entrée est là, entière ou par sa tête : 60 entrées en ~260 caractères n'y tiennent pas toutes entières
    for (let i = 1; i <= 60; i++) expect(p).toContain(`Entry ${i} does a thing`);
    expect(p).toContain('Entry 60 does a thing.');
    expect(p.endsWith(' The full entries are in [CHANGELOG.md](../CHANGELOG.md).')).toBe(true);
  });

  it('trop d’entrées même en têtes : les dernières omises, leur nombre exact dans le renvoi', () => {
    const entries = Array.from({ length: 400 }, (_, i) => `Entry number ${i + 1} changes something visible (L${i + 1}).`);
    const p = longParagraph('2.0.0', entries)!;
    expect(p.length).toBeLessThanOrEqual(LONG_PARAGRAPH_MAX);
    const gardees = (p.match(/Entry number \d+/g) ?? []).length;
    expect(gardees).toBeGreaterThan(0);
    expect(gardees).toBeLessThan(400);
    expect(p).toContain(`Entry number ${gardees} `);
    expect(p).not.toContain(`Entry number ${gardees + 1} `);
    expect(p.endsWith(` ${400 - gardees} more entries in [CHANGELOG.md](../CHANGELOG.md).`)).toBe(true);
  });

  it('une seule entrée omise : « 1 more entry »', () => {
    const tete = `${'w'.repeat(LONG_PARAGRAPH_MAX)}`;
    expect(longParagraph('2.0.0', ['Short one.', tete])).toBe('**2.0.0**: Short one. 1 more entry in [CHANGELOG.md](../CHANGELOG.md).');
  });

  it('régression 3.1.0 : 86 533 caractères avant, la borne maintenant ; la tête de chaque entrée gardée est la sienne', () => {
    const entries = changelogEntries(SECTION_310);
    const p = longParagraph('3.1.0', entries)!;
    expect(p.length).toBeLessThanOrEqual(LONG_PARAGRAPH_MAX);
    expect(p).toContain(relinkForDocs(entryHead(entries[0]!)));
    expect(p).toMatch(/ \d+ more entries in \[CHANGELOG\.md\]\(\.\.\/CHANGELOG\.md\)\.$/);
  });
});

describe('L1106 — cadence release contrôle les formes qu’elle écrit avant le rejeu de la CI', () => {
  const WORKFLOW = "name: publish\non:\n  push:\n    tags: ['v*']\njobs:\n  p:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n";

  function depot(fragment: string, o: { keep?: boolean; test?: string } = {}): string {
    const dir = gitRepo();
    const put = (f: string, t: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), t); };
    put('v2/bin/cadence2.js', "console.log(\"banc vert sur l'empreinte test\");\n");
    put('package.json', `${JSON.stringify({ name: 'acme-l1106', version: '1.2.3', private: true, scripts: { test: o.test ?? 'node -e "0"' } }, null, 2)}\n`);
    put('CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n\n## [1.2.3] - 2026-10-01\n\n### Fixed\n\n- Old fix.\n');
    put('changelog.d/README.md', 'mode d’emploi\n');
    put('changelog.d/L20.md', fragment);
    put('docs/whats-new.md', WHATS_NEW);
    put('docs/page.md', '# Page\n\n## Where it runs\n');
    put('.github/workflows/publish.yml', WORKFLOW);
    if (o.keep) put('cadence.yaml', 'migrate:\n  keep:\n    - docs/whats-new.md\n');
    execFileSync('git', ['add', '.'], { cwd: dir });
    commit(dir, 'chore: initial');
    return dir;
  }
  const release = (dir: string, ...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = run(['release', ...argv], { cwd: dir, env: { RAF_TODAY: '2026-12-16' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-16T09:00:00') }) as number;
    return { code, out: out.join('\n'), err: err.join('\n') };
  };
  const statut = (dir: string) => execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
  /** Le brouillon nommé par un refus : son texte, et son dossier retiré (la commande le laisse au lead ; la suite ne laisse rien derrière elle). */
  const brouillonDe = (err: string): { chemin: string; texte: string } | undefined => {
    const chemin = /le brouillon complet est dans (\S+) :/.exec(err)?.[1];
    if (chemin === undefined) return undefined;
    const texte = readFileSync(chemin, 'utf8');
    rmSync(dirname(chemin), { recursive: true, force: true });
    return { chemin, texte };
  };
  const lu = (dir: string, f: string) => readFileSync(join(dir, f), 'utf8');

  it('un lien de fragment écrit depuis changelog.d/ est réécrit juste : la release passe, la CI est rejouée', () => {
    const dir = depot('### Fixed\n\n- A fix, see [the page](../docs/page.md#where-it-runs) (L20).\n');
    const r = release(dir, 'patch');
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/CI de publication rejouée dans un clone neuf/);
    expect(lu(dir, 'docs/whats-new.md')).toContain('**1.2.4**: A fix, see [the page](page.md#where-it-runs) (L20).');
  });

  it('lien cassé ou chemin hérité dans une forme écrite : refus avant la CI, rien d’écrit dans le dépôt, chaque défaut nommé, brouillon posé hors du dépôt', () => {
    const dir = depot('### Fixed\n\n- The legacy plan `docs/plan/raf.yaml` is no longer read (L20, [docs/absente.md](docs/absente.md)).\n- See [the page](docs/page.md#nope) (L21).\n');
    const r = release(dir, 'patch');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/^(raf: )?release : docs\/whats-new\.md : 5 défauts dans les formes de 1\.2\.4 tirées du CHANGELOG, vus avant le rejeu de la CI ; rien n'est écrit dans le dépôt/m);
    expect(r.err).toContain('paragraphe long : lien cassé — absente.md — fichier absent (absente.md)');
    expect(r.err).toContain('paragraphe long : lien cassé — page.md#nope — ancre #nope absente');
    expect(r.err).toMatch(/paragraphe long : ancien emplacement du plan \(cadence migrate le relèverait\) — \*\*1\.2\.4\*\*: The legacy plan `docs\/plan\/raf\.yaml` is no longer read/);
    // la ligne courte reprend les têtes : le chemin hérité et le lien de la seconde entrée y sont aussi, nommés pour elle
    expect(r.err).toContain('ligne de « In two lines » : lien cassé — page.md#nope — ancre #nope absente');
    expect(r.err).toMatch(/ligne de « In two lines » : ancien emplacement du plan .* — - \*\*1\.2\.4\*\*: The legacy plan `docs\/plan\/raf\.yaml`/);
    expect(r.err).not.toMatch(/ligne de « In two lines » : lien cassé — absente\.md/);
    expect(r.out).not.toMatch(/CI de publication rejouée/);
    expect(statut(dir)).toBe('');
    expect(JSON.parse(lu(dir, 'package.json')).version).toBe('1.2.3');
    expect(existsSync(join(dir, 'changelog.d/L20.md'))).toBe(true);
    const brouillon = brouillonDe(r.err);
    expect(brouillon).toBeDefined();
    expect(brouillon!.chemin.startsWith(dir)).toBe(false);
    expect(brouillon!.texte).toContain('**1.2.4**: The legacy plan `docs/plan/raf.yaml` is no longer read');
  });

  it('deux refus de suite : deux brouillons distincts, aucun n’écrase l’autre ; --dry-run refuse de même', () => {
    const dir = depot('### Fixed\n\n- See [x](docs/absente.md) (L20).\n');
    const [a, b] = [release(dir, 'patch'), release(dir, 'patch', '--dry-run')];
    expect([a.code, b.code]).toEqual([2, 2]);
    // le premier brouillon existe encore quand le second est posé : chacun le sien
    const [pa, pb] = [brouillonDe(a.err), brouillonDe(b.err)];
    expect(pa?.texte).toContain('**1.2.4**: See [x](absente.md) (L20).');
    expect(pb?.texte).toBe(pa?.texte);
    expect(pa?.chemin).not.toBe(pb?.chemin);
    expect(statut(dir)).toBe('');
  });

  it('les formes corrigées à la main puis commitées : la commande relancée ne les réécrit pas et passe', () => {
    const dir = depot('### Fixed\n\n- See [x](docs/absente.md) (L20).\n');
    const refus = release(dir, 'patch');
    expect(refus.code).toBe(2);
    expect(brouillonDe(refus.err)).toBeDefined();
    writeFileSync(join(dir, 'docs/whats-new.md'), WHATS_NEW
      .replace('- **1.2.3**', '- **1.2.4**: by hand.\n- **1.2.3**')
      .replace('**1.2.3**: the old release, in', '**1.2.4**: by hand, long.\n\n**1.2.3**: the old release, in'));
    execFileSync('git', ['commit', '-qam', 'docs: formes à la main'], { cwd: dir });
    const r = release(dir, 'patch');
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(lu(dir, 'docs/whats-new.md')).not.toContain('absente');
  });

  it('docs/whats-new.md dans migrate.keep : le chemin hérité n’est pas un défaut (cadence depuis 3.2.0)', () => {
    const dir = depot('### Fixed\n\n- The legacy plan `docs/plan/raf.yaml` is no longer read (L20).\n', { keep: true });
    const r = release(dir, 'patch');
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(lu(dir, 'docs/whats-new.md')).toContain('`docs/plan/raf.yaml`');
  });

  it('docs/whats-new.md modifié pendant le rejeu de la CI : le brouillon ne l’écrase pas, la commande le dit et sort en 1', () => {
    // l'étape `npm test` de la CI rejouée écrit dans le fichier du dépôt du lead : une correction faite pendant que la CI tourne
    const cible = join(tempDir(), 'whats-new-cible.txt');
    const dir = depot('### Fixed\n\n- A fix (L20).\n', { test: `node -e "require('fs').appendFileSync(require('fs').readFileSync('${cible}', 'utf8'), 'pendant la CI\\n')"` });
    writeFileSync(cible, join(dir, 'docs/whats-new.md'));
    const r = release(dir, 'patch');
    expect(r.err).toBe('');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/docs\/whats-new\.md modifié pendant la commande .* rien n'y est écrit, la modification est gardée/);
    expect(r.out).not.toMatch(/écrit : docs\/whats-new\.md/);
    const texte = lu(dir, 'docs/whats-new.md');
    expect(texte).toBe(`${WHATS_NEW}pendant la CI\n`);
    // revue L1106 : le fichier gardé n'a aucune forme de 1.2.4 ; la sortie le dit et nomme le brouillon, posé hors du dépôt
    expect(r.out).toContain("docs/whats-new.md : ligne de « In two lines » manquante");
    expect(r.out).toContain('docs/whats-new.md : paragraphe long manquant');
    expect(r.out).not.toMatch(/les deux formes de 1\.2\.4 sont là/);
    const chemin = /les formes de 1\.2\.4 tirées des entrées sont dans (\S+) :/.exec(r.out)?.[1];
    expect(chemin).toBeDefined();
    expect(chemin!.startsWith(dir)).toBe(false);
    const brouillon = readFileSync(chemin!, 'utf8');
    rmSync(dirname(chemin!), { recursive: true, force: true });
    expect(brouillon).toContain('- **1.2.4**: A fix.');
    expect(brouillon).toContain('**1.2.4**: A fix (L20).');
  });

  /** Un dépôt dont la CI rejouée (`npm test`, dans le clone) joue `action` sur le dépôt du lead : une main qui écrit pendant que la CI tourne. */
  function depotAgi(fragment: string, action: (dir: string) => string, o: { whatsNew?: string } = {}): string {
    const script = join(tempDir(), 'agir.cjs');
    const dir = depot(fragment, { test: `node ${script}` });
    if (o.whatsNew !== undefined) {
      writeFileSync(join(dir, 'docs/whats-new.md'), o.whatsNew);
      execFileSync('git', ['commit', '-qam', 'docs: formes'], { cwd: dir });
    }
    writeFileSync(script, `const fs = require('fs');\nconst dir = ${JSON.stringify(dir)};\n${action(dir)}\n`);
    return dir;
  }
  const AVEC_FORMES = WHATS_NEW
    .replace('- **1.2.3**', '- **1.2.4**: by hand.\n- **1.2.3**')
    .replace('**1.2.3**: the old release, in', '**1.2.4**: by hand, long.\n\n**1.2.3**: the old release, in');

  it('revue L1106 : formes corrigées à la main pendant la CI, toutes deux là : gardées, la commande les relit et sort en 1 (la CI ne les a pas vues)', () => {
    const dir = depotAgi('### Fixed\n\n- A fix (L20).\n', () => `fs.writeFileSync(dir + '/docs/whats-new.md', ${JSON.stringify(AVEC_FORMES)});`);
    const r = release(dir, 'patch');
    expect(r.err).toBe('');
    expect(r.code).toBe(1);
    expect(lu(dir, 'docs/whats-new.md')).toBe(AVEC_FORMES);
    expect(r.out).toMatch(/docs\/whats-new\.md modifié pendant la commande .* rien n'y est écrit, la modification est gardée/);
    expect(r.out).toContain('docs/whats-new.md : les deux formes de 1.2.4 sont là');
    const chemin = /les formes de 1\.2\.4 tirées des entrées sont dans (\S+) :/.exec(r.out)?.[1];
    if (chemin) rmSync(dirname(chemin), { recursive: true, force: true });
    expect(r.out).toMatch(/le commit de version n'est pas prêt/);
  });

  it('revue L1106 (second avis) : les deux formes déjà là, retirées pendant la CI : la commande relit le fichier, pas le texte d’avant, et sort en 1', () => {
    const dir = depotAgi('### Fixed\n\n- A fix (L20).\n', () => `fs.writeFileSync(dir + '/docs/whats-new.md', ${JSON.stringify(WHATS_NEW)});`, { whatsNew: AVEC_FORMES });
    const r = release(dir, 'patch');
    expect(r.err).toBe('');
    expect(r.code).toBe(1);
    expect(lu(dir, 'docs/whats-new.md')).toBe(WHATS_NEW);
    expect(r.out).toMatch(/docs\/whats-new\.md modifié pendant la commande/);
    expect(r.out).toContain('docs/whats-new.md : ligne de « In two lines » manquante');
    expect(r.out).not.toMatch(/les deux formes de 1\.2\.4 sont là/);
    // aucune forme tirée par la commande : aucun brouillon
    expect(r.out).not.toMatch(/tirées des entrées sont dans/);
  });

  it('revue L1106 (second avis) : les formes là et rien ne change pendant la CI : prêt, code 0', () => {
    const dir = depotAgi('### Fixed\n\n- A fix (L20).\n', () => '', { whatsNew: AVEC_FORMES });
    const r = release(dir, 'patch');
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain('docs/whats-new.md : les deux formes de 1.2.4 sont là');
  });

  it('revue L1106 : docs/whats-new.md supprimé pendant la CI : rien n’est recréé, la commande le dit et sort en 1 ; --suite ne joue rien', () => {
    for (const suite of [false, true]) {
      const dir = depotAgi('### Fixed\n\n- A fix (L20).\n', () => "fs.rmSync(dir + '/docs/whats-new.md');");
      const r = suite ? release(dir, 'patch', '--suite') : release(dir, 'patch');
      expect(r.err).toBe('');
      expect(r.code).toBe(1);
      expect(existsSync(join(dir, 'docs/whats-new.md'))).toBe(false);
      expect(r.out).toMatch(/docs\/whats-new\.md supprimé pendant la commande/);
      const chemin = /les formes de 1\.2\.4 tirées des entrées sont dans (\S+) :/.exec(r.out)?.[1];
      expect(chemin).toBeDefined();
      rmSync(dirname(chemin!), { recursive: true, force: true });
      if (suite) expect(r.out).toMatch(/suite non jouée/);
      expect(execFileSync('git', ['tag'], { cwd: dir, encoding: 'utf8' })).toBe('');
    }
  });

  it('revue L1106 (second avis) : un fragment corrigé pendant la CI : refus avant tout écrit, la correction gardée, le CHANGELOG intact', () => {
    const dir = depotAgi('### Fixed\n\n- A fix (L20).\n', () => "fs.writeFileSync(dir + '/changelog.d/L20.md', '### Fixed\\n\\n- A better fix (L20).\\n');");
    const r = release(dir, 'patch');
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/changés pendant la commande, après leur lecture : changelog\.d\/L20\.md — rien n'est écrit/);
    expect(lu(dir, 'changelog.d/L20.md')).toBe('### Fixed\n\n- A better fix (L20).\n');
    expect(lu(dir, 'CHANGELOG.md')).not.toContain('1.2.4');
    expect(JSON.parse(lu(dir, 'package.json')).version).toBe('1.2.3');
    expect(lu(dir, 'docs/whats-new.md')).toBe(WHATS_NEW);
    expect(statut(dir)).toBe(' M changelog.d/L20.md\n');
  });

  it('revue L1106 : un fragment retiré, ou le CHANGELOG changé, pendant la CI : refus de même, chacun nommé', () => {
    const a = depotAgi('### Fixed\n\n- A fix (L20).\n', () => "fs.rmSync(dir + '/changelog.d/L20.md');");
    const ra = release(a, 'patch');
    expect(ra.code).toBe(2);
    expect(ra.err).toMatch(/après leur lecture : changelog\.d\/L20\.md \(retiré\) — rien n'est écrit/);
    expect(statut(a)).toBe(' D changelog.d/L20.md\n');
    const b = depotAgi('### Fixed\n\n- A fix (L20).\n', () => "fs.appendFileSync(dir + '/CHANGELOG.md', '- Another.\\n');");
    const rb = release(b, 'patch');
    expect(rb.code).toBe(2);
    expect(rb.err).toMatch(/après leur lecture : CHANGELOG\.md — rien n'est écrit/);
    expect(existsSync(join(b, 'changelog.d/L20.md'))).toBe(true);
    expect(JSON.parse(lu(b, 'package.json')).version).toBe('1.2.3');
    // un fragment ajouté pendant la CI : la liste lue avant ne le porte pas, la section de version non plus — refus, rien n'est retiré
    const c = depotAgi('### Fixed\n\n- A fix (L20).\n', () => "fs.writeFileSync(dir + '/changelog.d/L21.md', '### Fixed\\n\\n- Late (L21).\\n');");
    const rc = release(c, 'patch');
    expect(rc.code).toBe(2);
    expect(rc.err).toMatch(/après leur lecture : changelog\.d\/L21\.md \(ajouté\) — rien n'est écrit/);
    expect(existsSync(join(c, 'changelog.d/L20.md'))).toBe(true);
    expect(lu(c, 'CHANGELOG.md')).not.toContain('1.2.4');
  });

  it('revue L1106 : un fragment réécrit à l’identique pendant la CI (un éditeur qui enregistre) n’est pas un changement : la release passe', () => {
    const dir = depotAgi('### Fixed\n\n- A fix (L20).\n', () => "fs.writeFileSync(dir + '/changelog.d/L20.md', fs.readFileSync(dir + '/changelog.d/L20.md'));");
    const r = release(dir, 'patch');
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, 'changelog.d/L20.md'))).toBe(false);
    expect(lu(dir, 'CHANGELOG.md')).toContain('- A fix (L20).');
  });

  it('revue L1106 (second avis) : un lien à titre (`[p](docs/page.md "Page")`) est réécrit, gardé titré : la release passe', () => {
    const dir = depot('### Fixed\n\n- A fix, see [the page](docs/page.md "The page") (L20).\n');
    const r = release(dir, 'patch');
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(lu(dir, 'docs/whats-new.md')).toContain('**1.2.4**: A fix, see [the page](page.md "The page") (L20).');
  });

  it('revue L1106 (second avis) : TMPDIR dans le dépôt : le brouillon d’un refus est posé hors du dépôt (dossier personnel), --dry-run compris', () => {
    const maison = tempDir();
    const dir = depot('### Fixed\n\n- See [x](docs/absente.md) (L20).\n');
    mkdirSync(join(dir, '.tmp'));
    vi.stubEnv('TMPDIR', join(dir, '.tmp'));
    vi.stubEnv('HOME', maison);
    try {
      for (const argv of [['patch'], ['patch', '--dry-run']]) {
        const r = release(dir, ...argv);
        expect(r.code).toBe(2);
        const b = brouillonDe(r.err);
        expect(b?.chemin.startsWith(`${maison}/`)).toBe(true);
        expect(b?.texte).toContain('**1.2.4**: See [x](absente.md) (L20).');
        expect(statut(dir)).toBe('');
        expect(execFileSync('find', [join(dir, '.tmp')], { encoding: 'utf8' }).trim()).toBe(join(dir, '.tmp'));
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('revue L1106 — les bords des liens et des ancres', () => {
  it('un lien à titre est réécrit, titre gardé ; le contrôle des liens le lit ; un titre entre apostrophes n’est pas lu par check-links, il reste tel quel', () => {
    expect(relinkForDocs('[p](docs/qualite.md "Qualité")')).toBe('[p](qualite.md "Qualité")');
    expect(relinkForDocs('[p](../docs/qualite.md#x "Q") [r](docs/a.md)')).toBe('[p](qualite.md#x "Q") [r](a.md)');
    expect(liensCasses(racine, 'docs/whats-new.md', relinkForDocs('[p](docs/qualite.md "Qualité")'))).toEqual([]);
    expect(relinkForDocs("[p](docs/qualite.md 'Q')")).toBe("[p](docs/qualite.md 'Q')");
  });

  it('une ancre mal encodée (`#100%`) est un défaut nommé, pas une URIError ; une ancre encodée juste est trouvée', () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'docs'));
    writeFileSync(join(dir, 'docs/page.md'), '# Café\n\n## 100%\n');
    expect(liensCasses(dir, 'docs/whats-new.md', '[a](page.md#100%)')).toEqual(['docs/whats-new.md : page.md#100% — ancre #100% absente']);
    expect(liensCasses(dir, 'docs/whats-new.md', '[a](page.md#caf%C3%A9) [b](page.md#100) [c](page.md#café)')).toEqual([]);
    expect(liensCasses(dir, 'docs/whats-new.md', '[a](page.md#th%C3%A9)')).toEqual(['docs/whats-new.md : page.md#th%C3%A9 — ancre #th%C3%A9 absente']);
  });
});

describe('revue L1106 — le paragraphe long garde l’ordre des entrées', () => {
  const geante = `${'x'.repeat(7990)} end`; // avec « B (L2). », plus que la borne

  it('une tête qui ne tient pas : les suivantes omises, jamais une entrée plus loin à la place de la première', () => {
    const p = longParagraph('1.2.4', [geante, 'B (L2).'])!;
    expect(p).not.toContain('B');
    expect(p).toBe('**1.2.4**: 2 more entries in [CHANGELOG.md](../CHANGELOG.md).');
    const q = longParagraph('1.2.4', ['A (L1).', geante, 'B (L2).'])!;
    expect(q).toBe('**1.2.4**: A (L1). 2 more entries in [CHANGELOG.md](../CHANGELOG.md).');
  });

  it('une première tête trop longue seule est coupée à une espace, finie par « … » ; les suivantes omises', () => {
    const p = longParagraph('1.2.4', [`${'word '.repeat(2000)}end`, 'B (L2).'])!;
    expect(p.length).toBeLessThanOrEqual(LONG_PARAGRAPH_MAX);
    expect(p).toMatch(/^\*\*1\.2\.4\*\*: word word .*word… 1 more entry in \[CHANGELOG\.md\]\(\.\.\/CHANGELOG\.md\)\.$/);
    expect(p).not.toContain('B (L2)');
  });
});

describe('revue L1106 — le CHANGELOG assemblé lit les liens des fragments depuis la racine', () => {
  it('`../docs/x.md` écrit dans un fragment devient `docs/x.md` ; un lien depuis la racine, une URL, une cible hors du dépôt : inchangés', () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'changelog.d'));
    writeFileSync(join(dir, 'changelog.d/L20.md'), '### Fixed\n\n- See [q](../docs/qualite.md#x "Q") and [r](docs/qualite.md) (L20).\n- [u](https://x.y/z) [h](../../ailleurs.md) (L21).\n');
    const { body } = versionSection(dir, '\n');
    expect(body).toContain('- See [q](docs/qualite.md#x "Q") and [r](docs/qualite.md) (L20).');
    expect(body).toContain('- [u](https://x.y/z) [h](../../ailleurs.md) (L21).');
    expect(body).not.toContain('](../docs/');
  });

  it('le CHANGELOG du dépôt n’a plus de lien `](../docs/` (la 3.1.0 en portait un, cassé depuis la racine)', () => {
    // Les lignes fautives seules : le fichier entier (917 Ko), cité deux fois sous GitHub Actions, dépassait le tampon de 1 Mo du test de L1368.
    expect(readFileSync(join(racine, 'CHANGELOG.md'), 'utf8').split('\n').filter((l) => l.includes('](../docs/'))).toEqual([]);
  });
});
