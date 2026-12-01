import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan.js';
import { applyPending, holdRepo, PENDING_PLAN, readPending } from '../src/repo-held.js';
import { executerRun } from '../v2/src/run/run.js';
import { sousTachesTraitees } from '../scripts/attente-fin-run.mjs';
import type { Executeur } from '../v2/src/bench/bras.js';
import { gitRepo, tempDir, testPackage } from './helpers.js';

// L982 : vécu 01-12 10 h 30, le run L608 rend main, « raf done L972 » mis en attente échoue (sous-tâche L972/t1 encore ouverte, alors que le run de
// correction l'avait faite) ; les 4 écritures suivantes restent en attente, la fin du run ne le dit pas. Une écriture qui échoue ne bloque plus les
// suivantes, l'échec est dit à la fin du run avec la commande qui le règle, et un run de correction qui traite une sous-tâche la clôt.

const RAF_JS = () => join(testPackage(), 'bin/raf.js');

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-01' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-01T10:30:00Z'), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const lot = (dir: string, id: string) => Plan.load(join(dir, '.cadence/raf.yaml')).lot(id);
const sortie = (s: string) => JSON.stringify({ session_id: s, total_cost_usd: 0, result: '=== FINI ===\nfait', subtype: 'success' });

/** L1 doing avec sa sous-tâche L1/t1 ouverte (l'écart d'une revue) et un commit de travail, L2 todo ; tout commité, porte verte. */
function project(): string {
  const dir = gitRepo(tempDir());
  raf(dir, 'init', '--no-hook');
  for (const t of ['Lot du run', 'Autre lot']) raf(dir, 'add', t);
  raf(dir, 'start', 'L1');
  expect(raf(dir, 'add', 'écart de la revue', '--parent', 'L1').code).toBe(0);
  writeFileSync(join(dir, 'cadence.yaml'), 'porte:\n  test: "true"\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat(L1): travail');
  return dir;
}

/** L'attente du vécu : le done du lead, refusé tant que L1/t1 est ouverte, puis trois écritures qui n'en dépendent pas. */
function attenteDuVecu(dir: string): void {
  writeFileSync(join(dir, PENDING_PLAN), stringify([
    { date: '2026-12-01T10:00:00.000Z', tenu: 'cadence run L608', argv: ['done', 'L1'] },
    { date: '2026-12-01T10:01:00.000Z', tenu: 'cadence run L608', argv: ['note', 'L2', 'après le done'] },
    { date: '2026-12-01T10:02:00.000Z', tenu: 'cadence run L608', argv: ['add', 'Friction du push'] },
  ]));
}

