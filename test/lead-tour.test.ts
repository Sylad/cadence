import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { findProjects, readLeadChain, readLeadUx, tourLine, type TourRow } from '../src/lead/lead.js';
import { readPlans } from '../src/perf/perf.js';
import { sharedStateDir, stateDir, writeLock, writeNext } from '../src/session/state.js';
import { addHold, cadenceHome } from '../src/registre/registry.js';
import { commit, tempDir } from './helpers.js';

async function cad(dir: string, ...argv: string[]) {
  return cadEnv(dir, {}, ...argv);
}

async function cadEnv(dir: string, env: Record<string, string>, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-09-28', ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-09-28T18:30:00') });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

const DOCS_SYNC = 'docs:\n  sync:\n    - { paths: ["src/**"], docs: [README.md] }\n';

/** Dossier parent avec « alpha » (plan raf) et « beta » (plan en lecture seule, nommé par cadence.yaml), plus un dossier sans plan. */
async function parent() {
  const root = tempDir();
  const alpha = join(root, 'alpha');
  mkdirSync(alpha);
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@e.x'], ['config', 'user.name', 'T'], ['config', 'commit.gpgsign', 'false']]) git(alpha, ...a);
  await cad(alpha, 'init', '--project', 'alpha', '--no-hook');
  await cad(alpha, 'add', 'Cache');
  await cad(alpha, 'add', 'Export, un titre assez long pour être tronqué à soixante caractères, au moins');
  // les deux projets déclarent porte.test : la ligne « porte de tests absente » (L327) a ses propres tests
  // … et un README avec `docs.sync` : la ligne « doc · » (L1124) a les siens (doc-projet-l1124.test.ts)
  writeFileSync(join(alpha, 'cadence.yaml'), 'porte:\n  test: npm test\n' + DOCS_SYNC);
  writeFileSync(join(alpha, 'README.md'), '# alpha\n');
  git(alpha, 'add', '.');
  commit(alpha, 'chore: plan', '2026-09-20T09:00:00');
  await cad(alpha, 'start', 'L1');
  const plan = join(alpha, '.cadence/raf.yaml');
  writeFileSync(plan, readFileSync(plan, 'utf8').replace('started: 2026-09-28', 'started: 2026-09-22').replace('since: 2026-09-28', 'since: 2026-09-20'));
  git(alpha, 'commit', '-qam', 'chore: plan');
  commit(alpha, 'feat(L1): cache', '2026-09-24T10:00:00');
  writeNext(stateDir(alpha), '2026-09-27', ['finir L1 puis livrer']);

  const beta = join(root, 'beta');
  mkdirSync(join(beta, 'suivi'), { recursive: true });
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@e.x'], ['config', 'user.name', 'T'], ['config', 'commit.gpgsign', 'false']]) git(beta, ...a);
  writeFileSync(join(beta, 'cadence.yaml'), 'plan:\n  path: suivi/taches.yaml\n  lots: taches\n  fields: { title: titre, status: etat }\n  statuses: { todo: prevu, doing: en_cours, done: livre }\nporte:\n  test: npm test\n' + DOCS_SYNC);
  writeFileSync(join(beta, 'README.md'), '# beta\n');
  writeFileSync(join(beta, 'suivi/taches.yaml'), 'taches:\n  - { id: T1, titre: Premier, etat: livre }\n  - { id: T2, titre: Second, etat: prevu }\n');
  git(beta, 'add', '.');
  commit(beta, 'chore: suivi', '2026-09-28T09:00:00');
  mkdirSync(join(root, 'sans-plan'));
  return { root, alpha, beta };
}

/** Les lignes de projet du tour : sans la ligne des créneaux ni celle des lots prêts, qui s'impriment toujours (L416). */
// la ligne du quota hebdo (L700) est toujours imprimée, comme celle des créneaux : elle n'est pas une ligne de projet
const projectLines = (out: string): string[] => out.split('\n').filter((l) => !l.startsWith('vagues en cours') && !l.startsWith('tirables, ressources libres') && !l.startsWith('prochain dans l\'ordre : ') && !l.startsWith('enchaînement : ') && !l.startsWith('revue en attente · ') && !/^(⚠ )?quota hebdo :/.test(l));

