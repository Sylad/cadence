import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { tempDir } from './helpers.js';
import { writeJournal, writeWave } from './perf-helpers.js';
import { journauxDeVague } from './journaux-de-vague.js';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const GRILLE = 'Grid of the code-reviewer (L523)';

describe('L523 — la mesure et la documentation (R10, R11)', () => {
  const DOC = '../docs/mesures/brief-implementation-enrichi-avant-apres.md';
  const mesure = read(DOC);
  const readme = read('../README.md');

  it('R10 — le document de mesure nomme scripts/temps-d-un-lot.mjs, les trois mesures et la borne par création de vague', () => {
    expect(mesure).toContain('scripts/temps-d-un-lot.mjs');
    for (const m of ['passes par lot', 'bug-code', 'dérive d\'architecture', 'allers-retours de lecture']) expect(mesure, m).toContain(m);
    expect(mesure).toMatch(/`<borne>` à relever/);
    expect(mesure).toMatch(/date de création de la vague/);
    expect(mesure).toMatch(/vague à cheval/);
  });

  it('R10 — la ligne « après » du document est un emplacement à renseigner, sans chiffre', () => {
    const apres = /^\| Après[^\n]*$/m.exec(mesure)?.[0];
    expect(apres, 'ligne Après').toBeDefined();
    expect(apres).toContain('à renseigner');
    expect(apres).not.toMatch(/\d/);
  });

  it('R10 — la ligne « avant » reprend 52 %, 223, 10 % et 13,4', () => {
    const avant = /^\| Avant[^\n]*$/m.exec(mesure)?.[0];
    expect(avant, 'ligne Avant').toBeDefined();
    for (const chiffre of ['52 %', '223', '10 %', '13,4']) expect(avant, chiffre).toContain(chiffre);
  });

  it('R10 — le README renvoie au document de mesure avant/après de L523', () => {
    expect(readme).toContain('docs/mesures/brief-implementation-enrichi-avant-apres.md');
  });

  it('R11 — le CHANGELOG cite L523', () => {
    const non = read('../CHANGELOG.md').split('## [1.36.0]')[0]!;
    expect(non).toContain('L523');
    expect(non).toContain('precheckLu');
  });
});

describe('L523 — corrections lit le journal (L856 : seul cas gardé, les briefs de vague sont retirés)', () => {
  it('R9 — cadence corrections lit toujours precheckVerdict d\'un journal portant precheckLu', () => {
    const runs = tempDir();
    writeWave(runs, 'w1');
    writeJournal(runs, 'w1', 'proj', 'L1', { precheck: 'partiel', steps: [{ kind: 'precheck' }, { kind: 'implement' }] });
    const fichier = join(runs, 'w1', 'proj--L1.json');
    const brut = JSON.parse(readFileSync(fichier, 'utf8'));
    writeFileSync(fichier, JSON.stringify({ ...brut, precheckLu: 'a.ts:1' }));
    const [j] = journauxDeVague(runs);
    expect(j!.precheck).toBe('partiel');
  });
});
