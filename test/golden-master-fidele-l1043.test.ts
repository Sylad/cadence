import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INSTANT, ecartsHorsArbre, etatGit, normaliser, normaliseur, photographier } from '../scripts/golden-master.mjs';
import { gitRepo, tempDir } from './helpers.js';

// L1043, second avis Codex (tranché réel par le lead) : (1) deux modifications non indexées distinctes donnaient le même golden — octets invalides
// rendus par le même caractère de remplacement dans le diff UTF-8, fichier forcé binaire par .gitattributes dit « texte désormais » sans empreinte ;
// (2) la version du paquet était masquée avant la racine temporaire : un TMPDIR qui la contient (/scratch/cadence-3.1.1) n'était plus reconnu.

const env = { ...process.env, GIT_AUTHOR_DATE: INSTANT, GIT_COMMITTER_DATE: INSTANT };

/** Un dépôt de base (golden-base), où `modifier` change les fichiers sans rien indexer ; rend l'état git et les écarts hors de l'arbre, normalisés. */
function etat(base: Record<string, string | Buffer>, modifier: Record<string, string | Buffer>) {
  const racine = tempDir();
  const projet = gitRepo(racine);
  const home = join(racine, 'home');
  mkdirSync(home);
  const g = (...a: string[]) => execFileSync('git', a, { cwd: projet, env, encoding: 'utf8' });
  for (const [f, c] of Object.entries(base)) writeFileSync(join(projet, f), c);
  g('add', '-A');
  g('commit', '-q', '--allow-empty', '-m', 'base');
  g('tag', 'golden-base');
  const avant = photographier({ projet, home });
  for (const [f, c] of Object.entries(modifier)) writeFileSync(join(f.startsWith('HOME/') ? racine : projet, f.replace('HOME/', 'home/')), c);
  const ctx = { racine, pkg: join(racine, 'paquet'), version: '1.2.3' };
  const norm = normaliseur(ctx);
  return normaliser([etatGit(projet, env, 'golden-base', norm), ecartsHorsArbre(avant, photographier({ projet, home }), norm)].join('\n'), ctx);
}

const octets = (...o: number[]) => Buffer.concat([Buffer.from('ligne '), Buffer.from(o), Buffer.from('\n')]);

