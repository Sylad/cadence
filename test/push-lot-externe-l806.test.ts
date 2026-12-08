// L806 : la garde de revue au push et la ligne « livré : » de deliver prenaient le lot cité d'un AUTRE dépôt pour le lot homonyme du dépôt courant.
// Vécu 22-11 : un article écrit dans codex pour le L41 d'evatosorus (« lot du plan d'evatosorus ») refusé au push faute de verdict sur le L41 de codex, puis
// « livré : L41 » écrit sur le L41 de codex par cadence deliver. Le lot absorbe aussi L830 (rebase), L909/L940 (une citation n'est pas le lot du commit),
// L926 (un commit de registre ne livre rien) et L935 (renommages, documents du registre).
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { deliveredIds } from '../src/deliver/deliver-lots.js';
import { changedFiles, preloadChangedFiles } from '../src/git.js';
import { isRequestFile } from '../src/plan/plan-side.js';
import { Plan } from '../src/plan/plan.js';
import { subjectLots } from '../src/push/sujet-lots.js';
import { cleanupTempDirs, commit, NO_BACKGROUND_GIT, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', [...NO_BACKGROUND_GIT, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const head = (dir: string) => git(dir, 'rev-parse', 'HEAD');
const push = (local: string, remote: string) => `refs/heads/main ${local} refs/heads/main ${remote}\n`;

async function cli(dir: string, stdin: string, ...argv: string[]) {
  const err: string[] = [];
  const code = await run(argv, {
    cwd: dir, env: { RAF_TODAY: '2026-11-17' }, out: () => {}, err: (l) => err.push(l), now: () => new Date('2026-11-17T12:00:00'), stdin: () => stdin,
  });
  return { code, err: err.join('\n') };
}

const prePush = (dir: string, stdin: string) => cli(dir, stdin, 'hook', 'pre-push', 'origin');

function repo(parent: string, name: string): string {
  const dir = join(parent, name);
  mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'commit.gpgsign', 'false');
  return dir;
}

function change(dir: string, file: string, text: string, message: string, date = '2026-11-17T10:00:00'): string {
  mkdirSync(join(dir, file, '..'), { recursive: true });
  writeFileSync(join(dir, file), text);
  git(dir, 'add', file);
  commit(dir, message, date);
  return head(dir);
}

const commitPlan = (dir: string, date: string) => {
  git(dir, 'add', '-A');
  commit(dir, 'plan: verdict', date);
};

/** Deux projets frères : `codex` (revue exigée ; L1 et L2 démarrés, jamais relus) et `evatosorus` (son L1 démarré) ; les deux L1 sont homonymes. */
async function projects() {
  const parent = tempDir();
  const eva = repo(parent, 'evatosorus');
  await cli(eva, '', 'init', '--no-hook');
  await cli(eva, '', 'add', 'Article Evatosorus');
  await cli(eva, '', 'start', 'L1');
  commitPlan(eva, '2026-11-16T09:00:00');
  const codex = repo(parent, 'codex');
  await cli(codex, '', 'init', '--no-hook');
  await cli(codex, '', 'review', 'enable');
  await cli(codex, '', 'add', 'Cache');
  await cli(codex, '', 'add', 'Légende');
  await cli(codex, '', 'start', 'L1');
  await cli(codex, '', 'start', 'L2');
  const base = change(codex, 'README.md', 'x\n', 'init', '2026-11-16T09:00:00');
  return { parent, codex, eva, base };
}

