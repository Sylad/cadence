// L1116 (D-78) : run.links de cadence.yaml, les dossiers non suivis de l'arbre principal (docs/refdocs de maritime) liés par un lien symbolique dans
// le worktree d'un run, comme node_modules et .venv y sont liés en dur : le run voit le cache du dépôt et ce qu'il acquiert y va (porte qa-drift rouge
// les 08 et 09-12, document de référence posé dans les captures du run). Jamais un lien que git commiterait, jamais un écrasement de ce que le commit a.
import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copierDeps } from '../scripts/copie-run.mjs';
import { lireLiens, lireRegeneration } from '../scripts/regeneration.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...a: string[]) => {
  const r = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')} : ${r.stderr}`);
  return r.stdout.trim();
};
const lien = (p: string) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };

/** Un dépôt dont .gitignore porte `ignore`, un cache docs/refdocs non suivi avec norme.pdf, et le worktree d'un run à côté. */
function arbres(ignore = 'docs/refdocs\n', avant?: (repo: string) => void): { repo: string; wt: string } {
  const repo = tempDir(), wt = join(tempDir(), 'run');
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, '.gitignore'), ignore);
  mkdirSync(join(repo, 'docs'));
  writeFileSync(join(repo, 'docs', 'index.md'), '# docs\n');
  avant?.(repo);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'init');
  mkdirSync(join(repo, 'docs', 'refdocs'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'refdocs', 'norme.pdf'), 'norme');
  git(repo, 'worktree', 'add', '-q', '-b', 'cadence/run-x', wt, 'HEAD');
  return { repo, wt };
}
const run = { links: ['docs/refdocs'] };