describe('L982 : une écriture en attente qui échoue ne retient plus les suivantes', () => {
  it('raf attente appliquer joue les suivantes, garde l échouée et dit son erreur avec la commande qui la règle', () => {
    const dir = project();
    attenteDuVecu(dir);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/plan en attente : 2 écriture\(s\) appliquée\(s\), 1 restée\(s\) en attente \(échec de raf done L1\)/);
    expect(r.out).toMatch(/^ {2}raf done L1 : sous-tâches encore ouvertes : L1\/t1 — chacune faite : raf done L1\/t1/m);
    expect(r.out).toMatch(/à régler, puis raf attente appliquer/);
    expect(readPending(dir).map((w) => w.argv)).toEqual([['done', 'L1']]);
    expect(lot(dir, 'L2').notes?.map((n) => n.text)).toContain('après le done');
    expect(lot(dir, 'L3').title).toBe('Friction du push');
    // Réglée, l'écriture restée passe (raf done L1/t1 rejoue d'abord l'attente, où done L1 échoue encore ; raf attente appliquer ensuite).
    expect(raf(dir, 'done', 'L1/t1').code).toBe(0);
    expect(raf(dir, 'attente', 'appliquer').code).toBe(0);
    expect(lot(dir, 'L1').status).toBe('done');
    expect(readPending(dir)).toEqual([]);
  });

  it('une écriture qui dépend d une suivante passe à la passe d après', () => {
    const dir = project();
    writeFileSync(join(dir, PENDING_PLAN), stringify([
      { date: '2026-12-01T10:00:00.000Z', tenu: 'porte', argv: ['done', 'L1'] },
      { date: '2026-12-01T10:01:00.000Z', tenu: 'porte', argv: ['done', 'L1/t1'] },
    ]));
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/plan en attente : 2 écriture\(s\) appliquée\(s\) — chacune commitée/);
    expect(lot(dir, 'L1').status).toBe('done');
    expect(readPending(dir)).toEqual([]);
  });

  it('applyPending : un échec sans texte se dit par son code, et un commit refusé arrête toujours le jeu', () => {
    const dir = gitRepo(tempDir());
    mkdirSync(join(dir, '.cadence'), { recursive: true });
    const out: string[] = [];
    writeFileSync(join(dir, PENDING_PLAN), stringify(['a', 'b', 'c', 'd'].map((k) => ({ date: '2026-12-01T10:00:00.000Z', tenu: 'porte', argv: [k] }))));
    const joue: string[] = [];
    const code = applyPending(dir, ([k]) => (joue.push(k!), k === 'a' ? 3 : k === 'b' ? 'commit refusé' : 0), (l) => out.push(l));
    expect(code).toBe(1);
    expect(joue).toEqual(['a', 'b']);
    expect(readPending(dir).map((w) => w.argv[0])).toEqual(['a', 'c', 'd']);
    expect(out.join('\n')).toMatch(/1 écriture\(s\) appliquée\(s\), 3 restée\(s\) en attente \(commit refusé ; échec de raf a\)/);
    expect(out.join('\n')).toMatch(/^ {2}raf a : code 3$/m);
  });

  it('--sous-taches n appartient qu à raf attente appliquer', () => {
    const dir = project();
    expect(raf(dir, 'done', 'L1', '--sous-taches', 'L1/t1').err).toMatch(/--sous-taches est réservé à raf attente appliquer/);
    expect(raf(dir, 'attente', 'appliquer', '--sous-taches', 'L1').err).toMatch(/--sous-taches attend <lot>\/<tâche>/);
  });

  it('raf attente appliquer --sous-taches clôt les sous-tâches avant l attente ; une déjà close est écartée sans rester en attente', () => {
    const dir = project();
    attenteDuVecu(dir);
    const r = raf(dir, 'attente', 'appliquer', '--sous-taches', 'L1/t1');
    expect(r.code, r.out).toBe(0);
    expect(lot(dir, 'L1').status).toBe('done');
    expect(lot(dir, 'L1').tasks[0]!.status).toBe('done');
    expect(readPending(dir)).toEqual([]);
    const encore = raf(dir, 'attente', 'appliquer', '--sous-taches', 'L1/t1');
    expect(encore.out).toMatch(/raf done L1\/t1 sans objet : la sous-tâche est déjà done/);
    expect(readPending(dir)).toEqual([]);
  });

  it('dépôt encore tenu : les sous-tâches vont dans l attente du programme qui le tient, au lieu d être perdues avec le refus', () => {
    const dir = project();
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    try {
      const r = raf(dir, 'attente', 'appliquer', '--sous-taches', 'L1/t1');
      expect(r.code).toBe(2);
      expect(r.out).toMatch(/mis en attente : raf done L1\/t1/);
      expect(r.err).toMatch(/attente appliquer refusé/);
    } finally {
      unhold();
    }
    expect(readPending(dir).map((w) => w.argv)).toEqual([['done', 'L1/t1']]);
  });
});