describe('hook pre-push : le lot d\'un autre dépôt cité en toutes lettres est jugé sur le plan de ce dépôt (L806)', () => {
  it('R1 — « lot du plan d\'evatosorus » : sans verdict d\'evatosorus refusé en nommant evatosorus:L1 ; verdict noté là-bas, le push passe', async () => {
    const { codex, eva, base } = await projects();
    const a = change(codex, 'articles/eva.md', 'a\n', 'content(L1): article sur le cache — lot du plan d\'evatosorus');
    const before = await prePush(codex, push(a, base));
    expect(before.code).toBe(3);
    expect(before.err).toContain(`evatosorus:L1 (${a.slice(0, 7)})`);
    expect(before.err).toContain('(dans evatosorus) raf review L1');
    expect(before.err).not.toContain(' L1 (');
    await cli(eva, '', 'review', 'L1', 'conforme');
    commitPlan(eva, '2026-11-17T11:00:00');
    const after = await prePush(codex, push(a, base));
    expect(after.err).toBe('');
    expect(after.code).toBe(0);
  });

  it('R2 — « L1 d\'evatosorus » et « L1 de evatosorus » : ce lot-là est celui d\'evatosorus, un autre lot du sujet reste d\'ici', async () => {
    const { codex, eva, base } = await projects();
    await cli(eva, '', 'review', 'L1', 'conforme');
    commitPlan(eva, '2026-11-17T11:00:00');
    const a = change(codex, 'articles/a.md', 'a\n', 'content: article pour L1 d\'evatosorus', '2026-11-17T09:00:00');
    expect((await prePush(codex, push(a, base))).code).toBe(0);
    const b = change(codex, 'articles/b.md', 'b\n', 'content: article (L1 de evatosorus, L2)', '2026-11-17T09:30:00');
    const r = await prePush(codex, push(b, a));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`L2 (${b.slice(0, 7)})`);
    expect(r.err).not.toContain('L1');
  });

  it('R1b (revue r1, vécu cc1af3b) — « lot du plan d\'evatosorus » dans le CORPS : refusé en nommant evatosorus:L1, jamais le L1 d\'ici', async () => {
    const { codex, base } = await projects();
    const a = change(codex, 'articles/eva.md', 'a\n', 'content(L1): article sur le cache\n\nÉcrit dans codex pour le lot du plan d\'evatosorus.');
    const r = await prePush(codex, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`evatosorus:L1 (${a.slice(0, 7)})`);
    expect(r.err).not.toContain(' L1 (');
  });

  it('R3 — un mot qui n\'est pas un projet voisin (« L1 de la vague », « plan de reprise ») laisse le lot d\'ici : refusé sans verdict', async () => {
    const { codex, base } = await projects();
    const a = change(codex, 'src/a.ts', '1\n', 'fix(L1): cache, comme L1 de la vague — plan de reprise');
    const r = await prePush(codex, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`L1 (${a.slice(0, 7)})`);
  });

  it('R4 (L940) — « L1: titre … (test L2 R8) » : le commit est de L1 seul ; L1 relu, le push passe malgré L2 sans verdict', async () => {
    const { codex, base } = await projects();
    const a = change(codex, 'src/a.ts', '1\n', 'L1: titre du cache (test L2 R8)');
    await cli(codex, '', 'review', 'L1', 'conforme');
    const r = await prePush(codex, push(a, base));
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
  });

  it('R5 (L830) — lot relu, puis rebasé sur un commit d\'autrui (bot) : même diff, le verdict tient et le push passe', async () => {
    const { codex, base } = await projects();
    const origin = repo(tempDir(), 'origin');
    git(origin, 'config', 'receive.denyCurrentBranch', 'ignore');
    git(codex, 'remote', 'add', 'origin', origin);
    git(codex, 'push', '-q', 'origin', 'main');
    change(codex, 'src/a.ts', '1\n', 'feat(L1): cache');
    await cli(codex, '', 'review', 'L1', 'conforme');
    commitPlan(codex, '2026-11-17T11:00:00');
    // Le bot pousse sur le distant pendant ce temps ; le lot est rebasé dessus.
    const bot = repo(tempDir(), 'bot');
    git(bot, 'pull', '-q', origin, 'main');
    change(bot, 'bot.txt', 'b\n', 'chore: bot', '2026-11-17T10:30:00');
    git(bot, 'push', '-q', origin, 'HEAD:main');
    git(codex, 'fetch', '-q', 'origin');
    git(codex, 'rebase', '-q', 'origin/main');
    const r = await prePush(codex, push(head(codex), git(codex, 'rev-parse', 'origin/main')));
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
  });
});

