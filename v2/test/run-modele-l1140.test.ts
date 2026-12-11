// L1140 : la montée en Fable après deux revues non conformes (L726) ne voyait pas toutes les revues du lot. Vécu le 11-12 sur L1061 (3 non conformes,
// relancé en Opus « par défaut »). Causes 2 et 3 ici (la cause 1, l'historique des revues au plan, dans test/revues-historique-l1140.test.ts) :
// (2) un run délégué à une autre machine n'a pas d'état ici — l'escalade lit désormais les revues remplacées que garde le plan (prior_reviews, prior_ux) ;
// (3) un run lancé depuis un worktree a repo = le worktree et son état dans le .cadence-run voisin du worktree — il compte pour le dépôt principal.
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { depotPrincipal, modeleDeDepart, revueDuPlan, runsDuLot, type Revue, type RunDuLot } from '../src/run/escalade.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const NC1: Revue = { date: '2026-12-10', verdict: 'non conforme : test manquant', commit: 'aaa' };
const NC2: Revue = { date: '2026-12-11', verdict: 'non conforme : doc muette', commit: 'bbb' };
const NC3: Revue = { date: '2026-12-11', verdict: 'non conforme : verrou', commit: 'ccc' };
const OK: Revue = { date: '2026-12-11', verdict: 'conforme', commit: 'ddd' };
/** Faux raf : `raf list --json` rend L1 avec ses champs (review, prior_reviews, ux, prior_ux). */
function fauxRaf(lot: Record<string, unknown> = {}): string {
  const f = join(dossierTemp('raf-'), 'raf.mjs');
  writeFileSync(f, `if (process.argv[2] === 'list') console.log(${JSON.stringify(JSON.stringify([{ id: 'L1', status: 'doing', ...lot }]))});\n`);
  return f;
}
/** Un état de run écrit à la main dans `dossier`. */
function etat(dossier: string, e: RunDuLot): void {
  mkdirSync(dossier, { recursive: true });
  writeFileSync(join(dossier, `x-${e.id}.json`), JSON.stringify(e));
}
const opus = { modele: 'opus', raison: 'par défaut' };

