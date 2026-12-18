// L1140, revue r2 (revue auto 087e4202, second avis Codex) côté plan : l'historique garde les conformes remplacées (une conforme rejouée après une
// coupure s'y reconnaît), deux revues auto aux shas voisins sont deux revues, raf écrit l'heure du verdict, et un verdict périmé resté dans le plan
// en attente en est retiré à l'application (cadence run le relisait comme la dernière revue du lot).
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { asVerdict } from '../src/plan/plan-read.js';
import { chaine, nonConforme } from '../scripts/revue-cle.mjs';
import { PLAN_EN_ATTENTE } from '../scripts/arbre-non-commite.mjs';
import { gitRepo, tempDir } from './helpers.js';

type V = { date: string; time?: string; verdict: string; commit: string };
/** L1231 : l'instant absolu (UTC) écrit à côté de `time`, pour une heure locale. */
const iso = (local: string): string => new Date(local).toISOString();

/** raf joué dans `dir` à l'instant local `quand` ; RAF_TODAY seulement s'il est donné. */
function raf(dir: string, quand: string, argv: string[], today?: string) {
  const out: string[] = [], err: string[] = [];
  let code: number;
  try {
    code = run(argv, { cwd: dir, env: today ? { RAF_TODAY: today } : {}, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(quand) }) as number;
  } catch (e) {
    return { code: -1, out: out.join('\n'), err: `${err.join('\n')}${(e as Error).message}` };
  }
  return { code, out: out.join('\n'), err: err.join('\n') };
}
function projet() {
  const dir = gitRepo(tempDir()), f = join(dir, '.cadence/raf.yaml');
  expect(raf(dir, '2026-12-11T08:00:00', ['init', '--no-hook']).code).toBe(0);
  expect(raf(dir, '2026-12-11T08:00:00', ['add', 'Premier']).code).toBe(0);
  return { dir, f };
}
const revoir = (f: string, verdict: string, commit: string) => { const p = Plan.load(f); p.recordReview('L1', verdict, '2026-12-11', commit); p.save(); };
const lot = (dir: string) => {
  const r = raf(dir, '2026-12-11T20:00:00', ['list', '--json']);
  return (JSON.parse(r.out) as { id: string; review?: V; ux?: V; prior_reviews?: V[]; prior_ux?: V[] }[]).find((l) => l.id === 'L1')!;
};
/** Les non conformes que compte cadence run : écrites depuis la dernière conforme, la revue courante comprise. */
const comptees = (l: { review?: V; prior_reviews?: V[] }) => {
  const toutes = [...(l.prior_reviews ?? []), l.review!];
  return [...chaine(toutes).precedentes, ...(nonConforme(l.review!.verdict) ? [l.review!] : [])].map((v) => v.commit);
};
const attente = (dir: string, ...w: { date: string; argv: string[] }[]) => writeFileSync(join(dir, PLAN_EN_ATTENTE), stringify(w.map((x) => ({ tenu: 'cadence run x', ...x }))));

