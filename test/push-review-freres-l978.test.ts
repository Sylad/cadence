import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { siblingRefs } from '../src/push/push-review-freres.js';
import { cleanupTempDirs, commit, NO_BACKGROUND_GIT, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', [...NO_BACKGROUND_GIT, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const head = (dir: string) => git(dir, 'rev-parse', 'HEAD');
const push = (local: string, remote: string) => `refs/heads/main ${local} refs/heads/main ${remote}\n`;

async function cli(dir: string, stdin: string, ...argv: string[]) {
  return cliOn('2026-11-17', dir, stdin, ...argv);
}

/** La CLI un jour donné (`RAF_TODAY`) : la revue notée ce jour-là porte cette date. */
async function cliOn(today: string, dir: string, stdin: string, ...argv: string[]) {
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: today }, out: () => {}, err: (l) => err.push(l), now: () => new Date('2026-11-17T12:00:00'), stdin: () => stdin });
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

/** Le plan du projet commité à `date` (le verdict y entre à cette heure). */
function commitPlan(dir: string, date: string): void {
  git(dir, 'add', '-A');
  commit(dir, 'plan: verdict', date);
}

/**
 * Deux projets frères sous un même dossier : `codex` (revue exigée, son propre L1 démarré, jamais relu) et `pandora` (son L1 démarré). Le L1 de codex et celui de
 * pandora sont homonymes : la collision de numéro du 30-11 (claude-code-codex L41 et avatar-pandora L41).
 */
async function projects() {
  const parent = tempDir();
  const pandora = repo(parent, 'pandora');
  await cli(pandora, '', 'init', '--no-hook');
  await cli(pandora, '', 'add', 'Article Pandora');
  await cli(pandora, '', 'start', 'L1');
  commitPlan(pandora, '2026-11-16T09:00:00');
  const codex = repo(parent, 'codex');
  await cli(codex, '', 'init', '--no-hook');
  await cli(codex, '', 'review', 'enable');
  await cli(codex, '', 'add', 'Cache');
  await cli(codex, '', 'start', 'L1');
  const base = change(codex, 'README.md', 'x\n', 'init', '2026-11-16T09:00:00');
  return { parent, codex, pandora, base };
}

