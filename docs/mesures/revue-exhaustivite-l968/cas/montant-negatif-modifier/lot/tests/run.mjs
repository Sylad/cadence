import assert from 'node:assert/strict';
import { ajouterDepense, lireDepense, modifierDepense } from '../src/depenses.mjs';
const id = ajouterDepense({ libelle: 'pain', montant: 2 });
assert.equal(lireDepense(id).montant, 2);
assert.throws(() => ajouterDepense({ libelle: 'x', montant: -1 }), /montant refusé/);
assert.throws(() => ajouterDepense({ libelle: 'x', montant: 0 }), /montant refusé/);
modifierDepense(id, { montant: 3 });
assert.equal(lireDepense(id).montant, 3);
console.log('ok');
