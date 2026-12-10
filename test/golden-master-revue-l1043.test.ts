import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  INSTANT, contenuNormalise, ecartsHorsArbre, entreeDe, etatGit, normaliser, normaliseur, photographier, texteFidele,
} from '../scripts/golden-master.mjs';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

// L1043, revue du 10-12 (second avis Codex, 5 majeurs, et 3 mineurs de Claude) : chaque scénario de la revue, rejoué dans un dépôt jetable.

afterAll(cleanupTempDirs);

const env = { ...process.env, GIT_AUTHOR_DATE: INSTANT, GIT_COMMITTER_DATE: INSTANT };

type Contenu = string | Buffer;

/**
 * Un dépôt de base (golden-base, `base` commité, `config` : config git locale), puis `agir` (ce que ferait la commande) ; rend l'état git et les
 * écarts hors de l'arbre, normalisés comme le golden master.
 */
function etat(base: Record<string, Contenu>, agir: (projet: string, g: (...a: string[]) => string, home: string) => void, config: string[][] = []) {
  const racine = tempDir();
  const projet = gitRepo(racine);
  const home = join(racine, 'home');
  mkdirSync(home);
  const g = (...a: string[]) => execFileSync('git', a, { cwd: projet, env, encoding: 'utf8' });
  for (const [cle, valeur] of config) g('config', cle, valeur);
  for (const [f, c] of Object.entries(base)) writeFileSync(join(projet, f), c);
  g('add', '-A');
  g('commit', '-q', '--allow-empty', '-m', 'base');
  g('tag', 'golden-base');
  const avant = photographier({ projet, home, env });
  agir(projet, g, home);
  const ctx = { racine, pkg: join(racine, 'paquet'), version: '1.2.3' };
  const norm = normaliseur(ctx);
  return normaliser([etatGit(projet, env, 'golden-base', norm), ecartsHorsArbre(avant, photographier({ projet, home, env }), norm)].join('\n'), ctx);
}

describe('revue L1043, majeur 1 — un fichier suivi remplacé par un dossier du même nom', () => {
  it('texte remplacé par un dossier : pas de EISDIR, le fichier est dit retiré et le contenu du dossier neuf', () => {
    const sortie = etat({ 'a.txt': 'a\n' }, (p) => {
      rmSync(join(p, 'a.txt'));
      mkdirSync(join(p, 'a.txt'));
      writeFileSync(join(p, 'a.txt', 'x'), 'dedans\n');
    });
    expect(sortie).toContain('deleted file mode 100644');
    expect(sortie).toContain('--- neuf : a.txt/x\ndedans');
  });

  it('binaire remplacé par un dossier : dit « retiré », comme un binaire supprimé', () => {
    const remplace = etat({ 'b.bin': Buffer.from([0, 1]) }, (p) => {
      rmSync(join(p, 'b.bin'));
      mkdirSync(join(p, 'b.bin'));
      writeFileSync(join(p, 'b.bin', 'y'), 'y\n');
    });
    expect(remplace).toContain('--- binaire : b.bin (retiré)');
    expect(etat({ 'b.bin': Buffer.from([0, 1]) }, (p) => rmSync(join(p, 'b.bin')))).toContain('--- binaire : b.bin (retiré)');
  });

  it('un dépôt git imbriqué non suivi (ls-files le rend comme « sub/ ») : pas de EISDIR, ses fichiers lus hors de son .git', () => {
    const imbrique = (contenu: string) => etat({ 'a.txt': 'a\n' }, (p) => {
      mkdirSync(join(p, 'sub'));
      execFileSync('git', ['init', '-q'], { cwd: join(p, 'sub') });
      writeFileSync(join(p, 'sub', 'x'), contenu);
    });
    const [un, deux] = [imbrique('un\n'), imbrique('deux\n')];
    expect(un).toContain('--- neuf : sub/ (dépôt git imbriqué, .git non lu)\n--- neuf : sub/x\nun');
    expect(un).not.toContain('sub/.git');
    expect(un).not.toBe(deux);
  });
});

