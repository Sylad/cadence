import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { passage } from '../src/lead/moteur.js';
import { lireMoteur } from '../src/lead/moteur-config.js';
import { substituer } from '../src/lead/moteur-machines.js';
import { ecrireEtat, journaliser, lireEtat, lireJournal, type Lance } from '../src/lead/moteur-etat.js';
import { fichierRevue } from '../src/lead/moteur-revues.js';
import type { Cli } from '../src/lead/moteur-integration.js';
import { sharedStateDir } from '../src/session/state.js';
import { tempDir, testPackage } from './helpers.js';

// L1104 : la suite d'une revue jetable sans le lead. Non conforme (du jour) → code reporté sur la branche courante (tests ciblés verts), revue
// notée au plan, correction en tête du moteur (commande `corriger` de la machine, `{revue}`), ou à refaire depuis main si le code ne se reporte
// pas ; au 3e non conforme du jour du lot, SUITE au lead. Conforme → les cas d'éval exigés par raf done sont joués avant lui.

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

const cli: Cli = (bin, args, cwd, e) => {
  const r = spawnSync(process.execPath, [join(testPackage(), 'bin', `${bin}.js`), ...args], { cwd, env: e, encoding: 'utf8' });
  return { code: r.status ?? 1, sortie: `${r.stdout}${r.stderr}` };
};

/** La commande `corriger` par défaut des tests : elle écrit ce qu'elle reçoit dans corr.txt du parent (une ligne par lancement). */
const ECRIT = 'echo "$CADENCE_MOTEUR_LOT $CADENCE_MOTEUR_CORRECTION {revue}" >> ../corr.txt';

/** Le dossier parent au salon, un projet `alpha` au lot L1 ; machine m1 (une place) avec `corriger` (null : sans), état lu dans etat.json. */
async function parent(o: { corriger?: string | null; evals?: boolean; yaml?: string } = {}): Promise<{ p: string; depot: string }> {
  const p = tempDir();
  writeFileSync(join(p, 'etat.json'), '[]');
  const corriger = o.corriger === null ? '' : `, corriger: '${o.corriger ?? ECRIT}'`;
  writeFileSync(join(p, 'cadence.yaml'), ['lead:', '  salon: on', 'moteur:', '  machines:',
    `    - { id: m1, places: 1, lancer: 'true', etat: 'cat ${join(p, 'etat.json')}'${corriger} }`, ''].join('\n'));
  const depot = join(p, 'alpha');
  mkdirSync(depot);
  await run(['init', '--project', 'alpha', '--no-hook'], { cwd: depot, env: env(), out: () => {}, err: () => {}, now: () => T0 });
  appendFileSync(join(depot, 'cadence.yaml'), '\nporte:\n  test: "true"\n  testReplay: "! grep -l ROUGE {files}"\n');
  if (o.evals) {
    appendFileSync(join(depot, 'cadence.yaml'), 'evals:\n  - { paths: ["skills/**"], cases: [cas-un] }\n');
    mkdirSync(join(depot, 'evals', 'cas-un'), { recursive: true });
    writeFileSync(join(depot, 'evals', 'cas-un', 'prompt.md'), 'question\n');
  }
  if (o.yaml) appendFileSync(join(depot, 'cadence.yaml'), o.yaml);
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
  mkdirSync(join(wt, nom, '..'), { recursive: true });
  writeFileSync(join(wt, nom), contenu);
  g(wt, 'add', nom);
  g(wt, 'commit', '-qm', 'feat(L1): x');
  return g(wt, 'rev-parse', 'HEAD');
}

/** Un commit sur la branche courante du dépôt (fichier → contenu) ; rend son sha. */
function commitSur(dir: string, fichiers: Record<string, string>, message: string): string {
  for (const [nom, contenu] of Object.entries(fichiers)) {
    mkdirSync(join(dir, nom, '..'), { recursive: true });
    writeFileSync(join(dir, nom), contenu);
  }
  g(dir, 'add', '-A');
  g(dir, 'commit', '-qm', message);
  return g(dir, 'rev-parse', 'HEAD');
}

/** La branche du run partie de HEAD, un commit du lot par entrée de `commits` (fichier → contenu) ; rend sa tête. */
function runDe(depot: string, commits: Record<string, string>[]): string {
  const wt = join(tempDir(), 'wt');
  g(depot, 'worktree', 'add', '-q', '-b', 'cadence/run-r-alpha', wt);
  return commits.map((c, i) => commitSur(wt, c, `feat(L1): commit ${i + 1}`)).at(-1)!;
}

/**
 * L1325 : le fichier de la revue rendue, tel que la session le laisse (en-tête de moteur-revues.ts `revoir`, dernière ligne VERDICT) : le moteur relit
 * ce fichier avant d'agir sur le verdict noté dans l'état, un verdict sans fichier est inconnu.
 */
function revueAuFichier(depot: string, sha: string, verdict: string): void {
  const fichier = fichierRevue(depot, 'L1');
  mkdirSync(join(fichier, '..'), { recursive: true });
  writeFileSync(fichier, `projet: alpha\nlot: L1\nsha: ${sha}\npasse: 1\ndate: 2026-12-12 11:05\n---\n\nVERDICT: ${verdict}\n`);
}

