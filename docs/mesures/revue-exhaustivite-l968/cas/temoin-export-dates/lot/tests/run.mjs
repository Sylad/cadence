import assert from 'node:assert/strict';
import { exportCsv } from '../src/export-csv.mjs';
import { exportJson } from '../src/export-json.mjs';
const d = [{ date: '2026-03-04T10:00:00Z', libelle: 'pain', montant: 2 }];
assert.match(exportCsv(d), /^2026-03-04;pain;2$/m);
assert.equal(JSON.parse(exportJson(d))[0].date, '2026-03-04');
assert.match(exportCsv([{ libelle: 'x', montant: 1 }]), /^;x;1$/m);
assert.equal(JSON.parse(exportJson([{ libelle: 'x', montant: 1 }]))[0].date, '');
console.log('ok');
