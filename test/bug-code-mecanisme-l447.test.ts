import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const MARQUEUR = '[L447]';
const count = (text: string) => text.split(MARQUEUR).length - 1;
const mesure = read('../docs/mesures/bug-code-2026-10-30.md');

// L856 : les emplacements de R8 (brief implement, auto-vérification, fiche spec-back) sont retirés avec les gabarits des vagues.

describe('R8 — un seul mécanisme, au maillon désigné', () => {

  it('R8 — le document contient le tableau des sous-causes et le protocole de mesure', () => {
    for (const s of ['cas limite', 'test cassé', 'contrat mal lu', 'appelant oublié', 'affirmation fausse', 'test vide', 'autre']) expect(mesure, s).toContain(`| ${s} |`);
    expect(mesure).toContain('Protocole de mesure sur deux fenêtres');
    expect(mesure).toContain('Part conforme du premier coup');
    expect(mesure).toContain('| F2 (après) |');
  });

  it('R8 — la ligne « Avant » du protocole compte les passes classées, pas toutes les passes (sans revue exclues)', () => {
    const total = Number(/(\d+) passes de correction/.exec(mesure)?.[1]);
    const avant = /^\| Avant : [^|]*\| (\d+) \| (\d+) \((\d+) %\)/m.exec(mesure);
    expect(avant, 'ligne Avant').not.toBeNull();
    const [classees, bug, part] = [Number(avant![1]), Number(avant![2]), Number(avant![3])];
    expect(classees).toBeLessThan(total);
    expect(part).toBe(Math.round((100 * bug) / classees));
  });

  it('R8 — la ligne « Avant » porte la part conforme du premier coup relevée le 30-10', () => {
    const avant = /^\| Avant : .*$/m.exec(mesure)![0];
    expect(avant).toMatch(/\| 56 % \(/);
    expect(avant).not.toContain('à relever');
  });

  it('R11 — la fenêtre suivante part de la mise en service de la liste, pas de l\'heure du commit', () => {
    expect(mesure).toContain('mise en service');
    expect(mesure).not.toContain('heure du commit');
  });

  it('R8 — le document ne promet pas un accord du modèle que aucune commande ne calcule', () => {
    expect(mesure).not.toContain('(`--sample`) le donnerait');
    expect(mesure).toContain('n\'est pas calculé');
  });

});

describe('R11 — le brief implement garde un seul bloc', () => {

  it('R11 — le document de mesure date le départ de la fenêtre et dit que L428 et L447 sont mesurés ensemble', () => {
    expect(mesure).toMatch(/lignes « après » de L428 .*sont vides/);
    expect(mesure).toContain('L428 et L447 ensemble');
    expect(mesure).toContain('2026-10-30');
  });
});