describe('revue L1043, majeur 2 — l’index et l’arbre de travail diffèrent', () => {
  const base = { 'a.txt': 'base\n' };
  const indexer = (contenu: string) => (p: string, g: (...a: string[]) => string) => {
    writeFileSync(join(p, 'a.txt'), contenu);
    g('add', 'a.txt');
    writeFileSync(join(p, 'a.txt'), 'base modifiée\n');
  };

  it('« staged A » puis autre chose sur disque, contre « staged B » : deux golden différents, le même pour le même index', () => {
    const [a, b] = [etat(base, indexer('staged A\n')), etat(base, indexer('staged B\n'))];
    expect(a.match(/== status\n.*/)?.[0]).toBe('== status\nMM a.txt');
    expect(a).not.toBe(b);
    expect(a).toMatch(/== index\n[^]*\+staged A/);
    expect(etat(base, indexer('staged A\n'))).toBe(a);
  });

  it('le scénario de la revue : « staged A » puis le contenu de base rétabli sur disque, contre « staged B »', () => {
    const retabli = (contenu: string) => (p: string, g: (...a: string[]) => string) => {
      writeFileSync(join(p, 'a.txt'), contenu);
      g('add', 'a.txt');
      writeFileSync(join(p, 'a.txt'), 'base\n');
    };
    const [a, b] = [etat(base, retabli('staged A\n')), etat(base, retabli('staged B\n'))];
    expect(a).not.toBe(b);
    expect(a).toContain('+staged A');
    expect(b).toContain('+staged B');
  });

  it('l’index égal à l’arbre (tout indexé) ou à HEAD (rien indexé) : pas de section index, le status et le diff suffisent', () => {
    const indexe = etat(base, (p, g) => {
      writeFileSync(join(p, 'a.txt'), 'neuf\n');
      g('add', 'a.txt');
    });
    const nonIndexe = etat(base, (p) => writeFileSync(join(p, 'a.txt'), 'neuf\n'));
    expect(indexe).not.toContain('== index');
    expect(nonIndexe).not.toContain('== index');
    expect(indexe.match(/== status\n.*/)?.[0]).toBe('== status\nM  a.txt');
    expect(nonIndexe.match(/== status\n.*/)?.[0]).toBe('== status\n M a.txt');
  });

  it('l’empreinte de l’index porte sur le contenu normalisé : la racine du cas écrite dans l’index ne la change pas', () => {
    const ligne = () => {
      const racine = tempDir();
      const projet = gitRepo(racine);
      const g = (...a: string[]) => execFileSync('git', a, { cwd: projet, env, encoding: 'utf8' });
      writeFileSync(join(projet, 'a.txt'), 'base\n');
      g('add', '-A');
      g('commit', '-qm', 'base');
      g('tag', 'golden-base');
      writeFileSync(join(projet, 'a.txt'), `${racine}\n`);
      g('add', 'a.txt');
      writeFileSync(join(projet, 'a.txt'), 'autre\n');
      return etatGit(projet, env, 'golden-base', normaliseur({ racine, pkg: join(racine, 'p') })).match(/== index\n[^]*?(contenu : .*)/)?.[1];
    };
    expect(ligne()).toMatch(/contenu : [\w-]{22}$/);
    expect(ligne()).toBe(ligne());
  });
});

