// L1039 (revue) : le cliquet de la longueur des lignes. Critères tirés de la revue du lot :
// t1 — une ligne longue déjà figée qui s'allonge (332 → 372 colonnes) fait monter sa clé (signalée sans refuser depuis L1308) : la règle émet un message par
//      colonne de trop, et le cliquet compte les messages (scripts/qualite.mjs n'est pas touché : c'est du code) ;
// t2 — seule la chaîne longue est tolérée : 236 colonnes de code autour d'un '-' sont signalées.
import { ESLint } from 'eslint';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { comparer, lireEslint } from '../scripts/qualite.mjs';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const eslint = new ESLint({ cwd: REPO });
const FICHIER = 'src/zz-essai-longueur.ts';

/** Les messages de longueur d'un texte linté sous la vraie config, comme s'il était dans src/. */
async function lint(texte: string) {
  const [r] = await eslint.lintText(texte, { filePath: `${REPO}${FICHIER}` });
  return { r, longueurs: r.messages.filter((m) => m.ruleId === 'cadence/max-len') };
}

// une ligne de code (sans littéral) d'exactement n colonnes
const code = (n: number) => {
  const reste = n - 'export const v = 1;'.length;
  return `export const v = 1${'+1'.repeat(Math.floor(reste / 2))}${' '.repeat(reste % 2)};`;
};

describe('L1039 — la longueur des lignes sous cliquet', () => {
  it('la config tient la règle à 160 colonnes, et le max-len natif (qui ignore la ligne entière) n\'y est plus', () => {
    const config = readFileSync(`${REPO}eslint.config.mjs`, 'utf8');
    expect(config).toMatch(/'cadence\/max-len': \['error', \{ code: 160 \}\]/);
    expect(config).not.toMatch(/ignoreStrings: true/);
  });

  it('t2 — 236 colonnes de code avec une chaîne \'-\' sont signalées, à leur longueur hors littéral', async () => {
    const ligne = `export const vvv = [${'1, '.repeat(67)}'-'].join('-');`;
    expect(ligne.length).toBe(236);
    const { longueurs } = await lint(`${ligne}\n`);
    // les deux '-' comptent pour leurs délimiteurs : 236 - 2 × 1 = 234, soit 74 colonnes de trop
    expect(longueurs).toHaveLength(74);
    expect(longueurs[0].message).toMatch(/column 161 of 234 /);
  });

  it('t2 — une ligne courte qui porte une longue chaîne, un long gabarit, une longue regex ou un long commentaire passe', async () => {
    const x = 'x'.repeat(300);
    const texte = [
      `export const a = '${x}';`,
      `export const b = (y: number) => \`${x}\${y}${x}\`;`,
      `export const c = /${x}/;`,
      `export const d = 1; // ${x}`,
      `export const e = \`${x}`, `${x}`, `${x}\`;`,
    ].join('\n');
    const { r, longueurs } = await lint(`${texte}\n`);
    expect(r.messages.filter((m) => m.fatal)).toEqual([]);
    expect(longueurs).toEqual([]);
  });

  it('t2 — le code autour d\'une longue chaîne compte : 160 colonnes de code + une chaîne de 300 → signalée à 162', async () => {
    const ligne = `${code(150).slice(0, -1)} + '${'x'.repeat(300)}'.length;`;
    expect(ligne.length - 300).toBe(162);
    const { longueurs } = await lint(`${ligne}\n`);
    expect(longueurs.map((m) => m.message.split(' is ')[0])).toEqual(['Code column 161 of 162', 'Code column 162 of 162']);
  });

  it('une ligne de code de 160 colonnes passe, de 161 est signalée une fois, de 162 deux fois', async () => {
    expect(code(160)).toHaveLength(160);
    expect((await lint(`${code(160)}\n`)).longueurs).toEqual([]);
    expect((await lint(`${code(161)}\n`)).longueurs).toHaveLength(1);
    expect((await lint(`${code(162)}\n`)).longueurs).toHaveLength(2);
  });

  it('t1 — une ligne longue déjà figée qui passe de 332 à 372 colonnes fait monter la clé (le cliquet la signale, L1308)', async () => {
    const mesure = async (n: number) => lireEslint([(await lint(`${code(200)}\n${code(n)}\n`)).r], REPO);
    const avant = await mesure(332);
    const apres = await mesure(372);
    const cle = `eslint|${FICHIER}|cadence/max-len`;
    // la clé est l'excès de colonnes du fichier : (200 - 160) + (332 - 160)
    expect(avant[cle]).toBe(40 + 172);
    expect(comparer(avant, apres).pires).toEqual([
      { cle, avant: 212, apres: 252 },
      { cle: `${cle}|total`, avant: 212, apres: 252 },
    ]);
    expect(comparer(avant, await mesure(332)).pires).toEqual([]);
  });

  it('t1 — raccourcir une ligne longue et en allonger une autre d\'autant de plus fait monter la clé', async () => {
    const mesure = async (a: number, b: number) => lireEslint([(await lint(`${code(a)}\n${code(b)}\n`)).r], REPO);
    expect(comparer(await mesure(200, 300), await mesure(180, 330)).pires.map((p) => p.cle)).toEqual([`eslint|${FICHIER}|cadence/max-len`, `eslint|${FICHIER}|cadence/max-len|total`]);
    expect(comparer(await mesure(200, 300), await mesure(180, 310)).pires).toEqual([]);
  });
});