describe('hook pre-push : un lot cité avec un projet frère est jugé sur le plan de ce projet (L978)', () => {
  it('R1 — collision de numéro : verdict noté sur L1 de pandora après le commit, L1 de codex jamais relu : le push passe', async () => {
    const { codex, pandora, base } = await projects();
    const a = change(codex, 'articles/pandora.md', 'a\n', 'content(L1 pandora): article');
    // Sans le projet cité, le même commit tombe sur le L1 homonyme de codex, sans verdict : refusé (le refus du 30-11).
    const ordinary = change(codex, 'articles/autre.md', 'b\n', 'content(L1): article');
    expect((await prePush(codex, push(ordinary, a))).code).toBe(3);
    await cli(pandora, '', 'review', 'L1', 'conforme');
    commitPlan(pandora, '2026-11-17T11:00:00');
    const r = await prePush(codex, push(a, base));
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
  });

  it('R2 — verdict absent du projet cité, alors que le L1 homonyme de codex est relu : refusé, le lot nommé avec son projet', async () => {
    const { codex, base } = await projects();
    const a = change(codex, 'articles/pandora.md', 'a\n', 'content(L1 pandora): article');
    await cli(codex, '', 'review', 'L1', 'conforme');
    const r = await prePush(codex, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`pandora:L1 (${a.slice(0, 7)})`);
    expect(r.err).toContain('(dans pandora) raf review L1 "verdict"');
    expect(r.err).not.toContain(' L1 (');
  });

  it('R3 — verdict du projet cité noté avant le commit : pas postérieur, refusé', async () => {
    const { codex, pandora, base } = await projects();
    await cli(pandora, '', 'review', 'L1', 'conforme');
    commitPlan(pandora, '2026-11-17T08:00:00');
    const a = change(codex, 'articles/pandora.md', 'a\n', 'content(L1 pandora): article');
    const r = await prePush(codex, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`pandora:L1 (${a.slice(0, 7)})`);
  });

  it('R4 — verdict noté dans l\'arbre de travail du projet cité, pas encore commité : sans date, il ne compte pas (revue r1) ; commité, le push passe', async () => {
    const { codex, pandora, base } = await projects();
    const a = change(codex, 'articles/pandora.md', 'a\n', 'content(L1 pandora): article');
    await cli(pandora, '', 'review', 'L1', 'conforme');
    const r = await prePush(codex, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain('(dans pandora) raf review L1 "verdict" puis commiter le plan');
    commitPlan(pandora, '2026-11-17T11:00:00');
    expect((await prePush(codex, push(a, base))).code).toBe(0);
  });

  it('R9 — X1 : verdict commité avant le commit, puis plan du frère amendé (date de commit rajeunie, date d\'auteur gardée) : toujours refusé', async () => {
    const { codex, pandora, base } = await projects();
    await cli(pandora, '', 'review', 'L1', 'conforme');
    commitPlan(pandora, '2026-11-17T08:00:00');
    const a = change(codex, 'articles/pandora.md', 'a\n', 'content(L1 pandora): article');
    expect((await prePush(codex, push(a, base))).code).toBe(3);
    // Un rebase ou un amend du plan frère, sans nouvelle revue : la date de commit passe à 12:00, la date d'auteur reste 08:00.
    execFileSync('git', [...NO_BACKGROUND_GIT, 'commit', '--amend', '--no-edit', '-q'], { cwd: pandora, env: { ...process.env, GIT_COMMITTER_DATE: '2026-11-17T12:00:00' } });
    expect(git(pandora, 'log', '-1', '--format=%ci')).toContain('12:00:00');
    const r = await prePush(codex, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`pandora:L1 (${a.slice(0, 7)})`);
  });

  it('R10 — X2 : revue notée dans le frère sans commiter le plan, puis un correctif écrit sans revue : refusé, même une fois le plan commité un autre jour', async () => {
    const { codex, pandora, base } = await projects();
    await cliOn('2026-11-17', pandora, '', 'review', 'L1', 'conforme');
    const a = change(codex, 'articles/pandora.md', 'a\n', 'fix(L1 pandora): correctif', '2026-11-18T10:00:00');
    expect((await prePush(codex, push(a, base))).code).toBe(3);
    // Le plan commité après coup (date d'auteur postérieure au commit jugé) : la revue reste datée du 17, antérieure au correctif du 18.
    commitPlan(pandora, '2026-11-18T11:00:00');
    const r = await prePush(codex, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`pandora:L1 (${a.slice(0, 7)})`);
  });

  it('R11 — lot du frère qui déclare ce dépôt (repos:) : la revue vaut pour le sha relu ici, même non commitée ; un commit écrit après elle est refusé', async () => {
    const { codex, pandora, base } = await projects();
    const planPath = join(pandora, '.cadence', 'raf.yaml');
    writeFileSync(planPath, readFileSync(planPath, 'utf8').replace(/- id: L1\n/, '- id: L1\n    repos: [../codex]\n'));
    commitPlan(pandora, '2026-11-17T09:30:00');
    const a = change(codex, 'articles/pandora.md', 'a\n', 'content(L1 pandora): article');
    await cli(pandora, '', 'review', 'L1', 'conforme');
    expect(readFileSync(planPath, 'utf8')).toContain(a);
    expect((await prePush(codex, push(a, base))).code).toBe(0);
    // Un correctif après la revue, même daté plus tard que tout commit du plan : le sha relu ne le couvre pas.
    commitPlan(pandora, '2026-11-17T23:00:00');
    const b = change(codex, 'articles/pandora.md', 'b\n', 'fix(L1 pandora): correctif', '2026-11-17T12:00:00');
    const r = await prePush(codex, push(b, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`pandora:L1 (${b.slice(0, 7)})`);
  });

  it('R5 — projet cité inconnu : refus explicite qui le nomme', async () => {
    const { codex, base } = await projects();
    await cli(codex, '', 'review', 'L1', 'conforme');
    const a = change(codex, 'articles/x.md', 'a\n', 'content(L1 inconnu-x): article');
    const r = await prePush(codex, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain('projet « inconnu-x » inconnu');
    expect(r.err).toContain(a.slice(0, 7));
    expect(r.err).toContain('CADENCE_PUSH_UNREVIEWED=1');
  });

  it('R6 — lot absent du plan du projet cité : refus qui le dit', async () => {
    const { codex, base } = await projects();
    const a = change(codex, 'articles/x.md', 'a\n', 'content(L9 pandora): article');
    const r = await prePush(codex, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain('L9 absent du plan de pandora');
  });

  it('R7 — commit ordinaire inchangé : jugé sur le lot d\'ici, refusé sans verdict, accepté avec ; le nom du projet courant vaut un commit ordinaire', async () => {
    const { codex, base } = await projects();
    const a = change(codex, 'src/a.ts', '1\n', 'feat(L1): cache');
    const b = change(codex, 'src/b.ts', '1\n', 'feat(L1 codex): cache');
    const r = await prePush(codex, push(b, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`L1 (${b.slice(0, 7)}, ${a.slice(0, 7)})`);
    expect(r.err).not.toContain('pandora');
    await cli(codex, '', 'review', 'L1', 'conforme');
    expect((await prePush(codex, push(b, base))).code).toBe(0);
  });
});

describe('hook pre-push (L978) — projet cité au plan en lecture seule, verdict noté par son orchestrate.verdict', () => {
  const PLAN = 'suivi/plan.yaml';
  const planText = (notes: string[]) => `taches:\n  - { code: L1, titre: Article, etat: en_cours${notes.length ? `, journal: [${notes.map((n) => `{ date: 2026-11-17, text: "${n}" }`).join(', ')}]` : ''} }\n`;

  async function withReadonlySibling() {
    const { parent, codex, base } = await projects();
    const maritime = repo(parent, 'maritime');
    writeFileSync(join(maritime, 'cadence.yaml'), `plan:\n  path: ${PLAN}\n  since: 2026-11-01\n  lots: taches\n  fields: { id: code, title: titre, status: etat, notes: journal }\n  statuses: { todo: prevu, doing: en_cours, done: livre }\norchestrate:\n  verdict: ${JSON.stringify('python3 scripts/raf.py note {lot} "revue de code : {verdict}"')}\n`);
    change(maritime, PLAN, planText([]), 'init', '2026-11-16T09:00:00');
    return { codex, maritime, base };
  }

  it('R8 — note de verdict commitée dans le plan du projet cité après le commit : le push passe ; une autre note ne compte pas', async () => {
    const { codex, maritime, base } = await withReadonlySibling();
    const a = change(codex, 'articles/m.md', 'a\n', 'content(L1 maritime): article');
    change(maritime, PLAN, planText(['démarré']), 'plan: L1 note', '2026-11-17T10:30:00');
    const r = await prePush(codex, push(a, base));
    expect(r.code).toBe(3);
    expect(r.err).toContain(`maritime:L1 (${a.slice(0, 7)})`);
    expect(r.err).toContain('(dans maritime) python3 scripts/raf.py note L1 "revue de code : …"');
    change(maritime, PLAN, planText(['démarré', 'revue de code : conforme']), 'plan: L1 revue', '2026-11-17T11:00:00');
    expect((await prePush(codex, push(a, base))).code).toBe(0);
  });
});

describe('siblingRefs (L978)', () => {
  const refs = (text: string) => [...text.matchAll(/\bL(\d+)(?:\/(t\d+))?\b/g)].map((m) => ({ lot: `L${m[1]}`, ...(m[2] ? { task: m[2] } : {}) }));
  it('lit « <lot> <projet> » dans la portée, garde le reste pour le plan courant', () => {
    expect(siblingRefs('content(L41 avatar-pandora): article', refs, 'codex')).toEqual({ refs: [{ lot: 'L41', project: 'avatar-pandora' }], subject: '' });
    expect(siblingRefs('fix(L41 avatar-pandora, L12): x', refs, 'codex')).toEqual({ refs: [{ lot: 'L41', project: 'avatar-pandora' }], subject: 'fix(L12): x' });
    expect(siblingRefs('fix(L41 codex): x', refs, 'codex')).toEqual({ refs: [], subject: 'fix(L41): x' });
  });
  it('laisse tel quel un sujet sans projet cité', () => {
    for (const s of ['feat(L1): x', 'fix(L4/t18, L4/t19): y', 'L770 : corrige z', 'fix(qualite): un lot (L1)', 'feat(L1 L2): x'])
      expect(siblingRefs(s, refs, 'codex')).toEqual({ refs: [], subject: s });
  });
});