/** Le lancement fini du lot dont la revue jetable a rendu `verdict` au sha `sha` (journalisée comme le fait moteur-revues.ts). */
function lanceRevu(depot: string, sha: string, verdict: string): Lance {
  revueAuFichier(depot, sha, verdict);
  journaliser(home, { a: plus(6).toISOString(), type: 'revue', projet: 'alpha', lot: 'L1', cause: verdict, fichier: fichierRevue(depot, 'L1') });
  return { projet: 'alpha', lot: 'L1', machine: 'm1', a: T0.toISOString(), run: 'r-alpha', fini: plus(5).toISOString(), depot,
    revue: { a: plus(5).toISOString(), fichier: fichierRevue(depot, 'L1'), sha, pid: 1, verdict, fin: plus(6).toISOString() } };
}
const etat = (lances: Lance[], refus: Record<string, number> = {}): void =>
  ecrireEtat(home, { lances, refus, trous: {}, questions: [], oublies: [], runsIgnores: [] });

const passe = (p: string, o: { cli?: Cli; a?: number } = {}): string[] =>
  passage(p, '2026-12-12', { env: env(), now: plus(o.a ?? 10), horloge: () => plus(o.a ?? 10), home, lancerRevue: () => ({ pid: 1 }), cli: o.cli ?? cli });
const corr = (p: string): string[] => (existsSync(join(p, 'corr.txt')) ? readFileSync(join(p, 'corr.txt'), 'utf8').trim().split('\n') : []);
const planDe = (depot: string): string => readFileSync(join(depot, '.cadence/raf.yaml'), 'utf8');

