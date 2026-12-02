import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mesurerDeclarations } from './declarations-vivantes.js';
import { lancer, tempDir } from './helpers.js';

// L851 (D-51, retrait des vagues R2, docs/etudes/retrait-vagues.md §4) : les fichiers mixtes de src/orchestrate/ perdent leurs déclarations
// de vague, sauf celles qu'un cas de test mixte utilisait encore comme montage (newLot, registerWave, sealAcceptation, prepareTree…).
// L852 (R3) : ces cas sont réécrits sans vague (test/montage-sans-vague.ts) et ce montage est retiré ; la liste est vide.

const RACINE = join(import.meta.dirname, '..');
/** L855 (R6) : src/orchestrate/ n'existe plus ; ce qui en est sorti (mêmes fichiers, déplacés) garde la mesure. */
const SORTI = /^src\/(porte|acceptation|registre|session-claude)\/|^src\/(tirage|notes-programme|geste|duree|decision-constat)\.ts$/;

/**
 * Les déclarations de src/orchestrate/ que src/cli.ts n'atteint plus. Cliquet : vide depuis R3 (L852, 110 noms dans 18 fichiers retirés) ;
 * une déclaration de vague neuve ou oubliée le fait échouer.
 */
const GARDEES_POUR_R3: Record<string, string[]> = {};

/** Le montage des vagues retiré par R3 : plus aucun test ne l'importe (mesure de fin de R3, docs/etudes/retrait-vagues.md §4). */
const MONTAGE_RETIRE = ['newLot', 'registerWave', 'sealAcceptation'];

describe('retrait des vagues R2 et R3 (L851, L852) : src/orchestrate/ ne garde que du vivant', () => {
  it('src/cli.ts atteint toutes les déclarations sorties de src/orchestrate/ (L855 ; les ré-exports `export { … } from` mis à part)', () => {
    const mortes = Object.fromEntries(
      mesurerDeclarations(RACINE)
        .filter((b) => SORTI.test(b.fichier))
        .map((b) => [b.fichier, b.nomsMorts.filter((n) => n !== 'ExportDeclaration')] as const)
        .filter(([, n]) => n.length > 0),
    );
    expect(mortes).toEqual(GARDEES_POUR_R3);
  });

  it('R3 — aucun test n\'importe le montage des vagues (newLot, registerWave, sealAcceptation)', () => {
    const fichiers = readdirSync(join(RACINE, 'test')).filter((f) => /\.(ts|mts|mjs)$/.test(f) && f !== 'retrait-vagues-l851.test.ts');
    const importe = (texte: string, nom: string) => new RegExp(`import[^;]*\\b${nom}\\b[^;]*from`).test(texte);
    const fautifs = fichiers.flatMap((f) => {
      const texte = readFileSync(join(RACINE, 'test', f), 'utf8');
      return MONTAGE_RETIRE.filter((n) => importe(texte, n)).map((n) => `${f}: ${n}`);
    });
    expect(fautifs).toEqual([]);
  });

  it('knip, src/orchestrate/ retiré des points d\'entrée : aucun export inutilisé dans le code sorti de src/orchestrate/ (mesure de fin de R2, L855)', async () => {
    // knip.json garde src/orchestrate/*.ts en entrée (L462) : ses exports n'y sont jamais jugés. La mesure se joue sur une copie sans cette entrée.
    const config = JSON.parse(readFileSync(join(RACINE, 'knip.json'), 'utf8')) as { entry: string[] };
    config.entry = config.entry.filter((e) => e !== 'src/orchestrate/*.ts');
    const chemin = join(tempDir(), 'knip.json');
    writeFileSync(chemin, JSON.stringify(config));
    // L1001 : knip sur tout le dépôt, en asynchrone (lancer) pour ne pas bloquer le worker au-delà des 60 s de onTaskUpdate sous charge
    const r = await lancer(process.execPath, [join(RACINE, 'node_modules/knip/bin/knip.js'), '--config', chemin, '--reporter', 'json', '--include', 'exports,types'], RACINE);
    expect([0, 1], r.stderr).toContain(r.status);
    const json = JSON.parse(r.stdout) as { issues: { file: string; exports: { name: string }[]; types: { name: string }[] }[] };
    const inutiles = json.issues
      .filter((i) => SORTI.test(i.file))
      .flatMap((i) => [...i.exports, ...i.types].map((e) => `${i.file}: ${e.name}`));
    expect(inutiles).toEqual([]);
  });
});