describe('revue L1043, majeur 3 — un pilote git (textconv, filtre) ne cache pas le contenu', () => {
  it('textconv qui ne montre que la première ligne : deux réécritures de la deuxième ligne donnent deux golden', () => {
    const config = [['diff.premiere.textconv', 'head -1']];
    const base = { '.gitattributes': '*.dat diff=premiere\n', 'b.dat': 'l1\nbase\n' };
    const ecrire = (c: string) => (p: string) => writeFileSync(join(p, 'b.dat'), c);
    const [a, b] = [etat(base, ecrire('l1\nA\n'), config), etat(base, ecrire('l1\nB\n'), config)];
    expect(a).toContain('+A');
    expect(a).not.toBe(b);
  });

  it('filtre clean qui ne garde que la première ligne : la modification invisible pour git porte l’empreinte du fichier sur disque', () => {
    const config = [['filter.premiere.clean', 'head -1'], ['filter.premiere.smudge', 'cat']];
    const base = { '.gitattributes': '*.f filter=premiere\n', 'x.f': 'l1\n' };
    const ecrire = (c: string) => (p: string) => writeFileSync(join(p, 'x.f'), c);
    const [a, b] = [etat(base, ecrire('l1\nA\n'), config), etat(base, ecrire('l1\nB\n'), config)];
    expect(a).toMatch(/--- sur disque : x\.f \(filtré par git, 5 octets, empreinte [\w-]{22}\)/);
    expect(a).not.toBe(b);
    // Un fichier que le filtre ne change pas n'a pas de ligne : les golden sans filtre ne bougent pas.
    expect(etat(base, ecrire('l2\n'), config)).not.toContain('--- sur disque');
    expect(etat({ 'y.txt': 'y\n' }, ecrire('l1\nA\n'))).not.toContain('--- sur disque');
  });
});

describe('revue L1043, majeur 4 — une cible de lien symbolique qui n’est pas de l’UTF-8', () => {
  const cible = (o: number) => Buffer.from([0x63, o, 0x0a]);
  const lien = (dossier: string, nom: string, o: number) => symlinkSync(cible(o), join(dossier, nom));

  it('lien suivi dont la cible devient FE ou FD : deux golden différents', () => {
    const relier = (o: number) => (p: string) => {
      rmSync(join(p, 'l'));
      lien(p, 'l', o);
    };
    const depart = (o: number) => etat({}, (p, g) => {
      symlinkSync('ancienne', join(p, 'l'));
      g('add', 'l');
      g('commit', '-qm', 'lien');
      relier(o)(p);
    });
    const [fe, fd] = [depart(0xfe), depart(0xfd)];
    expect(fe).toMatch(/--- non UTF-8 : l \(lien, cible non UTF-8 : binaire, 3 octets, empreinte [\w-]{22}\)/);
    expect(fe).not.toBe(fd);
    expect(depart(0xfe)).toBe(fe);
  });

  it('lien neuf non suivi, et lien hors de l’arbre suivi changé de FE en FD : la différence se voit', () => {
    const [fe, fd] = [etat({}, (p) => lien(p, 'n', 0xfe)), etat({}, (p) => lien(p, 'n', 0xfd))];
    expect(fe).toMatch(/--- neuf : n \(lien, cible non UTF-8 : binaire, 3 octets, empreinte [\w-]{22}\)/);
    expect(fe).not.toBe(fd);
    // Hors de l'arbre : la photographie d'avant a FE, celle d'après FD ; memeEntree ne doit pas les confondre.
    const racine = tempDir();
    const projet = gitRepo(racine);
    const home = join(racine, 'home');
    mkdirSync(home);
    lien(home, 'h', 0xfe);
    const avant = photographier({ projet, home, env });
    rmSync(join(home, 'h'));
    lien(home, 'h', 0xfd);
    expect(ecartsHorsArbre(avant, photographier({ projet, home, env }))).toMatch(/--- modifié : HOME\/h \(lien, cible non UTF-8 : binaire/);
    // Une cible en texte qui imite la forme non UTF-8 reste distincte d'elle.
    const imite = etat({}, (p) => symlinkSync(fe.match(/lien, cible non UTF-8 : binaire, [^)]*/)![0], join(p, 'n')));
    expect(imite).toContain('--- neuf : n (lien vers lien, cible non UTF-8');
    expect(imite).not.toBe(fe);
    // Une cible UTF-8 reste écrite en clair.
    expect(etat({}, (p) => symlinkSync('cible/é', join(p, 'n')))).toContain('--- neuf : n (lien vers cible/é)');
  });
});

