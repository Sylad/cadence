// L1140, revue r3 (revue auto 24549821), point Codex : deux revues auto non conformes de suite, sans raf review entre elles ni run local, ne laissaient
// qu'un fichier — le run repartait en Opus. Le moteur garde la revue d'avant dans `<fichier>.prec.md` : elle est lue et placée avant la courante.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { modeleDeDepart, revueDuPlan, revueDuFichier, type Revue } from '../src/run/escalade.js';
import { depot } from './run-outils.js';
import { dossierTemp } from './temp.js';

const opus = { modele: 'opus', raison: 'par défaut' };
function fauxRaf(lot: Record<string, unknown> = {}): string {
  const f = join(dossierTemp('raf-'), 'raf.mjs');
  writeFileSync(f, `if (process.argv[2] === 'list') console.log(${JSON.stringify(JSON.stringify([{ id: 'L1', status: 'doing', ...lot }]))});\n`);
  return f;
}
function fichierRevue(repo: string, p: { sha: string; date: string; verdict?: string; lot?: string; fichier?: string }): void {
  const lot = p.lot ?? 'L1', d = join(dirname(repo), '.cadence', 'revues');
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, p.fichier ?? 'projet-L1.md'),
    `projet: projet\nlot: ${lot}\nsha: ${p.sha}\ndate: ${p.date}\nrc: 0\n---\nJ'ai relu.\n\n${p.verdict === undefined ? '' : `VERDICT: ${p.verdict}`}\n`);
}
const PREC = 'projet-L1.md.prec.md';
const NC = (commit: string, date = '2026-12-11', time?: string): Revue => ({ date, verdict: `non conforme : ${commit}`, commit, ...(time ? { time } : {}) });
const depart = (repo: string, lot: Record<string, unknown> = {}) => { const plan = revueDuPlan(repo, 'L1', fauxRaf(lot)); return { plan, d: modeleDeDepart(opus, 'L1', [], plan) }; };

