import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { unreviewedCommits } from '../src/plan/audit.js';
import { leadTourEntries } from '../src/lead/lead.js';
import { prochainLot } from '../src/lead/suivant.js';
import { garderRunsVus, lireRunsVus } from '../src/lead/finis-vus.js';
import { reap } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// Revue L1094 (12-12, et second avis) : cadence suivant reproposait encore un lot dont le travail attend le lead — commits restés sur une branche
// locale (run délégué rendu sur `<machine>/<lot>`), run lancé depuis un worktree, revue conforme posée sans `raf done`, liste des tirables lue avant
// que le lead passe le lot à done, run distant fini dont la machine ne répond plus. Et deux diffs qui ne diffèrent que par l'indentation avaient
// le même patch-id : la revue de l'un couvrait l'autre.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const T0 = new Date('2026-11-27T10:00:00Z');

async function cad(dir: string, argv: string[], now = T0) {
  const out: string[] = [];
  const err: string[] = [];
  const env = { RAF_TODAY: '2026-11-27', HOME: home, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '3' };
  const code = await run(argv, { cwd: dir, env, out: (l) => out.push(l), err: (l) => err.push(l), now: () => now });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const git = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' }).trim();

async function project(parent: string, name: string, titles: string[]): Promise<string> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, ['init', '--project', name, '--no-hook']);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  for (const t of titles) plan.add(t, '2026-11-27', { estimate: 1 });
  plan.save();
  commit(dir, 'plan initial');
  return dir;
}

let n = 0;
/** Un commit `subject` ; `file`/`content` : le fichier qu'il écrit (un fichier neuf sinon). */
function commit(dir: string, subject: string, file?: string, content?: string): string {
  if (file) writeFileSync(join(dir, file), content ?? '');
  else writeFileSync(join(dir, `f${n++}.txt`), subject);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', subject);
  return git(dir, 'rev-parse', 'HEAD');
}

function review(dir: string, lot: string, verdict: string, sha: string | null) {
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  plan.recordReview(lot, verdict, '2026-11-27', sha);
  plan.save();
  commit(dir, `plan: revue de ${lot}`);
}

function runState(dir: string, id: string, lot: string, etat: string, extra: Record<string, unknown> = {}) {
  const runs = join(dir, '..', '.cadence-run');
  mkdirSync(runs, { recursive: true });
  writeFileSync(join(runs, `x-${id}.json`), JSON.stringify({ id, repo: dir, lot, etat, debut: '2026-11-27T09:00:00.000Z', ...extra }));
}

type S = { next: { project: string; lot: string; kind: string } | null; reason?: string; waiting: { project: string; lot: string; reason: string }[] };
const suivant = async (parent: string, now = T0): Promise<S> => JSON.parse((await cad(parent, ['suivant', '--json'], now)).out) as S;

