import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { testsVertsSansCode } from '../src/test-sans-code.js';

describe('R2 — un test ajouté vert avec et sans le code du lot est refusé', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' }).trim();
  const write = (dir: string, rel: string, text: string) => {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), text);
  };
  const isCode = (f: string) => f.startsWith('src/');
  const isTest = (f: string) => f.startsWith('test/');
  /** Un dépôt de départ (src/a.txt = « old ») puis un lot qui change src/a.txt en « new » et ajoute les tests donnés. */
  function repo(tests: Record<string, string>, extra: (d: string) => void = () => undefined) {
    const d = mkdtempSync(join(tmpdir(), 'l646-'));
    git(d, 'init', '-q', '-b', 'main');
    write(d, 'src/a.txt', 'old');
    write(d, 'test/ancien.test.txt', 'x');
    git(d, 'add', '.');
    git(d, 'commit', '-qm', 'base');
    const start = git(d, 'rev-parse', 'HEAD');
    write(d, 'src/a.txt', 'new');
    for (const [f, t] of Object.entries(tests)) write(d, f, t);
    extra(d);
    git(d, 'add', '.');
    git(d, 'commit', '-qm', 'feat(L1)');
    return { d, start };
  }
  // Le « test » d'essai : un fichier test/*.txt dont le contenu dit ce que le code doit être ; vert si src/a.txt vaut « new ».
  const run = async (command: string, cwd: string) => {
    const file = command.replace('check ', '').replace(/^'(.*)'$/, '$1');
    const want = readFileSync(join(cwd, file), 'utf8').trim();
    const have = readFileSync(join(cwd, 'src/a.txt'), 'utf8').trim();
    return { code: want === 'always' || want === have ? 0 : 1, output: '' };
  };
  const play = (d: string, start: string, over: Partial<Parameters<typeof testsVertsSansCode>[0]> = {}) =>
    testsVertsSansCode({ dir: d, start, isCode, isTest, replay: 'check {files}', run, ...over });

  it('R2 — un test ajouté vert même sans le code du lot (« always ») est refusé', async () => {
    const { d, start } = repo({ 'test/vide.test.txt': 'always' });
    try {
      expect(await play(d, start)).toEqual({ refuses: ['test/vide.test.txt'], ignores: [] });
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('R2 — un test ajouté qui tombe sans le code du lot (rouge avec l’ancien src/a.txt) est gardé', async () => {
    const { d, start } = repo({ 'test/vrai.test.txt': 'new' });
    try {
      expect((await play(d, start)).refuses).toEqual([]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('R2 — seul le test qui ne peut pas échouer est nommé quand deux tests sont ajoutés', async () => {
    const { d, start } = repo({ 'test/vrai.test.txt': 'new', 'test/vide.test.txt': 'always' });
    try {
      expect((await play(d, start)).refuses).toEqual(['test/vide.test.txt']);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('R2 — un code AJOUTÉ par le lot est retiré de l’arbre sans le code (un test vert parce que le fichier manque est refusé)', async () => {
    const { d, start } = repo({ 'test/lit.test.txt': 'new' }, (dir) => write(dir, 'src/b.txt', 'b'));
    const run2 = async (command: string, cwd: string) => ({ code: existsSync(join(cwd, 'src/b.txt')) ? 1 : 0, output: command });
    try {
      expect((await play(d, start, { run: run2 })).refuses).toEqual(['test/lit.test.txt']);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('R2 — un test au nom accentué (git le citerait entre guillemets sans core.quotepath=off) est joué', async () => {
    const { d, start } = repo({ 'test/vidé.test.txt': 'always' });
    try {
      expect((await play(d, start)).refuses).toEqual(['test/vidé.test.txt']);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('R2 — un test qui garde un fichier du lot hors code (gabarit) est rouge sans lui : le gabarit revient aussi à son état de départ, le test n’est pas refusé', async () => {
    const { d, start } = repo({ 'test/gabarit.test.txt': 'gabarit-neuf' }, (dir) => write(dir, 'tpl/g.txt', 'gabarit-neuf'));
    const run3 = async (command: string, cwd: string) => ({ code: existsSync(join(cwd, 'tpl/g.txt')) ? 0 : 1, output: command });
    try {
      expect((await play(d, start, { run: run3 })).refuses).toEqual([]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('R2 — les dépendances de orchestrate.worktreeDeps sont liées dans l’arbre d’essai (node_modules de la racine par défaut)', async () => {
    const { d, start } = repo({ 'test/vide.test.txt': 'always' });
    mkdirSync(join(d, 'frontend/node_modules'), { recursive: true });
    mkdirSync(join(d, 'node_modules'), { recursive: true });
    const seen: string[] = [];
    const run4 = async (command: string, cwd: string) => {
      seen.push(`${existsSync(join(cwd, 'frontend/node_modules'))}/${existsSync(join(cwd, 'node_modules'))}`);
      return { code: 1, output: command };
    };
    try {
      await play(d, start, { run: run4 });
      await play(d, start, { run: run4, deps: ['frontend/node_modules'] });
      expect(seen).toEqual(['false/true', 'true/false']);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('R2 — aucun test ajouté (seulement modifié) : rien à jouer, la commande n’est pas lancée', async () => {
    const { d, start } = repo({ 'test/ancien.test.txt': 'modifié' });
    let called = 0;
    try {
      expect(await play(d, start, { run: async () => ((called += 1), { code: 0, output: '' }) })).toEqual({ refuses: [], ignores: [] });
      expect(called).toBe(0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('R2 — aucun fichier de code changé par le lot : le contrôle ne dit rien (pas de « sans le code » à comparer)', async () => {
    const d = mkdtempSync(join(tmpdir(), 'l646-'));
    try {
      git(d, 'init', '-q', '-b', 'main');
      write(d, 'src/a.txt', 'old');
      git(d, 'add', '.');
      git(d, 'commit', '-qm', 'base');
      const start = git(d, 'rev-parse', 'HEAD');
      write(d, 'test/seul.test.txt', 'always');
      git(d, 'add', '.');
      git(d, 'commit', '-qm', 'test(L1)');
      expect(await play(d, start)).toEqual({ refuses: [], ignores: [] });
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('R2 — au-delà de la borne de fichiers, les derniers ne sont pas joués et sont rendus dans « ignores »', async () => {
    const { d, start } = repo({ 'test/a.test.txt': 'always', 'test/b.test.txt': 'always', 'test/c.test.txt': 'always' });
    try {
      const r = await play(d, start, { max: 2 });
      expect(r.refuses).toEqual(['test/a.test.txt', 'test/b.test.txt']);
      expect(r.ignores).toEqual(['test/c.test.txt']);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('R2 — l’arbre de lot n’est pas touché et le worktree d’essai est retiré', async () => {
    const { d, start } = repo({ 'test/vide.test.txt': 'always' });
    try {
      await play(d, start);
      expect(git(d, 'status', '--porcelain')).toBe('');
      expect(git(d, 'worktree', 'list').split('\n')).toHaveLength(1);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
  it('R2 — une commande qui ne peut pas être lancée (code 127) n’est pas un test vert : rien n’est refusé', async () => {
    const { d, start } = repo({ 'test/x.test.txt': 'always' });
    try {
      expect((await play(d, start, { run: async () => ({ code: 127, output: 'introuvable' }) })).refuses).toEqual([]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
