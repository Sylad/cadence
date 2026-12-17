import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Plan } from '../src/plan/plan.js';
import { unreviewedCommits } from '../src/plan/audit.js';
import { garderRunsVus, lireRunsVus } from '../src/lead/finis-vus.js';
import { patchIds } from '../src/review/review-copy.js';
import { runsDuDepot } from '../scripts/runs-du-lot.mjs';
import { reap } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';
import { cad, commit, git, project, review, runState, suivant } from './suivant-en-revue-commun-l1094.js';

// Seconde revue de L1094 (12-12, 8be56f59, et second avis) : chaque scénario de la revue, rejoué.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const at = (minute: number): Date => new Date(`2026-11-27T10:${String(minute).padStart(2, '0')}:00Z`);

describe('seconde revue L1094, majeur — passes antérieures relues non conformes (prior_reviews)', () => {
  /** Passe 1 sur une branche gardée en archive, relue non conforme ; passe 2 refaite depuis main sur `mini-blue/L1`. */
  async function deuxPasses(p: string): Promise<{ alpha: string; passe1: string; passe2: string }> {
    const alpha = await project(p, 'alpha', ['Lot refait', 'Lot neuf']);
    git(alpha, 'checkout', '-q', '-b', 'mini-blue/L1--mini-blue-ancien/2026-11-27');
    const passe1 = commit(alpha, 'feat(L1): passe 1');
    git(alpha, 'checkout', '-q', 'main');
    review(alpha, 'L1', 'non conforme : passe 1 à refaire', passe1);
    git(alpha, 'checkout', '-q', '-b', 'mini-blue/L1');
    const passe2 = commit(alpha, 'feat(L1): passe 2, refaite depuis main');
    git(alpha, 'checkout', '-q', 'main');
    return { alpha, passe1, passe2 };
  }

  it('passe 1 relue non conforme, passe 2 refaite depuis main et relue non conforme : le lot se tire (le moteur le relance)', async () => {
    const p = tempDir();
    const { alpha, passe1, passe2 } = await deuxPasses(p);
    expect(git(alpha, 'merge-base', passe1, passe2)).not.toBe(passe1); // deux passes indépendantes : la première n'est pas sous la seconde
    review(alpha, 'L1', 'non conforme : passe 2 à reprendre', passe2);
    expect(Plan.load(join(alpha, '.cadence/raf.yaml')).lots()[0]!.priorReviews?.map((v) => v.commit)).toEqual([passe1]);
    const s = await suivant(p);
    expect(s.waiting).toEqual([]);
    expect(s.next).toMatchObject({ lot: 'L1', kind: 'neuf' });
  });

  it('la passe 2 pas encore relue retient le lot, et seul son commit est compté (la passe 1, relue non conforme, n\'attend plus personne)', async () => {
    const p = tempDir();
    await deuxPasses(p);
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting).toEqual([{ project: 'alpha', lot: 'L1', reason: 'L1 attend la revue (1 commit sur la branche mini-blue/L1, ni revu ni intégré)' }]);
  });

  it('témoin : une ancienne branche qu\'aucune revue n\'a relue retient encore le lot après les deux revues non conformes', async () => {
    const p = tempDir();
    const { alpha, passe2 } = await deuxPasses(p);
    git(alpha, 'checkout', '-q', '-b', 'dark-blue/L1');
    commit(alpha, 'feat(L1): passe jamais relue');
    git(alpha, 'checkout', '-q', 'main');
    review(alpha, 'L1', 'non conforme : passe 2 à reprendre', passe2);
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 attend la revue (1 commit sur la branche dark-blue/L1, ni revu ni intégré)');
  });

  it('passe 2 relue conforme : seule la passe 2 est à intégrer, l\'archive de la passe 1 n\'est pas comptée', async () => {
    const p = tempDir();
    const { alpha, passe2 } = await deuxPasses(p);
    review(alpha, 'L1', 'conforme', passe2);
    expect((await suivant(p)).waiting[0]!.reason).toBe('L1 attend la revue (1 commit sur la branche mini-blue/L1, relu, à intégrer)');
  });

  it('revue reportée sur main : le sha cité par « revue auto <sha> » dit la branche relue (commit = sa copie sur main)', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot reporté', 'Lot neuf']);
    commit(alpha, 'chore: base', 'a.txt', 'un\n');
    git(alpha, 'checkout', '-q', '-b', 'mini-blue/L1');
    const relu = commit(alpha, 'feat(L1): le travail', 'a.txt', 'un\ndeux\n');
    git(alpha, 'checkout', '-q', 'main');
    // la copie reportée sur main n'a pas le même diff (conflit résolu) : seule la revue dit que la branche a été relue
    const copie = commit(alpha, 'feat(L1): le travail', 'a.txt', 'un\ndeux, autrement\n');
    // témoin : sans le sha cité, la branche n'est relue par personne
    review(alpha, 'L1', 'non conforme : à reprendre', copie);
    expect((await suivant(p)).waiting[0]!.reason).toBe('L1 attend la revue (1 commit sur la branche mini-blue/L1, ni revu ni intégré)');
    review(alpha, 'L1', `non conforme : revue auto ${relu.slice(0, 8)} (.cadence/revues/alpha-L1.md), reporté sur main ${copie.slice(0, 8)}`, copie);
    const s = await suivant(p);
    expect(s.waiting).toEqual([]);
    expect(s.next).toMatchObject({ lot: 'L1' });
  });
});

