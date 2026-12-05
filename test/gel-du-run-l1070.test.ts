// L1070/t1 (revue r2, constat 1) : en run, la base de formatage gelée au premier passage restait un fichier non suivi du worktree. Le run la gèle
// lui-même avant sa porte et la commite seule (scripts/gel-du-run.mjs) ; la ligne « base gelée au premier passage » d'une porte verte se relit.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commandePorte, lignesARelire, main } from '../scripts/analyse.mjs';
import { commiterLeGel, lignesGelCommite, TRAILER_GEL } from '../scripts/gel-du-run.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
const BASE = '.cadence/analyse/format-ruff.json';
const GELEE = `${JSON.stringify({ 'src/vieux.py|format': 1 }, null, 2)}\n`;
const PATH_AVANT = process.env.PATH;

// Un faux ruff : « Would reformat » pour chaque .py qui contient MAL ; le fichier `ruff-casse` à la racine le fait échouer (formateur qui ne répond pas).
beforeAll(() => {
  const bin = tempDir();
  writeFileSync(join(bin, 'ruff'), `#!/bin/sh
[ -f ruff-casse ] && { echo "ruff failed: invalid config" >&2; exit 2; }
n=0; for f in $(git ls-files -co --exclude-standard '*.py'); do grep -q MAL "$f" && { echo "Would reformat: $f"; n=1; }; done
exit $n
`);
  chmodSync(join(bin, 'ruff'), 0o755);
  process.env.PATH = `${bin}${delimiter}${PATH_AVANT}`;
});
afterAll(() => { process.env.PATH = PATH_AVANT; cleanupTempDirs(); });

async function cadence(cwd: string, ...argv: string[]): Promise<{ code: number; sortie: string }> {
  const l: string[] = [];
  const code = await main(argv, { cwd, out: (x) => l.push(x), err: (x) => l.push(x) });
  return { code, sortie: l.join('\n') };
}

/** main : un outil déclaré (sa base commitée), ruff détecté, `src/vieux.py` mal formaté, PAS de base du formatage (dépôt d'avant L1070) ; branche `lot`, un commit. */
async function depot(o: { baseAuDepart?: boolean } = {}): Promise<string> {
  const r = tempDir();
  git(r, 'init', '-q', '-b', 'main');
  mkdirSync(join(r, 'src'));
  writeFileSync(join(r, 'cadence.yaml'), 'analyse:\n  - name: lint\n    command: echo []\n    format: eslint-json\n');
  writeFileSync(join(r, 'ruff.toml'), 'line-length = 100\n');
  writeFileSync(join(r, 'src/vieux.py'), 'x=1 # MAL\n');
  expect((await cadence(r, '--init', ...(o.baseAuDepart ? [] : ['--outil', 'lint']))).code).toBe(0);
  git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base');
  git(r, 'checkout', '-qb', 'lot');
  writeFileSync(join(r, 'src/b.py'), 'y = 2\n');
  git(r, 'add', '-A'); git(r, 'commit', '-qm', 'feat(L9): b');
  return r;
}
const geste = (r: string, cmds = [commandePorte('main')]) => commiterLeGel({ worktree: r, cible: 'main', cmds, lot: 'L9', id: 'run-1' });
const tete = (r: string) => git(r, 'rev-parse', 'HEAD');
const statut = (r: string) => git(r, 'status', '--porcelain', '--untracked-files=all');