describe('L1043 second avis — une modification que le diff ne dit pas fidèlement porte une empreinte', () => {
  it('octet invalide en UTF-8 (FE puis FD) dans un fichier suivi non indexé, sans octet nul : deux golden différents', () => {
    const [fe, fd] = [etat({ 'a.txt': 'a\n' }, { 'a.txt': octets(0xfe) }), etat({ 'a.txt': 'a\n' }, { 'a.txt': octets(0xfd) })];
    // Le diff seul les confond (le contrôle : sans empreinte, l'échec serait muet).
    expect(fe.match(/== diff\n[^]*?\n--- non/)?.[0]).toBe(fd.match(/== diff\n[^]*?\n--- non/)?.[0]);
    expect(fe).toMatch(/\n--- non UTF-8 : a\.txt \(binaire, 8 octets, empreinte [\w-]{22}\)/);
    expect(fe).not.toBe(fd);
    // Les mêmes octets : le même golden ; un texte UTF-8 valide : aucune ligne de plus (le diff le dit).
    expect(etat({ 'a.txt': 'a\n' }, { 'a.txt': octets(0xfe) })).toBe(fe);
    expect(etat({ 'a.txt': 'a\n' }, { 'a.txt': 'ligne é\n' })).not.toMatch(/non UTF-8|--- binaire/);
  });

  it('octet invalide dans un fichier neuf non suivi et hors de l’arbre suivi : deux golden différents', () => {
    const [fe, fd] = [etat({}, { 'n.txt': octets(0xfe), 'HOME/h.txt': octets(0xfe) }), etat({}, { 'n.txt': octets(0xfd), 'HOME/h.txt': octets(0xfd) })];
    expect(fe).toMatch(/--- neuf : n\.txt \(binaire, 8 octets, empreinte [\w-]{22}\)/);
    expect(fe).toMatch(/--- neuf : HOME\/h\.txt \(binaire, 8 octets, empreinte [\w-]{22}\)/);
    expect(fe.match(/n\.txt.*/)?.[0]).not.toBe(fd.match(/n\.txt.*/)?.[0]);
    expect(fe.match(/HOME\/h\.txt.*/)?.[0]).not.toBe(fd.match(/HOME\/h\.txt.*/)?.[0]);
    // Un texte valide reste rendu en clair.
    expect(etat({}, { 'n.txt': 'ligne é\n' })).toContain('--- neuf : n.txt\nligne é\n');
  });

  it('fichier forcé binaire par .gitattributes, texte changé : « texte désormais » avec l’empreinte de son contenu normalisé', () => {
    const base = { '.gitattributes': '*.dat binary\n', 'x.dat': 'base\n' };
    const [un, deux] = [etat(base, { 'x.dat': 'version un\n' }), etat(base, { 'x.dat': 'version deux\n' })];
    expect(un).toMatch(/--- binaire : x\.dat \(texte désormais, 11 octets, empreinte [\w-]{22}\)/);
    expect(un).not.toBe(deux);
    expect(etat(base, { 'x.dat': 'version un\n' })).toBe(un);
    // Le chemin de la racine écrit dedans ne change pas l'empreinte : elle porte sur le contenu normalisé.
    const r = /--- binaire : x\.dat .*/;
    const avecRacine = () => {
      const racine = tempDir();
      const projet = gitRepo(racine);
      const g = (...a: string[]) => execFileSync('git', a, { cwd: projet, env, encoding: 'utf8' });
      for (const [f, c] of Object.entries(base)) writeFileSync(join(projet, f), c);
      g('add', '-A');
      g('commit', '-qm', 'base');
      g('tag', 'golden-base');
      writeFileSync(join(projet, 'x.dat'), `${racine}\n`);
      return etatGit(projet, env, 'golden-base', normaliseur({ racine, pkg: join(racine, 'p') })).match(r)?.[0];
    };
    expect(avecRacine()).toBe(avecRacine());
    // Un vrai binaire (octet nul) garde sa ligne d'octets, et un fichier binaire retiré est dit retiré.
    const nul = etat({ 'b.bin': Buffer.from([0, 1]) }, { 'b.bin': Buffer.from([0, 2, 3]) });
    expect(nul).toMatch(/--- binaire : b\.bin \(binaire, 3 octets, empreinte [\w-]{22}\)/);
  });
});

describe('L1043 second avis — la racine temporaire est reconnue même si elle contient la version du paquet', () => {
  const racine = '/scratch/cadence-3.1.1/golden-x';
  const ctx = { racine, pkg: '/ailleurs/paquet', version: '3.1.1' };

  it('texte : chemin et version masqués tous deux, la racine avant la version', () => {
    expect(normaliser(`écrit à ${racine}/cas/f par 3.1.1\n`, ctx)).toBe('écrit à <RACINE>/cas/f par <version>\n');
    // Hors de la racine, la version reste masquée ; la version d'un retrait reste écrite.
    expect(normaliser('/scratch/cadence-3.1.1/autre 3.1.1 retiré (3.1.1)', ctx)).toBe('/scratch/cadence-<version>/autre <version> retiré (3.1.1)');
  });

  it('empreinte : le même fichier qui écrit le chemin de son cas a la même empreinte sous deux racines qui contiennent la version', () => {
    const empreinteSous = (r: string) => normaliseur({ ...ctx, racine: r }).octets(Buffer.concat([Buffer.from([0]), Buffer.from(`${r}/cas 3.1.1`)]));
    const [un, deux] = [empreinteSous('/scratch/cadence-3.1.1/golden-a'), empreinteSous('/scratch/cadence-3.1.1/golden-b')];
    expect(un).toEqual(deux);
    expect(un).toEqual(Buffer.concat([Buffer.from([0]), Buffer.from('<RACINE>/cas <version>')]));
  });
});
