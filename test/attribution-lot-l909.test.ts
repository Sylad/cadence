// L806 (règle de L909, revue du 08-12) : hors de la garde de push et de deliver, un commit n'est celui d'un lot que par son SUJET — portée, préfixe,
// ou, pour un `plan:`, les lots qui ouvrent sa description —, jamais par une mention dans le corps ou plus loin dans un `registre:`/`plan:` ; et un
// commit qui ne touche que le registre des demandes (.cadence/demandes/D-<n>.json) n'est le travail d'aucun lot (raf commits, raf check, porte de revue).
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { run } from '../src/cli.js';
import { citedRefs } from '../src/plan/link.js';
import { gitRepo } from './helpers.js';

function rafOn(today: string, dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: today }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(`${today}T09:30:00`) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const raf = (dir: string, ...argv: string[]) => rafOn('2026-09-28', dir, ...argv);

/** Écrit `file` et commite tout l'arbre sous `message`. */
function change(dir: string, file: string, text: string, message: string, date = '2026-09-28T10:00:00') {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
  const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-q', '-m', message], { cwd: dir, stdio: 'ignore', env });
}

/** Un plan à deux lots, commité. */
function repo() {
  const dir = gitRepo();
  raf(dir, 'init', '--project', 'demo', '--no-hook');
  raf(dir, 'add', 'Un');
  raf(dir, 'add', 'Deux');
  change(dir, 'README.md', 'demo\n', 'chore: init (L1)', '2026-09-27T10:00:00');
  return dir;
}

const refsOf = (text: string) => [...text.matchAll(/\bL\d+\b/g)].map((m) => ({ lot: m[0] }));
const lotsOf = (message: string) => {
  const [subject, ...body] = message.split('\n');
  return citedRefs({ sha: '', day: '', subject, body: body.join('\n') }, refsOf).map((r) => r.lot);
};

describe('citedRefs : les lots d\'un commit, lus dans son sujet (L806, L909)', () => {
  it('un registre: ne désigne aucun lot hors de sa portée ; un plan:, ceux qui ouvrent sa description', () => {
    expect(lotsOf('registre: D-6 — L41 vérifié, reste L45')).toEqual([]);
    expect(lotsOf('registre(L45): D-6 rattachée')).toEqual(['L45']);
    expect(lotsOf('plan: L3 clos, fiche')).toEqual(['L3']);
    expect(lotsOf('plan: L3, L4 ouverts')).toEqual(['L3', 'L4']);
    expect(lotsOf('plan: L743 et L758 non tirables')).toEqual(['L743', 'L758']);
    expect(lotsOf('plan: L1087 à L1092, tri')).toEqual(['L1087']);
    expect(lotsOf('plan: et L5')).toEqual([]);
    expect(lotsOf('plan: crée L2 (L1 cité en réglage)')).toEqual([]);
  });

  it('le corps ne désigne aucun lot, la portée et le sujet si', () => {
    expect(lotsOf('fix: outil\n\nvu pour L2')).toEqual([]);
    expect(lotsOf('fix(L1): outil\n\nvu pour L2')).toEqual(['L1']);
    expect(lotsOf('fix(qualite): seuil (L7)\n\nvu pour L2')).toEqual(['L7']);
  });
});

describe('raf commits et raf check suivent la même règle (L806, L909)', () => {
  it('R1 — un commit registre: qui cite un lot à faire ne le compte ni commencé ni comme commit du lot', () => {
    const dir = repo();
    change(dir, '.cadence/demandes/D-6.json', '{"id":"D-6","texte":"x","etat":"ouverte"}\n', 'registre: D-6 — L1 vérifié, reste L2');
    const check = raf(dir, 'check');
    expect(check.out).not.toContain('L2 a 1 commit(s)');
    expect(check.out).not.toContain('commit sans lot');
    expect(raf(dir, 'commits', 'L2').out).not.toContain('registre: D-6');
  });

  it('R2 — même scopé, un commit qui ne touche que le registre n\'est pas du travail du lot', () => {
    const dir = repo();
    change(dir, '.cadence/demandes/D-7.json', '{"id":"D-7","texte":"x","etat":"ouverte"}\n', 'registre(L2): D-7 rattachée');
    expect(raf(dir, 'check').out).not.toContain('L2 a 1 commit(s)');
    expect(raf(dir, 'commits', 'L2').out).not.toContain('registre(L2)');
  });

  it('R3 — un lot cité seulement dans le corps d\'un commit de code : le commit est sans lot, le lot n\'a aucun commit', () => {
    const dir = repo();
    change(dir, 'src/outil.ts', 'export const outil = 1;\n', 'fix: outil\n\nvu pour L2');
    const check = raf(dir, 'check');
    expect(check.out).toContain('commit sans lot');
    expect(check.out).not.toContain('L2 a 1 commit(s)');
    expect(raf(dir, 'commits', 'L2').out).not.toContain('fix: outil');
  });

  it('R4 — porte de revue : un registre: puis un plan: qui citent un lot relu ne le rendent pas « postérieur à sa revue »', () => {
    const dir = repo();
    raf(dir, 'review', 'enable');
    raf(dir, 'start', 'L1');
    change(dir, 'src/un.ts', 'export const un = 1;\n', 'feat(L1): travail');
    expect(raf(dir, 'review', 'L1', 'conforme').code).toBe(0);
    rafOn('2026-09-29', dir, 'done', 'L1');
    change(dir, '.cadence/demandes/D-8.json', '{"id":"D-8","texte":"x","etat":"livrée"}\n', 'registre: D-8 livrée par L1', '2026-09-29T11:00:00');
    change(dir, 'docs/notes.md', 'notes\n', 'plan: crée L2 (L1 cité en réglage)', '2026-09-29T12:00:00');
    const check = rafOn('2026-09-30', dir, 'check');
    expect(check.out).not.toContain('L1 est terminé avec');
    expect(raf(dir, 'commits', 'L1').out).not.toMatch(/registre: D-8|plan: crée L2/);
  });
});
