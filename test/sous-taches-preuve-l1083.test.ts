import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { PENDING_PLAN, readPending } from '../src/repo/repo-held.js';
import { executerRun } from '../v2/src/run/run.js';
import { lectureSousTaches, sousTachesCitees } from '../scripts/attente-fin-run.mjs';
import type { Executeur } from '../v2/src/session/claude.js';
import { gitRepo, tempDir, testPackage } from './helpers.js';

// L1083 : vécu 07-12 sur fonds-ecran L13 (deux runs) : le commit disait « L13/t1 non faite » (mesure sur mini-blue, seuil à valider par Sylvain) et
// la fin du run a clos t1 avec le lot. Une sous-tâche n'est close que si la demande la nomme ou qu'un titre de commit du run la cite comme faite ;
// les autres restent todo et la fin du run les nomme. Mesure : 0 sous-tâche marquée done sans un commit (ou la demande) qui la cite comme faite.

const RAF_JS = () => join(testPackage(), 'bin/raf.js');

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-07' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-07T08:11:46Z'), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const taches = (dir: string) => Plan.load(join(dir, '.cadence/raf.yaml')).lot('L1').tasks.map((t) => `${t.id}:${t.status}`);
const statut = (dir: string) => Plan.load(join(dir, '.cadence/raf.yaml')).lot('L1').status;
const sortie = (s: string) => JSON.stringify({ session_id: s, total_cost_usd: 0, result: '=== FINI ===\nfait', subtype: 'success' });