describe('L982 : la fin du run', () => {
  const execPour = (dir: string): Executeur => (_args, o) => {
    writeFileSync(join(o.cwd, 'fait.txt'), 'ok');
    spawnSync('git', ['add', 'fait.txt'], { cwd: o.cwd });
    spawnSync('git', ['commit', '-qm', 'fix(L1): écart de la revue corrigé'], { cwd: o.cwd });
    // Pendant le run, le lead a mis son done (et la suite) en attente : un autre programme tenait main (vécu : le run L608).
    attenteDuVecu(dir);
    return { stdout: sortie('s1'), code: 0 };
  };
  const lancer = (dir: string, demande: string) => {
    const lignes: string[] = [];
    const e = executerRun({ repo: dir, demande, lot: 'L1', exec: execPour(dir), out: (l) => lignes.push(l), raf: RAF_JS(), attendre: null });
    return { e, lignes };
  };

  it('un run qui traite la sous-tâche (citée par la demande) la clôt en s intégrant : le done du lead passe, plus rien en attente', () => {
    const dir = project();
    const { e, lignes } = lancer(dir, 'Corrige L1/t1, l écart de la revue');
    expect(e.etat, lignes.join('\n')).toBe('integre');
    expect(e.sous_taches).toEqual(['L1/t1']);
    expect(lignes.join('\n')).toMatch(/sous-tâche\(s\) traitée\(s\), closes quand le run s'intègre \(L982\) : L1\/t1/);
    expect(lot(dir, 'L1').tasks[0]!.status).toBe('done');
    expect(lot(dir, 'L1').status).toBe('done');
    expect(lot(dir, 'L3').title).toBe('Friction du push');
    expect(existsSync(join(dir, PENDING_PLAN))).toBe(false);
    expect(lignes.join('\n')).not.toMatch(/⚠ plan en attente/);
    expect(git(dir, 'status', '--porcelain', '--', '.cadence')).toBe('');
  });

  it('une écriture restée en attente est dite APRÈS la ligne de fin, avec la commande qui la règle, et par --liste', () => {
    const dir = project();
    const { e, lignes } = lancer(dir, 'Corrige un détail');
    expect(e.etat, lignes.join('\n')).toBe('integre');
    expect(e.sous_taches).toBeUndefined();
    const fin = lignes.findIndex((l) => l.startsWith(`cadence run ${e.id} : integre`));
    const alerte = lignes.findIndex((l) => l.startsWith('⚠ plan en attente'));
    expect(fin).toBeGreaterThanOrEqual(0);
    expect(alerte).toBeGreaterThan(fin);
    const apres = lignes.slice(alerte).join('\n');
    expect(apres).toMatch(/1 restée\(s\) en attente \(échec de raf done L1\)/);
    expect(apres).toMatch(/raf done L1\/t1/);
    expect(apres).toMatch(/raf attente appliquer/);
    expect(e.attente_restee).toMatch(/1 restée\(s\) en attente/);
    expect(JSON.parse(readFileSync(e.fichier, 'utf8')).attente_restee).toBe(e.attente_restee);
    // Les écritures qui suivaient l'échec sont passées.
    expect(lot(dir, 'L3').title).toBe('Friction du push');
    expect(readPending(dir).map((w) => w.argv)).toEqual([['done', 'L1']]);
  });
});

describe('L982 : les sous-tâches qu un run traite', () => {
  const ouvertes = ['L9/t1', 'L9/t2'];
  it('celles que la demande cite, quel que soit le run', () => {
    expect(sousTachesTraitees(ouvertes, 'Corrige L9/t2 (revue r1)', false)).toEqual(['L9/t2']);
    expect(sousTachesTraitees(ouvertes, 'Corrige L9/t2 et L9/t1', true)).toEqual(['L9/t1', 'L9/t2']);
  });
  it('sans citation : toutes pour une correction après revue, aucune sinon', () => {
    expect(sousTachesTraitees(ouvertes, 'Corrige les écarts de la revue', true)).toEqual(ouvertes);
    expect(sousTachesTraitees(ouvertes, 'Travail du lot', false)).toEqual([]);
  });
  it('une citation ne se lit pas dans un autre identifiant', () => {
    expect(sousTachesTraitees(['L9/t1'], 'voir L9/t10 et L19/t1', false)).toEqual([]);
  });
});
