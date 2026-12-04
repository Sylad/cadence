// L1034, 2e passe : la doc publiée ne décrit plus une note que plus rien n'écrit (publishedFragmentNote, retirée avec son test R5),
// et le bilan §8 de l'étude donne les chiffres de la ligne de base livrée (après la régénération 34c35fea), pas ceux de c677ea82.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');
const section = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));

describe('L1034 — docs/releasing.md, fragment publié pendant une suite de revue', () => {
  const frag = section(read('docs/releasing.md'), '### CHANGELOG fragments', '`cadence release` reads every').replace(/\s+/g, ' ');

  it('ne dit plus que l\'intégration nomme le geste, ni ne cite un test qui ne le vérifie plus', () => {
    expect(frag).not.toMatch(/naming the gesture/);
    expect(frag).not.toContain('release-commit-fragments-l679');
  });

  it('dit ce que fait le code : conflit rendu à la session comme tout conflit de rebase, geste écrit dans changelog.d/README.md', () => {
    expect(frag).toMatch(/modify\/delete/);
    expect(frag).toMatch(/like any rebase conflict/);
    expect(frag).toContain('(v2/2026-11-09-cadence-run.md)');
    expect(frag).toMatch(/no message names the fragment/);
    expect(frag).toContain('`changelog.d/README.md`');
    // le geste cité existe bien dans le mode d'emploi du dossier
    expect(read('changelog.d/README.md')).toMatch(/if a release already removed it, recreate it with only the fix's entry/);
  });
});

describe('L1034 — docs/etudes/nettoyage-L1029.md §8, chiffres de la base livrée', () => {
  const s8 = section(read('docs/etudes/nettoyage-L1029.md'), '## 8.', '**Retirés avec leurs tests');
  // La base telle que L1034 l'a livrée (34c35fea) : un lot suivant qui la migre (fichiers déplacés) ne change pas ce bilan.
  const baseline = JSON.parse(execFileSync('git', ['show', '34c35fea7:qualite-baseline.json'], { cwd: root, encoding: 'utf8' })) as Record<string, number>;
  const keys = Object.keys(baseline);
  const files = new Set(keys.map((k) => k.split('|')[1])).size;
  const dead = keys.filter((k) => /\|(@typescript-eslint\/no-unused-vars|sonarjs\/no-unused-vars|sonarjs\/unused-import|sonarjs\/no-dead-store)$/.test(k))
    .reduce((n, k) => n + baseline[k], 0);

  it('les chiffres livrés sont ceux de qualite-baseline.json, et le texte dit d\'où ils viennent', () => {
    expect(s8).toContain(`${keys.length} clés, ${files} fichiers`);
    expect(s8).toMatch(new RegExp(`\\| 24 \\| ${dead}\\b`));
    expect(s8).toMatch(/34c35fea/);
    expect(s8).toMatch(/src\/deliver-mark\.ts/);
  });

  it('ne donne plus 587 clés, 116 fichiers comme résultat livré', () => {
    expect(s8).not.toMatch(/\| 587 clés, 116 fichiers \|$/m);
  });
});