describe('L1070/t1 — le run gèle la base de formatage avant sa porte et la commite seule', () => {
  it('sans base au départ : la base, mesure du DÉPART, est commitée seule (lot cité, trailer du run) ; un brouillon non suivi et un fichier indexé restent hors du commit', async () => {
    const r = await depot();
    writeFileSync(join(r, 'src/neuf.py'), 'z=3 # MAL\n'); // mal formaté, ajouté par le lot : hors du gel (mesure du départ)
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'feat(L9): neuf');
    writeFileSync(join(r, 'brouillon.txt'), 'x\n');
    writeFileSync(join(r, 'indexe.txt'), 'x\n'); git(r, 'add', 'indexe.txt');
    const avant = tete(r);
    const dit = geste(r);
    expect(git(r, 'rev-list', '--count', `${avant}..HEAD`)).toBe('1');
    expect(git(r, 'show', '--name-only', '--format=', 'HEAD')).toBe(BASE);
    expect(git(r, 'show', `HEAD:${BASE}`) + '\n').toBe(GELEE);
    expect(git(r, 'log', '-1', '--format=%s')).toBe('chore(L9): gèle la base de formatage au premier passage (cadence run run-1)');
    expect(git(r, 'log', '-1', `--format=%(trailers:key=${TRAILER_GEL},valueonly)`)).toBe('run-1');
    expect(git(r, 'log', '-1', '--format=%b')).toContain('analyse : formatage : base gelée au premier passage : format-ruff (.cadence/analyse/format-ruff.json) — 1 fichier(s) non formaté(s) à main');
    expect(statut(r).split('\n')).toEqual(['A  indexe.txt', '?? brouillon.txt']);
    expect(dit).toEqual([`base de formatage gelée au premier passage, commitée par le run avant la porte (L1070) : commit ${git(r, 'rev-parse', '--short', 'HEAD')} (${BASE})`]);
    // la porte, ensuite : l'arbre est égal au commit, le fichier ajouté mal formaté rougit quand même
    const porte = await cadence(r, '--contre', 'main');
    expect([porte.code, porte.sortie.includes('src/neuf.py|format : 0 → 1')]).toEqual([1, true]);
    expect(statut(r).split('\n')).toEqual(['A  indexe.txt', '?? brouillon.txt']);
  });

  it('un lot sans commit cité (pas de --lot) : le sujet du commit n\'a pas de portée', async () => {
    const r = await depot();
    commiterLeGel({ worktree: r, cible: 'main', cmds: [commandePorte('main')], lot: undefined, id: 'run-2' });
    expect(git(r, 'log', '-1', '--format=%s')).toBe('chore: gèle la base de formatage au premier passage (cadence run run-2)');
  });

  it('la base est déjà au départ (dépôt qui l\'a versionnée) : rien n\'est mesuré au départ, rien commité, rien dit', async () => {
    const r = await depot({ baseAuDepart: true }), avant = tete(r);
    expect(geste(r)).toEqual([]);
    expect([tete(r), statut(r)]).toEqual([avant, '']);
  });

  it('la porte du run n\'a pas d\'étape analyse (autre cible, aucune commande) : le geste ne joue rien', async () => {
    const r = await depot(), avant = tete(r);
    expect(geste(r, ['npm test'])).toEqual([]);
    expect(geste(r, [commandePorte('autre')])).toEqual([]);
    expect(geste(r, [])).toEqual([]);
    expect([tete(r), existsSync(join(r, BASE))]).toEqual([avant, false]);
  });

  it('une base non suivie déjà là (la session a joué cadence analyse) : égale à la mesure du départ, elle est commitée ; différente, elle est laissée à la porte, qui la refuse', async () => {
    const r = await depot();
    expect((await cadence(r, '--contre', 'main')).code).toBe(0); // la session : la base est écrite, non suivie
    expect(statut(r)).toBe(`?? ${BASE}`);
    expect(geste(r)).toHaveLength(1);
    expect([statut(r), git(r, 'show', '--name-only', '--format=', 'HEAD')]).toEqual(['', BASE]);

    const g = await depot(), avant = tete(g);
    mkdirSync(join(g, '.cadence/analyse'), { recursive: true });
    writeFileSync(join(g, BASE), JSON.stringify({ 'src/vieux.py|format': 1, 'src/neuf.py|format': 1 }));
    expect(geste(g)).toEqual([]);
    expect([tete(g), statut(g)]).toEqual([avant, `?? ${BASE}`]);
    const porte = await cadence(g, '--contre', 'main');
    expect([porte.code, porte.sortie.includes('remonte par rapport à main')]).toEqual([1, true]);
  });

  it('le commit est refusé (hook pre-commit du dépôt) : la base écrite par le geste est retirée, l\'index est remis, et la ligne le dit avec la sortie du hook', async () => {
    const r = await depot(), avant = tete(r);
    writeFileSync(join(r, '.git/hooks/pre-commit'), '#!/bin/sh\necho "hook : pas de base ici" >&2\nexit 1\n');
    chmodSync(join(r, '.git/hooks/pre-commit'), 0o755);
    const dit = geste(r);
    expect(dit).toHaveLength(1);
    expect(dit[0]).toContain('base de formatage gelée NON commitée avant la porte (L1070)');
    expect(dit[0]).toContain('hook : pas de base ici');
    expect([tete(r), statut(r), existsSync(join(r, BASE))]).toEqual([avant, '', false]);
    // une base non suivie qui était déjà là n'est pas retirée par l'échec : seul l'index est remis
    expect((await cadence(r, '--contre', 'main')).code).toBe(0);
    expect(geste(r)[0]).toContain('NON commitée');
    expect([tete(r), statut(r)]).toEqual([avant, `?? ${BASE}`]);
  });

  it('le formateur ne répond pas au départ : rien n\'est écrit ni commité, la ligne dit pourquoi (la porte rendra l\'erreur)', async () => {
    const r = await depot();
    git(r, 'checkout', '-q', 'main');
    writeFileSync(join(r, 'ruff-casse'), ''); git(r, 'add', '-A'); git(r, 'commit', '-qm', 'ruff cassé');
    git(r, 'checkout', '-q', 'lot'); git(r, 'rebase', '-q', 'main');
    const avant = tete(r), dit = geste(r);
    expect(dit).toHaveLength(1);
    expect(dit[0]).toContain('base de formatage non gelée avant la porte (L1070)');
    expect(dit[0]).toContain('ruff format a échoué (code 2)');
    expect([tete(r), statut(r)]).toEqual([avant, '']);
  });

  it('la ligne du détail d\'un run intégré nomme les commits de gel ; sans commit de gel, aucune ligne', () => {
    expect(lignesGelCommite(['abc1234', 'def5678'])).toEqual(['base de formatage gelée au premier passage, commitée par le run avant la porte (L1070) : commit abc1234, def5678']);
    expect(lignesGelCommite([])).toEqual([]);
  });
});

