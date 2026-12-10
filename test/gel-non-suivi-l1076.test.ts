// L1076 (revue r3 de L1070) : un hook refuse le commit de gel, la porte écrit la base non suivie, la cible la reçoit pendant la porte : le rebase cassait
// (« untracked working tree files would be overwritten »). retirerGelsNonSuivis retire, avant le rebase, la seule base du formatage que la cible porte.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { retirerGelsNonSuivis } from '../scripts/gel-du-run.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
const BASE = '.cadence/analyse/format-ruff.json';
const ecrire = (r: string, f: string, texte: string) => { mkdirSync(join(r, f, '..'), { recursive: true }); writeFileSync(join(r, f), texte); };
afterAll(() => cleanupTempDirs());

/** main et un worktree `lot` (un commit) ; dans le worktree, `nonSuivis` écrits sans être suivis ; puis main reçoit `surMain` (un commit du lead). */
function scene(nonSuivis: Record<string, string>, surMain: Record<string, string>): { repo: string; wt: string } {
  const repo = tempDir();
  git(repo, 'init', '-q', '-b', 'main');
  ecrire(repo, 'a.txt', 'a\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'base');
  const wt = join(tempDir(), 'wt');
  git(repo, 'worktree', 'add', '-q', '-b', 'lot', wt, 'main');
  ecrire(wt, 'b.txt', 'b\n'); git(wt, 'add', '-A'); git(wt, 'commit', '-qm', 'feat(L9): b');
  for (const [f, t] of Object.entries(nonSuivis)) ecrire(wt, f, t);
  for (const [f, t] of Object.entries(surMain)) ecrire(repo, f, t);
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'chore: le lead');
  return { repo, wt };
}
const rebase = (wt: string, sur: string) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'rebase', '-q', sur], { cwd: wt, encoding: 'utf8' });

