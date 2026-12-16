// L1105 : node_modules installé depuis un autre verrou que celui du commit, quand aucune version ne bouge. La lecture des écarts comparait les seules
// versions : deux verrous qui ne différaient que par un paquet retiré, ou par l'archive d'un paquet au même numéro (intégrité, commit d'une dépendance
// git), donnaient le même résultat « à jour » ; ni le lancement du run ni la porte ne jouaient npm ci. Le lockfile caché de npm
// (node_modules/.package-lock.json) le dit ; un miroir du registre (même archive, autre URL) ne compte pas.
import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ecartsLockfile, environnementPerime, remettreANiveau } from '../scripts/environnement-porte.mjs';
import { sansSecrets } from '../scripts/ecarts-lockfile.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

type Paquet = { version?: string; optional?: boolean; integrity?: string; resolved?: string; link?: boolean; inBundle?: boolean; dev?: boolean };
const verrou = (paquets: Record<string, Paquet>, directes = Object.keys(paquets).filter((k) => !k.includes('/node_modules/')).map((k) => k.replace(/^node_modules\//, ''))) => ({
  lockfileVersion: 3, packages: { '': { name: 'x', devDependencies: Object.fromEntries(directes.map((n) => [n, '*'])) }, ...paquets } });

/** Un dossier dont package-lock.json est `voulu` et dont npm a installé `installe` (lockfile caché, et package.json de chaque paquet). */
function dossier(voulu: Record<string, Paquet>, installe: Record<string, Paquet>): string {
  const d = tempDir();
  writeFileSync(join(d, 'package-lock.json'), JSON.stringify(verrou(voulu)));
  mkdirSync(join(d, 'node_modules'), { recursive: true });
  writeFileSync(join(d, 'node_modules', '.package-lock.json'), JSON.stringify({ name: 'x', lockfileVersion: 3, packages: installe }));
  for (const [cle, p] of Object.entries(installe)) {
    mkdirSync(join(d, cle), { recursive: true });
    writeFileSync(join(d, cle, 'package.json'), JSON.stringify({ name: cle.split('node_modules/').at(-1), version: p.version }));
  }
  return d;
}

const NPM = 'https://registry.npmjs.org/';
const vitest = { version: '4.0.0', resolved: `${NPM}vitest/-/vitest-4.0.0.tgz`, integrity: 'sha512-AAA', dev: true };
const happy = { version: '20.0.0', resolved: `${NPM}happy-dom/-/happy-dom-20.0.0.tgz`, integrity: 'sha512-HHH', dev: true };

describe('L1105 : un verrou changé depuis l\'installation, aucune version déplacée', () => {
  it('paquet retiré du verrou, encore installé : écart nommé', () => {
    const d = dossier({ 'node_modules/vitest': vitest }, { 'node_modules/vitest': vitest, 'node_modules/happy-dom': happy });
    expect(ecartsLockfile(d)).toEqual(['happy-dom 20.0.0 installé, absent du lockfile']);
  });

  it('même numéro, autre intégrité : écart nommé ; même intégrité depuis un miroir du registre : rien', () => {
    const autre = { ...vitest, integrity: 'sha512-BBB' };
    expect(ecartsLockfile(dossier({ 'node_modules/vitest': vitest }, { 'node_modules/vitest': autre })))
      .toEqual(['vitest 4.0.0 installé depuis une autre archive que celle du lockfile (intégrité différente)']);
    const miroir = { ...vitest, resolved: 'https://miroir.example/vitest/-/vitest-4.0.0.tgz' };
    expect(ecartsLockfile(dossier({ 'node_modules/vitest': vitest }, { 'node_modules/vitest': miroir }))).toEqual([]);
  });

  it('dépendance git au même numéro, autre commit : écart nommé ; même commit : rien', () => {
    const git = (sha: string) => ({ version: '1.0.0', resolved: `git+ssh://git@github.com/o/outil.git#${sha}` });
    expect(ecartsLockfile(dossier({ 'node_modules/outil': git('b2') }, { 'node_modules/outil': git('a1') })))
      .toEqual(['outil 1.0.0 installé depuis une autre archive que celle du lockfile (source git+ssh://git@github.com/o/outil.git#a1, git+ssh://git@github.com/o/outil.git#b2 au lockfile)']);
    expect(ecartsLockfile(dossier({ 'node_modules/outil': git('b2') }, { 'node_modules/outil': git('b2') }))).toEqual([]);
  });

  it('rien quand l\'un des deux côtés ne dit ni intégrité ni source (un verrou écrit sans resolved) ; un lien de workspace et un paquet embarqué ne comptent pas', () => {
    const nu = { version: '4.0.0', dev: true };
    expect(ecartsLockfile(dossier({ 'node_modules/vitest': nu }, { 'node_modules/vitest': vitest }))).toEqual([]);
    const ws = { resolved: 'packages/ws', link: true };
    expect(ecartsLockfile(dossier({ 'node_modules/vitest': vitest, 'node_modules/ws': ws }, { 'node_modules/vitest': vitest, 'node_modules/ws': ws,
      'node_modules/vitest/node_modules/inclus': { version: '1.0.0', inBundle: true }, 'packages/ws': { version: '1.0.0' } }))).toEqual([]);
  });

  it('une installation fidèle au verrou (même lockfile caché) : aucun écart, aucun npm ci', () => {
    const paquets = { 'node_modules/vitest': vitest, 'node_modules/happy-dom': happy };
    const d = dossier(paquets, paquets), appels: string[] = [];
    expect(ecartsLockfile(d)).toEqual([]);
    expect(remettreANiveau({ qui: 'test', racine: d, node: null, lancer: (x: string) => { appels.push(x); return { code: 0, sortie: '' }; } }).problemes).toEqual([]);
    expect(appels).toEqual([]);
  });

  it('le paquet retiré fait jouer npm ci, et l\'environnement relu après est à jour', () => {
    const d = dossier({ 'node_modules/vitest': vitest }, { 'node_modules/vitest': vitest, 'node_modules/happy-dom': happy }), appels: string[] = [];
    const lancer = (x: string) => {
      appels.push(x); // npm ci installe à neuf : node_modules d'avant mis de côté
      mkdirSync(join(x, 'node_modules', 'vitest'), { recursive: true });
      writeFileSync(join(x, 'node_modules', 'vitest', 'package.json'), JSON.stringify({ name: 'vitest', version: '4.0.0' }));
      writeFileSync(join(x, 'node_modules', '.package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/vitest': vitest } }));
      return { code: 0, sortie: '' };
    };
    expect(environnementPerime(d, process.env, null)[0]?.probleme).toContain('happy-dom 20.0.0 installé, absent du lockfile');
    const r = remettreANiveau({ qui: 'cadence run x (lancement)', racine: d, node: null, lancer, nodeDAbord: true });
    expect(appels).toEqual([d]);
    expect(r.problemes).toEqual([]);
  });
});

