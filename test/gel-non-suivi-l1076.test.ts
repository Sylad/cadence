// L1076 (revue r3 de L1070) : un hook refuse le commit de gel, la porte écrit la base non suivie, la cible la reçoit pendant la porte : le rebase cassait
// (« untracked working tree files would be overwritten »). retirerGelsNonSuivis retire, avant le rebase, la seule base du formatage que la cible porte.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { abandonnerRebase, rendreGelsDeCote, retirerGelsNonSuivis } from '../scripts/gel-du-run.mjs';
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
/** Le dossier où le retrait met les bases de côté (dossier git propre au worktree). */
const deCote = (wt: string) => resolve(wt, git(wt, 'rev-parse', '--git-path', 'cadence-gels-l1076'));
/** Les copies mises de côté (chemins relatifs au dossier, `<sha visé>/<base>` depuis la revue r2) ; aucune : []. */
const copies = (wt: string) => (existsSync(deCote(wt)) && statSync(deCote(wt)).isDirectory()
  ? readdirSync(deCote(wt), { recursive: true }).map(String).filter((x) => statSync(join(deCote(wt), x)).isFile()).sort() : []);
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

  it('même mesure écrite autrement (revue r1, mineur) : dite « identique » ; autre mesure : « différente » ; dans les deux cas retirée, celle de la cible gagne', () => {
    const meme = scene({ [BASE]: '{\n  "x|format": 1,\n  "y|format": 2\n}\n' }, { [BASE]: '{"y|format":2,"x|format":1}' });
    expect(retirerGelsNonSuivis(meme.wt, 'main')[0]).toMatch(/versionnée, identique$/);
    expect(rebase(meme.wt, 'main').status).toBe(0);
    expect(readFileSync(join(meme.wt, BASE), 'utf8')).toBe('{"y|format":2,"x|format":1}');
    const autre = scene({ [BASE]: '{"x|format":1}' }, { [BASE]: '{"x|format":2}' });
    expect(retirerGelsNonSuivis(autre.wt, 'main')[0]).toMatch(/, différente de celle du worktree : celle de la cible fait foi$/);
    const cassees = scene({ [BASE]: '{"x|format":' }, { [BASE]: '{"x|format": ' }); // deux JSON illisibles d'écriture différente ne sont pas égaux
    expect(retirerGelsNonSuivis(cassees.wt, 'main')[0]).toMatch(/, différente de celle du worktree/);
  });

  it('une base de 4 Mio sur la cible (second avis, ENOBUFS) : elle est vue, la base locale est retirée et le rebase passe ; égale ou non, c\'est dit juste', () => {
    const grosse = (v: number) => `${JSON.stringify(Object.fromEntries(Array.from({ length: 160_000 }, (_, i) => [`src/f${i}.py|format`, v])), null, 2)}\n`;
    expect(grosse(1).length).toBeGreaterThan(4 << 20);
    const diff = scene({ [BASE]: grosse(2) }, { [BASE]: grosse(1) });
    expect(retirerGelsNonSuivis(diff.wt, 'main')[0]).toMatch(/, différente de celle du worktree : celle de la cible fait foi$/);
    expect(rebase(diff.wt, 'main').status).toBe(0);
    const meme = scene({ [BASE]: JSON.stringify(JSON.parse(grosse(1))) }, { [BASE]: grosse(1) });
    expect(retirerGelsNonSuivis(meme.wt, 'main')[0]).toMatch(/versionnée, identique$/);
    expect(rebase(meme.wt, 'main').status).toBe(0);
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

describe('L1076, revue r1 (second avis) — une base retirée revient si le rebase n\'aboutit pas', () => {
  const LOCALE = '{"y|format":7}\n';
  const REMISE = `base de formatage non suivie remise en place (L1076) : ${BASE} — le rebase n'a pas abouti`;

  it('un autre fichier non suivi (report.json) bloque le checkout : HEAD ne bouge pas, la base locale, différente, est remise telle quelle et dite', () => {
    const { wt } = scene({ [BASE]: LOCALE, 'report.json': 'local\n' }, { [BASE]: '{}\n', 'report.json': 'cible\n' });
    const tete = git(wt, 'rev-parse', 'HEAD');
    expect(retirerGelsNonSuivis(wt, 'main')).toHaveLength(1);
    expect(existsSync(join(wt, BASE))).toBe(false);
    const r = rebase(wt, 'main');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('report.json');
    expect(git(wt, 'rev-parse', 'HEAD')).toBe(tete);
    expect(abandonnerRebase(wt)).toEqual([REMISE]);
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe(LOCALE);
    expect(copies(wt)).toEqual([]); // la copie est rendue, pas gardée en double
    expect(abandonnerRebase(wt)).toEqual([]); // un second appel ne dit rien de plus
  });

  it('un conflit abandonné : rien n\'est rendu tant que le rebase est en cours (la base de la cible y est), puis l\'abandon rend la base locale', () => {
    const { wt } = scene({ [BASE]: LOCALE }, { [BASE]: '{}\n', 'b.txt': 'autre\n' }); // b.txt : ajouté des deux côtés, conflit
    retirerGelsNonSuivis(wt, 'main');
    expect(rebase(wt, 'main').status).not.toBe(0);
    expect(existsSync(join(wt, '.git'))).toBe(true);
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe('{}\n'); // en cours : celle de la cible, suivie
    expect(abandonnerRebase(wt)).toEqual([REMISE]);
    expect(git(wt, 'status', '--porcelain', '--untracked-files=all')).toBe(`?? ${BASE}`);
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe(LOCALE);
  });

  it('un rebase qui passe : la copie est oubliée sans bruit, la base suivie reste celle de la cible', () => {
    const { wt } = scene({ [BASE]: LOCALE }, { [BASE]: '{}\n' });
    retirerGelsNonSuivis(wt, 'main');
    expect(rebase(wt, 'main').status).toBe(0);
    expect(abandonnerRebase(wt)).toEqual([]);
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe('{}\n');
    expect(copies(wt)).toEqual([]);
  });

  it('une base réécrite après le retrait (la porte rejouée) est plus récente : gardée, la copie est oubliée', () => {
    const { wt } = scene({ [BASE]: LOCALE }, { [BASE]: '{}\n', 'c.txt': 'c\n' });
    retirerGelsNonSuivis(wt, 'main');
    ecrire(wt, BASE, '{"neuve|format":1}\n');
    expect(abandonnerRebase(wt)).toEqual([]);
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe('{"neuve|format":1}\n');
    expect(copies(wt)).toEqual([]);
  });

  it('deux retraits de suite : le second ne trouve rien et ne touche pas la copie ; un retrait après réécriture remplace la copie par la plus récente', () => {
    const { wt } = scene({ [BASE]: LOCALE }, { [BASE]: '{}\n' });
    const sha = git(wt, 'rev-parse', 'main');
    expect(retirerGelsNonSuivis(wt, 'main')).toHaveLength(1);
    expect(copies(wt)).toEqual([`${sha}/${BASE}`]); // rangée sous le sha visé (revue r2)
    expect(retirerGelsNonSuivis(wt, 'main')).toEqual([]);
    expect(readFileSync(join(deCote(wt), sha, BASE), 'utf8')).toBe(LOCALE);
    ecrire(wt, BASE, '{"neuve|format":1}\n');
    expect(retirerGelsNonSuivis(wt, 'main')).toHaveLength(1);
    expect(copies(wt)).toEqual([`${sha}/${BASE}`]);
    expect(abandonnerRebase(wt)).toEqual([REMISE]);
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe('{"neuve|format":1}\n');
  });

  it('mise de côté impossible : la base n\'est pas effacée et la ligne le dit (le rebase la trouvera) ; remise impossible : la copie reste et son chemin est donné', () => {
    const a = scene({ [BASE]: LOCALE }, { [BASE]: '{}\n' });
    writeFileSync(deCote(a.wt), 'un fichier à la place du dossier');
    expect(retirerGelsNonSuivis(a.wt, 'main')).toEqual([expect.stringMatching(
      new RegExp(`^base de formatage non suivie gardée \\(L1076\\) : ${BASE.replace(/\./g, '\\.')} — mise de côté impossible \\(.+\\) : le rebase sur [0-9a-f]{7} la trouvera$`))]);
    expect(readFileSync(join(a.wt, BASE), 'utf8')).toBe(LOCALE);

    const b = scene({ [BASE]: LOCALE }, { [BASE]: '{}\n' });
    retirerGelsNonSuivis(b.wt, 'main');
    rmSync(join(b.wt, '.cadence'), { recursive: true, force: true }); writeFileSync(join(b.wt, '.cadence'), 'fichier'); // sa place est bloquée
    const copie = join(deCote(b.wt), git(b.wt, 'rev-parse', 'main'), BASE);
    expect(abandonnerRebase(b.wt)).toEqual([expect.stringMatching(new RegExp(`NON remise en place \\(L1076\\) : .* ; sa copie reste dans ${copie.replace(/[.\\/]/g, '\\$&')}$`))]);
    expect(readFileSync(copie, 'utf8')).toBe(LOCALE);
  });
});

// Revue r2 (revue et second avis) : chaque défaut par son scénario.
describe('L1076, revue r2 — la copie mise de côté ne survit pas à un rebase passé, la comparaison ne confond pas deux bases', () => {
  const LOCALE = '{"y|format":7}\n';
  const REMISE = `base de formatage non suivie remise en place (L1076) : ${BASE} — le rebase n'a pas abouti`;
  const supprimeSurMain = (repo: string) => { git(repo, 'rm', '-q', BASE); git(repo, 'commit', '-qm', 'chore: la cible retire la base'); };

  it('base obsolète (majeur) : le rebase passe sur la cible qui porte la base, puis la cible la supprime et un second rebase passe : la vieille copie n\'est jamais rendue', () => {
    const { repo, wt } = scene({ [BASE]: LOCALE }, { [BASE]: '{}\n' });
    expect(retirerGelsNonSuivis(wt, 'main')).toHaveLength(1);
    expect(rebase(wt, 'main').status).toBe(0); // aucun appel entre les deux : la copie est encore là, comme quand le run ne l'oubliait pas
    expect(copies(wt)).toHaveLength(1);
    supprimeSurMain(repo);
    expect(retirerGelsNonSuivis(wt, 'main')).toEqual([]);
    expect(rebase(wt, 'main').status).toBe(0);
    expect(existsSync(join(wt, BASE))).toBe(false); // HEAD ne suit plus la base, sa place est libre : l'ancienne règle la rendait ici
    expect(abandonnerRebase(wt)).toEqual([]); // rien de dit : « le rebase n'a pas abouti » serait faux
    expect(existsSync(join(wt, BASE))).toBe(false);
    expect(git(wt, 'status', '--porcelain', '--untracked-files=all')).toBe('');
    expect(copies(wt)).toEqual([]);
  });

  it('après un rebase passé, rendreGelsDeCote oublie la copie tout de suite ; la cible peut ensuite supprimer la base sans qu\'elle revienne', () => {
    const { repo, wt } = scene({ [BASE]: LOCALE }, { [BASE]: '{}\n' });
    retirerGelsNonSuivis(wt, 'main');
    expect(rebase(wt, 'main').status).toBe(0);
    expect(rendreGelsDeCote(wt)).toEqual([]);
    expect([copies(wt), existsSync(deCote(wt))]).toEqual([[], false]); // le dossier vide est retiré avec elle
    supprimeSurMain(repo);
    expect(rebase(wt, 'main').status).toBe(0);
    expect(abandonnerRebase(wt)).toEqual([]);
    expect(existsSync(join(wt, BASE))).toBe(false);
  });

  it('le rebase passé, puis la cible supprime la base ET le rebase suivant est bloqué (report.json) : la copie du premier rebase reste oubliée, seule une base réécrite depuis revient', () => {
    const { repo, wt } = scene({ [BASE]: LOCALE }, { [BASE]: '{}\n' });
    retirerGelsNonSuivis(wt, 'main');
    expect(rebase(wt, 'main').status).toBe(0);
    supprimeSurMain(repo);
    ecrire(repo, 'report.json', 'cible\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'chore: report');
    ecrire(wt, 'report.json', 'local\n');
    expect(rebase(wt, 'main').status).not.toBe(0);
    expect(abandonnerRebase(wt)).toEqual([]); // HEAD descend du sha visé par la copie : oubliée, bien que HEAD suive encore la base de la cible
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe('{}\n');
    expect(copies(wt)).toEqual([]);
  });

  it('coupure entre le retrait et le rebase (majeur) : sans rebase, rendreGelsDeCote rend la base telle quelle et le dit ; un second appel ne dit plus rien', () => {
    const { wt } = scene({ [BASE]: LOCALE }, { [BASE]: '{}\n' });
    expect(retirerGelsNonSuivis(wt, 'main')).toHaveLength(1);
    expect(existsSync(join(wt, BASE))).toBe(false);
    expect(rendreGelsDeCote(wt)).toEqual([REMISE]);
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe(LOCALE);
    expect([rendreGelsDeCote(wt), copies(wt)]).toEqual([[], []]);
  });

  it('rendreGelsDeCote ne rend rien pendant un rebase en cours (la base de la cible est dans l\'arbre), et tout après l\'abandon', () => {
    const { wt } = scene({ [BASE]: LOCALE }, { [BASE]: '{}\n', 'b.txt': 'autre\n' });
    retirerGelsNonSuivis(wt, 'main');
    expect(rebase(wt, 'main').status).not.toBe(0);
    expect(rendreGelsDeCote(wt)).toEqual([]);
    expect([readFileSync(join(wt, BASE), 'utf8'), copies(wt).length]).toEqual(['{}\n', 1]);
    expect(abandonnerRebase(wt)).toEqual([REMISE]);
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe(LOCALE);
  });

  it('HEAD descend déjà de la cible (le lot a retiré la base de la cible, la porte l\'a réécrite) : le rebase ne change rien, la base non suivie n\'est pas touchée', () => {
    const { wt } = scene({}, { [BASE]: '{}\n' });
    expect(rebase(wt, 'main').status).toBe(0);
    git(wt, 'rm', '-q', BASE); git(wt, 'commit', '-qm', 'feat(L9): sans base');
    ecrire(wt, BASE, LOCALE);
    expect(git(wt, 'status', '--porcelain', '--untracked-files=all')).toBe(`?? ${BASE}`);
    expect(retirerGelsNonSuivis(wt, 'main')).toEqual([]); // sans cette garde, elle serait mise de côté puis oubliée (HEAD descend du sha visé)
    expect(rebase(wt, 'main').status).toBe(0);
    expect(abandonnerRebase(wt)).toEqual([]);
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe(LOCALE);
  });

  it('un retrait pour une autre cible remplace la copie d\'une cible plus ancienne : une seule copie, la plus récente, rendue si le rebase n\'aboutit pas', () => {
    const { repo, wt } = scene({ [BASE]: LOCALE }, { [BASE]: '{}\n' });
    const sha1 = git(repo, 'rev-parse', 'main');
    retirerGelsNonSuivis(wt, sha1); // coupé ici : ni rebase, ni remise
    ecrire(repo, 'c.txt', 'c\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'chore: c');
    const sha2 = git(repo, 'rev-parse', 'main');
    ecrire(wt, BASE, '{"neuve|format":1}\n'); // la porte rejouée l'a réécrite
    expect(retirerGelsNonSuivis(wt, sha2)).toHaveLength(1);
    expect(copies(wt)).toEqual([`${sha2}/${BASE}`]);
    expect(abandonnerRebase(wt)).toEqual([REMISE]);
    expect(readFileSync(join(wt, BASE), 'utf8')).toBe('{"neuve|format":1}\n');
  });

  it('deux copies de la même base (coupure entre le déplacement et l\'oubli de l\'ancienne) : la plus récemment écrite est rendue, dans un ordre comme dans l\'autre', () => {
    for (const [vieux, neuf] of [['a'.repeat(40), 'b'.repeat(40)], ['b'.repeat(40), 'a'.repeat(40)]]) {
      const { wt } = scene({}, { 'c.txt': 'c\n' });
      ecrire(deCote(wt), `${vieux}/${BASE}`, '{"vieille|format":1}\n'); utimesSync(join(deCote(wt), vieux, BASE), new Date('2026-01-01'), new Date('2026-01-01'));
      ecrire(deCote(wt), `${neuf}/${BASE}`, '{"neuve|format":1}\n'); utimesSync(join(deCote(wt), neuf, BASE), new Date('2026-06-01'), new Date('2026-06-01'));
      expect(rendreGelsDeCote(wt)).toEqual([REMISE]);
      expect(readFileSync(join(wt, BASE), 'utf8')).toBe('{"neuve|format":1}\n');
      expect(copies(wt)).toEqual([]);
    }
  });

  it('une copie mise de côté avant la revue r2 (sans sha) est encore rendue si HEAD ne suit pas la base, oubliée sinon ; un autre fichier du dossier n\'est jamais posé', () => {
    const a = scene({}, { 'c.txt': 'c\n' });
    ecrire(deCote(a.wt), BASE, LOCALE); ecrire(deCote(a.wt), 'notes.txt', 'n\n'); ecrire(deCote(a.wt), `${'a'.repeat(40)}/.cadence/analyse/lint.json`, '{}\n');
    expect(rendreGelsDeCote(a.wt)).toEqual([REMISE]);
    expect(readFileSync(join(a.wt, BASE), 'utf8')).toBe(LOCALE);
    expect(git(a.wt, 'status', '--porcelain', '--untracked-files=all')).toBe(`?? ${BASE}`);
    const b = scene({}, { [BASE]: '{}\n' });
    expect(rebase(b.wt, 'main').status).toBe(0);
    ecrire(deCote(b.wt), BASE, LOCALE);
    rmSync(join(b.wt, BASE)); // place libre, mais HEAD la suit : la copie est oubliée
    expect(rendreGelsDeCote(b.wt)).toEqual([]);
    expect([existsSync(join(b.wt, BASE)), copies(b.wt)]).toEqual([false, []]);
  });

  it('comparaison (mineur) : `42` et `{}` ne sont pas « identiques », ni aucune paire de natures différentes ; une même mesure imbriquée, écrite autrement, l\'est', () => {
    const dit = (locale: string, cible: string) => retirerGelsNonSuivis(scene({ [BASE]: locale }, { [BASE]: cible }).wt, 'main')[0];
    const DIFFERENTE = /, différente de celle du worktree : celle de la cible fait foi$/, IDENTIQUE = /versionnée, identique$/;
    for (const [a, b] of [['42', '{}'], ['{}', '42'], ['[]', '{}'], ['null', '{}'], ['"x"', '{}'], ['null', '1e400'], ['{"__proto__":1}', '{}'], ['[1,2]', '[2,1]'],
      ['{"a":{"x":1}}', '{"a":{"x":2}}'], ['{"a":{"x":1}}', '{"a":{}}'], ['{"a":1}', '{"a":"1"}'], ['{"a":[]}', '{"a":{}}'], ['{"a":null}', '{}'], ['true', '1']]) expect(dit(a, b), `${a} / ${b}`).toMatch(DIFFERENTE);
    for (const [a, b] of [['42', '42.0'], ['{"a":{"x":1,"y":[1,{"p":1,"q":2}]},"b":2}', '{ "b": 2, "a": { "y": [1, { "q": 2, "p": 1 }], "x": 1 } }'], ['[]', '[ ]']]) expect(dit(a, b), `${a} / ${b}`).toMatch(IDENTIQUE);
  });

  // Revue r3 (mineur) : les nombres étaient comparés par String(valeur lue) : deux nombres que JavaScript lit pareil (Infinity, le même flottant) étaient
  // dits « identique ». Ils sont comparés tels qu'ils sont écrits, sous une forme décimale exacte.
  it('comparaison des nombres (revue r3) : tels qu\'écrits — 1e400 et 2e400, 2^53 et 2^53+1 sont « différente » ; 1, 1.0, 10e-1 et 0.1e1 sont « identique »', () => {
    const dit = (locale: string, cible: string) => retirerGelsNonSuivis(scene({ [BASE]: locale }, { [BASE]: cible }).wt, 'main')[0];
    const DIFFERENTE = /, différente de celle du worktree : celle de la cible fait foi$/, IDENTIQUE = /versionnée, identique$/;
    for (const [a, b] of [['1e400', '2e400'], ['{"x|format":9007199254740992}', '{"x|format":9007199254740993}'], ['-1e400', '1e400'], ['1e-400', '2e-400'],
      ['0.1', '0.10000000000000000001'], ['[1]', '[10]'], ['1', '-1'], ['1e2', '1e3'], ['12', '21'], ['100', '1']]) expect(dit(a, b), `${a} / ${b}`).toMatch(DIFFERENTE);
    for (const [a, b] of [['1', '1.0'], ['1', '10e-1'], ['1', '0.1e1'], ['1e400', '10e399'], ['{"a":1E2}', '{"a":100}'], ['{"a":1e+2}', '{"a":100.00}'], ['0', '0.0'], ['0', '-0'], ['0e5', '0'],
      ['-2.50', '-25e-1'], ['9007199254740993', '9007199254740993.0'], ['[1200]', '[1.2e3]']]) expect(dit(a, b), `${a} / ${b}`).toMatch(IDENTIQUE);
  });
});
