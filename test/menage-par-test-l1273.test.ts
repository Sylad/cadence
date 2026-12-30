import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PLAFOND_MENAGE_FIN_DE_FICHIER, lancer, tempDir } from './helpers.js';

/*
 * L1273 : le ménage des dossiers de tempDir() se fait à la fin de chaque test, plus en bloc à la fin du fichier.
 * Vécu 19-12 (gh run 50489432315, v3.3.0) : test/mise-en-service.test.ts passait ses 48 tests puis dépassait les 35 s du hook
 * afterAll(cleanupTempDirs) à effacer 158 dossiers et 177 791 entrées ; mesuré ici par la sonde tmp/mesure-menage/compte.mjs :
 * 178 929 entrées en fin de fichier avant, 303 après.
 */

const REPO = fileURLToPath(new URL('..', import.meta.url));
const HELPERS = pathToFileURL(join(REPO, 'test/helpers.ts')).href;

// Créé au chargement du fichier : reste jusqu'à la fin du fichier.
const auChargement = tempDir();

describe('L1273 : un dossier de tempDir() vit le temps de ce qui l’a créé', () => {
  let duBeforeAll = '';
  let duBeforeEach = '';
  const vus: Record<string, string> = {};
  beforeAll(() => {
    duBeforeAll = tempDir();
  });
  beforeEach(() => {
    duBeforeEach = tempDir();
  });

  it('crée un dossier dans le test, un partagé, et note celui du beforeEach', () => {
    vus.duTest = tempDir();
    vus.partage = tempDir({ partage: true });
    vus.duBeforeEach = duBeforeEach;
    for (const d of Object.values(vus)) expect(existsSync(d)).toBe(true);
  });

  it('au test suivant : celui du test et celui du beforeEach sont supprimés, le partagé, le beforeAll et le chargement restent', () => {
    expect(existsSync(vus.duTest!)).toBe(false);
    expect(existsSync(vus.duBeforeEach!)).toBe(false);
    expect(existsSync(vus.partage!)).toBe(true);
    expect(existsSync(duBeforeAll)).toBe(true);
    expect(existsSync(auChargement)).toBe(true);
  });
});

// L1294 : vécu sur qualite-l477 passé en concurrence (« ENOENT … uv_cwd ») : le dossier créé après un `await` était accroché au dernier cas démarré.
describe.concurrent('L1294 : entre cas concurrents, la fin de l’un n’efface pas le dossier de l’autre', () => {
  const rendezVous = () => { let ouvrir = () => {}; const p = new Promise<void>((ok) => { ouvrir = ok; }); return { p, ouvrir }; };
  const secondParti = rendezVous(), dossierCree = rendezVous(), secondFini = rendezVous();

  it('le dossier créé pendant que le second cas tourne survit à la fin de ce second cas', async () => {
    await secondParti.p;
    const d = tempDir();
    dossierCree.ouvrir();
    await secondFini.p;
    expect(existsSync(d)).toBe(true);
  });

  it('second cas, démarré en dernier et fini en premier', async ({ onTestFinished }) => {
    onTestFinished(secondFini.ouvrir); // inscrit en premier, joué en dernier : après le ménage de ce cas
    secondParti.ouvrir();
    await dossierCree.p;
  });
});

/**
 * Fichier de test fabriqué, joué par un vitest à part : il garde jusqu'à la fin du fichier (beforeAll) un dossier de `entrees` entrées
 * (le dossier lui-même et ses fichiers), puis le ménage de fin de fichier (afterAll(cleanupTempDirs), comme setup-env.ts) s'en charge.
 */
async function jouerFabrique(entrees: number): Promise<{ status: number | null; sortie: string; dossier: string }> {
  const racine = tempDir();
  const tmp = join(racine, 'tmp');
  mkdirSync(tmp);
  symlinkSync(join(REPO, 'node_modules'), join(racine, 'node_modules'), 'dir');
  const trace = join(racine, 'dossier.txt');
  writeFileSync(join(racine, 'vitest.config.mjs'), "export default { test: { include: ['fabrique.test.ts'] } };\n");
  writeFileSync(
    join(racine, 'fabrique.test.ts'),
    [
      "import { writeFileSync } from 'node:fs';",
      "import { join } from 'node:path';",
      "import { afterAll, beforeAll, expect, it } from 'vitest';",
      `import { cleanupTempDirs, tempDir } from ${JSON.stringify(HELPERS)};`,
      'afterAll(cleanupTempDirs);',
      'beforeAll(() => {',
      '  const d = tempDir();',
      `  writeFileSync(${JSON.stringify(trace)}, d);`,
      `  for (let i = 1; i < ${entrees}; i++) writeFileSync(join(d, 'f' + i), '');`,
      '});',
      "it('passe', () => expect(1).toBe(1));",
      '',
    ].join('\n'),
  );
  // TMPDIR sous le dossier de CE test : ce que le fabriqué laisse est supprimé avec lui ; CADENCE_TEST_TMP_ROOT (hérité) le contient.
  const r = await lancer(process.execPath, [join(REPO, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'vitest.config.mjs'], {
    cwd: racine,
    env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp },
  });
  return { status: r.status, sortie: r.stdout + r.stderr, dossier: readFileSync(trace, 'utf8') };
}

describe('L1273 : garde du ménage de fin de fichier, comptée en entrées', () => {
  it(`plus de ${PLAFOND_MENAGE_FIN_DE_FICHIER} entrées : le fichier échoue en se nommant, avec le nombre, sans rien effacer`, async () => {
    const r = await jouerFabrique(PLAFOND_MENAGE_FIN_DE_FICHIER + 1);
    expect(r.status, r.sortie).not.toBe(0);
    expect(r.sortie).toContain(`Ménage de fin de fichier refusé (L1273) : fabrique.test.ts laisse ${PLAFOND_MENAGE_FIN_DE_FICHIER + 1} entrées dans 1 dossier(s) tempDir()`);
    expect(existsSync(r.dossier)).toBe(true);
  });

  it(`${PLAFOND_MENAGE_FIN_DE_FICHIER} entrées tout juste : le fichier passe et le dossier est effacé`, async () => {
    const r = await jouerFabrique(PLAFOND_MENAGE_FIN_DE_FICHIER);
    expect(r.status, r.sortie).toBe(0);
    expect(r.sortie).not.toContain('Ménage de fin de fichier refusé');
    expect(existsSync(r.dossier)).toBe(false);
  });
});