// Revue L1105 (16-12, second avis) : un lien (workspace, dépendance file:) était ignoré dans les deux sens ; un sous-projet sans node_modules ne
// lisait que la version de ce qu'il résout au-dessus ; une URL resolved portant un jeton était recopiée telle quelle dans la cause du run.
describe('L1105 revue : liens de workspace et dépendances file:', () => {
  const shared = { resolved: 'packages/shared', link: true };
  it('un workspace ajouté au verrou, lien absent de l\'installation : écart nommé (le départ ne dit plus « à jour »)', () => {
    expect(ecartsLockfile(dossier({ 'node_modules/vitest': vitest, 'node_modules/shared': shared }, { 'node_modules/vitest': vitest })))
      .toEqual(['shared absent (lien vers packages/shared au lockfile)']);
  });
  it('une dépendance file: passée de libs/a à libs/b, même nom, deux liens : écart nommé ; même cible : rien', () => {
    const vers = (c: string) => ({ resolved: c, link: true });
    expect(ecartsLockfile(dossier({ 'node_modules/a': vers('libs/b') }, { 'node_modules/a': vers('libs/a') })))
      .toEqual(['a lien vers libs/a installé, vers libs/b au lockfile']);
    expect(ecartsLockfile(dossier({ 'node_modules/a': vers('libs/a') }, { 'node_modules/a': vers('libs/a') }))).toEqual([]);
  });
  it('un workspace retiré du verrou, lien encore installé : écart nommé', () => {
    expect(ecartsLockfile(dossier({ 'node_modules/vitest': vitest }, { 'node_modules/vitest': vitest, 'node_modules/shared': shared })))
      .toEqual(['shared installé (lien vers packages/shared), absent du lockfile']);
  });
  it('un paquet du registre devenu un lien, et l\'inverse : écart nommé dans les deux sens', () => {
    const outil = { version: '1.0.0', resolved: `${NPM}outil/-/outil-1.0.0.tgz`, integrity: 'sha512-OOO' }, lien = { resolved: 'packages/outil', link: true };
    expect(ecartsLockfile(dossier({ 'node_modules/outil': lien }, { 'node_modules/outil': outil })))
      .toEqual(['outil 1.0.0 installé, lien vers packages/outil au lockfile']);
    expect(ecartsLockfile(dossier({ 'node_modules/outil': outil }, { 'node_modules/outil': lien })))
      .toEqual(['outil installé en lien vers packages/outil, 1.0.0 au lockfile']);
  });
});

