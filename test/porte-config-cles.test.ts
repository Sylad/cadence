import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { commit, gitRepo, tempDir } from './helpers.js';

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, stdio: 'ignore' });

function repoWithRemote() {
  const origin = tempDir();
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = gitRepo();
  commit(dir, 'chore: init');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-q', '-u', 'origin', 'main');
  return dir;
}

describe('cadence.yaml : orchestrate', () => {
  const read = (yaml: string) => {
    const f = join(tempDir(), 'cadence.yaml');
    writeFileSync(f, yaml);
    return () => readPorteConfig(f);
  };
  it('défauts (L855 : la porte ne garde que ses clés vivantes)', () => {
    expect(readPorteConfig('/nope')).toEqual({ prodAccess: false, spec: { dir: 'docs/specs' } });
  });
  it('lit verdict et test ; start, ux, permissionMode, addDirs et timeouts (clés de vague, L855) sont ignorés, plus lus', () => {
    const c = read(`orchestrate:\n  start: python3 scripts/raf.py start {lot}\n  verdict: 'python3 scripts/raf.py note {lot} "revue : {verdict}"'\n  test: npm test\n  ux: http://localhost:4200\n  permissionMode: acceptEdits\n  addDirs: [/tmp/t]\n  timeouts: { implement: 60, review: 10 }\n`)();
    expect(c).toEqual({ verdict: 'python3 scripts/raf.py note {lot} "revue : {verdict}"', test: 'npm test', prodAccess: false, spec: { dir: 'docs/specs' } });
  });
  it('lit build comme test : commande non vide (L75)', () => {
    expect(read('orchestrate:\n  test: npm test\n  build: npm run build\n')()).toMatchObject({ test: 'npm test', build: 'npm run build' });
    expect(read("orchestrate:\n  build: '  '\n")).toThrow(/build/);
  });
  it('clé inconnue : ignorée, plus refusée (L855, Q5) ; valeur invalide d\'une clé connue : erreur nommée', () => {
    expect(read('orchestrate:\n  parallel: 3\n')()).toEqual({ prodAccess: false, spec: { dir: 'docs/specs' } });
    expect(read('orchestrate:\n  timeouts: { implement: 0 }\n')()).toEqual({ prodAccess: false, spec: { dir: 'docs/specs' } });
    expect(read('orchestrate:\n  verdict: ""\n')).toThrow(/orchestrate\.verdict/);
    expect(read('porte:\n  verdict: ""\n')).toThrow(/porte\.verdict/);
  });
});
