import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { applyPending, holdRepo, PENDING_PLAN, readPending } from '../src/repo/repo-held.js';
import { executerRun } from '../v2/src/run/run.js';
import { sousTachesCitees } from '../scripts/attente-fin-run.mjs';
import { cmdRun } from '../v2/src/run/cli.js';
import { retainedByFailedNew } from '../src/cli/demande-commands.js';
import type { Executeur } from '../v2/src/session/claude.js';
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
  const briefs: string[] = [];
  const execPour = (dir: string, message: string): Executeur => (args, o) => {
    briefs.push(args.join('\n'));
    writeFileSync(join(o.cwd, 'fait.txt'), 'ok');
    spawnSync('git', ['add', 'fait.txt'], { cwd: o.cwd });
    spawnSync('git', ['commit', '-qm', message], { cwd: o.cwd });
    // Pendant le run, le lead a mis son done (et la suite) en attente : un autre programme tenait main (vécu : le run L608).
    attenteDuVecu(dir);
    return { stdout: sortie('s1'), code: 0 };
  };
  const lancer = (dir: string, demande: string, message = 'fix(L1): écart de la revue corrigé') => {
    const lignes: string[] = [];
    const e = executerRun({ repo: dir, demande, lot: 'L1', exec: execPour(dir, message), out: (l) => lignes.push(l), raf: RAF_JS(), attendre: null });
    return { e, lignes };
  };

  // L1083 : nommée par la demande ET déclarée par un commit du run (avant : la demande seule suffisait).
  it('un run qui traite la sous-tâche (nommée par la demande, déclarée par son commit) la clôt en s intégrant : le done du lead passe, plus rien en attente', () => {
    const dir = project();
    const { e, lignes } = lancer(dir, 'Corrige L1/t1, l écart de la revue', 'fix(L1): écart de la revue corrigé\n\nSous-taches-faites: L1/t1');
    expect(e.etat, lignes.join('\n')).toBe('integre');
    expect(e.sous_taches).toEqual(['L1/t1']);
    expect(lignes.join('\n')).toMatch(/sous-tâche\(s\) nommée\(s\) par la demande : L1\/t1 — close\(s\) quand le run s'intègre si un de ses commits la déclare faite/);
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
    // Ni nommée par la demande ni déclarée par un commit du run : la sous-tâche reste ouverte (revue L982 r1, M1).
    expect(lot(dir, 'L1').tasks[0]!.status).toBe('todo');
  });

  it('revue L982 r1 (M2) : --liste rappelle l attente restée tant qu elle est là, plus une fois appliquée', async () => {
    const dir = project();
    const { e } = lancer(dir, 'Corrige un détail');
    const liste = async () => {
      const l: string[] = [];
      expect(await cmdRun(['--liste'], { cwd: dir, env: {}, out: (x) => l.push(x), err: () => {}, now: () => new Date() })).toBe(0);
      return l.join('\n');
    };
    expect(await liste()).toContain(`  · plan en attente non appliqué à la fin : ${e.attente_restee} (raf attente)`);
    expect(e.attente_restee).toMatch(/1 restée\(s\) en attente \(échec de raf done L1\)/);
    expect(raf(dir, 'done', 'L1/t1').code).toBe(0);
    expect(raf(dir, 'attente', 'appliquer').code).toBe(0);
    expect(await liste()).not.toContain('plan en attente non appliqué');
  });

  // L1083 : la citation dans le titre ne suffit plus ; la sous-tâche est nommée par la demande et déclarée par une ligne du commit.
  it('revue L982 r1 (M1) : une sous-tâche nommée par la demande et déclarée par un commit du run est close en s intégrant ; le brief nomme les ouvertes', () => {
    const dir = project();
    raf(dir, 'add', 'suite mineure', '--parent', 'L1');
    git(dir, 'commit', '-qam', 'chore: plan');
    briefs.length = 0;
    const { e, lignes } = lancer(dir, 'Corrige le bloquant de la revue (L1/t1)', 'fix(L1): bloquant de la revue corrigé (L1/t1)\n\nSous-taches-faites: L1/t1');
    expect(e.etat, lignes.join('\n')).toBe('integre');
    expect(briefs[0]).toContain('Sous-tâches ouvertes du lot : L1/t1, L1/t2. La demande nomme : L1/t1. Quand tu as fait en entier une sous-tâche, écris dans le message du commit');
    expect(e.sous_taches).toEqual(['L1/t1']);
    expect(lot(dir, 'L1').tasks.map((t) => t.status)).toEqual(['done', 'todo']);
    // L1/t2, ni nommée ni déclarée, reste ouverte : le done du lead reste en attente, dit à la fin du run.
    expect(readPending(dir).map((w) => w.argv)).toEqual([['done', 'L1']]);
    expect(lignes.join('\n')).toMatch(/raf done L1 : sous-tâches encore ouvertes : L1\/t2/);
  });
});

