import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { reap } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L1094 : cadence suivant ne propose pas un lot rendu en attente de revue — vécu 07-12, fonds-ecran L13 et avatar-pandora L88, finis et en revue
// mais restés `todo` au plan, relancés deux fois par le moteur de lots. Un lot neuf (tirable au tour) qu'un run non clos et non intégré a fait,
// ou dont des commits attendent la revue, n'est plus rendu : il est dit « pas à relancer », et le lot suivant du plan passe.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const T0 = new Date('2026-11-27T10:00:00Z');

async function cad(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-11-27', HOME: home, CADENCE_MAX_SESSIONS: '3' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => T0 });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un projet git `name` sous `parent`, ses lots tous `todo` ; rend son dossier. */
async function project(parent: string, name: string, titles: string[]): Promise<string> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, 'init', '--project', name, '--no-hook');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const t of titles) plan.add(t, '2026-11-27', { estimate: 1 });
  plan.save();
  commit(dir, 'plan initial');
  return dir;
}

/** L'état d'un run de `cadence run`, où run.ts l'écrit : `<dossier du dépôt>/.cadence-run/<dépôt>-<id>.json`. */
function runState(dir: string, id: string, lot: string, etat: string, o: { debut?: string; clos?: true; repo?: string } = {}) {
  const runs = join(dir, '..', '.cadence-run');
  mkdirSync(runs, { recursive: true });
  const state = { id, repo: o.repo ?? dir, lot, etat, debut: o.debut ?? '2026-11-27T09:00:00.000Z', ...(o.clos ? { clos: { date: '2026-11-27T09:30:00.000Z' } } : {}) };
  writeFileSync(join(runs, `${dir.split('/').at(-1)}-${id}.json`), JSON.stringify(state));
}

let n = 0;
function commit(dir: string, subject: string, body?: string) {
  writeFileSync(join(dir, `f${n++}.txt`), subject);
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', subject, ...(body ? ['-m', body] : [])], { cwd: dir });
}

type S = { next: { project: string; lot: string; kind: string } | null; reason?: string; waiting: { project: string; lot: string; reason: string }[] };
const suivant = async (parent: string): Promise<S> => JSON.parse((await cad(parent, 'suivant', '--json')).out) as S;

