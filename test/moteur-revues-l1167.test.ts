import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { passage } from '../src/lead/moteur.js';
import { lireJournal, lireEtat } from '../src/lead/moteur-etat.js';
import { fichierRevue, revoir, verrouDe, type LancerRevue, type Relire } from '../src/lead/moteur-revues.js';
import { releaseLock, takeLock } from '../src/porte/lock.js';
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
async function parent(projets: string[], revues: unknown = 2, salon: string | null = 'on'): Promise<string> {
  const p = tempDir();
  writeFileSync(join(p, 'etat.json'), '[]');
  writeFileSync(join(p, 'cadence.yaml'), [
    ...(salon === null ? [] : ['lead:', `  salon: ${salon}`]), 'moteur:', ...(revues === undefined ? [] : [`  revues: ${String(revues)}`]), '  machines:',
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

/** Un commit de plus au bout de la branche `branche` du dépôt (fichier `nom`) ; rend son sha. */
function auBout(depot: string, branche: string, nom: string): string {
  // le worktree où la branche est extraite (brancheDuRun)
  const wt = g(depot, 'worktree', 'list', '--porcelain').split('\n\n').find((b) => b.includes(`branch refs/heads/${branche}`))!.split('\n')[0]!.slice('worktree '.length);
  writeFileSync(join(wt, nom), `${nom}\n`);
  g(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', nom);
  g(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', `fix(L1): ${nom}`);
  return g(wt, 'rev-parse', 'HEAD');
}

/** Un faux `claude` qui écrit ses arguments et la liste de `node_modules/dep` du worktree dans `vu`, puis imprime le verdict suivant de `verdicts`. */
function claudeQuiNote(vu: string, verdicts: string[]): NodeJS.ProcessEnv {
  const bin = tempDir(), compteur = join(bin, 'n');
  writeFileSync(compteur, '0');
  const cas = verdicts.map((v, i) => `  ${i}) echo '${v}' ;;`).join('\n');
  writeFileSync(join(bin, 'claude'), [
    '#!/bin/sh', `n=$(cat ${compteur}); echo $((n+1)) > ${compteur}`,
    `{ echo "=== appel $n"; printf '%s\\n' "$@"; ls node_modules/dep 2>&1; } >> ${vu}`,
    'case $n in', cas, 'esac', '',
  ].join('\n'));
  chmodSync(join(bin, 'claude'), 0o755);
  return { HOME: home, CADENCE_HOME: home, RAF_TODAY: '2026-12-12', PATH: `${bin}:${process.env.PATH}` };
}

const passe = (p: string, now: Date, env: NodeJS.ProcessEnv, lancerRevue: LancerRevue): string[] =>
  passage(p, '2026-12-12', { env, now, horloge: () => now, home, lancerRevue });

/** Les revues lancées sur place, attendues avant le passage qui les lit (`rendues`). */
let enCours: Promise<unknown>[] = [];
const rendues = async (): Promise<void> => { await Promise.all(enCours); enCours = []; };

/** Le lanceur des tests : la revue jouée sur place, puis un porteur mort (la session a rendu). */
const surPlace = (now: Date): LancerRevue => (t, env) => {
  enCours.push(revoir(t, env, now));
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
    await rendues();
    expect(l1.join('\n')).toContain(`revue lancée alpha:L1 (cadence/run-r-alpha`);
    const texte = readFileSync(fichier, 'utf8');
    expect(texte).toMatch(/^projet: alpha\nlot: L1\nsha: [0-9a-f]{40}\npasse: 1\ndate: \d{4}-\d{2}-\d{2} \d{2}:\d{2}\n---\n/);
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
    await rendues();
    expect(l).toContain('revue lancée alpha:L1 (lot/L1 ');
    expect(l).toContain('pas de revue pour beta:L1 : branche cadence/run-r-beta ni lot/L1 introuvable');
    expect(passe(p, plus(11), env, surPlace(plus(11))).filter((x) => x.startsWith('REVUE'))).toEqual([`REVUE alpha:L1 : conforme → ${fichierRevue(join(p, 'alpha'), 'L1')}`]);
  });

  it('sans ligne VERDICT, la revue finit « indécis » ; la revue remplacée est gardée en .prec.md', async () => {
    const p = await parent(['alpha']);
    brancheDuRun(p, 'alpha');
    const depot = join(p, 'alpha');
    const t = { depot, lot: 'L1', branche: 'cadence/run-r-alpha', sha: g(depot, 'rev-parse', 'cadence/run-r-alpha'), fichier: fichierRevue(depot, 'L1') };
    expect(await revoir(t, fauxClaude('VERDICT: conforme'), T0)).toBe('conforme');
    const t2 = { ...t, sha: auBout(depot, t.branche, 'y.txt') };
    expect(await revoir(t2, fauxClaude('rien à dire'), T0)).toMatch(/^indécis \(la session de revue n'a pas rendu de verdict/);
    expect(readFileSync(t.fichier.replace(/\.md$/, '.prec.md'), 'utf8')).toContain('VERDICT: conforme');
    expect(existsSync(t.fichier)).toBe(true);
  });

  it('sans lead.salon, avec lead.salon: off ou moteur.revues: 0, aucune revue ; une valeur invalide est refusée', async () => {
    for (const [revues, salon] of [[2, null], [2, 'off'], [0, 'on']] as const) {
      const p = await parent(['alpha'], revues, salon);
      const env = fauxClaude('VERDICT: conforme');
      const jamais: LancerRevue = () => { throw new Error(`revue lancée (revues: ${revues}, salon: ${salon})`); };
      passe(p, T0, env, jamais);
      brancheDuRun(p, 'alpha');
      writeFileSync(join(p, 'etat.json'), JSON.stringify([{ id: 'r-alpha', projet: 'alpha', lot: 'L1', fini: true }]));
      const l = passe(p, plus(10), env, jamais).join('\n');
      expect(l).not.toMatch(/revue lancée|pas de revue|REVUE/);
      expect(existsSync(fichierRevue(join(p, 'alpha'), 'L1'))).toBe(false);
    }
    const env = fauxClaude('VERDICT: conforme');
    const salonFaux = await parent(['alpha'], 2, 'peut-être');
    expect(() => passe(salonFaux, T0, env, surPlace(T0))).toThrow(/lead\.salon doit être « on » ou « off »/);
    for (const v of [-1, 1.5, '"deux"']) {
      const p = await parent(['alpha'], v);
      expect(() => passe(p, T0, env, surPlace(T0))).toThrow(/moteur\.revues doit être un entier ≥ 0/);
    }
  });

  it('passe 2 : périmètre fermé (revue précédente non conforme, git diff <sha> HEAD), second avis --passe 2 ; passe 3 : pas de second avis, conforme gardé', async () => {
    const p = await parent(['alpha']);
    brancheDuRun(p, 'alpha');
    const depot = join(p, 'alpha'), vu = join(tempDir(), 'vu.txt');
    const sha1 = g(depot, 'rev-parse', 'cadence/run-r-alpha');
    const t = { depot, lot: 'L1', branche: 'cadence/run-r-alpha', sha: sha1, fichier: fichierRevue(depot, 'L1') };
    const env = claudeQuiNote(vu, ['Point 1 : un test manque.\nVERDICT: non conforme', 'Point 1 corrigé, autre défaut.\nVERDICT: non conforme', 'VERDICT: conforme']);
    const secondes: string[][] = [];
    // le second avis, appelé, rend toujours non conforme
    const relire: Relire = (args) => { secondes.push(args); writeFileSync(args[args.indexOf('--rapport') + 1]!, 'Défaut inventé.\nVERDICT: non conforme\n'); };
    expect(await revoir(t, env, T0, relire)).toBe('non conforme');
    expect(secondes.at(-1)!.slice(-2)).toEqual(['--passe', '1']);
    expect(readFileSync(vu, 'utf8')).not.toContain('Périmètre fermé');
    // L1130 : « ne modifie rien » vaut pour le worktree ; la reproduction que demande l'agent a sa place, dès la 1re passe
    expect(readFileSync(vu, 'utf8')).toMatch(/ne modifie rien dans ce worktree\.\nUne reproduction se joue dans un dossier temporaire neuf hors du worktree/);

    const sha2 = auBout(depot, t.branche, 'y.txt');
    expect(await revoir({ ...t, sha: sha2 }, env, plus(30), relire)).toBe('non conforme');
    expect(readFileSync(t.fichier, 'utf8')).toMatch(new RegExp(`^projet: alpha\nlot: L1\nsha: ${sha2}\npasse: 2\n`));
    expect(secondes.at(-1)!.slice(-2)).toEqual(['--passe', '2']);
    const appel2 = readFileSync(vu, 'utf8').split('=== appel 1')[1]!.split('=== appel 2')[0]!;
    expect(appel2).toContain(`passe 2`);
    expect(appel2).toContain(`Périmètre fermé (D-92) : la revue précédente, non conforme, au commit ${sha1}`);
    expect(appel2).toContain(`git diff ${sha1} HEAD`);

    // passe 3 : au-delà de PASSE_MAX, le second avis n'est pas appelé, son « non conforme » ne remplace pas la revue conforme
    const sha3 = auBout(depot, t.branche, 'z.txt');
    expect(await revoir({ ...t, sha: sha3 }, env, plus(60), relire)).toBe('conforme');
    expect(secondes).toHaveLength(2);
    expect(readFileSync(t.fichier, 'utf8')).toContain('passe: 3\n');
    expect(readFileSync(vu, 'utf8').split('=== appel 2')[1]).toContain(`git diff ${sha2} HEAD`);
  });

  it('revue 1 de L1104 — passe 2 d\'une correction repartie de la branche courante (code reporté) : le périmètre fermé part de son point de départ, sans les lots intégrés entre-temps', async () => {
    const p = await parent(['alpha']);
    brancheDuRun(p, 'alpha');
    const depot = join(p, 'alpha'), vu = join(tempDir(), 'vu.txt'), id = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
    const sha1 = g(depot, 'rev-parse', 'cadence/run-r-alpha');
    const t = { depot, lot: 'L1', branche: 'cadence/run-r-alpha', sha: sha1, fichier: fichierRevue(depot, 'L1') };
    const env = claudeQuiNote(vu, ['Point 1.\nVERDICT: non conforme', 'VERDICT: non conforme', 'VERDICT: conforme']);
    expect(await revoir(t, env, T0, () => {})).toBe('non conforme');
    // sur la branche courante : un autre lot intégré, puis le code de la 1re passe reporté (L1104)
    const sur = (nom: string): void => { writeFileSync(join(depot, nom), 'x\n'); g(depot, ...id, 'add', nom); g(depot, ...id, 'commit', '-qm', `feat(L9): ${nom}`); };
    sur('autre.txt');
    g(depot, ...id, 'cherry-pick', sha1);
    const depart = g(depot, 'rev-parse', 'HEAD');
    expect(spawnSync('git', ['merge-base', '--is-ancestor', sha1, depart], { cwd: depot }).status).toBe(1);
    // la correction : une branche neuve partie de la branche courante
    const wt = join(tempDir(), 'wt2');
    g(depot, 'worktree', 'add', '-q', '-b', 'cadence/run-r2-alpha', wt);
    const sha2 = auBout(depot, 'cadence/run-r2-alpha', 'corr.txt');
    // la branche courante avance encore avant la revue : le départ de la correction ne bouge pas
    sur('apres.txt');
    expect(await revoir({ ...t, branche: 'cadence/run-r2-alpha', sha: sha2 }, env, plus(30), () => {})).toBe('non conforme');
    const appel2 = readFileSync(vu, 'utf8').split('=== appel 1')[1]!.split('=== appel 2')[0]!;
    expect(appel2).toContain(`Périmètre fermé (D-92) : la revue précédente, non conforme, au commit ${sha1}`);
    expect(appel2).toContain(`git diff ${depart} HEAD`);
    expect(appel2).not.toContain(`git diff ${sha1} HEAD`);
    expect(g(depot, 'diff', '--name-only', depart, sha2)).toBe('corr.txt');
    expect(g(depot, 'diff', '--name-only', sha1, sha2).split('\n')).toContain('autre.txt');
    // passe 3 sur la même branche : la revue d'avant (sha2) est un ancêtre, le diff part d'elle
    const sha3 = auBout(depot, 'cadence/run-r2-alpha', 'corr2.txt');
    expect(await revoir({ ...t, branche: 'cadence/run-r2-alpha', sha: sha3 }, env, plus(60), () => {})).toBe('conforme');
    expect(readFileSync(vu, 'utf8').split('=== appel 2')[1]).toContain(`git diff ${sha2} HEAD`);
  });

  it('le worktree jetable a les dépendances du dépôt (node_modules, .venv), comme cadence verify --gate', async () => {
    const p = await parent(['alpha']);
    const depot = join(p, 'alpha'), vu = join(tempDir(), 'vu.txt');
    writeFileSync(join(depot, '.gitignore'), 'node_modules/\n');
    g(depot, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.gitignore');
    g(depot, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'ignore');
    mkdirSync(join(depot, 'node_modules', 'dep'), { recursive: true });
    writeFileSync(join(depot, 'node_modules', 'dep', 'index.js'), 'export default 1;\n');
    brancheDuRun(p, 'alpha');
    const t = { depot, lot: 'L1', branche: 'cadence/run-r-alpha', sha: g(depot, 'rev-parse', 'cadence/run-r-alpha'), fichier: fichierRevue(depot, 'L1') };
    expect(await revoir(t, claudeQuiNote(vu, ['VERDICT: conforme']), T0, () => {})).toBe('conforme');
    expect(readFileSync(vu, 'utf8')).toMatch(/^index\.js$/m);
  });

  it('une revue en cours pour un lot n\'est pas relancée : ni par le passage, ni par cadence moteur revoir à la main', async () => {
    const p = await parent(['alpha']);
    const env = fauxClaude('VERDICT: conforme');
    passe(p, T0, env, surPlace(T0));
    brancheDuRun(p, 'alpha');
    const depot = join(p, 'alpha'), fichier = fichierRevue(depot, 'L1'), sha = g(depot, 'rev-parse', 'cadence/run-r-alpha');
    // une revue à la main tient le verrou (porteur vivant : ce processus)
    mkdirSync(dirname(fichier), { recursive: true });
    expect(takeLock(verrouDe(fichier), { pid: process.pid, wave: 'revue L1', started: T0.toISOString() }).ok).toBe(true);
    const err: string[] = [];
    const code = await run(['moteur', 'revoir', depot, 'L1', 'cadence/run-r-alpha', sha, fichier], { cwd: p, env, out: () => {}, err: (l) => err.push(l), now: () => T0 });
    expect(code).toBe(2);
    expect(err.join('\n')).toMatch(/revue de L1 déjà en cours \(pid \d+/);
    expect(existsSync(fichier)).toBe(false);
    writeFileSync(join(p, 'etat.json'), JSON.stringify([{ id: 'r-alpha', projet: 'alpha', lot: 'L1', fini: true }]));
    const l = passe(p, plus(10), env, () => { throw new Error('relancée'); });
    expect(l).toContain('revue de alpha:L1 déjà en cours (pid ' + process.pid + ') : pas relancée');
    // le verrou rendu, le passage suivant la lance
    releaseLock(verrouDe(fichier), process.pid);
    expect(passe(p, plus(11), env, surPlace(plus(11))).join('\n')).toContain('revue lancée alpha:L1');
    await rendues();
    expect(existsSync(verrouDe(fichier))).toBe(false);
  });
});

describe('L1167/t3 — suite de la revue 2 de t2', () => {
  it('une revue indécise ou sans VERDICT ne remet pas la passe à 1 : la suivante reprend la dernière non conforme', async () => {
    const p = await parent(['alpha']);
    brancheDuRun(p, 'alpha');
    const depot = join(p, 'alpha'), vu = join(tempDir(), 'vu.txt');
    const sha1 = g(depot, 'rev-parse', 'cadence/run-r-alpha');
    const t = { depot, lot: 'L1', branche: 'cadence/run-r-alpha', sha: sha1, fichier: fichierRevue(depot, 'L1') };
    const env = claudeQuiNote(vu, ['VERDICT: non conforme', 'coupé par le quota', 'coupé au délai', 'VERDICT: conforme']);
    const entete = (): string => readFileSync(t.fichier, 'utf8').split('---')[0]!;
    expect(await revoir(t, env, T0, () => {})).toBe('non conforme');
    // deux revues de suite tuées sans VERDICT : la passe reste 2, la non conforme de sha1 reste la précédente
    for (const nom of ['y.txt', 'z.txt']) {
      expect(await revoir({ ...t, sha: auBout(depot, t.branche, nom) }, env, plus(30), () => {})).toMatch(/^indécis/);
      expect(entete()).toContain('passe: 2\n');
    }
    expect(await revoir({ ...t, sha: auBout(depot, t.branche, 'w.txt') }, env, plus(60), () => {})).toBe('conforme');
    expect(entete()).toContain('passe: 2\n');
    expect(readFileSync(vu, 'utf8').split('=== appel 3')[1]).toContain(`git diff ${sha1} HEAD`);
  });

  it('le fichier n\'écrit « VERDICT: conforme » qu\'après le second avis : lu pendant, il n\'a pas de ligne VERDICT', async () => {
    const p = await parent(['alpha']);
    brancheDuRun(p, 'alpha');
    const depot = join(p, 'alpha');
    const t = { depot, lot: 'L1', branche: 'cadence/run-r-alpha', sha: g(depot, 'rev-parse', 'cadence/run-r-alpha'), fichier: fichierRevue(depot, 'L1') };
    let pendant = '';
    const relire: Relire = (args) => {
      pendant = readFileSync(t.fichier, 'utf8');
      writeFileSync(args[args.indexOf('--rapport') + 1]!, 'Défaut.\nVERDICT: non conforme\n');
    };
    expect(await revoir(t, fauxClaude('Rien à redire.\nVERDICT: conforme'), T0, relire)).toBe('non conforme (second avis)');
    expect(pendant).toMatch(/^projet: alpha\n/);
    expect(pendant).not.toMatch(/^VERDICT:/m);
    expect(revueAuto(depot, depot, 'L1').revue?.verdict).toMatch(/non conforme/);
  });

  it('le moteur ne refait pas une revue lancée à la main au même sha : il rend son verdict', async () => {
    const p = await parent(['alpha']);
    const env = fauxClaude('VERDICT: conforme');
    passe(p, T0, env, surPlace(T0));
    brancheDuRun(p, 'alpha');
    const depot = join(p, 'alpha'), fichier = fichierRevue(depot, 'L1');
    const t = { depot, lot: 'L1', branche: 'cadence/run-r-alpha', sha: g(depot, 'rev-parse', 'cadence/run-r-alpha'), fichier };
    expect(await revoir(t, env, T0, () => {})).toBe('conforme');
    writeFileSync(join(p, 'etat.json'), JSON.stringify([{ id: 'r-alpha', projet: 'alpha', lot: 'L1', fini: true }]));
    const l = passe(p, plus(10), env, () => { throw new Error('relancée'); });
    expect(l).toContain(`REVUE alpha:L1 : conforme → ${fichier}`);
    expect(passe(p, plus(11), env, () => { throw new Error('relancée'); }).filter((x) => x.startsWith('REVUE'))).toEqual([]);
  });

  it('une revue lancée à la main avec un sha court (9 caractères) est écrite au sha complet : le moteur rend son verdict sans la refaire', async () => {
    const p = await parent(['alpha']);
    const env = fauxClaude('VERDICT: conforme');
    passe(p, T0, env, surPlace(T0));
    brancheDuRun(p, 'alpha');
    const depot = join(p, 'alpha'), fichier = fichierRevue(depot, 'L1'), sha = g(depot, 'rev-parse', 'cadence/run-r-alpha');
    const code = await run(['moteur', 'revoir', depot, 'L1', 'cadence/run-r-alpha', sha.slice(0, 9), fichier], { cwd: p, env, out: () => {}, err: () => {}, now: () => T0 });
    expect(code).toBe(0);
    expect(readFileSync(fichier, 'utf8')).toContain(`\nsha: ${sha}\n`);
    writeFileSync(join(p, 'etat.json'), JSON.stringify([{ id: 'r-alpha', projet: 'alpha', lot: 'L1', fini: true }]));
    const l = passe(p, plus(10), env, () => { throw new Error('relancée'); });
    expect(l).toContain(`REVUE alpha:L1 : conforme → ${fichier}`);
  });
});

// L1096 (second avis Codex) : un `recuperer` coupé (ssh 255 après le push) ne fige plus le lot en « branche introuvable » : la récupération est
// retentée aux passages suivants (3 essais), la revue l'attend ; la branche arrivée quand même (le réseau est tombé après l'écriture) est relue.
describe('L1096 — récupération coupée : retentée, la revue l\'attend', () => {
  /** m1 dont `recuperer` joue `recup.sh` : il rend 255 tant que `coupures` (un compteur) n'est pas à 0, puis pose `lot/L1` dans alpha. */
  async function montage(coupures: number, brancheMalgreCoupure = false): Promise<string> {
    const p = await parent(['alpha']);
    const alpha = join(p, 'alpha');
    writeFileSync(join(p, 'coupures'), String(coupures));
    writeFileSync(join(p, 'recup.sh'), [
      '#!/bin/sh', `n=$(cat ${p}/coupures)`, `echo "$1 $CADENCE_MOTEUR_RUN" >> ${p}/essais`,
      ...(brancheMalgreCoupure ? [`git -C ${alpha} branch -f lot/L1 cadence/run-r-alpha`] : []),
      `if [ "$n" -gt 0 ]; then echo $((n-1)) > ${p}/coupures; echo Connection closed >&2; exit 255; fi`,
      `git -C ${alpha} branch -f lot/L1 cadence/run-r-alpha`, '',
    ].join('\n'));
    chmodSync(join(p, 'recup.sh'), 0o755);
    writeFileSync(join(p, 'cadence.yaml'), [
      'lead:', '  salon: on', 'moteur:', '  revues: 2', '  machines:',
      `    - { id: m1, places: 1, lancer: 'true', etat: 'cat etat.json', recuperer: 'sh ${p}/recup.sh {run}' }`, '',
    ].join('\n'));
    return p;
  }
  /** Lance alpha:L1, pose la branche du run sous un autre nom (le run distant : rien chez le lead tant que `recuperer` n'a pas rapatrié). */
  async function finiAilleurs(p: string, env: NodeJS.ProcessEnv): Promise<void> {
    passe(p, T0, env, surPlace(T0));
    brancheDuRun(p, 'alpha');
    // le run est distant : sa branche n'a pas l'id du run attendu (cadence/run-<id>) ; seule lot/L1 rapatriée compte
    writeFileSync(join(p, 'etat.json'), JSON.stringify([{ id: 'r-dark', projet: 'alpha', lot: 'L1', fini: true }]));
  }
  const essais = (p: string): number => (existsSync(join(p, 'essais')) ? readFileSync(join(p, 'essais'), 'utf8').trim().split('\n').length : 0);

  it('une coupure : la revue n\'est pas figée en « introuvable », la récupération est rejouée au passage suivant, puis la revue part', async () => {
    const p = await montage(1);
    const env = fauxClaude('RAS.\n**VERDICT: conforme**');
    await finiAilleurs(p, env);
    const l2 = passe(p, plus(10), env, surPlace(plus(10)));
    expect(l2).toContain('⚠ récupération de alpha:L1 sur m1 en échec (1/3, nouvel essai au passage suivant) : code 255 : Connection closed');
    expect(l2.join('\n')).not.toContain('pas de revue pour alpha:L1');
    expect(lireEtat(home).lances[0]!.revue).toBeUndefined();
    const l3 = passe(p, plus(11), env, surPlace(plus(11)));
    expect(essais(p)).toBe(2);
    // {run} et $CADENCE_MOTEUR_RUN : l'id du run fini, pour pousser sa branche (cadence/run-<id>) — docs/moteur.md
    expect(readFileSync(join(p, 'essais'), 'utf8')).toBe('r-dark r-dark\nr-dark r-dark\n');
    expect(l3.join('\n')).toMatch(/revue lancée alpha:L1 \(lot\/L1 [0-9a-f]{9}\)/);
    expect(lireEtat(home).lances[0]!.recuperation).toBeUndefined();
    await rendues();
    // la récupération réussie n'est plus rejouée
    passe(p, plus(12), env, surPlace(plus(12)));
    expect(essais(p)).toBe(2);
  });

  it('trois coupures : abandon dit, la revue dit pourquoi la branche manque', async () => {
    const p = await montage(9);
    const env = fauxClaude('RAS.\n**VERDICT: conforme**');
    await finiAilleurs(p, env);
    passe(p, plus(10), env, surPlace(plus(10)));
    passe(p, plus(11), env, surPlace(plus(11)));
    const l4 = passe(p, plus(12), env, surPlace(plus(12)));
    expect(essais(p)).toBe(3);
    expect(l4).toContain('⚠ récupération de alpha:L1 sur m1 en échec (3/3, abandonnée) : code 255 : Connection closed');
    expect(l4.join('\n')).toContain('pas de revue pour alpha:L1 : branche cadence/run-r-dark ni lot/L1 introuvable');
    expect(lireEtat(home).lances[0]!.revue?.sans).toContain('récupération en échec 3 fois : code 255 : Connection closed');
    passe(p, plus(13), env, surPlace(plus(13)));
    expect(essais(p)).toBe(3);
  });

  it('le réseau tombe après l\'écriture : la branche est arrivée malgré le code 255, la revue part sans attendre', async () => {
    const p = await montage(1, true);
    const env = fauxClaude('RAS.\n**VERDICT: conforme**');
    await finiAilleurs(p, env);
    const l2 = passe(p, plus(10), env, surPlace(plus(10)));
    expect(l2.join('\n')).toMatch(/revue lancée alpha:L1 \(lot\/L1 [0-9a-f]{9}\)/);
    await rendues();
  });
});

describe('L1250 (issue #95) — pas de revue pendant un mur de quota', () => {
  it('un run de la machine attend la remise à zéro (champ « quota » de etat) : le run FINI n\'est pas relu ; l\'heure passée, il l\'est', async () => {
    const p = await parent(['alpha', 'beta']);
    const env = fauxClaude('Rapport : un test manque.\n**VERDICT: non conforme**');
    passe(p, T0, env, surPlace(T0));
    brancheDuRun(p, 'alpha');
    writeFileSync(join(p, 'etat.json'), JSON.stringify([
      { id: 'r-alpha', projet: 'alpha', lot: 'L1', fini: true }, { id: 'r-beta', projet: 'beta', lot: 'L1', quota: plus(60).toISOString() },
    ]));
    let lancees = 0;
    const compte = (now: Date): LancerRevue => (t, e) => {
      lancees++;
      return surPlace(now)(t, e);
    };
    const l1 = passe(p, plus(10), env, compte(plus(10)));
    expect(lancees).toBe(0);
    expect(l1.join('\n')).toContain('quota : aucun lancement jusqu\'à 11:00 UTC (run r-beta sur m1 attend la remise à zéro)');
    expect(existsSync(fichierRevue(join(p, 'alpha'), 'L1'))).toBe(false);
    passe(p, plus(61), env, compte(plus(61)));
    await rendues();
    expect(lancees).toBe(1);
    expect(readFileSync(fichierRevue(join(p, 'alpha'), 'L1'), 'utf8')).toContain('VERDICT');
  });
});
