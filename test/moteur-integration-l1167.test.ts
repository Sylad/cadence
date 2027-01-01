import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { passage } from '../src/lead/moteur.js';
import { ecrireEtat, lireEtat, lireJournal } from '../src/lead/moteur-etat.js';
import { fichierRevue, revueRefaite, verrouDe, type LancerRevue } from '../src/lead/moteur-revues.js';
import { rendu, type Cli } from '../src/lead/moteur-integration.js';
import { blocSousLots } from '../scripts/echanges-ia.mjs';
import { releaseLock, takeLock } from '../src/porte/lock.js';
import { processStart } from '../src/proc.js';
import { GEL_TTL_MS, poserGel } from '../src/repo/gel-release.js';
import { sharedStateDir } from '../src/session/state.js';
import { writeRun } from './creneaux-libres-commun-l598.js';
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
  refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [] }); revueAuFichier(depot, lot, sha, verdict);
}

const passe = (p: string, o: { cli?: Cli; horloge?: Date; lancerRevue?: LancerRevue } = {}): string[] =>
  passage(p, '2026-12-12', { env: env(), now: plus(10), horloge: () => o.horloge ?? plus(10), home, lancerRevue: o.lancerRevue ?? (() => ({ pid: 1 })), cli: o.cli ?? cli });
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
    // L1363 : la ligne du journal dit le refus d'intégration et le dossier du projet (lus par cadence inquisition, sans deviner d'après le nom)
    expect(lireJournal(home).filter((e) => e.type === 'suite')).toMatchObject([{ projet: 'alpha', lot: 'L1', refus: 'integration', dossier: a.depot }]);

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

  // L1251 (C8) : donnée réelle, templates/inventaire.json du dépôt (11 éléments) — le refus de raf done s'écrit sur plusieurs lignes, la
  // dernière est son remède ; la cause rendue au lead est le refus lui-même.
  it('L1251 : lot de maquette sans lot de construction — raf done refuse, le moteur rend la cause en « SUITE », main remise, plan inchangé', async () => {
    const { p, depot } = await parent();
    mkdirSync(join(depot, 'templates'));
    copyFileSync(join(__dirname, '..', 'templates', 'inventaire.json'), join(depot, 'templates', 'inventaire.json'));
    const plan = Plan.load(join(depot, '.cadence/raf.yaml'));
    plan.setMaquette('L1', true);
    plan.note('L1', 'inventaire : templates/inventaire.json', '2026-12-12');
    plan.save();
    g(depot, 'add', '-A');
    g(depot, 'commit', '-qm', 'plan: L1 est une maquette');
    const avant = g(depot, 'rev-parse', 'HEAD');
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    const l = passe(p);
    expect(l.find((x) => x.startsWith('SUITE')), l.join('\n')).toBe(
      `SUITE alpha:L1 au lead : raf done refusé (raf: L1 : lot de maquette (maquette: true), 11 écart(s) sans lot de construction ni exclusion écrite — le lot n'est pas clos) ; main remise à ${avant.slice(0, 9)}`);
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
    expect(g(depot, 'status', '--porcelain')).toBe('');
    expect(statut(depot)).not.toBe('done');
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
    // revue de L1363 (2) : le code est reporté et gardé, ce n'est pas un refus d'intégration
    const suites = lireJournal(home).filter((e) => e.type === 'suite');
    expect(suites).toMatchObject([{ projet: 'alpha', lot: 'L1', dossier: depot }]);
    expect(suites[0]).not.toHaveProperty('refus');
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

// L1133 : un défaut hors de la fiche du lot devient un sous-lot au plan. Le cas est celui de la première passe de L1126 (salle des machines), dit par le
// titre de L1133 au plan (.cadence/raf.yaml) : « chaque revue trouvait des cas nouveaux que la maquette validée ne décrivait pas » (panne, minuit, horloge).
describe('L1133 — défauts hors fiche mis en sous-lots par le moteur', () => {
  const cas = (id: string, scenario: string, o: Record<string, unknown> = {}) => ({ id, ou: 'src/salle/salle.ts:12', classe: 'majeur' as const, hors_fiche: true,
    introduit_par_le_lot: true, usage_normal: true, scenario, preuve: 'node bin/cadence.js salle', sortie: "l'heure reste à 23 h 59", ...o });
  /** Le bloc des sous-lots ajouté au fichier de la revue rendue, comme moteur-revues.ts l'écrit. */
  const horsFiche = (depot: string, defauts: ReturnType<typeof cas>[], lot = 'L1'): void => appendFileSync(fichierRevue(depot, lot), `\n${blocSousLots(defauts)}`);
  const sousLots = (depot: string) => Plan.load(join(depot, '.cadence/raf.yaml')).lots().filter((l) => l.parent === 'L1');
  const note1 = (depot: string): string => sousLots(depot)[0]!.notes.map((n) => n.text).join('\n');
  /** Les commandes `raf` que la ligne donne après « hors fiche à mettre en sous-lot », jouées telles quelles dans le dépôt. */
  const jouerReste = (depot: string, ligne: string): void => {
    const commandes = / ; hors fiche à mettre en sous-lot.*? : (raf (?:add|note) .*)$/.exec(ligne)![1]!;
    const raf = `raf() { ${process.execPath} ${join(testPackage(), 'bin', 'raf.js')} "$@"; }`;
    execFileSync('bash', ['-c', `set -e\n${raf}\n${commandes}`], { cwd: depot, env: env(), stdio: 'ignore' });
  };
  const MINUIT = "minuit passe pendant que la page est ouverte : l'heure ne change plus";
  const TITRE = `Hors fiche de L1 (src/salle/salle.ts) : ${MINUIT}`;

  it('conforme : sous-lot ajouté avec sa preuve, lot à done, un seul commit du plan, « INTÉGRÉ » le nomme', async () => {
    const { p, depot } = await parent();
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    horsFiche(depot, [cas('D1', MINUIT), cas('D2', `${MINUIT} (fuseau UTC)`)]);
    const l = passe(p), crees = sousLots(depot);
    expect(crees.map((x) => [x.title, x.status])).toEqual([[TITRE, 'todo'], [`${TITRE} (fuseau UTC)`, 'todo']]);
    expect(crees[0]!.notes.map((n) => n.text).join()).toContain("hors de sa fiche, src/salle/salle.ts:12 ; preuve : node bin/cadence.js salle ; sortie : l'heure reste à 23 h 59");
    expect(l.find((x) => x.startsWith('INTÉGRÉ')), l.join('\n')).toMatch(new RegExp(`, hors fiche en sous-lot : ${crees[0]!.id}, ${crees[1]!.id}$`));
    expect(statut(depot)).toBe('done');
    expect(g(depot, 'log', '--format=%s', '-3')).toMatch(/^plan: L1 terminé\nfeat\(L1\): x\ninit$/);
    expect(g(depot, 'status', '--porcelain', '--untracked-files=no')).toBe('');
  });

  it('non conforme : les sous-lots sont créés avec la revue notée ; la passe suivante qui rend le même cas n\'en crée pas un second', async () => {
    const { p, depot } = await parent();
    const sha = brancheDuRun(depot, 'x.test.ts', 'vert\n');
    revueRendue(depot, sha, 'non conforme');
    horsFiche(depot, [cas('D2', MINUIT)]);
    passe(p);
    expect(sousLots(depot).map((x) => x.title)).toEqual([TITRE]);
    expect(statut(depot)).not.toBe('done');
    revueRendue(depot, sha, 'conforme');
    horsFiche(depot, [cas('D7', MINUIT.replace(' : ', ' :\n  '))]);
    passe(p);
    expect(statut(depot)).toBe('done');
    expect(sousLots(depot)).toHaveLength(1);
  });

  it.each(['conforme', 'non conforme'])('raf refuse le sous-lot (plan.requirePlanned, lot sans fenêtre), revue %s : la revue est notée, la ligne dit la cause et la commande', async (verdict) => {
    const { p, depot } = await parent();
    const sha = brancheDuRun(depot, 'x.test.ts', 'vert\n');
    appendFileSync(join(depot, 'cadence.yaml'), 'plan:\n  requirePlanned: true\n');
    g(depot, 'commit', '-qam', 'chore: fenêtres exigées');
    revueRendue(depot, sha, verdict);
    horsFiche(depot, [cas('D1', MINUIT)]);
    const ligne = passe(p).find((x) => x.includes('hors fiche'))!;
    expect(ligne).toContain('hors fiche à mettre en sous-lot, plan.requirePlanned : une fenêtre prévue est exigée');
    expect(ligne).toContain('(fenêtre --planned à ajuster)');
    expect(readFileSync(join(depot, '.cadence/raf.yaml'), 'utf8')).toMatch(/review:[^\n]*(\n\s+[^\n]*)*revue auto/);
    expect(statut(depot) === 'done').toBe(verdict === 'conforme');
    expect(sousLots(depot)).toEqual([]);
    jouerReste(depot, ligne);
    expect(sousLots(depot).map((x) => x.title)).toEqual([TITRE]);
    expect(note1(depot)).toContain('preuve : node bin/cadence.js salle');
  });

  it('banc dû : le plan n\'est pas touché, la ligne donne la commande du sous-lot avec sa preuve, qui se joue telle quelle', async () => {
    const { p, depot } = await parent();
    const plan = Plan.load(join(depot, '.cadence/raf.yaml'));
    plan.setTitle('L1', 'alpha un, vérifié sur le banc', '2026-12-12');
    plan.save();
    g(depot, 'commit', '-qam', 'plan: L1 titre');
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    const scenario = "-x `date` $HOME l'heure ; \"fin\" !! \\n";
    horsFiche(depot, [cas('D1', scenario)]);
    const ligne = passe(p).find((x) => x.startsWith('SUITE'))!;
    expect(ligne).toContain('banc dû');
    expect(sousLots(depot)).toEqual([]);
    jouerReste(depot, ligne);
    expect(sousLots(depot).map((x) => x.title)).toEqual([TITRE.replace(MINUIT, scenario)]);
    expect(note1(depot)).toContain("preuve : node bin/cadence.js salle ; sortie : l'heure reste à 23 h 59");
  });

  it('banc dû : l\'exemple de docs/moteur.md donne les gestes dans l\'ordre et la forme de la ligne du moteur (raf add après raf done, avec --note)', async () => {
    const { p, depot } = await parent();
    const plan = Plan.load(join(depot, '.cadence/raf.yaml'));
    plan.setTitle('L1', 'alpha un, vérifié sur le banc', '2026-12-12');
    plan.save();
    g(depot, 'commit', '-qam', 'plan: L1 titre');
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    horsFiche(depot, [cas('D1', MINUIT)]);
    const ligne = passe(p).find((x) => x.startsWith('SUITE'))!;
    const paragraphe = readFileSync(new URL('../docs/moteur.md', import.meta.url), 'utf8').split('\n\n').find((x) => x.includes('`SUITE alpha:L12 au lead : banc dû'))!;
    const exemple = [...paragraphe.replace(/\s+/g, ' ').matchAll(/`(SUITE alpha:L12 [^`]*| ; hors fiche [^`]*)`/g)].map((m) => m[1]).join('');
    const gestes = (t: string): string[] => t.match(/raf (?:note|review|done) L|hors fiche à mettre en sous-lot|raf add --under|--note=| -- '/g) ?? [];
    expect(gestes(exemple)).toEqual(gestes(ligne));
  });

  it.each([['conforme', 'SUITE'], ['non conforme', 'hors fiche']])('plan modifié pendant les tests, revue %s : la ligne donne les sous-lots qui restent à créer', async (verdict, mot) => {
    const { p, depot } = await parent();
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), verdict);
    horsFiche(depot, [cas('D1', MINUIT)]);
    const ligne = passe(p, { cli: cliAvec(() => appendFileSync(join(depot, '.cadence/raf.yaml'), '# note du lead\n')) }).find((x) => x.includes(mot))!;
    expect(ligne).toContain('modifié pendant l\'intégration');
    jouerReste(depot, ligne);
    expect(sousLots(depot).map((x) => x.title)).toEqual([TITRE]);
  });

  it('tests ciblés rouges après une revue conforme : SUITE donne aussi les sous-lots', async () => {
    const { p, depot } = await parent();
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'ROUGE\n'), 'conforme');
    horsFiche(depot, [cas('D1', MINUIT)]);
    const ligne = passe(p).find((x) => x.startsWith('SUITE'))!;
    expect(ligne).toContain('tests ciblés rouges');
    jouerReste(depot, ligne);
    expect(note1(depot)).toContain('preuve : node bin/cadence.js salle');
  });

  it('intégration interrompue (passage mort) : la ligne donne les sous-lots, rien n\'est au plan', async () => {
    const { p, depot } = await parent();
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    horsFiche(depot, [cas('D1', MINUIT)]);
    const e = lireEtat(home);
    e.lances[0]!.enIntegration = { pid: 999999 };
    ecrireEtat(home, e);
    const ligne = passe(p).find((x) => x.includes('intégration interrompue'))!;
    jouerReste(depot, ligne);
    expect(sousLots(depot).map((x) => x.title)).toEqual([TITRE]);
  });

  it('fichier de revue réécrit pendant les tests ciblés : les sous-lots du verdict intégré sont créés', async () => {
    const { p, depot } = await parent();
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    horsFiche(depot, [cas('D1', MINUIT)]);
    passe(p, { cli: cliAvec(() => writeFileSync(fichierRevue(depot, 'L1'), '# revue en cours\n')) });
    expect(sousLots(depot).map((x) => x.title)).toEqual([TITRE]);
  });

  it('plan tenu par un run : le sous-lot attend avec sa preuve, le lot reste intégré ; appliquée, l\'attente le crée une seule fois', async () => {
    const { p, depot } = await parent();
    const sha = brancheDuRun(depot, 'x.test.ts', 'vert\n'), wt = join(tempDir(), 'autre');
    g(depot, 'worktree', 'add', '-q', '-b', 'cadence/run-r-beta', wt);
    appendFileSync(join(wt, '.cadence/raf.yaml'), '# run\n');
    g(wt, 'commit', '-qam', 'plan: run');
    const tenu = join(depot, '.git/cadence/tenu', `run-${process.pid}.json`);
    mkdirSync(join(tenu, '..'), { recursive: true });
    writeFileSync(tenu, JSON.stringify({ pid: process.pid, start: processStart(process.pid), kind: 'run', label: 'cadence run 1', branch: 'main', since: '2026-12-12T09:30:00Z', worktree: wt }));
    revueRendue(depot, sha, 'conforme');
    horsFiche(depot, [cas('D1', MINUIT)]);
    const ligne = passe(p).find((x) => x.startsWith('INTÉGRÉ'))!;
    expect(ligne).toMatch(/, 1 sous-lot\(s\) hors fiche dans le plan en attente \(raf attente\)$/);
    expect(existsSync(join(depot, 'x.test.ts'))).toBe(true);
    // la même revue rejouée avant l'application n'en met pas un second en attente
    revueRendue(depot, sha, 'conforme');
    horsFiche(depot, [cas('D1', MINUIT)]);
    expect(passe(p).join('\n')).not.toContain('à mettre en sous-lot');
    rmSync(tenu);
    cli('raf', ['attente', 'appliquer'], depot, env());
    expect(sousLots(depot).map((x) => x.title)).toEqual([TITRE]);
    expect(note1(depot)).toContain('preuve : node bin/cadence.js salle');
  });

  it('même cas, autre ligne ou autre preuve : un seul sous-lot, chaque preuve en note ; clos, le cas qui revient en ouvre un neuf', async () => {
    const { p, depot } = await parent();
    const sha = brancheDuRun(depot, 'x.test.ts', 'vert\n');
    revueRendue(depot, sha, 'non conforme');
    horsFiche(depot, [cas('D1', MINUIT), cas('D2', MINUIT, { preuve: 'node bin/cadence.js salle --json' })]);
    passe(p);
    expect(sousLots(depot)).toHaveLength(1);
    expect(note1(depot)).toContain('preuve : node bin/cadence.js salle ;');
    expect(note1(depot)).toContain('preuve : node bin/cadence.js salle --json ;');
    revueRendue(depot, sha, 'non conforme');
    horsFiche(depot, [cas('D1', MINUIT, { ou: 'src/salle/salle.ts:14-16', preuve: 'curl -s localhost:4173' })]);
    passe(p);
    expect(sousLots(depot)).toHaveLength(1);
    expect(note1(depot)).toContain('src/salle/salle.ts:14-16 ; preuve : curl -s localhost:4173 ;');
    const plan = Plan.load(join(depot, '.cadence/raf.yaml'));
    plan.setStatus(sousLots(depot)[0]!.id, 'done', '2026-12-12');
    plan.save();
    g(depot, 'commit', '-qam', 'plan: sous-lot clos');
    revueRendue(depot, sha, 'conforme');
    horsFiche(depot, [cas('D1', MINUIT)]);
    passe(p);
    expect(sousLots(depot).map((x) => x.status)).toEqual(['done', 'todo']);
  });

  it('revue d\'une sous-tâche (L1/t1) : le sous-lot va sous le lot', async () => {
    const { p, depot } = await parent('on', { tache: true });
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme', 'L1/t1');
    horsFiche(depot, [cas('D1', MINUIT)], 'L1/t1');
    passe(p);
    expect(sousLots(depot).map((x) => x.title)).toEqual([TITRE]);
  });
});