describe('L1094 — cadence suivant ne propose pas un lot en attente de revue', () => {
  it('un lot neuf au run rendu au lead (porte rouge) n\'est pas proposé : le suivant du plan passe, la raison dit comment le débloquer', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot rendu', 'Lot neuf']);
    runState(alpha, 'r1', 'L1', 'porte-rouge');
    const s = await suivant(p);
    expect(s.next).toMatchObject({ project: 'alpha', lot: 'L2', kind: 'neuf' });
    expect(s.waiting).toEqual([{ project: 'alpha', lot: 'L1', reason: "L1 attend la revue (run r1 rendu au lead (porte-rouge) : l'intégrer, ou cadence run --clore r1)" }]);
    const texte = (await cad(p, 'suivant')).out.split('\n');
    expect(texte[0]).toMatch(/^alpha:L2 · Lot neuf · neuf/);
    expect(texte).toContain("  pas à relancer alpha:L1 attend la revue (run r1 rendu au lead (porte-rouge) : l'intégrer, ou cadence run --clore r1)");
  });

  it('un run qui attend une réponse (ni fini ni intégré) retient aussi le lot : il se reprend par ce run', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot en question', 'Lot neuf']);
    runState(alpha, 'r2', 'L1', 'question');
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 attend la revue (run r2 en question, se reprend par ce run)');
  });

  it('des commits du lot sans revue, sans run : pas proposé ; une revue qui les couvre le rend de nouveau tirable ; un commit après la revue le retient', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot commité', 'Lot neuf']);
    commit(alpha, 'feat(L1): le travail');
    commit(alpha, 'fix(L1): la suite');
    let s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting).toEqual([{ project: 'alpha', lot: 'L1', reason: 'L1 attend la revue (2 commits non revus)' }]);
    // revue non conforme : le lot est à reprendre, il se relance
    expect((await cad(alpha, 'review', 'L1', 'non conforme : à reprendre')).code).toBe(0);
    commit(alpha, 'plan: revue de L1');
    s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L1', kind: 'neuf' });
    expect(s.waiting).toEqual([]);
    // un commit de plus après la revue : de nouveau en revue, un seul commit compté
    commit(alpha, 'fix(L1): reprise');
    s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 attend la revue (1 commit non revu)');
  });

  it('un lot seulement cité par le commit d\'un autre (corps, ou en passage dans le sujet) n\'est pas en revue', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot cité', 'Lot qui cite']);
    commit(alpha, 'docs: notes', 'voir L1 plus tard');
    commit(alpha, 'fix(L2): prépare le terrain de L1');
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L1', kind: 'neuf' });
    // L2, lui, a son commit : il attend la revue
    expect(s.waiting.map((w) => w.lot)).toEqual(['L2']);
  });

  it('un run clos (cadence run --clore) ne retient plus le lot', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot clos', 'Lot neuf']);
    runState(alpha, 'r1', 'L1', 'porte-rouge', { clos: true });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L1', kind: 'neuf' });
    expect(s.waiting).toEqual([]);
  });

  it('L1231 (remplace revue L1094 mineur) : un run intégré sans revue retient le lot, commit compté ou non ; une revue postérieure le libère', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot intégré commité', 'Lot intégré', 'Lot neuf']);
    runState(alpha, 'r1', 'L1', 'integre');
    runState(alpha, 'r2', 'L2', 'integre');
    commit(alpha, 'feat(L1): intégré par le run');
    // drawable() juge tous les lots du dépôt au premier appel : L1 et L2 retenus (#90 : L2, sans commit compté, se tirait), L3 proposé
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L3', kind: 'neuf' });
    expect(s.waiting).toEqual([
      { project: 'alpha', lot: 'L1', reason: 'L1 en revue (run r1 intégré, aucune revue depuis ; 1 commit non revu)' },
      { project: 'alpha', lot: 'L2', reason: 'L2 en revue (run r2 intégré, aucune revue depuis)' },
    ]);
  });

  it('séquence : le dernier run du lot décide — rendu puis relancé et clos : tirable ; clos puis relancé et rendu : retenu', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot relancé', 'Lot neuf']);
    runState(alpha, 'r1', 'L1', 'porte-rouge', { debut: '2026-11-27T08:00:00.000Z' });
    runState(alpha, 'r2', 'L1', 'conflit', { debut: '2026-11-27T09:00:00.000Z', clos: true });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1' });
    runState(alpha, 'r3', 'L1', 'sans-commit', { debut: '2026-11-27T09:30:00.000Z' });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toContain('run r3 rendu au lead (sans-commit)');
  });

  it('le run d\'un autre dépôt au même identifiant de lot ne retient pas le lot : il retient celui de son dépôt', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot alpha']);
    const beta = await project(p, 'beta', ['Lot beta']);
    runState(alpha, 'rb', 'L1', 'porte-rouge', { repo: beta });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ project: 'alpha', lot: 'L1', kind: 'neuf' });
    expect(s.waiting.map((w) => `${w.project}:${w.lot}`)).toEqual(['beta:L1']);
  });

  it('un projet dont le seul lot tirable est en revue : le projet suivant dans l\'ordre passe', async () => {
    const p = tempDir();
    writeFileSync(join(p, 'cadence.yaml'), 'priority:\n  - alpha\n  - beta\n');
    const alpha = await project(p, 'alpha', ['Lot rendu']);
    await project(p, 'beta', ['Lot beta']);
    runState(alpha, 'r1', 'L1', 'refus-integration');
    const s = await suivant(p);
    expect(s.next).toMatchObject({ project: 'beta', lot: 'L1' });
    expect(s.waiting.map((w) => `${w.project}:${w.lot}`)).toEqual(['alpha:L1']);
  });
});