describe('L1140 r3 — Codex : la revue précédente du moteur (<fichier>.prec.md) compte', () => {
  it('deux non conformes du moteur de suite, rien au plan, aucun run : les deux comptent → Fable ; sans le .prec.md, une seule → Opus', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '4444dddd', date: '2026-12-11 14:45', verdict: 'non conforme' });
    expect(depart(repo).d.modele).toBe('opus');
    fichierRevue(repo, { fichier: PREC, sha: '3333cccc', date: '2026-12-11 12:00', verdict: 'non conforme' });
    expect(revueDuFichier(repo, 'L1').precedente).toEqual(
      { date: '2026-12-11', time: '12:00', verdict: `non conforme (revue auto 3333cccc, ${PREC})`, commit: '3333cccc', auto: true });
    const { plan, d } = depart(repo);
    expect(plan.revue?.commit).toBe('4444dddd');
    expect(plan.precedentes?.map((r) => r.commit)).toEqual(['3333cccc']);
    expect([d.modele, d.raison]).toEqual(['fable', '2 revues non conformes du lot L1 (2026-12-11 revue auto, 2026-12-11 revue auto)']);
  });

  it('l\'autre nom, `projet-L1.prec.md`, est lu aussi', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '4444dddd', date: '2026-12-11 14:45', verdict: 'non conforme' });
    fichierRevue(repo, { fichier: 'projet-L1.prec.md', sha: '3333cccc', date: '2026-12-11 12:00', verdict: 'non conforme' });
    expect(revueDuFichier(repo, 'L1').precedente?.commit).toBe('3333cccc');
    expect(depart(repo).d.modele).toBe('fable');
  });

  it('une précédente conforme ne compte pas ; une courante conforme efface la précédente non conforme', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '4444dddd', date: '2026-12-11 14:45', verdict: 'non conforme' });
    fichierRevue(repo, { fichier: PREC, sha: '3333cccc', date: '2026-12-11 12:00', verdict: 'conforme' });
    expect(depart(repo).plan.precedentes).toBeUndefined();
    expect(depart(repo).d.modele).toBe('opus');
    fichierRevue(repo, { sha: '4444dddd', date: '2026-12-11 14:45', verdict: 'conforme' });
    fichierRevue(repo, { fichier: PREC, sha: '3333cccc', date: '2026-12-11 12:00', verdict: 'non conforme' });
    const { plan, d } = depart(repo);
    expect(plan.revue?.verdict).toContain('conforme (revue auto 4444dddd');
    expect(plan.precedentes).toBeUndefined();
    expect(d.modele).toBe('opus');
  });

  it('la précédente déjà passée par raf review (le plan la cite) n\'est comptée qu\'une fois ; la même revue relue (même sha) aussi', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '4444dddd', date: '2026-12-11 14:45', verdict: 'non conforme' });
    fichierRevue(repo, { fichier: PREC, sha: '3333cccc', date: '2026-12-11 12:00', verdict: 'non conforme' });
    const cite = { date: '2026-12-11', time: '12:10', verdict: 'non conforme : revue auto 3333cccc, reporté sur main', commit: '9999fff' };
    const { plan, d } = depart(repo, { review: cite });
    expect(plan.precedentes).toEqual([cite]);
    expect(d.raison).toBe('2 revues non conformes du lot L1 (2026-12-11, 2026-12-11 revue auto)');
    fichierRevue(repo, { fichier: PREC, sha: '4444dddd', date: '2026-12-11 12:00', verdict: 'non conforme' });
    expect(depart(repo).d.modele).toBe('opus');
  });

  it('la précédente est placée à son heure : antérieure à une conforme du plan, elle est effacée par elle ; postérieure, elle compte', () => {
    const repo = depot(), ok = (time: string) => ({ review: { date: '2026-12-11', time, verdict: 'conforme', commit: 'ddd' } });
    fichierRevue(repo, { sha: '4444dddd', date: '2026-12-11 14:45', verdict: 'non conforme' });
    fichierRevue(repo, { fichier: PREC, sha: '3333cccc', date: '2026-12-11 12:00', verdict: 'non conforme' });
    expect(depart(repo, ok('13:00')).d.modele).toBe('opus');
    expect(depart(repo, ok('11:00')).d.modele).toBe('fable');
    // avec une non conforme au plan la veille : trois revues
    expect(depart(repo, { review: NC('aaa', '2026-12-10') }).d.raison).toBe('3 revues non conformes du lot L1 (2026-12-10, 2026-12-11 revue auto, 2026-12-11 revue auto)');
  });

  it('une précédente qui ne dit rien (autre lot, sans VERDICT, sans en-tête) n\'est ni comptée ni signalée ; sans fichier courant, elle n\'est pas lue', () => {
    const repo = depot();
    fichierRevue(repo, { sha: '4444dddd', date: '2026-12-11 14:45', verdict: 'non conforme' });
    const seule = revueDuFichier(repo, 'L1');
    for (const p of [{ lot: 'L2', verdict: 'non conforme' }, { verdict: undefined }]) {
      fichierRevue(repo, { fichier: PREC, sha: '3333cccc', date: '2026-12-11 12:00', ...p });
      expect(revueDuFichier(repo, 'L1')).toEqual(seule);
    }
    writeFileSync(join(dirname(repo), '.cadence', 'revues', PREC), 'VERDICT: non conforme\n');
    expect(revueDuFichier(repo, 'L1')).toEqual(seule);
    expect(depart(repo).d).toMatchObject({ modele: 'opus', raison: 'par défaut' });
    const autre = depot();
    fichierRevue(autre, { fichier: PREC, sha: '3333cccc', date: '2026-12-11 12:00', verdict: 'non conforme' });
    expect(revueDuFichier(autre, 'L1')).toEqual({});
  });
});