describe('L1116 : run.links lié dans le worktree du run', () => {
  it('lien symbolique vers le chemin de l\'arbre principal (pas une copie) ; une écriture du run va dans le cache ; git status du worktree vide ; dit', () => {
    const { repo, wt } = arbres();
    const l = copierDeps(repo, wt, undefined, run);
    expect(l).toEqual(['dossiers de l\'arbre principal liés (run.links) : docs/refdocs — ce que le run y écrit va dans l\'arbre principal']);
    expect(readlinkSync(join(wt, 'docs', 'refdocs'))).toBe(join(repo, 'docs', 'refdocs'));
    expect(readFileSync(join(wt, 'docs', 'refdocs', 'norme.pdf'), 'utf8')).toBe('norme');
    writeFileSync(join(wt, 'docs', 'refdocs', 'acquis.pdf'), 'acquis');
    expect(readFileSync(join(repo, 'docs', 'refdocs', 'acquis.pdf'), 'utf8')).toBe('acquis');
    expect(git(wt, 'status', '--porcelain', '--untracked-files=all')).toBe('');
  });

  it('sans la clé : rien de lié, aucune ligne (rien n\'est deviné)', () => {
    const { repo, wt } = arbres();
    expect(copierDeps(repo, wt)).toEqual([]);
    expect(existsSync(join(wt, 'docs', 'refdocs'))).toBe(false);
  });

  it('motif .gitignore à barre finale (« docs/refdocs/ ») : git verrait le lien non suivi, il n\'est pas posé, et la ligne dit le remède', () => {
    const { repo, wt } = arbres('docs/refdocs/\n');
    const l = copierDeps(repo, wt, undefined, run);
    expect(l).toEqual(['⚠ run.links : docs/refdocs non lié, git ne l\'ignore pas dans le worktree (un commit du run emporterait le lien) : '
      + 'écrire « docs/refdocs » sans barre finale dans .gitignore, un motif « docs/refdocs/ » ne couvre pas un lien']);
    expect(lien(join(wt, 'docs', 'refdocs'))).toBe(false);
    expect(git(wt, 'status', '--porcelain', '--untracked-files=all')).toBe('');
  });

  it('absent ou lien mort dans l\'arbre principal : non lié, dit, rien n\'est créé dans l\'arbre principal', () => {
    const { repo, wt } = arbres('docs/refdocs\ncache\nmort\n');
    symlinkSync(join(repo, 'nulle-part'), join(repo, 'mort'));
    const l = copierDeps(repo, wt, undefined, { links: ['cache', 'mort'] });
    expect(l).toEqual([
      `⚠ run.links : cache non lié, absent de l'arbre principal ${repo} (rien n'y est créé)`,
      `⚠ run.links : mort non lié, lien mort dans l'arbre principal ${repo}`,
    ]);
    expect(existsSync(join(repo, 'cache'))).toBe(false);
    expect(existsSync(join(wt, 'cache')) || lien(join(wt, 'mort'))).toBe(false);
  });

  it('déjà présent au commit (un fichier suivi sous docs/refdocs) : jamais écrasé, dit', () => {
    const { repo, wt } = arbres('', (r) => { mkdirSync(join(r, 'docs', 'refdocs')); writeFileSync(join(r, 'docs', 'refdocs', 'LISEZMOI.md'), 'suivi'); });
    const l = copierDeps(repo, wt, undefined, run);
    expect(l).toEqual(['⚠ run.links : docs/refdocs non lié, déjà présent au commit du worktree : le run voit celui du commit, pas celui de l\'arbre principal']);
    expect(lien(join(wt, 'docs', 'refdocs'))).toBe(false);
    expect(readFileSync(join(wt, 'docs', 'refdocs', 'LISEZMOI.md'), 'utf8')).toBe('suivi');
  });

  it('deux poses à la suite (reprise) : la seconde ne dit rien et ne change rien ; un doublon de la clé n\'est lié qu\'une fois', () => {
    const { repo, wt } = arbres();
    expect(copierDeps(repo, wt, undefined, { links: ['docs/refdocs', 'docs/refdocs/'] })).toHaveLength(1);
    expect(copierDeps(repo, wt, undefined, run)).toEqual([]);
    expect(readlinkSync(join(wt, 'docs', 'refdocs'))).toBe(join(repo, 'docs', 'refdocs'));
  });

  it('cache remplacé dans l\'arbre principal après la pose (refdocs-sync) : le run voit le nouveau, pas l\'ancien', () => {
    const { repo, wt } = arbres(), nas = tempDir();
    copierDeps(repo, wt, undefined, run);
    writeFileSync(join(nas, 'neuf.pdf'), 'neuf');
    renameSync(join(repo, 'docs', 'refdocs'), join(repo, 'docs', 'refdocs.ancien'));
    symlinkSync(nas, join(repo, 'docs', 'refdocs'));
    expect(readFileSync(join(wt, 'docs', 'refdocs', 'neuf.pdf'), 'utf8')).toBe('neuf');
    expect(existsSync(join(wt, 'docs', 'refdocs', 'norme.pdf'))).toBe(false);
  });

  it('un cache qui contient le worktree (worktree sous l\'arbre principal) : non lié, la boucle est dite', () => {
    const repo = tempDir();
    git(repo, 'init', '-q', '-b', 'main');
    writeFileSync(join(repo, '.gitignore'), '.runs\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'init');
    const wt = join(repo, '.runs', 'wt');
    git(repo, 'worktree', 'add', '-q', '-b', 'r', wt, 'HEAD');
    const l = copierDeps(repo, wt, undefined, { links: ['.runs'] });
    expect(l).toEqual([`⚠ run.links : .runs non lié, son vrai chemin ${join(repo, '.runs')} contient le worktree du run (boucle)`]);
    expect(lien(join(wt, '.runs'))).toBe(false);
  });

  it('un dossier de destination qui sort du worktree (lien suivi au commit) : rien n\'est écrit hors du worktree, dit', () => {
    const ailleurs = tempDir();
    const { repo, wt } = arbres('partage/refs\n', (r) => symlinkSync(ailleurs, join(r, 'partage')));
    mkdirSync(join(ailleurs, 'refs'));
    const l = copierDeps(repo, wt, undefined, { links: ['partage/refs'] });
    expect(l).toEqual([`⚠ run.links : partage/refs non lié, son dossier partage sort du worktree (vers ${ailleurs})`]);
    expect(lien(join(ailleurs, 'refs'))).toBe(false);
  });

  it('un dossier de porte.worktreeFiles ou une dépendance sous le dossier lié : rien n\'est copié ni lié dans le cache de l\'arbre principal', () => {
    const { repo, wt } = arbres('docs/refdocs\nnode_modules\n');
    mkdirSync(join(repo, 'docs', 'refdocs', 'node_modules', 'd'), { recursive: true });
    writeFileSync(join(repo, 'docs', 'refdocs', 'node_modules', 'd', 'i.js'), 'x');
    const l = copierDeps(repo, wt, { worktreeFiles: ['docs/refdocs/norme.pdf'] }, run);
    expect(l[0]).toMatch(/^dossiers de l'arbre principal liés \(run\.links\) : docs\/refdocs/);
    expect(l[1]).toMatch(/^⚠ porte\.worktreeFiles : docs\/refdocs\/norme\.pdf non copié, son dossier refdocs sort du worktree/);
    expect(readFileSync(join(repo, 'docs', 'refdocs', 'norme.pdf'), 'utf8')).toBe('norme');
  });

  it('git worktree remove retire le lien, jamais le cache de l\'arbre principal', () => {
    const { repo, wt } = arbres();
    copierDeps(repo, wt, undefined, run);
    git(repo, 'worktree', 'remove', wt);
    expect(existsSync(wt)).toBe(false);
    expect(readFileSync(join(repo, 'docs', 'refdocs', 'norme.pdf'), 'utf8')).toBe('norme');
  });

  it('clé mal formée dans le worktree : rien de lié, la ligne dit pourquoi (le lancement l\'a déjà refusée sur l\'arbre principal)', () => {
    const { repo, wt } = arbres();
    expect(copierDeps(repo, wt, undefined, { links: 'docs/refdocs' })).toEqual(['⚠ cadence.yaml : run.links : liste de dossiers relatifs au dépôt attendue (docs/refdocs) — rien n\'est lié']);
    expect(lien(join(wt, 'docs', 'refdocs'))).toBe(false);
  });
});

describe('L1116 : forme de run.links', () => {
  it('chemins relatifs exacts, barre finale retirée, sans doublon ; vide sans la clé', () => {
    expect(lireLiens(undefined, 'c.yaml')).toEqual([]);
    expect(lireLiens({ links: ['docs/refdocs/', ' docs/refdocs', 'data\\cache'] }, 'c.yaml')).toEqual(['docs/refdocs', 'data/cache']);
  });

  it.each([
    ['docs/refdocs', 'liste de dossiers relatifs au dépôt attendue'],
    [['../voisin'], 'sort du dépôt'],
    [['/mnt/refdocs'], 'sort du dépôt'],
    [['~/refdocs'], 'sort du dépôt'],
    [['docs/*'], 'pas un motif'],
    [['.'], 'ni « . »'],
    [['./docs'], 'ni « . »'],
    [['.git/x'], 'ni .git'],
    [['a//b'], 'ni « // »'],
    [[''], 'chemin relatif au dépôt attendu'],
    [[3], 'chemin relatif au dépôt attendu'],
  ])('%j refusé', (links, motif) => {
    expect(() => lireLiens({ links }, 'c.yaml')).toThrow(motif);
    expect(() => lireRegeneration({ links }, 'c.yaml')).toThrow(/^c\.yaml : run\.links/);
  });

  it('la validation de cadence.yaml (lireRegeneration) accepte run.links et refuse toujours une clé inconnue', () => {
    expect(lireRegeneration({ links: ['docs/refdocs'] }, 'c.yaml')).toEqual([]);
    expect(() => lireRegeneration({ link: ['docs/refdocs'] }, 'c.yaml')).toThrow(/run\.link inconnu .*links/);
  });
});
