import { afterEach, describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const yamlWith = (gate: string): string => {
  const dir = tempDir();
  const file = join(dir, 'cadence.yaml');
  writeFileSync(file, `orchestrate:\n  test: npm test\n  gate:\n    host: box\n${gate}`);
  return file;
};

describe('L624 — gate.maxParallel, la borne des portes simultanées sur l\'hôte', () => {
  it('R4 — un entier positif est lu ; absent, la clé reste absente (le défaut se pose à l\'usage)', () => {
    expect(readPorteConfig(yamlWith('    maxParallel: 3\n')).gate?.maxParallel).toBe(3);
    expect(readPorteConfig(yamlWith('')).gate?.maxParallel).toBeUndefined();
  });

  it.each(['0', '-1', '1.5', '"2"', 'true', '[]'])('R4 — %s est refusé, la clé nommée', (v) => {
    expect(() => readPorteConfig(yamlWith(`    maxParallel: ${v}\n`))).toThrow(/orchestrate\.gate\.maxParallel : entier positif attendu/);
  });

  it('R4 — maxParallel seul (sans host) ne déclare pas de porte : readsPlan reste refusé comme avant', () => {
    const dir = tempDir();
    const file = join(dir, 'cadence.yaml');
    writeFileSync(file, 'orchestrate:\n  gate:\n    maxParallel: 2\n');
    expect(readPorteConfig(file).gate).toEqual({ maxParallel: 2 });
  });
});
