// L971 : plafond de coût avant l'escalade vers Fable. Sous le plafond, l'escalade de L726 a lieu comme avant ; au-dessus, elle est refusée et le run est rendu
// au lead (état plafond-cout, coût cumulé et plafond dits) ; le cumul compte tous les runs du lot ; un lot sans run passé n'est pas bloqué.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { modeleDeDepart, runsDuLot, type Revue, type RunDuLot } from '../src/run/escalade.js';
import { coutDuLot, plafondDuDepot } from '../../scripts/plafond-escalade.mjs';
import { etatListe } from '../src/run/clore.js';
import { escaladeDesRuns, escaladeLines } from '../../src/perf/perf-escalade.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

type Appels = { args: string[]; env: NodeJS.ProcessEnv }[];
const modeles = (a: Appels) => a.map((x) => x.args[x.args.indexOf('--model') + 1]);
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
function fauxRaf(revue?: Revue): string {
  const f = join(dossierTemp('raf-'), 'raf.mjs');
  writeFileSync(f, `if (process.argv[2] === 'list') console.log(${JSON.stringify(JSON.stringify([{ id: 'L1', status: 'doing', ...(revue ? { review: revue } : {}) }]))});\n`);
  return f;
}
/** Un dépôt dont cadence.yaml déclare `run.escalationCostCap` (absent : le défaut). */
function depotPlafond(plafond?: string): string {
  const repo = depot();
  if (plafond !== undefined) {
    writeFileSync(join(repo, 'cadence.yaml'), `orchestrate:\n  test: test -f fait.txt\nrun:\n  escalationCostCap: ${plafond}\n`);
    git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plafond');
  }
  return repo;
}
const NC1: Revue = { date: '2026-11-13', verdict: 'non conforme : test manquant', commit: 'aaa' };
const NC2: Revue = { date: '2026-11-14', verdict: 'non conforme : doc muette', commit: 'bbb' };
const run = (id: string, cout: number, o: Partial<RunDuLot> = {}): RunDuLot => ({ id, repo: 'r', lot: 'L1', etat: 'integre', debut: `2026-11-1${id.length}`, cout_usd: cout, ...o });
const DEFAUT = { modele: 'opus', raison: 'par défaut' };

describe('plafond de coût avant l\'escalade vers Fable (L971) : le choix au lancement', () => {
  const deuxRevues = [run('a', 30, { revue: NC1 })];
  it('sous le plafond, l\'escalade a lieu comme avant', () => {
    const d = modeleDeDepart(DEFAUT, 'L1', deuxRevues, { revue: NC2 }, 40);
    expect([d.modele, d.raison, d.plafond, d.rendu]).toEqual(['fable', '2 revues non conformes du lot L1 (2026-11-13, 2026-11-14)', undefined, undefined]);
  });
  it('au plafond ou au-dessus, elle est refusée : modèle par défaut rendu au lead, avec le coût cumulé et le plafond', () => {
    const d = modeleDeDepart(DEFAUT, 'L1', deuxRevues, { revue: NC2 }, 30);
    expect(d).toMatchObject({ modele: 'opus', rendu: true, plafond: { cumul_usd: 30, plafond_usd: 30, runs: 1, escalade: '2 revues non conformes du lot L1 (2026-11-13, 2026-11-14)' } });
    expect(d.raison).toBe('par défaut ; plafond de coût du lot atteint (30.00 $ ≥ 30.00 $) : pas d\'escalade vers Fable (L971)');
  });
  it('le cumul compte tous les runs du lot, quel que soit leur état', () => {
    const runs = [run('a', 12, { revue: NC1 }), run('bb', 9, { etat: 'porte-rouge' }), run('ccc', 8, { etat: 'echec' }), run('dddd', 2, { etat: 'plafond-cout' })];
    expect(coutDuLot(runs)).toBe(31);
    expect(modeleDeDepart(DEFAUT, 'L1', runs, { revue: NC2 }, 31.5).modele).toBe('fable');
    expect(modeleDeDepart(DEFAUT, 'L1', runs, { revue: NC2 }, 31)).toMatchObject({ modele: 'opus', rendu: true, plafond: { cumul_usd: 31, runs: 4 } });
  });
  it('un lot sans run passé n\'est pas bloqué, même avec deux revues non conformes au plan et un plafond minuscule', () => {
    const d = modeleDeDepart(DEFAUT, 'L1', [], { revue: NC2, precedentes: [NC1] }, 0.01);
    expect([d.modele, d.plafond]).toEqual(['fable', undefined]);
  });
  it('sans plafond (run.escalationCostCap: false), l\'escalade a toujours lieu ; un choix explicite (--modele opus) joue sans être rendu', () => {
    expect(modeleDeDepart(DEFAUT, 'L1', [run('a', 1000, { revue: NC1 })], { revue: NC2 }, null).modele).toBe('fable');
    const d = modeleDeDepart({ modele: 'opus', raison: '--modele' }, 'L1', deuxRevues, { revue: NC2 }, 10);
    expect([d.modele, d.rendu, d.raison]).toEqual(['opus', false, '--modele ; plafond de coût du lot atteint (30.00 $ ≥ 10.00 $) : pas d\'escalade vers Fable (L971)']);
  });
  it('run.escalationCostCap : 40 $ par défaut, false = aucun, une autre forme refusée', () => {
    expect(plafondDuDepot(depotPlafond())).toBe(40);
    expect(plafondDuDepot(depotPlafond('false'))).toBeNull();
    expect(plafondDuDepot(depotPlafond('12.5'))).toBe(12.5);
    for (const v of ['0', '-3', 'beaucoup', 'true']) expect(() => plafondDuDepot(depotPlafond(v)), v).toThrow('run.escalationCostCap : un montant en dollars');
  });
});