describe('seconde revue L1094, mineur 1 — run refusé avant toute session', () => {
  it('connexion perdue au lancement (connexion_au_lancement) : rien à intégrer, le lot se tire ; connexion perdue après une session : retenu', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot refusé', 'Lot neuf']);
    runState(alpha, 'r1', 'L1', 'connexion', { connexion_au_lancement: true });
    let s = await suivant(p);
    expect(s.waiting).toEqual([]);
    expect(s.next).toMatchObject({ lot: 'L1' });
    runState(alpha, 'r1', 'L1', 'connexion');
    s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toContain('run r1');
  });

  it('npm ci interrompu au lancement (interrompu_au_lancement) : ni worktree ni branche, le lot se tire', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot refusé', 'Lot neuf']);
    runState(alpha, 'r1', 'L1', 'environnement-perime', { interrompu_au_lancement: true });
    expect((await suivant(p)).next).toMatchObject({ lot: 'L1' });
  });
});

describe('seconde revue L1094, mineur 2 — lecture des runs du dépôt parmi ceux de tout le dossier', () => {
  it('git n\'est pas interrogé pour les états des autres dépôts : le nombre d\'appels ne dépend pas de leur nombre', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot']);
    const wt = join(p, '.bb-alpha-L1');
    git(alpha, 'worktree', 'add', '-q', '-b', 'bb/L1', wt);
    runState(alpha, 'ici', 'L1', 'porte-rouge');
    runState(alpha, 'worktree', 'L1', 'porte-rouge', { repo: wt });
    runState(alpha, 'retire', 'L1', 'porte-rouge', { repo: join(p, '.bb-alpha-parti'), depot: alpha });
    for (let i = 0; i < 40; i++) {
      const autre = join(p, `autre-${i}`);
      mkdirSync(join(autre, '.git'), { recursive: true });
      runState(alpha, `a${i}`, 'L1', 'porte-rouge', { repo: autre });
      runState(alpha, `b${i}`, 'L1', 'porte-rouge', { repo: join(p, `.bb-autre-${i}`), depot: autre });
    }
    // un faux git en tête du PATH compte les appels, puis passe la main au vrai
    const bin = tempDir();
    const vrai = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    writeFileSync(join(bin, 'git'), `#!/bin/sh\necho x >> "${join(bin, 'appels')}"\nexec "${vrai}" "$@"\n`);
    chmodSync(join(bin, 'git'), 0o755);
    const avant = process.env.PATH;
    process.env.PATH = `${bin}:${avant}`;
    let runs: { id: string }[];
    try {
      runs = runsDuDepot(join(p, '.cadence-run'), alpha) as { id: string }[];
    } finally {
      process.env.PATH = avant;
    }
    expect(runs.map((r) => r.id).sort()).toEqual(['ici', 'retire', 'worktree']);
    const appels = readFileSync(join(bin, 'appels'), 'utf8').split('\n').filter(Boolean).length;
    expect(appels).toBeGreaterThan(0); // le compteur compte
    expect(appels).toBeLessThanOrEqual(5); // dépôt principal, dossier commun, worktrees, et le worktree du run : 40 autres dépôts n'en ajoutent aucun
  });

  it('un sous-dossier du dépôt (pas de .git à lui) est encore reconnu : git décide', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot']);
    mkdirSync(join(alpha, 'paquet'));
    runState(alpha, 'sous', 'L1', 'porte-rouge', { repo: join(alpha, 'paquet') });
    runState(alpha, 'ailleurs', 'L1', 'porte-rouge', { repo: join(p, 'pas-un-depot-absent') });
    expect((runsDuDepot(join(p, '.cadence-run'), alpha) as { id: string }[]).map((r) => r.id)).toEqual(['sous']);
  });
});