describe('L1140 r2 — Codex : une conforme rejouée après des revues plus récentes est périmée', () => {
  it('conforme A enregistrée, deux non conformes B et C, puis A rejouée (connexion coupée avant sa confirmation) : refusée, C reste la revue, B et C comptent', () => {
    const { dir, f } = projet();
    revoir(f, 'conforme', 'aaa1111');
    revoir(f, 'non conforme : b', 'bbb2222');
    revoir(f, 'non conforme : c', 'ccc3333');
    expect(() => revoir(f, 'conforme', 'aaa1111')).toThrow(/verdict périmé : la revue de L1 sur aaa1111 a déjà été remplacée par celle du 2026-12-11 sur ccc3333/);
    const l = lot(dir);
    expect(l.review?.commit).toBe('ccc3333');
    expect(l.prior_reviews?.map((v) => v.commit)).toEqual(['aaa1111', 'bbb2222']);
    expect(comptees(l)).toEqual(['bbb2222', 'ccc3333']);
  });

  it('même après une conforme D plus récente, la conforme d\'une revue d\'avant (B, non conforme en son temps) rejouée après une non conforme E est refusée', () => {
    const { dir, f } = projet();
    revoir(f, 'non conforme : b', 'bbb2222');
    revoir(f, 'conforme', 'ddd4444');
    revoir(f, 'non conforme : e', 'eee5555');
    expect(() => revoir(f, 'conforme', 'bbb2222')).toThrow(/verdict périmé/);
    expect(() => revoir(f, 'conforme', 'ddd4444')).toThrow(/verdict périmé/);
    expect(comptees(lot(dir))).toEqual(['eee5555']);
  });

  it('l\'autre sens : la conforme A rejouée tant qu\'elle est la revue courante est réécrite sans rien ajouter ; une conforme sur un commit neuf passe', () => {
    const { dir, f } = projet();
    revoir(f, 'conforme', 'aaa1111');
    revoir(f, 'conforme', 'aaa1111');
    expect(lot(dir).prior_reviews).toBeUndefined();
    revoir(f, 'non conforme : b', 'bbb2222');
    revoir(f, 'conforme après correction', 'ccc3333');
    expect(lot(dir).prior_reviews?.map((v) => v.commit)).toEqual(['aaa1111', 'bbb2222']);
    expect(comptees(lot(dir))).toEqual([]);
  });

  it('une non conforme en retard sur le commit d\'une conforme remplacée ne retire pas cette conforme : ce qui la précède reste effacé du compte', () => {
    const { dir, f } = projet();
    revoir(f, 'non conforme : x', 'xxx0000');
    revoir(f, 'conforme', 'aaa1111');
    revoir(f, 'non conforme : b', 'bbb2222');
    revoir(f, 'non conforme : relu', 'aaa1111');
    expect(lot(dir).prior_reviews?.map((v) => [v.commit, v.verdict])).toEqual([['xxx0000', 'non conforme : x'], ['aaa1111', 'conforme'], ['bbb2222', 'non conforme : b']]);
    expect(comptees(lot(dir))).toEqual(['bbb2222', 'aaa1111']);
  });
});

describe('L1140 r2 — Codex : deux revues auto aux shas voisins sont deux revues au plan', () => {
  it('revue auto abcdef01 puis abcdef02, reportées sur le même commit : deux revues ; la même citée court puis long, une', () => {
    const { dir, f } = projet();
    revoir(f, 'non conforme : revue auto abcdef01, reporté sur main', '9999fff');
    revoir(f, 'non conforme : revue auto abcdef02, reporté sur main', '9999fff');
    expect(lot(dir).prior_reviews).toHaveLength(1);
    revoir(f, 'non conforme : revue auto abcdef0, précisé', '9999fff'); // 7 caractères : début de abcdef02, la revue courante
    expect(lot(dir).prior_reviews).toHaveLength(1);
    expect(lot(dir).review?.verdict).toBe('non conforme : revue auto abcdef0, précisé');
  });
});

describe('L1140 r2 — raf écrit l\'heure du verdict', () => {
  it('raf review et raf ux : `time: "HH:MM"` puis `instant` (L1231) en fin d\'entrée, entre guillemets, relue par raf list --json ; l\'entrée remplacée garde la sienne', () => {
    const { dir, f } = projet();
    expect(raf(dir, '2026-12-11T09:05:00', ['review', 'L1', 'non conforme : a']).code).toBe(0);
    expect(readFileSync(f, 'utf8')).toContain(`review: { date: 2026-12-11, verdict: "non conforme : a", commit: null, time: "09:05", instant: "${iso('2026-12-11T09:05:00')}" }`);
    expect(raf(dir, '2026-12-11T15:02:59', ['review', 'L1', 'non conforme : b']).code).toBe(0);
    expect(raf(dir, '2026-12-11T15:03:00', ['ux', 'L1', 'non conforme']).code).toBe(0);
    const l = lot(dir);
    expect(l.review).toEqual({ date: '2026-12-11', verdict: 'non conforme : b', commit: null, time: '15:02', instant: iso('2026-12-11T15:02:59') });
    expect(l.prior_reviews).toEqual([{ date: '2026-12-11', verdict: 'non conforme : a', commit: null, time: '09:05', instant: iso('2026-12-11T09:05:00') }]);
    expect(l.ux).toEqual({ date: '2026-12-11', verdict: 'non conforme', time: '15:03', instant: iso('2026-12-11T15:03:00') });
    expect(readFileSync(f, 'utf8')).toContain(`- { date: 2026-12-11, verdict: "non conforme : a", commit: null, time: "09:05", instant: "${iso('2026-12-11T09:05:00')}" }`);
  });

  it('pas d\'heure quand le jour du verdict n\'est pas celui de l\'horloge (RAF_TODAY), ni par l\'API du plan ; une heure mal formée au plan n\'est pas lue', () => {
    const { dir, f } = projet();
    expect(raf(dir, '2026-12-11T09:05:00', ['review', 'L1', 'non conforme : a'], '2026-12-12').code).toBe(0);
    expect(lot(dir).review).toEqual({ date: '2026-12-12', verdict: 'non conforme : a', commit: null });
    expect(raf(dir, '2026-12-13T09:05:00', ['review', 'L1', 'non conforme : b'], '2026-12-12').code).toBe(0);
    expect(lot(dir).review).toEqual({ date: '2026-12-12', verdict: 'non conforme : b', commit: null });
    revoir(f, 'non conforme : c', 'ccc3333');
    expect(lot(dir).review).toEqual({ date: '2026-12-11', verdict: 'non conforme : c', commit: 'ccc3333' });
    expect(asVerdict({ date: '2026-12-11', verdict: 'x', time: '9h05' })).toEqual({ date: '2026-12-11', verdict: 'x' });
    expect(asVerdict({ date: '2026-12-11', verdict: 'x', time: 905 })).toEqual({ date: '2026-12-11', verdict: 'x' });
    expect(asVerdict({ date: '2026-12-11', verdict: 'x', time: '09:05' })).toEqual({ date: '2026-12-11', verdict: 'x', time: '09:05' });
  });
});

