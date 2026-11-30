import { describe, expect, it } from 'vitest';
import { parseOrchestrateArgs } from '../src/orchestrate/command-args.js';

import { waveReadsControl } from '../src/orchestrate/snapshot.js';
import { RunStore } from '../src/orchestrate/state.js';
import { tempDir } from './helpers.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

describe('arguments', () => {
  it('--drop <projet:lot> et --stop-after-current', () => {
    expect(parseOrchestrateArgs(['--drop', 'ccc:L29', '--wave', 'w1'])).toMatchObject({ drop: [{ project: 'ccc', lot: 'L29' }], wave: 'w1', stopAfterCurrent: false });
    expect(parseOrchestrateArgs(['--stop-after-current'])).toMatchObject({ stopAfterCurrent: true, drop: [] });
    expect(() => parseOrchestrateArgs(['--drop'])).toThrow(/attend une valeur/);
  });
});

describe('demandes en cours de vague (RunStore)', () => {
  it('les demandes s\'ajoutent au dossier de la vague et se relisent ; sans demande : rien', () => {
    const store = new RunStore(tempDir(), 'w1');
    expect(store.control()).toEqual({ drops: [], stopAfterCurrent: false });
    store.requestDrop('ccc:L29');
    store.requestStopAfterCurrent();
    store.requestDrop('ccc:L30');
    expect(store.control()).toEqual({ drops: ['ccc:L29', 'ccc:L30'], stopAfterCurrent: true });
    store.clearStopRequest(); // --resume : l'arrêt s'efface, les retraits restent
    expect(store.control()).toEqual({ drops: ['ccc:L29', 'ccc:L30'], stopAfterCurrent: false });
    expect(store.lots()).toEqual([]); // le fichier de demandes n'est pas pris pour un lot
  });
});

describe('vague d\'avant L79 (L79, revue)', () => {

  it('un instantané qui connaît control.log, ou pas d\'instantané : pas d\'avertissement', async () => {
    const dir = tempDir();
    expect(waveReadsControl(dir)).toBe(true);
    mkdirSync(join(dir, 'tool', 'bin'), { recursive: true });
    mkdirSync(join(dir, 'tool', 'dist', 'orchestrate'), { recursive: true });
    writeFileSync(join(dir, 'tool', 'bin', 'cadence.js'), '');
    writeFileSync(join(dir, 'tool', 'dist', 'orchestrate', 'state.js'), "join(this.dir, 'control.log')\n");
    expect(waveReadsControl(dir)).toBe(true);
  });
});