describe('revue L1043, majeur 5 — la version du paquet entre parenthèses', () => {
  const ctx = (version: string) => ({ racine: '/r', pkg: '/p', version });

  it('« Cadence (3.1.1) » écrit par une commande : masqué, le même golden sous 3.1.1 et sous 3.1.2', () => {
    expect(normaliser('Cadence (3.1.1)', ctx('3.1.1'))).toBe('Cadence (<version>)');
    expect(normaliser('Cadence (3.1.2)', ctx('3.1.2'))).toBe(normaliser('Cadence (3.1.1)', ctx('3.1.1')));
    expect(normaliser('publiée en 3.1.1, lue depuis 3.1.1', ctx('3.1.1'))).toBe('publiée en <version>, lue depuis 3.1.1');
  });

  it('la version d’un retrait écrite dans le code reste lisible (les phrases de src/cli.ts, src/config, src/plan)', () => {
    const v = ctx('3.1.0');
    for (const phrase of ['cadence orchestrate est retiré (3.1.0) :', 'plus lu depuis 3.1.0', 'plus lue depuis 3.1.0', 'Les commandes retirées en 3.1.0 :']) {
      expect(normaliser(phrase, v)).toBe(phrase);
    }
    // L'empreinte d'un fichier passe par la même règle.
    const n = (version: string) => normaliseur(ctx(version)).texte('Cadence (VERSION)\n'.replace('VERSION', version));
    expect(n('3.1.1')).toBe(n('3.1.2'));
  });
});

describe('revue L1043, mineurs', () => {
  it('un seul critère « texte UTF-8 fidèle » pour le rendu et l’empreinte (texteFidele)', () => {
    for (const brut of [Buffer.from('é\n'), Buffer.from([0x61, 0xfe]), Buffer.from([0x61, 0, 0x62]), Buffer.from('')]) {
      const fidele = texteFidele(brut);
      const dir = tempDir();
      writeFileSync(join(dir, 'f'), brut);
      expect(entreeDe(join(dir, 'f')).texte).toBe(fidele);
      expect(contenuNormalise(brut).equals(fidele === undefined ? brut : Buffer.from(fidele, 'utf8'))).toBe(true);
    }
    expect(texteFidele(Buffer.from([0x61, 0xfe]))).toBeUndefined();
    expect(texteFidele(Buffer.from([0x61, 0]))).toBeUndefined();
    expect(texteFidele(Buffer.from('é'))).toBe('é');
  });

  it('un nom de fichier avec un saut de ligne reste sur la ligne de son en-tête (« non UTF-8 », « binaire », « neuf »)', () => {
    const nom = 'x\n--- binaire : y';
    const suivi = etat({ [nom]: 'a\n' }, (p) => writeFileSync(join(p, nom), Buffer.from([0x61, 0xfe, 0x0a])));
    expect(suivi).toContain('--- non UTF-8 : x␤--- binaire : y (binaire, 3 octets');
    expect(suivi).not.toMatch(/^--- binaire : y/m);
    const bin = etat({ [nom]: Buffer.from([0, 1]) }, (p) => writeFileSync(join(p, nom), Buffer.from([0, 2])));
    expect(bin).toContain('--- binaire : x␤--- binaire : y (binaire, 2 octets');
    const neuf = etat({}, (p) => writeFileSync(join(p, nom), 'n\n'));
    expect(neuf).toContain('--- neuf : x␤--- binaire : y\nn');
    // Le signe ␤ écrit dans un nom reste distinct d'un saut de ligne.
    expect(etat({}, (p) => writeFileSync(join(p, 'x␤y'), 'n\n'))).toContain('--- neuf : x␛␤y\nn');
  });
});
