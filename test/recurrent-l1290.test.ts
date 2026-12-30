import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { readCommits } from '../src/git.js';
import { inReview } from '../src/lead/en-revue.js';
import { leadTourEntries } from '../src/lead/lead.js';
import { prochainLot } from '../src/lead/suivant.js';
import { linkCommits } from '../src/plan/link.js';
import { PENDING_PLAN, readPending } from '../src/repo/repo-held.js';
import { cad, commit, depot, git, L746, L746_MORT, lePlan, lot, plan, suivant, texteDuPlan } from './recurrent-commun-l1290.js';
import { tempDir } from './helpers.js';

// L1290 : `raf add --every 30` posé le 16-11 dans 8 dépôts ; 7 lots faits le 17-11 puis fermés par `raf done` n'étaient plus récurrents, donc plus
// jamais dus ; ceux restés todo, dus depuis des jours, n'étaient proposés nulle part. `raf done` clôt un passage, et un lot échu se tire.

beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});

const REVUE = 'reviewSince: 2026-10-03\n';
const seul = (texte = L746, tete = ''): string => depot(join(tempDir(), 'cadence'), plan(texte, tete));
const L = (dir: string) => lePlan(dir).lot('L746');
const ligne = (r: { out: string }): string => r.out.split('\n')[0]!;