describe('revue L1094 majeur 1 — commits du lot sur une branche locale non intégrée', () => {
  it('un run délégué rendu sur dark-blue/L1 (commits hors de HEAD) retient le lot et nomme la branche ; la branche retirée, il se tire', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot rendu ailleurs', 'Lot neuf']);
    git(alpha, 'checkout', '-q', '-b', 'dark-blue/L1');
    commit(alpha, 'feat(L1): le travail');
    commit(alpha, 'fix(L1): la suite');
    git(alpha, 'checkout', '-q', 'main');
    let s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting).toEqual([{ project: 'alpha', lot: 'L1', reason: 'L1 attend la revue (2 commits sur la branche dark-blue/L1, ni revus ni intégrés)' }]);
    git(alpha, 'branch', '-q', '-D', 'dark-blue/L1');
    s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L1', kind: 'neuf' });
    expect(s.waiting).toEqual([]);
  });

  it('une branche dont chaque commit a sa copie dans HEAD (intégrée par rebase, branche laissée) ne retient pas le lot', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot intégré', 'Lot neuf']);
    git(alpha, 'checkout', '-q', '-b', 'dark-blue/L1');
    const a = commit(alpha, 'feat(L1): le travail', 'a.txt', 'a\n');
    git(alpha, 'checkout', '-q', 'main');
    commit(alpha, 'chore: autre chose');
    git(alpha, 'cherry-pick', a);
    review(alpha, 'L1', 'non conforme : à reprendre', git(alpha, 'rev-parse', 'HEAD'));
    const s = await suivant(p);
    expect(s.waiting).toEqual([]);
    expect(s.next).toMatchObject({ lot: 'L1', kind: 'neuf' });
  });

  it('deux diffs qui ne diffèrent que par l\'indentation (Python : dans le if, ou sans condition) ne sont pas la copie l\'un de l\'autre', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot python', 'Lot neuf']);
    commit(alpha, 'chore: base', 'a.py', 'if c:\n    pass\n');
    git(alpha, 'checkout', '-q', '-b', 'dark-blue/L1');
    commit(alpha, 'feat(L1): dans le if', 'a.py', 'if c:\n    pass\n    run()\n');
    git(alpha, 'checkout', '-q', 'main');
    const main = commit(alpha, 'feat(L1): sans condition', 'a.py', 'if c:\n    pass\nrun()\n');
    review(alpha, 'L1', 'non conforme : à reprendre', main);
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 attend la revue (1 commit sur la branche dark-blue/L1, ni revu ni intégré)');
  });

  it('une branche relue non conforme en entier rend le lot tirable ; relue conforme, il attend son intégration', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot sur branche', 'Lot neuf']);
    git(alpha, 'checkout', '-q', '-b', 'mini-blue/L1');
    const tip = commit(alpha, 'feat(L1): le travail');
    git(alpha, 'checkout', '-q', 'main');
    review(alpha, 'L1', 'non conforme : à reprendre', tip);
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1' });
    review(alpha, 'L1', 'conforme', tip);
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 attend la revue (1 commit sur la branche mini-blue/L1, relu, à intégrer)');
  });
});

describe('revue L1094 majeur 1 — runs lancés depuis un worktree du dépôt', () => {
  it('un run dont le repo est un worktree du dépôt (.bb-alpha-L1) retient le lot ; celui d\'un autre dépôt, non', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot du worktree', 'Lot neuf']);
    const beta = await project(p, 'beta', ['Lot beta']);
    const wt = join(p, '.bb-alpha-L1');
    git(alpha, 'worktree', 'add', '-q', '-b', 'bb/L1', wt);
    runState(alpha, 'r1', 'L1', 'porte-rouge', { repo: wt });
    runState(beta, 'r2', 'L1', 'porte-rouge', { repo: join(p, '.bb-gamma-L1'), depot: join(p, 'gamma') });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ project: 'alpha', lot: 'L2' });
    expect(s.waiting).toEqual([{ project: 'alpha', lot: 'L1', reason: "L1 attend la revue (run r1 rendu au lead (porte-rouge) : l'intégrer, ou cadence run --clore r1)" }]);
  });

  it('worktree retiré : le champ depot (L1140) rattache encore le run au dépôt', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot du worktree', 'Lot neuf']);
    runState(alpha, 'r1', 'L1', 'conflit', { repo: join(p, '.bb-alpha-L1'), depot: alpha });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L2' });
    runState(alpha, 'r1', 'L1', 'conflit', { repo: join(p, '.bb-alpha-L1') });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1' });
  });
});

describe('revue L1094 majeur 2 — seule une revue non conforme rend le lot tirable', () => {
  it('revue conforme couvrant tout, raf done pas encore passé : retenu ; non conforme : tirable ; indécise : retenu', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot relu', 'Lot neuf']);
    const sha = commit(alpha, 'feat(L1): le travail');
    review(alpha, 'L1', 'conforme', sha);
    let s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting).toEqual([{ project: 'alpha', lot: 'L1', reason: 'L1 relu conforme : à clore (raf done L1) ou à livrer, pas à relancer' }]);
    review(alpha, 'L1', 'non conforme : défaut majeur', sha);
    s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L1' });
    review(alpha, 'L1', 'indécis : à revoir', sha);
    s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 relu sans verdict tranché (« indécis : à revoir ») : à trancher, pas à relancer');
  });

  it('un lot sans revue ni commit ni run reste tirable (aucune retenue sans travail)', async () => {
    const p = tempDir();
    await project(p, 'alpha', ['Lot vierge']);
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1', kind: 'neuf' });
  });
});

