import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    expect(nj.log).toContain('a : 1,00 au premier passage (2 essais jugés sur 3 : timeout), non jugée : timeout');
    const ok = envelopper([{ code: 1, rapport: rapport('a', e) }, { code: 0, rapport: rapport('a', [[1], [1], [1]]) }]);
    expect(ok.code).toBe(0);
  });
});

describe('textes du rejeu : la mesure faite, sa cause (L1287, relecture 2)', () => {
  const rejouer = (seuil: number, premier: unknown[], second: unknown[]) => {
    const d = mkdtempSync(join(tmpdir(), 'eval-l1287-'));
    dirs.push(d);
    const passes = [premier, second];
    let n = 0;
    evalAvecRejeu(['claude', 'plugin', 'eval', '.', '--output-dir', join(d, 'r')], {
      log: () => {},
      run: (_c, args) => {
        const essais = passes[n++]!;
        const dir = option(args, '--output-dir')!;
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'aggregate-result.json'), JSON.stringify({ suite: { threshold: seuil }, partial: false, cases: [{ name: 'c', aggregates: { score: 0.5 }, arms: { with: essais } }] }));
        return 1;
      },
    });
    return readFileSync(join(d, 'r', 'rejeu.md'), 'utf8');
  };
  const ok = { score: 1, error: null };

  it('1,00 sur 2 essais jugés puis 0,67 au rejeu (seuil 0,80) : « est sous le seuil au rejeu », pas « reste »', () => {
    const md = rejouer(0.8, [ok, ok, { score: 0, error: 'timeout' }], [ok, ok, { score: 0, error: null }]);
    expect(md).toContain('Éval rouge : c est sous le seuil au rejeu.');
    expect(md).not.toMatch(/reste sous le seuil|reste dessous/);
  });

  it.each([
    ['error de session', { score: 0, error: 'timeout\nsuite' }, 'timeout'],
    ['grader threw', { score: 0.5, error: null, graders: [{ passed: false, explanation: 'grader threw: judge call failed' }] }, 'grader threw: judge call failed'],
  ])('rejeu sans essai jugé (%s) : la cause est dite', (_n, essai, cause) => {
    const md = rejouer(1, [{ score: 0.5 }, { score: 0.5 }, { score: 0.5 }], [essai, essai, essai]);
    expect(md).toContain(`rejeu impossible (0 essai jugé sur 3 : ${cause}) — échoue`);
    expect(md).not.toContain('undefined');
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

// Relecture de L1287 (30-12) : un rapport écrivait « 0,67 au premier passage, rejoué : 1,00 — échoue » puis « reste sous le seuil ».
type Passage = { essais: (Essai | 'juge')[]; extra?: Record<string, unknown> } | null;
const PANNE_JUGE = 'grader threw: judge call failed: Failed to authenticate';
const passage = (p: NonNullable<Passage>) => {
  const essais = p.essais.map((e) => (e === 'juge'
    ? { score: 0.5, error: null, graders: [{ name: 'regex', passed: true, explanation: 'ok' }, { name: 'juge', passed: false, explanation: PANNE_JUGE }] }
    : { score: e[0], error: e[1] ?? null }));
  return { suite: { threshold: 1 }, costUsd: 0.2, partial: false, ...p.extra, cases: [{ name: 'c1', aggregates: { score: essais.reduce((s, e) => s + e.score, 0) / essais.length }, arms: { with: essais } }] };
};
const PASSAGES: Record<string, Passage> = {
  'vert': { essais: [[1], [1], [1]] },
  'rouge': { essais: [[1], [1], [0]] },
  'réussites et une erreur': { essais: [[1], [1], [0, 'timeout']] },
  'échec et une erreur': { essais: [[1], [0], [0, 'timeout']] },
  'tout en erreur': { essais: [[0, 'timeout'], [0, 'timeout'], [0, 'timeout']] },
  'juge en panne': { essais: ['juge', 'juge', 'juge'] },
  'un juge en panne': { essais: [[1], [1], 'juge'] },
  'partiel vert': { essais: [[1], [1], [1]], extra: { partial: true, partialReason: 'interrupted' } },
  'partiel rouge': { essais: [[0], [0], [0]], extra: { partial: true, partialReason: 'interrupted' } },
  'absent': null,
};
const sousAuJuge = (p: Passage) => !!p && p.essais.some((e) => e !== 'juge' && e[1] === undefined && e[0] < 1);
const reussitTout = (p: Passage) => !!p && p.essais.every((e) => e === 'juge' || e[1] !== undefined || e[0] === 1);
const sousLeSeuil = (p: Passage) => !reussitTout(p);
const note = (e: Essai | 'juge') => (e === 'juge' ? 0.5 : e[0]);
const rougeAuPremier = Object.entries(PASSAGES).filter(([, p]) => p && !p.extra && p.essais.some((e) => note(e) < 1));
const TABLE = rougeAuPremier.flatMap(([a, p]) => Object.entries(PASSAGES).map(([b, r]) => [a, b, p!, r] as const));

describe('rapports et journaux : jamais un score au seuil dit « sous le seuil » (L1287, relecture)', () => {
  it.each(TABLE)('premier « %s » × rejeu « %s »', (_a, _b, premier, rejeu) => {
    const repo = depot();
    mkdirSync(join(repo, 'scripts'));
    writeFileSync(join(repo, 'scripts/eval-plugin.mjs'), '');
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { 'eval:plugin': 'claude plugin eval .' } }));
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'enveloppe');
    const journal: string[] = [];
    let dossier = '';
    let code = -1;
    const out: string[] = [];
    runLotEvals({ root: repo, entries: readEvalEntries(join(repo, 'cadence.yaml')), id: 'L1', files: ['a.md'] }, {
      now: new Date('2026-12-30T10:00:00Z'),
      out: (l) => out.push(l),
      run: (argv, cwd) => {
        dossier = join(cwd, option(argv, '--output-dir')!);
        const passes = [premier, rejeu];
        let n = 0;
        code = evalAvecRejeu(['claude', 'plugin', 'eval', '.', '--output-dir', dossier], {
          log: (s) => journal.push(s),
          run: (_c, args) => {
            const p = passes[n++]!;
            const dir = option(args, '--output-dir')!;
            mkdirSync(dir, { recursive: true });
            if (!p) return 2;
            writeFileSync(join(dir, 'aggregate-result.json'), JSON.stringify(passage(p)));
            return p.extra ? 2 : p.essais.every((e) => note(e) === 1) ? 0 : 1;
          },
        });
        return code;
      },
    });
    const tout = [...journal, ...out].join('\n');
    // « sous le seuil (x) » : seulement quand les essais jugés du premier passage sont sous le seuil
    if (!sousLeSeuil(premier)) expect(tout).not.toMatch(/sous le seuil \(/);
    expect(tout).not.toMatch(/sous le seuil \(1,00\)/);
    expect(tout).not.toMatch(/rouge \(code \d\), score 1,00/);
    // rien d'inventé : ni « undefined » ni « null », et « sous le seuil au rejeu » seulement quand un essai jugé du rejeu l'est
    const md = join(dossier, 'rejeu.md');
    const tous = `${tout}\n${existsSync(md) ? readFileSync(md, 'utf8') : ''}`;
    expect(tous).not.toMatch(/undefined|\bnull\b/);
    expect(tous).not.toMatch(/reste sous le seuil/);
    if (!sousAuJuge(rejeu)) expect(tous).not.toMatch(/c1 est sous le seuil au rejeu/);
    for (const ligne of tous.split('\n')) if (/rejeu impossible/.test(ligne)) expect(tous).not.toMatch(/c1 est sous le seuil au rejeu/);
    // « échoue » face à un 1,00 dit pourquoi
    for (const ligne of tout.split('\n')) if (/rejoué : 1,00.*échoue/.test(ligne)) expect(ligne).toMatch(/essais? jugés? sur|rapport partiel/);
    if (code === 3) expect(tout).not.toMatch(/Éval rouge|— échoue|rouge \(code/);
    if (code === 1) expect(tout).toMatch(/Éval rouge/);
  });

  it('le scénario de la relecture : rouge, puis deux réussites et un délai : rouge tenu du premier passage, et le texte le dit', () => {
    const repo = depot();
    const r = jouer(repo, ['a.md'], [
      { code: 1, rapport: passage(PASSAGES['rouge']!) },
      { code: 1, rapport: passage(PASSAGES['réussites et une erreur']!) },
    ]);
    // sans enveloppe et sans erreur au premier passage : pas de second appel
    expect(r.appels).toHaveLength(1);
    const d = mkdtempSync(join(tmpdir(), 'eval-l1287-'));
    dirs.push(d);
    let n = 0;
    const log: string[] = [];
    const code = evalAvecRejeu(['claude', '--output-dir', d], {
      log: (s) => log.push(s),
      run: (_c, args) => {
        const dir = option(args, '--output-dir')!;
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'aggregate-result.json'), JSON.stringify(passage(PASSAGES[n++ ? 'réussites et une erreur' : 'rouge']!)));
        return 1;
      },
    });
    expect(code).toBe(1);
    expect(log.join('\n')).toContain('c1 : 0,67 au premier passage, rejoué : 1,00 (2 essais jugés sur 3 : timeout) — échoue : le rejeu ne juge pas, le rouge du premier passage reste');
    expect(log.join('\n')).toContain('Éval rouge : c1 échoue sur son premier passage, le rejeu n\'ayant pas jugé.');
  });

  it('panne du seul juge (error nul, « grader threw » dans graders[]) : essai non jugé, l\'explication pour cause', () => {
    const repo = depot();
    const r = jouer(repo, ['a.md'], [{ code: 1, rapport: passage(PASSAGES['juge en panne']!) }]);
    expect(r.code).toBe(3);
    expect(r.out).toContain(`c1 : non jugée : ${PANNE_JUGE}`);
    expect(refus(repo, ['a.md'])).not.toMatch(/rouge|corriger le lot/);
  });
});