describe('seconde revue L1094 (second avis) — run distant, sonde coupée avant le relevé qui le voit fini', () => {
  function parent(): string {
    const p = tempDir();
    writeFileSync(join(p, 'cadence.yaml'), [
      'moteur:', '  machines:',
      "    - id: dark", "      lancer: 'true'", "      etat: 'cat etat-dark.json'",
    ].join('\n') + '\n');
    return p;
  }
  const etat = (p: string, runs: unknown[] | string) => writeFileSync(join(p, 'etat-dark.json'), typeof runs === 'string' ? runs : JSON.stringify({ runs }));

  it('run vu en cours, puis machine illisible : son lot n\'est pas reproposé (il a pu finir sans être rapatrié) ; relue sans lui, il se tire', async () => {
    const p = parent();
    await project(p, 'alpha', ['Lot lancé à la main ailleurs', 'Lot neuf']);
    etat(p, [{ run: 'r9', projet: 'alpha', lot: 'L1' }]);
    // L1096 : en cours et lu, L1 n'est pas reproposé ; le run ne tient plus le dépôt, L2 part à côté (avant : rien)
    expect((await suivant(p, at(1))).next).toMatchObject({ project: 'alpha', lot: 'L2' });
    etat(p, 'pas du json');
    const s = await suivant(p, at(2));
    expect(s.next).toMatchObject({ project: 'alpha', lot: 'L2' });
    const texte = (await cad(p, ['suivant'], at(2))).out;
    expect(texte).not.toContain('alpha:L1 ·');
    etat(p, []);
    expect((await suivant(p, at(3))).next).toMatchObject({ lot: 'L1' });
  });

  it('le lot en cours au plan dit pourquoi il n\'est ni repris ni relancé : en cours au dernier relevé, fini ou non', async () => {
    const p = parent();
    const alpha = await project(p, 'alpha', ['Lot lancé à la main ailleurs', 'Lot neuf']);
    const plan = Plan.load(join(alpha, '.cadence/raf.yaml'));
    plan.setStatus('L1', 'doing', '2026-11-27');
    plan.save();
    etat(p, [{ run: 'r9', projet: 'alpha', lot: 'L1' }]);
    await suivant(p, at(1));
    etat(p, 'pas du json');
    const s = await suivant(p, at(2));
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting).toEqual([{
      project: 'alpha', lot: 'L1',
      reason: 'L1 : run L1 en cours sur dark (r9) au dernier relevé lu (2026-11-27 10:01 UTC), machine illisible depuis : fini ou non, à vérifier sur dark avant de relancer',
    }]);
  });

  it('un run en cours gardé que le lead a fait oublier au moteur (runsIgnores) ne retient pas le lot', async () => {
    const p = parent();
    await project(p, 'alpha', ['Lot', 'Lot neuf']);
    etat(p, [{ run: 'r9', projet: 'alpha', lot: 'L1' }]);
    await suivant(p, at(1));
    etat(p, 'pas du json');
    mkdirSync(join(home, 'moteur'), { recursive: true });
    writeFileSync(join(home, 'moteur', 'etat.json'), JSON.stringify({ runsIgnores: ['r9'] }));
    expect((await suivant(p, at(2))).next).toMatchObject({ lot: 'L1' });
  });
});

