// L1140, revue r3 (revue auto 24549821) côté plan : une revue sans commit (raf ux, lot sans commit) a pour clé son jour et son texte ; depuis r2
// l'historique garde les conformes remplacées, et « conforme » redit le même jour après une non conforme était refusé comme périmé. Il ne l'est que
// s'il a été tapé AVANT la revue courante (son heure) : appliqué en retard depuis l'attente.
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { poser } from '../scripts/revue-cle.mjs';
import { sequence } from '../scripts/revue-auto.mjs';
import { PLAN_EN_ATTENTE } from '../scripts/arbre-non-commite.mjs';
import { gitRepo, tempDir } from './helpers.js';

type V = { date: string; time?: string; instant?: string; verdict: string; commit?: string | null };
function raf(dir: string, quand: string, argv: string[]) {
  const out: string[] = [], err: string[] = [];
  let code: number;
  try {
    code = run(argv, { cwd: dir, env: {}, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(quand) }) as number;
  } catch (e) {
    return { code: -1, out: out.join('\n'), err: `${err.join('\n')}${(e as Error).message}` };
  }
  return { code, out: out.join('\n'), err: err.join('\n') };
}
function projet() {
  const dir = gitRepo(tempDir());
  expect(raf(dir, '2026-12-11T08:00:00', ['init', '--no-hook']).code).toBe(0);
  expect(raf(dir, '2026-12-11T08:00:00', ['add', 'Premier']).code).toBe(0);
  return dir;
}
const lot = (dir: string) => {
  const r = raf(dir, '2026-12-11T20:00:00', ['list', '--json']);
  return (JSON.parse(r.out) as { id: string; review?: V; ux?: V; prior_reviews?: V[]; prior_ux?: V[] }[]).find((l) => l.id === 'L1')!;
};
const J = '2026-12-11';
const ux = (verdict: string, time?: string, date = J): V => ({ date, verdict, ...(time ? { time } : {}) });
/** L1231 : ce que raf écrit — l'heure et, à côté, l'instant absolu (UTC) où le verdict a été tapé. */
const ecrit = (verdict: string, time: string): V => ({ ...ux(verdict, time), instant: new Date(`${J}T${time}:00`).toISOString() });
/** Chaque verdict posé à la suite, comme le plan : « posé » ou « périmé ». */
function suite(...vs: V[]): { dits: string[]; avant: V[]; courante?: V } {
  let avant: V[] = [], courante: V | undefined;
  const dits = vs.map((v) => {
    const r = poser(avant, courante, v);
    ({ avant, courante } = r);
    return r.perime ? 'périmé' : 'posé';
  });
  return { dits, avant, courante };
}

