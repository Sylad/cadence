import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { applyPending, ECARTEE, PENDING_PLAN, type PendingWrite, playUntilStuck, readPending } from '../src/repo/repo-held.js';
import { gitRepo, tempDir } from './helpers.js';

// L1207 (suite de L1110, second avis Codex) : `raf attente appliquer` écartait une écriture sur un plan en lecture seule (« raf done B62/t1 écarté, il ne
// passera jamais ») puis annonçait « 1 écriture(s) appliquée(s) — chacune commitée » alors que rien n'était joué ni commité. Une écriture écartée
// (lecture seule, sans objet, verdict périmé) n'est plus comptée appliquée : la ligne de fin le dit, « 0 écriture(s) appliquée(s), 1 écartée(s) ».

function raf(dir: string, argv: string[], quand?: string) {
  const out: string[] = [], err: string[] = [];
  // Une heure donnée : le jour se lit sur elle (les verdicts), sans RAF_TODAY.
  const code = run(argv, { cwd: dir, env: quand ? {} : { RAF_TODAY: '2026-12-08' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(quand ?? '2026-12-08T10:30:00Z'), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const commits = (dir: string) => Number(git(dir, 'rev-list', '--count', 'HEAD'));
const pending = (dir: string) => readPending(dir).map((w) => w.argv);
const queue = (dir: string, ...argvs: string[][]) => {
  mkdirSync(join(dir, '.cadence'), { recursive: true });
  writeFileSync(join(dir, PENDING_PLAN), stringify(argvs.map((argv, i) => ({ date: `2026-12-08T10:0${i}:00.000Z`, tenu: 'cadence run B62', argv }))));
};
const fin = (out: string) => out.split('\n').find((l) => l.startsWith('plan en attente : '));

/** Le plan de maritime (lecture seule, tenu par un autre outil), comme L1110. */
function maritime(): string {
  const dir = gitRepo(tempDir());
  for (const d of ['suivi', '.cadence']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'cadence.yaml'), `porte:
  test: "true"
plan:
  path: suivi/taches.yaml
  project: maritime
  since: 2026-09-01
  lots: taches
  fields:
    title: titre
    status: etat
    parent: parent
  statuses:
    todo: prevu
    doing: en_cours
    done: livre
`);
  writeFileSync(join(dir, 'suivi/taches.yaml'), `taches:
- { id: B62, titre: Escales, etat: en_cours }
- { id: B62/t1, titre: Carte, etat: prevu, parent: B62 }
- { id: B62/t2, titre: Horaires, etat: prevu, parent: B62 }
- { id: B62/t3, titre: Ports, etat: livre, parent: B62 }
`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  return dir;
}

/** Un plan de raf : L1 et L2 todo, tout commité. */
function projet(): string {
  const dir = gitRepo(tempDir());
  expect(raf(dir, ['init', '--no-hook']).code).toBe(0);
  for (const t of ['Escales', 'Marées']) expect(raf(dir, ['add', t]).code).toBe(0);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  return dir;
}

describe('L1207 : une écriture écartée n est pas comptée appliquée', () => {
  it('preuve Codex rejouée : --sous-taches B62/t1 sur un plan en lecture seule — 0 appliquée, 1 écartée, rien de commité', () => {
    const dir = maritime();
    const avant = commits(dir), plan = readFileSync(join(dir, 'suivi/taches.yaml'), 'utf8');
    const r = raf(dir, ['attente', 'appliquer', '--sous-taches', 'B62/t1']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^raf done B62\/t1 écarté, il ne passera jamais : plan en lecture seule/m);
    expect(fin(r.out)).toBe('plan en attente : 0 écriture(s) appliquée(s), 1 écartée(s) (retirée(s) sans rien écrire)');
    expect(r.out).not.toMatch(/commitée/);
    expect(commits(dir)).toBe(avant);
    expect(readFileSync(join(dir, 'suivi/taches.yaml'), 'utf8')).toBe(plan);
    expect(existsSync(join(dir, PENDING_PLAN))).toBe(false);
  });

  it('deux écartées (lecture seule, sous-tâche déjà livrée) : le compte suit le nombre, et l attente rejouée ne dit plus rien', () => {
    const dir = maritime();
    queue(dir, ['done', 'B62/t2'], ['done', 'B62/t3']);
    const r = raf(dir, ['attente', 'appliquer', '--sous-taches', 'B62/t1']);
    expect(r.code).toBe(0);
    expect(fin(r.out)).toBe('plan en attente : 0 écriture(s) appliquée(s), 3 écartée(s) (retirée(s) sans rien écrire)');
    expect(pending(dir)).toEqual([]);
    expect(raf(dir, ['attente', 'appliquer']).out).toBe('rien en attente');
  });

  it('une appliquée et une sans objet (le même done mis en attente par deux runs) : 1 appliquée, 1 écartée, un seul commit', () => {
    const dir = projet();
    expect(raf(dir, ['start', 'L1']).code).toBe(0);
    git(dir, 'commit', '-qam', 'plan: start L1');
    queue(dir, ['done', 'L1'], ['done', 'L1']);
    const avant = commits(dir);
    const r = raf(dir, ['attente', 'appliquer']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^raf done L1 sans objet : L1 est déjà done/m);
    expect(fin(r.out)).toBe('plan en attente : 1 écriture(s) appliquée(s), 1 écartée(s) (retirée(s) sans rien écrire) — chacune commitée');
    expect(commits(dir)).toBe(avant + 1);
  });

  it('données périmées : un start dont le lot est clos entre-temps est écarté et compté tel, la note derrière lui appliquée', () => {
    const dir = projet();
    expect(raf(dir, ['start', 'L1']).code).toBe(0);
    expect(raf(dir, ['done', 'L1']).code).toBe(0);
    git(dir, 'commit', '-qam', 'plan: L1 fait');
    queue(dir, ['start', 'L1'], ['note', 'L2', 'après']);
    const r = raf(dir, ['attente', 'appliquer']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^raf start L1 écarté : L1 est done/m);
    expect(fin(r.out)).toBe('plan en attente : 1 écriture(s) appliquée(s), 1 écartée(s) (retirée(s) sans rien écrire) — chacune commitée');
  });

  it('une écartée et une restée en échec : 0 appliquée, 1 écartée, 1 restée, code 1 ; l écartée n est plus dans l attente', () => {
    const dir = projet();
    expect(raf(dir, ['start', 'L1']).code).toBe(0);
    git(dir, 'commit', '-qam', 'plan: start L1');
    queue(dir, ['start', 'L1'], ['note', 'L99', 'lot inconnu']);
    const r = raf(dir, ['attente', 'appliquer']);
    expect(r.code).toBe(1);
    expect(fin(r.out)).toMatch(/^plan en attente : 0 écriture\(s\) appliquée\(s\), 1 écartée\(s\) \(retirée\(s\) sans rien écrire\), 1 restée\(s\) en attente \(échec de raf note L99 lot inconnu\)$/);
    expect(pending(dir)).toEqual([['note', 'L99', 'lot inconnu']]);
  });

  it('un verdict périmé (tapé avant la revue courante, appliqué en retard) est écarté sans commit ; tapé après, il est appliqué et commité', () => {
    const dir = projet();
    expect(raf(dir, ['ux', 'L1', 'conforme'], '2026-12-11T10:00:00').code).toBe(0);
    expect(raf(dir, ['ux', 'L1', 'non conforme : bouton coupé'], '2026-12-11T10:05:00').code).toBe(0);
    git(dir, 'commit', '-qam', 'plan: revues');
    const attente = (heure: string) => writeFileSync(join(dir, PENDING_PLAN),
      stringify([{ tenu: 'cadence run x', date: new Date(`2026-12-11T${heure}:00`).toISOString(), argv: ['ux', 'L1', 'conforme'] }]));
    attente('10:00');
    const avant = commits(dir);
    const r = raf(dir, ['attente', 'appliquer'], '2026-12-11T11:00:00');
    expect(r.out).toContain('raf ux L1 conforme écarté : verdict périmé');
    expect(fin(r.out)).toBe('plan en attente : 0 écriture(s) appliquée(s), 1 écartée(s) (retirée(s) sans rien écrire)');
    expect(commits(dir)).toBe(avant);
    attente('10:10');
    const ok = raf(dir, ['attente', 'appliquer'], '2026-12-11T11:01:00');
    expect(fin(ok.out)).toBe('plan en attente : 1 écriture(s) appliquée(s) — chacune commitée');
    expect(commits(dir)).toBe(avant + 1);
  });

  it('sans écartée, la ligne ne change pas (aucun « écartée(s) »)', () => {
    const dir = projet();
    queue(dir, ['note', 'L1', 'a'], ['note', 'L2', 'b']);
    const r = raf(dir, ['attente', 'appliquer']);
    expect(fin(r.out)).toBe('plan en attente : 2 écriture(s) appliquée(s) — chacune commitée');
  });
});

describe('L1207 : applyPending et playUntilStuck comptent les écartées à part', () => {
  const w = (...argv: string[]): PendingWrite => ({ date: '', tenu: 't', argv });

  it('une écartée n est ni jouée deux fois, ni gardée, ni comptée dans done ; elle compte comme un progrès de la passe', () => {
    const vus: string[] = [];
    let b = 0;
    // b échoue à la première passe, passe à la seconde : la première passe ne fait passer qu'une écartée, ce qui suffit à rejouer b.
    const r = playUntilStuck([w('b'), w('x')], (a) => {
      vus.push(a[0]!);
      if (a[0] === 'x') return ECARTEE;
      return b++ === 0 ? { echec: 'pas encore' } : 0;
    });
    expect(vus).toEqual(['b', 'x', 'b']);
    expect(r.done).toBe(1);
    expect(r.ecartees).toBe(1);
    expect(r.queue).toEqual([]);
  });

  it('applyPending : seulement des écartées, pas « rien en attente » ; ni écartée ni jouée, « rien en attente (déjà appliqué) »', () => {
    const dir = gitRepo(tempDir());
    queue(dir, ['a'], ['b']);
    const out: string[] = [];
    expect(applyPending(dir, () => ECARTEE, (l) => out.push(l), { doneNote: () => 'chacune commitée' })).toBe(0);
    expect(out).toEqual(['plan en attente : 0 écriture(s) appliquée(s), 2 écartée(s) (retirée(s) sans rien écrire)']);
    expect(existsSync(join(dir, PENDING_PLAN))).toBe(false);
    const vide: string[] = [];
    expect(applyPending(dir, () => 0, (l) => vide.push(l))).toBe(0);
    expect(vide).toEqual(['rien en attente (déjà appliqué)']);
  });
});