describe('subjectLots : les lots d\'un sujet et leur projet (L806, L909, L940)', () => {
  const refsOf = (text: string) => [...text.matchAll(/\b([LD]-?\d+|UXW-\d+)(?:\/(t\d+))?\b/g)].map((m) => (m[2] ? { lot: m[1], task: m[2] } : { lot: m[1] }));
  const known = (...names: string[]) => (name: string) => names.includes(name);
  const lots = (subject: string, current = 'codex', siblings = known('evatosorus'), body = '') => {
    const r = subjectLots(subject, refsOf, current, siblings, body);
    return { local: r.local.map((x) => x.lot), siblings: r.siblings.map((x) => `${x.project}:${x.lot}`) };
  };

  it('lot du plan d\'un projet frère : tous les lots du sujet sont les siens', () => {
    expect(lots('content(L41): article — lot du plan d\'evatosorus')).toEqual({ local: [], siblings: ['evatosorus:L41'] });
    expect(lots('content(L41): article — lot du plan de evatosorus')).toEqual({ local: [], siblings: ['evatosorus:L41'] });
    expect(lots('content(L41): article — lots d’evatosorus')).toEqual({ local: [], siblings: ['evatosorus:L41'] });
    expect(lots('content: article pour L41 (dépôt d’evatosorus)')).toEqual({ local: [], siblings: ['evatosorus:L41'] });
  });

  it('revue r1 — le corps dit le projet (vécu cc1af3b) ; ses identifiants restent des renvois', () => {
    const body = 'Article écrit dans codex pour le lot du plan d\'evatosorus.';
    expect(lots('content(L41): article sur le cache', 'codex', known('evatosorus'), body)).toEqual({ local: [], siblings: ['evatosorus:L41'] });
    expect(lots('content(L41, L42): articles', 'codex', known('evatosorus'), 'Le L41 d\'evatosorus ; L7 aussi.')).toEqual({
      local: ['L42'], siblings: ['evatosorus:L41'],
    });
    expect(lots('content: article', 'codex', known('evatosorus'), 'Pour L41 d\'evatosorus.')).toEqual({ local: [], siblings: [] });
  });

  it('revue r1 — une portée ou un préfixe explicites l\'emportent sur « plan de <voisin> » sans le mot lot, et une citation ne compte pas', () => {
    expect(lots('fix(L5): le hook lit le plan d\'evatosorus')).toEqual({ local: ['L5'], siblings: [] });
    expect(lots('L5: lire le dépôt de evatosorus')).toEqual({ local: ['L5'], siblings: [] });
    expect(lots('fix(L5): garde', 'codex', known('evatosorus'), 'Le hook lit le plan d\'evatosorus pour juger son lot.')).toEqual({ local: ['L5'], siblings: [] });
    expect(lots('fix(L5): garde', 'codex', known('evatosorus'), 'Un sujet « … lot du plan d\'evatosorus » est jugé là-bas.')).toEqual({
      local: ['L5'], siblings: [],
    });
    expect(lots('fix(L5): garde', 'codex', known('evatosorus'), 'Un sujet `L5 d\'evatosorus` est jugé là-bas.')).toEqual({ local: ['L5'], siblings: [] });
  });

  it('le projet courant ou un projet inconnu cité ainsi ne change rien', () => {
    expect(lots('content(L41): lot du plan de codex')).toEqual({ local: ['L41'], siblings: [] });
    expect(lots('content(L41): lot du plan de reprise')).toEqual({ local: ['L41'], siblings: [] });
  });

  it('un préfixe en tête désigne seul le lot ; une citation après lui reste une citation (L940)', () => {
    expect(lots('L113: titre … (test L62 R8)')).toEqual({ local: ['L113'], siblings: [] });
    expect(lots('L1 : cache vidé, comme L2')).toEqual({ local: ['L1'], siblings: [] });
    expect(lots('fix(qualite): un lot écrit son fragment (L1)')).toEqual({ local: ['L1'], siblings: [] });
  });

  it('un commit registre: ne désigne un lot que par sa portée, un plan: aussi par les lots qui ouvrent sa description (L909)', () => {
    expect(lots('registre: D-6 — UXW-41 vérifié, reste UXW-45')).toEqual({ local: [], siblings: [] });
    expect(lots('plan: L5 terminé')).toEqual({ local: ['L5'], siblings: [] });
    expect(lots('plan: L5, L6 ouverts')).toEqual({ local: ['L5', 'L6'], siblings: [] });
    expect(lots('plan: crée L2 (L1 cité en réglage)')).toEqual({ local: [], siblings: [] });
    expect(lots('plan: revues auto — L806 non conforme, L1082 conforme')).toEqual({ local: [], siblings: [] });
    expect(lots('plan(L269): sous-tâches')).toEqual({ local: ['L269'], siblings: [] });
  });

  it('la portée « L41 avatar-pandora » (L978) garde son sens', () => {
    expect(lots('content(L41 avatar-pandora, L12): article', 'codex', known())).toEqual({ local: ['L12'], siblings: ['avatar-pandora:L41'] });
  });
});