describe('L1070/t1 — la ligne « base gelée au premier passage » d\'une porte verte se relit (A_RELIRE)', () => {
  it('écrite par la porte (« à versionner ») ou déjà commitée : reprise par lignesARelire ; une porte sans gel n\'en dit rien', async () => {
    const r = await depot();
    const premiere = await cadence(r, '--contre', 'main');
    expect(premiere.code).toBe(0);
    const ecrite = lignesARelire(premiere.sortie);
    expect(ecrite).toHaveLength(1);
    expect(ecrite[0]).toMatch(/^analyse : formatage : base gelée au premier passage : format-ruff \(\.cadence\/analyse\/format-ruff\.json\) — 1 fichier\(s\) non formaté\(s\) à main[^,]*, l'existant passe ; écrite, à versionner$/);
    git(r, 'add', '-A'); git(r, 'commit', '-qm', 'chore(L9): base');
    const seconde = lignesARelire((await cadence(r, '--contre', 'main')).sortie);
    expect(seconde).toHaveLength(1);
    expect(seconde[0]).toMatch(/, l'existant passe$/);
    // la base une fois sur main : plus de gel, plus de ligne
    git(r, 'checkout', '-q', 'main'); git(r, 'merge', '-q', '--ff-only', 'lot'); git(r, 'checkout', '-qb', 'lot2');
    writeFileSync(join(r, 'src/c.py'), 'w = 4\n'); git(r, 'add', '-A'); git(r, 'commit', '-qm', 'feat(L10): c');
    const suivante = await cadence(r, '--contre', 'main');
    expect([suivante.code, lignesARelire(suivante.sortie)]).toEqual([0, []]);
    expect(readFileSync(join(r, BASE), 'utf8')).toBe(GELEE);
  });
});