describe('cadence lead tour', () => {
  it('imprime une ligne par projet, plan raf et plan en lecture seule, sans toucher au plan', async () => {
    const { root, alpha, beta } = await parent();
    writeFileSync(join(alpha, 'sale.txt'), 'x');
    const before = readFileSync(join(beta, 'suivi/taches.yaml'), 'utf8');
    const planA = readFileSync(join(alpha, '.cadence/raf.yaml'), 'utf8');
    const { code, out, err } = await cad(root, 'lead', 'tour');
    expect(code).toBe(0);
    expect(err).toBe('');
    const lines = projectLines(out);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^alpha · en cours L1 \(1 commit, silencieux 4 ?j\) · dérive /);
    expect(lines[0]).toContain('notes : finir L1 puis livrer');
    expect(lines[0]).toMatch(/prochain L2 Export, un titre assez long pour être tronqué à soixante ca…/);
    expect(lines[0]).toMatch(/dépôt non commité$/);
    expect(lines[1]).toMatch(/^beta · en cours rien · dérive .* · notes : aucune · prochain T2 Second · dépôt propre$/);
    expect(readFileSync(join(beta, 'suivi/taches.yaml'), 'utf8')).toBe(before);
    expect(readFileSync(join(alpha, '.cadence/raf.yaml'), 'utf8')).toBe(planA);
  });

  it('prend le dossier en argument, et le dossier courant par défaut', async () => {
    const { root, alpha } = await parent();
    const explicit = await cad(alpha, 'lead', 'tour', root);
    const implicit = await cad(root, 'lead', 'tour');
    expect(explicit.out).toBe(implicit.out);
    expect(projectLines(explicit.out)).toHaveLength(2);
  });

  it('dit « livraison en cours » et « non poussé »', async () => {
    const { root, alpha } = await parent();
    const bare = tempDir();
    git(bare, 'init', '-q', '--bare', '-b', 'main');
    git(alpha, 'remote', 'add', 'origin', bare);
    git(alpha, 'push', '-q', '-u', 'origin', 'main');
    commit(alpha, 'feat(L1): suite', '2026-09-28T09:00:00');
    writeLock(sharedStateDir(alpha), { pid: process.pid, sha: 'abcdef1234567', started: '2026-09-28 10:00:00' });
    const { out } = await cad(root, 'lead', 'tour');
    expect(out.split('\n')[0]).toMatch(/dépôt non poussé, livraison en cours$/);
  });

  it('la ligne « créneaux libres » est toujours là (L141, L416 R1) ; une session prise la réduit (L853 : sans vague)', async () => {
    const { root } = await parent();
    expect((await cad(root, 'lead', 'tour')).out).toContain('vagues en cours : 0 · sessions en cours : 0 · créneaux libres : 2 sur 2');
    addHold(cadenceHome(), 'qa', 60, new Date('2026-09-28T18:30:00'));
    const { out } = await cad(root, 'lead', 'tour');
    expect(out.split('\n')[2]).toBe('vagues en cours : 0 · sessions en cours : 0 · sessions du lead : 1 (qa) · créneaux libres : 1 sur 2');
    const json = JSON.parse((await cad(root, 'lead', 'tour', '--json')).out);
    expect(Array.isArray(json)).toBe(true);
  });

  it('les créneaux libres suivent le plafond réglé par CADENCE_MAX_SESSIONS, pas un 2 en dur (L208)', async () => {
    const { root } = await parent();
    addHold(cadenceHome(), 'qa', 60, new Date('2026-09-28T18:30:00'));
    const { out } = await cadEnv(root, { CADENCE_MAX_SESSIONS: '3' }, 'lead', 'tour');
    expect(out.split('\n')[2]).toBe('vagues en cours : 0 · sessions en cours : 0 · sessions du lead : 1 (qa) · créneaux libres : 2 sur 3');
    // un réglage invalide ne casse pas le tour : retour au défaut
    const bad = await cadEnv(root, { CADENCE_MAX_SESSIONS: 'abc' }, 'lead', 'tour');
    expect(bad.out.split('\n')[2]).toBe('vagues en cours : 0 · sessions en cours : 0 · sessions du lead : 1 (qa) · créneaux libres : 1 sur 2');
  });

  it('tronque les notes de clôture à 120 caractères', async () => {
    const { root, alpha } = await parent();
    writeNext(stateDir(alpha), '2026-09-27', ['a'.repeat(200)]);
    const { out } = await cad(root, 'lead', 'tour');
    const notes = /notes : (.*?) · prochain/.exec(out.split('\n')[0]!)![1]!;
    expect(notes).toHaveLength(120);
    expect(notes.endsWith('…')).toBe(true);
  });

  it('une erreur sur un projet se lit sur sa ligne, le code reste 0', async () => {
    const { root, beta } = await parent();
    writeFileSync(join(beta, 'suivi/taches.yaml'), 'taches: [\n');
    const { code, out } = await cad(root, 'lead', 'tour');
    expect(code).toBe(0);
    expect(out.split('\n')[0]).toMatch(/^alpha · /);
    expect(out.split('\n')[1]).toMatch(/^beta · ✗ erreur : /);
  });

  it('--json donne le même contenu', async () => {
    const { root } = await parent();
    const { code, out } = await cad(root, 'lead', 'tour', '--json');
    expect(code).toBe(0);
    const rows = JSON.parse(out) as Array<Record<string, unknown>>;
    expect(rows.map((r) => r.project)).toEqual(['alpha', 'beta']);
    expect(rows[0]).toMatchObject({ project: 'alpha', doing: [{ id: 'L1', commits: 1, silentDays: 4 }], next: { id: 'L2' }, notes: ['finir L1 puis livrer'], repo: [] });
    expect(rows[1]).toMatchObject({ project: 'beta', doing: [], next: { id: 'T2', title: 'Second' }, repo: [] });
    expect(Array.isArray(rows[0]!.drift)).toBe(true);
  });

  it("--json compte les lots faits / en cours / à faire / ajoutés sur 7 jours, sans les abandonnés ni les récurrents (L149)", async () => {
    const { root, alpha } = await parent();
    await cad(alpha, 'add', 'Abandonné');
    await cad(alpha, 'drop', 'L3', '--reason', 'plus utile');
    const plan = join(alpha, '.cadence/raf.yaml');
    writeFileSync(plan, readFileSync(plan, 'utf8').replace(/(title: Export[^\n]*\n(?:.*\n)*?\s+created: )2026-09-28/, '$12026-09-10'));
    const rows = JSON.parse((await cad(root, 'lead', 'tour', '--json')).out) as Array<Record<string, unknown>>;
    expect(rows[0]!.progress).toEqual({ done: 0, doing: 1, todo: 1, added7: 1 });
    expect(rows[1]!.progress).toEqual({ done: 1, doing: 0, todo: 1, added7: 0 });
  });

  it("--json range les projets selon la clé priority: du cadence.yaml du dossier, les autres après, par ordre alphabétique (L149)", async () => {
    const { root } = await parent();
    writeFileSync(join(root, 'cadence.yaml'), 'priority: [beta]\n');
    const rows = JSON.parse((await cad(root, 'lead', 'tour', '--json')).out) as Array<{ project: string }>;
    expect(rows.map((r) => r.project)).toEqual(['beta', 'alpha']);
  });

  /** Un projet « gamma » à deux niveaux sous la racine (root/groupe/gamma). */
  async function nested(root: string) {
    const gamma = join(root, 'groupe', 'gamma');
    mkdirSync(gamma, { recursive: true });
    for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@e.x'], ['config', 'user.name', 'T'], ['config', 'commit.gpgsign', 'false']]) git(gamma, ...a);
    await cad(gamma, 'init', '--project', 'gamma', '--no-hook');
    git(gamma, 'add', '.');
    commit(gamma, 'chore: plan', '2026-09-20T09:00:00');
  }
  const names = async (root: string, ...argv: string[]) => (JSON.parse((await cad(root, 'lead', 'tour', '--json', ...argv)).out) as Array<{ project: string }>).map((r) => r.project);

  it('--depth 2 descend d\'un niveau de plus, comme session start --all ; sans lui, un seul niveau (issue #8, L201)', async () => {
    const { root } = await parent();
    await nested(root);
    expect(await names(root)).toEqual(['alpha', 'beta']);
    expect(await names(root, '--depth', '2')).toEqual(['alpha', 'beta', 'groupe/gamma']);
    expect((await cad(root, 'lead', 'tour', '--depth=2')).out).toMatch(/^groupe\/gamma · /m);
  });

  it('la clé depth: du cadence.yaml du dossier fait de même, à côté de priority: ; --depth l\'emporte (L201)', async () => {
    const { root } = await parent();
    await nested(root);
    writeFileSync(join(root, 'cadence.yaml'), 'priority: [gamma]\ndepth: 2\n');
    expect(await names(root)).toEqual(['groupe/gamma', 'alpha', 'beta']);
    expect(await names(root, '--depth', '1')).toEqual(['alpha', 'beta']);
  });

  it('un projet imbriqué est nommé par son chemin relatif : unique malgré des homonymes, et adressable depuis le dossier (revue L201)', async () => {
    const { root } = await parent();
    await nested(root);
    const other = join(root, 'aaa', 'zeta');
    mkdirSync(other, { recursive: true });
    for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@e.x'], ['config', 'user.name', 'T'], ['config', 'commit.gpgsign', 'false']]) git(other, ...a);
    await cad(other, 'init', '--project', 'zeta', '--no-hook');
    git(other, 'add', '.');
    commit(other, 'chore: plan', '2026-09-20T09:00:00');
    // hors priorité : l'ordre alphabétique des noms de dossier, pas celui des chemins complets (aaa/zeta ne passe pas devant beta)
    expect(await names(root, '--depth', '2')).toEqual(['alpha', 'beta', 'groupe/gamma', 'aaa/zeta']);
  });

  it.each(['0', '1.5', 'x', '-1'])('--depth %s est refusé (un entier ≥ 1), comme pour session start (L201)', async (d) => {
    const { root } = await parent();
    const r = await cad(root, 'lead', 'tour', `--depth=${d}`);
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/--depth invalide/);
    expect(r.out).toBe('');
  });

  it.each([
    ['depth: 0\n'],
    ['depth: deux\n'],
    ['depth: 1.5\n'],
  ])('une clé depth: invalide (%j) est signalée sur une ligne « cadence.yaml » en erreur, un seul niveau restant lu (L201)', async (yaml) => {
    const { root } = await parent();
    await nested(root);
    writeFileSync(join(root, 'cadence.yaml'), yaml);
    const rows = JSON.parse((await cad(root, 'lead', 'tour', '--json')).out) as Array<{ project: string; error?: string }>;
    expect(rows.map((r) => r.project)).toEqual(['cadence.yaml', 'alpha', 'beta']);
    expect(rows[0]!.error).toMatch(/depth doit être un entier ≥ 1/);
  });

  it("les lots « ajoutés cette semaine » sont ceux de moins de 7 jours : 6 jours comptent, 7 non (L149)", async () => {
    const { root, alpha } = await parent();
    const plan = join(alpha, '.cadence/raf.yaml');
    const text = readFileSync(plan, 'utf8');
    const created = (day: string) => text.replace(/(title: Export[^\n]*\n(?:.*\n)*?\s+created: )2026-09-28/, `$1${day}`);
    const added7 = async () => (JSON.parse((await cad(root, 'lead', 'tour', '--json')).out) as Array<{ progress: { added7: number } }>)[0]!.progress.added7;
    writeFileSync(plan, created('2026-09-22')); // 6 jours avant le 28
    expect(await added7()).toBe(2);
    writeFileSync(plan, created('2026-09-21')); // 7 jours avant
    expect(await added7()).toBe(1);
  });

  it.each([
    ['priority: ol\n', /priority doit être une liste/],
    ['priority: []\n', /priority doit être une liste/],
    ['priority: [a, 3]\n', /priority doit être une liste/],
    ['priority: [\n', /illisible/],
  ])("une priorité invalide (%j) est signalée sur une ligne « cadence.yaml » en erreur, texte et --json, l'ordre alphabétique reste (L149)", async (yaml, cause) => {
    const { root } = await parent();
    writeFileSync(join(root, 'cadence.yaml'), yaml);
    const text = await cad(root, 'lead', 'tour');
    expect(text.code).toBe(0);
    const lines = projectLines(text.out);
    expect(lines[0]).toMatch(/^cadence\.yaml · ✗ erreur : /);
    expect(lines[0]).toMatch(cause);
    expect(lines.slice(1).map((l) => l.split(' · ')[0])).toEqual(['alpha', 'beta']);
    const rows = JSON.parse((await cad(root, 'lead', 'tour', '--json')).out) as Array<{ project: string; error?: string }>;
    expect(rows.map((r) => r.project)).toEqual(['cadence.yaml', 'alpha', 'beta']);
    expect(rows[0]!.error).toMatch(cause);
    expect(rows[1]!.error).toBeUndefined();
  });

  it('un cadence.yaml sans priority: ne produit aucune ligne d\'erreur', async () => {
    const { root } = await parent();
    writeFileSync(join(root, 'cadence.yaml'), 'qa:\n  expectations: docs/qa.md\n');
    expect(projectLines((await cad(root, 'lead', 'tour')).out).map((l) => l.split(' · ')[0])).toEqual(['alpha', 'beta']);
  });

  it("depuis un projet sans sous-projet, la ligne de ce projet seul ; --json la donne avec son avancement (L149)", async () => {
    const { alpha, beta } = await parent();
    const { code, out } = await cad(alpha, 'lead', 'tour');
    expect(code).toBe(0);
    expect(projectLines(out)).toHaveLength(1);
    expect(out).toMatch(/^alpha · en cours L1 /);
    const rows = JSON.parse((await cad(beta, 'lead', 'tour', '--json')).out) as Array<{ project: string; progress: unknown }>;
    expect(rows.map((r) => r.project)).toEqual(['beta']);
    expect(rows[0]!.progress).toEqual({ done: 1, doing: 0, todo: 1, added7: 0 });
    expect((await cad(alpha, 'lead', 'tour', alpha)).out).toBe(out);
  });

  it('sans projet : une ligne le dit', async () => {
    const { code, out } = await cad(tempDir(), 'lead', 'tour');
    expect(code).toBe(0);
    expect(out).toMatch(/aucun projet/);
  });

  it("n'écrit rien dans les dépôts", async () => {
    const { root, alpha } = await parent();
    await cad(root, 'lead', 'tour');
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: alpha, encoding: 'utf8' })).toBe('');
  });

  it('findProjects écarte dossiers cachés, node_modules et cadence.yaml avec seulement qa:, garde le cadence.yaml illisible', async () => {
    const { root } = await parent();
    const planned = (name: string) => {
      mkdirSync(join(root, name, '.cadence'), { recursive: true });
      writeFileSync(join(root, name, '.cadence/raf.yaml'), 'lots: []\n');
    };
    planned('.hidden');
    planned('node_modules');
    mkdirSync(join(root, 'qa-seul'));
    writeFileSync(join(root, 'qa-seul/cadence.yaml'), 'qa:\n  expectations: docs/qa.md\n');
    mkdirSync(join(root, 'casse'));
    writeFileSync(join(root, 'casse/cadence.yaml'), 'plan: [\n');
    expect(findProjects(root).map((d) => d.slice(root.length + 1))).toEqual(['alpha', 'beta', 'casse']);
  });

  it("L241 — findProjects ignore les copies de travail sous tmp/, à tout niveau, mais garde un projet nommé autrement", async () => {
    const { root } = await parent();
    const planned = (name: string) => {
      mkdirSync(join(root, name, '.cadence'), { recursive: true });
      writeFileSync(join(root, name, '.cadence/raf.yaml'), 'lots: []\n');
    };
    planned('tmp/l146-mut');
    planned('groupe/tmp/copie');
    planned('groupe/vrai');
    planned('tmpx');
    expect(findProjects(root, 3).map((d) => d.slice(root.length + 1))).toEqual(['alpha', 'beta', 'groupe/vrai', 'tmpx']);
  });

  it("L241 — cadence lead tour et readPlans ne comptent pas les copies sous tmp/", async () => {
    const { root } = await parent();
    mkdirSync(join(root, 'tmp/copie/.cadence'), { recursive: true });
    writeFileSync(join(root, 'tmp/copie/.cadence/raf.yaml'), 'lots: []\n');
    const { out } = await cad(root, 'lead', 'tour', '--depth', '2');
    expect(out).not.toContain('tmp/copie');
    expect([...readPlans(root, () => {}).keys()]).not.toContain('tmp/copie');
  });

  it('--idle règle le seuil de silence et refuse une valeur invalide', async () => {
    const { root } = await parent();
    const strict = await cad(root, 'lead', 'tour', '--idle', '10');
    expect(strict.code).toBe(0);
    expect(strict.out.split('\n')[0]).toMatch(/^alpha · en cours L1 \(1 commit\) · /);
    const zero = await cad(root, 'lead', 'tour', '--idle', '0');
    expect(zero.out.split('\n')[0]).toMatch(/en cours L1 \(1 commit, silencieux 4 ?j\)/);
    for (const bad of ['x', '-1', '1.5']) {
      const r = await cad(root, 'lead', 'tour', `--idle=${bad}`);
      expect(r.code).toBe(2);
      expect(r.err).toContain('--idle invalide');
    }
  });

  it('la dérive : le nombre, les deux premiers messages, puis « ; … »', () => {
    const row = (drift: string[]): TourRow => ({ project: 'p', doing: [], drift, notes: [], next: null, progress: { done: 0, doing: 0, todo: 0, added7: 0 }, repo: [] });
    expect(tourLine(row([]))).toContain('dérive aucune');
    expect(tourLine(row(['⚠ a']))).toContain('dérive 1 (⚠ a) ·');
    expect(tourLine(row(['⚠ a', '✗ b']))).toContain('dérive 2 (⚠ a ; ✗ b) ·');
    expect(tourLine(row(['⚠ a', '✗ b', '✗ c', '✗ d']))).toContain('dérive 4 (⚠ a ; ✗ b ; …) ·');
  });

  it('un lot en cours sans aucune activité datée est dit « aucune activité », comme session start', async () => {
    const { root, beta } = await parent();
    writeFileSync(join(beta, 'suivi/taches.yaml'), 'taches:\n  - { id: T1, titre: Premier, etat: livre }\n  - { id: T2, titre: Second, etat: en_cours }\n');
    const { out } = await cad(root, 'lead', 'tour');
    expect(out.split('\n')[1]).toMatch(/^beta · en cours T2 \(0 commit, aucune activité\) · /);
    const json = JSON.parse((await cad(root, 'lead', 'tour', '--json')).out) as TourRow[];
    expect(json[1]!.doing).toEqual([{ id: 'T2', commits: 0, noActivity: true }]);
  });
});

