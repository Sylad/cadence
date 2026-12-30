import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evalAvecRejeu, option } from '../scripts/eval-plugin.mjs';
import { evalRefusal, readEvalEntries, readEvalRecords, runLotEvals } from '../src/lot-evals.js';
import { jouerSuite } from '../src/release/release-suite.js';
import { git } from './session-harness.js';
import { cleanupTempDirs, gitRepo } from './helpers.js';

// L1287 : le 30-12 à 08 h 32 (L1130), connexion expirée, les trois essais en erreur ont donné « rouge (code 2) — corriger le lot ».
// Fixtures : rapports réels de claude plugin eval réduits aux champs lus (scores, erreurs, partial).
afterAll(cleanupTempDirs);
const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

type Essai = [score: number, error?: string];
const rapport = (nom: string, essais: Essai[], extra: Record<string, unknown> = {}) => ({
  suite: { threshold: 1 }, costUsd: 0.2, partial: false, ...extra,
  cases: [{ name: nom, aggregates: { score: essais.reduce((s, [v]) => s + v, 0) / essais.length },
    arms: { with: essais.map(([score, error]) => ({ score, error: error ?? null })) } }],
});
const reel = (nom: string): { cases: { name: string }[] } => {
  const r = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/eval-l1287', `${nom}.json`), 'utf8'));
  return r;
};
const sousLeNom = (r: ReturnType<typeof reel>, nom: string) => ({ ...r, cases: r.cases.map((c) => ({ ...c, name: nom })) });
const panne = (n: number): Essai[] => Array.from({ length: n }, () => [0, 'exit 1: Not logged in · Please run /login\nsuite']);

/** Un dépôt à deux cas : c1 couvre a.md, c2 couvre b.md. */
function depot() {
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), 'evals:\n  - paths: [a.md]\n    cases: [c1]\n  - paths: [b.md]\n    cases: [c2]\n');
  writeFileSync(join(repo, '.gitignore'), 'evals/results/\n');
  for (const c of ['c1', 'c2']) {
    mkdirSync(join(repo, 'evals', c), { recursive: true });
    writeFileSync(join(repo, 'evals', c, 'prompt.md'), 'q\n');
  }
  writeFileSync(join(repo, 'a.md'), 'a\n');
  writeFileSync(join(repo, 'b.md'), 'b\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'base');
  return repo;
}

interface Appel { code: number; rapport?: unknown; brut?: string }
/** Joue cadence eval avec un faux run : une réponse par appel, écrite dans le --output-dir demandé. */
function jouer(repo: string, files: string[], reponses: Appel[], quand = '2026-12-30T10:00:00Z') {
  const out: string[] = [];
  const appels: string[][] = [];
  const code = runLotEvals({ root: repo, entries: readEvalEntries(join(repo, 'cadence.yaml')), id: 'L1', files }, {
    now: new Date(quand),
    out: (l) => out.push(l),
    run: (argv, cwd) => {
      const r = reponses[appels.length]!;
      appels.push(argv);
      const dir = join(cwd, option(argv, '--output-dir')!);
      mkdirSync(dir, { recursive: true });
      if (r.rapport) writeFileSync(join(dir, 'aggregate-result.json'), JSON.stringify(r.rapport));
      if (r.brut !== undefined) writeFileSync(join(dir, 'aggregate-result.json'), r.brut);
      return r.code;
    },
  });
  return { code, out: out.join('\n'), appels };
}
const refus = (repo: string, files: string[]) => evalRefusal(repo, readEvalEntries(join(repo, 'cadence.yaml')), 'L1', files);