describe('L1140 r3 — majeur : une revue sans commit redite « conforme » le même jour après une non conforme n\'est pas périmée', () => {
  it('raf ux conforme / non conforme / conforme, le même jour : posé, posé, posé ; la dernière conforme est la revue UX, les deux autres à prior_ux', () => {
    const dir = projet();
    expect(raf(dir, '2026-12-11T10:00:00', ['ux', 'L1', 'conforme']).code).toBe(0);
    expect(raf(dir, '2026-12-11T10:05:00', ['ux', 'L1', 'non conforme : bouton coupé']).code).toBe(0);
    const r = raf(dir, '2026-12-11T10:10:00', ['ux', 'L1', 'conforme']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    const l = lot(dir);
    expect(l.ux).toEqual(ecrit('conforme', '10:10'));
    expect(l.prior_ux).toEqual([ecrit('conforme', '10:00'), ecrit('non conforme : bouton coupé', '10:05')]);
  });

  it('même scénario sur un lot sans commit (raf review, commit: null)', () => {
    const dir = projet();
    expect(raf(dir, '2026-12-11T10:00:00', ['review', 'L1', 'conforme']).code).toBe(0);
    expect(raf(dir, '2026-12-11T10:05:00', ['review', 'L1', 'non conforme : x']).code).toBe(0);
    expect(raf(dir, '2026-12-11T10:10:00', ['review', 'L1', 'conforme']).code).toBe(0);
    expect(lot(dir).review).toEqual({ ...ecrit('conforme', '10:10'), commit: null });
  });

  it('la règle (poser) : posé, posé, posé avec des heures qui se suivent, sans heure (API du plan, RAF_TODAY), et à la même minute', () => {
    expect(suite(ux('conforme', '10:00'), ux('non conforme : bouton coupé', '10:05'), ux('conforme', '10:10')).dits).toEqual(['posé', 'posé', 'posé']);
    const sans = suite(ux('conforme'), ux('non conforme : bouton coupé'), ux('conforme'));
    expect(sans.dits).toEqual(['posé', 'posé', 'posé']);
    expect(sans.avant.map((v) => v.verdict)).toEqual(['conforme', 'non conforme : bouton coupé']);
    expect(suite(ux('conforme', '10:00'), ux('non conforme : bouton coupé', '10:00'), ux('conforme', '10:00')).dits).toEqual(['posé', 'posé', 'posé']);
    // une heure d'un seul côté ne prouve rien
    expect(suite(ux('conforme', '10:00'), ux('non conforme : bouton coupé'), ux('conforme', '09:00')).dits.at(-1)).toBe('posé');
    expect(suite(ux('conforme'), ux('non conforme : bouton coupé', '10:05'), ux('conforme')).dits.at(-1)).toBe('posé');
  });

  it('l\'autre sens : la conforme de 10 h rejouée après la non conforme de 10 h 05 (tapée avant elle) reste périmée ; d\'une minute plus tard, elle passe', () => {
    const debut = [ux('conforme', '10:00'), ux('non conforme : bouton coupé', '10:05')];
    const rejouee = suite(...debut, ux('conforme', '10:00'));
    expect(rejouee.dits).toEqual(['posé', 'posé', 'périmé']);
    expect(rejouee.courante?.verdict).toBe('non conforme : bouton coupé');
    expect(suite(...debut, ux('conforme', '10:04')).dits.at(-1)).toBe('périmé');
    expect(suite(...debut, ux('conforme', '10:05')).dits.at(-1)).toBe('posé');
    expect(suite(...debut, ux('conforme', '10:06')).dits.at(-1)).toBe('posé');
    // d'un jour à l'autre, le jour suffit (sans heure) : la conforme du 11 rejouée après la non conforme du 12 est périmée, pas celle du 12 après le 11
    expect(suite(ux('conforme'), ux('non conforme : x', undefined, '2026-12-12'), ux('conforme')).dits.at(-1)).toBe('périmé');
    expect(suite(ux('conforme', undefined, '2026-12-12'), ux('non conforme : x'), ux('conforme', undefined, '2026-12-12')).dits.at(-1)).toBe('posé');
  });

  it('une conforme sans commit jamais vue (texte neuf) passe même tapée avant la courante ; avec un commit, la règle r2 ne change pas (périmée sans regarder l\'heure)', () => {
    expect(suite(ux('conforme', '10:00'), ux('non conforme : x', '10:05'), ux('conforme après correction', '10:01')).dits.at(-1)).toBe('posé');
    const c = (verdict: string, commit: string, time: string): V => ({ date: J, verdict, commit, time });
    expect(suite(c('conforme', 'aaa1111', '10:00'), c('non conforme : b', 'bbb2222', '10:05'), c('conforme', 'aaa1111', '10:10')).dits).toEqual(['posé', 'posé', 'périmé']);
    const auto = (verdict: string, time: string): V => ({ date: J, verdict, time });
    expect(suite(auto('conforme (revue auto abcdef01)', '10:00'), auto('non conforme : b', '10:05'), auto('conforme : revue auto abcdef01', '10:10')).dits.at(-1)).toBe('périmé');
  });

  it('raf attente appliquer : la conforme UX tapée à 10 h et restée en attente est écartée après la non conforme de 10 h 05 ; tapée à 10 h 10, elle est appliquée', () => {
    const dir = projet(), attente = (heure: string) => {
      mkdirSync(join(dir, '.cadence'), { recursive: true });
      writeFileSync(join(dir, PLAN_EN_ATTENTE), stringify([{ tenu: 'cadence run x', date: new Date(`2026-12-11T${heure}:00`).toISOString(), argv: ['ux', 'L1', 'conforme'] }]));
    };
    expect(raf(dir, '2026-12-11T10:00:00', ['ux', 'L1', 'conforme']).code).toBe(0);
    expect(raf(dir, '2026-12-11T10:05:00', ['ux', 'L1', 'non conforme : bouton coupé']).code).toBe(0);
    attente('10:00');
    const r = raf(dir, '2026-12-11T11:00:00', ['attente', 'appliquer']);
    expect(r.out).toContain('raf ux L1 conforme écarté : verdict périmé');
    expect(lot(dir).ux?.verdict).toBe('non conforme : bouton coupé');
    attente('10:10');
    expect(raf(dir, '2026-12-11T11:01:00', ['attente', 'appliquer']).code).toBe(0);
    expect(existsSync(join(dir, PLAN_EN_ATTENTE))).toBe(false);
    expect(lot(dir).ux).toEqual(ecrit('conforme', '10:10'));
    expect(lot(dir).prior_ux?.map((v) => v.verdict)).toEqual(['conforme', 'non conforme : bouton coupé']);
  });

  it('l\'escalade (sequence) voit la dernière conforme et ne compte plus la non conforme ; la conforme rejouée en retard ne remet rien à zéro', () => {
    const plan = [ux('conforme', '10:00'), ux('non conforme : bouton coupé', '10:05')];
    const neuve = sequence(plan, [ux('conforme', '10:10')]);
    expect(neuve.derniere).toEqual(ux('conforme', '10:10'));
    expect(neuve.precedentes).toEqual([]);
    expect(sequence([...plan, ux('conforme', '10:10')]).derniere?.time).toBe('10:10');
    const rejouee = sequence(plan, [ux('conforme', '10:00')]);
    expect(rejouee.derniere?.verdict).toBe('non conforme : bouton coupé');
  });
});