describe('L1290 C1 — raf done clôt le passage, pas le lot', () => {
  it('le lot revient à todo, last: au jour, plus rien du passage, verdicts et livraison en note datée ; la sortie dit l\'échéance', async () => {
    const dir = seul(L746 + '    tasks:\n      - { id: t1, title: "npm", status: todo }\n      - { id: t2, title: "actions", status: dropped }\n', REVUE);
    await cad(dir, '2026-12-28T09:00:00Z', 'start', 'L746');
    const sha = commit(dir, 'chore(L746): dépendances', '2026-12-28T10:00:00Z', 'a.txt');
    await cad(dir, '2026-12-28T10:30:00Z', 'review', 'L746', 'non conforme');
    const corrige = commit(dir, 'fix(L746): régression', '2026-12-28T10:45:00Z', 'a.txt');
    await cad(dir, '2026-12-28T11:00:00Z', 'review', 'L746', 'conforme');
    await cad(dir, '2026-12-28T11:10:00Z', 'done', 'L746/t1');
    const r = await cad(dir, '2026-12-30T12:00:00Z', 'done', 'L746');
    expect(r.code, r.err).toBe(0);
    expect(ligne(r)).toBe('L746 → todo, passage du 2026-12-30 fait — prochain dans 30 j');
    const l = L(dir);
    expect(l).toMatchObject({ status: 'todo', every: 30, last: '2026-12-30', passed: { at: '2026-12-30T12:00:00.000Z' } });
    for (const cle of ['started', 'finished', 'review', 'priorReviews', 'ux', 'delivered', 'docsOk'] as const) expect(l[cle], cle).toBeUndefined();
    expect(l.tasks.map((t) => t.status)).toEqual(['todo', 'dropped']);
    expect(l.notes.at(-1)).toMatchObject({
      date: '2026-12-30',
      text: 'passage du 2026-12-30 terminé',
      pass: `revue 2026-12-28 « non conforme » (commit ${sha.slice(0, 7)}) ; revue 2026-12-28 « conforme » (commit ${corrige.slice(0, 7)})`,
    });
    // la note se lit entière dans raf show : son texte, puis ce que le passage laisse
    expect((await cad(dir, '2026-12-30T12:01:00Z', 'show', 'L746', '--notes')).out).toContain(`2026-12-30  passage du 2026-12-30 terminé : revue 2026-12-28 « non conforme » (commit ${sha.slice(0, 7)}) ; revue`);
  });

  it('le jour d\'après, raf now le dit à venir ; 30 jours plus tard, dû : il ne s\'est pas perdu', async () => {
    const dir = seul();
    await cad(dir, '2026-12-30T12:00:00Z', 'done', 'L746');
    expect((await cad(dir, '2026-12-31T09:00:00Z', 'now')).out).toMatch(/L746.*prochain dans 29 j/);
    expect((await cad(dir, '2027-01-29T09:00:00Z', 'now')).out).toMatch(/L746.*dû aujourd'hui/);
  });

  it('les contrôles restent : sous-tâche ouverte, puis revue exigée, refusent et laissent le plan tel quel', async () => {
    const dir = seul(L746 + '    tasks:\n      - { id: t1, title: "npm", status: todo }\n', REVUE);
    await cad(dir, '2026-12-28T09:00:00Z', 'start', 'L746');
    commit(dir, 'chore(L746): dépendances', '2026-12-28T10:00:00Z', 'a.txt');
    const avant = texteDuPlan(dir);
    const ouverte = await cad(dir, '2026-12-28T11:00:00Z', 'done', 'L746');
    expect(ouverte.code).not.toBe(0);
    expect(ouverte.err).toContain('sous-tâches encore ouvertes : L746/t1');
    expect(texteDuPlan(dir)).toBe(avant);
    await cad(dir, '2026-12-28T11:00:00Z', 'done', 'L746/t1');
    const faite = texteDuPlan(dir);
    const sansRevue = await cad(dir, '2026-12-28T11:30:00Z', 'done', 'L746');
    expect(sansRevue.code).not.toBe(0);
    expect(sansRevue.err).toContain('raf review L746');
    expect(texteDuPlan(dir)).toBe(faite);
  });

  it('un second raf done le même jour est refusé, même après un commit de suite ; la commande qu\'il conseille marche ; passage rouvert par raf start, il passe sans elle', async () => {
    const dir = seul();
    await cad(dir, '2026-12-30T12:00:00Z', 'done', 'L746');
    const avant = texteDuPlan(dir);
    const r = await cad(dir, '2026-12-30T12:05:00Z', 'done', 'L746');
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('L746 est déjà fait le 2026-12-30, prochain dans 30 j — un autre passage aujourd\'hui : raf done L746 --force');
    expect(texteDuPlan(dir)).toBe(avant);
    expect((await cad(dir, '2026-12-30T12:06:00Z', 'done', 'L746', '--force')).code).toBe(0);
    expect(L(dir).passed).toEqual({ at: '2026-12-30T12:06:00.000Z' });
    // Revue du 30-12 : un commit écrit après la clôture, avant l'échéance, est une suite du passage clos — il n'en ouvre pas un autre.
    commit(dir, 'chore(L746): encore', '2026-12-30T13:00:00Z', 'b.txt');
    expect((await cad(dir, '2026-12-30T13:30:00Z', 'done', 'L746')).err).toContain('L746 est déjà fait le 2026-12-30');
    await cad(dir, '2026-12-30T13:40:00Z', 'start', 'L746');
    commit(dir, 'chore(L746): second passage', '2026-12-30T13:50:00Z', 'b.txt');
    expect((await cad(dir, '2026-12-30T14:00:00Z', 'done', 'L746')).code).toBe(0);
    expect(L(dir).passed).toEqual({ at: '2026-12-30T14:00:00.000Z' });
  });

  it('un lot ordinaire se clôt comme avant', async () => {
    const dir = seul(lot('L1', 'Ordinaire'));
    expect(ligne(await cad(dir, '2026-12-30T12:00:00Z', 'done', 'L1'))).toBe('L1 → done');
    expect(lePlan(dir).lot('L1')).toMatchObject({ status: 'done', finished: '2026-12-30' });
    expect(lePlan(dir).lot('L1').passed).toBeUndefined();
  });

  it('mis en attente deux fois : le second done, joué après le premier, est sans objet et sort de la file', async () => {
    const dir = seul();
    const w = (date: string) => ({ date, tenu: 'cadence run L746', argv: ['done', 'L746'] });
    writeFileSync(join(dir, PENDING_PLAN), stringify([w('2026-12-29T10:00:00.000Z'), w('2026-12-29T10:05:00.000Z')]));
    // sans RAF_TODAY, comme en vrai : last: est au jour où le done est joué (comme finished:), l'instant du passage est celui où il a été tapé
    const out: string[] = [];
    const env = { HOME: process.env.CADENCE_HOME, CADENCE_HOME: process.env.CADENCE_HOME, PATH: process.env.PATH };
    await run(['attente', 'appliquer'], { cwd: dir, env, out: (l) => out.push(l), err: (l) => out.push(l), now: () => new Date('2026-12-30T12:00:00Z'), stdin: () => '' });
    expect(out.join('\n')).toContain('raf done L746 sans objet : son passage est déjà clos (le 2026-12-30) — retiré du plan en attente');
    expect(readPending(dir)).toEqual([]);
    expect(L(dir)).toMatchObject({ status: 'todo', last: '2026-12-30', passed: { at: '2026-12-29T10:00:00.000Z' } });
  });
});

describe('L1290 C2 — raf drop, et rien d\'autre, arrête la récurrence', () => {
  it('drop : plus dû, plus tirable, aucun ⚠', async () => {
    const dir = seul();
    expect((await cad(dir, '2026-12-30T12:00:00Z', 'drop', 'L746')).code).toBe(0);
    expect(L(dir).status).toBe('dropped');
    expect((await cad(dir, '2027-03-01T09:00:00Z', 'now')).out).not.toContain('L746');
    expect((await cad(join(dir, '..'), '2027-03-01T09:00:00Z', 'lead', 'tour')).out).not.toContain('L746');
    expect((await suivant(join(dir, '..'), '2027-03-01T09:00:00Z')).next).toBeNull();
  });
});

describe('L1290 C3 — un lot échu se tire, un lot en sommeil jamais', () => {
  it('échu : cadence suivant le rend, lead tour le met aux tirables et le compte en ⚠ ; la veille de l\'échéance : rien', async () => {
    const dir = seul(), parent = join(dir, '..');
    const veille = '2026-12-15T09:00:00Z', jour = '2026-12-16T09:00:00Z', depuis = '2026-12-30T09:00:00Z';
    expect((await suivant(parent, veille)).next).toBeNull();
    const calme = (await cad(parent, veille, 'lead', 'tour')).out;
    expect(calme).not.toContain('L746');
    expect((await suivant(parent, jour)).next).toMatchObject({ project: 'cadence', lot: 'L746', kind: 'neuf' });
    const tour = (await cad(parent, depuis, 'lead', 'tour')).out.split('\n');
    expect(tour.find((l) => l.startsWith('⚠') && l.includes('récurrent'))).toMatch(/^⚠ cadence · 1 récurrent\(s\) échu\(s\) à refaire : L746 Mise à jour mensuelle.* \(dû depuis 14 j\)$/);
    expect(tour.find((l) => /tirables, ressources libres/.test(l)), tour.join('\n')).toContain('L746');
    const [row] = JSON.parse((await cad(parent, depuis, 'lead', 'tour', '--json')).out);
    expect(row.due).toMatchObject([{ id: 'L746', due: 'dû depuis 14 j' }]);
  });

  it('fait : ni tirable ni ⚠ avant 30 jours, puis de nouveau', async () => {
    const dir = seul(), parent = join(dir, '..');
    await cad(dir, '2026-12-30T12:00:00Z', 'done', 'L746');
    expect((await suivant(parent, '2027-01-28T09:00:00Z')).next).toBeNull();
    expect((await cad(parent, '2027-01-28T09:00:00Z', 'lead', 'tour')).out).not.toContain('échu(s)');
    expect((await suivant(parent, '2027-01-29T09:00:00Z')).next).toMatchObject({ lot: 'L746' });
  });

  it('démarré, il n\'est plus compté en ⚠ (quelqu\'un s\'en occupe)', async () => {
    const dir = seul();
    await cad(dir, '2026-12-30T12:00:00Z', 'start', 'L746');
    expect((await cad(join(dir, '..'), '2026-12-30T12:01:00Z', 'lead', 'tour')).out).not.toContain('échu(s)');
  });

  it('after: d\'un lot ouvert et apres: à venir le retiennent comme un autre', async () => {
    const a = '2026-12-30T09:00:00Z';
    const attend = seul(L746 + '    after: [L1]\n' + lot('L1', 'Avant lui'));
    expect((await suivant(join(attend, '..'), a)).next).toMatchObject({ lot: 'L1' });
    await cad(attend, a, 'done', 'L1');
    expect((await suivant(join(attend, '..'), a)).next).toMatchObject({ lot: 'L746' });
    const date = seul(L746 + '    apres: 2026-12-31\n');
    expect((await suivant(join(date, '..'), a)).next).toBeNull();
    expect((await suivant(join(date, '..'), '2026-12-31T09:00:00Z')).next).toMatchObject({ lot: 'L746' });
  });

  it('uses: une ressource tenue par un lot en cours le retient ; libérée, il se tire', async () => {
    const dir = seul(L746 + '    uses: [banc]\n' + lot('L1', 'Sur le banc', 'uses: [banc]')), parent = join(dir, '..');
    const a = '2026-12-30T09:00:00Z';
    await cad(dir, a, 'start', 'L1');
    commit(dir, 'feat(L1): en cours', a, 'a.txt');
    expect((await suivant(parent, a)).next).toBeNull();
    commit(dir, 'fix(L1): rendu', a, 'b.txt');
    await cad(dir, a, 'done', 'L1');
    expect((await suivant(parent, a)).next).toMatchObject({ lot: 'L746' });
  });

  it('un lot after: un récurrent n\'est pas retenu par lui ; apres: attend son premier passage et le dit « fait », pas « clos »', async () => {
    const dir = seul(L746 + lot('L1', 'Suite', 'after: [L746]') + lot('L2', 'Dès que fait', 'apres: L746')), a = '2026-12-10T09:00:00Z';
    const now = (await cad(dir, a, 'now')).out.split('À suivre')[1]!.split('Récurrent')[0]!;
    expect(now).toMatch(/L1 /);
    expect((await suivant(join(dir, '..'), a)).next).toMatchObject({ lot: 'L1' });
    await cad(dir, a, 'done', 'L1');
    expect((await suivant(join(dir, '..'), a)).next).toBeNull();
    await cad(dir, a, 'done', 'L746');
    expect((await suivant(join(dir, '..'), a)).next).toMatchObject({ lot: 'L2' });
    const tour = (await cad(join(dir, '..'), '2026-12-13T09:00:00Z', 'lead', 'tour')).out;
    expect(tour).toContain('après L746 (fait le 2026-12-10)');
  });
});

describe('L1290 C4 — le passage suivant repart de zéro', () => {
  /** Un passage relu et clos le 30-12 à 12 h, puis démarré à nouveau le 29-01 à 9 h. */
  async function second(): Promise<{ dir: string; vieux: string }> {
    const dir = seul(L746, REVUE);
    await cad(dir, '2026-12-30T09:00:00Z', 'start', 'L746');
    const vieux = commit(dir, 'chore(L746): décembre', '2026-12-30T10:00:00Z', 'a.txt');
    await cad(dir, '2026-12-30T11:00:00Z', 'review', 'L746', 'conforme');
    await cad(dir, '2026-12-30T12:00:00Z', 'done', 'L746');
    commit(dir, 'plan: L746 terminé', '2026-12-30T12:01:00Z');
    return { dir, vieux };
  }
  const debut = '2027-01-29T09:00:00Z';

  it('raf start marche ; raf review ne compte que les commits du passage, et done exige leur revue à eux', async () => {
    const { dir } = await second();
    expect((await cad(dir, debut, 'start', 'L746')).code).toBe(0);
    expect(L(dir)).toMatchObject({ status: 'doing', started: '2027-01-29' });
    // sans travail neuf, rien à relire : les commits de décembre ne sont pas réclamés
    const vide = await cad(dir, '2027-01-29T09:10:00Z', 'review', 'L746');
    expect(vide.out + vide.err).not.toContain('décembre');
    commit(dir, 'chore(L746): janvier', '2027-01-29T10:00:00Z', 'b.txt');
    const refus = await cad(dir, '2027-01-29T11:00:00Z', 'done', 'L746');
    expect(refus.code).not.toBe(0);
    expect(refus.err).toMatch(/1 commit/);
    await cad(dir, '2027-01-29T11:00:00Z', 'review', 'L746', 'conforme');
    expect(ligne(await cad(dir, '2027-01-29T12:00:00Z', 'done', 'L746'))).toBe('L746 → todo, passage du 2027-01-29 fait — prochain dans 30 j');
  });

  it('un commit écrit après la clôture reste du passage clos, comme un rebase de celui d\'avant ; à l\'échéance, ou le passage rouvert, il est du suivant', async () => {
    const { dir, vieux } = await second();
    commit(dir, 'chore(L746): le soir', '2026-12-30T18:00:00Z', 'b.txt');
    git(dir, 'branch', 'copie', `${vieux}~1`);
    git(dir, 'checkout', '-q', 'copie');
    git(dir, 'cherry-pick', vieux);
    const relies = () => { const p = lePlan(dir); return (linkCommits(p.lots(), readCommits(dir), p.refs).byLot.get('L746') ?? []).map((c) => c.subject).filter((x) => !x.startsWith('plan:')); };
    const planClos = git(dir, 'show', 'main:.cadence/raf.yaml');
    writeFileSync(join(dir, '.cadence/raf.yaml'), `${planClos}\n`);
    expect(relies()).toEqual([]);
    git(dir, 'checkout', '-qf', 'main');
    expect(relies()).toEqual([]);
    commit(dir, 'chore(L746): la veille', '2027-01-28T10:00:00Z', 'b.txt');
    commit(dir, 'chore(L746): à l\'échéance', '2027-01-29T10:00:00Z', 'b.txt');
    expect(relies()).toEqual(['chore(L746): à l\'échéance']);
    // rouvert le jour même de sa clôture : ce qui suit est du passage rouvert, à l'heure près (`passed.at`)
    git(dir, 'reset', '-q', '--hard', 'HEAD~2');
    await cad(dir, '2026-12-30T19:00:00Z', 'start', 'L746');
    commit(dir, 'chore(L746): rouvert', '2026-12-30T20:00:00Z', 'b.txt');
    expect(relies()).toEqual(['chore(L746): rouvert', 'chore(L746): le soir']);
  });

  it('un --force sans revue laisse ses commits à relire au passage suivant', async () => {
    const dir = seul(L746, REVUE);
    await cad(dir, '2026-12-30T09:00:00Z', 'start', 'L746');
    commit(dir, 'chore(L746): pas relu', '2026-12-30T10:00:00Z', 'a.txt');
    expect((await cad(dir, '2026-12-30T12:00:00Z', 'done', 'L746', '--force')).code).toBe(0);
    expect(L(dir).passed).toEqual({ at: '2026-12-30T12:00:00.000Z', commits: '2026-12-30T09:59:59.999Z' });
    const refus = await cad(dir, '2027-01-29T11:00:00Z', 'done', 'L746');
    expect(refus.code).not.toBe(0);
    expect(refus.err).toMatch(/1 commit/);
  });

  it('un run du passage clos ne met pas le lot « en revue » ; un run du passage courant, si', async () => {
    const { dir } = await second();
    const parent = join(dir, '..'), runs = join(parent, '.cadence-run');
    mkdirSync(runs);
    const etat = (id: string, d: string) =>
      writeFileSync(join(runs, `x-${id}.json`), JSON.stringify({ id, repo: dir, lot: 'L746', etat: 'fini-sans-integration', debut: d, fin: d, branche: 'main' }));
    etat('vieux', '2026-12-30T09:30:00.000Z');
    expect((await suivant(parent, debut)).next).toMatchObject({ lot: 'L746' });
    expect(inReview(lePlan(dir), dir, ['L746'])).toEqual(new Map());
    etat('neuf', '2027-01-29T08:00:00.000Z');
    const s = await suivant(parent, debut);
    expect(s.next, JSON.stringify(s)).toBeNull();
    expect([...inReview(lePlan(dir), dir, ['L746']).keys()]).toEqual(['L746']);
  });

  it('un tour lu avant la clôture propose encore le lot : le plan relu au tirage l\'écarte', async () => {
    const dir = seul(), parent = join(dir, '..'), now = new Date('2026-12-30T10:00:00Z');
    const entries = leadTourEntries(parent, '2026-12-30');
    const tirer = () => prochainLot(parent, '2026-12-30', { cap: 3, env: { CADENCE_HOME: process.env.CADENCE_HOME }, now, entries }).next?.lot;
    expect(tirer()).toBe('L746');
    await cad(dir, now.toISOString(), 'done', 'L746');
    expect(tirer()).toBeUndefined();
  });

  it('`last:` posé à la main (l\'usage d\'avant, sans `passed:`) : les commits jusqu\'à la veille de l\'échéance sont du passage clos', () => {
    const dir = seul(L746 + '    last: 2026-12-15\n');
    commit(dir, 'chore(L746): ancien', '2026-12-15T09:00:00Z', 'a.txt');
    commit(dir, 'chore(L746): suite', '2026-12-16T09:00:00Z', 'b.txt');
    commit(dir, 'chore(L746): nouveau', '2027-01-14T09:00:00Z', 'b.txt');
    const { byLot } = linkCommits(lePlan(dir).lots(), readCommits(dir), lePlan(dir).refs);
    expect(byLot.get('L746')!.map((c) => c.subject)).toEqual(['chore(L746): nouveau']);
  });

  it('pre-push d\'un projet frère qui cite le lot : seul le commit du passage courant demande un verdict', async () => {
    const { dir } = await second();
    const ici = depot(join(dir, '..', 'voisin'), plan(lot('L1', 'À lui'), REVUE)), base = git(ici, 'rev-parse', 'HEAD');
    const push = async (sha: string) => {
      const err: string[] = [];
      const code = await run(['hook', 'pre-push', 'origin'], { cwd: ici, env: { RAF_TODAY: '2027-01-29', CADENCE_PUSH_UNGATED: '1' }, out: () => {}, err: (l) => err.push(l), now: () => new Date(debut), stdin: () => `refs/heads/main ${sha} refs/heads/main ${base}\n` });
      return { code, err: err.join('\n') };
    };
    expect(await push(commit(ici, 'chore(L746 cadence): décembre', '2026-12-30T08:00:00Z', 'a.txt'))).toMatchObject({ code: 0 });
    const r = await push(commit(ici, 'chore(L746 cadence): janvier', '2027-01-29T08:00:00Z', 'b.txt'));
    expect(r).toMatchObject({ code: 3 });
    expect(r.err).toContain('cadence:L746');
  });

  it('pre-push : un commit du passage clos ne demande plus de verdict, un commit du passage courant si', async () => {
    const { dir, vieux } = await second();
    const push = async (sha: string, base: string) => {
      const err: string[] = [];
      const code = await run(['hook', 'pre-push', 'origin'], { cwd: dir, env: { RAF_TODAY: '2027-01-29', CADENCE_PUSH_UNGATED: '1' }, out: () => {}, err: (l) => err.push(l), now: () => new Date(debut), stdin: () => `refs/heads/main ${sha} refs/heads/main ${base}\n` });
      return { code, err: err.join('\n') };
    };
    const base = git(dir, 'rev-parse', `${vieux}~1`);
    expect(await push(git(dir, 'rev-parse', 'HEAD'), base)).toMatchObject({ code: 0 });
    const neuf = commit(dir, 'chore(L746): janvier', '2027-01-29T08:00:00Z', 'b.txt');
    const r = await push(neuf, base);
    expect(r.code).toBe(3);
    expect(r.err).toContain(neuf.slice(0, 7));
    expect(r.err).not.toContain(vieux.slice(0, 7));
  });
});

describe('L1290 C5 — raf check signale une récurrence morte', () => {
  it('⚠ sans changer le code de sortie ; la commande conseillée relance le lot, dû 30 jours après sa clôture', async () => {
    const dir = seul(L746_MORT);
    const r = await cad(dir, '2026-12-10T09:00:00Z', 'check');
    expect(r.code).toBe(0);
    expect(r.out + r.err).toContain('L746 est récurrent (tous les 30 j) mais done : il ne reviendra plus — la relancer : raf todo L746 (ou l\'arrêter : raf todo L746 puis raf drop L746)');
    expect((await cad(dir, '2026-12-10T09:00:00Z', 'todo', 'L746')).code).toBe(0);
    expect(L(dir)).toMatchObject({ status: 'todo', last: '2026-11-17' });
    expect(L(dir).finished).toBeUndefined();
    expect(L(dir).notes.at(-1)?.text).toBe('récurrence relancée (était done depuis le 2026-11-17)');
    expect((await cad(dir, '2026-12-10T09:00:00Z', 'check')).out).not.toContain('L746');
    expect((await suivant(join(dir, '..'), '2026-12-16T09:00:00Z')).next).toBeNull();
    expect((await suivant(join(dir, '..'), '2026-12-17T09:00:00Z')).next).toMatchObject({ lot: 'L746' });
    expect((await cad(dir, '2026-12-17T09:00:00Z', 'drop', 'L746')).code).toBe(0);
  });

  it('avec un vrai écart à côté, le code reste celui de l\'écart ; un lot récurrent vivant ne sonne pas', async () => {
    const ecart = lot('L1', 'Cassé', 'after: [L99]');
    const sans = await cad(seul(ecart), '2026-12-10T09:00:00Z', 'check');
    const avec = await cad(seul(L746_MORT + ecart), '2026-12-10T09:00:00Z', 'check');
    expect(sans.code).not.toBe(0);
    expect(avec.code).toBe(sans.code);
    const vivant = await cad(seul(), '2026-12-30T09:00:00Z', 'check');
    expect(vivant.out + vivant.err).not.toContain('reviendra plus');
  });
});

describe('L1290 C6 — les comptes excluent les récurrents', () => {
  it('l\'avancement d\'un projet ne bouge pas, que son lot récurrent soit échu, démarré ou refait', async () => {
    const dir = seul(L746 + lot('L1', 'Un') + lot('L2', 'Deux')), parent = join(dir, '..'), a = '2026-12-30T09:00:00Z';
    await cad(dir, a, 'done', 'L1');
    const avancement = async () => JSON.parse((await cad(parent, a, 'lead', 'tour', '--json')).out)[0].progress;
    const echu = await avancement();
    expect(echu).toMatchObject({ done: 1, doing: 0, todo: 1 });
    await cad(dir, a, 'start', 'L746');
    expect(await avancement()).toEqual(echu);
    await cad(dir, a, 'done', 'L746');
    expect(await avancement()).toEqual(echu);
  });
});

describe('L1290 C2, C7 — la doc dit ce que le programme fait', () => {
  const doc = readFileSync(join(import.meta.dirname, '../docs/raf.md'), 'utf8');

  it('docs/raf.md : la ligne --every et la section citent raf done, seul raf drop arrête, et les sorties citées sont les vraies', async () => {
    const every = doc.split('\n').find((l) => l.startsWith('| `raf add "title" --every <days>`'));
    expect(every).toContain('`raf done <id>` ends the pass and puts the lot back to `todo`');
    expect(every).toContain('only `raf drop <id>` stops the recurrence');
    expect(doc).toContain('**`raf drop <id>`** is the only way to stop the recurrence.');
    const dir = seul(), tour = await cad(join(dir, '..'), '2026-12-30T09:00:00Z', 'lead', 'tour');
    const du = tour.out.split('\n').find((l) => l.startsWith('⚠') && l.includes('récurrent'))!;
    expect(doc).toContain(`\`${du.replace(/(?<=: L746 ).*(?= \(dû depuis)/, '<titre>')}\``);
    expect(doc).toContain(`\`${ligne(await cad(dir, '2026-12-30T12:00:00Z', 'done', 'L746'))}\``);
  });
});
