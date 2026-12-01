import assert from 'node:assert/strict';
import { lireDuree } from '../src/duree.mjs';
assert.equal(lireDuree('90s'), 90);
assert.equal(lireDuree('5m'), 300);
assert.equal(lireDuree('2h'), 7200);
assert.throws(() => lireDuree('2j'));
console.log('ok');
