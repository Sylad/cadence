// L1140, cause 1 : le plan ne gardait qu'une revue (champ review écrasé à chaque raf review) — trois revues non conformes n'en laissaient
// qu'une à l'escalade de cadence run. Le plan garde les non conformes remplacées depuis la dernière conforme (prior_reviews, prior_ux).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { cleVerdict, revuesRemplacees } from '../src/plan/verdict.js';
import { tempDir } from './helpers.js';

function plan() {
  const dir = tempDir(), f = join(dir, '.cadence/raf.yaml'), p = Plan.create(f, 'demo', 'L', '2026-12-10');
  p.add('Premier', '2026-12-10');
  p.save();
  return { dir, f };
}
const revoir = (f: string, verdict: string, commit: string | null, jour = '2026-12-11') => { const p = Plan.load(f); p.recordReview('L1', verdict, jour, commit); p.save(); };
const listeJson = (dir: string) => {
  const out: string[] = [];
  expect(run(['list', '--json'], { cwd: dir, env: {}, out: (l) => out.push(l), err: () => {}, now: () => new Date('2026-12-11T10:00:00') })).toBe(0);
  return (JSON.parse(out.join('\n')) as Record<string, unknown>[]).find((l) => l.id === 'L1')!;
};

describe('raf review garde les revues non conformes remplacées (L1140)', () => {
  it('trois revues non conformes : la dernière en review, les deux d\'avant en prior_reviews, lues par raf list --json', () => {
    const { dir, f } = plan();
    revoir(f, 'non conforme : 2 bloquants', 'aaa1111');
    revoir(f, 'non conforme : 1 bloquant', 'bbb2222');
    revoir(f, 'non conforme : test absent', 'ccc3333');
    const l = listeJson(dir);
    expect(l.review).toEqual({ date: '2026-12-11', verdict: 'non conforme : test absent', commit: 'ccc3333' });
    expect(l.prior_reviews).toEqual([
      { date: '2026-12-11', verdict: 'non conforme : 2 bloquants', commit: 'aaa1111' },
      { date: '2026-12-11', verdict: 'non conforme : 1 bloquant', commit: 'bbb2222' },
    ]);
    expect(readFileSync(f, 'utf8')).toMatch(/prior_reviews:\n\s+- \{ date: 2026-12-11, verdict: "non conforme : 2 bloquants", commit: aaa1111 \}/);
  });

  it('une revue conforme efface l\'historique ; une non conforme suivante repart de zéro', () => {
    const { dir, f } = plan();
    revoir(f, 'non conforme', 'aaa1111');
    revoir(f, 'non conforme', 'bbb2222');
    revoir(f, 'conforme', 'ccc3333');
    expect(listeJson(dir).prior_reviews).toBeUndefined();
    revoir(f, 'non conforme', 'ddd4444');
    expect(listeJson(dir).prior_reviews).toBeUndefined();
    expect(readFileSync(f, 'utf8')).not.toMatch(/prior_reviews/);
  });

  it('un verdict réécrit sur le même commit précise la même revue : rien ne s\'ajoute', () => {
    const { dir, f } = plan();
    revoir(f, 'non conforme', 'aaa1111');
    revoir(f, 'non conforme : 1 bloquant (précisé)', 'aaa1111');
    expect(listeJson(dir).prior_reviews).toBeUndefined();
  });

  it('une revue en retard (en attente, appliquée après une plus récente) ne double rien et n\'en perd aucune', () => {
    const { dir, f } = plan();
    revoir(f, 'non conforme', 'aaa1111');
    revoir(f, 'non conforme', 'bbb2222');
    revoir(f, 'non conforme', 'aaa1111'); // la revue de aaa, mise en attente, appliquée après celle de bbb
    const l = listeJson(dir);
    expect((l.review as { commit: string }).commit).toBe('aaa1111');
    expect(l.prior_reviews).toEqual([{ date: '2026-12-11', verdict: 'non conforme', commit: 'bbb2222' }]);
  });

  it('deux écritures concurrentes : la seconde, chargée avant la première, est refusée — aucune revue perdue en silence', () => {
    const { dir, f } = plan();
    revoir(f, 'non conforme', 'aaa1111');
    const a = Plan.load(f), b = Plan.load(f);
    a.recordReview('L1', 'non conforme', '2026-12-11', 'bbb2222'); a.save();
    b.recordReview('L1', 'non conforme', '2026-12-11', 'ccc3333');
    expect(() => b.save()).toThrow();
    expect(listeJson(dir).prior_reviews).toEqual([{ date: '2026-12-11', verdict: 'non conforme', commit: 'aaa1111' }]);
  });

  it('revue UX : deux verdicts différents le même jour sont deux revues, le même texte réécrit la même', () => {
    const { dir, f } = plan();
    const ux = (v: string) => { const p = Plan.load(f); p.recordUx('L1', v, '2026-12-11'); p.save(); };
    ux('non conforme : contraste');
    ux('non conforme : contraste');
    expect(listeJson(dir).prior_ux).toBeUndefined();
    ux('non conforme : marge');
    expect(listeJson(dir).prior_ux).toEqual([{ date: '2026-12-11', verdict: 'non conforme : contraste' }]);
  });

  it('cleVerdict : commit connu → le commit ; sinon le jour et le texte (deux entrées différentes, deux clés)', () => {
    expect(cleVerdict({ date: '2026-12-11', verdict: 'non conforme', commit: 'abc' })).toBe(cleVerdict({ date: '2026-12-12', verdict: 'non conforme : x', commit: 'abc' }));
    expect(cleVerdict({ date: '2026-12-11', verdict: 'non conforme : a', commit: null })).not.toBe(cleVerdict({ date: '2026-12-11', verdict: 'non conforme : b', commit: null }));
    expect(cleVerdict({ date: '2026-12-11', verdict: 'non conforme', commit: null })).not.toBe(cleVerdict({ date: '2026-12-12', verdict: 'non conforme', commit: null }));
    expect(revuesRemplacees([], { date: 'd', verdict: 'conforme', commit: 'a' }, { date: 'd', verdict: 'non conforme', commit: 'b' })).toEqual([]);
  });
});
