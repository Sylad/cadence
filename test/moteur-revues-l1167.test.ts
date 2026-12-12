import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { passage } from '../src/lead/moteur.js';
import { lireJournal, lireEtat } from '../src/lead/moteur-etat.js';
import { fichierRevue, revoir, type LancerRevue } from '../src/lead/moteur-revues.js';
import { revueAuto } from '../scripts/revue-auto.mjs';
import { tempDir } from './helpers.js';

// L1167/t2 (D-66) : avec lead.salon: on, le moteur relit chaque run FINI dans une session jetable (claude -p --agent cadence:code-reviewer, worktree
// jetable au bout de la branche du run), au plus moteur.revues à la fois ; le fichier finit par VERDICT et le salon reçoit une ligne REVUE.

let home: string;
beforeEach(() => {
  home = tempDir();
});

const T0 = new Date('2026-12-12T10:00:00Z');
const plus = (min: number): Date => new Date(T0.getTime() + min * 60_000);
const g = (cwd: string, ...a: string[]): string => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Un faux `claude` qui imprime `sortie` : le PATH de l'env le trouve avant le vrai. */
function fauxClaude(sortie: string): NodeJS.ProcessEnv {
  const bin = tempDir();
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\ncat <<'FIN'\n${sortie}\nFIN\n`);
  chmodSync(join(bin, 'claude'), 0o755);
  return { HOME: home, CADENCE_HOME: home, RAF_TODAY: '2026-12-12', PATH: `${bin}:${process.env.PATH}` };
}

/** Un dossier parent au salon (`lead.salon: on`, `moteur.revues: n`) dont l'état de la machine m1 est `etat.json` ; projets à un lot chacun. */
async function parent(projets: string[], revues = 2): Promise<string> {
  const p = tempDir();
  writeFileSync(join(p, 'etat.json'), '[]');
  writeFileSync(join(p, 'cadence.yaml'), [
    'lead:', '  salon: on', 'moteur:', `  revues: ${revues}`, '  machines:',
    `    - { id: m1, places: ${projets.length}, lancer: 'true', etat: 'cat etat.json' }`, '',
  ].join('\n'));
  for (const nom of projets) {
    const dir = join(p, nom);
    mkdirSync(dir);
    await run(['init', '--project', nom, '--no-hook'], { cwd: dir, env: { HOME: home, CADENCE_HOME: home, RAF_TODAY: '2026-12-12' }, out: () => {}, err: () => {}, now: () => T0 });
    const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
    plan.add(`${nom} un`, '2026-12-12', { estimate: 1 });
    plan.save();
    g(dir, 'init', '-q', '-b', 'main');
    g(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A');
    g(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  }
  return p;
}

/** La branche du run `r-<nom>`, un commit au-delà de main (posée après le lancement : un commit du lot non revu retient le lot du tirage). */
function brancheDuRun(p: string, nom: string, branche = `cadence/run-r-${nom}`): void {
  const dir = join(p, nom), wt = join(tempDir(), 'wt');
  g(dir, 'worktree', 'add', '-q', '-b', branche, wt);
  writeFileSync(join(wt, 'x.txt'), 'x\n');
  g(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', 'x.txt');
  g(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'feat(L1): x');
}

const passe = (p: string, now: Date, env: NodeJS.ProcessEnv, lancerRevue: LancerRevue): string[] =>
  passage(p, '2026-12-12', { env, now, horloge: () => now, home, lancerRevue });

/** Le lanceur des tests : la revue jouée sur place, puis un porteur mort (la session a rendu). */
const surPlace = (now: Date): LancerRevue => (t, env) => {
  revoir(t, env, now);
  return { pid: spawnSync('true').pid! };
};

describe('L1167/t2 — revues jetables du moteur', () => {
  it('un run FINI est relu au bout de sa branche ; le passage suivant envoie au salon « REVUE projet:lot : verdict → fichier »', async () => {
    const p = await parent(['alpha']);
    const env = fauxClaude('Rapport : un test manque.\n**VERDICT: non conforme**');
    passe(p, T0, env, surPlace(T0));
    brancheDuRun(p, 'alpha');
    writeFileSync(join(p, 'etat.json'), JSON.stringify([{ id: 'r-alpha', projet: 'alpha', lot: 'L1', fini: true }]));
    const l1 = passe(p, plus(10), env, surPlace(plus(10)));
    const fichier = fichierRevue(join(p, 'alpha'), 'L1');
    expect(l1.join('\n')).toContain(`revue lancée alpha:L1 (cadence/run-r-alpha`);
    const texte = readFileSync(fichier, 'utf8');
    expect(texte).toMatch(/^projet: alpha\nlot: L1\nsha: [0-9a-f]{40}\ndate: \d{4}-\d{2}-\d{2} \d{2}:\d{2}\n---\n/);
    // le fichier est celui que lit revue-auto.mjs (escalade de cadence run), au sha de la branche du run
    expect(revueAuto(join(p, 'alpha'), join(p, 'alpha'), 'L1').revue).toMatchObject({ commit: g(join(p, 'alpha'), 'rev-parse', 'cadence/run-r-alpha') });
    expect(g(join(p, 'alpha'), 'worktree', 'list')).not.toContain('cadence-revue-');
    const l2 = passe(p, plus(11), env, surPlace(plus(11)));
    expect(l2).toContain(`REVUE alpha:L1 : non conforme → ${fichier}`);
    expect(lireJournal(home).filter((e) => e.type === 'revue')).toHaveLength(1);
    // une seule revue par run : les passages suivants ne relancent rien
    passe(p, plus(12), env, () => { throw new Error('relancée'); });
    const court: string[] = [];
    await run(['lead', 'tour', '--court'], { cwd: p, env, out: (l) => court.push(l), err: () => {}, now: () => plus(12) });
    expect(court).toContain(`REVUE alpha:L1 : non conforme → ${fichier}`);
  });

  it('au plus moteur.revues sessions à la fois ; la suivante part quand une session a rendu', async () => {
    const p = await parent(['alpha', 'beta', 'gamma'], 2);
    const env = fauxClaude('VERDICT: conforme');
    const lancees: string[] = [];
    const vivante: LancerRevue = (t) => { lancees.push(t.lot + ' ' + t.branche); return { pid: process.pid }; };
    passe(p, T0, env, vivante);
    for (const n of ['alpha', 'beta', 'gamma']) brancheDuRun(p, n);
    writeFileSync(join(p, 'etat.json'), JSON.stringify(['alpha', 'beta', 'gamma'].map((n) => ({ id: `r-${n}`, projet: n, lot: 'L1', fini: true }))));
    passe(p, plus(10), env, vivante);
    expect(lancees).toHaveLength(2);
    passe(p, plus(11), env, vivante);
    expect(lancees).toHaveLength(2);
    // une session meurt sans ligne VERDICT : indécis, et la troisième part
    const e = lireEtat(home);
    e.lances.find((l) => l.revue?.pid)!.revue!.pid = spawnSync('true').pid!;
    writeFileSync(join(home, 'moteur', 'etat.json'), JSON.stringify(e));
    const l = passe(p, plus(12), env, vivante);
    expect(l.find((x) => x.startsWith('REVUE'))).toMatch(/: indécis \(session de revue arrêtée sans ligne VERDICT\) → /);
    expect(lancees).toHaveLength(3);
  });

  it('un run distant rapatrié en lot/<lot> (recuperer de docs/moteur.md) est relu sur cette branche ; sans branche, pas de revue ni de ligne au salon', async () => {
    const p = await parent(['alpha', 'beta']);
    const env = fauxClaude('VERDICT: conforme');
    passe(p, T0, env, surPlace(T0));
    brancheDuRun(p, 'alpha', 'lot/L1');
    writeFileSync(join(p, 'etat.json'), JSON.stringify(['alpha', 'beta'].map((n) => ({ id: `r-${n}`, projet: n, lot: 'L1', fini: true }))));
    const l = passe(p, plus(10), env, surPlace(plus(10))).join('\n');
    expect(l).toContain('revue lancée alpha:L1 (lot/L1 ');
    expect(l).toContain('pas de revue pour beta:L1 : branche cadence/run-r-beta ni lot/L1 introuvable');
    expect(passe(p, plus(11), env, surPlace(plus(11))).filter((x) => x.startsWith('REVUE'))).toEqual([`REVUE alpha:L1 : conforme → ${fichierRevue(join(p, 'alpha'), 'L1')}`]);
  });

  it('sans ligne VERDICT, la revue finit « indécis » ; la revue remplacée est gardée en .prec.md', async () => {
    const p = await parent(['alpha']);
    brancheDuRun(p, 'alpha');
    const depot = join(p, 'alpha');
    const t = { depot, lot: 'L1', branche: 'cadence/run-r-alpha', sha: g(depot, 'rev-parse', 'cadence/run-r-alpha'), fichier: fichierRevue(depot, 'L1') };
    expect(revoir(t, fauxClaude('VERDICT: conforme'), T0)).toBe('conforme');
    expect(revoir(t, fauxClaude('rien à dire'), T0)).toMatch(/^indécis \(la session de revue n'a pas rendu de verdict/);
    expect(readFileSync(t.fichier.replace(/\.md$/, '.prec.md'), 'utf8')).toContain('VERDICT: conforme');
    expect(existsSync(t.fichier)).toBe(true);
  });
});
