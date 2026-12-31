// L1304 (#106) : cadence run note ses compactages dans l'état à sa fin, et la ligne de fin les dit au-delà du seuil. Les transcriptions sont deux vraies
// sessions de cadence run abrégées (test/fixtures/compactage-l1304 ; provenance dans test/compactages-run-l1304.test.ts) : 51,6 min dont 247 202 ms en
// 3 compactages (8 %), et une session sans compactage. L'horloge est simulée : la session avance de la durée du vrai run.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { inspectRuns, renderInspection } from '../../src/inspect/inspect.js';
import type { ProjectRun } from '../../src/perf/perf-runs.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const fixture = (n: string) => readFileSync(join(import.meta.dirname, '../../test/fixtures/compactage-l1304', n), 'utf8');
const AVEC = fixture('avec-compactage.jsonl'), SANS = fixture('sans-compactage.jsonl');
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
let config: string, avant: string | undefined, t: number;
beforeEach(() => {
  avant = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config = dossierTemp('claude-config-');
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(t = Date.parse('2026-11-30T18:00:10Z'));
});
afterEach(() => { vi.useRealTimers(); if (avant === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = avant; });

const poser = (worktree: string, session: string, texte: string) => {
  const d = join(config, 'projects', worktree.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${session}.jsonl`), texte);
};
/** Une session de `minutes`, qui laisse `texte` pour transcription et commite `fichier`. */
const session = (nom: string, texte: string, minutes: number, fichier = 'fait.txt') => (cwd: string) => {
  poser(cwd, nom, texte); commite(fichier)(cwd); vi.setSystemTime(t += minutes * 60_000);
};
function depotSeuil(seuil?: string): string {
  const repo = depot();
  if (seuil !== undefined) {
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt\nrun:\n  compactLossPercent: ${seuil}\n`);
    git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'seuil');
  }
  return repo;
}
const lancer = (repo: string, actions: ((cwd: string) => void)[]) => {
  const { l, out } = io(), e = executerRun({ repo, demande: 'x', exec: fauxClaude(actions), out, attendre: null });
  return { e, etat: relire(e), fin: l.find((x) => x.startsWith(`cadence run ${e.id} : ${e.etat}`))! };
};

describe('L1304 : le temps de compactage à la fin de cadence run', () => {
  it('au-delà du seuil : la ligne de fin donne le nombre et les minutes, et inspect les compte perdues', () => {
    const { e, etat, fin } = lancer(depotSeuil('5'), [session('s1', AVEC, 51.6)]);
    expect(e.etat).toBe('integre');
    expect(etat.compactages).toEqual({ nombre: 3, ms: 247_202, sans_duree: 0, sessions_illisibles: 0, duree_s: 3096, seuil_pct: 5 });
    expect(fin).toContain(' · 3096 s · 0.10 $ · compactage : 3 fois, 4.1 min (8 % du run)');
    // L'état écrit par le vrai run, lu par inspect (readRunStates y ajoute project et fin)
    const vu = renderInspection(inspectRuns([{ ...etat, project: 'alpha', lot: 'L1', fin: new Date(t).toISOString() } as unknown as ProjectRun], '2026-11-30', [])).join('\n');
    expect(vu).toContain('51.6 min de runs, 4.1 min perdues');
    expect(vu).toContain('compactage au-delà du seuil : 4.1 min, 1 fois');
  });

  it('sous le seuil par défaut, ou sans compactage : noté dans l\'état, la ligne de fin n\'en dit rien', () => {
    const sous = lancer(depotSeuil(), [session('s1', AVEC, 51.6)]);
    expect(sous.etat.compactages).toMatchObject({ nombre: 3, seuil_pct: 10 });
    expect(sous.fin).not.toContain('compactage');
    const sans = lancer(depotSeuil('5'), [session('s1', SANS, 17.3)]);
    expect(sans.etat.compactages).toMatchObject({ nombre: 0, ms: 0 });
    expect(sans.fin).not.toContain('compactage');
  });

  it('aucune transcription : pas de mesure dans l\'état, jamais 0', () => {
    const { etat, fin } = lancer(depotSeuil('5'), [commite('fait.txt')]);
    expect(etat).not.toHaveProperty('compactages');
    expect(fin).not.toContain('compactage');
  });

  it('une reprise par --reponse : les sessions des deux tours sont comptées, la durée court depuis le départ', () => {
    const repo = depotSeuil('5'), exec = fauxClaude([session('s1', AVEC, 51.6, 'a.txt'), session('s2', SANS, 1, 'b.txt'), session('s3', SANS, 1)]);
    const e1 = executerRun({ repo, demande: 'x', exec, out: () => {}, attendre: null });
    expect(e1.etat).toBe('porte-rouge');
    const { l, out } = io(), e2 = repondreRun(e1.id, repo, 'corrige', { exec, out });
    expect(e2.etat).toBe('integre');
    expect(relire(e2).compactages).toMatchObject({ nombre: 3, ms: 247_202, duree_s: 3216 });
    expect(l.join('\n')).toContain('compactage : 3 fois, 4.1 min (7.7 % du run)');
  });

  it('une clé mal formée est refusée avant le worktree', () => {
    const repo = depotSeuil('beaucoup');
    expect(() => lancer(repo, [])).toThrow('run.compactLossPercent');
    expect(git(repo, 'branch', '--list', 'cadence/run-*')).toBe('');
  });

  it('un compactage de la QA, après la ligne de fin, est repris dans l\'état et dans la ligne de livraison', () => {
    const repo = depot(), d = dossierTemp('raf-'), raf = join(d, 'raf.mjs'), nu = join(dossierTemp('nu-'), 'o.git');
    writeFileSync(raf, "if (process.argv[2] === 'list') console.log('[]');\n"); writeFileSync(join(d, 'cadence.js'), ''); // faux raf et faux cadence deliver, comme run-boucle-l947
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: test -f fait.txt\nrun:\n  loop: true\n  compactLossPercent: 5\ndeliver:\n  ci: none\n  deploy: [echo ok]\n  verify: [{ url: "http://127.0.0.1:9/" }]\n');
    mkdirSync(join(repo, '.cadence')); writeFileSync(join(repo, '.cadence', 'raf.yaml'), 'version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: Bouton\n    status: doing\n');
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plan');
    git(repo, 'init', '-q', '--bare', nu); git(repo, 'remote', 'add', 'origin', nu); git(repo, 'push', '-q', 'origin', 'main');
    const revue = (cwd: string) => writeFileSync(`${cwd}.revue.json`, JSON.stringify({ revue: 'conforme' }));
    const qa = (cwd: string) => { poser(cwd, 's3', AVEC); vi.setSystemTime(t += 60_000); writeFileSync(`${cwd}.qa.json`, JSON.stringify({ verdict: 'conforme', defauts: 0 })); };
    const { l, out } = io();
    const e = executerRun({ repo, demande: 'x', lot: 'L1', raf, exec: fauxClaude([session('s1', SANS, 50.6), revue, qa]), out, attendre: null });
    const fins = l.filter((x) => x.startsWith(`cadence run ${e.id} : integre`));
    expect(fins).toHaveLength(2);
    expect(fins[0]).not.toContain('compactage'); // à la ligne de fin, la QA n'avait pas joué
    expect(fins[1]).toContain('QA : conforme (0 défaut(s)) · compactage : 3 fois, 4.1 min (8 % du run)');
    expect(relire(e).compactages).toMatchObject({ nombre: 3, ms: 247_202, duree_s: 3096 });
  });
});
