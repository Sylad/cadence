// L1200 (suite de L1105, essai Codex D-96 du 17-12) : les deux preuves notées au plan (.cadence/raf.yaml, L1200), chacune rejouée ici.
// (1) L'écart d'archive recopiait en clair la valeur de `?jwt=` d'une URL resolved. (2) Une dépendance optionnelle `file:` réservée à un autre système
// (`os`), que npm saute, était dite absente : cadence run refusé après un npm ci réussi.
// Données : les entrées `vitest` et des paquets propres à un système viennent du package-lock.json de cadence ; les installations de (2) sont écrites
// par le vrai npm du PATH (lockfile, lockfile caché, liens), hors ligne, jamais à la main.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { environnementPerime, remettreANiveau } from '../scripts/environnement-porte.mjs';
import { ecartsLockfile, sansSecrets } from '../scripts/ecarts-lockfile.mjs';
import { envNpm, reglagesHostiles } from './env-npm.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

type Paquet = { version?: string; resolved?: string; integrity?: string; optional?: boolean; link?: boolean; os?: string[] };
type Verrou = { packages: Record<string, Paquet> };
const lire = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as Verrou;
const DE_CADENCE = lire(join(import.meta.dirname, '..', 'package-lock.json')).packages;
/** Les systèmes d'un vrai paquet optionnel du verrou de cadence que npm n'installe pas sur cette machine (`darwin` de fsevents sous Linux). */
const AUTRE_OS = ['node_modules/fsevents', 'node_modules/@esbuild/linux-x64'].map((k) => DE_CADENCE[k]!.os!).find((os) => !os.includes(process.platform))!;

describe('L1200 (1) : la valeur de ?jwt= ne sort pas dans l\'écart d\'archive', () => {
  const { version, resolved } = DE_CADENCE['node_modules/vitest']!;
  /** Le verrou et le lockfile caché d'un dossier où vitest vient de deux adresses, sans intégrité (la source seule les distingue). */
  const deux = (voulu: string, installe: string) => {
    const d = tempDir(), nm = join(d, 'node_modules');
    const packages = (r: string) => ({ 'node_modules/vitest': { version, resolved: r } });
    mkdirSync(join(nm, 'vitest'), { recursive: true });
    writeFileSync(join(nm, 'vitest', 'package.json'), JSON.stringify({ name: 'vitest', version }));
    writeFileSync(join(d, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { devDependencies: { vitest: version } }, ...packages(voulu) } }));
    writeFileSync(join(nm, '.package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: packages(installe) }));
    return d;
  };

  it('deux archives derrière un jwt : l\'écart dit les deux adresses, jwt masqué', () => {
    const autre = resolved!.replace('.tgz', '-b.tgz');
    expect(ecartsLockfile(deux(`${resolved}?jwt=eyJSECRET1&x=1`, `${autre}?x=1&jwt=eyJSECRET2`))).toEqual([
      `vitest ${version} installé depuis une autre archive que celle du lockfile (source ${autre}?x=1&jwt=***, ${resolved}?jwt=***&x=1 au lockfile)`]);
  });

  it('seul le jwt diffère : l\'écart nomme le paramètre, pas sa valeur ; ni l\'état relu ni la fin de sortie de npm ne la portent', () => {
    const d = deux(`${resolved}?jwt=eyJSECRET1`, `${resolved}?jwt=eyJSECRET2`);
    expect(ecartsLockfile(d)).toEqual([`vitest ${version} installé depuis une autre archive que celle du lockfile (source ${resolved}?jwt=***, `
      + 'même adresse au lockfile à la valeur masquée près de jwt)']);
    const sortie = `npm error code E401\nnpm error 401 Unauthorized - GET ${resolved}?jwt=eyJSECRET1`;
    const [p] = remettreANiveau({ qui: 'test', racine: d, node: null, lancer: () => ({ code: 1, sortie }) }).problemes;
    expect(p!.probleme).toContain(`401 Unauthorized - GET ${resolved}?jwt=***`);
    expect(JSON.stringify(p)).not.toContain('SECRET');
  });

  it.each(['jwt', 'JWT', 'id_jwt', 'x-jwt-assertion', 'bearer', 'pwd'])('formes voisines : %s masqué, en code en ligne compris', (nom) => {
    expect(sansSecrets(`GET \`${resolved}?a=1&${nom}=eyJSECRET\``)).not.toContain('SECRET');
  });

  it('un paramètre ordinaire reste lisible', () => {
    expect(sansSecrets(`${resolved}?objet=vitest&w=1`)).toBe(`${resolved}?objet=vitest&w=1`);
  });
});