// L1109 : une porte jouée en place (verify.inPlace: true) tient l'arbre principal ; le moteur n'y reporte rien tant qu'elle tourne (ses commits de
// programme passent la garde et la rendraient non probante), le dit une fois, et intègre au passage qui suit sa fin.
describe('L1109 — le moteur attend la fin d\'une porte jouée en place avant d\'intégrer', () => {
  /** Le fichier de tenue d'une porte en place (holdRepo), au pid `pid` ; rend son chemin. */
  const porteEnPlace = (depot: string, pid: number, quoi: Record<string, unknown> = {}): string => {
    const dir = join(g(depot, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'cadence', 'tenu');
    mkdirSync(dir, { recursive: true });
    const f = join(dir, `porte-${pid}.json`);
    writeFileSync(f, JSON.stringify({ pid, kind: 'porte', label: 'cadence verify --gate abc1234', branch: 'main', since: '2026-12-12T10:01:00.000Z',
      arbre: realpathSync(depot), ...quoi }));
    return f;
  };

  it('porte vivante : rien reporté ni écrit au plan, « ATTENTE » une seule fois ; porte finie : intégré au passage suivant', async () => {
    const { p, depot } = await parent();
    const avant = g(depot, 'rev-parse', 'HEAD');
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    const f = porteEnPlace(depot, process.pid);
    const l = passe(p);
    expect(l.filter((x) => /^(ATTENTE|INTÉGRÉ|SUITE)/.test(x)), l.join('\n'))
      .toEqual([`ATTENTE alpha:L1 : une porte joue en place dans ${depot} (cadence verify --gate abc1234 (pid ${process.pid}, depuis 2026-12-12T10:01:00.000Z)) — intégré au passage qui suit sa fin`]);
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
    expect(g(depot, 'status', '--porcelain')).toBe('');
    expect(lireEtat(home).lances[0]!.integration).toBeUndefined();
    expect(lireEtat(home).lances[0]!.enIntegration).toBeUndefined();
    // deux passages à la suite pendant la même porte : pas de seconde ligne
    expect(passe(p).filter((x) => /^(ATTENTE|INTÉGRÉ|SUITE)/.test(x))).toEqual([]);
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
    rmSync(f);
    const apres = passe(p);
    expect(apres.find((x) => x.startsWith('INTÉGRÉ')), apres.join('\n')).toMatch(/^INTÉGRÉ alpha:L1 : /);
    expect(statut(depot)).toBe('done');
    expect(lireEtat(home).lances[0]!.attentePorte).toBeUndefined();
  });

  it('une porte en place dans un autre worktree de la branche main la tient aussi ; une tenue laissée par un mort, ou celle d\'un run (sans arbre), ne retient pas', async () => {
    const { p, depot } = await parent();
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    const f = porteEnPlace(depot, process.pid, { arbre: '/ailleurs/autre-arbre' });
    expect(passe(p).some((x) => x.startsWith('ATTENTE alpha:L1'))).toBe(true);
    rmSync(f);
    const mort = spawnSync(process.execPath, ['-e', 'process.pid'], { encoding: 'utf8' }).pid!;
    porteEnPlace(depot, mort);
    porteEnPlace(depot, process.pid, { kind: 'run', label: 'cadence run r1', arbre: undefined });
    const l = passe(p);
    expect(l.find((x) => /^(ATTENTE|INTÉGRÉ|SUITE)/.test(x)), l.join('\n')).toMatch(/^INTÉGRÉ alpha:L1 : /);
  });
});

// Revue L1109, défaut 2 : le moteur ne cherchait la porte qu'une fois, avant le report ; une porte en place partie pendant le report (cherry-pick fait,
// tests ciblés jusqu'à 20 min, plan à commiter) voyait HEAD bouger par un commit de programme et finissait non probante. Le moteur marque son
// intégration dans le dépôt avant de chercher la porte et jusqu'à la fin du report ; la porte en place d'un autre processus qui la voit ne joue pas.
describe('L1109 (revue) — une porte en place lancée pendant le report du moteur ne joue pas', () => {
  /** Le dépôt `alpha` à verify.inPlace: true (commité), la revue conforme rendue. */
  const enPlace = async (): Promise<{ p: string; depot: string }> => {
    const r = await parent();
    appendFileSync(join(r.depot, 'cadence.yaml'), 'verify:\n  inPlace: true\n');
    g(r.depot, 'commit', '-qam', 'verify en place');
    revueRendue(r.depot, brancheDuRun(r.depot, 'x.test.ts', 'vert\n'), 'conforme');
    return r;
  };
  const porte = (depot: string) => cli('cadence', ['verify', '--gate', '--sha', g(depot, 'rev-parse', 'HEAD')], depot, env());
  const dossier = (depot: string): string => join(g(depot, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'cadence', 'integration');
  const marques = (depot: string): string[] => (existsSync(dossier(depot)) ? readdirSync(dossier(depot)) : []);
  /** Un processus vivant qui n'est l'ancêtre d'aucune porte lancée ici (le moteur d'une autre session) ; rend son pid et de quoi l'arrêter. */
  const autreProcessus = (): { pid: number; fin: () => void } => {
    const c = spawn('sleep', ['60'], { stdio: 'ignore' });
    return { pid: c.pid!, fin: () => c.kill() };
  };

  it('la marque est posée pendant tout le report (vue aux tests ciblés), les tests ciblés du moteur jouent en place quand même ; retirée à la fin', async () => {
    const { p, depot } = await enPlace();
    let vues: string[] = [];
    let contenu: { pid?: number; label?: string } = {};
    const l = passe(p, { cli: cliAvec(() => {
      vues = marques(depot);
      contenu = JSON.parse(readFileSync(join(dossier(depot), vues[0]!), 'utf8')) as typeof contenu;
    }) });
    expect(vues).toEqual([`${process.pid}.json`]);
    expect(contenu).toMatchObject({ pid: process.pid, label: 'le moteur intègre alpha:L1' });
    // ses propres tests ciblés (verify --gate --tests, en place, descendant du moteur) ne sont pas retenus par sa marque
    expect(l.find((x) => /^(INTÉGRÉ|SUITE|ATTENTE)/.test(x)), l.join('\n')).toMatch(/^INTÉGRÉ alpha:L1 : 1 commit\(s\) reporté\(s\) sur main [0-9a-f]{9}, 1 test\(s\) ciblé\(s\) verts/);
    expect(marques(depot)).toEqual([]);
  });

  it('marque d\'un moteur vivant d\'une autre lignée : la porte en place sort en code 2 sans rien jouer, HEAD intact, sa tenue rendue ; marque d\'un mort ou rendue : elle joue', async () => {
    const { depot } = await enPlace();
    mkdirSync(dossier(depot), { recursive: true });
    const autre = autreProcessus();
    try {
      writeFileSync(join(dossier(depot), `${autre.pid}.json`), JSON.stringify({ pid: autre.pid, label: 'le moteur intègre alpha:L8', since: '2026-12-12T10:00:00.000Z' }));
      const avant = g(depot, 'rev-parse', 'HEAD');
      const tenue = porte(depot);
      expect(tenue.code, tenue.sortie).toBe(2);
      expect(tenue.sortie).toMatch(new RegExp(`le moteur intègre alpha:L8 \\(pid ${autre.pid}, depuis 2026-12-12T10:00:00.000Z\\) dans l'arbre principal .* — HEAD peut y bouger, rien n'est joué`));
      expect(tenue.sortie).not.toMatch(/non probant|porte jouée dans l'arbre principal|✓/);
      expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
      const tenu = join(dossier(depot), '..', 'tenu');
      expect(existsSync(tenu) ? readdirSync(tenu) : []).toEqual([]);
    } finally {
      autre.fin();
    }
    rmSync(join(dossier(depot), `${autre.pid}.json`));
    const mort = spawnSync(process.execPath, ['-e', 'process.pid'], { encoding: 'utf8' }).pid!;
    writeFileSync(join(dossier(depot), `${mort}.json`), JSON.stringify({ pid: mort, label: 'le moteur intègre alpha:L9', since: '2026-12-12T10:00:00.000Z' }));
    const libre = porte(depot);
    expect(libre.code, libre.sortie).toBe(0);
    expect(libre.sortie).toMatch(/porte jouée dans l'arbre principal/);
    expect(libre.sortie).not.toMatch(/le moteur intègre/);
  });

  it('une porte en place vivante : le moteur attend, et sa marque ne reste pas après le passage', async () => {
    const { p, depot } = await enPlace();
    const tenu = join(dossier(depot), '..', 'tenu');
    mkdirSync(tenu, { recursive: true });
    writeFileSync(join(tenu, `porte-${process.pid}.json`), JSON.stringify({ pid: process.pid, kind: 'porte', label: 'cadence verify --gate abc1234',
      branch: 'main', since: '2026-12-12T10:01:00.000Z', arbre: realpathSync(depot) }));
    expect(passe(p).some((x) => x.startsWith('ATTENTE alpha:L1'))).toBe(true);
    expect(marques(depot)).toEqual([]);
  });
});

// L1112 : `cadence release` gèle le projet jusqu'au push de son tag (src/repo/gel-release.ts) ; le moteur n'y intègre rien tant que le gel tient,
// le dit une fois, et intègre au passage qui suit. Vécu 08-12 : la porte de la 3.1.1 non probante, HEAD bougé pendant la publication.
describe('L1112 — le moteur attend le gel d\'une release avant d\'intégrer', () => {
  const lignes = (l: string[]) => l.filter((x) => /^(ATTENTE|INTÉGRÉ|SUITE)/.test(x));

  it('gel posé : rien reporté ni écrit au plan, « ATTENTE » une seule fois, sa marque retirée ; gel retiré : intégré au passage suivant', async () => {
    const { p, depot } = await parent();
    const avant = g(depot, 'rev-parse', 'HEAD');
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    const f = poserGel(depot, '3.1.1', 'main', plus(9));
    const l = passe(p);
    expect(lignes(l), l.join('\n')).toEqual([`ATTENTE alpha:L1 : cadence release 3.1.1 (depuis ${plus(9).toISOString().slice(11, 16)} UTC) gèle ${depot} — `
      + `intégré au passage qui suit le push du tag v3.1.1 (gel : ${f}, à retirer si la release est abandonnée)`]);
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
    expect(g(depot, 'status', '--porcelain')).toBe('');
    expect(statut(depot)).toBe('todo');
    expect(lireEtat(home).lances[0]!.integration).toBeUndefined();
    const integration = join(g(depot, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'cadence', 'integration');
    expect(existsSync(integration) ? readdirSync(integration) : []).toEqual([]);
    expect(lignes(passe(p))).toEqual([]); // deux passages pendant le même gel : une seule ligne
    rmSync(f);
    const apres = passe(p);
    expect(apres.find((x) => x.startsWith('INTÉGRÉ')), apres.join('\n')).toMatch(/^INTÉGRÉ alpha:L1 : /);
    expect(lireEtat(home).lances[0]!.attentePorte).toBeUndefined();
  });

  it('revue L1112 : le gel est `.cadence/gel-<projet>` du dossier parent ; posé à la main (touch) : ATTENTE jusqu\'à son retrait, jamais retiré par le moteur', async () => {
    const { p, depot } = await parent();
    mkdirSync(join(p, '.cadence'));
    const f = poserGel(depot, '3.1.1', 'main', plus(9));
    expect(f).toBe(join(p, '.cadence', 'gel-alpha'));
    rmSync(f);
    writeFileSync(f, '');
    const avant = g(depot, 'rev-parse', 'HEAD');
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    const l = passe(p, { horloge: new Date(plus(10).getTime() + 10 * GEL_TTL_MS) });
    expect(lignes(l), l.join('\n')).toEqual([`ATTENTE alpha:L1 : un gel posé à la main (${f}) gèle ${depot} — intégré au passage qui suit son retrait`]);
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
    expect(readFileSync(f, 'utf8')).toBe('');
    rmSync(f);
    expect(lignes(passe(p))[0]).toMatch(/^INTÉGRÉ alpha:L1 : /);
  });

  it('chaque passage retire le gel fini d\'un projet sans lot à intégrer (l\'intégrateur du dossier parent ne lit que son existence) ; un gel qui tient reste', async () => {
    const { p, depot } = await parent();
    mkdirSync(join(p, '.cadence'));
    const f = poserGel(depot, '3.1.1', 'main', new Date(plus(10).getTime() - GEL_TTL_MS - 60_000));
    passe(p);
    expect(existsSync(f)).toBe(false);
    poserGel(depot, '3.1.2', 'main', plus(9));
    passe(p);
    expect(existsSync(f)).toBe(true);
  });

  it('gel échu (6 h sans écriture) ou levé par le push du tag : intégré sans attente', async () => {
    const { p, depot } = await parent();
    revueRendue(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme');
    poserGel(depot, '3.1.1', 'main', new Date(plus(10).getTime() - GEL_TTL_MS - 60_000));
    const l = passe(p);
    expect(lignes(l)[0], l.join('\n')).toMatch(/^INTÉGRÉ alpha:L1 : /);
  });

  it('gel posé pendant le report d\'un premier lot (deux lots du même passage) : le second attend, il ne reprend pas une lecture d\'avant', async () => {
    const { p, depot } = await parent('on', { deux: true });
    const branche = (nom: string, fichier: string): string => {
      const wt = join(tempDir(), nom);
      g(depot, 'worktree', 'add', '-q', '-b', `cadence/run-${nom}`, wt);
      writeFileSync(join(wt, fichier), 'vert\n');
      g(wt, 'add', fichier);
      g(wt, 'commit', '-qm', `feat(${nom}): x`);
      return g(wt, 'rev-parse', 'HEAD');
    };
    const lance = (lot: string, sha: string) => (revueAuFichier(depot, lot, sha, 'conforme'), { projet: 'alpha', lot, machine: 'm1', a: T0.toISOString(), run: `r-${lot}`, fini: plus(5).toISOString(), depot,
      revue: { a: plus(5).toISOString(), fichier: fichierRevue(depot, lot), sha, pid: 1, verdict: 'conforme', fin: plus(6).toISOString() } });
    ecrireEtat(home, { lances: [lance('L1', branche('L1', 'a.test.ts')), lance('L2', branche('L2', 'b.test.ts'))],
      refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [] });
    let pose = false;
    const l = passe(p, { cli: cliAvec(() => {
      if (!pose) poserGel(depot, '3.1.1', 'main', plus(10));
      pose = true;
    }) });
    expect(lignes(l), l.join('\n')).toEqual([expect.stringMatching(/^INTÉGRÉ alpha:L1 : /), expect.stringMatching(/^ATTENTE alpha:L2 : cadence release 3\.1\.1 /)]);
    expect(g(depot, 'log', '--format=%s', '-3')).not.toMatch(/feat\(L2\)/);
  });
});

// L1325 (revue de L1250, DÉFAUT 1) : une revue jouée à la main (`cadence moteur revoir`), puis un run bute sur la limite hebdo : le verdict déjà
// écrit attendait la fin du mur (7 j au plus). Sources réelles : l'en-tête du fichier de revue est celui de .cadence/revues/cadence-L1250.md
// (30-12-2026 20:03 ; seuls projet, lot, ref et sha changent), le mur celui de la preuve de cette revue (`quota` de `etat`, 2026-12-21T08:00).
describe('L1325 — un verdict déjà écrit est rendu et intégré sans place de revue (mur de quota, places prises)', () => {
  const MUR = '2026-12-21T08:00:00.000Z';
  const LIGNE_MUR = "quota : aucun lancement jusqu'à 08:00 UTC le 2026-12-21 (run q sur m1 attend la remise à zéro)";
  const mur = (p: string, quota: string | null): void => writeFileSync(join(p, 'etat.json'), JSON.stringify([{ id: 'q', projet: 'z', lot: 'L9', quota }]));
  const ecrite = (depot: string, sha: string, fin: string): string => {
    const fichier = fichierRevue(depot, 'L1');
    mkdirSync(join(fichier, '..'), { recursive: true });
    writeFileSync(fichier, `projet: alpha\nlot: L1\nref: big-blue/L1\nsha: ${sha}\ndate: 2026-12-30 20:03\ndurée: 565 s\nrc: 0\n---\n**Relu :** x.\n${fin}\n`);
    return fichier;
  };
  /** Le lot L1 fini sans revue à l'état, précédé si `tenue` d'un lot dont la session de revue vit (ce processus). */
  const fini = (depot: string, tenue = false): void => {
    const lot = { projet: 'alpha', machine: 'm1', a: T0.toISOString(), fini: plus(5).toISOString(), depot };
    const vivante = { ...lot, lot: 'L2', run: 'r-deux', revue: { a: plus(5).toISOString(), fichier: fichierRevue(depot, 'L2'), sha: 'a'.repeat(40), pid: process.pid } };
    ecrireEtat(home, { lances: [...(tenue ? [vivante] : []), { ...lot, lot: 'L1', run: 'r-alpha' }], refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [] });
  };
  const jamais: LancerRevue = () => { throw new Error('session de revue lancée'); };

  it('mur hebdo, conforme : REVUE puis INTÉGRÉ au même passage, aucune session ; le mur est toujours dit', async () => {
    const { p, depot } = await parent();
    const fichier = ecrite(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'VERDICT: conforme');
    fini(depot);
    mur(p, MUR);
    const l = passe(p, { lancerRevue: jamais });
    expect(l).toContain(`REVUE alpha:L1 : conforme → ${fichier}`);
    expect(l.filter((x) => x.startsWith('INTÉGRÉ alpha:L1')), l.join('\n')).toHaveLength(1);
    expect(l).toContain(LIGNE_MUR);
    expect(statut(depot)).toBe('done');
    expect(passe(p, { lancerRevue: jamais }).filter((x) => /^(REVUE|INTÉGRÉ|SUITE)/.test(x))).toEqual([]);
  });

  it('mur hebdo, non conforme (la preuve de la revue) : la même ligne REVUE que sans mur, aucune session', async () => {
    const lignes: string[] = [];
    for (const quota of [null, MUR]) {
      const { p, depot } = await parent();
      const fichier = ecrite(depot, brancheDuRun(depot, 'x.txt', 'x\n'), 'VERDICT: non conforme');
      fini(depot);
      mur(p, quota);
      const l = passe(p, { lancerRevue: jamais });
      expect(l.includes(LIGNE_MUR)).toBe(quota !== null);
      lignes.push(...l.filter((x) => x.startsWith('REVUE')).map((x) => x.replace(fichier, '<fichier>')));
    }
    expect(lignes).toEqual(['REVUE alpha:L1 : non conforme → <fichier>', 'REVUE alpha:L1 : non conforme → <fichier>']);
  });

  it('mur : une revue absente, d\'un autre sha, non tranchée ou en cours n\'est ni rendue ni lancée ; tranchée entre deux passages, elle est rendue', async () => {
    const { p, depot } = await parent();
    const sha = brancheDuRun(depot, 'x.test.ts', 'vert\n');
    fini(depot);
    mur(p, MUR);
    const rien = (): void => {
      expect(passe(p, { lancerRevue: jamais }).filter((x) => /^(REVUE|INTÉGRÉ|SUITE|revue lancée|pas de revue)/.test(x))).toEqual([]);
      expect(lireEtat(home).lances[0]!.revue).toBeUndefined();
    };
    rien();
    ecrite(depot, g(depot, 'rev-parse', 'main'), 'VERDICT: conforme');
    rien();
    ecrite(depot, sha, 'VERDICT: indécis');
    rien();
    const verrou = verrouDe(ecrite(depot, sha, 'VERDICT: conforme'));
    expect(takeLock(verrou, { pid: process.pid, wave: 'revue L1', started: T0.toISOString() }).ok).toBe(true);
    rien();
    releaseLock(verrou, process.pid);
    expect(passe(p, { lancerRevue: jamais }).join('\n')).toMatch(/REVUE alpha:L1 : conforme → [^\n]*\nINTÉGRÉ alpha:L1/);
  });

  it('sans mur, les places de revue prises (2 par défaut, une seule ici) : le verdict écrit est rendu ; sans verdict écrit, la revue attend une place', async () => {
    const { p, depot } = await parent();
    const yaml = join(p, 'cadence.yaml');
    writeFileSync(yaml, readFileSync(yaml, 'utf8').replace('moteur:\n', 'moteur:\n  revues: 1\n'));
    const sha = brancheDuRun(depot, 'x.test.ts', 'vert\n');
    fini(depot, true);
    expect(passe(p, { lancerRevue: jamais }).join('\n')).not.toMatch(/revue lancée|REVUE/);
    const fichier = ecrite(depot, sha, 'VERDICT: conforme');
    expect(passe(p, { lancerRevue: jamais })).toContain(`REVUE alpha:L1 : conforme → ${fichier}`);
  });

  // relecture de L1325 : `cadence eval` est facturé ; jouée pendant le mur elle rend 3 (non jugée, L1287) et le lot montait au lead sans retour.
  /** Dépôt à la clé `evals` (forme de test/moteur-corrections-l1104.test.ts), le lot touche un skill ; `cadence eval` compté, vert hors du mur. */
  const avecEvals = async (): Promise<{ p: string; depot: string; avant: string; appels: string[]; bouchon: (code: number) => Cli }> => {
    const { p, depot } = await parent();
    appendFileSync(join(depot, 'cadence.yaml'), 'evals:\n  - { paths: ["*.skill.md"], cases: [cas-un] }\n');
    mkdirSync(join(depot, 'evals', 'cas-un'), { recursive: true });
    writeFileSync(join(depot, 'evals', 'cas-un', 'prompt.md'), 'question\n');
    g(depot, 'add', '-A');
    g(depot, 'commit', '-qm', 'chore: evals');
    ecrite(depot, brancheDuRun(depot, 'a.skill.md', 'skill\n'), 'VERDICT: conforme');
    fini(depot);
    const appels: string[] = [];
    const bouchon = (code: number): Cli => (bin, args, cwd, e) => {
      if (bin !== 'cadence' || args[0] !== 'eval') return cli(bin, args, cwd, e);
      appels.push(args.join(' '));
      if (code !== 0) return { code, sortie: 'L1 : cas-un non jugée(s) (limite d\'usage)' };
      const f = join(sharedStateDir(cwd), 'evals-lots.json');
      mkdirSync(join(f, '..'), { recursive: true });
      writeFileSync(f, JSON.stringify([{ case: 'cas-un', lot: 'L1', sha: g(cwd, 'rev-parse', 'HEAD'), code: 0, score: 1, date: plus(8).toISOString(), dir: 'evals/results/x' }]));
      return { code: 0, sortie: '' };
    };
    return { p, depot, avant: g(depot, 'rev-parse', 'HEAD'), appels, bouchon };
  };
  /** Un test ciblé en plus sur la branche du run (l'intégration appelle `cadence verify` avant l'éval), le verdict écrit à sa tête. */
  const avecTest = (depot: string): void => {
    const wt = join(tempDir(), 'w');
    g(depot, 'worktree', 'add', '-q', '--force', wt, 'cadence/run-r-alpha');
    writeFileSync(join(wt, 'x.test.ts'), 'vert\n');
    g(wt, 'add', 'x.test.ts');
    g(wt, 'commit', '-qm', 'test(L1): x');
    ecrite(depot, g(wt, 'rev-parse', 'HEAD'), 'VERDICT: conforme');
  };
  const ATTENTE = "ATTENTE alpha:L1 : cas d'éval du lot à jouer, quota : aucun lancement jusqu'à 08:00 UTC le 2026-12-21 — intégré au passage qui suit";
  const gestes = (l: string[]): string[] => l.filter((x) => /^(REVUE|ATTENTE|INTÉGRÉ|SUITE)/.test(x)).map((x) => x.replace(/^(REVUE|INTÉGRÉ) (\S+) .*$/, '$1 $2'));

  it('mur, cas d\'éval exigés : verdict rendu, aucune éval jouée, main intacte, ATTENTE dite une fois ; mur levé : éval jouée, INTÉGRÉ', async () => {
    const { p, depot, avant, appels, bouchon } = await avecEvals();
    mur(p, MUR);
    expect(gestes(passe(p, { lancerRevue: jamais, cli: bouchon(3) }))).toEqual(['REVUE alpha:L1', ATTENTE]);
    const joues: string[] = [];
    const espion: Cli = (bin, args, cwd, e) => { joues.push(`${bin} ${args[0]}`); return bouchon(3)(bin, args, cwd, e); };
    expect(gestes(passe(p, { lancerRevue: jamais, cli: espion }))).toEqual([]);
    expect(joues).toEqual([]); // le lot attend sans être reporté de nouveau à chaque passage
    expect([appels, g(depot, 'rev-parse', 'HEAD'), g(depot, 'status', '--porcelain', '--untracked-files=no')]).toEqual([[], avant, '']);
    expect(lireEtat(home).lances[0]!.integration).toBeUndefined();
    mur(p, null);
    expect(gestes(passe(p, { lancerRevue: jamais, cli: bouchon(0) }))).toEqual(['INTÉGRÉ alpha:L1']);
    expect(appels).toEqual(['eval L1']);
    expect(statut(depot)).toBe('done');
    expect(lireEtat(home).lances[0]).not.toHaveProperty('attendEvals');
    expect(lireEtat(home).lances[0]).not.toHaveProperty('attentePorte');
  });

  it('mur, cas d\'éval exigés, un commit venu pendant les tests ciblés : commits du lot annulés par revert, SUITE au lead (un nouveau report les sauterait)', async () => {
    const { p, depot, appels, bouchon } = await avecEvals();
    avecTest(depot);
    mur(p, MUR);
    const l = passe(p, { lancerRevue: jamais, cli: (bin, args, cwd, e) => {
      const r = bouchon(3)(bin, args, cwd, e);
      if (args[0] === 'verify') g(depot, 'commit', '-q', '--allow-empty', '-m', 'plan: du lead');
      return r;
    } });
    expect(l.find((x) => x.startsWith('SUITE')), l.join('\n')).toMatch(/^SUITE alpha:L1 au lead : cas d'éval non joués \(quota : aucun lancement jusqu'à 08:00 UTC le 2026-12-21\) ; commits du lot annulés par revert/);
    expect(appels).toEqual([]);
    expect(existsSync(join(depot, 'a.skill.md'))).toBe(false);
  });

  it('le mur est relu quand l\'éval va être jouée : levé pendant les tests ciblés, elle est jouée ; apparu au registre pendant eux, le lot attend', async () => {
    const leve = await avecEvals();
    mur(leve.p, MUR);
    expect(gestes(passe(leve.p, { lancerRevue: jamais, cli: leve.bouchon(0), horloge: new Date('2026-12-21T08:01:00Z') }))).toEqual(['REVUE alpha:L1', 'INTÉGRÉ alpha:L1']);
    expect(leve.appels).toEqual(['eval L1']);

    const { p, depot, avant, appels, bouchon } = await avecEvals();
    avecTest(depot);
    const yaml = join(p, 'cadence.yaml');
    writeFileSync(yaml, readFileSync(yaml, 'utf8').replace("etat: 'cat etat.json'", 'etat: registre'));
    // l'état d'un run en attente du quota : la forme de test/moteur-quota-l1250.test.ts (celle que v2/src/run/run.ts écrit)
    const l = passe(p, { lancerRevue: jamais, cli: (bin, args, cwd, e) => {
      const r = bouchon(3)(bin, args, cwd, e);
      if (args[0] === 'verify') {
        writeRun(home, p, 'q', { lot: 'L9', pid: process.pid });
        writeFileSync(join(p, 'proj-q.json'), JSON.stringify({ id: 'q', repo: join(p, 'z'), etat: 'quota', lot: 'L9', quota: { limite: 'hebdo', reprise: MUR } }));
      }
      return r;
    } });
    expect(gestes(l), l.join('\n')).toEqual(['REVUE alpha:L1', ATTENTE]);
    expect([appels, g(depot, 'rev-parse', 'HEAD')]).toEqual([[], avant]);
  });

  // Correction de la revue de L1325 (31-12-2026 09:24, sha efacdce74) : « Second avis Codex », DÉFAUT 1, et « Cas voisins prouvés » 1 à 3 de
  // .cadence/revues/cadence-L1325.md du dossier parent. Les scénarios, le mur (2026-12-21T08:00) et les verdicts sont ceux de ses preuves ; l'en-tête
  // du fichier de revue reste celui de cadence-L1250.md (plus haut). Cause commune : le verdict noté pendant le mur servait encore à sa levée.
  const refaite = (cause: string, rendu = 'conforme'): string =>
    `revue de alpha:L1 refaite depuis son verdict « ${rendu} » (${cause}) : rien n'est fait sur ce verdict, relue au passage qui suit`;
  /** `de`, dont chaque appel est noté « raf review L1 conforme » (le verdict passé à raf review réduit à son premier mot-clé). */
  const espion = (joues: string[], de: Cli): Cli => (bin, args, cwd, e) => {
    joues.push([bin, args[0], args[1], ...(args[0] === 'review' ? [args[2]!.split(' :')[0]] : [])].join(' '));
    return de(bin, args, cwd, e);
  };
  const tete = (depot: string): string => g(depot, 'rev-parse', 'cadence/run-r-alpha');
  const sansVerdictNote = (): void => {
    const l = lireEtat(home).lances[0]!;
    expect([l.revue, l.integration, l.attendEvals, l.attentePorte]).toEqual([undefined, undefined, undefined, undefined]);
  };

  it('DÉFAUT 1 — revue refaite « non conforme » au même sha pendant l\'attente des évals : au retour du quota aucun raf review conforme, le dernier verdict est rendu', async () => {
    const { p, depot, bouchon } = await avecEvals();
    mur(p, MUR);
    expect(gestes(passe(p, { lancerRevue: jamais, cli: bouchon(3) }))).toEqual(['REVUE alpha:L1', ATTENTE]);
    const fichier = ecrite(depot, tete(depot), 'VERDICT: non conforme');
    mur(p, null);
    const joues: string[] = [];
    const l = passe(p, { lancerRevue: jamais, cli: espion(joues, bouchon(0)) });
    expect(l, l.join('\n')).toContain(refaite('le fichier dit « non conforme »'));
    expect([joues, gestes(l), statut(depot)]).toEqual([[], [], 'todo']);
    sansVerdictNote();
    // le passage qui suit lit le dernier verdict, comme main : non conforme (sans machine qui corrige, la suite monte au lead)
    const suite = passe(p, { lancerRevue: jamais, cli: espion(joues, bouchon(0)) });
    expect(suite, suite.join('\n')).toContain(`REVUE alpha:L1 : non conforme → ${fichier}`);
    expect(suite.find((x) => x.startsWith('SUITE alpha:L1'))).toMatch(/aucune machine du moteur ne déclare corriger/);
    expect([joues, statut(depot)]).toEqual([['raf review L1 non conforme'], 'todo']);
  });

  it('revue refaite au même sha avec le même verdict pendant l\'attente (autre rapport, même ligne VERDICT) : intégrée au retour du quota', async () => {
    const { p, depot, appels, bouchon } = await avecEvals();
    mur(p, MUR);
    expect(gestes(passe(p, { lancerRevue: jamais, cli: bouchon(3) }))).toEqual(['REVUE alpha:L1', ATTENTE]);
    ecrite(depot, tete(depot), '**Relu une seconde fois :** y.\nVERDICT: conforme');
    mur(p, null);
    expect(gestes(passe(p, { lancerRevue: jamais, cli: bouchon(0) }))).toEqual(['INTÉGRÉ alpha:L1']);
    expect([appels, statut(depot)]).toEqual([['eval L1'], 'done']);
  });

  it('cas voisin 2 — revue relancée pendant l\'attente, verrou tenu sans verdict au retour du quota : ni éval ni intégration ; verdict écrit et verrou rendu : intégré', async () => {
    const { p, depot, appels, bouchon } = await avecEvals();
    mur(p, MUR);
    expect(gestes(passe(p, { lancerRevue: jamais, cli: bouchon(3) }))).toEqual(['REVUE alpha:L1', ATTENTE]);
    const verrou = verrouDe(ecrite(depot, tete(depot), ''));
    expect(takeLock(verrou, { pid: process.pid, wave: 'revue L1', started: plus(9).toISOString() }).ok).toBe(true);
    mur(p, null);
    const joues: string[] = [];
    const l = passe(p, { lancerRevue: jamais, cli: espion(joues, bouchon(0)) });
    expect(l, l.join('\n')).toContain(refaite(`revue en cours, pid ${process.pid}`));
    expect([joues, appels, gestes(l), statut(depot)]).toEqual([[], [], [], 'todo']);
    sansVerdictNote();
    const tenue = passe(p, { lancerRevue: jamais, cli: espion(joues, bouchon(0)) });
    expect(tenue).toContain(`revue de alpha:L1 déjà en cours (pid ${process.pid}) : pas relancée`);
    expect([joues, gestes(tenue)]).toEqual([[], []]);
    ecrite(depot, tete(depot), 'VERDICT: conforme');
    releaseLock(verrou, process.pid);
    expect(gestes(passe(p, { lancerRevue: jamais, cli: bouchon(0) }))).toEqual(['REVUE alpha:L1', 'INTÉGRÉ alpha:L1']);
    expect([appels, statut(depot)]).toEqual([['eval L1'], 'done']);
  });

  it('cas voisin 3 — revue refaite « indécis » au même sha pendant le mur, éval prête à rendre vert : au retour du quota ni éval ni raf done, une revue est relancée', async () => {
    const { p, depot, bouchon } = await avecEvals();
    mur(p, MUR);
    expect(gestes(passe(p, { lancerRevue: jamais, cli: bouchon(3) }))).toEqual(['REVUE alpha:L1', ATTENTE]);
    ecrite(depot, tete(depot), 'VERDICT: indécis');
    mur(p, null);
    const joues: string[] = [];
    const l = passe(p, { lancerRevue: jamais, cli: espion(joues, bouchon(0)) });
    expect(l, l.join('\n')).toContain(refaite('le fichier dit « indécis »'));
    expect([joues, gestes(l), statut(depot)]).toEqual([[], [], 'todo']);
    sansVerdictNote();
    // comme main devant une revue indécise : une session de revue repart au passage qui suit
    const relance = passe(p, { cli: espion(joues, bouchon(0)) });
    expect(relance.filter((x) => x.startsWith('revue lancée alpha:L1')), relance.join('\n')).toHaveLength(1);
    expect([joues, statut(depot)]).toEqual([[], 'todo']);
  });

  /** Dossier parent dont la machine déclare `corriger` (la commande de la preuve : la dernière ligne de la revue reçue), lot fini, revue non conforme écrite. */
  const aCorriger = async (): Promise<{ p: string; depot: string; sha: string; corrige: string }> => {
    const { p, depot } = await parent();
    const yaml = join(p, 'cadence.yaml');
    writeFileSync(yaml, readFileSync(yaml, 'utf8').replace("lancer: 'true'", "lancer: 'true', corriger: 'tail -1 {revue} > ../corrige'"));
    const sha = brancheDuRun(depot, 'x.txt', 'x\n');
    ecrite(depot, sha, 'VERDICT: non conforme');
    fini(depot);
    mur(p, MUR);
    const l = passe(p, { lancerRevue: jamais });
    expect(l.filter((x) => /^(REVUE|CORRECTION) alpha:L1/.test(x)).map((x) => x.split(' :')[0]), l.join('\n')).toEqual(['REVUE alpha:L1', 'CORRECTION alpha:L1']);
    expect(existsSync(join(p, 'corrige'))).toBe(false); // le mur retient le lancement de la correction
    return { p, depot, sha, corrige: join(p, 'corrige') };
  };

  /** Le run qui attendait le quota a repris et fini : la machine ne montre plus rien, sa place est libre (l'état `[]` de la preuve du cas voisin 1). */
  const finDuMur = (p: string): void => writeFileSync(join(p, 'etat.json'), '[]');

  it('cas voisin 1 — non conforme réexaminé « conforme » au même sha pendant le mur : à sa levée aucune correction lancée, SUITE au lead une fois ; revue inchangée : correction lancée', async () => {
    const { p, depot, sha, corrige } = await aCorriger();
    ecrite(depot, sha, 'VERDICT: conforme');
    finDuMur(p);
    const SUITE = 'SUITE alpha:L1 au lead : revue refaite depuis son verdict « non conforme » (le fichier dit « conforme ») : correction retirée, code déjà reporté sur la branche courante';
    const l = passe(p, { lancerRevue: jamais });
    expect(l.filter((x) => /^(SUITE|correction) /.test(x)), l.join('\n')).toEqual([SUITE]);
    // la ligne dit vrai : le code du lot est bien sur main, et la suite est au journal
    expect([existsSync(corrige), existsSync(join(depot, 'x.txt')), lireJournal(home).at(-1)!.type]).toEqual([false, true, 'suite']);
    const apres = passe(p, { lancerRevue: jamais });
    expect([apres.filter((x) => /^(SUITE|correction|REVUE|revue lancée) /.test(x)), existsSync(corrige)], apres.join('\n')).toEqual([[], false]);

    const meme = await aCorriger();
    finDuMur(meme.p);
    const lance = passe(meme.p, { lancerRevue: jamais });
    expect(lance.filter((x) => x.startsWith('correction alpha:L1 sur m1')), lance.join('\n')).toHaveLength(1);
    expect(readFileSync(meme.corrige, 'utf8').trim()).toBe('VERDICT: non conforme');
  });

  // Relecture du lot (sous-agent, 31-12) : trois écarts de la relecture du fichier, chacun rejoué ici sur le scénario de sa preuve.
  it('relecture 1 — correction en attente, revue refaite encore en cours (verrou) : la correction attend son verdict, sans SUITE ; rendue « non conforme » : elle part', async () => {
    const { p, depot, sha, corrige } = await aCorriger();
    const verrou = verrouDe(ecrite(depot, sha, ''));
    expect(takeLock(verrou, { pid: process.pid, wave: 'revue L1', started: plus(9).toISOString() }).ok).toBe(true);
    finDuMur(p);
    const l = passe(p, { lancerRevue: jamais });
    expect(l.filter((x) => /^(SUITE|correction) /.test(x)), l.join('\n')).toEqual([]);
    expect(l.join('\n')).toContain(`en attente : alpha:L1 correction en attente (revue en cours, pid ${process.pid})`);
    expect([existsSync(corrige), lireEtat(home).lances[0]!.correction!.cause]).toEqual([false, undefined]);
    ecrite(depot, sha, 'VERDICT: non conforme');
    releaseLock(verrou, process.pid);
    const lance = passe(p, { lancerRevue: jamais });
    expect(lance.filter((x) => /^(SUITE|correction) /.test(x)).map((x) => x.split(' ·')[0]), lance.join('\n')).toEqual(['correction alpha:L1 sur m1']);
    expect(readFileSync(corrige, 'utf8').trim()).toBe('VERDICT: non conforme');
  });

  it('relecture 2 — revue refaite au même sha, toujours non conforme, autre fin de ligne (« (second avis) », le texte de secondAvis) : la correction part, sur la revue refaite', async () => {
    const { p, depot, sha, corrige } = await aCorriger();
    ecrite(depot, sha, 'VERDICT: non conforme (second avis)');
    finDuMur(p);
    const l = passe(p, { lancerRevue: jamais });
    expect(l.filter((x) => /^(SUITE|correction) /.test(x)).map((x) => x.split(' ·')[0]), l.join('\n')).toEqual(['correction alpha:L1 sur m1']);
    expect(readFileSync(corrige, 'utf8').trim()).toBe('VERDICT: non conforme (second avis)');
  });

  it('relecture 3 — fichier de revue retiré pendant l\'attente des évals : verdict inconnu, ni éval ni raf done au retour du quota, une revue est relancée', async () => {
    const { p, depot, bouchon } = await avecEvals();
    mur(p, MUR);
    expect(gestes(passe(p, { lancerRevue: jamais, cli: bouchon(3) }))).toEqual(['REVUE alpha:L1', ATTENTE]);
    rmSync(fichierRevue(depot, 'L1'));
    mur(p, null);
    const joues: string[] = [];
    const l = passe(p, { lancerRevue: jamais, cli: espion(joues, bouchon(0)) });
    expect(l, l.join('\n')).toContain(refaite('le fichier de revue n\'existe plus'));
    expect([joues, gestes(l), statut(depot)]).toEqual([[], [], 'todo']);
    sansVerdictNote();
    const relance = passe(p, { cli: espion(joues, bouchon(0)) });
    expect(relance.filter((x) => x.startsWith('revue lancée alpha:L1')), relance.join('\n')).toHaveLength(1);
    expect([joues, statut(depot)]).toEqual([[], 'todo']);
  });

  it('revueRefaite : liste fermée de ce qui défait un verdict rendu (verrou, fichier, en-tête, lot, sha, classe de la ligne VERDICT) ; même classe au même sha : le verdict tient', () => {
    const fichier = join(tempDir(), 'alpha-L1.md');
    const sha = 'a'.repeat(40);
    const ecrit = (corps: string, o: { lot?: string; sha?: string } = {}): void =>
      writeFileSync(fichier, `projet: alpha\nlot: ${o.lot ?? 'L1'}\nref: big-blue/L1\nsha: ${o.sha ?? sha}\ndate: 2026-12-30 20:03\ndurée: 565 s\nrc: 0\n---\n${corps}\n`);
    /** Ce qui sépare un verdict `rendu` du fichier tel qu'il est, null quand le verdict tient. */
    const ecart = (rendu = 'conforme', revue: object = {}): string | null => {
      const r = revueRefaite({ projet: 'alpha', lot: 'L1', machine: 'm1', a: T0.toISOString(),
        fini: plus(5).toISOString(), revue: { a: plus(5).toISOString(), fichier, sha, verdict: rendu, ...revue } });
      return r && `${r.dit}${r.enCours ? ' [en cours]' : ''}`;
    };
    expect(ecart()).toBe('le fichier de revue n\'existe plus'); // sans fichier, le verdict est inconnu
    ecrit('VERDICT: conforme');
    expect([ecart(), ecart('non conforme')]).toEqual([null, 'le fichier dit « conforme »']);
    // la classe (conforme, non conforme, non tranché : scripts/revue-cle.mjs), pas le texte : une fin de ligne ajoutée ne défait rien
    ecrit('**VERDICT: non conforme** (second avis)');
    expect([ecart('non conforme'), ecart('non conforme (second avis)'), ecart()]).toEqual([null, null, 'le fichier dit « non conforme (second avis) »']);
    ecrit('VERDICT: conforme après 1 correction');
    expect([ecart(), ecart('non conforme')]).toEqual([null, 'le fichier dit « conforme après 1 correction »']);
    ecrit('VERDICT: indécis');
    expect([ecart(), ecart('non conforme')]).toEqual(['le fichier dit « indécis »', 'le fichier dit « indécis »']);
    ecrit('rapport coupé');
    expect(ecart()).toBe('le fichier n\'a pas de ligne VERDICT');
    ecrit('VERDICT: conforme', { sha: 'b'.repeat(40) });
    expect(ecart()).toBe('le fichier relit le sha bbbbbbbbb, pas aaaaaaaaa');
    ecrit('VERDICT: conforme', { lot: 'L2' });
    expect(ecart()).toBe('le fichier est la revue de L2, pas de L1');
    writeFileSync(fichier, 'VERDICT: conforme\n');
    expect(ecart()).toBe('le fichier n\'a plus d\'en-tête');
    ecrit('VERDICT: conforme');
    expect(takeLock(verrouDe(fichier), { pid: process.pid, wave: 'revue L1', started: T0.toISOString() }).ok).toBe(true);
    expect(ecart()).toBe(`revue en cours, pid ${process.pid} [en cours]`);
    releaseLock(verrouDe(fichier), process.pid);
    expect(ecart()).toBeNull();
    // une revue sans verdict rendu, ou rendue sans sha (pas de revue : déjà intégré) n'a rien à défaire
    ecrit('VERDICT: non conforme');
    expect([ecart('conforme', { verdict: undefined }), ecart('conforme', { sha: undefined })]).toEqual([null, null]);
  });
});

/**
 * L1325 : le fichier de la revue rendue, tel que la session le laisse (en-tête de moteur-revues.ts `revoir`, dernière ligne VERDICT) : le moteur relit
 * ce fichier avant d'agir sur le verdict noté dans l'état, un verdict sans fichier est inconnu. Déclarée en fin de fichier (fonction hissée).
 */
function revueAuFichier(depot: string, lot: string, sha: string, verdict: string): void {
  const fichier = fichierRevue(depot, lot);
  mkdirSync(join(fichier, '..'), { recursive: true });
  writeFileSync(fichier, `projet: alpha\nlot: ${lot}\nsha: ${sha}\npasse: 1\ndate: 2026-12-12 11:05\n---\n\nVERDICT: ${verdict}\n`);
}
