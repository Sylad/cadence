import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { passage } from '../src/lead/moteur.js';
import { ecrireEtat, lireEtat, lireJournal } from '../src/lead/moteur-etat.js';
import { fichierRevue } from '../src/lead/moteur-revues.js';
import type { Cli } from '../src/lead/moteur-integration.js';
import { tempDir, testPackage } from './helpers.js';

// L1167/t4 (D-66) : avec lead.salon: on, le moteur intègre une revue conforme — commits de la branche du run reportés sur main, tests ciblés,
// raf review + raf done, plan commité — et n'envoie au salon que « INTÉGRÉ … » ou « SUITE … au lead » (main remis à son état d'avant).

let home: string;
beforeEach(() => {
  home = tempDir();
});

const T0 = new Date('2026-12-12T10:00:00Z');
const plus = (min: number): Date => new Date(T0.getTime() + min * 60_000);
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
const g = (cwd: string, ...a: string[]): string => execFileSync('git', [...ID, ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const env = (): NodeJS.ProcessEnv => ({
  HOME: home, CADENCE_HOME: home, RAF_TODAY: '2026-12-12', PATH: process.env.PATH,
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
});

/** raf et cadence du paquet jetable construit depuis src/ (bin/*.js importe dist/). */
const cli: Cli = (bin, args, cwd, e) => {
  const r = spawnSync(process.execPath, [join(testPackage(), 'bin', `${bin}.js`), ...args], { cwd, env: e, encoding: 'utf8' });
  return { code: r.status ?? 1, sortie: `${r.stdout}${r.stderr}` };
};

/** Le dossier parent au salon (ou non), un projet `alpha` au lot L1 démarré ; sa porte rejoue un test ciblé rouge s'il contient « ROUGE ». */
async function parent(salon = 'on'): Promise<{ p: string; depot: string }> {
  const p = tempDir();
  writeFileSync(join(p, 'etat.json'), '[]');
  writeFileSync(join(p, 'cadence.yaml'), ['lead:', `  salon: ${salon}`, 'moteur:', '  machines:',
    "    - { id: m1, places: 1, lancer: 'true', etat: 'cat etat.json' }", ''].join('\n'));
  const depot = join(p, 'alpha');
  mkdirSync(depot);
  await run(['init', '--project', 'alpha', '--no-hook'], { cwd: depot, env: env(), out: () => {}, err: () => {}, now: () => T0 });
  appendFileSync(join(depot, 'cadence.yaml'), '\nporte:\n  test: "true"\n  testReplay: "! grep -l ROUGE {files}"\n');
  const plan = Plan.load(join(depot, '.cadence/raf.yaml'));
  plan.add('alpha un', '2026-12-12', { estimate: 1 });
  plan.save();
  g(depot, 'init', '-q', '-b', 'main');
  g(depot, 'add', '-A');
  g(depot, 'commit', '-qm', 'init');
  return { p, depot };
}

/** La branche du run, un commit du lot (fichier `nom`, contenu `contenu`) au-delà de main ; rend son sha. */
function brancheDuRun(depot: string, nom: string, contenu: string): string {
  const wt = join(tempDir(), 'wt');
  g(depot, 'worktree', 'add', '-q', '-b', 'cadence/run-r-alpha', wt);
  writeFileSync(join(wt, nom), contenu);
  g(wt, 'add', nom);
  g(wt, 'commit', '-qm', 'feat(L1): x');
  return g(wt, 'rev-parse', 'HEAD');
}

/** L'état du moteur où la revue jetable du lot fini a rendu `verdict` au sha `sha` (ce que moteur-revues.ts laisse). */
function revueRendue(depot: string, sha: string, verdict: string): void {
  ecrireEtat(home, { lances: [{ projet: 'alpha', lot: 'L1', machine: 'm1', a: T0.toISOString(), run: 'r-alpha', fini: plus(5).toISOString(), depot,
    revue: { a: plus(5).toISOString(), fichier: fichierRevue(depot, 'L1'), sha, pid: 1, verdict, fin: plus(6).toISOString() } }],
  refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [] });
}

const passe = (p: string): string[] => passage(p, '2026-12-12', { env: env(), now: plus(10), horloge: () => plus(10), home, lancerRevue: () => ({ pid: 1 }), cli });
const statut = (depot: string): string => readFileSync(join(depot, '.cadence/raf.yaml'), 'utf8').match(/id: L1\n(?:.*\n)*?\s+status: (\w+)/)![1]!;

describe('L1167/t4 — intégration d\'une revue conforme par le moteur', () => {
  it('conforme : commits reportés sur main, test ciblé vert, plan à done et commité, « INTÉGRÉ » au journal et au salon ; une seule fois', async () => {
    const { p, depot } = await parent();
    const sha = brancheDuRun(depot, 'x.test.ts', 'vert\n');
    revueRendue(depot, sha, 'conforme');
    const l = passe(p);
    const ligne = l.find((x) => x.startsWith('INTÉGRÉ'));
    expect(ligne, l.join('\n')).toMatch(/^INTÉGRÉ alpha:L1 : 1 commit\(s\) reporté\(s\) sur main [0-9a-f]{9}, 1 test\(s\) ciblé\(s\) verts, plan à done commité [0-9a-f]{9}$/);
    expect(g(depot, 'log', '--format=%s', '-3')).toMatch(/^plan: L1 terminé\nfeat\(L1\): x\ninit$/);
    expect(g(depot, 'status', '--porcelain', '--untracked-files=no')).toBe('');
    expect(statut(depot)).toBe('done');
    expect(readFileSync(join(depot, '.cadence/raf.yaml'), 'utf8')).toContain(`conforme : revue auto ${sha.slice(0, 9)} (.cadence/revues/alpha-L1.md), reporté sur main`);
    expect(lireJournal(home).filter((e) => e.type === 'integre')).toHaveLength(1);
    expect(lireEtat(home).lances[0]!.integration?.sha).toBe(g(depot, 'rev-parse', 'HEAD'));
    const court: string[] = [];
    await run(['lead', 'tour', '--court'], { cwd: p, env: env(), out: (x) => court.push(x), err: () => {}, now: () => plus(11) });
    expect(court).toContain(ligne);
    expect(passe(p).filter((x) => /^(INTÉGRÉ|SUITE)/.test(x))).toEqual([]);
  });

  it('test ciblé rouge : main remis à son état d\'avant, plan inchangé, « SUITE … au lead »', async () => {
    const { p, depot } = await parent();
    const avant = g(depot, 'rev-parse', 'HEAD');
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'ROUGE\n'), 'conforme');
    const l = passe(p);
    expect(l.find((x) => x.startsWith('SUITE')), l.join('\n')).toMatch(/^SUITE alpha:L1 au lead : tests ciblés rouges \(.*\) ; main remise à [0-9a-f]{9}$/);
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
    expect(g(depot, 'status', '--porcelain')).toBe('');
    expect(statut(depot)).not.toBe('done');
    expect(lireJournal(home).filter((e) => e.type === 'suite')).toHaveLength(1);
  });

  it('conflit au report : main remis à son état d\'avant, « SUITE … au lead »', async () => {
    const { p, depot } = await parent();
    const sha = brancheDuRun(depot, 'x.txt', 'branche\n');
    writeFileSync(join(depot, 'x.txt'), 'main\n');
    g(depot, 'add', 'x.txt');
    g(depot, 'commit', '-qm', 'chore: x sur main');
    const avant = g(depot, 'rev-parse', 'HEAD');
    revueRendue(depot, sha, 'conforme');
    expect(passe(p).find((x) => x.startsWith('SUITE'))).toMatch(/^SUITE alpha:L1 au lead : report de 1 commit\(s\) de [0-9a-f]{9} sur main en échec .* ; main remise à /);
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
    expect(g(depot, 'status', '--porcelain')).toBe('');
  });

  it('non conforme, ou lead.salon: off : rien n\'est intégré', async () => {
    for (const [salon, verdict] of [['on', 'non conforme'], ['off', 'conforme']] as const) {
      const { p, depot } = await parent(salon);
      const avant = g(depot, 'rev-parse', 'HEAD');
      revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), verdict);
      expect(passe(p).filter((x) => /^(INTÉGRÉ|SUITE)/.test(x))).toEqual([]);
      expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
      expect(lireEtat(home).lances[0]?.integration).toBeUndefined();
    }
  });
});
