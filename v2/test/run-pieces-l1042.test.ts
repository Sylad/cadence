// L1042 : cadence run armait le hook de lecture sur une pièce que la session ne pouvait pas lire — vécu 03-12 (L1032) : CADENCE_PIECES=[".../cadence-L1032/*"]
// sur un dossier vide, run bloqué en attente avant toute écriture (2,23 $ perdus). La pièce est désormais refusée au lancement : chemin introuvable,
// dossier vide, motif glob sans fichier ; code non nul, message qui nomme la pièce, aucun worktree ni session. Une pièce valide lance comme avant.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import type { Etat } from '../src/run/run.js';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';

const ioTest = (cwd: string) => { const sortie: string[] = []; return { cwd, env: {}, now: () => new Date(), out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l), sortie }; };

/** Lance `cadence run` avec une pièce ; rend le code, la sortie et les appels au faux claude. */
async function lancer(piece: string, prepare: (repo: string) => void = () => {}) {
  const repo = depot(); prepare(repo);
  const io = ioTest(repo), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
  const code = await cmdRun(['travaille', '--piece', piece], io, fauxClaude([commite('fait.txt')], appels));
  return { repo, code, sortie: io.sortie.join('\n'), appels };
}
/** Refus au lancement : rien n'a été créé (ni worktree, ni état, ni branche de run). */
const rienLance = (repo: string, appels: unknown[]) => {
  expect(appels).toHaveLength(0);
  expect(etats(repo)).toHaveLength(0);
  expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
  expect(git(repo, 'branch', '--list', 'cadence/run-*')).toBe('');
};

describe('L1042 — cadence run refuse au lancement une pièce illisible', () => {
  it('1) chemin inexistant : code non nul, la pièce nommée, rien de lancé', async () => {
    const { repo, code, sortie, appels } = await lancer('docs/absente.md');
    expect(code).not.toBe(0);
    expect(sortie).toContain('pièce refusée : docs/absente.md');
    expect(sortie).toContain(join(repo, 'docs/absente.md'));
    expect(sortie).toContain('chemin introuvable');
    rienLance(repo, appels);
  });

  it('2) dossier vide : refusé, nommé', async () => {
    const r = depot(), vide = join(dirname(r), 'cadence-L1032'); mkdirSync(vide);
    const io = ioTest(r), a: unknown[] = [];
    const c = await cmdRun(['travaille', '--piece', vide], io, fauxClaude([commite('fait.txt')], a as never));
    expect(c).not.toBe(0);
    expect(io.sortie.join('\n')).toContain(`pièce refusée : ${vide} : dossier vide`);
    rienLance(r, a);
  });

  it('3) glob qui ne désigne aucun fichier (cas vécu : dossier/* sur un dossier vide ; sous-dossiers seuls) : refusé, nommé', async () => {
    for (const sous of [[], ['a']]) {
      const r = depot(), d = join(dirname(r), 'cadence-L1032'); mkdirSync(d);
      for (const s of sous) mkdirSync(join(d, s));
      const motif = `${d}/*`, io = ioTest(r), a: unknown[] = [];
      const c = await cmdRun(['travaille', '--piece', motif], io, fauxClaude([commite('fait.txt')], a as never));
      expect(c).not.toBe(0);
      expect(io.sortie.join('\n')).toContain(`pièce refusée : ${motif} : le motif ne désigne aucun fichier`);
      rienLance(r, a);
    }
  });

  it('--fond : le refus est dit au lancement, pas dans le journal du veilleur', async () => {
    const r = depot(), io = ioTest(r);
    expect(await cmdRun(['travaille', '--piece', 'absente.md', '--fond'], io)).toBe(1);
    expect(io.sortie.join('\n')).toContain('pièce refusée : absente.md');
    expect(existsSync(join(dirname(r), '.cadence-run'))).toBe(false);
  });

  // L1042 r2 : la pièce n'est plus passée telle quelle — relative, elle l'est en chemin de l'arbre principal (avant : du worktree) ; dossier et glob, en leurs
  // fichiers (avant : le chemin du dossier ou le motif, que le hook ne pouvait jamais voir lu ; v2/test/run-pieces-l1042-r2.test.ts le prouve avec le vrai hook).
  it('pièces valides — fichier, dossier non vide, glob qui trouve : le run lance et intègre comme avant, leurs fichiers passés au hook', async () => {
    const cas: [string, (repo: string) => void, (repo: string) => string, (repo: string) => string][] = [
      ['docs/norme.md', (repo) => { mkdirSync(join(repo, 'docs')); writeFileSync(join(repo, 'docs', 'norme.md'), '# n'); git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'norme'); }, () => 'docs/norme.md', (repo) => join(repo, 'docs', 'norme.md')],
      ['dossier', (repo) => { const d = join(dirname(repo), 'captures'); mkdirSync(d); writeFileSync(join(d, 'a.webp'), 'x'); }, (repo) => join(dirname(repo), 'captures'), (repo) => join(dirname(repo), 'captures', 'a.webp')],
      ['glob', (repo) => { const d = join(dirname(repo), 'cadence-L1032'); mkdirSync(d); writeFileSync(join(d, 'capture.webp'), 'x'); }, (repo) => `${join(dirname(repo), 'cadence-L1032')}/*`, (repo) => join(dirname(repo), 'cadence-L1032', 'capture.webp')],
    ];
    for (const [, prepare, piece, fichier] of cas) {
      const repo = depot(); prepare(repo);
      const io = ioTest(repo), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [], p = piece(repo);
      const code = await cmdRun(['travaille', '--piece', p], io, fauxClaude([commite('fait.txt')], appels));
      expect(io.sortie.join('\n')).not.toContain('pièce refusée');
      expect(code).toBe(0);
      expect(appels).toHaveLength(1);
      const e = etats(repo)[0] as Etat;
      expect(JSON.parse(readFileSync(e.fichier, 'utf8')).etat).toBe('integre');
      expect(JSON.parse(appels[0].env.CADENCE_PIECES!)).toEqual([fichier(repo)]);
    }
  });
});
