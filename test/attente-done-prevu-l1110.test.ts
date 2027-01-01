import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { PENDING_PLAN, readPending } from '../src/repo/repo-held.js';
import { gitRepo, tempDir } from './helpers.js';

// L1110 : vécu 08-12, maritime — « raf done B62/t1 » (à B62/t5) d'une sous-tâche jamais démarrée (état prevu), mis en attente par un run de
// correction, refusé à chaque application : la file restait bloquée, 6 runs de suite. Une écriture qui ne passera jamais est écartée en le disant ;
// un done de lot jamais démarré que les transitions du projet refusent est joué après un start ; un done déjà fait est sans objet.

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-08' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-08T10:30:00Z'), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const subjects = (dir: string, n: number) => git(dir, 'log', `-${n}`, '--format=%s').split('\n');
const pending = (dir: string) => readPending(dir).map((w) => w.argv);
const queue = (dir: string, ...argvs: string[][]) =>
  writeFileSync(join(dir, PENDING_PLAN), stringify(argvs.map((argv, i) => ({ date: `2026-12-08T10:0${i}:00.000Z`, tenu: 'cadence run B62', argv }))));

/** Le plan de maritime : tenu par un autre outil (lecture seule), B62 en cours et ses sous-tâches prevu, B62/t3 livrée. */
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
- { id: B63, titre: Marées, etat: prevu }
`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  return dir;
}

/** Un plan de raf aux états détaillés : prevu ne mène pas à livre, il faut passer par en_cours. L1 todo (prevu), L2 todo, tout commité. */
function etats(): string {
  const dir = gitRepo(tempDir());
  raf(dir, 'init', '--no-hook');
  writeFileSync(join(dir, 'cadence.yaml'), `porte:
  test: "true"
plan:
  states: { prevu: todo, en_cours: doing, livre: done, caduc: dropped }
  transitions:
    prevu: [en_cours, caduc]
    en_cours: [livre, prevu, caduc]
`);
  for (const t of ['Escales', 'Marées']) expect(raf(dir, 'add', t).code).toBe(0);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  return dir;
}
const lot = (dir: string, id: string) => Plan.load(join(dir, '.cadence/raf.yaml')).lot(id);

describe('L1110 : plan tenu par un autre outil — le done d une sous-tâche prevu ne reste plus en attente', () => {
  it('--sous-taches d un run de correction : écarté en le disant, la file vide, le plan non touché', () => {
    const dir = maritime();
    const avant = readFileSync(join(dir, 'suivi/taches.yaml'), 'utf8');
    const r = raf(dir, 'attente', 'appliquer', '--sous-taches', 'B62/t1,B62/t2');
    expect(r.code).toBe(0);
    for (const t of ['B62/t1', 'B62/t2']) {
      expect(r.out).toMatch(new RegExp(`^raf done ${t} écarté, il ne passera jamais : plan en lecture seule : \\S*suivi/taches\\.yaml est tenu par un autre outil \\(cadence\\.yaml : plan\\) — le modifier avec l'outil du projet ; retiré du plan en attente$`, 'm'));
    }
    expect(r.out).not.toMatch(/restée\(s\) en attente/);
    expect(pending(dir)).toEqual([]);
    expect(readFileSync(join(dir, 'suivi/taches.yaml'), 'utf8')).toBe(avant);
  });

  it('une file déjà bloquée par les runs d avant (doublons compris) se vide à la prochaine application ; une sous-tâche livrée est sans objet', () => {
    const dir = maritime();
    queue(dir, ['done', 'B62/t1'], ['done', 'B62/t1'], ['done', 'B62/t3'], ['note', 'B63', 'escale ajoutée']);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code).toBe(0);
    expect(r.out.match(/^raf done B62\/t1 écarté, il ne passera jamais : plan en lecture seule/gm)).toHaveLength(2);
    expect(r.out).toMatch(/^raf done B62\/t3 sans objet : la sous-tâche est déjà done — retiré du plan en attente$/m);
    expect(r.out).toMatch(/^raf note B63 escale ajoutée écarté, il ne passera jamais : plan en lecture seule/m);
    expect(pending(dir)).toEqual([]);
    expect(raf(dir, 'attente', 'appliquer').out).toBe('rien en attente');
  });
});

