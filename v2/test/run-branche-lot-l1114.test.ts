// L1114 : un run rendu refus-integration pose ses commits sur une branche nommée d'après le lot (run/<lot>) et la nomme dans sa ligne de fin.
// Vécu 08-12 : L939 sur dark-blue rendu après 3 rebases (main bougé à chaque porte), 1 h 40 et 6,32 $, commits retrouvés à la main dans un worktree gardé.
// Cas joués (D-87) : deux runs du même lot, une reprise du même run rebasée, une branche déplacée par un autre entre lecture et écriture, deux lots
// qui se réduisent au même nom, aucun nom libre (la ligne dit vrai : la branche du run), rien hors de la cible, intégration après reprise.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, nouvelIdRun, repondreRun, type Etat } from '../src/run/run.js';
import { garderCommits, idRunLibre, nomBrancheLot, poserBrancheLot, type RunGarde } from '../../scripts/branche-du-lot.mjs';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';

const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
/** L'état d'un run lu avec sa branche du lot (gardée dans le JSON de l'état, hors du type Etat). */
const brancheDuLot = (e: Etat) => (e as Etat & RunGarde).branche_lot;
const tete = (repo: string, ref: string) => { try { return git(repo, 'rev-parse', '--verify', '-q', `refs/heads/${ref}`); } catch { return ''; } };
/** La porte fait avancer main à chaque passage (cadence.yaml change : jamais disjoint du run) : rendu après 3 rebases, comme L939. */
function cibleQuiBouge(repo: string): void {
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: test -f fait.txt && echo '# avance' >> ${repo}/cadence.yaml && git -C ${repo} ${ID.join(' ')} commit -qam avance\n`);
  git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'porte');
}
/** Un commit hors de main, sur une branche jetable : le travail d'un autre. */
function autreTravail(repo: string, fichier: string): string {
  git(repo, 'checkout', '-qb', `tmp-${fichier}`); writeFileSync(join(repo, fichier), fichier); git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', fichier);
  const sha = git(repo, 'rev-parse', 'HEAD'); git(repo, 'checkout', '-q', 'main'); git(repo, 'branch', '-D', `tmp-${fichier}`);
  return sha;
}

describe('cadence run : commits d\'un refus d\'intégration sur run/<lot> (L1114)', () => {
  it('main bouge à chaque porte : rendu après 3 rebases, commits sur run/L939, la ligne de fin la nomme avec la relecture et la reprise', () => {
    const repo = depot(); cibleQuiBouge(repo);
    const { l, out } = io();
    const e = executerRun({ repo, demande: 'x', lot: 'L939', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('refus-integration');
    expect(tete(repo, 'run/L939')).toBe(git(e.worktree, 'rev-parse', 'HEAD'));
    expect(git(repo, 'log', '--format=%s', 'main..run/L939')).toBe('ajoute fait.txt');
    expect(brancheDuLot(e)).toEqual({ nom: 'run/L939', sha: tete(repo, 'run/L939') });
    const ligne = l.find((x) => x.startsWith('commits gardés'));
    expect(ligne).toBe(`commits gardés sur la branche run/L939 (1 commit hors de main, tête ${brancheDuLot(e)?.sha.slice(0, 7)}) : à relire par git log main..run/L939 ; `
      + `à intégrer sans refaire le travail : cadence run --reponse ${e.id} "intègre"`);
    expect(l.indexOf(ligne!)).toBeLessThan(l.findIndex((x) => x.startsWith('worktree gardé'))); // dite avant le worktree, après la ligne d'état
  });

  it('deux runs du même lot rendus : le second ne déplace pas run/L939, il prend run/L939-<id>', () => {
    const repo = depot(); cibleQuiBouge(repo);
    const e1 = executerRun({ repo, demande: 'x', lot: 'L939', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    const premier = tete(repo, 'run/L939');
    const { l, out } = io();
    const e2 = executerRun({ repo, demande: 'x', lot: 'L939', exec: fauxClaude([commite('fait.txt')]), out });
    expect([e1.etat, e2.etat]).toEqual(['refus-integration', 'refus-integration']);
    expect(tete(repo, 'run/L939')).toBe(premier);
    expect(tete(repo, `run/L939-${e2.id}`)).toBe(git(e2.worktree, 'rev-parse', 'HEAD'));
    expect(l.join('\n')).toMatch(new RegExp(`commits gardés sur la branche run/L939-${e2.id} `));
  });

  it('reprise du même run, rebasée puis refusée encore : run/L7 suit la nouvelle tête ; reprise intégrée : run/L7 retirée', () => {
    const repo = depot();
    writeFileSync(join(repo, 'notes.txt'), 'v1'); git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'notes');
    const travail = (cwd: string) => { writeFileSync(join(cwd, 'notes.txt'), 'v2'); commite('fait.txt')(cwd); writeFileSync(join(repo, 'notes.txt'), 'en cours'); };
    const e = executerRun({ repo, demande: 'x', lot: 'L7', exec: fauxClaude([travail]), out: () => {} });
    expect(e.etat).toBe('refus-integration');
    const avant = tete(repo, 'run/L7');
    expect(avant).toBe(git(e.worktree, 'rev-parse', 'HEAD'));
    // main avance ailleurs pendant l'attente (fichier disjoint) ; l'arbre principal reste sale : la reprise se rebase et est refusée de nouveau
    writeFileSync(join(repo, 'autre.txt'), 'a'); git(repo, 'add', 'autre.txt'); git(repo, ...ID, 'commit', '-qm', 'autre');
    const r1 = repondreRun(e.id, repo, 'intègre', { exec: fauxClaude([() => {}]), out: () => {} });
    expect(r1.etat).toBe('refus-integration');
    const apres = tete(repo, 'run/L7');
    expect(apres).not.toBe(avant); // la tête rebasée n'a pas avant pour ancêtre : c'est la branche de ce run, remise à jour
    expect(apres).toBe(git(e.worktree, 'rev-parse', 'HEAD'));
    expect(tete(repo, `run/L7-${e.id}`)).toBe('');
    git(repo, 'checkout', '--', 'notes.txt'); // le lead range l'arbre principal
    const r2 = repondreRun(e.id, repo, 'intègre', { exec: fauxClaude([() => {}]), out: () => {} });
    expect(r2.etat).toBe('integre');
    expect(tete(repo, 'run/L7')).toBe('');
  });

  it('intégré après reprise, mais run/L7 déplacée par le lead entre-temps : elle reste', () => {
    const repo = depot();
    const e = executerRun({ repo, demande: 'x', lot: 'L7', exec: fauxClaude([(cwd) => { commite('fait.txt')(cwd); writeFileSync(join(repo, 'fait.txt'), 'à moi'); }]), out: () => {} });
    expect(e.etat).toBe('refus-integration');
    const lead = autreTravail(repo, 'lead.txt');
    git(repo, 'update-ref', 'refs/heads/run/L7', lead);
    writeFileSync(join(repo, 'fait.txt'), ''); git(repo, 'clean', '-qf', 'fait.txt');
    const r = repondreRun(e.id, repo, 'intègre', { exec: fauxClaude([() => {}]), out: () => {} });
    expect(r.etat).toBe('integre');
    expect(tete(repo, 'run/L7')).toBe(lead);
  });

  it('run sans lot : la ligne de fin nomme la branche du run, qui existe', () => {
    const repo = depot(); cibleQuiBouge(repo);
    const { l, out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('refus-integration');
    expect(brancheDuLot(e)).toBeUndefined();
    expect(l.join('\n')).toMatch(new RegExp(`commits gardés sur la branche ${e.branche} \\(1 commit hors de main, tête [0-9a-f]{7}\\) : à relire par git log main\\.\\.${e.branche} `));
    expect(tete(repo, e.branche)).toBe(git(e.worktree, 'rev-parse', 'HEAD'));
  });
});

describe('branche du lot : écritures concurrentes et noms (L1114)', () => {
  it('id d\'un nouveau run : deux runs du même processus dans la même seconde, ou une branche cadence/run-<id> déjà là, ont des ids distincts', () => {
    const repo = depot(), t = Date.parse('2026-12-17T17:29:50Z'), idA = (x: number) => nouvelIdRun(4242, new Date(x));
    const a = idRunLibre(repo, idA, t), b = idRunLibre(repo, idA, t);
    expect(a).toBe('20261217172950-4242');
    expect(b).toBe('20261217172951-4242'); // déjà donné par ce processus : la seconde suivante
    git(repo, 'branch', 'cadence/run-20261217180000-4242'); // un autre (même pid, réutilisé) l'a laissée
    expect(idRunLibre(repo, idA, Date.parse('2026-12-17T18:00:00Z'))).toBe('20261217180001-4242');
  });

  const run = (repo: string, lot: string, id = '20261217000000-1') => ({ repo, id, lot, cible: 'main', base: git(repo, 'rev-parse', 'main'), branche: `cadence/run-${id}` });

  it('deux lots qui se réduisent au même nom (L4/t1, L4-t1) : le second ne déplace pas la branche du premier', () => {
    const repo = depot();
    expect(nomBrancheLot(repo, 'L4/t1')).toBe('run/L4-t1');
    expect(nomBrancheLot(repo, 'L4-t1')).toBe('run/L4-t1');
    const a = autreTravail(repo, 'a.txt'), b = autreTravail(repo, 'b.txt');
    expect(poserBrancheLot(run(repo, 'L4/t1', '1-1'), a)).toEqual({ nom: 'run/L4-t1', sha: a });
    expect(poserBrancheLot(run(repo, 'L4-t1', '2-2'), b)).toEqual({ nom: 'run/L4-t1-2-2', sha: b });
    expect(tete(repo, 'run/L4-t1')).toBe(a);
  });

  it('branche du run déplacée par un autre après son écriture (l\'état périmé la croit encore à lui) : jamais écrasée', () => {
    const repo = depot(), a = autreTravail(repo, 'a.txt'), b = autreTravail(repo, 'b.txt'), c = autreTravail(repo, 'c.txt');
    const e = { ...run(repo, 'L9'), branche_lot: { nom: 'run/L9', sha: a } };
    git(repo, 'update-ref', 'refs/heads/run/L9', b); // un autre l'a prise après que ce run y a écrit a
    expect(poserBrancheLot(e, c)).toEqual({ nom: `run/L9-${e.id}`, sha: c });
    expect(tete(repo, 'run/L9')).toBe(b);
  });

  it('tous les noms pris par un autre travail : aucune branche du lot, la ligne nomme la branche du run et dit vrai', () => {
    const repo = depot(), a = autreTravail(repo, 'a.txt'), b = autreTravail(repo, 'b.txt'), c = autreTravail(repo, 'c.txt');
    const e = run(repo, 'L9');
    git(repo, 'update-ref', 'refs/heads/run/L9', a); git(repo, 'update-ref', `refs/heads/run/L9-${e.id}`, b); git(repo, 'branch', e.branche, c);
    const f: RunGarde = { ...e };
    expect(garderCommits(f, c)).toMatch(new RegExp(`^commits gardés sur la branche ${e.branche} \\(1 commit hors de main, tête ${c.slice(0, 7)}\\)`));
    expect(f.branche_lot).toBeUndefined();
    expect([tete(repo, 'run/L9'), tete(repo, `run/L9-${e.id}`)]).toEqual([a, b]);
  });

  it('aucun nom posé et la branche du run retirée à la main : la ligne nomme le commit de tête, pas une branche absente', () => {
    const repo = depot(), a = autreTravail(repo, 'a.txt'), c = autreTravail(repo, 'c.txt'), f: RunGarde = run(repo, 'L9');
    git(repo, 'update-ref', 'refs/heads/run/L9', a); git(repo, 'update-ref', `refs/heads/run/L9-${f.id}`, a);
    expect(garderCommits(f, c)).toBe(`commits gardés au commit ${c.slice(0, 7)}, qu'aucune branche ne porte (1 commit hors de main) : à relire par git log main..${c} ; `
      + `à intégrer sans refaire le travail : cadence run --reponse ${f.id} "intègre"`);
  });

  it('branche du lot ancêtre de la nouvelle tête (le même travail, prolongé) : avancée, rien n\'y est perdu', () => {
    const repo = depot(), a = autreTravail(repo, 'a.txt');
    git(repo, 'update-ref', 'refs/heads/run/L9', a);
    git(repo, 'checkout', '-q', a); writeFileSync(join(repo, 'd.txt'), 'd'); git(repo, 'add', '.'); git(repo, ...ID, 'commit', '-qm', 'd');
    const d = git(repo, 'rev-parse', 'HEAD'); git(repo, 'checkout', '-q', 'main');
    expect(poserBrancheLot(run(repo, 'L9'), d)).toEqual({ nom: 'run/L9', sha: d });
  });

  it('rien hors de la cible (tête déjà sur main) : aucune branche, aucune ligne, la branche posée avant est retirée', () => {
    const repo = depot(), a = autreTravail(repo, 'a.txt');
    git(repo, 'update-ref', 'refs/heads/run/L9', a);
    git(repo, 'merge', '-q', '--ff-only', a); // le lead l'a intégré à la main
    const e: RunGarde = { ...run(repo, 'L9'), branche_lot: { nom: 'run/L9', sha: a } };
    expect(garderCommits(e, a)).toBeNull();
    expect(e.branche_lot).toBeUndefined();
    expect(tete(repo, 'run/L9')).toBe('');
  });

  it('lot que git refuse en nom de branche : aucune branche du lot', () => {
    const repo = depot();
    expect(nomBrancheLot(repo, '...')).toBeNull();
    expect(nomBrancheLot(repo, 'L1.lock')).toBeNull();
    expect(nomBrancheLot(repo, 'L1..2')).toBeNull();
    expect(nomBrancheLot(repo, 'maritime:B26.8b')).toBe('run/maritime-B26.8b');
  });
});