describe('revue L982 r1 : les dépendances et l essai à la mise en attente', () => {
  const w = (...argv: string[]) => ({ date: '2026-12-01T10:00:00.000Z', tenu: 'porte', argv });

  it('(m3) une écriture qui vise le D-n d un demande new resté en échec reste retenue derrière lui, puis passe après lui', () => {
    const dir = gitRepo(tempDir());
    mkdirSync(join(dir, '.cadence'), { recursive: true });
    writeFileSync(join(dir, PENDING_PLAN), stringify([w('demande', 'new', '--id', 'D-4', '--jour', '2026-12-01', '--', 'texte'), w('demande', 'D-4', 'lot', 'L9'), w('add', 'X')]));
    const joue: string[] = [];
    let essais = 0;
    const out: string[] = [];
    // new échoue à la 1re passe, passe à la 2e : D-4 lot n'est jamais joué avant lui.
    const code = applyPending(dir, (a) => (joue.push(a.slice(0, 2).join(' ')), a[1] === 'new' && essais++ === 0 ? { echec: 'registre illisible' } : 0), (l) => out.push(l), { retained: retainedByFailedNew });
    expect(code).toBe(0);
    expect(joue).toEqual(['demande new', 'add X', 'demande new', 'demande D-4']);
    // Toujours en échec : les deux restent, dans l'ordre, et la retenue est dite.
    writeFileSync(join(dir, PENDING_PLAN), stringify([w('demande', 'new', '--id', 'D-4', '--jour', '2026-12-01', '--', 'texte'), w('demande', 'D-4', 'lot', 'L9'), w('demande', 'D-3', 'lot', 'L9')]));
    joue.length = 0;
    out.length = 0;
    expect(applyPending(dir, (a) => (joue.push(a.slice(0, 2).join(' ')), a[1] === 'new' ? { echec: 'registre illisible' } : 0), (l) => out.push(l), { retained: retainedByFailedNew })).toBe(1);
    expect(joue).toEqual(['demande new', 'demande D-3', 'demande new']); // 2e passe : new rejoué seul, D-4 toujours retenue
    expect(readPending(dir).map((x) => x.argv.slice(0, 2))).toEqual([['demande', 'new'], ['demande', 'D-4']]);
    expect(out.join('\n')).toMatch(/2 restée\(s\) en attente \(échec de raf demande new .*; retenue de raf demande D-4 lot L9\)/);
    expect(out.join('\n')).toMatch(/^ {2}raf demande D-4 lot L9 : retenue derrière raf demande new --id D-4/m);
  });

  it('(m4) l essai de la mise en attente joue par passes, comme l application', () => {
    const dir = project();
    expect(raf(dir, 'add', 'détail', '--parent', 'L2').code).toBe(0);
    git(dir, 'commit', '-qam', 'chore: plan');
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    try {
      expect(raf(dir, 'done', 'L2').code).toBe(2); // sous-tâche ouverte : refusé à l'entrée
      writeFileSync(join(dir, PENDING_PLAN), stringify([w('done', 'L2'), w('done', 'L2/t1')]));
      // todo L2 ne passe qu'après done L2, joué à la 2e passe (après done L2/t1) : accepté.
      const r = raf(dir, 'todo', 'L2');
      expect(r.code, r.err).toBe(0);
      expect(r.out).toMatch(/mis en attente : raf todo L2/);
    } finally {
      unhold();
    }
    expect(raf(dir, 'attente', 'appliquer').code).toBe(0);
    expect(lot(dir, 'L2').status).toBe('todo');
  });

  it('(note 5) le done du lot que porte le run qui tient le dépôt est accepté malgré une sous-tâche ouverte ; sous une porte, refusé', () => {
    const dir = project();
    const unhold = holdRepo(dir, 'run', 'cadence run R1');
    try {
      const tenu = join(dir, '.git/cadence/tenu');
      const f = join(tenu, readdirSync(tenu).find((x) => x.startsWith('run-'))!);
      writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), lot: 'L2' }));
      expect(raf(dir, 'done', 'L1').code).toBe(2); // L1 n'est pas le lot du run
      writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), lot: 'L1' }));
      const r = raf(dir, 'done', 'L1');
      expect(r.code, r.err).toBe(0);
      expect(r.out).toMatch(/mis en attente : raf done L1/);
      // Revue L1083 r4 : la note dit la règle actuelle (nommée par la demande ET déclarée par une ligne Sous-taches-faites:), plus « en la citant ».
      expect(r.out).toContain('cadence run R1 porte L1 : L1/t1 n\'est close à son intégration que si la demande du run la nomme ET qu\'un de ses commits la déclare faite '
        + 'par une ligne à elle seule de son message, « Sous-taches-faites: L1/t1 » (la citer dans un titre ou une phrase ne clôt rien : L1083) ; '
        + 'sinon raf done L1 restera en attente, dit à la fin du run (L982)');
      expect(r.out).not.toMatch(/en la citant|titre d'un commit du run, sans négation/);
    } finally {
      unhold();
    }
    expect(readPending(dir).map((x) => x.argv)).toEqual([['done', 'L1']]);
  });
});

describe('L982 : les sous-tâches qu un run clôt', () => {
  const ouvertes = ['L9/t1', 'L9/t2'];
  it('celles que le texte de la demande cite, et elles seules', () => {
    expect(sousTachesCitees(ouvertes, 'Corrige L9/t2 (revue r1)')).toEqual(['L9/t2']);
    expect(sousTachesCitees(ouvertes, 'Corrige L9/t2 et L9/t1')).toEqual(['L9/t1', 'L9/t2']);
    expect(sousTachesCitees(ouvertes, 'fix(L9): corrige les écarts de la revue')).toEqual([]);
  });
  it('une citation ne se lit pas dans un autre identifiant', () => {
    expect(sousTachesCitees(['L9/t1'], 'voir L9/t10 et L19/t1')).toEqual([]);
  });
});
