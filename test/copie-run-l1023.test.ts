// L1023 (étude L1019 § 6) : la copie d'un run à jour de ses dépendances. (1) Le worktree reçoit, en plus des node_modules et .venv, les dépendances de
// porte.worktreeDeps et les fichiers ignorés de porte.worktreeFiles (L789), comme la copie jetable de verify --gate. (2) Une copie dont le
// package-lock.json n'est pas celui depuis lequel ses node_modules ont été installés dans l'arbre principal voit npm ci, même sans écart de version.
import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, lstatSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copierDeps } from '../scripts/copie-run.mjs';
import { environnementPerime, remettreANiveau } from '../scripts/environnement-porte.mjs';
import { MARQUE, verrouDeLInstallation } from '../scripts/verrou-lot.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

/** Un arbre principal avec node_modules, un .termes-prives et un frontend/dist ignorés ; le worktree vide à côté. */
function arbres(): { repo: string; wt: string } {
  const repo = tempDir(), wt = tempDir();
  mkdirSync(join(repo, 'node_modules', 'dep'), { recursive: true });
  writeFileSync(join(repo, 'node_modules', 'dep', 'index.js'), 'x');
  writeFileSync(join(repo, '.termes-prives'), 'terme\n');
  mkdirSync(join(repo, 'frontend', 'dist'), { recursive: true });
  writeFileSync(join(repo, 'frontend', 'dist', 'index.html'), '<html>');
  return { repo, wt };
}

describe('L1023 (1) : copierDeps reprend porte.worktreeDeps et porte.worktreeFiles dans le worktree du run', () => {
  it('sans clé : node_modules lié en dur, rien d\'autre, aucune ligne', () => {
    const { repo, wt } = arbres();
    expect(copierDeps(repo, wt)).toEqual([]);
    expect(statSync(join(wt, 'node_modules', 'dep', 'index.js')).ino).toBe(statSync(join(repo, 'node_modules', 'dep', 'index.js')).ino);
    expect(existsSync(join(wt, '.termes-prives'))).toBe(false);
  });

  it('worktreeFiles : copiés (pas liés : un test qui écrit dedans ne touche pas l\'arbre principal), dits ; un absent est nommé', () => {
    const { repo, wt } = arbres();
    const l = copierDeps(repo, wt, { worktreeFiles: ['.termes-prives', 'frontend/dist/', 'absent.txt'] });
    expect(l).toEqual([
      'fichiers ignorés copiés (porte.worktreeFiles) : .termes-prives, frontend/dist',
      `⚠ porte.worktreeFiles absents de l'arbre principal ${repo} (rien à copier, un test qui les lit sera rouge) : absent.txt`,
    ]);
    expect(readFileSync(join(wt, '.termes-prives'), 'utf8')).toBe('terme\n');
    expect(readFileSync(join(wt, 'frontend', 'dist', 'index.html'), 'utf8')).toBe('<html>');
    expect(statSync(join(wt, '.termes-prives')).ino).not.toBe(statSync(join(repo, '.termes-prives')).ino);
    expect(lstatSync(join(wt, '.termes-prives')).isSymbolicLink()).toBe(false);
  });

  it('un fichier déjà au commit n\'est jamais écrasé ; un chemin qui sort du dépôt ou un motif ne sont pas copiés, et le disent', () => {
    const { repo, wt } = arbres(), dehors = tempDir();
    writeFileSync(join(wt, '.termes-prives'), 'au commit\n');
    writeFileSync(join(dehors, 'secret'), 's');
    symlinkSync(join(dehors, 'secret'), join(repo, '.lien-dehors'));
    const l = copierDeps(repo, wt, { worktreeFiles: ['.termes-prives', '.lien-dehors', '../voisin', '*.env'] });
    expect(readFileSync(join(wt, '.termes-prives'), 'utf8')).toBe('au commit\n');
    expect(existsSync(join(wt, '.lien-dehors'))).toBe(false);
    expect(l).toEqual([
      '⚠ porte.worktreeFiles : « ../voisin » ignoré (chemin relatif au dépôt, exact, sans « .. »)',
      '⚠ porte.worktreeFiles : « *.env » ignoré (chemin relatif au dépôt, exact, sans « .. »)',
      `⚠ porte.worktreeFiles : .lien-dehors non copié, son vrai chemin ${join(dehors, 'secret')} sort du dépôt`,
    ]);
  });

  it('un dossier de destination qui sort du worktree (lien suivi au commit) : rien n\'est écrit hors du worktree', () => {
    const { repo, wt } = arbres(), ailleurs = tempDir();
    symlinkSync(ailleurs, join(wt, 'frontend'));
    const l = copierDeps(repo, wt, { worktreeFiles: ['frontend/dist'] });
    expect(existsSync(join(ailleurs, 'dist'))).toBe(false);
    expect(l[0]).toMatch(/^⚠ porte\.worktreeFiles : frontend\/dist non copié, son dossier frontend sort du worktree/);
  });

  it('worktreeDeps : une dépendance hors du motif node_modules/.venv est liée ; une absente est nommée', () => {
    const { repo, wt } = arbres();
    mkdirSync(join(repo, 'vendor', 'lib'), { recursive: true });
    writeFileSync(join(repo, 'vendor', 'lib', 'a.js'), 'a');
    const l = copierDeps(repo, wt, { worktreeDeps: ['vendor', 'manque'] });
    expect(readFileSync(join(wt, 'vendor', 'lib', 'a.js'), 'utf8')).toBe('a');
    expect(existsSync(join(wt, 'node_modules', 'dep', 'index.js'))).toBe(true);
    expect(l).toEqual([`⚠ porte.worktreeDeps absentes de l'arbre principal ${repo} : manque`]);
  });
});