describe('escalade : runs délégués et worktrees comptés (L1140)', () => {
  let t = Date.parse('2026-12-11T08:00:00Z');
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });
  const minute = () => vi.setSystemTime((t += 60_000));

  it('cause 2 — runs délégués (aucun état ici) : deux revues non conformes au plan (prior_reviews + review), le run part en Fable, ligne de lancement à l\'appui', () => {
    const repo = depot(), { l, out } = io();
    minute();
    const e = executerRun({ repo, demande: 'x', lot: 'L1', raf: fauxRaf({ review: NC2, prior_reviews: [NC1] }), exec: fauxClaude([commite('fait.txt')]), out });
    expect(relire(e)).toMatchObject({ modele: 'fable', modele_raison: '2 revues non conformes du lot L1 (2026-12-10, 2026-12-11)' });
    expect(l[0]).toContain('session Fable (2 revues non conformes du lot L1 (2026-12-10, 2026-12-11))');
  });

  it('cause 2 — revueDuPlan lit prior_reviews et prior_ux ; une revue conforme en attente, ou au plan, remet à zéro', () => {
    const repo = depot();
    expect(revueDuPlan(repo, 'L1', fauxRaf({ review: NC3, prior_reviews: [NC1, NC2] }))).toEqual({ revue: NC3, precedentes: [NC1, NC2] });
    const UX1 = { date: '2026-12-10', verdict: 'non conforme : contraste' }, UX2 = { date: '2026-12-11', verdict: 'non conforme : marge' };
    expect(revueDuPlan(repo, 'L1', fauxRaf({ ux: UX2, prior_ux: [UX1] }))).toEqual({ ux: { ...UX2, ux: true }, precedentes: [{ ...UX1, ux: true }] });
    expect(modeleDeDepart(opus, 'L1', [], revueDuPlan(repo, 'L1', fauxRaf({ ux: UX2, prior_ux: [UX1] }))).modele).toBe('fable');
    expect(revueDuPlan(repo, 'L1', fauxRaf({ review: OK }))).toEqual({ revue: OK });
    // une entrée illisible de l'historique est écartée, jamais comptée
    expect(revueDuPlan(repo, 'L1', fauxRaf({ review: NC2, prior_reviews: [{ date: 'x' }, 'texte', NC1] }))).toEqual({ revue: NC2, precedentes: [NC1] });
    expect(modeleDeDepart(opus, 'L1', [], revueDuPlan(repo, 'L1', fauxRaf({ review: NC2, prior_reviews: 'pas une liste' }))).modele).toBe('opus');
  });

  it('cause 2 — la même revue au plan et vue par un run d\'ici compte une fois', () => {
    const repo = depot(), runs = join(dirname(repo), '.cadence-run');
    etat(runs, { id: 'a', repo, lot: 'L1', etat: 'integre', debut: '2026-12-10T09:00:00Z', revue: NC1 });
    expect(modeleDeDepart(opus, 'L1', runsDuLot(runs, repo, 'L1', 'b'), revueDuPlan(repo, 'L1', fauxRaf({ review: NC1, prior_reviews: [NC1] }))).modele).toBe('opus');
  });

  it('cause 3 — un run lancé depuis un worktree (dossier voisin ailleurs) compte pour le dépôt principal : la 2e revue non conforme part en Fable', () => {
    const repo = depot(), wt = join(dossierTemp('lead-'), 'projet-t1');
    git(repo, 'worktree', 'add', '-q', '-b', 'lead', wt);
    minute();
    const a = executerRun({ repo: wt, demande: 'x', lot: 'L1', raf: fauxRaf({ review: NC1 }), exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    expect(relire(a)).toMatchObject({ repo: wt, depot: repo, revue: NC1, modele: 'opus' });
    expect(dirname(a.fichier)).toBe(join(dirname(wt), '.cadence-run')); // l'état vit à côté du worktree, pas du dépôt
    const { l, out } = io();
    minute();
    const b = executerRun({ repo, demande: 'x', lot: 'L1', raf: fauxRaf({ review: NC2 }), exec: fauxClaude([commite('g.txt'), commite('fait.txt')]), out });
    expect(relire(b)).toMatchObject({ modele: 'fable', modele_raison: '2 revues non conformes du lot L1 (2026-12-10, 2026-12-11)' });
    expect(l[0]).toContain('session Fable (2 revues non conformes');
  });

  it('cause 3 — l\'inverse : un run lancé depuis le worktree voit ceux du dépôt principal ; même dossier voisin, l\'état d\'un ancien run (sans depot) compte aussi', () => {
    const repo = depot(), wt = join(dirname(repo), 'projet-t2'), runs = join(dirname(repo), '.cadence-run');
    git(repo, 'worktree', 'add', '-q', '-b', 'lead', wt);
    etat(runs, { id: 'a', repo, lot: 'L1', etat: 'integre', debut: '2026-12-10T09:00:00Z', revue: NC1 }); // run du dépôt principal
    etat(runs, { id: 'b', repo: wt, lot: 'L1', etat: 'integre', debut: '2026-12-10T10:00:00Z', revue: NC2 }); // ancien run du worktree, sans depot
    expect(runsDuLot(runs, wt, 'L1', 'z').map((r) => r.id).sort()).toEqual(['a', 'b']);
    expect(runsDuLot(runs, repo, 'L1', 'z').map((r) => r.id).sort()).toEqual(['a', 'b']);
    expect(depotPrincipal(wt)).toBe(depotPrincipal(repo));
  });

  it('cause 3 — worktree retiré depuis : son état compte par son depot ; sans depot (avant L1140), il ne se rattache plus (dit au commentaire)', () => {
    const repo = depot(), wt = join(dossierTemp('lead-'), 'projet-t3'), runsWt = join(dirname(wt), '.cadence-run');
    git(repo, 'worktree', 'add', '-q', '-b', 'lead', wt);
    etat(runsWt, { id: 'a', repo: wt, depot: repo, lot: 'L1', etat: 'integre', debut: '2026-12-10T09:00:00Z', revue: NC1 });
    // l'état du run du worktree, recopié à côté du dépôt (le dossier du worktree retiré peut emporter son .cadence-run) : lu par son depot
    const runs = join(dirname(repo), '.cadence-run');
    etat(runs, { id: 'b', repo: wt, depot: repo, lot: 'L1', etat: 'integre', debut: '2026-12-10T10:00:00Z', revue: NC2 });
    etat(runs, { id: 'c', repo: wt, lot: 'L1', etat: 'integre', debut: '2026-12-10T11:00:00Z', revue: NC3 });
    git(repo, 'worktree', 'remove', '--force', wt);
    expect(runsDuLot(runs, repo, 'L1', 'z').map((r) => r.id).sort()).toEqual(['b']);
  });

  it('même dossier voisin, deux dépôts différents (même lot L1, même nom de dossier ailleurs) : chacun ne compte que les siens ; un lien symbolique vers le dépôt est le dépôt', () => {
    const repo = depot(), parent = dirname(repo), runs = join(parent, '.cadence-run');
    const autre = join(parent, 'autre');
    git(parent, 'init', '-q', '-b', 'main', autre); git(autre, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'base');
    const homonyme = join(dossierTemp('ailleurs-'), 'projet'); // même nom que le dépôt, ailleurs
    git(dirname(homonyme), 'init', '-q', '-b', 'main', homonyme);
    etat(runs, { id: 'a', repo: autre, lot: 'L1', etat: 'integre', debut: '2026-12-10T09:00:00Z', revue: NC1 });
    etat(runs, { id: 'b', repo: autre, depot: autre, lot: 'L1', etat: 'integre', debut: '2026-12-10T09:30:00Z', revue: NC2 });
    etat(runs, { id: 'c', repo: homonyme, lot: 'L1', etat: 'integre', debut: '2026-12-10T10:00:00Z', revue: NC2 });
    const lien = join(dossierTemp('lien-'), 'projet');
    symlinkSync(repo, lien);
    etat(runs, { id: 'd', repo: lien, lot: 'L1', etat: 'integre', debut: '2026-12-10T11:00:00Z', revue: NC3 });
    etat(runs, { id: 'e', repo: `${repo}/`, lot: 'L1', etat: 'integre', debut: '2026-12-10T12:00:00Z' });
    expect(runsDuLot(runs, repo, 'L1', 'z').map((r) => r.id).sort()).toEqual(['d', 'e']);
    expect(runsDuLot(runs, autre, 'L1', 'z').map((r) => r.id).sort()).toEqual(['a', 'b']);
    rmSync(lien);
  });

  it('un état lu deux fois (dossier passé et dossier voisin du dépôt principal identiques) n\'est compté qu\'une fois ; un état illisible ou sans repo est ignoré', () => {
    const repo = depot(), runs = join(dirname(repo), '.cadence-run');
    etat(runs, { id: 'a', repo, lot: 'L1', etat: 'integre', debut: '2026-12-10T09:00:00Z', revue: NC1 });
    writeFileSync(join(runs, 'casse.json'), '{');
    writeFileSync(join(runs, 'sans-repo.json'), JSON.stringify({ id: 'q', lot: 'L1', etat: 'integre', depot: 42 }));
    expect(runsDuLot(runs, repo, 'L1', 'z').map((r) => r.id)).toEqual(['a']);
  });
});
