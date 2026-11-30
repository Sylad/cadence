import { afterEach, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { readOrchestrateConfig } from '../src/config.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

describe('L639 — lecture de gate.overflow dans un vrai cadence.yaml (R12, R13)', () => {
  const read = (gate: string) => {
    const file = join(tempDir(), 'cadence.yaml');
    writeFileSync(file, `orchestrate:\n  test: npx vitest run\n  gate:\n${gate}`);
    return () => readOrchestrateConfig(file);
  };
  const MSG = 'orchestrate.gate.overflow : destination ssh attendue (une chaîne sans espace, ne commençant pas par « - »)';

  it('R13 — overflow numérique, liste ou tabulation : refusé avec le message exact', () => {
    for (const v of ['42', '[box]', '"a\\tb"', '"-oProxyCommand=x"', '" "']) expect(read(`    overflow: ${v}\n`), v).toThrow(MSG);
  });

  it('R13 — overflow entouré d\'espaces : rogné comme host', () => {
    expect(read('    overflow: "  box  "\n')().gate?.overflow).toBe('box');
  });

  it('R12 — host: null avec overflow : lu comme overflow seul', () => {
    const c = read('    host: null\n    overflow: box\n')();
    expect(c.gate).toEqual({ overflow: 'box' });
  });

  it('R12 — overflow: null avec host : lu comme host seul', () => {
    expect(read('    host: box\n    overflow: null\n')().gate).toEqual({ host: 'box' });
  });
});
