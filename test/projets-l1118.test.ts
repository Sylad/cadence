import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L1118 (D-60) : `cadence projets` liste les projets du dossier dans l'ordre priority:, chacun avec son état (en pause, en cours, fini),
// sans le panneau des lots. La pause est la clé `pause:` du cadence.yaml du dossier (liste de noms exacts).

const TODAY = '2026-12-17';
afterEach(() => cleanupTempDirs());

const lot = (id: string, status: string) => `  - id: ${id}\n    title: "Titre ${id}"\n    status: ${status}\n    estimate: 1\n`;

/** Un projet natif `name` sous `root` (dépôt git, un commit), lots donnés. */
function project(root: string, name: string, lots: string): string {
  const dir = join(root, name);
  mkdirSync(join(dir, '.cadence'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, '.cadence/raf.yaml'), `version: 1\nproject: ${name.split('/').at(-1)}\nprefix: L\nlots:\n${lots || '  []\n'}`);
  git('add', '-A');
  git('commit', '-q', '-m', 'plan');
  return dir;
}

async function projets(cwd: string, ...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(['projets', ...args], {
    cwd,
    env: { RAF_TODAY: TODAY, CADENCE_HOME: join(cwd, '.home') },
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => new Date(`${TODAY}T10:00:00`),
  });
  return { code, text: out.join('\n'), lines: out.join('\n').split('\n'), err: err.join('\n') };
}

const json = async (cwd: string, ...args: string[]) => {
  const r = await projets(cwd, ...args, '--json');
  return { code: r.code, p: JSON.parse(r.text) as { version: number; dossier: string; projets: { rang: number; nom: string; etat: string; lots?: Record<string, number>; erreur?: string }[]; pauseSansProjet?: string[]; erreurs?: string[]; pauseInconnue?: true } };
};

/** Le dossier type : cinq projets, priority: [gamma, alpha], gamma en pause. */
function dossier(yaml = 'priority: [gamma, alpha]\npause: [gamma]\n'): string {
  const root = tempDir();
  writeFileSync(join(root, 'cadence.yaml'), yaml);
  project(root, 'alpha', lot('L1', 'doing') + lot('L2', 'todo') + lot('L3', 'done') + lot('L4', 'dropped'));
  project(root, 'beta', lot('L1', 'done') + lot('L2', 'done'));
  project(root, 'gamma', lot('L1', 'todo'));
  project(root, 'delta', '');
  const casse = project(root, 'epsilon', lot('L1', 'todo'));
  writeFileSync(join(casse, '.cadence/raf.yaml'), 'lots: [');
  return root;
}