describe('L1140 r2 — majeur 4 : raf attente appliquer', () => {
  it('une conforme périmée restée en attente est écartée avec sa raison et retirée de l\'attente ; l\'écriture suivante passe, le plan garde ses revues', () => {
    const { dir, f } = projet();
    revoir(f, 'non conforme : a', 'aaa1111');
    revoir(f, 'non conforme : b', 'bbb2222');
    mkdirSync(join(dir, '.cadence'), { recursive: true });
    attente(dir, { date: new Date('2026-12-11T16:00:00').toISOString(), argv: ['review', 'L1', 'conforme', '--vu', 'aaa1111'] },
      { date: new Date('2026-12-11T16:01:00').toISOString(), argv: ['note', 'L1', 'vu'] });
    const r = raf(dir, '2026-12-11T17:00:00', ['attente', 'appliquer']);
    expect(r.out).toContain('raf review L1 conforme --vu aaa1111 écarté : verdict périmé : la revue de L1 sur aaa1111 a déjà été remplacée par celle du 2026-12-11 sur bbb2222');
    expect(r.out).toContain('retiré du plan en attente');
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, PLAN_EN_ATTENTE))).toBe(false);
    expect(readFileSync(f, 'utf8')).toContain('vu');
    expect(comptees(lot(dir))).toEqual(['aaa1111', 'bbb2222']);
  });

  it('l\'autre sens : un autre refus (lot inconnu) reste en attente, en échec, comme avant', () => {
    const { dir } = projet();
    attente(dir, { date: new Date('2026-12-11T16:00:00').toISOString(), argv: ['review', 'L99', 'conforme', '--vu', 'aaa1111'] });
    const r = raf(dir, '2026-12-11T17:00:00', ['attente', 'appliquer']);
    expect(r.code).toBe(1);
    expect(r.out).not.toContain('écarté');
    expect(readFileSync(join(dir, PLAN_EN_ATTENTE), 'utf8')).toContain('L99');
  });

  it('un verdict appliqué garde l\'heure où il a été tapé, pas celle de l\'application ; tapé la veille, 00:00 au jour de l\'application', () => {
    const { dir } = projet();
    attente(dir, { date: new Date('2026-12-11T15:00:00').toISOString(), argv: ['review', 'L1', 'non conforme : a', '--vu', 'aaa1111'] });
    expect(raf(dir, '2026-12-11T17:30:00', ['attente', 'appliquer']).code).toBe(0);
    expect(lot(dir).review).toEqual({ date: '2026-12-11', verdict: 'non conforme : a', commit: 'aaa1111', time: '15:00', instant: iso('2026-12-11T15:00:00') });
    attente(dir, { date: new Date('2026-12-10T23:50:00').toISOString(), argv: ['ux', 'L1', 'non conforme'] });
    expect(raf(dir, '2026-12-11T17:31:00', ['attente', 'appliquer']).code).toBe(0);
    expect(lot(dir).ux).toEqual({ date: '2026-12-11', verdict: 'non conforme', time: '00:00', instant: iso('2026-12-10T23:50:00') });
    // hors de l'application, l'heure redevient celle de l'horloge
    expect(raf(dir, '2026-12-11T18:45:00', ['review', 'L1', 'non conforme : b']).code).toBe(0);
    expect(lot(dir).review?.time).toBe('18:45');
  });
});
