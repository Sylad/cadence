import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { passage } from '../src/lead/moteur.js';
import { ecrireEtat, lireEtat, type Lance } from '../src/lead/moteur-etat.js';
import type { Cli } from '../src/lead/moteur-integration.js';
import { fichierRevue } from '../src/lead/moteur-revues.js';
import { cad, commit, depot, git, L746, lePlan, plan, suivant } from './recurrent-commun-l1290.js';
import { tempDir, testPackage } from './helpers.js';

// L1290 : le moteur et les runs des machines devant un lot récurrent (L746 réel). Le lancement et le run d'il y a un mois ne disent rien du passage à faire.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});

const DEC = '2026-12-30T09:00:00.000Z', CLOS = '2026-12-30T12:00:00.000Z', JANV = '2027-01-29T09:00:00.000Z';

/** Un parent à une machine distante m1 (son état : etat.json, une liste de runs) et le projet cadence au plan réduit à L746. */
function parent(o: { corriger?: boolean } = {}): { p: string; dir: string } {
  const p = tempDir();
  writeFileSync(join(p, 'etat.json'), '[]');
  writeFileSync(join(p, 'cadence.yaml'), ['lead:', '  salon: on', 'moteur:', '  machines:',
    `    - { id: m1, places: 1, lancer: 'echo "{projet}:{lot}" >> ${p}/lances.log', etat: 'cat ${p}/etat.json'${o.corriger ? `, corriger: 'echo {lot} >> ${p}/corr.log'` : ''} }`, ''].join('\n'));
  const dir = depot(join(p, 'cadence'), plan(L746), 'porte:\n  test: "true"\n  testReplay: "! grep -l ROUGE {files}"\n');
  return { p, dir };
}
const journal = (p: string, nom: string): string[] => (existsSync(join(p, nom)) ? readFileSync(join(p, nom), 'utf8').trim().split('\n') : []);
const runs = (p: string, ...r: Record<string, unknown>[]): void => writeFileSync(join(p, 'etat.json'), JSON.stringify(r.map((x) => ({ projet: 'cadence', lot: 'L746', ...x }))));
const passeCli = (p: string, a: string) => cad(p, a, 'moteur', 'passe');

const env = (a: string): NodeJS.ProcessEnv => ({
  HOME: home, CADENCE_HOME: home, RAF_TODAY: a.slice(0, 10), PATH: process.env.PATH,
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
});
const cli: Cli = (bin, args, cwd, e) => {
  const r = spawnSync(process.execPath, [join(testPackage(), 'bin', `${bin}.js`), ...args], { cwd, env: e, encoding: 'utf8' });
  return { code: r.status ?? 1, sortie: `${r.stdout}${r.stderr}` };
};
const passe = (p: string, a: string): string[] =>
  passage(p, a.slice(0, 10), { env: env(a), now: new Date(a), horloge: () => new Date(a), home, lancerRevue: () => ({ pid: 1 }), cli });
const etat = (...lances: Lance[]): void => ecrireEtat(home, { lances, refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [] });
const lance = (dir: string, a: string, plus: Partial<Lance> = {}): Lance => ({ projet: 'cadence', lot: 'L746', machine: 'm1', a, run: 'r1', depot: dir, ...plus });
/** Le lancement fini dont la revue a rendu `verdict` sur la branche du run (un commit du lot, fichier de test vert). */
function lanceRevu(dir: string, a: string, verdict: string): Lance {
  const wt = join(tempDir(), 'wt');
  git(dir, 'worktree', 'add', '-q', '-b', 'cadence/run-r1', wt);
  const sha = commit(wt, 'chore(L746): dépendances', a, 'x.test.ts');
  // L1325 : le moteur relit le fichier de la revue avant d'agir sur son verdict
  const fichier = fichierRevue(dir, 'L746');
  mkdirSync(join(fichier, '..'), { recursive: true });
  writeFileSync(fichier, `projet: cadence\nlot: L746\nsha: ${sha}\npasse: 1\ndate: 2026-12-30 09:00\n---\n\nVERDICT: ${verdict}\n`);
  return lance(dir, a, { fini: a, revue: { a, fichier, sha, pid: 1, verdict, fin: a } });
}
const fait = async (dir: string): Promise<void> => {
  expect((await cad(dir, CLOS, 'done', 'L746')).code).toBe(0);
  commit(dir, 'plan: L746 terminé', CLOS);
};