describe('plafond de coût (L971) : cadence run', () => {
  let t = Date.parse('2026-11-30T08:00:00Z');
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });
  const minute = () => vi.setSystemTime((t += 60_000));

  /** Deux runs du lot (le 1er en deux sessions, porte rouge corrigée ; le 2e en une : 0,10 $ par session, 0,30 $), puis un 3e après une 2e revue non conforme : l'escalade vers Fable est décidée. */
  function troisiemeRun(plafond: string) {
    const repo = depotPlafond(plafond), appels: Appels = [];
    const lancer = (raf: string, out = (_: string) => {}) => { minute(); return executerRun({ repo, demande: 'x', lot: 'L1', raf, exec: fauxClaude([commite(`f${appels.length}.txt`), commite('fait.txt')], appels), out }); };
    expect(lancer(fauxRaf()).etat).toBe('integre');
    expect(lancer(fauxRaf(NC1)).etat).toBe('integre');
    const { l, out } = io();
    return { repo, appels, l, e: lancer(fauxRaf(NC2), out) };
  }

  it('sous le plafond : le 3e run part en fable comme avant', () => {
    const { e, appels } = troisiemeRun('1');
    expect(relire(e)).toMatchObject({ etat: 'integre', modele: 'fable', plafond_escalade: 1 });
    expect(relire(e).plafond).toBeUndefined();
    expect(modeles(appels).at(-1)).toBe('fable');
  });

  it('au-dessus : aucune session, ni worktree ni branche ; état plafond-cout avec le coût cumulé et le plafond, dit au lead', () => {
    const { e, appels, l, repo } = troisiemeRun('0.25');
    expect(appels).toHaveLength(3); // les deux premiers runs seulement
    expect(relire(e)).toMatchObject({ etat: 'plafond-cout', cout_usd: 0, plafond: { cumul_usd: 0.3, plafond_usd: 0.25, runs: 2, au_lancement: true } });
    expect(existsSync(e.worktree)).toBe(false);
    expect(git(repo, 'branch', '--list', e.branche)).toBe('');
    expect(l.join('\n')).toContain(`cadence run ${e.id} : plafond-cout · 0 s · 0.00 $`);
    expect(l.join('\n')).toContain('plafond de coût du lot L1 atteint (L971) : 0.30 $ cumulés sur 2 runs ≥ 0.25 $ (run.escalationCostCap) : escalade vers Fable refusée (2 revues non conformes du lot L1');
    expect(etatListe(relire(e)).etat).toContain('plafond-cout (L971 : aucune session lancée');
    expect(() => repondreRun(e.id, repo, 'reprends', { out: () => {} })).toThrow('aucune session (plafond de coût du lot, L971)');
  });

  it('pendant un run : la 3e correction n\'est pas relancée sur fable au-dessus du plafond ; la réponse du lead continue sur opus', () => {
    const repo = depotPlafond('0.25'), appels: Appels = [];
    const exec = fauxClaude([commite('a.txt'), commite('b.txt'), commite('c.txt'), commite('fait.txt')], appels);
    minute(); const e1 = executerRun({ repo, demande: 'x', lot: 'L1', raf: fauxRaf(), exec, out: () => {} });
    expect(e1.etat).toBe('porte-rouge'); // travail + correction 1, rouges
    const { l, out } = io(), e2 = repondreRun(e1.id, repo, 'corrige', { exec, out }); // correction 2 (le lead), rouge ; la 3e (le run) serait fable
    expect(e2.etat).toBe('plafond-cout');
    expect(modeles(appels)).toEqual(['opus', 'opus', 'opus']);
    expect(relire(e2)).toMatchObject({ modele: 'opus', plafond: { cumul_usd: 0.3, plafond_usd: 0.25, escalade: '3e passe de correction du lot L1' } });
    expect(relire(e2).corrections).toHaveLength(2);
    expect(l.join('\n')).toContain('plafond de coût du lot L1 atteint (L971) : 0.30 $ cumulés sur 1 run ≥ 0.25 $');
    expect(l.join('\n')).not.toContain('bascule sur fable');
    const { l: l3, out: out3 } = io(), e3 = repondreRun(e1.id, repo, 'corrige encore', { exec, out: out3 }); // le lead décide : correction 3, sur opus
    expect(e3.etat).toBe('integre');
    expect(modeles(appels)).toEqual(['opus', 'opus', 'opus', 'opus']);
    expect(l3).toContain('3e passe de correction du lot L1 : plafond de coût du lot atteint (0.30 $ ≥ 0.25 $, L971) : pas de bascule sur fable, la réponse du lead continue sur opus');
    expect(relire(e3).passes?.at(-1)).toEqual({ quoi: 'correction 3 (porte rouge)', modele: 'opus', raison: 'par défaut', id_modele: undefined });
  });

  it('le cumul lit tous les runs du lot dans ../.cadence-run, ceux d\'un autre lot exclus', () => {
    const { repo, e } = troisiemeRun('0.25');
    minute(); executerRun({ repo, demande: 'x', lot: 'L9', raf: fauxRaf(), exec: fauxClaude([commite('autre.txt')]), out: () => {} });
    const runs = runsDuLot(join(repo, '..', '.cadence-run'), repo, 'L1', 'aucun');
    expect(runs.map((r) => r.etat).sort()).toEqual(['integre', 'integre', 'plafond-cout']);
    expect(coutDuLot(runs)).toBeCloseTo(0.3);
    expect(e.lot).toBe('L1');
  });
});

