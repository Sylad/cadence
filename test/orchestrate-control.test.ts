import { describe, expect, it } from 'vitest';
import { RunStore } from '../src/orchestrate/state.js';
import { tempDir } from './helpers.js';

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
