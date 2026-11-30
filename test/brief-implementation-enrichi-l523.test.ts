import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { tempDir } from './helpers.js';
import { writeJournal, writeWave } from './perf-helpers.js';
import { journauxDeVague } from './journaux-de-vague.js';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const implement = read('../templates/orchestrate/implement.md');
const GRILLE = 'Grid of the code-reviewer (L523)';
const paragraph = (titre: string) => implement.slice(implement.indexOf(titre)).split('\n\n')[0]!;
const bloc = paragraph(GRILLE);

describe('L523 — la grille dans le brief implement', () => {

  it('R1 — la grille du brief reprend les familles de l\'étape 6 de agents/code-reviewer.md', () => {
    const reviewer = read('../agents/code-reviewer.md');
    for (const [dansAgent, dansBrief] of [['a test that cannot fail', 'cannot fail'], ['a duplicated block', 'duplicated block'], ['dead code', 'dead code'], ['errors swallowed', 'error swallowed'], ['inputs trusted', 'input trusted'], ['a written convention of the project', 'written convention of the project'], ['documentation that does not follow', 'documentation that does not follow']]) {
      expect(reviewer, dansAgent).toContain(dansAgent);
      expect(bloc, dansBrief).toContain(dansBrief);
    }
  });

  it('R2 — le bloc renvoie à l\'étape edge cases de la ligne 24 sans reprendre le marqueur [L447]', () => {
    expect(bloc).toContain('edge cases');
    expect(bloc).not.toContain('[L447]');
    expect(implement.split('[L447]').length - 1).toBe(1);
  });

  it('R2 — le brief implement ordonne d\'écrire d\'abord les tests des cas limites et de les voir échouer avant le code', () => {
    expect(bloc).toMatch(/write its test BEFORE the first line of code/);
    expect(bloc).toMatch(/see it fail for the right reason/);
    expect(bloc.indexOf('BEFORE the first line of code')).toBeLessThan(bloc.indexOf('then code'));
    for (const cas of ['empty', 'absent', 'twice', 'wrong order', 'wrong type', 'refused', 'real shape of the data', 'other callers']) expect(bloc, cas).toContain(cas);
  });

  it('R2 — le brief garde le cas hors fiche sous nonVerifie ou choix', () => {
    expect(bloc).toMatch(/neither coded nor tested/);
    expect(bloc).toContain('"nonVerifie" or "choix"');
  });

  it('R3 — le brief implement demande de relire le diff contre la grille avant le dernier commit et d\'écrire les points non tenus sous choix ou nonVerifie', () => {
    expect(bloc).toMatch(/Before your last commit, re-read your diff against this grid/);
    expect(bloc).toMatch(/point you do not hold goes under "choix" or "nonVerifie"/);
  });

  it('R12 — le bloc de la grille est un paragraphe séparé, entre Limits and rules et Real walkthrough', () => {
    const paragraphes = implement.split('\n\n');
    const i = paragraphes.findIndex((p) => p.startsWith(GRILLE));
    expect(i).toBeGreaterThan(0);
    expect(paragraphes[i - 1]).toMatch(/^Limits and rules, before the walkthrough/);
    expect(paragraphes[i + 1]).toMatch(/^Real walkthrough/);
  });

  it('R12 — implement.md contient [L447] une seule fois et la section Self-check aucune', () => {
    expect(implement.split('[L447]').length - 1).toBe(1);
    expect(paragraph('Self-check before handing back')).not.toContain('[L447]');
    expect(paragraph('Limits and rules, before the walkthrough')).toContain('[L447]');
  });

  it('R12 — la ligne Auto-verification garde ses cinq termes et désigne le bloc, la grille n\'est pas recopiée dessus', () => {
    const ligne = paragraph('Auto-verification once the tests are green');
    for (const mot of ['code bug', 'architecture drift', 'docs/architecture.md', 'edge cases', 'one test per changed behaviour']) expect(ligne, mot).toContain(mot);
    expect(ligne).toContain(GRILLE);
    expect(ligne).not.toContain('dead code');
  });
});

describe('L523 — le programme range la lecture (R6, R7, R9)', () => {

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

  it('R11 — le README décrit la grille du brief implement et la lecture transmise par le précheck', () => {
    expect(readme).toMatch(/grid of the code-reviewer/i);
    expect(readme).toMatch(/pre-check.{0,60}reading|reading.{0,60}pre-check/i);
    const doc = read('../docs/orchestrate-spec.md');
    expect(doc).toContain(GRILLE);
    expect(doc).toContain('precheckLu');
    expect(doc).toMatch(/`lu`/);
  });

  it('R11 — le CHANGELOG cite L523', () => {
    const non = read('../CHANGELOG.md').split('## [1.36.0]')[0]!;
    expect(non).toContain('L523');
    expect(non).toContain('precheckLu');
  });
});