describe('lead tour — commits des lots en cours (L245)', () => {
  it('R1 — chaque lot en cours dit son nombre de commits, « 0 commit » compris', async () => {
    const { root, alpha } = await parent();
    await cad(alpha, 'start', 'L2');
    const { out } = await cad(root, 'lead', 'tour');
    expect(out.split('\n')[0]).toMatch(/en cours L1 \(1 commit, silencieux 4 ?j\), L2 \(0 commit\) · /);
    const json = JSON.parse((await cad(root, 'lead', 'tour', '--json')).out) as TourRow[];
    expect(json[0]!.doing).toEqual([{ id: 'L1', commits: 1, silentDays: 4 }, { id: 'L2', commits: 0 }]);
  });

  it('R1 — le pluriel suit le nombre', async () => {
    const { root, alpha } = await parent();
    git(alpha, 'add', '.');
    commit(alpha, 'feat(L1): suite', '2026-09-25T10:00:00');
    expect((await cad(root, 'lead', 'tour')).out).toMatch(/en cours L1 \(2 commits\) · /);
  });
});

describe('point d\'entrée', () => {
  it('bin/cadence.js route « lead » vers le CLI, dont l\'aide le liste', async () => {
    const bin = readFileSync(new URL('../bin/cadence.js', import.meta.url), 'utf8');
    expect(bin).toMatch(/\[[^\]]*'lead'[^\]]*\]\.includes\(tool\)/);
    const out: string[] = [];
    await run(['help'], { cwd: process.cwd(), env: {}, out: (l) => out.push(l), err: () => {}, now: () => new Date() });
    expect(out.join('\n')).toContain('cadence lead tour [dossier]');
  });
  describe('lead.ux du cadence.yaml du dossier (L197)', () => {
    it('défaut human : aucune ligne de plus, rien ne change', async () => {
      const { root } = await parent();
      expect(readLeadUx(root)).toBe('human');
      writeFileSync(join(root, 'cadence.yaml'), 'priority: [beta]\n');
      expect(readLeadUx(root)).toBe('human');
      writeFileSync(join(root, 'cadence.yaml'), 'lead:\n  ux: human\n');
      expect((await cad(root, 'lead', 'tour')).out).not.toMatch(/verdict UX/);
    });

    it('lead : le tour le dit sur une ligne, absente de --json', async () => {
      const { root } = await parent();
      writeFileSync(join(root, 'cadence.yaml'), 'lead:\n  ux: lead\n');
      expect(readLeadUx(root)).toBe('lead');
      const t = await cad(root, 'lead', 'tour');
      expect(t.code).toBe(0);
      expect(t.out.split('\n').at(-1)).toMatch(/^verdict UX : lead /);
      const rows = JSON.parse((await cad(root, 'lead', 'tour', '--json')).out) as unknown[];
      expect(rows).toHaveLength(2);
    });

    it.each(['lead:\n  ux: moi\n', 'lead: oui\n', 'lead:\n  ux: [lead]\n'])('une valeur invalide (%j) est refusée par readLeadUx et signalée par le tour', async (yaml) => {
      const { root } = await parent();
      writeFileSync(join(root, 'cadence.yaml'), yaml);
      expect(() => readLeadUx(root)).toThrow(/lead\.ux/);
      const t = await cad(root, 'lead', 'tour');
      expect(t.code).toBe(0);
      expect(t.out).toMatch(/lead\.ux doit être « lead » ou « human »/);
    });
  });

  describe('lead.chain du cadence.yaml du dossier (L772)', () => {
    it('défaut on : sans clé, sans bloc lead ou sans cadence.yaml, le tour dit « enchaînement : on »', async () => {
      const { root } = await parent();
      expect(readLeadChain(root)).toBe('on');
      expect((await cad(root, 'lead', 'tour')).out).toMatch(/^enchaînement : on \(lead\.chain ; /m);
      writeFileSync(join(root, 'cadence.yaml'), 'priority: [beta]\n');
      expect(readLeadChain(root)).toBe('on');
      writeFileSync(join(root, 'cadence.yaml'), 'lead:\n  ux: lead\n');
      expect(readLeadChain(root)).toBe('on');
    });

    it.each([['lead:\n  chain: on\n', 'on'], ['lead:\n  chain: true\n', 'on'], ['lead:\n  chain: off\n', 'off'], ['lead:\n  chain: false\n', 'off']] as const)('%j se lit %s, et le tour l\'affiche', async (yaml, want) => {
      const { root } = await parent();
      writeFileSync(join(root, 'cadence.yaml'), yaml);
      expect(readLeadChain(root)).toBe(want);
      const t = await cad(root, 'lead', 'tour');
      expect(t.code).toBe(0);
      expect(t.out).toMatch(new RegExp(`^enchaînement : ${want} \\(lead\\.chain ; `, 'm'));
      expect(t.out).toMatch(want === 'off' ? /attend la priorité/ : /lancées d'emblée/);
    });

    it('off : la ligne est absente de --json, et verdict UX reste la dernière ligne quand lead.ux est lead', async () => {
      const { root } = await parent();
      writeFileSync(join(root, 'cadence.yaml'), 'lead:\n  ux: lead\n  chain: off\n');
      const t = await cad(root, 'lead', 'tour');
      const lines = t.out.split('\n');
      expect(lines.at(-1)).toMatch(/^verdict UX : lead /);
      expect(lines.at(-2)).toMatch(/^enchaînement : off /);
      const rows = JSON.parse((await cad(root, 'lead', 'tour', '--json')).out) as unknown[];
      expect(rows).toHaveLength(2);
    });

    it.each(['lead:\n  chain: parfois\n', 'lead:\n  chain: [on]\n', 'lead:\n  chain: 1\n'])('une valeur invalide (%j) est refusée et signalée par le tour', async (yaml) => {
      const { root } = await parent();
      writeFileSync(join(root, 'cadence.yaml'), yaml);
      expect(() => readLeadChain(root)).toThrow(/lead\.chain doit être « on » ou « off »/);
      const t = await cad(root, 'lead', 'tour');
      expect(t.code).toBe(0);
      expect(t.out).toMatch(/cadence\.yaml · ✗ erreur : lead\.chain doit être « on » ou « off »/);
      expect(t.out).not.toMatch(/^enchaînement : /m);
    });
  });
});