describe('L1104 — revue non conforme : code reporté, correction en tête du moteur', () => {
  it('code reporté (test ciblé vert), revue notée au plan et commitée, correction lancée en tête avec {revue} ; une seule fois', async () => {
    const { p, depot } = await parent();
    const avant = g(depot, 'rev-parse', 'HEAD');
    etat([lanceRevu(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'non conforme')]);
    const l = passe(p);
    expect(l.find((x) => x.startsWith('CORRECTION')), l.join('\n')).toMatch(
      /^CORRECTION alpha:L1 : en tête du moteur \(non conforme n° 1 du jour\) ; 1 commit\(s\) reporté\(s\) sur main [0-9a-f]{9}, 1 test\(s\) ciblé\(s\) verts, revue notée au plan, commitée [0-9a-f]{9}$/);
    expect(g(depot, 'log', '--format=%s', `${avant}..HEAD`).split('\n')).toHaveLength(2);
    expect(existsSync(join(depot, 'x.test.ts'))).toBe(true);
    expect(g(depot, 'status', '--porcelain', '--untracked-files=no')).toBe('');
    expect(planDe(depot)).toMatch(/non conforme : revue auto [0-9a-f]{9} \(\.cadence\/revues\/alpha-L1\.md\), reporté sur main/);
    expect(planDe(depot)).not.toMatch(/status: done/);
    expect(l.some((x) => x.startsWith('correction alpha:L1 sur m1'))).toBe(true);
    expect(corr(p)).toEqual([`L1 reporte ${fichierRevue(depot, 'L1')}`]);
    const e = lireEtat(home);
    expect(e.lances).toHaveLength(2);
    expect(e.lances[1]).toMatchObject({ projet: 'alpha', lot: 'L1', corrige: 1 });
    expect(lireJournal(home).filter((x) => x.type === 'correction')).toHaveLength(1);
    // deux passages à la suite : ni second report, ni seconde correction
    passe(p, { a: 11 });
    passe(p, { a: 20 });
    expect(corr(p)).toHaveLength(1);
    expect(lireJournal(home).filter((x) => x.type === 'correction')).toHaveLength(1);
    const court: string[] = [];
    await run(['lead', 'tour', '--court'], { cwd: p, env: env(), out: (x) => court.push(x), err: () => {}, now: () => plus(21) });
    expect(court.some((x) => x.startsWith('CORRECTION alpha:L1 : en tête du moteur'))).toBe(true);
  });

  it('conflit au report : main inchangée hors plan, la correction refait le lot depuis main (CADENCE_MOTEUR_CORRECTION=refaire)', async () => {
    const { p, depot } = await parent();
    const sha = brancheDuRun(depot, 'x.txt', 'branche\n');
    writeFileSync(join(depot, 'x.txt'), 'main\n');
    g(depot, 'add', 'x.txt');
    g(depot, 'commit', '-qm', 'chore: x sur main');
    etat([lanceRevu(depot, sha, 'non conforme')]);
    const l = passe(p);
    expect(l.find((x) => x.startsWith('CORRECTION')), l.join('\n')).toMatch(/à refaire depuis la branche courante\) ; report de 1 commit\(s\) .* en échec/);
    expect(readFileSync(join(depot, 'x.txt'), 'utf8')).toBe('main\n');
    expect(g(depot, 'status', '--porcelain', '--untracked-files=no')).toBe('');
    expect(planDe(depot)).toMatch(/non reporté sur main : à refaire/);
    expect(corr(p)).toEqual([`L1 refaire ${fichierRevue(depot, 'L1')}`]);
  });

  it('test ciblé rouge : le code est retiré de main, la correction refait le lot', async () => {
    const { p, depot } = await parent();
    const avant = g(depot, 'rev-parse', 'HEAD');
    etat([lanceRevu(depot, brancheDuRun(depot, 'x.test.ts', 'ROUGE\n'), 'non conforme')]);
    const l = passe(p);
    expect(l.find((x) => x.startsWith('CORRECTION')), l.join('\n')).toMatch(/tests ciblés rouges .* main remise à [0-9a-f]{9}, revue notée au plan/);
    expect(existsSync(join(depot, 'x.test.ts'))).toBe(false);
    expect(g(depot, 'log', '--format=%s', `${avant}..HEAD`)).toMatch(/^plan: /);
    expect(corr(p)[0]).toMatch(/^L1 refaire /);
  });

  it('3e non conforme du jour : code reporté, pas de correction, SUITE au lead ; ceux de la veille ne comptent pas', async () => {
    for (const [veille, attendu] of [[false, 'suite'], [true, 'correction']] as const) {
      home = tempDir();
      const { p, depot } = await parent();
      for (const a of [veille ? -24 * 60 : 1, veille ? -24 * 60 + 5 : 3]) {
        journaliser(home, { a: plus(a).toISOString(), type: 'revue', projet: 'alpha', lot: 'L1', cause: 'non conforme', fichier: 'f' });
      }
      // un non conforme d'un autre lot ne compte pas
      journaliser(home, { a: plus(2).toISOString(), type: 'revue', projet: 'alpha', lot: 'L2', cause: 'non conforme', fichier: 'f' });
      etat([lanceRevu(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'non conforme : 2 majeurs')]);
      const l = passe(p);
      if (attendu === 'suite') {
        expect(l.find((x) => x.startsWith('SUITE')), l.join('\n')).toMatch(/^SUITE alpha:L1 au lead : 3e non conforme du jour : plus de correction automatique ; 1 commit\(s\) reporté\(s\)/);
        expect(corr(p)).toEqual([]);
        expect(lireEtat(home).lances[0]!.correction).toBeUndefined();
      } else {
        expect(l.find((x) => x.startsWith('CORRECTION')), l.join('\n')).toMatch(/non conforme n° 1 du jour/);
        expect(corr(p)).toHaveLength(1);
      }
      expect(existsSync(join(depot, 'x.test.ts'))).toBe(true);
    }
  });

  it('revue rendue à 23 h 50, passage à 0 h 10 : traitée, et comptée au jour de la revue (3e de ce jour-là : SUITE)', async () => {
    const { p, depot } = await parent();
    const fin = new Date(2026, 11, 12, 23, 50), apres = new Date(2026, 11, 13, 0, 10);
    for (const h of [9, 14, 23]) {
      journaliser(home, { a: new Date(2026, 11, 12, h, h === 23 ? 50 : 0).toISOString(), type: 'revue', projet: 'alpha', lot: 'L1', cause: 'non conforme', fichier: 'f' });
    }
    const sha = brancheDuRun(depot, 'x.test.ts', 'vert\n');
    revueAuFichier(depot, sha, 'non conforme');
    etat([{ projet: 'alpha', lot: 'L1', machine: 'm1', a: T0.toISOString(), run: 'r-alpha', fini: fin.toISOString(), depot,
      revue: { a: fin.toISOString(), fichier: fichierRevue(depot, 'L1'), sha, pid: 1, verdict: 'non conforme', fin: fin.toISOString() } }]);
    const l = passage(p, '2026-12-13', { env: env(), now: apres, horloge: () => apres, home, lancerRevue: () => ({ pid: 1 }), cli });
    expect(l.find((x) => x.startsWith('SUITE')), l.join('\n')).toMatch(/3e non conforme du jour/);
    expect(existsSync(join(depot, 'x.test.ts'))).toBe(true);
  });

  it('aucune machine ne déclare corriger : code reporté, SUITE au lead', async () => {
    const { p, depot } = await parent({ corriger: null });
    etat([lanceRevu(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'non conforme')]);
    expect(passe(p).find((x) => x.startsWith('SUITE'))).toMatch(/^SUITE alpha:L1 au lead : aucune machine du moteur ne déclare corriger ; 1 commit/);
    expect(lireJournal(home).filter((x) => x.type === 'suite')).toHaveLength(1);
  });

  it('lot done au plan avant le lancement de la correction : retirée, rien lancé', async () => {
    const { p, depot } = await parent();
    const l = lanceRevu(depot, 'a'.repeat(40), 'non conforme');
    l.integration = { a: plus(7).toISOString(), sha: 'x' };
    l.correction = { a: plus(7).toISOString(), n: 1, refaire: false, fichier: fichierRevue(depot, 'L1') };
    etat([l]);
    writeFileSync(join(depot, '.cadence/raf.yaml'), planDe(depot).replace(/status: todo/, 'status: done'));
    const lignes = passe(p);
    expect(lignes).toContain('correction de alpha:L1 retirée : L1 done au plan');
    expect(corr(p)).toEqual([]);
    expect(lireEtat(home).lances[0]!.correction?.cause).toMatch(/done au plan/);
  });

  it('correction refusée deux fois : SUITE au lead une fois, plus relancée ; en échec ssh (255) : lancement douteux, pas de SUITE', async () => {
    const pending = (depot: string): Lance => {
      const l = lanceRevu(depot, 'a'.repeat(40), 'non conforme');
      l.integration = { a: plus(7).toISOString(), sha: 'x' };
      l.correction = { a: plus(7).toISOString(), n: 1, refaire: false, fichier: fichierRevue(depot, 'L1') };
      return l;
    };
    const { p, depot } = await parent({ corriger: 'false' });
    etat([pending(depot)]);
    passe(p);
    const l2 = passe(p, { a: 12 });
    expect(l2.find((x) => x.startsWith('SUITE')), l2.join('\n')).toMatch(/^SUITE alpha:L1 au lead : correction refusée 2 fois/);
    passe(p, { a: 14 });
    expect(lireJournal(home).filter((x) => x.type === 'suite')).toHaveLength(1);
    expect(lireJournal(home).filter((x) => x.type === 'refus')).toHaveLength(2);

    home = tempDir();
    const b = await parent({ corriger: 'exit 255' });
    etat([pending(b.depot)]);
    const l3 = passe(b.p);
    expect(l3.filter((x) => x.startsWith('SUITE'))).toEqual([]);
    const e = lireEtat(home);
    expect(e.lances).toHaveLength(2);
    expect(e.lances[1]!.douteux).toMatch(/^code 255/);
  });

  it('2e non conforme du jour (la correction elle-même) : une 2e correction est lancée, le lancement d\'avant ne la fait pas croire lancée', async () => {
    const { p, depot } = await parent();
    const premier = lanceRevu(depot, 'a'.repeat(40), 'non conforme');
    premier.integration = { a: plus(7).toISOString(), sha: 'x' };
    premier.correction = { a: plus(7).toISOString(), n: 1, refaire: false, fichier: fichierRevue(depot, 'L1') };
    const second: Lance = { projet: 'alpha', lot: 'L1', machine: 'm1', a: plus(8).toISOString(), run: 'r-2', depot, corrige: 1, fini: plus(20).toISOString(),
      integration: { a: plus(30).toISOString(), sha: 'y' },
      correction: { a: plus(30).toISOString(), n: 2, refaire: true, fichier: fichierRevue(depot, 'L1') } };
    etat([premier, second]);
    passe(p, { a: 31 });
    expect(corr(p)).toEqual([`L1 refaire ${fichierRevue(depot, 'L1')}`]);
    expect(lireEtat(home).lances.at(-1)).toMatchObject({ corrige: 2 });
    passe(p, { a: 32 });
    expect(corr(p)).toHaveLength(1);
  });

  it('le run fini du lancement corrigé n\'est pas pris pour celui de la correction (grâce en cours)', async () => {
    const { p, depot } = await parent();
    const vieux = lanceRevu(depot, 'a'.repeat(40), 'non conforme');
    vieux.integration = { a: plus(7).toISOString(), sha: 'x' };
    vieux.correction = { a: plus(7).toISOString(), n: 1, refaire: false, fichier: fichierRevue(depot, 'L1') };
    etat([vieux, { projet: 'alpha', lot: 'L1', machine: 'm1', a: plus(9).toISOString(), depot, corrige: 1 }]);
    writeFileSync(join(p, 'etat.json'), JSON.stringify([{ id: 'r-alpha', projet: 'alpha', lot: 'L1', fini: true }]));
    passe(p);
    const e = lireEtat(home);
    expect(e.lances[1]!.fini).toBeUndefined();
    expect(e.lances[1]!.run).toBeUndefined();
    expect(corr(p)).toEqual([]);
  });
});

