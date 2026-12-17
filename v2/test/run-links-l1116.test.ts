// L1116 (D-78) : un cadence run voit, dans son worktree, les dossiers non suivis que run.links déclare (docs/refdocs de maritime), liés vers l'arbre
// principal ; ce qu'il y acquiert reste au dépôt après la fin du run, rien n'en est commité ; une clé mal formée est refusée avant le worktree.
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';

const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const commit = (repo: string, m: string) => { git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', m); };

describe('L1116 : run.links dans le worktree du run', () => {
  it('le cache du dépôt vu par la session et la porte ; un document acquis par la session reste dans l\'arbre principal, rien n\'est commité', () => {
    const repo = depot();
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f docs/refdocs/norme.pdf && test -f docs/refdocs/acquis.pdf\nrun:\n  links: [docs/refdocs]\n');
    writeFileSync(join(repo, '.gitignore'), 'node_modules\ndocs/refdocs\n');
    commit(repo, 'links');
    mkdirSync(join(repo, 'docs', 'refdocs'), { recursive: true });
    writeFileSync(join(repo, 'docs', 'refdocs', 'norme.pdf'), 'norme');
    const { l, out } = io(), vus: string[] = [];
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([(cwd) => {
      vus.push(readFileSync(join(cwd, 'docs', 'refdocs', 'norme.pdf'), 'utf8'));
      writeFileSync(join(cwd, 'docs', 'refdocs', 'acquis.pdf'), 'acquis');
      commite('fait.txt')(cwd);
    }]), out });
    expect(vus).toEqual(['norme']);
    expect(relire(e).etat).toBe('integre');
    expect(l).toContain(`cadence run ${e.id} : dossiers de l'arbre principal liés (run.links) : docs/refdocs — ce que le run y écrit va dans l'arbre principal`);
    expect(readFileSync(join(repo, 'docs', 'refdocs', 'acquis.pdf'), 'utf8')).toBe('acquis');
    expect(lstatSync(join(repo, 'docs', 'refdocs')).isDirectory()).toBe(true);
    expect(git(repo, 'ls-files', 'docs')).toBe('');
    expect(existsSync(e.worktree)).toBe(false); // le lien ignoré ne rend pas le worktree « non propre » : retiré à la fin, le cache gardé
  });

  it('run.links mal formée : refusée avant le worktree, aucune session', () => {
    const repo = depot();
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: true\nrun:\n  links: [../voisin]\n');
    commit(repo, 'links');
    const appels: unknown[] = [];
    expect(() => executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out: () => {} }))
      .toThrow(/run\.links\[0\] : « \.\.\/voisin » sort du dépôt/);
    expect(appels).toHaveLength(0);
    expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
    expect(existsSync(join(repo, '..', 'voisin'))).toBe(false);
  });
});