describe('revue L1094 (second avis) — patch-id d\'une revue faite sur la branche du run', () => {
  it('la revue d\'un ajout indenté ne couvre pas l\'ajout sans condition rebasé sur main : il reste à relire', async () => {
    const dir = tempDir();
    git(dir, 'init', '-q', '-b', 'main');
    commit(dir, 'chore: base', 'a.py', 'if c:\n    pass\n');
    git(dir, 'checkout', '-q', '-b', 'run');
    const relu = commit(dir, 'feat(L1): dans le if', 'a.py', 'if c:\n    pass\n    run()\n');
    git(dir, 'checkout', '-q', 'main');
    commit(dir, 'feat(L1): sans condition', 'a.py', 'if c:\n    pass\nrun()\n');
    mkdirSync(join(dir, '.cadence'), { recursive: true });
    await cad(dir, ['init', '--project', 'x', '--no-hook']);
    const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
    plan.add('Lot python', '2026-11-20', { estimate: 1 });
    plan.recordReview('L1', 'conforme', '2026-11-27', relu);
    plan.save();
    expect(unreviewedCommits(Plan.load(join(dir, '.cadence/raf.yaml')), dir, 'L1').map((c) => c.subject)).toEqual(['feat(L1): sans condition']);
  });

  it('témoin : la copie exacte (même indentation) est couverte', async () => {
    const dir = tempDir();
    git(dir, 'init', '-q', '-b', 'main');
    commit(dir, 'chore: base', 'a.py', 'if c:\n    pass\n');
    git(dir, 'checkout', '-q', '-b', 'run');
    const relu = commit(dir, 'feat(L1): dans le if', 'a.py', 'if c:\n    pass\n    run()\n');
    git(dir, 'checkout', '-q', 'main');
    commit(dir, 'feat(L1): dans le if', 'a.py', 'if c:\n    pass\n    run()\n');
    await cad(dir, ['init', '--project', 'x', '--no-hook']);
    const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
    plan.add('Lot python', '2026-11-20', { estimate: 1 });
    plan.recordReview('L1', 'conforme', '2026-11-27', relu);
    plan.save();
    expect(unreviewedCommits(Plan.load(join(dir, '.cadence/raf.yaml')), dir, 'L1')).toEqual([]);
  });
});

describe('revue L1094 (second avis) — runs sans travail, runs finis sans intégration', () => {
  it('un run refusé au lancement (environnement périmé, aucune session) ne retient pas le lot ; périmé après une session, si', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot refusé', 'Lot neuf']);
    runState(alpha, 'r1', 'L1', 'environnement-perime', { perime_au_lancement: true });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1' });
    runState(alpha, 'r1', 'L1', 'plafond-cout', { plafond: { au_lancement: true } });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1' });
    runState(alpha, 'r1', 'L1', 'environnement-perime');
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toContain('rendu au lead (environnement-perime)');
  });

  it('un run fini sans intégration dit que sa branche attend la revue et l\'intégration, pas « se reprend par ce run »', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot sans intégration', 'Lot neuf']);
    runState(alpha, 'r1', 'L1', 'fini-sans-integration', { branche: 'cadence/run-r1' });
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 attend la revue (run r1 fini sans intégration : branche cadence/run-r1 à revoir puis intégrer)');
  });
});

describe('revue L1094 (second avis) — liste des tirables lue avant un changement du plan', () => {
  it('le tour calculé avant que le lead passe L1 à done ne fait plus proposer L1 comme neuf', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot fermé entre-temps', 'Lot neuf']);
    const entries = leadTourEntries(p, '2026-11-27');
    const plan = Plan.load(join(alpha, '.cadence/raf.yaml'));
    plan.setStatus('L1', 'done', '2026-11-27', { force: true });
    plan.save();
    const s = prochainLot(p, '2026-11-27', { cap: 3, env: { HOME: home }, now: T0, entries });
    expect(s.next).toMatchObject({ lot: 'L2' });
    // témoin : sans changement, la même liste propose L1
    const avant = await project(tempDir(), 'beta', ['Lot', 'Autre']);
    const s2 = prochainLot(join(avant, '..'), '2026-11-27', { cap: 3, env: { HOME: home }, now: T0, entries: leadTourEntries(join(avant, '..'), '2026-11-27') });
    expect(s2.next).toMatchObject({ lot: 'L1' });
  });
});