describe('L1104 — revue conforme : cas d\'éval exigés avant raf done', () => {
  /** `cli` où `cadence eval` est remplacé : `code`, et un verdict vert écrit pour la tête quand `vert`. */
  const avecEval = (code: number, vert: boolean): Cli => (bin, args, cwd, e) => {
    if (bin !== 'cadence' || args[0] !== 'eval') return cli(bin, args, cwd, e);
    if (vert) {
      const f = join(sharedStateDir(cwd), 'evals-lots.json');
      mkdirSync(join(f, '..'), { recursive: true });
      writeFileSync(f, JSON.stringify([{ case: 'cas-un', lot: 'L1', sha: g(cwd, 'rev-parse', 'HEAD'), code: 0, score: 1, date: plus(8).toISOString(), dir: 'evals/results/x' }]));
    }
    return { code, sortie: code ? 'cas-un : rouge' : 'cas-un : vert' };
  };

  it('éval non jugée (code 3, L1287) : SUITE au lead le dit, sans « rouges »', async () => {
    home = tempDir();
    const { p, depot } = await parent({ evals: true });
    etat([lanceRevu(depot, brancheDuRun(depot, 'skills/a/SKILL.md', 'texte\n'), 'conforme')]);
    const l = passe(p, { cli: (bin, args, cwd, e) => (bin === 'cadence' && args[0] === 'eval' ? { code: 3, sortie: 'L1 : cas-un non jugée(s) (auth)' } : cli(bin, args, cwd, e)) });
    const suite = l.find((x) => x.startsWith('SUITE'))!;
    expect(suite).toMatch(/cas d'éval non jugée \(L1 : cas-un non jugée/);
    expect(suite).not.toMatch(/rouges/);
  });

  it('éval rouge, ou « verte » sans verdict pour la tête : main remise, SUITE au lead ; verte : INTÉGRÉ', async () => {
    for (const [c, vert, attendu] of [[1, false, /cas d'éval rouges ou non joués \(cas-un : rouge\)/], [0, false, /cas d'éval sans verdict vert pour la tête/], [0, true, null]] as const) {
      home = tempDir();
      const { p, depot } = await parent({ evals: true });
      const avant = g(depot, 'rev-parse', 'HEAD');
      etat([lanceRevu(depot, brancheDuRun(depot, 'skills/a/SKILL.md', 'texte\n'), 'conforme')]);
      const l = passe(p, { cli: avecEval(c, vert) });
      if (attendu) {
        expect(l.find((x) => x.startsWith('SUITE')), l.join('\n')).toMatch(attendu);
        expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
      } else {
        expect(l.find((x) => x.startsWith('INTÉGRÉ')), l.join('\n')).toBeDefined();
        expect(planDe(depot)).toMatch(/status: done/);
      }
    }
  });

  it('un lot qui ne touche aucun fichier couvert n\'appelle pas cadence eval', async () => {
    const { p, depot } = await parent({ evals: true });
    let appels = 0;
    const compte: Cli = (bin, args, cwd, e) => {
      if (bin === 'cadence' && args[0] === 'eval') appels++;
      return cli(bin, args, cwd, e);
    };
    etat([lanceRevu(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme')]);
    expect(passe(p, { cli: compte }).some((x) => x.startsWith('INTÉGRÉ'))).toBe(true);
    expect(appels).toBe(0);
  });
});

describe('L1104 — clé corriger', () => {
  const m = { id: 'a', lancer: 'x', etat: 'y' };
  it('corriger lue ; vide refusée ; {revue} refusée dans lancer', () => {
    expect(lireMoteur('c', { machines: [{ ...m, corriger: 'cadence run "c" --piece {revue}' }] }).machines[0]!.corriger).toBe('cadence run "c" --piece {revue}');
    expect(() => lireMoteur('c', { machines: [{ ...m, corriger: '' }] })).toThrow('moteur.machines[0].corriger doit être une commande non vide');
    expect(() => lireMoteur('c', { machines: [{ ...m, lancer: 'run {revue}' }] })).toThrow("{revue} n'a de valeur que dans corriger");
  });
});

describe('L1104, revue 1 — M1 : les cas d\'éval se lisent sur tous les commits du lot, comme raf done', () => {
  /** `cli` où `cadence eval` est compté et écrit un verdict vert pour la tête. */
  const evalVert = (appels: string[]): Cli => (bin, args, cwd, e) => {
    if (bin !== 'cadence' || args[0] !== 'eval') return cli(bin, args, cwd, e);
    appels.push(args.join(' '));
    const f = join(sharedStateDir(cwd), 'evals-lots.json');
    mkdirSync(join(f, '..'), { recursive: true });
    writeFileSync(f, JSON.stringify([{ case: 'cas-un', lot: 'L1', sha: g(cwd, 'rev-parse', 'HEAD'), code: 0, score: 1, date: plus(8).toISOString(), dir: 'evals/results/x' }]));
    return { code: 0, sortie: 'cas-un : vert' };
  };

  it('1re passe reportée (fichier couvert), correction qui ne touche que du code : cadence eval est joué, raf done ne refuse pas', async () => {
    const { p, depot } = await parent({ evals: true });
    // la 1re passe, non conforme, reportée sur main par le moteur : un commit du lot qui touche un fichier couvert
    commitSur(depot, { 'skills/a/SKILL.md': 'texte\n' }, 'feat(L1): passe 1');
    etat([lanceRevu(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme')]);
    const appels: string[] = [];
    const l = passe(p, { cli: evalVert(appels) });
    expect(l.find((x) => x.startsWith('INTÉGRÉ')), l.join('\n')).toBeDefined();
    expect(appels).toEqual(['eval L1']);
    expect(planDe(depot)).toMatch(/status: done/);
  });

  it('un fichier couvert touché sur main par un autre que le lot ne fait pas jouer cadence eval', async () => {
    const { p, depot } = await parent({ evals: true });
    commitSur(depot, { 'skills/b/SKILL.md': 'texte\n' }, 'chore: un autre');
    etat([lanceRevu(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'conforme')]);
    const appels: string[] = [];
    expect(passe(p, { cli: evalVert(appels) }).some((x) => x.startsWith('INTÉGRÉ'))).toBe(true);
    expect(appels).toEqual([]);
  });
});

describe('L1104, revue 1 — M3 : conflit du report réglé par le résolveur du projet (clé conflicts)', () => {
  /** Un résolveur (script sh, le fichier en conflit en `$1`) et la clé `conflicts` qui le déclare pour b.json. */
  function resolveur(corps: string): { yaml: string; appels: string } {
    const dir = tempDir(), appels = join(dir, 'appels.txt');
    writeFileSync(join(dir, 'resoudre.sh'), `echo "$1" >> ${appels}\n${corps}\n`);
    return { yaml: `conflicts:\n  - { paths: ["b.json"], command: "sh ${join(dir, 'resoudre.sh')}" }\n`, appels };
  }
  const UNION = '{ git show ":2:$1"; git show ":3:$1"; } | sort -u > "$1"';
  /** b.json relevé sur main et par le run (deux lots du même jour) : le report du run entre en conflit ; `autres` : les autres commits du run. */
  async function conflit(o: { yaml?: string; run?: Record<string, string>[]; main?: Record<string, string> } = {}): Promise<{ p: string; depot: string; sha: string; avant: string }> {
    const { p, depot } = await parent(o.yaml === undefined ? {} : { yaml: o.yaml });
    commitSur(depot, { 'b.json': 'a\n', 'x.txt': 'base\n' }, 'chore: base');
    const sha = runDe(depot, o.run ?? [{ 'b.json': 'a\nrun\n' }]);
    const avant = commitSur(depot, { 'b.json': 'a\nmain\n', ...o.main }, 'chore: un autre lot relève b.json');
    return { p, depot, sha, avant };
  }
  const propre = (depot: string): string => g(depot, 'status', '--porcelain', '--untracked-files=no');

  it('revue conforme : conflit réglé, lot intégré, la ligne le dit', async () => {
    const r = resolveur(UNION);
    const { p, depot, sha } = await conflit({ yaml: r.yaml });
    etat([lanceRevu(depot, sha, 'conforme')]);
    const l = passe(p);
    expect(l.find((x) => x.startsWith('INTÉGRÉ')), l.join('\n')).toMatch(/^INTÉGRÉ alpha:L1 : 1 commit\(s\) reporté\(s\) sur main .* ; conflit de b\.json réglé \(clé conflicts\)$/);
    expect(readFileSync(join(depot, 'b.json'), 'utf8')).toBe('a\nmain\nrun\n');
    expect(planDe(depot)).toMatch(/status: done/);
    expect(propre(depot)).toBe('');
    expect(readFileSync(r.appels, 'utf8')).toBe('b.json\n');
  });

  it('revue non conforme : conflit réglé, le code est reporté (correction « reporte », pas « refaire »)', async () => {
    const r = resolveur(UNION);
    const { p, depot, sha } = await conflit({ yaml: r.yaml });
    etat([lanceRevu(depot, sha, 'non conforme')]);
    const l = passe(p);
    expect(l.find((x) => x.startsWith('CORRECTION')), l.join('\n')).toMatch(/1 commit\(s\) reporté\(s\) sur main .* ; conflit de b\.json réglé \(clé conflicts\)$/);
    expect(readFileSync(join(depot, 'b.json'), 'utf8')).toBe('a\nmain\nrun\n');
    expect(corr(p)).toEqual([`L1 reporte ${fichierRevue(depot, 'L1')}`]);
  });

  it('sans clé conflicts : comme avant (à refaire), la cause de git', async () => {
    const { p, depot, sha, avant } = await conflit();
    etat([lanceRevu(depot, sha, 'non conforme')]);
    const l = passe(p);
    expect(l.find((x) => x.startsWith('CORRECTION')), l.join('\n')).toMatch(/à refaire depuis la branche courante\) ; report de 1 commit\(s\) .* en échec/);
    expect(g(depot, 'rev-parse', 'HEAD~1')).toBe(avant);
    expect(readFileSync(join(depot, 'b.json'), 'utf8')).toBe('a\nmain\n');
  });

  it('un autre fichier en conflit, sans résolveur : rien n\'est réglé, le résolveur n\'est pas joué, la branche est remise', async () => {
    const r = resolveur(UNION);
    const { p, depot, sha, avant } = await conflit({ yaml: r.yaml, run: [{ 'b.json': 'a\nrun\n', 'x.txt': 'run\n' }], main: { 'x.txt': 'main\n' } });
    etat([lanceRevu(depot, sha, 'conforme')]);
    const l = passe(p);
    expect(l.find((x) => x.startsWith('SUITE')), l.join('\n')).toMatch(/en échec \(conflit sans résolveur déclaré : x\.txt\) ; main remise à [0-9a-f]{9}$/);
    expect(existsSync(r.appels)).toBe(false);
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
    expect(propre(depot)).toBe('');
  });

  it('résolveur en échec, ou qui laisse les marques du conflit : report abandonné, la cause nommée, la branche remise', async () => {
    for (const [corps, attendu] of [
      ['echo "sequence relevé des deux côtés" >&2; exit 1', /en échec \(résolveur de b\.json en échec : sequence relevé des deux côtés\) ; main remise à/],
      ['exit 0', /en échec \(résolveur de b\.json : le fichier garde les marques du conflit\) ; main remise à/],
    ] as const) {
      home = tempDir();
      const { p, depot, sha, avant } = await conflit({ yaml: resolveur(corps).yaml });
      etat([lanceRevu(depot, sha, 'conforme')]);
      const l = passe(p);
      expect(l.find((x) => x.startsWith('SUITE')), l.join('\n')).toMatch(attendu);
      expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
      expect(readFileSync(join(depot, 'b.json'), 'utf8')).toBe('a\nmain\n');
      expect(propre(depot)).toBe('');
    }
  });

  it('1er commit réglé, 2e commit en conflit sans résolveur : tout le report est abandonné (pas un demi-lot sur main)', async () => {
    const r = resolveur(UNION);
    const { p, depot, sha, avant } = await conflit({ yaml: r.yaml, run: [{ 'b.json': 'a\nrun\n' }, { 'x.txt': 'run\n' }], main: { 'x.txt': 'main\n' } });
    etat([lanceRevu(depot, sha, 'non conforme')]);
    const l = passe(p);
    expect(l.find((x) => x.startsWith('CORRECTION')), l.join('\n')).toMatch(/à refaire depuis la branche courante\) ; report de 2 commit\(s\) .* en échec \(conflit sans résolveur déclaré : x\.txt\)/);
    expect(readFileSync(r.appels, 'utf8')).toBe('b.json\n');
    expect(g(depot, 'rev-parse', 'HEAD~1')).toBe(avant);
    expect(readFileSync(join(depot, 'b.json'), 'utf8')).toBe('a\nmain\n');
    expect(propre(depot)).toBe('');
  });

  it('deux commits du run en conflit sur b.json : réglés l\'un après l\'autre', async () => {
    const r = resolveur(UNION);
    const { p, depot, sha } = await conflit({ yaml: r.yaml, run: [{ 'b.json': 'a\nrun\n' }, { 'b.json': 'a\nrun2\n' }] });
    etat([lanceRevu(depot, sha, 'non conforme')]);
    const l = passe(p);
    expect(l.find((x) => x.startsWith('CORRECTION')), l.join('\n')).toMatch(/2 commit\(s\) reporté\(s\) sur main .* ; conflit de b\.json réglé \(clé conflicts\)$/);
    expect(readFileSync(join(depot, 'b.json'), 'utf8')).toBe('a\nmain\nrun\nrun2\n');
    expect(readFileSync(r.appels, 'utf8')).toBe('b.json\nb.json\n');
  });

  it('le résolveur est celui de la branche courante, lu avant le report : une clé conflicts apportée par le lot lui-même n\'est pas jouée', async () => {
    const r = resolveur(UNION);
    const { p, depot, avant } = await conflit({ run: [{ 'autre.txt': 'x\n' }] });
    // le lot apporte la clé dans un commit (cadence.yaml), le conflit vient au suivant
    const wt = g(depot, 'worktree', 'list', '--porcelain').split('\n').filter((x) => x.startsWith('worktree ')).at(-1)!.slice(9);
    appendFileSync(join(wt, 'cadence.yaml'), r.yaml);
    commitSur(wt, {}, 'feat(L1): la clé');
    etat([lanceRevu(depot, commitSur(wt, { 'b.json': 'a\nrun\n' }, 'feat(L1): relève'), 'conforme')]);
    const l = passe(p);
    expect(l.find((x) => x.startsWith('SUITE')), l.join('\n')).toMatch(/report de 3 commit\(s\) .* en échec \(conflit sans résolveur déclaré : b\.json\)/);
    expect(existsSync(r.appels)).toBe(false);
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
  });

  it('conflit réglé puis tests ciblés rouges : le code n\'est pas resté, la ligne ne dit pas le conflit réglé', async () => {
    for (const verdict of ['conforme', 'non conforme'] as const) {
      home = tempDir();
      const { p, depot, sha, avant } = await conflit({ yaml: resolveur(UNION).yaml, run: [{ 'b.json': 'a\nrun\n', 'x.test.ts': 'ROUGE\n' }] });
      etat([lanceRevu(depot, sha, verdict)]);
      const l = passe(p);
      const ligne = l.find((x) => x.startsWith(verdict === 'conforme' ? 'SUITE' : 'CORRECTION'))!;
      expect(ligne, l.join('\n')).toMatch(/tests ciblés rouges .* main remise à/);
      expect(ligne).not.toContain('réglé');
      expect(readFileSync(join(depot, 'b.json'), 'utf8')).toBe('a\nmain\n');
      expect(g(depot, 'rev-parse', verdict === 'conforme' ? 'HEAD' : 'HEAD~1')).toBe(avant);
    }
  });

  it('un résolveur qui modifie un autre fichier suivi : report abandonné, le fichier laissé modifié est nommé', async () => {
    const { p, depot, sha, avant } = await conflit({ yaml: resolveur(`${UNION}; echo z >> x.txt`).yaml });
    etat([lanceRevu(depot, sha, 'conforme')]);
    const l = passe(p);
    expect(l.find((x) => x.startsWith('SUITE')), l.join('\n')).toMatch(/en échec \(résolveur de b\.json : il a modifié x\.txt, laissé modifié\) ; main remise à/);
    expect(g(depot, 'rev-parse', 'HEAD')).toBe(avant);
    expect(propre(depot)).toBe('M x.txt');
    expect(readFileSync(join(depot, 'b.json'), 'utf8')).toBe('a\nmain\n');
  });

  it('résolution égale à la branche courante : le commit vide est sauté, le compte dit 0 commit reporté', async () => {
    const { p, depot, sha, avant } = await conflit({ yaml: resolveur('git show ":2:$1" > "$1"').yaml });
    etat([lanceRevu(depot, sha, 'non conforme')]);
    const l = passe(p);
    expect(l.find((x) => x.startsWith('CORRECTION')), l.join('\n')).toMatch(/ ; 0 commit\(s\) reporté\(s\) sur main /);
    expect(g(depot, 'rev-parse', 'HEAD~1')).toBe(avant);
    expect(propre(depot)).toBe('');
  });

  it('clé conflicts mal formée : dite au conflit (jamais lue « sans résolveur »), sans effet sur un report sans conflit', async () => {
    const yaml = 'conflicts:\n  - { paths: ["b.json"], commande: "true" }\n';
    const a = await conflit({ yaml });
    etat([lanceRevu(a.depot, a.sha, 'conforme')]);
    const l = passe(a.p);
    expect(l.find((x) => x.startsWith('SUITE')), l.join('\n')).toMatch(/en échec \(clé conflicts illisible : .*conflicts\[0\]\.commande inconnu/);
    expect(g(a.depot, 'rev-parse', 'HEAD')).toBe(a.avant);

    home = tempDir();
    const b = await parent({ yaml });
    etat([lanceRevu(b.depot, brancheDuRun(b.depot, 'x.test.ts', 'vert\n'), 'conforme')]);
    expect(passe(b.p).some((x) => x.startsWith('INTÉGRÉ'))).toBe(true);
  });
});

describe('L1104, revue 1 — m4 : run fini sans id d\'un lancement d\'avant', () => {
  /** Le lancement d'avant, fini sans id de run, revu non conforme, sa correction en attente ; puis la correction lancée (sans id non plus). */
  function deuxLancements(depot: string): void {
    const vieux = lanceRevu(depot, 'a'.repeat(40), 'non conforme');
    delete vieux.run;
    vieux.integration = { a: plus(7).toISOString(), sha: 'x' };
    vieux.correction = { a: plus(7).toISOString(), n: 1, refaire: false, fichier: fichierRevue(depot, 'L1') };
    etat([vieux, { projet: 'alpha', lot: 'L1', machine: 'm1', a: plus(9).toISOString(), depot, corrige: 1 }]);
  }

  it('la machine montre encore le run fini (sans id) de la 1re passe : la correction pas encore visible ne passe pas FINIE', async () => {
    const { p, depot } = await parent();
    deuxLancements(depot);
    writeFileSync(join(p, 'etat.json'), JSON.stringify([{ projet: 'alpha', lot: 'L1', fini: true }]));
    const l = passe(p);
    expect(l.filter((x) => x.startsWith('FINI')), l.join('\n')).toEqual([]);
    expect(lireEtat(home).lances[1]!.fini).toBeUndefined();
  });

  it('un 2e run fini sans id du lot est celui de la correction : FINIE', async () => {
    const { p, depot } = await parent();
    deuxLancements(depot);
    writeFileSync(join(p, 'etat.json'), JSON.stringify([{ projet: 'alpha', lot: 'L1', fini: true }, { projet: 'alpha', lot: 'L1', fini: true }]));
    const l = passe(p);
    expect(l.filter((x) => x.startsWith('FINI')), l.join('\n')).toHaveLength(1);
    expect(lireEtat(home).lances[1]!.fini).toBeDefined();
  });

  it('le run fini sans id d\'un lancement du lot sur une autre machine ou d\'un autre lot ne retient pas celui-ci', async () => {
    const { p, depot } = await parent();
    deuxLancements(depot);
    const e = lireEtat(home);
    e.lances[0]!.machine = 'm2';
    e.lances.push({ projet: 'alpha', lot: 'L2', machine: 'm1', a: T0.toISOString(), fini: plus(5).toISOString(), depot, revue: { a: plus(5).toISOString(), fichier: 'f', sans: 'x' } });
    ecrireEtat(home, e);
    writeFileSync(join(p, 'etat.json'), JSON.stringify([{ projet: 'alpha', lot: 'L1', fini: true }]));
    passe(p);
    expect(lireEtat(home).lances[1]!.fini).toBeDefined();
  });
});

describe('L1104, revue 1 — m5 : {correction} dans corriger', () => {
  const v = { projet: 'alpha', lot: 'L1', dir: '/d', machine: 'm1' };
  it('{correction} est posé (reporte, refaire) ; sans correction, refusé ; refusé dans lancer', () => {
    expect(substituer('run {lot} --mode {correction} {revue}', { ...v, revue: '/r.md', correction: 'refaire' })).toEqual({ cmd: 'run L1 --mode refaire /r.md' });
    expect(substituer('run --mode {correction}', { ...v, revue: '/r.md', correction: 'reporte' })).toEqual({ cmd: 'run --mode reporte' });
    expect(substituer('run {correction}', v)).toEqual({ erreur: '{correction} sans correction : seule une correction (corriger) la donne' });
    expect(() => lireMoteur('c', { machines: [{ id: 'a', etat: 'y', lancer: 'run {correction}' }] })).toThrow("{correction} n'a de valeur que dans corriger");
    expect(lireMoteur('c', { machines: [{ id: 'a', etat: 'y', lancer: 'x', corriger: 'run {correction}' }] }).machines[0]!.corriger).toBe('run {correction}');
  });

  it('la commande corriger d\'une machine reçoit la valeur, pas le texte « {correction} »', async () => {
    const { p, depot } = await parent({ corriger: 'echo "{lot} {correction} {revue}" >> ../corr.txt' });
    etat([lanceRevu(depot, brancheDuRun(depot, 'x.test.ts', 'vert\n'), 'non conforme')]);
    passe(p);
    expect(corr(p)).toEqual([`L1 reporte ${fichierRevue(depot, 'L1')}`]);
  });
});