const verrou = (deps: Record<string, string>, extra = '') => JSON.stringify({ lockfileVersion: 3, extra, packages: {
  '': { name: 'x', dependencies: Object.fromEntries(Object.keys(deps).map((n) => [n, `^${deps[n]}`])) },
  ...Object.fromEntries(Object.entries(deps).map(([n, v]) => [`node_modules/${n}`, { version: v }])) } });
const installe = (d: string, nom: string, v: string) => { mkdirSync(join(d, 'node_modules', nom), { recursive: true }); writeFileSync(join(d, 'node_modules', nom, 'package.json'), JSON.stringify({ name: nom, version: v })); };

/** Arbre principal installé depuis son verrou ; la copie a les mêmes versions mais un autre verrou (paquet retiré, intégrité changée…). */
function copieAutreVerrou(memeVerrou = false): { arbre: string; copie: string } {
  const arbre = tempDir(), copie = tempDir();
  for (const d of [arbre, copie]) installe(d, 'yaml', '2.8.2');
  writeFileSync(join(arbre, 'package-lock.json'), verrou({ yaml: '2.8.2' }, 'installation'));
  writeFileSync(join(copie, 'package-lock.json'), verrou({ yaml: '2.8.2' }, memeVerrou ? 'installation' : 'commit'));
  return { arbre, copie };
}

describe('L1023 (2) : verrou de la copie autre que celui de l\'installation', () => {
  it('même versions, autre verrou : signalé (dossier, remède de l\'arbre principal) ; même verrou, ou la copie est l\'arbre : rien', () => {
    const { arbre, copie } = copieAutreVerrou();
    expect(verrouDeLInstallation(copie, arbre)).toBe(arbre);
    const [p] = environnementPerime(copie, process.env, null, { arbre });
    expect(p.probleme).toBe(`./node_modules vient de l'arbre principal ${arbre}, installé depuis un autre ./package-lock.json que celui de la copie`);
    expect(p.dossier).toBe(copie);
    expect(p.remede).toMatch(/^aucune possible depuis l'arbre principal/);
    expect(environnementPerime(copie, process.env, null)).toEqual([]);
    const pareil = copieAutreVerrou(true);
    expect(environnementPerime(pareil.copie, process.env, null, { arbre: pareil.arbre })).toEqual([]);
  });

  it('remise à niveau : npm ci joué dans la copie, ligne qui dit pourquoi, node_modules marqué ; relu à jour, la porte suivante ne le rejoue pas', () => {
    const { arbre, copie } = copieAutreVerrou(), joues: string[] = [], lignes: string[] = [];
    const lancer = (d: string) => { joues.push(d); installe(d, 'yaml', '2.8.2'); return { code: 0, sortie: '' }; };
    const r = remettreANiveau({ qui: 'cadence run x (lancement)', racine: copie, arbre, node: null, out: (l: string) => lignes.push(l), lancer });
    expect(joues).toEqual([copie]);
    expect(r.problemes).toEqual([]);
    expect(lignes[0]).toMatch(/^cadence run x \(lancement\) : \.\/node_modules copié de l'arbre principal, installé depuis un autre \.\/package-lock\.json \(L1023\) : npm ci joué dans /);
    expect(existsSync(join(copie, 'node_modules', MARQUE))).toBe(true);
    expect(remettreANiveau({ qui: 'q', racine: copie, arbre, node: null, lancer }).remis).toEqual([]);
    expect(joues).toHaveLength(1);
  });

  it('verrou de la copie sans « packages » (pas un verrou npm v2+) : rien n\'est jugé, comme les écarts', () => {
    const { arbre, copie } = copieAutreVerrou();
    writeFileSync(join(copie, 'package-lock.json'), '{"v":99}\n');
    expect(verrouDeLInstallation(copie, arbre)).toBeNull();
  });

  it('sans node_modules dans la copie : rien à refaire (aucune installation reprise)', () => {
    const arbre = tempDir(), copie = tempDir();
    writeFileSync(join(arbre, 'package-lock.json'), verrou({}, 'a'));
    writeFileSync(join(copie, 'package-lock.json'), verrou({}, 'b'));
    expect(verrouDeLInstallation(copie, arbre)).toBeNull();
  });
});
