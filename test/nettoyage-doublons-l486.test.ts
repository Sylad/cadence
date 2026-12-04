import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { readLockJson } from '../src/session/state.js';

describe('L486 — lecture commune d’un verrou', () => {
  const dir = mkdtempSync(join(tmpdir(), 'l486-'));
  const lire = (texte: string | null) => {
    const f = join(dir, 'x.lock');
    if (texte !== null) writeFileSync(f, texte);
    else rmSync(f, { force: true });
    return readLockJson<{ pid: number }>(f, (r) => ({ pid: Number(r.pid) }), { pid: 0 });
  };

  it('D3 — absent : null ; lisible : le contenu et l’âge ; pas du JSON ou null : illisible', () => {
    expect(lire(null)).toBeNull();
    expect(lire('{"pid":42}')).toMatchObject({ pid: 42, ageMs: expect.any(Number) });
    expect(lire('{"pid":42}')?.unreadable).toBeUndefined();
    expect(lire('pas du json')).toMatchObject({ pid: 0, unreadable: true });
    expect(lire('null')).toMatchObject({ pid: 0, unreadable: true });
    rmSync(dir, { recursive: true, force: true });
  });
});