describe('L1290 — le moteur tire un lot récurrent échu', () => {
  it('échu : lancé ; la veille de l\'échéance : rien', async () => {
    const { p } = parent();
    await passeCli(p, '2026-12-15T09:00:00.000Z');
    expect(journal(p, 'lances.log')).toEqual([]);
    const r = await passeCli(p, '2026-12-16T09:00:00.000Z');
    expect(r.out).toContain('lancé cadence:L746 sur m1');
    expect(journal(p, 'lances.log')).toEqual(['cadence:L746']);
  });

  it('lancé et fini en décembre, passage clos : relancé en janvier ; passage pas clos : jamais relancé', async () => {
    for (const clos of [true, false]) {
      const { p, dir } = parent();
      etat(lance(dir, DEC, { fini: DEC }));
      if (clos) await fait(dir);
      await passeCli(p, '2027-01-28T09:00:00.000Z');
      expect(journal(p, 'lances.log')).toEqual([]);
      await passeCli(p, JANV);
      expect(journal(p, 'lances.log'), `clos : ${clos}`).toEqual(clos ? ['cadence:L746'] : []);
    }
  });

  it('un run fini que la machine montre encore : son début (debut, ou le lancement du moteur qui porte son id) dit s\'il est du passage clos', async () => {
    const cas: [string, Record<string, unknown>, boolean, boolean][] = [
      ['début dit par la machine, passage clos', { id: 'rx', fini: true, debut: DEC }, false, true],
      ['début dit par la machine, après la clôture', { id: 'rx', fini: true, debut: '2027-01-29T08:00:00.000Z' }, false, false],
      ['lancé par le moteur avant la clôture', { id: 'r1', fini: true }, true, true],
      ['début inconnu', { id: 'rx', fini: true }, false, false],
      ['encore en cours', { id: 'rx', debut: DEC }, false, false],
    ];
    for (const [nom, run, moteur, tire] of cas) {
      const { p, dir } = parent();
      etat(...(moteur ? [lance(dir, DEC, { fini: DEC })] : []));
      await fait(dir);
      runs(p, run);
      expect((await suivant(p, JANV)).next?.lot, `suivant, ${nom}`).toBe(tire ? 'L746' : undefined);
      await passeCli(p, JANV);
      expect(journal(p, 'lances.log'), `moteur, ${nom}`).toEqual(tire ? ['cadence:L746'] : []);
    }
  });

  it('deux runs finis, l\'un du passage clos, l\'autre pas : le lot reste retenu, dans les deux ordres', async () => {
    const vieux = { id: 'ra', fini: true, debut: DEC }, neuf = { id: 'rb', fini: true, debut: '2027-01-29T08:00:00.000Z' };
    for (const ordre of [[vieux, neuf], [neuf, vieux]]) {
      const { p, dir } = parent();
      await fait(dir);
      runs(p, ...ordre);
      expect((await suivant(p, JANV)).next).toBeNull();
      await passeCli(p, JANV);
      expect(journal(p, 'lances.log')).toEqual([]);
    }
  });

  it('le lancement de janvier n\'est pas pris pour fini par le run de décembre que la machine montre encore', async () => {
    const { p, dir } = parent();
    await fait(dir);
    runs(p, { id: 'rx', fini: true, debut: DEC });
    await passeCli(p, JANV);
    await passeCli(p, '2027-01-29T09:01:00.000Z');
    const l = lireEtat(home).lances.at(-1)!;
    expect(l.a).toBe(JANV);
    expect(l.fini).toBeUndefined();
    expect(l.run).not.toBe('rx');
  });
});

describe('L1290 — intégration et correction d\'un passage', () => {
  it('revue conforme : reportée, « passage clos au plan » ; le lot est à todo, daté du jour ; le passage suivant du moteur ne reporte rien', async () => {
    const { p, dir } = parent();
    etat(lanceRevu(dir, DEC, 'conforme'));
    const l = passe(p, CLOS);
    expect(l.find((x) => x.startsWith('INTÉGRÉ')), l.join('\n')).toMatch(/^INTÉGRÉ cadence:L746 : 1 commit\(s\) reporté\(s\) sur main [0-9a-f]{9}, 1 test\(s\) ciblé\(s\) verts, passage clos au plan commité [0-9a-f]{9}$/);
    expect(lePlan(dir).lot('L746')).toMatchObject({ status: 'todo', last: '2026-12-30' });
    expect(passe(p, '2026-12-30T12:10:00.000Z').filter((x) => /^(INTÉGRÉ|SUITE|lancé)/.test(x))).toEqual([]);
  });

  it('passage clos à la main pendant ce temps : rien n\'est reporté, et c\'est dit', async () => {
    const { p, dir } = parent();
    const revu = lanceRevu(dir, DEC, 'conforme');
    etat(revu);
    await fait(dir);
    const avant = git(dir, 'rev-parse', 'HEAD');
    expect(passe(p, '2026-12-30T12:10:00.000Z').join('\n')).toContain('L746 : passage déjà clos au plan : rien reporté');
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(avant);
  });

  it('correction en attente d\'un passage clos entre-temps : retirée, jamais lancée ; passage ouvert : lancée', async () => {
    for (const clos of [true, false]) {
      const { p, dir } = parent({ corriger: true });
      const revu = lanceRevu(dir, DEC, 'non conforme');
      // la machine est prise : la correction reste en attente après ce passage
      etat(revu);
      runs(p, { id: 'autre', lot: 'L9' });
      passe(p, '2026-12-30T10:00:00.000Z');
      expect(journal(p, 'corr.log')).toEqual([]);
      if (clos) expect((await cad(dir, CLOS, 'done', 'L746', '--force')).code).toBe(0);
      runs(p);
      const l = passe(p, '2026-12-30T12:10:00.000Z').join('\n');
      expect(journal(p, 'corr.log'), l).toEqual(clos ? [] : ['L746']);
      if (clos) expect(l).toContain('passage de L746 clos au plan');
    }
  });
});

it('L1290 — le passage clos d\'un récurrent compte dans « non publié » jusqu\'au tag suivant ; le passage suivant ouvert ne le fait pas compter à nouveau', async () => {
  const { p, dir } = parent();
  writeFileSync(join(dir, 'package.json'), '{"name":"demo","version":"1.0.0"}');
  commit(dir, 'chore(L746): manifeste', '2026-12-29T09:00:00Z', 'a.txt');
  git(dir, 'tag', 'v1.0.0');
  commit(dir, 'chore(L746): dépendances', DEC, 'b.txt');
  const nonPublies = async (a: string): Promise<string | undefined> => (await cad(p, a, 'lead', 'tour')).out.split('\n').find((l) => l.includes('depuis le dernier tag'));
  expect(await nonPublies(CLOS)).toBeUndefined();
  await fait(dir);
  expect(await nonPublies(CLOS)).toContain('v1.0.0 (L746)');
  git(dir, 'tag', 'v1.0.1');
  commit(dir, 'chore(L746): passage de janvier', JANV, 'c.txt');
  expect(await nonPublies(JANV)).toBeUndefined();
});