describe('L1200 (2) : une dépendance optionnelle que npm saute n\'est pas absente', { timeout: 60_000 }, () => {
  // Revue : les réglages npm de qui lance la suite ne changent pas ce que ces tests installent.
  beforeEach(() => Object.entries(reglagesHostiles(AUTRE_OS[0]!)).forEach(([k, v]) => vi.stubEnv(k, v)));
  afterEach(() => vi.unstubAllEnvs());
  const npm = (d: string, ...a: string[]) => execFileSync('npm', a, { cwd: d, env: envNpm(), encoding: 'utf8', stdio: 'pipe' });
  const ecrire = (d: string, nom: string, pj: object) => {
    mkdirSync(join(d, nom), { recursive: true });
    writeFileSync(join(d, nom, 'package.json'), JSON.stringify({ name: nom, version: '1.0.0', ...pj }));
  };
  /** Un projet au lockfile écrit par npm : `natif` optionnel avec `pj`, `socle` obligatoire, tous deux `file:`. */
  const projet = (pj: object) => {
    const d = tempDir();
    ecrire(d, 'natif', pj);
    ecrire(d, 'socle', {});
    ecrire(d, '.', { name: 'app', dependencies: { socle: 'file:./socle' }, optionalDependencies: { natif: 'file:./natif' } });
    npm(d, 'install', '--package-lock-only');
    return d;
  };

  /** La porte d'un projet : la remise à niveau par le vrai npm ci, sous son garde, avec l'environnement npm du test (`reglages` en plus). */
  const porte = (racine: string, reglages: Record<string, string> = {}) => remettreANiveau({ qui: 'porte', racine, env: envNpm(reglages), node: null });
  const pose = (d: string) => existsSync(join(d, 'node_modules', 'natif', 'package.json'));
  /** `web`, sous-projet sans node_modules qui résout `socle` au-dessus, avec son propre lockfile et `natif` optionnel avec `pj`. */
  const sousProjet = (pj: object) => {
    const d = tempDir();
    ecrire(d, 'natif', pj);
    ecrire(d, 'socle', {});
    ecrire(d, '.', { name: 'app', dependencies: { socle: 'file:./socle' } });
    npm(d, 'install');
    ecrire(d, 'web', { dependencies: { socle: 'file:../socle' }, optionalDependencies: { natif: 'file:../natif' } });
    npm(join(d, 'web'), 'install', '--package-lock-only');
    return join(d, 'web');
  };

  // La dernière ligne dit pourquoi toute optionnelle est tolérée, pas seulement celle qui porte `os` : npm ci peut les sauter toutes.
  it.each([['réservée à un autre système', { os: AUTRE_OS }, {}], ['dont le script d\'installation échoue', { scripts: { install: 'exit 1' } }, {}],
    ['sans contrainte, npm réglé sur omit=optional', {}, { npm_config_omit: 'optional' }]] as [string, object, Record<string, string>][])(
    'optionnelle %s : npm ci réussit sans elle ; la porte le rejoue, puis ne la dit plus absente', (_, pj, reglages) => {
      const d = projet(pj);
      execFileSync('npm', ['ci'], { cwd: d, env: envNpm(reglages), stdio: 'pipe' });
      const verrou = lire(join(d, 'package-lock.json')).packages;
      expect(verrou['node_modules/natif']).toEqual({ resolved: 'natif', link: true }); // npm ne marque « optional » que la cible du lien
      expect(verrou['natif']).toMatchObject({ optional: true });
      expect(pose(d)).toBe(false);
      // Sans npm ci joué depuis, rien ne la distingue d'un lien à poser ; après, elle est sautée.
      expect(ecartsLockfile(d)).toEqual(['natif absent (lien vers natif au lockfile)']);
      expect(ecartsLockfile(d, { apresCi: true })).toEqual([]);
      rmSync(join(d, 'node_modules', '.package-lock.json')); // le disque seul, sans lockfile caché
      expect(ecartsLockfile(d, { apresCi: true })).toEqual([]);
      const r = porte(d, reglages);
      expect(r.remis).toHaveLength(1);
      expect(r.problemes).toEqual([]);
      expect(pose(d)).toBe(false);
    });

  // Revue : avant le npm ci de la porte, rien ne dit qu'il sauterait ce lien ; son absence le fait jouer, et il le pose.
  it.each<[string, () => string]>([
    ['un verrou récupéré qui l\'ajoute', () => {
      const d = tempDir();
      ecrire(d, 'natif', {});
      ecrire(d, 'socle', {});
      ecrire(d, '.', { name: 'app', dependencies: { socle: 'file:./socle' } });
      npm(d, 'install');
      ecrire(d, '.', { name: 'app', dependencies: { socle: 'file:./socle' }, optionalDependencies: { natif: 'file:./natif' } });
      npm(d, 'install', '--package-lock-only');
      return d;
    }],
    ['son lien supprimé après une installation', () => {
      const d = projet({});
      npm(d, 'install');
      rmSync(join(d, 'node_modules', 'natif'));
      return d;
    }],
    ['un sous-projet sans node_modules, résolu au-dessus', () => sousProjet({})],
    ['un workspace installé avec --omit=optional, la porte sans', () => {
      const d = tempDir();
      ecrire(d, 'natif', {});
      ecrire(d, 'web', { optionalDependencies: { natif: 'file:../natif' } });
      ecrire(d, '.', { name: 'app', workspaces: ['web'] });
      npm(d, 'install', '--omit=optional');
      return d;
    }],
    ['son script d\'installation corrigé depuis', () => {
      const d = projet({ scripts: { install: 'exit 1' } });
      npm(d, 'install');
      ecrire(d, 'natif', { scripts: { install: 'exit 0' } });
      return d;
    }],
    ['des dépendances préparées pour un autre système (--os)', () => {
      const d = projet({ os: [process.platform] });
      npm(d, 'install', `--os=${AUTRE_OS[0]}`);
      return d;
    }],
  ])('%s : le npm ci de la porte est joué et pose l\'optionnelle, aucun problème', (_, preparer) => {
    const d = preparer();
    expect(pose(d)).toBe(false);
    const r = porte(d);
    expect(r.remis).toHaveLength(1);
    expect(pose(d)).toBe(true);
    expect(r.problemes).toEqual([]);
  });

  it('dépendance de dev obligatoire, optionnelle d\'un autre paquet (devOptional) : npm ci ne peut pas la sauter, son lien absent reste un écart', () => {
    const d = tempDir();
    ecrire(d, 'natif', {});
    ecrire(d, 'socle', { optionalDependencies: { natif: 'file:../natif' } });
    ecrire(d, '.', { name: 'app', dependencies: { socle: 'file:./socle' }, devDependencies: { natif: 'file:./natif' } });
    npm(d, 'install');
    expect(lire(join(d, 'package-lock.json')).packages['natif']).toMatchObject({ devOptional: true });
    expect(ecartsLockfile(d)).toEqual([]);
    rmSync(join(d, 'node_modules', 'natif'));
    expect(ecartsLockfile(d)).toEqual(['natif absent (lien vers natif au lockfile)']);
    const cache = join(d, 'node_modules', '.package-lock.json'), lu = lire(cache);
    delete lu.packages['node_modules/natif'];
    writeFileSync(cache, JSON.stringify(lu)); // jamais installé, dit aussi par le lockfile caché
    expect(ecartsLockfile(d)).toEqual(['natif absent (lien vers natif au lockfile)']);
    expect(ecartsLockfile(d, { apresCi: true })).toEqual(['natif absent (lien vers natif au lockfile)']);
  });

  it('un sous-projet sans node_modules, résolu au-dessus : l\'optionnelle sautée par son npm ci n\'y est plus dite absente', () => {
    const web = sousProjet({ os: AUTRE_OS });
    const r = porte(web);
    expect(r.remis).toHaveLength(1);
    expect(r.problemes).toEqual([]);
    expect(pose(web)).toBe(false);
  });

  it('le lien obligatoire supprimé reste un écart ; la commande conseillée le remet et la porte ne dit plus rien', () => {
    const d = projet({ os: AUTRE_OS });
    npm(d, 'ci');
    rmSync(join(d, 'node_modules', 'socle'));
    expect(ecartsLockfile(d, { apresCi: true })).toEqual(['socle absent (lien vers socle au lockfile)']);
    const [p] = environnementPerime(d, process.env, null);
    execFileSync('bash', ['-c', p!.remede], { cwd: d, env: envNpm(), stdio: 'pipe' });
    expect(existsSync(join(d, 'node_modules', 'socle', 'package.json'))).toBe(true);
    expect(porte(d).problemes).toEqual([]);
  });
});
