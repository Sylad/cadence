import assert from 'node:assert/strict';
import { lireDuree } from '../src/duree.mjs';
assert.equal(lireDuree('90s'), 90);
assert.equal(lireDuree('5m'), 300);
assert.equal(lireDuree(30), 30);
console.log('ok');