describe('seconde revue L1094 (second avis) — deux tirages qui se chevauchent écrivent chacun leur relevé', () => {
  const fini = { lu: '2026-11-27T10:05:00.000Z', runs: [{ cle: 'alpha:L1', quoi: 'run L1 fini sur dark (r9)', run: 'r9' }] };
  const avant = { lu: '2026-11-27T10:04:00.000Z', runs: [{ cle: 'alpha:L1', quoi: 'run L1 en cours sur dark (r9)', run: 'r9', enCours: true as const }] };

  it('le tirage qui voit le run fini garde son relevé pendant qu\'un autre écrit (verrou d\'avant tenu par un vivant compris)', () => {
    mkdirSync(join(home, 'moteur'), { recursive: true });
    writeFileSync(join(home, 'moteur', 'runs-vus.verrou'), JSON.stringify({ pid: process.pid }));
    expect(garderRunsVus(home, new Map([['dark', fini]]))).toBe(true);
    expect(lireRunsVus(home).get('dark')).toEqual(fini);
  });

  it('quel que soit l\'ordre des deux écritures, le relevé gardé est celui dont la lecture a commencé le plus tard', () => {
    garderRunsVus(home, new Map([['dark', fini]]));
    garderRunsVus(home, new Map([['dark', avant]]));
    expect(lireRunsVus(home).get('dark')).toEqual(fini);
    const autre = tempDir();
    garderRunsVus(autre, new Map([['dark', avant]]));
    garderRunsVus(autre, new Map([['dark', fini]]));
    expect(lireRunsVus(autre).get('dark')).toEqual(fini);
    // le ménage ne laisse que le relevé gardé
    expect(readdirSync(join(autre, 'moteur', 'runs-vus', 'm-dark'))).toHaveLength(1);
  });

  it('une écriture en cours (fichier .tmp) ou coupée n\'est jamais lue ; un fichier illisible est passé, le relevé d\'avant reste', () => {
    garderRunsVus(home, new Map([['dark', avant]]));
    const dir = join(home, 'moteur', 'runs-vus', 'm-dark');
    writeFileSync(join(dir, `${Date.parse('2026-11-27T10:09:00Z')}-1-aa.tmp`), JSON.stringify(fini));
    writeFileSync(join(dir, `${Date.parse('2026-11-27T10:08:00Z')}-1-bb.json`), '{ "lu": "2026-11-27T10:08');
    expect(lireRunsVus(home).get('dark')).toEqual(avant);
  });

  it('écriture impossible : rend false, sans lever, et le relevé d\'avant reste lu', () => {
    garderRunsVus(home, new Map([['dark', avant]]));
    const bloque = tempDir();
    writeFileSync(join(bloque, 'moteur'), 'un fichier à la place du dossier');
    expect(garderRunsVus(bloque, new Map([['dark', fini]]))).toBe(false);
    expect(lireRunsVus(bloque).size).toBe(0);
    expect(lireRunsVus(home).get('dark')).toEqual(avant);
  });

  it('deux machines aux ids voisins (« a/b », « a%2Fb », « .. ») ont chacune leur relevé, dans le dossier des relevés', () => {
    const r = (n: number) => ({ lu: `2026-11-27T10:0${n}:00.000Z`, runs: [] });
    garderRunsVus(home, new Map([['a/b', r(1)], ['a%2Fb', r(2)], ['..', r(3)]]));
    const vus = lireRunsVus(home);
    expect([vus.get('a/b'), vus.get('a%2Fb'), vus.get('..')]).toEqual([r(1), r(2), r(3)]);
    expect(readdirSync(join(home, 'moteur')).sort()).toEqual(['runs-vus']);
    expect(existsSync(join(home, 'moteur', 'runs-vus', 'm-..'))).toBe(true);
  });
});

