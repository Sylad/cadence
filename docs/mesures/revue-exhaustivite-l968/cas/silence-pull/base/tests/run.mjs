import assert from 'node:assert/strict';
import { pousser, synchroniser, tirer } from '../src/commandes.mjs';
const vu = [];
assert.equal(synchroniser('d', {}, (m) => vu.push(m)), 'synchronisé');
assert.equal(pousser('d', {}, (m) => vu.push(m)), 'poussé');
assert.equal(tirer('d', {}, (m) => vu.push(m)), 'tiré');
assert.equal(vu.length, 3);
console.log('ok');
