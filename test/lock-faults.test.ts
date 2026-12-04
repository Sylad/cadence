import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './helpers.js';

// Les appels système sont interceptés pour provoquer les pannes : un système de fichiers sans liens physiques, et un
// verrou remplacé par un autre porteur entre sa lecture et son renommage.
const hooks = vi.hoisted(() => ({
  link: null as null | NodeJS.ErrnoException,
  beforeRename: null as null | ((from: string) => void),
}));
vi.mock('node:fs', async (orig) => {
  const fs = await orig<typeof import('node:fs')>();
  return {
    ...fs,
    linkSync: (a: string, b: string) => {
      if (hooks.link) throw hooks.link;
      return fs.linkSync(a, b);
    },
    renameSync: (a: string, b: string) => {
      const h = hooks.beforeRename;
      hooks.beforeRename = null;
      h?.(a);
      return fs.renameSync(a, b);
    },
  };
});

const { linkNewFile } = await import('../src/session/state.js');

const dir = tempDir();
afterEach(() => {
  hooks.link = null;
  hooks.beforeRename = null;
});

const errno = (code: string) => Object.assign(new Error(code), { code });

describe('linkNewFile : seul EEXIST veut dire « déjà là »', () => {
  it('EEXIST : false, aucun fichier temporaire ne traîne', () => {
    const f = join(dir, 'exists');
    writeFileSync(f, 'a');
    expect(linkNewFile(f, 'b', 't')).toBe(false);
    expect(readFileSync(f, 'utf8')).toBe('a');
    expect(readdirSync(dir).filter((n) => n.startsWith('exists.'))).toEqual([]);
  });

  it.each(['EPERM', 'EMLINK', 'ENOSYS', 'EACCES'])('%s : relancée, pas prise pour un verrou tenu', (code) => {
    const f = join(dir, `nolink-${code}`);
    hooks.link = errno(code);
    expect(() => linkNewFile(f, 'x', 't')).toThrow(code);
    expect(existsSync(f)).toBe(false);
    expect(readdirSync(dir).filter((n) => n.startsWith(`nolink-${code}.`))).toEqual([]);
  });
});
