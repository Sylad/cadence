// Revue de L1086 (11-12, passe d'après de43af5e) : les tests de la recette d'écran prenaient leur dossier temporaire dans test/helpers.ts de la racine,
// que seul le setup de la suite racine nettoie : lancés par la config de v2/, ils laissaient 3 dossiers /tmp/cadence-* (profils et artefacts Playwright).
// redirigerTmp (v2/test/temp.ts) redirige TMPDIR, TEMP et TMP vers un dossier que ce module supprime lui-même, et rend les trois variables.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dossierTemp, nettoyerTemp, redirigerTmp } from './temp.js';

const NOMS = ['TMPDIR', 'TEMP', 'TMP'] as const;
const DEPART = Object.fromEntries(NOMS.map((n) => [n, process.env[n]]));
afterEach(() => { nettoyerTemp(); for (const n of NOMS) { if (DEPART[n] === undefined) delete process.env[n]; else process.env[n] = DEPART[n]; } });

describe('redirigerTmp : le dossier temporaire d\'un fichier de test de v2 (revue L1086)', () => {
  it('redirige TMPDIR, TEMP et TMP vers un dossier neuf de la racine temporaire d\'avant ; la fin du fichier le supprime avec ce qui y est écrit et rend les trois variables, absente comprise', () => {
    const racine = tmpdir();
    process.env.TMPDIR = racine; process.env.TEMP = join(racine, 'autre'); delete process.env.TMP; // trois départs différents : une valeur, une autre, aucune
    const d = redirigerTmp('redirige-');
    expect(dirname(d)).toBe(racine);
    expect(existsSync(d)).toBe(true);
    expect(NOMS.map((n) => process.env[n])).toEqual([d, d, d]);
    expect(tmpdir()).toBe(d); // ce que lit un enfant (Chromium, Playwright) et os.tmpdir()
    const dedans = dossierTemp('enfant-'); // un dossier créé après la redirection naît dedans
    expect(dirname(dedans)).toBe(d);
    mkdirSync(join(d, 'playwright-artifacts-x')); writeFileSync(join(d, 'playwright-artifacts-x', 'trace'), 'x');

    nettoyerTemp(); // ce que joue afterAll à la fin du fichier
    expect(existsSync(d)).toBe(false);
    expect(process.env.TMPDIR).toBe(racine);
    expect(process.env.TEMP).toBe(join(racine, 'autre'));
    expect('TMP' in process.env).toBe(false); // absente avant : absente après, pas la chaîne « undefined »
  });

  it('deux redirections dans le même fichier : rendues dans l\'ordre inverse, la valeur du départ revient', () => {
    const racine = tmpdir();
    process.env.TMPDIR = racine;
    const un = redirigerTmp('redirige-un-'), deux = redirigerTmp('redirige-deux-');
    expect(dirname(deux)).toBe(un);
    expect(process.env.TMPDIR).toBe(deux);
    nettoyerTemp();
    expect(process.env.TMPDIR).toBe(racine);
    expect(existsSync(un)).toBe(false);
  });

  it('sans redirection, dossierTemp ne touche à aucune variable, et la fin du fichier supprime le dossier', () => {
    const avant = NOMS.map((n) => process.env[n]);
    const d = dossierTemp('simple-');
    expect(NOMS.map((n) => process.env[n])).toEqual(avant);
    nettoyerTemp();
    expect(existsSync(d)).toBe(false);
  });
});