describe('seconde revue L1094 (second avis) — même ajout dans deux fonctions au contexte identique', () => {
  const fn = (nom: string, ajout = ''): string => `def ${nom}():\n    x = 1\n    y = 2\n    z = 3\n${ajout}    return x\n    # fin\n    # --\n\n`;
  const LOG = '    log()\n';

  it('l\'ajout dans a() resté sur la branche n\'est pas la copie de l\'ajout dans b() fait sur main : le lot est retenu', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot python', 'Lot neuf']);
    commit(alpha, 'chore: base', 'm.py', fn('a') + fn('b'));
    git(alpha, 'checkout', '-q', '-b', 'dark-blue/L1');
    const branche = commit(alpha, 'feat(L1): journal', 'm.py', fn('a', LOG) + fn('b'));
    git(alpha, 'checkout', '-q', 'main');
    const main = commit(alpha, 'feat(L1): journal', 'm.py', fn('a') + fn('b', LOG));
    // les deux diffs ont le même texte hors en-tête de bloc : le patch-id seul les confond
    const brut = (sha: string) => execFileSync('sh', ['-c', `git show --format= ${sha} | git patch-id --verbatim`], { cwd: alpha, encoding: 'utf8' }).split(' ')[0];
    expect(brut(branche)).toBe(brut(main));
    const ids = patchIds(alpha, [branche, main]);
    expect(ids.get(branche)).not.toBe(ids.get(main));
    review(alpha, 'L1', 'non conforme : à reprendre', main);
    const s = await suivant(p);
    expect(s.next).toMatchObject({ lot: 'L2' });
    expect(s.waiting[0]!.reason).toBe('L1 attend la revue (1 commit sur la branche dark-blue/L1, ni revu ni intégré)');
  });

  it('témoin : la vraie copie, rebasée sous des lignes ajoutées plus haut dans le fichier, garde la même empreinte et ne retient pas le lot', async () => {
    const p = tempDir();
    const alpha = await project(p, 'alpha', ['Lot python', 'Lot neuf']);
    commit(alpha, 'chore: base', 'm.py', fn('a') + fn('b'));
    git(alpha, 'checkout', '-q', '-b', 'dark-blue/L1');
    const branche = commit(alpha, 'feat(L1): journal', 'm.py', fn('a') + fn('b', LOG));
    git(alpha, 'checkout', '-q', 'main');
    commit(alpha, 'chore: en-tête', 'm.py', `# un en-tête\n# de deux lignes\n${fn('a')}${fn('b')}`);
    git(alpha, 'cherry-pick', branche);
    const copie = git(alpha, 'rev-parse', 'HEAD');
    const ids = patchIds(alpha, [branche, copie]);
    expect(ids.get(branche)).toBeTruthy();
    expect(ids.get(branche)).toBe(ids.get(copie));
    review(alpha, 'L1', 'non conforme : à reprendre', copie);
    const s = await suivant(p);
    expect(s.waiting).toEqual([]);
    expect(s.next).toMatchObject({ lot: 'L1' });
  });

  it('la revue de l\'ajout dans a() ne couvre pas l\'ajout dans b() arrivé sur main : il reste à relire', async () => {
    const dir = tempDir();
    git(dir, 'init', '-q', '-b', 'main');
    commit(dir, 'chore: base', 'm.py', fn('a') + fn('b'));
    git(dir, 'checkout', '-q', '-b', 'run');
    const relu = commit(dir, 'feat(L1): journal', 'm.py', fn('a', LOG) + fn('b'));
    git(dir, 'checkout', '-q', 'main');
    commit(dir, 'feat(L1): journal', 'm.py', fn('a') + fn('b', LOG));
    await cad(dir, ['init', '--project', 'x', '--no-hook']);
    const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
    plan.add('Lot python', '2026-11-20', { estimate: 1 });
    plan.recordReview('L1', 'conforme', '2026-11-27', relu);
    plan.save();
    expect(unreviewedCommits(Plan.load(join(dir, '.cadence/raf.yaml')), dir, 'L1').map((c) => c.subject)).toEqual(['feat(L1): journal']);
  });

  it('fichier neuf, retrait, ligne de contenu « --- a/x » et « @@ » : chaque commit a son empreinte, deux copies la même', () => {
    const dir = tempDir();
    git(dir, 'init', '-q', '-b', 'main');
    const neuf = commit(dir, 'neuf', 'n.txt', 'un\n--- a/x\n@@ -1,2 +3,4 @@\ncommit 0000000000000000000000000000000000000000\n');
    const retrait = commit(dir, 'retrait', 'n.txt', 'un\n@@ -1,2 +3,4 @@\ncommit 0000000000000000000000000000000000000000\n');
    git(dir, 'checkout', '-q', '-b', 'copie', neuf);
    commit(dir, 'autre fichier');
    git(dir, 'cherry-pick', retrait);
    const copie = git(dir, 'rev-parse', 'HEAD');
    const ids = patchIds(dir, [neuf, retrait, copie]);
    expect([...ids.keys()].sort()).toEqual([neuf, retrait, copie].sort());
    expect(ids.get(retrait)).toBe(ids.get(copie));
    expect(ids.get(neuf)).not.toBe(ids.get(retrait));
  });
});