describe('revue L1094 (second avis) — run distant fini, machine devenue illisible', () => {
  function parent(): string {
    const p = tempDir();
    writeFileSync(join(p, 'cadence.yaml'), [
      'moteur:', '  machines:',
      "    - id: dark", "      lancer: 'true'", "      etat: 'cat etat-dark.json'",
    ].join('\n') + '\n');
    return p;
  }

  it('le run fini vu au dernier relevé retient encore le lot quand la sonde échoue ; sans relevé gardé, le lot se tire', async () => {
    const p = parent();
    await project(p, 'alpha', ['Lot fini ailleurs', 'Lot neuf']);
    // machine illisible sans relevé gardé : rien ne retient L1
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1' });
    writeFileSync(join(p, 'etat-dark.json'), JSON.stringify({ runs: [{ run: 'r9', projet: 'alpha', lot: 'L1', fini: true }] }));
    expect((await suivant(p, new Date('2026-11-27T10:01:00Z'))).next).toMatchObject({ lot: 'L2' });
    writeFileSync(join(p, 'etat-dark.json'), 'pas du json');
    expect((await suivant(p, new Date('2026-11-27T10:02:00Z'))).next).toMatchObject({ lot: 'L2' });
    // relue sans le run (le lead l'a intégré ou retiré) : le relevé gardé est remplacé, L1 se tire de nouveau même si la machine retombe
    writeFileSync(join(p, 'etat-dark.json'), JSON.stringify({ runs: [] }));
    expect((await suivant(p, new Date('2026-11-27T10:03:00Z'))).next).toMatchObject({ lot: 'L1' });
    writeFileSync(join(p, 'etat-dark.json'), 'pas du json');
    expect((await suivant(p, new Date('2026-11-27T10:04:00Z'))).next).toMatchObject({ lot: 'L1' });
  });

  it('un run que le lead a fait oublier au moteur (runsIgnores) ne retient pas le lot depuis le relevé gardé', async () => {
    const p = parent();
    await project(p, 'alpha', ['Lot fini ailleurs', 'Lot neuf']);
    writeFileSync(join(p, 'etat-dark.json'), JSON.stringify({ runs: [{ run: 'r9', projet: 'alpha', lot: 'L1', fini: true }] }));
    await suivant(p);
    writeFileSync(join(p, 'etat-dark.json'), 'pas du json');
    mkdirSync(join(home, 'moteur'), { recursive: true });
    writeFileSync(join(home, 'moteur', 'etat.json'), JSON.stringify({ runsIgnores: ['r9'] }));
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1' });
  });

  it('une lecture commencée avant une autre, finie après, n\'écrase pas le relevé plus récent ; deux machines ne s\'effacent pas', () => {
    const recent = { lu: '2026-11-27T10:05:00.000Z', runs: [] };
    const ancien = { lu: '2026-11-27T10:01:00.000Z', runs: [{ cle: 'alpha:L1', quoi: 'run L1 fini sur dark' }] };
    expect(garderRunsVus(home, new Map([['dark', recent]]))).toBe(true);
    expect(garderRunsVus(home, new Map([['dark', ancien], ['mini', ancien]]))).toBe(true);
    const vus = lireRunsVus(home);
    expect(vus.get('dark')).toEqual(recent);
    expect(vus.get('mini')).toEqual(ancien);
    const plusRecent = { lu: '2026-11-27T10:06:00.000Z', runs: [] };
    garderRunsVus(home, new Map([['mini', plusRecent]]));
    expect(lireRunsVus(home).get('mini')).toEqual(plusRecent);
  });

  it('verrou tenu par un vivant : rien n\'est écrit (rend false) ; porteur mort : le verrou est repris', () => {
    const verrou = join(home, 'moteur', 'runs-vus.verrou');
    mkdirSync(join(home, 'moteur'), { recursive: true });
    writeFileSync(verrou, JSON.stringify({ pid: process.pid }));
    const r = { lu: '2026-11-27T10:05:00.000Z', runs: [] };
    expect(garderRunsVus(home, new Map([['dark', r]]))).toBe(false);
    expect(existsSync(join(home, 'moteur', 'runs-vus.json'))).toBe(false);
    writeFileSync(verrou, JSON.stringify({ pid: 2 ** 22 + 7 }));
    expect(garderRunsVus(home, new Map([['dark', r]]))).toBe(true);
    expect(JSON.parse(readFileSync(join(home, 'moteur', 'runs-vus.json'), 'utf8'))).toEqual({ dark: r });
    expect(existsSync(verrou)).toBe(false);
  });
});
