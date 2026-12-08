import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO } from '../src/bench/cli.js';
import { cible, codeDuCandidat, couvertureDe, fichiersDuCandidat, sequencesTouchees } from '../src/bench/cible.js';
import { ioTest } from './cli.test.js';
import { dossierTemp } from './temp.js';

// L975 (D-52, Sylvain du 30-11 : le banc a pris 29 % du quota sur 120 h, 570 $ sur 1 950 $) : le banc complet ne tourne plus qu'avant une
// publication ; le reste du temps (porte d'un lot qui touche v2/, minuteur du samedi), le banc ciblé ne joue que les séquences que touche le
// diff de v2/, une répétition chacune, cadence-run contre A.

describe('ce que touche le diff de v2/ (L975)', () => {
  it('le code du candidat : v2/src/run/ et ce qu\'il importe, pas le code du banc seul', () => {
    const code = codeDuCandidat(REPO);
    expect(code.has('v2/src/run/run.ts')).toBe(true);
    expect(code.has('v2/src/session/claude.ts')).toBe(true); // importé par run.ts : un changement change le candidat
    expect(code.has('v2/src/bench/bras.ts')).toBe(false); // le banc importe session/, le run n'importe plus le banc (L1038)
    expect(code.has('v2/src/bench/cible.ts')).toBe(false);
    expect(code.has('v2/src/bench/verdict.ts')).toBe(false);
    expect(code.has('v2/src/sequence/passage.ts')).toBe(false);
  });
  it('briefs, hooks, CLI et run/ comptent toujours ; tests, scripts, doc et banc seul jamais', () => {
    const code = new Set(['v2/src/bench/bras.ts']);
    expect(fichiersDuCandidat(['v2/briefs/x.md', 'v2/hooks/lecture.mjs', 'v2/src/cli.ts', 'v2/src/run/nouveau.ts', 'v2/src/bench/bras.ts'], code))
      .toEqual(['v2/briefs/x.md', 'v2/hooks/lecture.mjs', 'v2/src/cli.ts', 'v2/src/run/nouveau.ts', 'v2/src/bench/bras.ts']);
    expect(fichiersDuCandidat(['v2/src/bench/verdict.ts', 'v2/src/sequence/passage.ts', 'v2/test/a.test.ts', 'v2/scripts/b.sh', 'v2/systeme/c.service', 'v2/package.json'], code)).toEqual([]);
  });
  it('une séquence sans « couvre » est touchée par tout fichier du candidat ; avec, par ses seuls chemins (dossier ou fichier)', () => {
    const seqs = [{ id: 'tout', couvre: null }, { id: 'hooks', couvre: ['v2/hooks/'] }, { id: 'brief', couvre: ['v2/briefs/run.md'] }, { id: 'run', couvre: ['v2/src/run'] }];
    expect(sequencesTouchees(['v2/src/run/run.ts'], seqs)).toEqual([{ id: 'tout', par: 'v2/src/run/run.ts' }, { id: 'run', par: 'v2/src/run/run.ts' }]);
    expect(sequencesTouchees(['v2/hooks/lecture.mjs', 'v2/briefs/run.md'], seqs).map((s) => s.id)).toEqual(['tout', 'hooks', 'brief']);
    expect(sequencesTouchees(['v2/src/runner.ts'], seqs).map((s) => s.id)).toEqual(['tout']); // « v2/src/run » ne couvre pas v2/src/runner.ts
    expect(sequencesTouchees([], seqs)).toEqual([]);
  });
  it('« couvre » de sequence.yaml : absent, une liste de chemins, ou refusé', () => {
    const r = dossierTemp('l975-couvre-');
    const ecrire = (id: string, yaml: string) => { mkdirSync(join(r, 'sequences', id), { recursive: true }); writeFileSync(join(r, 'sequences', id, 'sequence.yaml'), yaml); };
    ecrire('a', 'projet: p\n'); ecrire('b', 'couvre:\n  - v2/hooks/\n  - " v2/briefs/ "\n'); ecrire('c', 'couvre: v2/hooks/\n'); ecrire('d', 'couvre: []\n');
    expect(couvertureDe(r, 'a')).toBeNull();
    expect(couvertureDe(r, 'b')).toEqual(['v2/hooks/', 'v2/briefs/']);
    expect(() => couvertureDe(r, 'c')).toThrow(/« couvre » doit être une liste non vide/);
    expect(() => couvertureDe(r, 'd')).toThrow(/« couvre » doit être une liste non vide/);
  });
});

