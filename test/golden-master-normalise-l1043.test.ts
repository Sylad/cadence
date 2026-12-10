import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INSTANT, construirePaquet, ecartsHorsArbre, etatGit, etiquettesCommits, jouer, normaliser, normaliseur, photographier } from '../scripts/golden-master.mjs';
import { delaiSousCharge, gitRepo, tempDir } from './helpers.js';

// L1043 (relectures r5 de L1032) : les empreintes du golden master (« contenu : » d'un commit, fichier de plus de 60 lignes, binaire) et l'id de
// blob d'un fichier non indexé portaient sur le contenu brut. Un chemin du cas ou la version du paquet écrits dans un fichier suivi les changeaient
// à chaque racine temporaire ou publication. Mesure : un cas qui écrit le chemin du cas dans un fichier suivi reste stable entre deux racines.

const LONG = (chemin: string) => Array.from({ length: 70 }, (_, i) => `${i} ${chemin}`).join('\n') + '\n';

/** Un dépôt sous une racine neuve : chaque fichier écrit porte le chemin de la racine (texte et binaire) et la version ; rend l'état normalisé. */
function etatSous(version: string, { brut = false, contenu = '' } = {}) {
  const racine = tempDir();
  const projet = gitRepo(racine);
  const pkg = join(racine, 'paquet');
  const home = join(racine, 'home');
  mkdirSync(home);
  const env = { ...process.env, GIT_AUTHOR_DATE: INSTANT, GIT_COMMITTER_DATE: INSTANT };
  const g = (...a: string[]) => execFileSync('git', a, { cwd: projet, env, encoding: 'utf8' });
  writeFileSync(join(projet, 'a.txt'), 'a\n');
  writeFileSync(join(projet, 'b.txt'), 'b\n');
  writeFileSync(join(projet, 'c.bin'), Buffer.from([0, 1]));
  g('add', '-A');
  g('commit', '-qm', 'base');
  g('tag', 'golden-base');
  const zones = { projet, home };
  const avant = photographier(zones);
  writeFileSync(join(projet, 'a.txt'), `écrit à ${projet} par ${pkg} ${version}${contenu}\n`);
  g('add', '-A');
  g('commit', '-qm', 'écrit le chemin');
  writeFileSync(join(projet, 'b.txt'), `non indexé : ${projet}\n`);
  writeFileSync(join(projet, 'c.bin'), Buffer.concat([Buffer.from([0]), Buffer.from(`${projet} ${version}`)]));
  writeFileSync(join(projet, 'long.txt'), LONG(projet));
  writeFileSync(join(home, 'long.txt'), LONG(home));
  writeFileSync(join(home, 'x.bin'), Buffer.concat([Buffer.from([0]), Buffer.from(home)]));
  const ctx = { racine, pkg, version, commits: etiquettesCommits(projet, env), chemins: [[home, '<HOME>']] as [string, string][] };
  const norm = brut ? undefined : normaliseur(ctx);
  const etat = [etatGit(projet, env, 'golden-base', norm), ecartsHorsArbre(avant, photographier(zones), norm)].join('\n');
  return normaliser(etat, ctx);
}

describe('L1043 — empreintes du golden master sur le contenu normalisé', () => {
  it('chemin de la racine et version écrits dans des fichiers suivis, commités ou non, texte long ou binaire : même état sous deux racines', () => {
    const [un, deux] = [etatSous('1.2.3'), etatSous('4.5.6')];
    expect(un).toBe(deux);
    expect(un).toMatch(/: écrit le chemin\ncontenu : [\w-]{22}\n/);
    expect(un).toContain('+écrit à <RACINE>/depot par <PAQUET> <version>');
    expect(un).toContain('+non indexé : <RACINE>/depot');
    expect(un).not.toMatch(/^index (?!<sha>\.\.<sha>)/m);
    expect(un).toMatch(/--- binaire : c\.bin \(binaire, \d+ octets, empreinte [\w-]{22}\)/);
    expect(un).toMatch(/--- neuf : long\.txt \(\d+ lignes, empreinte [\w-]{22}\)/);
    expect(un).toMatch(/--- neuf : HOME\/long\.txt \(\d+ lignes, empreinte [\w-]{22}\)/);
    expect(un).toMatch(/--- neuf : HOME\/x\.bin \(binaire, \d+ octets, empreinte [\w-]{22}\)/);
    // Le contrôle : sur le contenu brut, l'état change avec la racine ; et un contenu vraiment différent change toujours l'empreinte.
    expect(etatSous('1.2.3', { brut: true })).not.toBe(etatSous('1.2.3', { brut: true }));
    const autre = etatSous('1.2.3', { contenu: ' autre' });
    expect(autre.match(/contenu : .*/)?.[0]).not.toBe(un.match(/contenu : .*/)?.[0]);
  });

  it('normaliseur : un binaire est normalisé sur ses octets, chemin accentué compris ; un octet hors du chemin reste', () => {
    const racine = '/tmp/racine-é';
    const { octets } = normaliseur({ racine, pkg: '/ailleurs/p' });
    const b = Buffer.concat([Buffer.from([0, 0xff]), Buffer.from(`${racine}/x`, 'utf8')]);
    expect(octets(b)).toEqual(Buffer.concat([Buffer.from([0, 0xff]), Buffer.from('<RACINE>/x')]));
  });

  it('mesure : un cas qui écrit le chemin du cas et la version du paquet dans un fichier suivi (commité et non indexé) reste stable entre deux racines', async () => {
    const paquet = construirePaquet(tempDir());
    const copie = (version: string) => {
      const dir = join(tempDir(), 'paquet-l1043');
      cpSync(paquet, dir, { recursive: true, verbatimSymlinks: true });
      const f = join(dir, 'dist', 'config', 'config-set.js');
      const texte = readFileSync(f, 'utf8');
      expect(texte).toContain('const sha = commitPaths(');
      const ecrit = [
        "const fs = process.getBuiltinModule('node:fs');",
        "const v = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;",
        "fs.appendFileSync(dir + '/cadence.yaml', '# ' + process.cwd() + ' ' + v + '\\n');",
        "fs.writeFileSync(dir + '/README.md', '# ' + dir + ' ' + v + '\\n');",
      ].join(' ');
      writeFileSync(f, texte.replace('const sha = commitPaths(', `${ecrit} const sha = commitPaths(`));
      const pkg = join(dir, 'package.json');
      writeFileSync(pkg, readFileSync(pkg, 'utf8').replace(/"version": "[^"]+"/, `"version": "${version}"`));
      return dir;
    };
    const noms = ['ecriture--config-set'];
    const [un, deux] = [await jouer({ pkg: copie('7.7.7'), noms }), await jouer({ pkg: copie('8.8.8'), noms })];
    const t = un['ecriture--config-set'];
    expect(t).toContain('+# <RACINE>/cas-ecriture--config-set/travail <version>');
    expect(t).toContain('+# <RACINE>/cas-ecriture--config-set/travail/projet <version>');
    expect(t).toMatch(/\ncontenu : [\w-]{22}\n/);
    expect(deux['ecriture--config-set']).toBe(t);
  }, delaiSousCharge(240_000));
});
