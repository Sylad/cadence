import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