describe('cadence projets (L1118)', () => {
  it('liste chaque projet dans l’ordre priority:, avec son état et ses comptes de lots', async () => {
    const root = dossier();
    const { code, p } = await json(root, root);
    expect(code).toBe(1); // epsilon a un plan illisible : l'état dit n'est pas sûr
    expect(p.version).toBe(1);
    expect(p.projets.map((l) => [l.rang, l.nom, l.etat])).toEqual([
      [1, 'gamma', 'en pause'], [2, 'alpha', 'en cours'], [3, 'beta', 'fini'], [4, 'delta', 'sans lot'], [5, 'epsilon', 'illisible'],
    ]);
    expect(p.projets[1]!.lots).toEqual({ done: 1, doing: 1, todo: 1 }); // l'abandonné n'est pas compté
    expect(p.projets[4]!.erreur).toBeTruthy();
    expect(p.projets[4]).not.toHaveProperty('lots');
  });

  it('texte : colonnes alignées, une ligne par projet', async () => {
    const root = dossier();
    const { lines } = await projets(root, root);
    expect(lines[0]).toBe(`projets de ${root} (ordre priority:)`);
    expect(lines[1]).toBe('  1. gamma    en pause   0 en cours · 1 à faire · 0 fait');
    expect(lines[2]).toBe('  2. alpha    en cours   1 en cours · 1 à faire · 1 fait');
    expect(lines[3]).toBe('  3. beta     fini       0 en cours · 0 à faire · 2 faits');
    expect(lines[4]).toBe('  4. delta    sans lot   0 en cours · 0 à faire · 0 fait');
    expect(lines[5]).toMatch(/^ {2}5\. epsilon {2}illisible {2}plan illisible : /);
  });

  it('tout lu : code 0, sans ⚠', async () => {
    const root = tempDir();
    writeFileSync(join(root, 'cadence.yaml'), 'priority: [b]\n');
    project(root, 'a', lot('L1', 'done'));
    project(root, 'b', lot('L1', 'todo'));
    const r = await projets(root, root);
    expect(r.code).toBe(0);
    expect(r.text).not.toContain('⚠');
    expect(r.lines.slice(1)).toEqual(['  1. b  en cours  0 en cours · 1 à faire · 0 fait', '  2. a  fini      0 en cours · 0 à faire · 1 fait']);
  });

  it('dossier sans cadence.yaml : projets rangés par nom, aucun en pause, code 0', async () => {
    const root = tempDir();
    project(root, 'b', lot('L1', 'todo'));
    project(root, 'a', lot('L1', 'done'));
    const { code, p } = await json(root, root);
    expect(code).toBe(0);
    expect(p.projets.map((l) => [l.nom, l.etat])).toEqual([['a', 'fini'], ['b', 'en cours']]);
    expect(p).not.toHaveProperty('erreurs');
  });

  it('un projet fini mis en pause est dit en pause ; un plan illisible en pause reste en pause', async () => {
    const root = dossier('pause: [beta, epsilon]\n');
    const { p } = await json(root, root);
    expect(p.projets.find((l) => l.nom === 'beta')!.etat).toBe('en pause');
    expect(p.projets.find((l) => l.nom === 'epsilon')).toMatchObject({ etat: 'en pause', erreur: expect.any(String) });
  });

  describe('noms de pause: (deux entrées, un même résultat)', () => {
    it('nom exact, jamais par préfixe : `shop` ne met pas `shop-web` en pause, alors que priority: les range ensemble', async () => {
      const root = tempDir();
      writeFileSync(join(root, 'cadence.yaml'), 'priority: [shop]\npause: [shop]\n');
      project(root, 'shop', lot('L1', 'todo'));
      project(root, 'shop-web', lot('L1', 'todo'));
      const { p, code } = await json(root, root);
      expect(code).toBe(0);
      expect(p.projets.map((l) => [l.nom, l.etat])).toEqual([['shop', 'en pause'], ['shop-web', 'en cours']]);
    });

    it('`shop-web` seul en pause ne met pas `shop` en pause', async () => {
      const root = tempDir();
      writeFileSync(join(root, 'cadence.yaml'), 'pause: [shop-web]\n');
      project(root, 'shop', lot('L1', 'todo'));
      project(root, 'shop-web', lot('L1', 'todo'));
      const { p } = await json(root, root);
      expect(p.projets.map((l) => [l.nom, l.etat])).toEqual([['shop', 'en cours'], ['shop-web', 'en pause']]);
    });

    it('à depth: 2, `a/shop` ne vise que ce projet ; `shop` vise tous les projets de ce dossier', async () => {
      const root = tempDir();
      writeFileSync(join(root, 'cadence.yaml'), 'depth: 2\npause: [a/shop]\n');
      mkdirSync(join(root, 'a'));
      mkdirSync(join(root, 'b'));
      project(root, 'a/shop', lot('L1', 'todo'));
      project(root, 'b/shop', lot('L1', 'todo'));
      expect((await json(root, root)).p.projets.map((l) => [l.nom, l.etat])).toEqual([['a/shop', 'en pause'], ['b/shop', 'en cours']]);
      writeFileSync(join(root, 'cadence.yaml'), 'depth: 2\npause: [shop]\n');
      expect((await json(root, root)).p.projets.map((l) => [l.nom, l.etat])).toEqual([['a/shop', 'en pause'], ['b/shop', 'en pause']]);
    });

    it('un nom de pause: qui n’est aucun projet est dit, avec code 1 : le projet visé n’est pas en pause', async () => {
      const root = dossier('pause: [gama, " alpha "]\n');
      const r = await projets(root, root);
      expect(r.code).toBe(1);
      expect(r.text).toContain('⚠ pause: nomme « gama », qui n\'est aucun projet du dossier : rien n\'est en pause sous ce nom');
      const { p } = await json(root, root);
      expect(p.pauseSansProjet).toEqual(['gama']);
      expect(p.projets.find((l) => l.nom === 'gamma')!.etat).toBe('en cours');
      expect(p.projets.find((l) => l.nom === 'alpha')!.etat).toBe('en pause'); // les blancs autour du nom ne comptent pas
    });

    it('pause: vide ou absente : aucun projet en pause, code 0 côté cadence.yaml', async () => {
      for (const yaml of ['pause: []\n', 'priority: [alpha]\n']) {
        const root = dossier(yaml);
        const { p } = await json(root, root);
        expect(p.projets.some((l) => l.etat === 'en pause')).toBe(false);
        expect(p).not.toHaveProperty('erreurs');
        expect(p).not.toHaveProperty('pauseInconnue');
      }
    });
  });

  describe('cadence.yaml du dossier illisible : l’état de pause n’est pas inventé', () => {
    it('pause: qui n’est pas une liste de noms : erreur nommée, pause inconnue, code 1, l’ordre priority: gardé', async () => {
      for (const yaml of ['priority: [gamma]\npause: gamma\n', 'priority: [gamma]\npause: [gamma, 3]\n', 'priority: [gamma]\npause: [""]\n']) {
        const root = dossier(yaml);
        const { code, p } = await json(root, root);
        expect(code).toBe(1);
        expect(p.pauseInconnue).toBe(true);
        expect(p.erreurs).toEqual([`${join(root, 'cadence.yaml')} : pause doit être une liste de noms de projets`]);
        expect(p.projets[0]).toMatchObject({ nom: 'gamma', etat: 'en cours' });
        const t = await projets(root, root);
        expect(t.text).toContain('⚠ état de pause inconnu : aucun projet n\'est dit en pause tant que pause: n\'est pas lisible');
      }
    });

    it('yaml illisible : une seule ligne d’erreur pour priority:, depth: et pause:', async () => {
      const root = dossier('priority: [gamma\n');
      const { code, p } = await json(root, root);
      expect(code).toBe(1);
      expect(p.erreurs).toHaveLength(1);
      expect(p.pauseInconnue).toBe(true);
      expect(p.projets.map((l) => l.nom)).toEqual(['alpha', 'beta', 'delta', 'epsilon', 'gamma']);
    });
  });

  it('donnée périmée : chaque appel relit cadence.yaml et les plans (aucun cache)', async () => {
    const root = dossier();
    expect((await json(root, root)).p.projets[0]).toMatchObject({ nom: 'gamma', etat: 'en pause' });
    writeFileSync(join(root, 'cadence.yaml'), 'priority: [beta]\npause: []\n');
    writeFileSync(join(root, 'beta/.cadence/raf.yaml'), readFileSync(join(root, 'beta/.cadence/raf.yaml'), 'utf8') + lot('L3', 'todo'));
    const { p } = await json(root, root);
    expect(p.projets.map((l) => [l.nom, l.etat])).toEqual([
      ['beta', 'en cours'], ['alpha', 'en cours'], ['delta', 'sans lot'], ['epsilon', 'illisible'], ['gamma', 'en cours'],
    ]);
  });

  it('sans dossier : celui du lead, trouvé en remontant depuis le dépôt courant', async () => {
    const root = dossier();
    const { p } = await json(join(root, 'alpha'));
    expect(p.dossier).toBe(root);
    expect(p.projets).toHaveLength(5);
  });

  it('n’écrit rien : cadence.yaml et plans inchangés', async () => {
    const root = dossier();
    const avant = readFileSync(join(root, 'cadence.yaml'), 'utf8');
    const plan = readFileSync(join(root, 'alpha/.cadence/raf.yaml'), 'utf8');
    await projets(root, root);
    expect(readFileSync(join(root, 'cadence.yaml'), 'utf8')).toBe(avant);
    expect(readFileSync(join(root, 'alpha/.cadence/raf.yaml'), 'utf8')).toBe(plan);
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: join(root, 'alpha'), encoding: 'utf8' })).toBe('');
  });

  it('appels mal formés : code 2, message vrai', async () => {
    const root = dossier();
    expect(await projets(root, root, 'autre')).toMatchObject({ code: 2, err: 'raf: cadence projets : argument en trop « autre » — usage : cadence projets [dossier] [--depth n] [--json]' });
    expect(await projets(root, root, '--depth', '0')).toMatchObject({ code: 2, err: 'raf: --depth invalide : 0 (un entier ≥ 1)' });
    expect(await projets(root, join(root, 'absent'))).toMatchObject({ code: 2, err: `raf: projets : dossier introuvable : ${join(root, 'absent')}` });
    expect(await projets(root, join(root, 'cadence.yaml'))).toMatchObject({ code: 2, err: `raf: projets : dossier introuvable : ${join(root, 'cadence.yaml')}` });
  });
});
