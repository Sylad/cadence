import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { canInstallPrePush, installPrePush, removePrePush, snapshot } from '../src/orchestrate/guard.js';
import { readFileSync, rmSync } from 'node:fs';
import { readOrchestrateConfig } from '../src/config.js';
import { commit, gitRepo, tempDir } from './helpers.js';

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, stdio: 'ignore' });

function repoWithRemote() {
  const origin = tempDir();
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = gitRepo();
  commit(dir, 'chore: init');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-q', '-u', 'origin', 'main');
  return dir;
}

describe('hook pre-push temporaire', () => {
  it('bloque le push d\'une session (CADENCE_ORCHESTRATED) sans toucher au pushurl, laisse passer le lead', () => {
    const dir = repoWithRemote();
    expect(installPrePush(dir)).toEqual({ ok: true });
    commit(dir, 'feat(L1): x');
    const blocked = spawnSync('git', ['push'], { cwd: dir, encoding: 'utf8', env: { ...process.env, CADENCE_ORCHESTRATED: 'w1' } });
    expect(blocked.status).not.toBe(0);
    expect(blocked.stderr).toContain('push refusé');
    const cfg = spawnSync('git', ['config', '--get-regexp', 'pushurl'], { cwd: dir, encoding: 'utf8' });
    expect(cfg.stdout.trim()).toBe('');
    const lead = spawnSync('git', ['push'], { cwd: dir, encoding: 'utf8', env: { ...process.env, CADENCE_ORCHESTRATED: '' } });
    expect(lead.status).toBe(0);
    removePrePush(dir);
    expect(existsSync(join(dir, '.git/hooks/pre-push'))).toBe(false);
  });

  it('refuse de remplacer un hook pre-push qui n\'est pas le nôtre ; remplace le nôtre laissé par une vague coupée', () => {
    const dir = gitRepo();
    writeFileSync(join(dir, '.git/hooks/pre-push'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    expect(canInstallPrePush(dir)).toMatch(/hook pre-push existe déjà/);
    expect(installPrePush(dir)).toMatchObject({ ok: false });
    removePrePush(dir); // pas le nôtre : reste
    expect(existsSync(join(dir, '.git/hooks/pre-push'))).toBe(true);
    const other = gitRepo();
    installPrePush(other);
    expect(canInstallPrePush(other)).toBeNull();
    expect(installPrePush(other)).toEqual({ ok: true });
  });
});

describe('hook lié à sa vague (L3/t10)', () => {
  it('removePrePush(repo, vague) ne retire que le hook posé par cette vague', () => {
    const dir = gitRepo();
    installPrePush(dir, 'w-autre');
    removePrePush(dir, 'w-moi');
    expect(existsSync(join(dir, '.git/hooks/pre-push'))).toBe(true);
    removePrePush(dir, 'w-autre');
    expect(existsSync(join(dir, '.git/hooks/pre-push'))).toBe(false);
  });
});

describe('cadence.yaml : orchestrate', () => {
  const read = (yaml: string) => {
    const f = join(tempDir(), 'cadence.yaml');
    writeFileSync(f, yaml);
    return () => readOrchestrateConfig(f);
  };
  it('défauts', () => {
    expect(readOrchestrateConfig('/nope')).toEqual({ precheck: true, maquette: true, maquetteReviews: 3, fiche: true, precheckLocal: false, prodAccess: false, worktrees: false, spec: { dir: 'docs/specs' }, permissionMode: 'auto', addDirs: [], budgetTopUp: 300_000, timeouts: { work: 2_700_000, review: 1_500_000 }, review: { threshold: 0.25, light: 'sonnet', full: 'opus' }, effort: { precheck: 'low', spec: 'medium', maquette: 'high', fiche: 'medium', accept: 'medium', implement: 'medium', probe: 'medium', fix: 'medium', review: 'high', ux: 'high' } });
  });
  it('effort : un niveau par passe, défauts bas / moyen / haut, \'default\' = pas de --effort, valeurs invalides refusées (L137)', () => {
    expect(read('orchestrate:\n  effort: { review: xhigh, implement: default }\n')().effort).toEqual({ precheck: 'low', spec: 'medium', maquette: 'high', fiche: 'medium', accept: 'medium', implement: 'default', probe: 'medium', fix: 'medium', review: 'xhigh', ux: 'high' });
    expect(read('orchestrate:\n  effort: { review: extreme }\n')).toThrow(/effort\.review/);
    expect(read('orchestrate:\n  effort: { tour: low }\n')).toThrow(/effort\.tour inconnu/);
    expect(read('orchestrate:\n  effort: haut\n')).toThrow(/effort doit être un objet/);
  });
  it('review : seuil et modèles, défauts 0,25 / sonnet / opus, valeurs invalides refusées (L108)', () => {
    expect(read('orchestrate:\n  review: { threshold: 0.5, light: haiku, full: sonnet }\n')().review).toEqual({ threshold: 0.5, light: 'haiku', full: 'sonnet' });
    expect(read('orchestrate:\n  review: { threshold: 0.1 }\n')().review).toEqual({ threshold: 0.1, light: 'sonnet', full: 'opus' });
    expect(read('orchestrate:\n  review: { threshold: 0 }\n')().review.threshold).toBe(0);
    expect(read('orchestrate:\n  review: { threshold: -1 }\n')).toThrow(/review\.threshold/);
    expect(read('orchestrate:\n  review: { threshold: vite }\n')).toThrow(/review\.threshold/);
    expect(read('orchestrate:\n  review: { light: gpt, full: claude-fable-5.1 }\n')().review).toMatchObject({ light: 'gpt', full: 'claude-fable-5.1' }); // L345 : nom libre
    expect(read('orchestrate:\n  review: { light: \' \' }\n')).toThrow(/review\.light/);
    expect(read('orchestrate:\n  review: { full: 3 }\n')).toThrow(/review\.full/);
    expect(read('orchestrate:\n  review: { seuil: 1 }\n')).toThrow(/review\.seuil inconnu/);
    expect(read('orchestrate:\n  review: oui\n')).toThrow(/review doit être un objet/);
  });
  it('precheck : faux accepté, autre type refusé', () => {
    expect(read('orchestrate:\n  precheck: false\n')().precheck).toBe(false);
    expect(read('orchestrate:\n  precheck: true\n')().precheck).toBe(true);
    expect(read('orchestrate:\n  start: x\n')().precheck).toBe(true);
    expect(read('orchestrate:\n  precheck: non\n')).toThrow(/orchestrate\.precheck : true, false ou local attendu/);
  });
  it('lit start, verdict, test, ux, délais', () => {
    const c = read(`orchestrate:\n  start: python3 scripts/raf.py start {lot}\n  verdict: 'python3 scripts/raf.py note {lot} "revue : {verdict}"'\n  test: npm test\n  ux: http://localhost:4200\n  permissionMode: acceptEdits\n  addDirs: [/tmp/t]\n  timeouts: { implement: 60, review: 10 }\n`)();
    expect(c).toMatchObject({ start: 'python3 scripts/raf.py start {lot}', test: 'npm test', ux: { url: 'http://localhost:4200' }, permissionMode: 'acceptEdits', addDirs: ['/tmp/t'], timeouts: { work: 3_600_000, review: 600_000 } });
    expect(c.verdict).toContain('{verdict}');
    expect(read('orchestrate:\n  ux: npm run dev\n')().ux).toEqual({ command: 'npm run dev' });
  });
  it('lit build comme test : commande non vide (L75)', () => {
    expect(read('orchestrate:\n  test: npm test\n  build: npm run build\n')()).toMatchObject({ test: 'npm test', build: 'npm run build' });
    expect(read("orchestrate:\n  build: '  '\n")).toThrow(/build/);
  });
  it('ux objet { command, url, timeout } : timeout en secondes, positif, sinon erreur nommée (L60)', () => {
    expect(read('orchestrate:\n  ux: { command: npm start, url: http://localhost:4200, timeout: 90 }\n')().ux).toEqual({ command: 'npm start', url: 'http://localhost:4200', timeout: 90 });
    expect(read('orchestrate:\n  ux: { command: npm start, url: http://localhost:4200 }\n')().ux).toEqual({ command: 'npm start', url: 'http://localhost:4200' });
    expect(read('orchestrate:\n  ux: { command: npm start, url: http://localhost:4200, timeout: 0 }\n')).toThrow(/ux\.timeout/);
    expect(read('orchestrate:\n  ux: { command: npm start, url: http://localhost:4200, timeout: vite }\n')).toThrow(/ux\.timeout/);
    expect(read('orchestrate:\n  ux: { command: npm start, env: x }\n')).toThrow(/ux\.env inconnu/);
  });
  it('ux objet : url en http(s) exigée, timeout seulement avec command ET url (L60)', () => {
    expect(read('orchestrate:\n  ux: { command: npm start, url: localhost:4200 }\n')).toThrow(/ux\.url.*http/);
    expect(read('orchestrate:\n  ux: { url: ftp://x }\n')).toThrow(/ux\.url/);
    expect(read('orchestrate:\n  ux: { command: npm start, url: "http://localhost:42OO/" }\n')).toThrow(/ux\.url.*invalide/);
    expect(read('orchestrate:\n  ux: { url: "http://" }\n')).toThrow(/ux\.url.*invalide/);
    expect(read('orchestrate:\n  ux: "http://localhost:42OO/"\n')).toThrow(/ux\.url.*invalide/);
    expect(read('orchestrate:\n  ux: { command: npm start, timeout: 90 }\n')).toThrow(/ux\.timeout.*command ET url/);
    expect(read('orchestrate:\n  ux: { url: http://localhost:4200, timeout: 90 }\n')).toThrow(/ux\.timeout.*command ET url/);
    expect(read('orchestrate:\n  ux: { url: https://localhost:4200 }\n')().ux).toEqual({ url: 'https://localhost:4200' });
  });
  it('clé inconnue ou valeur invalide : erreur nommée', () => {
    expect(read('orchestrate:\n  parallel: 3\n')).toThrow(/orchestrate\.parallel inconnu/);
    expect(read('orchestrate:\n  timeouts: { implement: 0 }\n')).toThrow(/timeouts\.implement/);
    expect(read('orchestrate:\n  start: ""\n')).toThrow(/start/);
  });
});

describe('core.hooksPath dans l\'arbre suivi (L3/t19)', () => {
  function trackedHooksRepo() {
    const dir = gitRepo();
    mkdirSync(join(dir, '.githooks'));
    writeFileSync(join(dir, '.githooks/post-commit'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    git(dir, 'add', '--', '.githooks/post-commit');
    git(dir, 'config', 'core.hooksPath', '.githooks');
    commit(dir, 'chore: init');
    return dir;
  }
  const status = (dir: string) => execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: dir, encoding: 'utf8' });
  const exclude = (dir: string) => (existsSync(join(dir, '.git/info/exclude')) ? readFileSync(join(dir, '.git/info/exclude'), 'utf8') : '');

  it('le hook est posé dans le dossier, exclu de git pendant la vague, et l\'arbre est identique après', async () => {
    const dir = trackedHooksRepo();
    const excludeBefore = exclude(dir);
    expect(installPrePush(dir, 'w1')).toEqual({ ok: true });
    expect(existsSync(join(dir, '.githooks/pre-push'))).toBe(true);
    expect(status(dir)).toBe('');
    expect((await snapshot(dir, { remote: false })).untracked).toEqual([]);
    removePrePush(dir, 'w1');
    expect(existsSync(join(dir, '.githooks/pre-push'))).toBe(false);
    expect(status(dir)).toBe('');
    expect(exclude(dir)).toBe(excludeBefore);
  });

  it('hook supprimé ou remplacé par une session : la ligne d\'exclusion est retirée quand même', () => {
    for (const replace of [false, true]) {
      const dir = trackedHooksRepo();
      const excludeBefore = exclude(dir);
      expect(installPrePush(dir, 'w1')).toEqual({ ok: true });
      rmSync(join(dir, '.githooks/pre-push'));
      if (replace) writeFileSync(join(dir, '.githooks/pre-push'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      removePrePush(dir, 'w1');
      expect(exclude(dir)).toBe(excludeBefore);
      // un fichier qui n'est pas le nôtre reste, et redevient visible à git
      expect(existsSync(join(dir, '.githooks/pre-push'))).toBe(replace);
      expect(status(dir)).toBe(replace ? '?? .githooks/pre-push\n' : '');
    }
  });

  it('le hook d\'une autre vague garde sa ligne d\'exclusion', () => {
    const dir = trackedHooksRepo();
    expect(installPrePush(dir, 'w-autre')).toEqual({ ok: true });
    removePrePush(dir, 'w-moi');
    expect(existsSync(join(dir, '.githooks/pre-push'))).toBe(true);
    expect(status(dir)).toBe('');
  });

  it('un hook pre-push suivi du projet est toujours refusé', () => {
    const dir = trackedHooksRepo();
    writeFileSync(join(dir, '.githooks/pre-push'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    git(dir, 'add', '--', '.githooks/pre-push');
    expect(canInstallPrePush(dir)).toMatch(/existe déjà/);
    expect(installPrePush(dir, 'w1')).toMatchObject({ ok: false });
  });

  it('la suppression du hook est vue par le snapshot (le statut, lui, ne la voit plus)', async () => {
    const dir = trackedHooksRepo();
    installPrePush(dir, 'w1');
    expect((await snapshot(dir, { remote: false })).guard).toBe(true);
    rmSync(join(dir, '.githooks/pre-push'));
    expect(status(dir)).toBe('');
    expect((await snapshot(dir, { remote: false })).guard).toBe(false);
  });
});

describe('fin de vague : note d\'exclusion illisible, saut de ligne, ligne préexistante (L87, L88)', () => {
  const file = (dir: string) => join(dir, '.git/info/exclude');
  const memo = (dir: string) => join(dir, '.git/info/cadence-exclude-before');
  function trackedHooksRepo() {
    const dir = gitRepo();
    mkdirSync(join(dir, '.githooks'));
    writeFileSync(join(dir, '.githooks/post-commit'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    git(dir, 'add', '--', '.githooks/post-commit');
    git(dir, 'config', 'core.hooksPath', '.githooks');
    commit(dir, 'chore: init');
    return dir;
  }

  it('note illisible (vide, JSON invalide, mauvaise forme) : ignorée et retirée sans lever, nos lignes partent', () => {
    for (const garbage of ['', 'pas du json {', 'null', '42', '{"absent":"oui"}']) {
      const dir = trackedHooksRepo();
      writeFileSync(file(dir), 'foo');
      expect(installPrePush(dir, 'w1')).toEqual({ ok: true });
      expect(readFileSync(file(dir), 'utf8')).toContain('/.githooks/pre-push');
      writeFileSync(memo(dir), garbage);
      expect(() => removePrePush(dir, 'w1'), JSON.stringify(garbage)).not.toThrow();
      expect(existsSync(join(dir, '.githooks/pre-push'))).toBe(false);
      const text = readFileSync(file(dir), 'utf8');
      expect(text).not.toContain('.githooks/pre-push');
      expect(text).not.toContain('playwright-mcp');
      expect(existsSync(memo(dir))).toBe(false);
    }
  });

  it('une ligne /.githooks/pre-push que l\'utilisateur avait déjà avant la vague reste après', () => {
    const dir = trackedHooksRepo();
    writeFileSync(file(dir), '# perso\n/.githooks/pre-push\n');
    expect(installPrePush(dir, 'w1')).toEqual({ ok: true });
    removePrePush(dir, 'w1');
    expect(readFileSync(file(dir), 'utf8')).toBe('# perso\n/.githooks/pre-push\n');
  });

  it('ligne laissée par une vague 0.11.0 interrompue (hook cadence présent, aucune note) : elle n\'est pas celle de l\'utilisateur, elle part (L89)', () => {
    const dir = trackedHooksRepo();
    writeFileSync(file(dir), '# perso\n');
    installPrePush(dir, 'w0');
    rmSync(memo(dir)); // 0.11.0 ne laissait pas de note
    installPrePush(dir, 'w1');
    removePrePush(dir, 'w1');
    expect(readFileSync(file(dir), 'utf8')).toBe('# perso\n');
  });

  it('une ligne /.githooks/pre-push posée par la vague part toujours', () => {
    const dir = trackedHooksRepo();
    writeFileSync(file(dir), '# perso\n');
    installPrePush(dir, 'w1');
    removePrePush(dir, 'w1');
    expect(readFileSync(file(dir), 'utf8')).toBe('# perso\n');
  });
});
