// L1105 : node_modules installé depuis un autre verrou que celui du commit, quand aucune version ne bouge. La lecture des écarts comparait les seules
// versions : deux verrous qui ne différaient que par un paquet retiré, ou par l'archive d'un paquet au même numéro (intégrité, commit d'une dépendance
// git), donnaient le même résultat « à jour » ; ni le lancement du run ni la porte ne jouaient npm ci. Le lockfile caché de npm
// (node_modules/.package-lock.json) le dit ; un miroir du registre (même archive, autre URL) ne compte pas.
import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ecartsLockfile, environnementPerime, remettreANiveau } from '../scripts/environnement-porte.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

type Paquet = { version?: string; integrity?: string; resolved?: string; link?: boolean; inBundle?: boolean; dev?: boolean };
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
    expect(ecartsLockfile(dossier({ 'node_modules/vitest': vitest }, { 'node_modules/vitest': vitest, 'node_modules/ws': { link: true },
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
