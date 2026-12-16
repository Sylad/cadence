import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { passage } from '../src/lead/moteur.js';
import { ecrireEtat, lireEtat, lireJournal } from '../src/lead/moteur-etat.js';
import { fichierRevue } from '../src/lead/moteur-revues.js';
import { rendu, type Cli } from '../src/lead/moteur-integration.js';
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
async function parent(salon = 'on', o: { tache?: boolean; deux?: boolean; heures?: string } = {}): Promise<{ p: string; depot: string }> {
  const p = tempDir();
  writeFileSync(join(p, 'etat.json'), '[]');
  writeFileSync(join(p, 'cadence.yaml'), ['lead:', `  salon: ${salon}`, 'moteur:', ...(o.heures ? [`  heures: ['${o.heures}']`] : []), '  machines:',
    "    - { id: m1, places: 1, lancer: 'true', etat: 'cat etat.json' }", ''].join('\n'));
  const depot = join(p, 'alpha');
  mkdirSync(depot);
  await run(['init', '--project', 'alpha', '--no-hook'], { cwd: depot, env: env(), out: () => {}, err: () => {}, now: () => T0 });
  appendFileSync(join(depot, 'cadence.yaml'), '\nporte:\n  test: "true"\n  testReplay: "! grep -l ROUGE {files}"\n');
  const plan = Plan.load(join(depot, '.cadence/raf.yaml'));
  plan.add('alpha un', '2026-12-12', { estimate: 1 });
  if (o.tache) plan.addTask('L1', 'alpha un, partie un');
  if (o.deux) plan.add('alpha deux', '2026-12-12', { estimate: 1 });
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
function revueRendue(depot: string, sha: string, verdict: string, lot = 'L1'): void {
  ecrireEtat(home, { lances: [{ projet: 'alpha', lot, machine: 'm1', a: T0.toISOString(), run: 'r-alpha', fini: plus(5).toISOString(), depot,
    revue: { a: plus(5).toISOString(), fichier: fichierRevue(depot, lot), sha, pid: 1, verdict, fin: plus(6).toISOString() } }],
  refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [] });
}

const passe = (p: string, o: { cli?: Cli; horloge?: Date } = {}): string[] =>
  passage(p, '2026-12-12', { env: env(), now: plus(10), horloge: () => o.horloge ?? plus(10), home, lancerRevue: () => ({ pid: 1 }), cli: o.cli ?? cli });
/** `cli`, où `pendant` joue juste après les tests ciblés (ce qui arrive au dépôt pendant qu'ils tournent). */
const cliAvec = (pendant: () => void): Cli => (bin, args, cwd, e) => {
  const r = cli(bin, args, cwd, e);
  if (bin === 'cadence' && args[0] === 'verify') pendant();
  return r;
};
/** « HH:MM » local de `d` décalé de `min` minutes (les heures ouvertes du moteur sont locales). */
const hhmm = (d: Date, min = 0): string => {
  const m = (((d.getHours() * 60 + d.getMinutes() + min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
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

  // L1104 : une revue non conforme récente est maintenant reportée et corrigée (test/moteur-corrections-l1104.test.ts) ; de plus de 12 h, rien
  it('non conforme de plus de 12 h, ou lead.salon: off : rien n\'est intégré', async () => {
    for (const [salon, verdict] of [['on', 'non conforme'], ['off', 'conforme']] as const) {
      const { p, depot } = await parent(salon);
      const avant = g(depot, 'rev-parse', 'HEAD');
      revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), verdict);
      expect(passe(p, { horloge: plus(24 * 60) }).filter((x) => /^(INTÉGRÉ|SUITE|CORRECTION)/.test(x))).toEqual([]);
      expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
      expect(lireEtat(home).lances[0]?.integration).toBeUndefined();
    }
  });

  it('revue 1 (1) : un commit plan: arrivé pendant les tests ciblés survit à un test rouge (revert ciblé), une modification non commitée aussi', async () => {
    const { p, depot } = await parent();
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'ROUGE\n'), 'conforme');
    const pendant = (): void => {
      writeFileSync(join(depot, 'notes.md'), 'du lead\n');
      g(depot, 'add', 'notes.md');
      g(depot, 'commit', '-qm', 'plan: du lead');
      writeFileSync(join(depot, 'notes.md'), 'du lead, pas encore commité\n');
    };
    const l = passe(p, { cli: cliAvec(pendant) });
    expect(l.find((x) => x.startsWith('SUITE')), l.join('\n')).toMatch(/^SUITE alpha:L1 au lead : tests ciblés rouges \(.*\) ; commits du lot annulés par revert sur main/);
    expect(g(depot, 'log', '--format=%s', '-3')).toMatch(/^Revert "feat\(L1\): x"\nplan: du lead\nfeat\(L1\): x$/);
    expect(existsSync(join(depot, 'x.test.ts'))).toBe(false);
    expect(readFileSync(join(depot, 'notes.md'), 'utf8')).toBe('du lead, pas encore commité\n');
    expect(statut(depot)).not.toBe('done');
  });

  it('revue 1 (2) : une sous-tâche intégrée a son plan commité après raf done', async () => {
    const { p, depot } = await parent('on', { tache: true });
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme', 'L1/t1');
    const l = passe(p);
    expect(l.find((x) => x.startsWith('INTÉGRÉ')), l.join('\n')).toMatch(/^INTÉGRÉ alpha:L1\/t1 : .*, plan à done commité [0-9a-f]{9}$/);
    expect(g(depot, 'status', '--porcelain', '--untracked-files=no')).toBe('');
    expect(g(depot, 'log', '--format=%s', '-2')).toMatch(/^plan: .*L1\/t1.*\nfeat\(L1\): x$/);
    expect(readFileSync(join(depot, '.cadence/raf.yaml'), 'utf8')).toMatch(/id: t1, title: "?alpha un, partie un"?, status: done/);
  });

  it('revue 1 (3) : l\'heure ouverte et les places sont relues après les intégrations, avant tout lancement', async () => {
    // places : un run arrivé sur m1 pendant les tests ciblés prend la seule place, L2 n'est pas lancé
    const a = await parent('on', { deux: true });
    revueRendue(a.depot, brancheDuRun(a.depot, 'x.test.ts', 'vert\n'), 'conforme');
    const occupe = (): void => writeFileSync(join(a.p, 'etat.json'), JSON.stringify([{ id: 'r-beta', projet: 'beta', lot: 'L9' }]));
    const la = passe(a.p, { cli: cliAvec(occupe) });
    expect(la.join('\n')).toContain('INTÉGRÉ alpha:L1');
    expect(la, la.join('\n')).toContain('machine m1 : 1/1 places prises');
    expect(la.filter((x) => x.startsWith('lancé'))).toEqual([]);
    // heure : ouverte au début du passage, fermée à la fin des intégrations
    const b = await parent('on', { deux: true, heures: `${hhmm(plus(10), -5)}-${hhmm(plus(10), 30)}` });
    revueRendue(b.depot, brancheDuRun(b.depot, 'x.test.ts', 'vert\n'), 'conforme');
    const lb = passe(b.p, { horloge: plus(70) });
    expect(lb.join('\n')).toContain('INTÉGRÉ alpha:L1');
    expect(lb, lb.join('\n')).toContain('machine m1 : 0/1 places prises — libre, heure fermée');
    expect(lb.filter((x) => x.startsWith('lancé'))).toEqual([]);
  });

  it('revue 1 (4) : plan non commité ou lot déjà done : refusé avant tout report, « SUITE … au lead »', async () => {
    const a = await parent();
    const avantA = g(a.depot, 'rev-parse', 'HEAD');
    revueRendue(a.depot, brancheDuRun(a.depot, 'x.test.ts', 'vert\n'), 'conforme');
    appendFileSync(join(a.depot, '.cadence/raf.yaml'), '# note du lead\n');
    expect(passe(a.p).find((x) => x.startsWith('SUITE'))).toBe('SUITE alpha:L1 au lead : plan .cadence/raf.yaml non commité : rien reporté');
    expect(g(a.depot, 'rev-parse', 'HEAD')).toBe(avantA);
    expect(readFileSync(join(a.depot, '.cadence/raf.yaml'), 'utf8')).toContain('# note du lead');

    const b = await parent();
    const plan = Plan.load(join(b.depot, '.cadence/raf.yaml'));
    plan.setStatus('L1', 'done', '2026-12-12', { force: true });
    plan.save();
    g(b.depot, 'commit', '-qam', 'plan: L1 terminé à la main');
    const avantB = g(b.depot, 'rev-parse', 'HEAD');
    revueRendue(b.depot, brancheDuRun(b.depot, 'x.test.ts', 'vert\n'), 'conforme');
    expect(passe(b.p).find((x) => x.startsWith('SUITE'))).toBe('SUITE alpha:L1 au lead : L1 déjà done au plan : rien reporté');
    expect(g(b.depot, 'rev-parse', 'HEAD')).toBe(avantB);
  });

  it('revue 2 (1) : plan modifié pendant les tests ciblés : ni raf ni « plan: … terminé », le plan laissé tel quel ; commit refusé : plan remis à l\'octet près', async () => {
    const a = await parent();
    const plan = join(a.depot, '.cadence/raf.yaml');
    revueRendue(a.depot, brancheDuRun(a.depot, 'x.test.ts', 'vert\n'), 'conforme');
    const la = passe(a.p, { cli: cliAvec(() => appendFileSync(plan, '# note du lead\n')) });
    expect(la.find((x) => x.startsWith('SUITE')), la.join('\n')).toMatch(/^SUITE alpha:L1 au lead : plan \.cadence\/raf\.yaml modifié pendant l'intégration, laissé tel quel ; main remise à /);
    expect(g(a.depot, 'log', '--format=%s', '-1')).toBe('init');
    expect(readFileSync(plan, 'utf8')).toMatch(/# note du lead\n$/);
    expect(statut(a.depot)).not.toBe('done');

    const b = await parent();
    const planB = join(b.depot, '.cadence/raf.yaml');
    revueRendue(b.depot, brancheDuRun(b.depot, 'x.test.ts', 'vert\n'), 'conforme');
    const avant = readFileSync(planB);
    writeFileSync(join(b.depot, '.git/hooks/pre-commit'), '#!/bin/sh\necho "raf: commit refusé" >&2\nexit 1\n', { mode: 0o755 });
    const lb = passe(b.p);
    expect(lb.find((x) => x.startsWith('SUITE')), lb.join('\n')).toMatch(/^SUITE alpha:L1 au lead : commit du plan refusé \(raf: commit refusé\) ; main remise à /);
    expect(readFileSync(planB).equals(avant)).toBe(true);
    expect(g(b.depot, 'status', '--porcelain', '--untracked-files=no')).toBe('');
  });

  it('revue 2 (2) : une intégration restée en cours (passage mort) : « SUITE … intégration interrompue », rien n\'est retenté', async () => {
    const { p, depot } = await parent();
    const avant = g(depot, 'rev-parse', 'HEAD');
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    const e = lireEtat(home);
    e.lances[0]!.enIntegration = { pid: 999999 };
    ecrireEtat(home, e);
    expect(passe(p).filter((x) => /^(INTÉGRÉ|SUITE)/.test(x))).toEqual(['SUITE alpha:L1 au lead : intégration interrompue, main contient peut-être les commits de L1']);
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
    const l = lireEtat(home).lances[0]!;
    expect(l.enIntegration).toBeUndefined();
    expect(l.integration?.suite).toMatch(/interrompue/);
    // pendant l'intégration, la marque est dans l'état
    const b = await parent();
    revueRendue(b.depot, brancheDuRun(b.depot, 'x.test.ts', 'vert\n'), 'conforme');
    let marque: unknown;
    passe(b.p, { cli: cliAvec(() => { marque = lireEtat(home).lances[0]!.enIntegration; }) });
    expect(marque).toMatchObject({ pid: process.pid });
    expect(lireEtat(home).lances[0]!.enIntegration).toBeUndefined();
  });

  it('revue 2 (3) : tests ciblés tués au délai : « hors délai », pas « rouges »', async () => {
    expect(rendu(spawnSync('sleep', ['5'], { encoding: 'utf8', timeout: 50 })).horsDelai).toBe(true);
    expect(rendu(spawnSync('false', [], { encoding: 'utf8' })).horsDelai).toBeUndefined();
    const { p, depot } = await parent();
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    const lent: Cli = (bin, args, cwd, e) => (bin === 'cadence' ? { code: 1, sortie: 'spawnSync ETIMEDOUT', horsDelai: true } : cli(bin, args, cwd, e));
    expect(passe(p, { cli: lent }).find((x) => x.startsWith('SUITE'))).toMatch(/^SUITE alpha:L1 au lead : tests ciblés hors délai \(spawnSync ETIMEDOUT\) ; main remise à /);
  });

  it('revue 2 (4) : l\'événement est daté à l\'heure de son écriture, pas du début du passage', async () => {
    const { p, depot } = await parent();
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    passe(p, { horloge: plus(40) });
    expect(lireJournal(home).find((e) => e.type === 'integre')?.a).toBe(plus(40).toISOString());
    expect(lireEtat(home).lances[0]!.integration?.a).toBe(plus(40).toISOString());
  });

  it('revue 2 (5) : lot dropped au plan : refusé avant tout report', async () => {
    const { p, depot } = await parent();
    const plan = Plan.load(join(depot, '.cadence/raf.yaml'));
    plan.setStatus('L1', 'dropped', '2026-12-12', { force: true });
    plan.save();
    g(depot, 'commit', '-qam', 'plan: L1 abandonné');
    const avant = g(depot, 'rev-parse', 'HEAD');
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    expect(passe(p).find((x) => x.startsWith('SUITE'))).toBe('SUITE alpha:L1 au lead : L1 déjà dropped au plan : rien reporté');
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
  });
});

describe('L1136 — lot qui cite le banc, intégré par le moteur', () => {
  /** Le titre de L1 cite le banc, commité. */
  const citeLeBanc = (depot: string): void => {
    const plan = Plan.load(join(depot, '.cadence/raf.yaml'));
    plan.setTitle('L1', 'alpha un, vérifié sur le banc', '2026-12-12');
    plan.save();
    g(depot, 'commit', '-qam', 'plan: L1 titre');
  };
  const raf = async (depot: string, ...argv: string[]): Promise<{ code: number; err: string }> => {
    const err: string[] = [];
    try {
      return { code: await run(argv, { cwd: depot, env: env(), out: () => {}, err: (x) => err.push(x), now: () => plus(20) }), err: err.join('\n') };
    } catch (e) {
      return { code: 1, err: (e as Error).message };
    }
  };

  it('banc dû : code reporté et gardé, plan non touché (ni revue ni done), « SUITE … banc dû » une fois ; le lead joue la ligne, le lot se clôt', async () => {
    const { p, depot } = await parent();
    citeLeBanc(depot);
    const sha = brancheDuRun(depot, 'x.test.ts', 'vert\n');
    // main avance pendant le run : le report fait un nouveau commit, autre que celui de la branche relue
    writeFileSync(join(depot, 'autre.txt'), 'autre\n');
    g(depot, 'add', 'autre.txt');
    g(depot, 'commit', '-qm', 'chore: autre');
    revueRendue(depot, sha, 'conforme');
    const plan = readFileSync(join(depot, '.cadence/raf.yaml'), 'utf8');
    const l = passe(p);
    const tete = g(depot, 'rev-parse', 'HEAD');
    const ligne = l.find((x) => x.startsWith('SUITE'));
    expect(ligne, l.join('\n')).toMatch(new RegExp(`^SUITE alpha:L1 au lead : banc dû — 1 commit\\(s\\) reporté\\(s\\) sur main ${tete.slice(0, 9)}, 1 test\\(s\\) ciblé\\(s\\) verts, plan non touché ; `
      + `L1 cite le banc .* jouer le banc au commit ${tete.slice(0, 12)}, puis raf note L1 "banc ${tete.slice(0, 12)} : <ce que le banc a montré>" ; `
      + 'puis raf review L1 "conforme : revue auto .*" et raf done L1$'));
    expect(g(depot, 'log', '--format=%s', '-1')).toBe('feat(L1): x');
    expect(tete).not.toBe(sha);
    expect(readFileSync(join(depot, '.cadence/raf.yaml'), 'utf8')).toBe(plan);
    expect(statut(depot)).not.toBe('done');
    expect(lireEtat(home).lances[0]!.integration).toMatchObject({ sha: tete, suite: expect.stringMatching(/^banc dû/) });
    expect(l.some((x) => x.startsWith('INTÉGRÉ'))).toBe(false);
    expect(passe(p).filter((x) => /^(INTÉGRÉ|SUITE)/.test(x))).toEqual([]);
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(tete);
    // la preuve au sha de la branche du run (avant report) ne vaut pas : le banc se joue sur le code intégré
    expect((await raf(depot, 'note', 'L1', `banc ${sha} : vert sur la branche du run`)).code).toBe(0);
    expect((await raf(depot, 'done', 'L1')).err).toContain(`le dernier commit du lot est ${tete.slice(0, 12)}`);
    expect((await raf(depot, 'note', 'L1', `banc ${tete.slice(0, 12)} : 12/12 verts`)).code).toBe(0);
    const verdict = ligne!.match(/raf review L1 "([^"]+)"/)![1]!;
    expect((await raf(depot, 'review', 'L1', verdict)).code).toBe(0);
    const done = await raf(depot, 'done', 'L1');
    expect(done.err).toBe('');
    expect(statut(depot)).toBe('done');
  });

  it('une sous-tâche d\'un lot qui cite le banc s\'intègre comme avant : raf done du lot parent tient la garde', async () => {
    const { p, depot } = await parent('on', { tache: true });
    citeLeBanc(depot);
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme', 'L1/t1');
    expect(passe(p).find((x) => x.startsWith('INTÉGRÉ'))).toMatch(/^INTÉGRÉ alpha:L1\/t1 : /);
  });
});