describe('cadence perf : part de la dépense en escalade, lots rendus pour plafond (L971)', () => {
  const windows = { current: { from: '2026-11-24', to: '2026-11-30', days: 7, truncated: false }, previous: { from: '2026-11-17', to: '2026-11-23', days: 7, truncated: false } };
  it('compte la dépense des runs escaladés (raisons de L726 seulement) et les lots rendus pour plafond', () => {
    const s = (o: object) => ({ project: 'p', lot: 'L1', debut: '2026-11-28T10:00:00Z', fin: '2026-11-28T11:00:00Z', ...o });
    const m = escaladeDesRuns([
      s({ cout_usd: 10, passes: [{ modele: 'opus', raison: 'par défaut' }] }),
      s({ cout_usd: 30, passes: [{ modele: 'fable', raison: '3e passe de correction du lot L1' }] }),
      s({ lot: 'L2', cout_usd: 5, modele: 'fable', modele_raison: '2 revues non conformes du lot L2 (2026-11-13, 2026-11-14)' }),
      s({ lot: 'L3', cout_usd: 5, passes: [{ modele: 'fable', raison: 'limite Opus atteinte' }] }),
      s({ lot: 'L3', cout_usd: 0, etat: 'plafond-cout', plafond: { au_lancement: true } }),
      s({ cout_usd: 50, debut: '2026-11-18T10:00:00Z', fin: '2026-11-18T11:00:00Z' }),
    ], windows);
    expect(m.current).toEqual({ runs: 5, depense: 50, escalades: 2, depenseEscalade: 35, part: 0.7, lotsPlafond: 1 });
    expect(m.previous).toMatchObject({ runs: 1, part: 0, lotsPlafond: 0 });
    expect(escaladeLines(m)).toEqual(['', 'Escalade vers Fable (cadence run, L971)',
      '  part de la dépense en escalade : 70 % (35.00 $ sur 50.00 $ ; 2 runs escaladés sur 5) · précédente 0 %',
      '  lots rendus au lead pour plafond de coût (run.escalationCostCap) : 1 · précédente 0']);
  });
  it('sans run dans la fenêtre : rien n\'est affiché (non mesuré, jamais 0)', () => {
    const m = escaladeDesRuns([], windows);
    expect(m).toEqual({ current: null, previous: null });
    expect(escaladeLines(m)).toEqual([]);
  });
});
