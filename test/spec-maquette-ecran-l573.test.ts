import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFiche } from '../src/spec.js';
import { parse } from 'yaml';

// L573 (issue #34) : une fiche peut déclarer `ecran.maquette_ecran` (la page qui dessine les états) à côté de l'index.
// L852 (R3 du retrait des vagues) : le complément de l'index par le programme (completeIndex) est retiré avec les vagues ; reste la fiche.

describe('le constat nomme maquette_ecran (L573)', () => {

  it('checkFiche accepte maquette_ecran (texte) et refuse une valeur qui n\'est pas un texte', () => {
    const doc = parse(readFileSync(join(__dirname, '..', 'templates', 'fiche.yaml'), 'utf8')) as any;
    expect(checkFiche(doc)).toEqual([]);
    doc.ecran.maquette_ecran = 'docs/specs/mon-ecran/ecran.html';
    expect(checkFiche(doc)).toEqual([]);
    doc.ecran.maquette_ecran = 42;
    expect(checkFiche(doc).join('\n')).toContain('ecran.maquette_ecran : texte attendu');
  });
});