describe('L1110 : plan aux états détaillés — le done d un lot jamais démarré joue start puis done', () => {
  it('les deux sont joués et commités, chacun à son message, la file vide', () => {
    const dir = etats();
    queue(dir, ['done', 'L1'], ['note', 'L2', 'après le done']);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^raf done L1 : L1 jamais démarré \(todo\), L1 : prevu → livre n'est pas permis \(depuis prevu : en_cours, caduc\) — raf status L1 <état> \(--force pour passer outre\) — raf start L1 joué et commité d'abord, puis le done \(L1110\)$/m);
    expect(r.out).toMatch(/plan en attente : 2 écriture\(s\) appliquée\(s\)/);
    expect(lot(dir, 'L1').status).toBe('done');
    expect(lot(dir, 'L1').state).toBe('livre');
    expect(lot(dir, 'L1').started).toBe('2026-12-08');
    expect(lot(dir, 'L2').notes?.map((n) => n.text)).toContain('après le done');
    const [note, done, start] = subjects(dir, 3);
    expect(start).toMatch(/L1/);
    expect(start).not.toBe(done);
    expect(done).toMatch(/L1/);
    expect(note).toMatch(/L2/);
    expect(git(dir, 'status', '--porcelain')).toBe('');
    expect(pending(dir)).toEqual([]);
  });

  it('deux runs ont mis le même done en attente : le second est sans objet, rien n est démarré deux fois', () => {
    const dir = etats();
    queue(dir, ['done', 'L1'], ['done', 'L1']);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code).toBe(0);
    expect(r.out.match(/raf start L1 joué et commité d'abord/g)).toHaveLength(1);
    expect(r.out).toMatch(/^raf done L1 sans objet : L1 est déjà done — retiré du plan en attente$/m);
    expect(pending(dir)).toEqual([]);
  });

  it('un done refusé pour une autre raison (sous-tâche ouverte) : rien n est démarré, il reste en attente avec sa vraie raison', () => {
    const dir = etats();
    expect(raf(dir, 'add', 'reste à faire', '--parent', 'L1').code).toBe(0);
    git(dir, 'commit', '-qam', 'chore: sous-tâche');
    queue(dir, ['done', 'L1']);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code).toBe(1);
    expect(r.out).not.toMatch(/raf start L1 joué/);
    expect(r.out).toMatch(/^ {2}raf done L1 : L1 : prevu → livre n'est pas permis/m);
    expect(lot(dir, 'L1').status).toBe('todo');
    expect(git(dir, 'status', '--porcelain')).toBe('');
    expect(pending(dir)).toEqual([['done', 'L1']]);
  });

  it('données périmées : le lot démarré par un autre chemin entre la mise en attente et l application — le done se joue seul', () => {
    const dir = etats();
    queue(dir, ['done', 'L1']);
    const file = readFileSync(join(dir, PENDING_PLAN), 'utf8');
    rmSync(join(dir, PENDING_PLAN));
    expect(raf(dir, 'start', 'L1').code).toBe(0);
    git(dir, 'commit', '-qam', 'plan: start L1');
    writeFileSync(join(dir, PENDING_PLAN), file);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code).toBe(0);
    expect(r.out).not.toMatch(/raf start L1 joué/);
    expect(lot(dir, 'L1').status).toBe('done');
    expect(pending(dir)).toEqual([]);
  });

  it('données périmées : le lot clos ou abandonné entre-temps — le done est retiré en le disant, le lot non rouvert', () => {
    const dir = etats();
    queue(dir, ['done', 'L1'], ['done', 'L2']);
    const file = readFileSync(join(dir, PENDING_PLAN), 'utf8');
    rmSync(join(dir, PENDING_PLAN));
    expect(raf(dir, 'start', 'L1').code).toBe(0);
    expect(raf(dir, 'done', 'L1').code).toBe(0);
    expect(raf(dir, 'drop', 'L2', '--reason', 'plus utile').code).toBe(0);
    git(dir, 'commit', '-qam', 'plan: L1 fait, L2 abandonné');
    writeFileSync(join(dir, PENDING_PLAN), file);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^raf done L1 sans objet : L1 est déjà done/m);
    expect(r.out).toMatch(/^raf done L2 écarté : L2 est dropped/m);
    expect(lot(dir, 'L2').status).toBe('dropped');
    expect(pending(dir)).toEqual([]);
  });

  it('le commit du start refusé : le done reste en attente, la suite aussi, et la ligne dit que le start est joué sans le done', () => {
    const dir = etats();
    queue(dir, ['done', 'L1'], ['note', 'L2', 'après le done']);
    const hook = join(dir, '.git/hooks/pre-commit');
    writeFileSync(hook, '#!/bin/sh\necho "refusé par le test" >&2\nexit 1\n');
    chmodSync(hook, 0o755);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/restée\(s\) en attente \(commit du plan refusé après raf start L1 ; échec de raf done L1\)/);
    expect(r.out).toMatch(/^ {2}raf done L1 : .*raf start L1 joué d'abord \(L1 est doing\), mais commit du plan refusé après raf start L1 — raf done L1 pas joué$/m);
    expect(r.out).not.toMatch(/raf start L1 joué et commité/);
    expect(lot(dir, 'L1').status).toBe('doing');
    expect(lot(dir, 'L2').notes ?? []).toEqual([]);
    expect(pending(dir)).toEqual([['done', 'L1'], ['note', 'L2', 'après le done']]);
  });

  it('le done refusé après le start joué et commité (le plan change entre le jeu à blanc et le vrai) : il reste en attente et la ligne dit le lot doing', () => {
    const dir = etats();
    queue(dir, ['done', 'L1']);
    // Après le premier commit (celui du start), quelqu'un ajoute une sous-tâche ouverte à L1 : le done, passé à blanc, est refusé pour de vrai.
    const yaml = JSON.stringify(join(process.cwd(), 'node_modules/yaml/dist/index.js'));
    const hook = join(dir, '.git/hooks/post-commit');
    writeFileSync(hook, `#!/usr/bin/env node
const fs = require('node:fs'), { parseDocument } = require(${yaml});
if (fs.existsSync('.git/l1110-fait')) process.exit(0);
fs.writeFileSync('.git/l1110-fait', '');
const doc = parseDocument(fs.readFileSync('.cadence/raf.yaml', 'utf8'));
const l1 = doc.get('lots').items.find((n) => n.get('id') === 'L1');
l1.set('tasks', doc.createNode([{ id: 't1', title: 'ajoutée entre-temps', status: 'todo' }]));
fs.writeFileSync('.cadence/raf.yaml', String(doc));
`);
    chmodSync(hook, 0o755);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/raf start L1 joué et commité d'abord/);
    expect(r.out).toMatch(/^ {2}raf done L1 : sous-tâches encore ouvertes : L1\/t1 .* \(raf start L1 joué et commité avant lui : L1 est doing\)$/m);
    expect(lot(dir, 'L1').status).toBe('doing');
    expect(pending(dir)).toEqual([['done', 'L1']]);
  });

  it('un refus qui ressemble à la lecture seule sur un plan de raf n est pas écarté : le done d un lot inconnu reste en attente', () => {
    const dir = etats();
    queue(dir, ['done', 'L9']);
    const r = raf(dir, 'attente', 'appliquer');
    expect(r.code).toBe(1);
    expect(r.out).not.toMatch(/écarté|raf start/);
    expect(pending(dir)).toEqual([['done', 'L9']]);
  });
});