describe('deliver : les lots livrés sont ceux du sujet, jamais ceux d\'un autre dépôt ni d\'un commit de registre (L806, L926)', () => {
  it('un article pour le L1 d\'evatosorus et un registre qui cite L2 ne livrent rien dans codex ; un commit de L2 le livre', async () => {
    const { codex, base } = await projects();
    change(codex, 'articles/eva.md', 'a\n', 'content(L1): article — lot du plan d\'evatosorus');
    change(codex, '.cadence/demandes/D-3.json', '{"id":"D-3","texte":"x","etat":"ouverte"}\n', 'registre: D-3 notée pour L2');
    const sha = change(codex, 'notes.txt', 'n\n', 'docs: notes\n\nSuite de L1 et L2.');
    const ctx = { root: codex, plan: Plan.load(join(codex, '.cadence/raf.yaml')), today: '2026-11-17', out: () => {}, err: () => {} };
    expect(deliveredIds(ctx, base, sha)).toEqual([]);
    const body = change(codex, 'articles/eva2.md', 'b\n', 'content(L1): suite de l\'article\n\nLot du plan d\'evatosorus.');
    expect(deliveredIds(ctx, base, body)).toEqual([]);
    const l2 = change(codex, 'src/l2.ts', '2\n', 'feat(L2): légende');
    expect(deliveredIds(ctx, base, l2)).toEqual(['L2']);
  });
});

describe('registre des demandes : renommages et noms des documents (L935)', () => {
  it('un code renommé vers .cadence/demandes/ garde ses deux noms au préchargement, comme diff-tree', () => {
    const dir = repo(tempDir(), 'r');
    change(dir, 'src/code.json', '{"a":1,"b":2,"c":3,"d":4}\n', 'feat: code');
    mkdirSync(join(dir, '.cadence/demandes'), { recursive: true });
    renameSync(join(dir, 'src/code.json'), join(dir, '.cadence/demandes/D-1.json'));
    git(dir, 'add', '-A');
    commit(dir, 'registre: D-1');
    const sha = head(dir);
    const direct = changedFiles(dir, sha).sort();
    expect(direct).toEqual(['.cadence/demandes/D-1.json', 'src/code.json']);
    preloadChangedFiles(dir, [sha, git(dir, 'rev-parse', 'HEAD^')]);
    expect(changedFiles(dir, sha).sort()).toEqual(direct);
  });

  it('seul .cadence/demandes/D-<n>.json est un document du registre', () => {
    expect(isRequestFile('.cadence/demandes/D-12.json')).toBe(true);
    for (const f of ['.cadence/demandes/notes.json', '.cadence/demandes/archive/D-1.json', '.cadence/demandes/D-1.md', '.cadence/demandes/D-x.json']) {
      expect(isRequestFile(f)).toBe(false);
    }
  });
});