/** L1 doing avec t1 (la mesure, hors de la demande) et t2 (le code) ouvertes ; tout commité, porte verte. */
function project(): string {
  const dir = gitRepo(tempDir());
  raf(dir, 'init', '--no-hook');
  raf(dir, 'add', 'Fonds d écran');
  raf(dir, 'start', 'L1');
  expect(raf(dir, 'add', 'mesure sur mini-blue, seuil à valider par Sylvain', '--parent', 'L1').code).toBe(0);
  expect(raf(dir, 'add', 'le code du fond', '--parent', 'L1').code).toBe(0);
  writeFileSync(join(dir, 'cadence.yaml'), 'porte:\n  test: "true"\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  return dir;
}

/** La session commite chaque message de `messages`, dans l'ordre ; avec `lead`, le done du lot est mis en attente pendant le run. */
const execPour = (dir: string, messages: string[], lead: boolean): Executeur => (_args, o) => {
  messages.forEach((m, i) => {
    writeFileSync(join(o.cwd, `fait-${i}.txt`), m);
    spawnSync('git', ['add', `fait-${i}.txt`], { cwd: o.cwd });
    spawnSync('git', ['commit', '-qm', m], { cwd: o.cwd });
  });
  if (lead) writeFileSync(join(dir, PENDING_PLAN), stringify([{ date: '2026-12-07T08:30:00.000Z', tenu: 'cadence run', argv: ['done', 'L1'] }]));
  return { stdout: sortie('s1'), code: 0 };
};
function lancer(dir: string, demande: string, messages: string[], lead = true) {
  const lignes: string[] = [];
  const e = executerRun({ repo: dir, demande, lot: 'L1', exec: execPour(dir, messages, lead), out: (l) => lignes.push(l), raf: RAF_JS(), attendre: null });
  expect(e.etat, lignes.join('\n')).toBe('integre');
  return { e, lignes, texte: lignes.join('\n') };
}

describe('L1083 : la fin d un run ne clôt que les sous-tâches que la demande nomme ou qu un commit du run cite comme faites', () => {
  it('le vécu : le commit dit « L1/t1 non faite » — t1 reste todo, le lot n est pas clos, la fin du run la nomme', () => {
    const dir = project();
    // Le titre cite t2 (faite) ; le corps dit t1 non faite et la cite : rien du corps ne clôt.
    const { e, lignes, texte } = lancer(dir, 'Fais le code du fond d écran', ['feat(L1): fond d écran (L1/t2)\n\nL1/t1 (mesure sur mini-blue) non faite : seuil à valider par Sylvain']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(statut(dir)).toBe('doing');
    expect(readPending(dir).map((w) => w.argv)).toEqual([['done', 'L1']]);
    expect(e.sous_taches).toEqual(['L1/t2']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1']);
    const fin = lignes.findIndex((l) => l.startsWith(`cadence run ${e.id} : integre`));
    const nomme = lignes.findIndex((l) => l.startsWith('sous-tâche(s) laissée(s) ouverte(s)'));
    expect(nomme, texte).toBeGreaterThan(fin);
    expect(lignes[nomme]).toMatch(/\(L1083\) : L1\/t1 — /);
    expect(JSON.parse(readFileSync(e.fichier, 'utf8')).sous_taches_ouvertes).toEqual(['L1/t1']);
  });

  it('un titre de commit qui nie la sous-tâche ne la clôt pas, même s il la cite', () => {
    const dir = project();
    const { e } = lancer(dir, 'Fais le code du fond d écran', ['feat(L1): fond d écran (L1/t2)', 'docs(L1): L1/t1 non faite, à mesurer sur mini-blue']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1']);
  });

  it('le dernier titre a le dernier mot : faite puis revert reste ouverte ; niée puis faite est close', () => {
    const dir = project();
    lancer(dir, 'Fais tout', ['feat(L1): mesure faite (L1/t1)', 'Revert "feat(L1): mesure faite (L1/t1)"', 'docs(L1): L1/t2 non faite', 'feat(L1): fond d écran (L1/t2)']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
  });

  it('nommée par la demande puis niée par un commit du run : le commit, plus récent, l emporte', () => {
    const dir = project();
    const { e } = lancer(dir, 'Fais L1/t1 et L1/t2', ['feat(L1): fond d écran (L1/t2)', 'docs(L1): L1/t1 pas faite, mini-blue injoignable']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(e.sous_taches).toEqual(['L1/t2']);
  });

  it('une demande qui exclut la sous-tâche ne la nomme pas', () => {
    const dir = project();
    const { e, lignes } = lancer(dir, 'Fais le code du fond (L1/t2), pas la mesure L1/t1 qui attend Sylvain', ['feat(L1): fond d écran']);
    // La phrase niée ne nomme rien, t2 comprise : elle reste ouverte, nommée à la fin, plutôt que close sur une lecture douteuse.
    expect(e.sous_taches).toBeUndefined();
    expect(lignes.join('\n')).not.toMatch(/citée\(s\) par la demande/);
    expect(taches(dir)).toEqual(['t1:todo', 't2:todo']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1', 'L1/t2']);
  });

  it('toutes citées comme faites : toutes closes, le done du lead passe, aucune ligne de sous-tâche laissée', () => {
    const dir = project();
    const { e, texte } = lancer(dir, 'Fais le lot', ['feat(L1): mesure du seuil (L1/t1)', 'feat(L1): fond d écran (L1/t2)']);
    expect(taches(dir)).toEqual(['t1:done', 't2:done']);
    expect(statut(dir)).toBe('done');
    expect(e.sous_taches_ouvertes).toBeUndefined();
    expect(texte).not.toMatch(/laissée\(s\) ouverte\(s\)/);
  });

  it('donnée périmée : une sous-tâche close par le lead pendant le run n est ni rejouée ni nommée ouverte', () => {
    const dir = project();
    const exec = execPour(dir, ['feat(L1): fond d écran (L1/t2)'], false);
    const lignes: string[] = [];
    const e = executerRun({ repo: dir, demande: 'Fais L1/t1 et L1/t2', lot: 'L1', raf: RAF_JS(), attendre: null, out: (l) => lignes.push(l), exec: (a, o) => {
      // Le lead clôt t1 sur main pendant que le run tourne (son commit de plan, disjoint, le run s'y rebase).
      expect(raf(dir, 'done', 'L1/t1').code).toBe(0);
      git(dir, 'commit', '-qam', 'plan: L1/t1 terminé');
      return exec(a, o);
    } });
    expect(e.etat, lignes.join('\n')).toBe('integre');
    expect(taches(dir)).toEqual(['t1:done', 't2:done']);
    expect(e.sous_taches_ouvertes).toBeUndefined();
    expect(lignes.join('\n')).not.toMatch(/laissée\(s\) ouverte\(s\)/);
  });

  it('le brief demande de citer la sous-tâche faite dans le TITRE du commit, et de ne pas citer celle qu on ne fait pas', () => {
    const dir = project();
    const briefs: string[] = [];
    const exec = execPour(dir, ['feat(L1): fond d écran'], false);
    executerRun({ repo: dir, demande: 'Fais le code', lot: 'L1', raf: RAF_JS(), attendre: null, out: () => {}, exec: (a, o) => { briefs.push(a.join('\n')); return exec(a, o); } });
    expect(briefs[0]).toContain('Sous-tâches ouvertes du lot : L1/t1, L1/t2. Cite l\'id de chacune que tu fais dans le titre (première ligne) du commit qui la fait');
    expect(briefs[0]).toContain('Ne cite dans aucun titre de commit une sous-tâche que tu ne fais pas');
  });
});

describe('L1083 : lire une citation', () => {
  const ouvertes = ['L13/t1', 'L13/t2'];
  it('deux textes qui citent la même sous-tâche, l un faite, l autre non, ne donnent pas le même résultat', () => {
    expect(sousTachesCitees(ouvertes, 'feat(L13): mesure faite (L13/t1)')).toEqual(['L13/t1']);
    for (const nie of ['feat(L13): L13/t1 non faite', 'L13/t1 pas faite', 'hors L13/t1', 'sauf L13/t1', 'sans L13/t1', 'L13/t1 reste à faire',
      'L13/t1 laissée à Sylvain', 'L13/t1 : seuil à valider', 'L13/t1 ouverte', 'L13/t1 todo', 'Revert "feat(L13): mesure (L13/t1)"', 'L13/t1 not done',
      'L13/t1 skipped', 'ni L13/t1 ni rien', 'L13/t1 plus tard', 'NON FAITE : L13/t1']) {
      expect(lectureSousTaches(ouvertes, nie), nie).toEqual({ faites: [], niees: ['L13/t1'] });
    }
  });
  it('la négation vaut pour la phrase, pas pour la suivante ; un mot qui la contient n en est pas une', () => {
    expect(lectureSousTaches(ouvertes, 'L13/t2 faite. L13/t1 non faite')).toEqual({ faites: ['L13/t2'], niees: ['L13/t1'] });
    expect(lectureSousTaches(ouvertes, 'L13/t2 faite\nL13/t1 non faite')).toEqual({ faites: ['L13/t2'], niees: ['L13/t1'] });
    expect(sousTachesCitees(ouvertes, 'feat(L13): passage du pastel au fond (L13/t1)')).toEqual(['L13/t1']); // pas dans « passage », non dans « nonce »…
    expect(sousTachesCitees(ouvertes, 'fix(L13): nonce et sanstitre gérés (L13/t1)')).toEqual(['L13/t1']);
  });
  it('dans une phrase niée, rien ne compte comme fait, même une autre sous-tâche citée avec elle', () => {
    expect(lectureSousTaches(ouvertes, 'L13/t2 faite, L13/t1 non faite')).toEqual({ faites: [], niees: ['L13/t1', 'L13/t2'] });
    expect(lectureSousTaches(ouvertes, 'L13/t1, L13/t2 non faites')).toEqual({ faites: [], niees: ['L13/t1', 'L13/t2'] });
  });
  it('citée faite ici et niée là dans le même texte : niée (le doute laisse ouvert)', () => {
    expect(lectureSousTaches(ouvertes, 'L13/t1 faite. Finalement L13/t1 non faite')).toEqual({ faites: [], niees: ['L13/t1'] });
  });
});