/** Un monorepo : la racine a installé `installe` (lockfile caché et package.json), le sous-projet front/ n'a pas de node_modules et son verrou est `voulu`. */
function monorepo(voulu: Record<string, Paquet>, installe: Record<string, Paquet>, cacheDeLaRacine = installe): string {
  const d = dossier(installe, installe);
  writeFileSync(join(d, 'node_modules', '.package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: cacheDeLaRacine }));
  mkdirSync(join(d, 'front'));
  writeFileSync(join(d, 'front', 'package-lock.json'), JSON.stringify(verrou(voulu)));
  return join(d, 'front');
}

describe('L1105 revue : un sous-projet aux dépendances remontées lit aussi le lockfile caché du dessus', () => {
  it('même numéro, autre intégrité que celle installée à la racine : écart nommé ; même intégrité : rien', () => {
    expect(ecartsLockfile(monorepo({ 'node_modules/vitest': { ...vitest, integrity: 'sha512-NEUF' } }, { 'node_modules/vitest': vitest })))
      .toEqual(['vitest 4.0.0 installé depuis une autre archive que celle du lockfile (intégrité différente)']);
    expect(ecartsLockfile(monorepo({ 'node_modules/vitest': vitest }, { 'node_modules/vitest': vitest }))).toEqual([]);
  });
  it('lockfile caché du dessus en retard sur le package.json installé (autre version) : l\'archive n\'est pas jugée sur lui', () => {
    const vieux = { ...vitest, version: '3.9.0', integrity: 'sha512-VIEUX' };
    expect(ecartsLockfile(monorepo({ 'node_modules/vitest': vitest }, { 'node_modules/vitest': vitest }, { 'node_modules/vitest': vieux }))).toEqual([]);
  });
  it('version différente au-dessus : l\'écart de version reste celui qui est dit', () => {
    expect(ecartsLockfile(monorepo({ 'node_modules/vitest': { ...vitest, version: '4.1.0' } }, { 'node_modules/vitest': vitest })))
      .toEqual(['vitest 4.0.0 installé, 4.1.0 au lockfile']);
  });
});

describe('L1105 revue : intégrités à plusieurs empreintes ou d\'algorithmes différents', () => {
  it('sha1 au verrou (vieux lockfile), sha512 installé, même archive au registre ou depuis un miroir : rien (aucun algorithme commun)', () => {
    const sha1 = { ...vitest, integrity: 'sha1-UNUN' }, miroir = { ...vitest, resolved: 'https://miroir.example/vitest/-/vitest-4.0.0.tgz' };
    expect(ecartsLockfile(dossier({ 'node_modules/vitest': sha1 }, { 'node_modules/vitest': vitest }))).toEqual([]);
    expect(ecartsLockfile(dossier({ 'node_modules/vitest': sha1 }, { 'node_modules/vitest': miroir }))).toEqual([]);
  });
  it('sha1 égal mais sha512 différent : écart (l\'empreinte la plus forte des deux fait foi) ; les deux égales dans un autre ordre : rien', () => {
    const voulu = { ...vitest, integrity: 'sha1-UNUN sha512-AAA' };
    expect(ecartsLockfile(dossier({ 'node_modules/vitest': voulu }, { 'node_modules/vitest': { ...vitest, integrity: 'sha512-BBB sha1-UNUN' } })))
      .toEqual(['vitest 4.0.0 installé depuis une autre archive que celle du lockfile (intégrité différente)']);
    expect(ecartsLockfile(dossier({ 'node_modules/vitest': voulu }, { 'node_modules/vitest': { ...vitest, integrity: 'sha512-AAA sha1-UNUN' } }))).toEqual([]);
  });
});

describe('L1105 revue : un jeton dans une URL resolved ne sort jamais dans la cause', () => {
  const git = (auth: string, sha: string) => ({ version: '1.0.0', resolved: `git+https://${auth}github.com/o/prive.git#${sha}` });
  it('dépendance git privée à un autre commit : écart nommé, jeton masqué (utilisateur:jeton et jeton seul)', () => {
    const [e] = ecartsLockfile(dossier({ 'node_modules/prive': git('x-access-token:ghp_SECRET1@', 'b2') }, { 'node_modules/prive': git('ghp_SECRET2@', 'a1') }));
    expect(e).toBe('prive 1.0.0 installé depuis une autre archive que celle du lockfile (source git+https://***@github.com/o/prive.git#a1, '
      + 'git+https://x-access-token:***@github.com/o/prive.git#b2 au lockfile)');
  });
  it('même commit, seul le jeton a changé : même archive, rien', () => {
    expect(ecartsLockfile(dossier({ 'node_modules/prive': git('ghp_NEUF@', 'a1') }, { 'node_modules/prive': git('ghp_VIEUX@', 'a1') }))).toEqual([]);
  });
  it('un jeton passé en paramètre d\'URL est masqué ; l\'utilisateur git d\'une URL ssh reste lisible', () => {
    const tgz = (t: string, v: string) => ({ version: '1.0.0', resolved: `https://depot.example/p-${v}.tgz?token=${t}&x=1` });
    expect(ecartsLockfile(dossier({ 'node_modules/p': tgz('S1', 'b') }, { 'node_modules/p': tgz('S2', 'a') })))
      .toEqual(['p 1.0.0 installé depuis une autre archive que celle du lockfile (source https://depot.example/p-a.tgz?token=***&x=1, '
        + 'https://depot.example/p-b.tgz?token=***&x=1 au lockfile)']);
  });
  it('npm ci en échec après l\'écriture (réseau tombé) : la cause dit l\'échec et l\'écart, sans le jeton ni dans l\'écart ni dans la sortie de npm', () => {
    const d = dossier({ 'node_modules/prive': git('ghp_SECRET1@', 'b2') }, { 'node_modules/prive': git('ghp_SECRET1@', 'a1') });
    const sortie = 'npm error command git --no-replace-objects ls-remote https://ghp_SECRET1@github.com/o/prive.git\nnpm error network ECONNRESET';
    const r = remettreANiveau({ qui: 'test', racine: d, node: null, lancer: () => ({ code: 1, sortie }) });
    const texte = JSON.stringify(r.problemes);
    expect(texte).not.toContain('SECRET');
    expect(r.problemes[0].probleme).toContain('npm ci a échoué');
    expect(r.problemes[0].probleme).toContain('source git+https://***@github.com/o/prive.git#a1');
    expect(r.problemes[0].probleme).toContain('ls-remote https://***@github.com/o/prive.git');
    expect(r.problemes[0].probleme).toContain('ECONNRESET');
  });
});

describe('L1105 revue : sansSecrets, chaque garde', () => {
  it('masque ce qui doit l\'être, garde le reste tel quel (texte sans URL, URL sans identifiant, fragment, paramètre sans valeur, espaces)', () => {
    expect(sansSecrets('npm error network ECONNRESET')).toBe('npm error network ECONNRESET');
    expect(sansSecrets('https://registry.npmjs.org/a/-/a-1.0.0.tgz')).toBe('https://registry.npmjs.org/a/-/a-1.0.0.tgz');
    expect(sansSecrets('git+ssh://git@github.com/o/r.git#a1')).toBe('git+ssh://git@github.com/o/r.git#a1');
    expect(sansSecrets('git+ssh://git:motdepasse@github.com/o/r.git')).toBe('git+ssh://git:***@github.com/o/r.git');
    expect(sansSecrets('https://h.example/p.tgz?x=1&auth_key=S&vide&token=#a1')).toBe('https://h.example/p.tgz?x=1&auth_key=***&vide&token=#a1');
    expect(sansSecrets("clone 'https://jeton@h.example/o/r.git'  puis https://u:p@h.example/x@y"))
      .toBe("clone 'https://***@h.example/o/r.git'  puis https://u:***@h.example/x@y");
  });
});
