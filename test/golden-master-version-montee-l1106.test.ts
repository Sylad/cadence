import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { construirePaquet, ecarts, jouer, lireGolden, normaliser } from '../scripts/golden-master.mjs';
import { delaiSousCharge, tempDir } from './helpers.js';

// L1106 (note du 08-12) : le commit de version 3.1.0 a rompu le golden master dans le clone de release — « retiré (3.1.0) », « depuis 3.1.0 »,
// versions de retrait écrites dans le code, étaient masquées comme la version du paquet (corrigé à la main, 35ebf030 et fcce4c8f). La casse ne se
// voyait que 5 min dans le clone. Ici, le golden master est rejoué sur un paquet dont la version est celle que la prochaine release écrira : la
// casse se voit au commit qui écrit la version en dur, dans la porte du lot.

const racine = join(import.meta.dirname, '..');
const actuelle = JSON.parse(readFileSync(join(racine, 'package.json'), 'utf8')).version as string;

/** Les versions que la prochaine release peut écrire : x.y.z+1, x.y+1.0, x+1.0.0. */
export function versionsSuivantes(v: string): string[] {
  const [M, m, p] = v.split('.').map(Number) as [number, number, number];
  return [`${M}.${m}.${p + 1}`, `${M}.${m + 1}.0`, `${M + 1}.0.0`];
}

/** Monte la version d'un paquet jetable comme le commit de version : package.json et les manifestes du plugin. */
function monter(paquet: string, de: string, vers: string): void {
  for (const f of ['package.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json']) {
    const chemin = join(paquet, f);
    const texte = readFileSync(chemin, 'utf8');
    const monte = texte.replace(`"version": "${de}"`, `"version": "${vers}"`);
    expect(monte, `${f} porte la version ${de}`).not.toBe(texte);
    writeFileSync(chemin, monte);
  }
}

describe('L1106 — le golden master tient quand la version du paquet monte', () => {
  let paquet = '';
  beforeAll(() => {
    paquet = construirePaquet(tempDir());
  }, delaiSousCharge(240_000));

  it('les versions suivantes de 3.2.1 sont 3.2.2, 3.3.0 et 4.0.0', () => {
    expect(versionsSuivantes('3.2.1')).toEqual(['3.2.2', '3.3.0', '4.0.0']);
  });

  it('le contrôle : une version de retrait écrite « retiré (x.y.z) » reste lisible, la version du paquet seule est masquée', () => {
    const ctx = { racine: '/r', pkg: '/p', version: '3.3.0' };
    expect(normaliser('cadence 3.3.0 ; clé retirée (3.3.0), plus lue depuis 3.3.0', ctx)).toBe('cadence <version> ; clé retirée (3.3.0), plus lue depuis 3.3.0');
  });

  it.each(versionsSuivantes(actuelle))('rejoué avec la version %s : aucun écart avec test/golden/', async (vers) => {
    monter(paquet, JSON.parse(readFileSync(join(paquet, 'package.json'), 'utf8')).version, vers);
    const joues = await jouer({ pkg: paquet });
    expect(ecarts(lireGolden(), joues), `le golden master casse à la version ${vers} : une version écrite en dur est masquée comme celle du paquet`).toEqual([]);
  }, delaiSousCharge(240_000));
});