describe('L1076 — la base de formatage non suivie ne casse plus le rebase', () => {
  it('le défaut : sans le retrait, git refuse le rebase sur une base non suivie que la cible porte', () => {
    const { wt } = scene({ [BASE]: '{"x|format":1}\n' }, { [BASE]: '{"x|format":1}\n' });
    const r = rebase(wt, 'main');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/untracked working tree files would be overwritten/);
  });

  it('identique à celle de la cible : retirée, dite « identique », le rebase passe et la base suivie est celle de la cible', () => {
    const { wt } = scene({ [BASE]: '{"x|format":1}\n' }, { [BASE]: '{"x|format":1}\n' });
    const sha = git(wt, 'rev-parse', '--short', 'main');
    expect(retirerGelsNonSuivis(wt, 'main')).toEqual([`base de formatage non suivie retirée avant le rebase (L1076) : ${BASE} — ${sha} la porte déjà, versionnée, identique`]);
    expect(rebase(wt, 'main').status).toBe(0);
    expect([git(wt, 'status', '--porcelain'), readFileSync(join(wt, BASE), 'utf8')]).toEqual(['', '{"x|format":1}\n']);
  });

  it('différente (même mesure, autre écriture ; ou autre mesure) : retirée quand même, la ligne dit que celle de la cible fait foi', () => {
    const { wt } = scene({ [BASE]: '{\n  "x|format": 1\n}\n' }, { [BASE]: '{"x|format":1}' });
    expect(retirerGelsNonSuivis(wt, 'main')[0]).toMatch(/, différente de celle du worktree : celle de la cible fait foi$/);
    expect(rebase(wt, 'main').status).toBe(0);
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe('{"x|format":1}');
  });

  it('la cible ne porte pas la base : elle reste au worktree, rien n\'est dit, le rebase passe', () => {
    const { wt } = scene({ [BASE]: '{}\n' }, { 'c.txt': 'c\n' });
    expect(retirerGelsNonSuivis(wt, 'main')).toEqual([]);
    expect(existsSync(join(wt, BASE))).toBe(true);
    expect(rebase(wt, 'main').status).toBe(0);
    expect(git(wt, 'status', '--porcelain', '--untracked-files=all')).toBe(`?? ${BASE}`);
  });

  it('seule la base du formatage est retirée : une autre base d\'outil, un voisin de nom proche ou un brouillon que la cible porte aussi restent (le rebase le dira)', () => {
    const autres = { '.cadence/analyse/lint.json': '{}\n', '.cadence/analyse/format-ruff.json.bak': '{}\n', '.cadence/analyse/x/format-ruff.json': '{}\n', 'notes.txt': 'n\n' };
    const { wt } = scene({ ...autres, [BASE]: '{}\n' }, { ...autres, [BASE]: '{}\n' });
    expect(retirerGelsNonSuivis(wt, 'main')).toHaveLength(1);
    for (const f of Object.keys(autres)) expect(existsSync(join(wt, f)), f).toBe(true);
    expect(existsSync(join(wt, BASE))).toBe(false);
  });

  it('une base suivie (commit de gel passé) n\'est jamais touchée ; une cible illisible ne retire rien', () => {
    const { wt } = scene({}, { [BASE]: '{}\n' });
    ecrire(wt, BASE, '{"y|format":1}\n'); git(wt, 'add', '-A'); git(wt, 'commit', '-qm', 'chore(L9): gel');
    expect(retirerGelsNonSuivis(wt, 'main')).toEqual([]);
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe('{"y|format":1}\n');
    const s = scene({ [BASE]: '{}\n' }, { [BASE]: '{}\n' });
    expect(retirerGelsNonSuivis(s.wt, 'inconnue')).toEqual([]);
    expect(existsSync(join(s.wt, BASE))).toBe(true);
  });

  it('la cible est lue une fois : si elle avance après le retrait, le rebase vise le sha vu (celui que le run passe), pas une base arrivée après', () => {
    const { repo, wt } = scene({ [BASE]: '{}\n' }, { 'c.txt': 'c\n' });
    const vue = git(repo, 'rev-parse', 'main');
    expect(retirerGelsNonSuivis(wt, vue)).toEqual([]); // la base n'est pas encore sur la cible vue : gardée
    ecrire(repo, BASE, '{}\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'chore: base arrivée en retard');
    expect(rebase(wt, vue).status).toBe(0); // le rebase sur la cible vue passe, la base reste à la porte
    const suivante = git(repo, 'rev-parse', 'main'); // le tour suivant (rebase de plus) la retire, puis passe
    expect(retirerGelsNonSuivis(wt, suivante)).toHaveLength(1);
    expect(rebase(wt, suivante).status).toBe(0);
  });

  it('enchaînement complet : le hook refuse le commit de gel, la base est laissée non suivie (la porte l\'écrit), la cible la reçoit, retrait puis rebase verts', () => {
    const { repo, wt } = scene({}, { 'c.txt': 'c\n' });
    writeFileSync(join(repo, '.git/hooks/pre-commit'), '#!/bin/sh\ngit diff --cached --name-only | grep -q format-ruff && { echo "hook : non" >&2; exit 1; }\nexit 0\n');
    chmodSync(join(repo, '.git/hooks/pre-commit'), 0o755);
    ecrire(wt, BASE, '{}\n'); // écrite par la session (cadence analyse) : non retirée par le refus
    git(wt, 'add', BASE);
    expect(spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'gel'], { cwd: wt }).status).not.toBe(0);
    git(wt, 'reset', '-q', '--', BASE);
    expect(git(wt, 'status', '--porcelain', '--untracked-files=all')).toBe(`?? ${BASE}`);
    writeFileSync(join(repo, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 0\n'); // l'autre lot, lui, commite sa base
    ecrire(repo, BASE, '{}\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'chore: base par un autre lot');
    expect(rebase(wt, 'main').status).not.toBe(0);
    expect(retirerGelsNonSuivis(wt, 'main')).toHaveLength(1);
    expect(rebase(wt, 'main').status).toBe(0);
    expect(git(wt, 'status', '--porcelain')).toBe('');
  });
});
