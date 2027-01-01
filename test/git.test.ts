import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blobs, fileAt, filesAt } from '../src/git.js';
import { commit, gitRepo } from './helpers.js';

// La lecture groupée de versions de fichiers (src/git.ts, L1337). Les noms sont ceux que portent les dépôts suivis : un nom à espaces et accents,
// un fichier vide, un contenu qui imite l'en-tête de `git cat-file --batch`.
describe('filesAt : plusieurs versions en un appel git', () => {
  const sha = (dir: string, rev: string) => execFileSync('git', ['rev-parse', rev], { cwd: dir, encoding: 'utf8' }).trim();

  it('rend, pour chaque version, ce que fileAt rend une à une', () => {
    const dir = gitRepo();
    const poser = (fichiers: Record<string, string>, message: string) => {
      for (const [f, t] of Object.entries(fichiers)) writeFileSync(join(dir, f), t);
      execFileSync('git', ['add', '-A'], { cwd: dir });
      commit(dir, message);
    };
    const entete = `${'a'.repeat(40)} blob 12\n`;
    poser({ 'relevé du pro 18-12.md': 'un\n', vide: '', 'imite.txt': entete }, 'un');
    poser({ 'relevé du pro 18-12.md': 'deux, sans saut de ligne final é', 'neuf.ts': 'export {};\n' }, 'deux');
    const tete = sha(dir, 'HEAD');
    const versions = ['relevé du pro 18-12.md', 'vide', 'imite.txt', 'neuf.ts', 'absent.ts', 'nom\nà saut de ligne'].flatMap((f): [string, string][] => [[tete, f], [`${tete}^`, f], [`${tete}^^`, f]]);
    const lire = filesAt(dir, versions);
    for (const [rev, f] of versions) expect([rev, f, lire(rev, f)]).toEqual([rev, f, fileAt(dir, rev, f)]);
    expect(lire(`${tete}^`, 'relevé du pro 18-12.md')).toBe('un\n'); // deux versions d'un même fichier ne se confondent pas
    expect(lire(tete, 'vide')).toBe(''); // vide n'est pas absent
    expect(lire(`${tete}^`, 'neuf.ts')).toBeNull();
  });

  it('une version hors de la liste est lue à la demande', () => {
    const dir = gitRepo();
    writeFileSync(join(dir, 'a.ts'), 'a');
    execFileSync('git', ['add', '-A'], { cwd: dir });
    commit(dir, 'a');
    expect(filesAt(dir, [])('HEAD', 'a.ts')).toBe('a');
  });

  it('blobs : un id inconnu est absent du résultat, les autres sont rendus', () => {
    const dir = gitRepo();
    writeFileSync(join(dir, 'a.ts'), 'a');
    execFileSync('git', ['add', '-A'], { cwd: dir });
    commit(dir, 'a');
    const id = sha(dir, 'HEAD:a.ts');
    expect([...blobs(dir, ['0'.repeat(40), id])]).toEqual([[id, 'a']]);
  });
});
