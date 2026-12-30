// L1132 : les revues d'une sous-tâche comptent pour la bascule vers Fable. Vécu le 10-12, `cadence run --lot L1126/t1` : « revues non comptées : lot
// L1126/t1 absent du plan ». raf note une revue sur le lot, jamais sur une sous-tâche (« se note sur un lot, pas une sous-tâche ») : les revues d'une
// sous-tâche sont celles de son lot. Le lot du plan simulé a la forme de L1126 dans .cadence/raf.yaml (tasks t1 à t4, revue conforme au 671f8ece) ; les
// jours et heures des non conformes sont ceux que citent ses notes (10-12, 17 h 01 sur 7767443 et 23 h 42).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { revueDuPlan } from '../src/run/escalade.js';
import { depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const NC1 = { date: '2026-12-10', time: '17:01', verdict: 'non conforme : docs/salle.md:44, exemple faux', commit: '7767443a' };
const NC2 = { date: '2026-12-10', time: '23:42', verdict: 'non conforme : 7 points', commit: '66f6be7d' };
const OK = { date: '2026-12-11', time: '20:39', verdict: 'conforme (revue auto du 11-12 20 h 39)', commit: '671f8ece' };
const TACHES = ['t1', 't2', 't3', 't4'].map((id) => ({ id, title: `Salle ${id}`, status: 'todo' }));
/** Un raf dont `list --json` rend ces lots. */
function raf(...lots: Record<string, unknown>[]): string {
  const f = join(dossierTemp('raf-'), 'raf.mjs');
  writeFileSync(f, `if (process.argv[2] === 'list') console.log(${JSON.stringify(JSON.stringify(lots))});\n`);
  return f;
}
const l1126 = (plus: Record<string, unknown>) => ({ id: 'L1126', status: 'doing', tasks: TACHES, ...plus });
/** La revue automatique du moteur, à côté du dépôt : « / » du lot écrit « _ » (format réel de .cadence/revues/cadence-L1126.md). */
function fichierAuto(repo: string, lot: string, sha: string, date: string, verdict: string): void {
  const f = join(dirname(repo), '.cadence', 'revues', `${basename(repo)}-${lot.replaceAll('/', '_')}.md`);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, `projet: ${basename(repo)}\nlot: ${lot}\nsha: ${sha}\ndate: ${date}\n---\nVERDICT: ${verdict}\n`);
}
const lancer = (repo: string, lot: string, r: string) => {
  const j = io();
  const e = executerRun({ repo, demande: 'x', lot, raf: r, out: j.out, attendre: null, exec: fauxClaude([(cwd) => {
    writeFileSync(join(cwd, 'fait.txt'), `${Math.random()}`); git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'fix(L1126/t1): x');
  }]) });
  return { e: JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat, dit: j.l.join('\n') };
};

describe('L1132 — les revues d une sous-tâche sont celles de son lot', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-11T09:00:00') }); });
  afterEach(() => { vi.useRealTimers(); });

  it('deux revues non conformes du lot : le run de la sous-tâche part en Fable, et la raison nomme le lot qui porte les revues ; 0 « revues non comptées »', () => {
    const { e, dit } = lancer(depot(), 'L1126/t1', raf(l1126({ review: NC2, prior_reviews: [NC1] })));
    expect(dit).not.toContain('revues non comptées');
    expect(dit).toContain('session Fable (2 revues non conformes du lot L1126 (2026-12-10, 2026-12-10))');
    expect(e).toMatchObject({ modele: 'fable', revue: { commit: '66f6be7d' } });
  });

  it('une seule non conforme : Opus, et passe de correction quand un run de la sous-tâche était intégré ; une conforme après deux non conformes : Opus ; aucune : rien à dire', () => {
    const repo = depot(), premier = lancer(repo, 'L1126/t1', raf(l1126({}))).e;
    expect([premier.etat, premier.correction_revue]).toEqual(['integre', undefined]);
    vi.setSystemTime(new Date('2026-12-11T11:00:00'));
    const suivant = lancer(repo, 'L1126/t1', raf(l1126({ review: { ...NC1, date: '2026-12-11', time: '10:00' } }))).e;
    expect([suivant.modele, suivant.correction_revue]).toEqual(['opus', true]);
    const apres = lancer(depot(), 'L1126/t1', raf(l1126({ review: OK, prior_reviews: [NC1, NC2] })));
    expect(apres.e.modele).toBe('opus');
    expect(apres.e.correction_revue).toBeUndefined();
    expect(lancer(depot(), 'L1126/t1', raf(l1126({}))).dit).not.toContain('revues non comptées');
  });

  it('une revue du lot encore en attente compte pour la sous-tâche ; celle d un autre lot, non', () => {
    const repo = depot(), attente = (lot: string) => {
      mkdirSync(join(repo, '.cadence'), { recursive: true });
      writeFileSync(join(repo, '.cadence/plan-en-attente.yaml'), `- { date: "2026-12-10T22:42:00.000Z", argv: [review, ${lot}, "non conforme : 7 points", --vu, 66f6be7d] }\n`);
    };
    attente('L1126');
    const lu = revueDuPlan(repo, 'L1126/t1', raf(l1126({ review: NC1 })));
    expect([lu.revue?.en_attente, lu.precedentes?.length]).toEqual([true, 1]);
    attente('L1127');
    expect(revueDuPlan(repo, 'L1126/t1', raf(l1126({ review: NC1 })))).toEqual({ revue: NC1, lot: 'L1126' });
  });

  it('la revue automatique en fichier compte sous les deux noms, celui de la sous-tâche et celui de son lot ; celle d une autre sous-tâche, non', () => {
    const repo = depot(), r = raf(l1126({}));
    fichierAuto(repo, 'L1126/t3', 'cccc3333', '2026-12-11 07:00', 'non conforme');
    expect(revueDuPlan(repo, 'L1126/t1', r)).toEqual({ lot: 'L1126' });
    fichierAuto(repo, 'L1126/t1', 'aaaa1111', '2026-12-10 17:01', 'non conforme');
    fichierAuto(repo, 'L1126', 'bbbb2222', '2026-12-10 23:42', 'non conforme');
    const lu = revueDuPlan(repo, 'L1126/t1', r);
    expect([lu.precedentes?.map((x) => x.commit), lu.revue?.commit]).toEqual([['aaaa1111'], 'bbbb2222']);
  });

  it('un id de lot qui porte une barre (« Q4/admin-6 ») garde ses revues à lui, sa sous-tâche aussi ; une sous-tâche absente du plan se dit', () => {
    const plan = raf({ id: 'Q4', tasks: [{ id: 'admin-6' }], review: NC1 }, { id: 'Q4/admin-6', review: NC2, tasks: [{ id: 't1' }] }), repo = depot();
    expect(revueDuPlan(repo, 'Q4/admin-6', plan)).toEqual({ revue: NC2 });
    expect(revueDuPlan(repo, 'Q4/admin-6/t1', plan)).toEqual({ revue: NC2, lot: 'Q4/admin-6' });
    expect(revueDuPlan(repo, 'L1126/t9', raf(l1126({ review: NC1 })))).toEqual({ erreur: 'lot L1126/t9 absent du plan' });
  });
});