describe('une évaluation qui n\'a pas pu juger ne se dit pas « rouge » (L1287)', () => {
  it('C1, C2, C3 : le rapport réel du 30-12 (connexion expirée) → « non jugée : <cause> », code 3, champ nonJuge, raf done refuse sans dire rouge', () => {
    const repo = depot();
    const r = jouer(repo, ['a.md'], [{ code: 2, rapport: sousLeNom(reel('auth-failed'), 'c1') }]);
    expect(r.code).toBe(3);
    expect(r.out).toMatch(/L1 · c1 : non jugée : exit 1: Not logged in · Please run \/login — evals\/results\/L1-c1-/);
    expect(r.out).not.toMatch(/rouge|corriger le lot/);
    expect(r.appels).toHaveLength(1); // C9 : pas de rejeu, il échouerait pareil
    expect(readEvalRecords(repo)[0]).toMatchObject({ case: 'c1', code: 3, score: null, nonJuge: 'exit 1: Not logged in · Please run /login' });
    const texte = refus(repo, ['a.md'])!;
    expect(texte).toMatch(/c1 \(non jugée : exit 1: Not logged in/);
    expect(texte).not.toMatch(/rouge|corriger le lot/);
  });

  it('C4 : un verdict non jugé n\'efface ni un vert ni un rouge antérieur au même contenu', () => {
    const repo = depot();
    const panneDe = (n: string) => ({ code: 2, rapport: rapport(n, panne(3), { partial: true, partialReason: 'auth_failed' }) });
    jouer(repo, ['a.md'], [{ code: 0, rapport: rapport('c1', [[1], [1], [1]]) }]);
    jouer(repo, ['b.md'], [{ code: 1, rapport: rapport('c2', [[0], [0], [0]]) }]);
    // ajoutés à la main : un lot dont le cas est déjà vert n'est pas rejoué
    const fichier = join(git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'cadence/evals-lots.json');
    const registre = readEvalRecords(repo);
    writeFileSync(fichier, JSON.stringify([...registre, { ...registre[0], code: 3, nonJuge: 'x' }]));
    expect(refus(repo, ['a.md'])).toBeNull();
    jouer(repo, ['b.md'], [panneDe('c2')]);
    expect(refus(repo, ['b.md'])).toMatch(/c2 \(rouge au dernier rejeu/);
  });

  it('C5 : un essai en erreur sur trois, sans rejeu par l\'enveloppe : le cas est rejoué une fois, l\'erreur n\'est pas comptée', () => {
    const repo = depot();
    const r = jouer(repo, ['a.md'], [
      { code: 1, rapport: rapport('c1', [[1], [1], [0, 'timeout']]) },
      { code: 0, rapport: rapport('c1', [[1], [1], [1]]) },
    ]);
    expect(r.code).toBe(0);
    expect(r.appels).toHaveLength(2);
    expect(option(r.appels[1]!, '--output-dir')).toMatch(/rejeu\/c1$/);
    expect(readEvalRecords(repo)[0]).toMatchObject({ code: 0, score: 1 });
  });

  it('C5 : rejeu encore en erreur → non jugée ; les essais sans erreur suffisants à un rouge → rouge', () => {
    const repo = depot();
    const e: Essai[] = [[1], [1], [0, 'timeout']];
    const nj = jouer(repo, ['a.md'], [{ code: 1, rapport: rapport('c1', e) }, { code: 1, rapport: rapport('c1', e) }]);
    expect(nj.code).toBe(3);
    expect(nj.out).toContain('c1 : non jugée : timeout');
    const rouge = jouer(repo, ['b.md'], [{ code: 1, rapport: rapport('c2', [[0.5], [1], [0, 'timeout']]) }, { code: 1, rapport: rapport('c2', panne(3)) }]);
    expect(rouge.code).toBe(1);
    expect(readEvalRecords(repo).at(-1)).toMatchObject({ case: 'c2', score: 0.75 });
    expect(readEvalRecords(repo).at(-1)).not.toHaveProperty('nonJuge');
  });

  it('C6 : une réponse qui contient « Not logged in » avec error null est jugée normalement', () => {
    const repo = depot();
    const a = rapport('c1', [[1], [1], [1]]);
    a.cases[0]!.arms.with[0] = { score: 1, error: null, response: 'Not logged in · Please run /login' } as never;
    expect(jouer(repo, ['a.md'], [{ code: 0, rapport: a }]).code).toBe(0);
    expect(jouer(repo, ['b.md'], [{ code: 1, rapport: rapport('c2', [[0], [0], [0]]) }]).out).toMatch(/c2 : rouge \(code 1\)/);
  });

  it('C7, C10 : un rouge et un non jugé → code 1, chacun dit à part', () => {
    const repo = depot();
    const r = jouer(repo, ['a.md', 'b.md'], [
      { code: 1, rapport: rapport('c1', [[1], [0.5], [0.5]]) },
      { code: 2, rapport: rapport('c2', panne(3), { partial: true, partialReason: 'auth_failed' }) },
    ]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/L1 : c1 rouge\(s\) — lire le rapport, corriger le lot/);
    expect(r.out).toMatch(/L1 : c2 non jugée\(s\)/);
  });

  it('C8 : rapport absent ou illisible → « non jugée : pas de rapport »', () => {
    for (const reponse of [{ code: 1 }, { code: 1, brut: '{ tronq' }]) {
      const r = jouer(depot(), ['a.md'], [reponse]);
      expect(r.code).toBe(3);
      expect(r.out).toContain('c1 : non jugée : pas de rapport');
    }
  });

  it('rapport réel partiel (interrupted, sans erreur dans le bras with) : rouge seulement si les essais joués le sont', () => {
    const r = reel('interrompu');
    const vert = jouer(depot(), ['a.md'], [{ code: 2, rapport: sousLeNom({ ...r, cases: [r.cases[0]!] }, 'c1') }]);
    expect(vert.out).toContain('non jugée : interrupted');
    const rouge = jouer(depot(), ['a.md'], [{ code: 2, rapport: sousLeNom({ ...r, cases: [r.cases[1]!] }, 'c1') }]);
    expect(rouge.code).toBe(1);
  });
});

describe('enveloppe de rejeu : non jugée (L1287)', () => {
  const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'eval-l1287-')); dirs.push(d); return d; };
  function envelopper(reponses: { code: number; rapport: unknown }[]) {
    const out = join(tmp(), 'r');
    const appels: string[][] = [];
    const log: string[] = [];
    const code = evalAvecRejeu(['claude', 'plugin', 'eval', '.', '--output-dir', out], {
      log: (s) => log.push(s),
      run: (_c, args) => {
        const r = reponses[appels.length]!;
        appels.push(args);
        const dir = option(args, '--output-dir')!;
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'aggregate-result.json'), JSON.stringify(r.rapport));
        return r.code;
      },
    });
    return { code, appels, log: log.join('\n') };
  }

  it('tous les essais en erreur : pas de rejeu, code 3, « non jugée » et la cause, partiel ou non', () => {
    for (const [code, extra] of [[2, { partial: true, partialReason: 'auth_failed' }], [1, {}]] as const) {
      const r = envelopper([{ code, rapport: rapport('a', panne(3), extra) }]);
      expect(r.code).toBe(3);
      expect(r.appels).toHaveLength(1);
      expect(r.log).toContain('non jugée : exit 1: Not logged in');
      expect(r.log).not.toMatch(/Éval rouge|— échoue/);
    }
  });

  it('un essai en erreur puis un rejeu encore en erreur : non jugée (code 3) ; un rejeu propre et vert : 0', () => {
    const e: Essai[] = [[1], [1], [0, 'timeout']];
    const nj = envelopper([{ code: 1, rapport: rapport('a', e) }, { code: 1, rapport: rapport('a', e) }]);
    expect(nj.code).toBe(3);
    expect(nj.log).toContain('a : 0,67 au premier passage, non jugée : timeout');
    const ok = envelopper([{ code: 1, rapport: rapport('a', e) }, { code: 0, rapport: rapport('a', [[1], [1], [1]]) }]);
    expect(ok.code).toBe(0);
  });
});

describe('cadence release --suite : éval non jugée (L1287)', () => {
  it('le tag est retiré et le message dit « non jugée », pas un cas rouge', () => {
    const out: string[] = [];
    const info = { version: '1.0.0', hasEvalScript: true, hasEvalReplay: true, isPrivate: true, packageName: '', hasServiceScript: false, pluginName: '', marketplaceName: '' };
    const x = { lancer: (argv: string[]) => ({ code: argv.includes('eval:plugin') ? 3 : 0, sortie: '' }), attendre: () => {} };
    expect(jouerSuite(info as never, { files: ['package.json'], branch: 'main', depuis: 'porte' }, x as never, (l) => out.push(l), () => {})).toBe(1);
    expect(out.join('\n')).toMatch(/non jugée \(code 3\).*relancer après correction de la cause/);
    expect(out.join('\n')).toMatch(/tag v1\.0\.0 retiré/);
  });
});