describe('cadence2 bench cible (L975)', () => {
  const git = (d: string, ...a: string[]) => execFileSync('git', a, { cwd: d, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const ecrire = (d: string, f: string, t: string) => { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), t); };
  /** Un dépôt publié (commit « release: 1.0.0 »), puis un commit qui touche `fichiers` ; une racine de banc avec les séquences tout (sans couvre) et hooks. */
  const banc = (fichiers: string[], publication = true) => {
    const depot = dossierTemp('l975-depot-'), racine = dossierTemp('l975-racine-');
    git(depot, 'init', '-q'); git(depot, 'config', 'user.email', 't@t'); git(depot, 'config', 'user.name', 't');
    ecrire(depot, 'v2/src/run/run.ts', "import { x } from '../bench/bras.js';\n"); ecrire(depot, 'v2/src/bench/bras.ts', 'export const x = 1;\n');
    ecrire(depot, 'v2/src/bench/verdict.ts', ''); ecrire(depot, 'v2/hooks/lecture.mjs', '');
    git(depot, 'add', '.'); git(depot, 'commit', '-qm', publication ? 'release: 1.0.0' : 'debut');
    for (const f of fichiers) ecrire(depot, f, `// changé\n${readFileSync(join(depot, f), 'utf8')}`);
    git(depot, 'commit', '-q', '--allow-empty', '-am', 'feat: lot');
    ecrire(racine, 'sequences/tout/sequence.yaml', 'projet: p\n'); ecrire(racine, 'sequences/hooks/sequence.yaml', 'couvre:\n  - v2/hooks/\n');
    const appels: string[][] = [];
    const lancer = async (args: string[], code = 0) => {
      const io = ioTest({ BENCH_ROOT: racine, HOME: racine });
      // L937 : ces séquences n'ont aucun coût mesuré ; --sans-plafond garde la règle de L975 seule (le plafond : banc-semaine-l937.test.ts)
      const rc = await cible([...args, '--sans-plafond'], io, { repo: depot, sequence: async (a) => { appels.push(a); return code; } });
      return { rc, io, appels };
    };
    return { depot, lancer };
  };
  it('le diff ne touche que le code du banc : rien à mesurer, aucune séquence jouée, code 0', async () => {
    const { rc, io, appels } = await banc(['v2/src/bench/verdict.ts']).lancer([]);
    expect(rc).toBe(0);
    expect(appels).toEqual([]);
    expect(io.sortie.join('\n')).toMatch(/1 fichier\(s\), dont 0 du candidat[\s\S]*rien à mesurer/);
  });
  it('le diff touche le candidat : seules les séquences qui le couvrent, une répétition, cadence-run contre A', async () => {
    const run = await banc(['v2/src/bench/bras.ts']).lancer([]); // importé par run/ : le candidat change
    expect(run.rc).toBe(0);
    expect(run.appels).toEqual([['tout', '--repetitions', '1', '--candidat', 'cadence-run', '--reference', 'A']]);
    expect(run.io.sortie).toContain('banc ciblé : séquence tout (touchée par v2/src/bench/bras.ts)');
    const hooks = await banc(['v2/hooks/lecture.mjs']).lancer(['--juge', 'sonnet']);
    expect(hooks.appels.map((a) => a[0])).toEqual(['hooks', 'tout']);
    expect(hooks.appels[0].slice(-2)).toEqual(['--juge', 'sonnet']);
  });
  it('--liste nomme les séquences sans les jouer ; --depuis choisit la base', async () => {
    const b = banc(['v2/hooks/lecture.mjs']);
    const l = await b.lancer(['--liste']);
    expect(l.rc).toBe(0);
    expect(l.appels).toEqual([]);
    expect(l.io.sortie.filter((x) => x.includes('séquence'))).toEqual(['banc ciblé : séquence hooks (touchée par v2/hooks/lecture.mjs)', 'banc ciblé : séquence tout (touchée par v2/hooks/lecture.mjs)']);
    const meme = await b.lancer(['--depuis', 'HEAD', '--liste']); // rien depuis HEAD
    expect(meme.io.sortie.join('\n')).toMatch(/depuis HEAD : 0 fichier\(s\)[\s\S]*rien à mesurer/);
  });
  it('une séquence rouge rend 1, une séquence refusée 2', async () => {
    expect((await banc(['v2/src/run/run.ts']).lancer([], 1)).rc).toBe(1);
    expect((await banc(['v2/src/run/run.ts']).lancer([], 2)).rc).toBe(2);
  });
  it('refus (code 2) : aucune publication sans --depuis, option inconnue ou sans valeur', async () => {
    const sans = await banc(['v2/src/run/run.ts'], false).lancer([]);
    expect(sans.rc).toBe(2);
    expect(sans.io.erreurs.join('\n')).toMatch(/aucune publication trouvée .* donner --depuis <ref>/);
    for (const args of [['--inconnue'], ['--depuis'], ['--juge'], ['x']]) expect((await banc([]).lancer(args)).rc).toBe(2);
  });
});
