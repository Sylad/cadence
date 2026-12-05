import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { run } from '../src/cli.js';
import { planLoader } from '../src/plan/plan-config.js';
import { isProject } from '../src/lead/lead.js';

import { Plan } from '../src/plan/plan.js';
import { isPlanOnly } from '../src/plan/audit.js';
import { changedFiles } from '../src/git.js';

import { gitRepo, tempDir } from './helpers.js';

function raf(dir: string, args: string[], env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(args, { cwd: dir, env: { RAF_TODAY: '2026-10-22', ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-10-22T09:00:00') });
  return { code: code as number, out: out.join('\n'), err: err.join('\n') };
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

/** Un dépôt avec un plan hérité docs/plan/raf.yaml portant le lot L1 « Hérité ». */
function legacyRepo() {
  const dir = gitRepo();
  const plan = Plan.create(join(dir, 'docs/plan/raf.yaml'), 'demo', 'L', '2026-10-01');
  plan.add('Hérité', '2026-10-01');
  plan.save();
  return dir;
}

describe('plan par défaut dans .cadence/ (L246)', () => {
  it('R1 — raf init crée .cadence/raf.yaml et .cadence/notes/.gitkeep, pas docs/plan/raf.yaml', () => {
    const dir = gitRepo();
    const r = raf(dir, ['init', '--project', 'demo', '--no-hook']);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`plan créé : ${join(dir, '.cadence/raf.yaml')}`);
    expect(existsSync(join(dir, '.cadence/raf.yaml'))).toBe(true);
    expect(existsSync(join(dir, '.cadence/notes/.gitkeep'))).toBe(true);
    expect(existsSync(join(dir, 'docs/plan/raf.yaml'))).toBe(false);
    expect(raf(dir, ['add', 'Un lot']).out).toBe('L1');
  });

  it('R2 — raf init avec docs/plan/raf.yaml présent : refus qui nomme cadence migrate (plan hérité plus lu depuis 3.1.0, L1040), aucun .cadence/raf.yaml créé', () => {
    const dir = legacyRepo();
    const r = raf(dir, ['init', '--no-hook']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('cadence migrate le déplace vers .cadence/raf.yaml');
    expect(existsSync(join(dir, '.cadence'))).toBe(false);
  });

  it('R3 — init avec plan: x/plan.yaml crée x/plan.yaml et pas .cadence/raf.yaml', () => {
    const dir = gitRepo();
    writeFileSync(join(dir, 'cadence.yaml'), 'plan: x/plan.yaml\n');
    const r = raf(dir, ['init', '--no-hook']);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, 'x/plan.yaml'))).toBe(true);
    expect(existsSync(join(dir, '.cadence/raf.yaml'))).toBe(false);
    expect(existsSync(join(dir, '.cadence/notes'))).toBe(false);
  });

  it('R3 — plan: x/plan.yaml relatif, lancé depuis un sous-dossier : résolu depuis la racine du dépôt, --file et RAF_FILE depuis le dossier courant', () => {
    const dir = gitRepo();
    writeFileSync(join(dir, 'cadence.yaml'), 'plan: x/plan.yaml\n');
    expect(raf(dir, ['init', '--no-hook']).code).toBe(0);
    raf(dir, ['add', 'Un lot']);
    mkdirSync(join(dir, 'src'));
    const depuisSrc = raf(join(dir, 'src'), ['list']);
    expect(depuisSrc.err).toBe('');
    expect(depuisSrc.out).toContain('Un lot');
    expect(depuisSrc.code).toBe(0);
    expect(existsSync(join(dir, 'src/x'))).toBe(false);
    // --file et RAF_FILE restent relatifs au dossier courant
    expect(raf(join(dir, 'src'), ['list', '--file', '../x/plan.yaml']).out).toContain('Un lot');
    expect(raf(join(dir, 'src'), ['list'], { RAF_FILE: '../x/plan.yaml' }).out).toContain('Un lot');
    expect(raf(join(dir, 'src'), ['list', '--file', 'x/plan.yaml']).code).not.toBe(0);
  });

  it('R4 — les deux plans présents : le plan lu est .cadence/raf.yaml et la ligne d\'avertissement est émise', () => {
    const dir = legacyRepo();
    raf(dir, ['init', '--file', '.cadence/raf.yaml', '--no-hook']);
    raf(dir, ['add', 'Neuf', '--file', '.cadence/raf.yaml']);
    const before = readFileSync(join(dir, 'docs/plan/raf.yaml'), 'utf8');
    const r = raf(dir, ['list']);
    expect(r.out).toContain('Neuf');
    expect(r.out).not.toContain('Hérité');
    expect(r.err).toContain('docs/plan/raf.yaml');
    expect(r.err).toContain('.cadence/raf.yaml');
    expect(r.err).toContain('docs/plan/raf.yaml n\'est plus lu (3.1.0) : .cadence/raf.yaml fait foi');
    expect(readFileSync(join(dir, 'docs/plan/raf.yaml'), 'utf8')).toBe(before);
  });

  it('R5 — plan hérité seul (plus lu depuis 3.1.0, L1040) : lecture et écriture refusées, code 2, le refus nomme cadence migrate et la racine du projet ; rien n\'est écrit', () => {
    const dir = legacyRepo();
    mkdirSync(join(dir, 'src'));
    git(dir, 'add', '-A');
    git(dir, 'commit', '-m', 'init');
    const before = readFileSync(join(dir, 'docs/plan/raf.yaml'), 'utf8');
    for (const [cwd, args] of [[dir, ['list']], [join(dir, 'src'), ['now']], [dir, ['add', 'Autre']]] as const) {
      const r = raf(cwd, [...args]);
      expect(r.code, args.join(' ')).toBe(2);
      expect(r.out).toBe('');
      expect(r.err).toBe(`raf: le plan est à l'ancien emplacement docs/plan/raf.yaml, qui n'est plus lu depuis 3.1.0 : cadence migrate le déplace vers .cadence/raf.yaml (dans ${dir})`);
    }
    expect(readFileSync(join(dir, 'docs/plan/raf.yaml'), 'utf8')).toBe(before);
    expect(existsSync(join(dir, '.cadence/raf.yaml'))).toBe(false);
  });

  it('R5 — hors dépôt git, le même refus', () => {
    const dir = tempDir();
    Plan.create(join(dir, 'docs/plan/raf.yaml'), 'demo', 'L', '2026-10-01').save();
    const r = raf(dir, ['list']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('cadence migrate le déplace vers .cadence/raf.yaml');
  });

  it('R12 — après le git mv proposé, les commits du plan hérité et du déplacement restent des commits de plan seul', () => {
    const dir = legacyRepo();
    git(dir, 'add', '-A');
    git(dir, 'commit', '-m', 'plan: ajout');
    const avant = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
    mkdirSync(join(dir, '.cadence'));
    git(dir, 'mv', 'docs/plan/raf.yaml', '.cadence/raf.yaml');
    git(dir, 'commit', '-m', 'plan: déplacé');
    const deplace = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
    const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
    expect(changedFiles(dir, deplace).sort()).toEqual(['.cadence/raf.yaml', 'docs/plan/raf.yaml']);
    expect(isPlanOnly(avant, plan, dir)).toBe(true);
    expect(isPlanOnly(deplace, plan, dir)).toBe(true);
  });

  it('R12 — un commit qui ne touche que docs/plan/gantt.html reste un commit de plan seul quand le plan est .cadence/raf.yaml', () => {
    const dir = gitRepo();
    Plan.create(join(dir, '.cadence/raf.yaml'), 'demo', 'L', '2026-10-01');
    mkdirSync(join(dir, 'docs/plan'), { recursive: true });
    writeFileSync(join(dir, 'docs/plan/gantt.html'), '<html></html>');
    git(dir, 'add', '--', 'docs/plan/gantt.html');
    git(dir, 'commit', '-m', 'plan: gantt');
    const gantt = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
    writeFileSync(join(dir, 'autre.txt'), 'x');
    writeFileSync(join(dir, 'docs/plan/gantt.html'), '<html>2</html>');
    git(dir, 'add', '--', 'autre.txt', 'docs/plan/gantt.html');
    git(dir, 'commit', '-m', 'travail');
    const travail = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
    const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
    expect(changedFiles(dir, gantt)).toEqual(['docs/plan/gantt.html']);
    expect(isPlanOnly(gantt, plan, dir)).toBe(true);
    // un fichier qui n'est pas du plan, même avec le gantt hérité, reste du travail
    expect(isPlanOnly(travail, plan, dir)).toBe(false);
  });

  it('R5 — session start --all sur un plan hérité : la section du projet dit le refus et cadence migrate, les autres projets passent', async () => {
    const root = tempDir();
    const dir = join(root, 'alpha');
    mkdirSync(dir);
    git(dir, 'init', '-q', '-b', 'main');
    const plan = Plan.create(join(dir, 'docs/plan/raf.yaml'), 'alpha', 'L', '2026-10-01');
    plan.add('Hérité', '2026-10-01');
    plan.save();
    git(dir, 'add', 'docs/plan/raf.yaml');
    const out: string[] = [];
    const err: string[] = [];
    await run(['session', 'start', '--all'], { cwd: root, env: { RAF_TODAY: '2026-10-22' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-10-22T09:00:00') });
    expect(out.join('\n')).toContain('## alpha');
    expect(out.join('\n')).toContain('cadence migrate le déplace vers .cadence/raf.yaml');
  });

  it('R5 — --file ou plan: vers docs/plan/raf.yaml : aucune ligne de déplacement', () => {
    const dir = legacyRepo();
    expect(raf(dir, ['list', '--file', 'docs/plan/raf.yaml']).err).toBe('');
    expect(raf(dir, ['list'], { RAF_FILE: join(dir, 'docs/plan/raf.yaml') }).err).toBe('');
    writeFileSync(join(dir, 'cadence.yaml'), 'plan: docs/plan/raf.yaml\n');
    expect(raf(dir, ['list']).err).toBe('');
  });

  it('R5 — planLoader (lead, suivant) refuse le plan hérité, puis suit le plan déplacé vers .cadence/ sans être recréé', () => {
    const dir = legacyRepo();
    const loadPlan = planLoader(dir);
    expect(() => loadPlan()).toThrow(/cadence migrate/);
    mkdirSync(join(dir, '.cadence'));
    renameSync(join(dir, 'docs/plan/raf.yaml'), join(dir, '.cadence/raf.yaml'));
    expect(loadPlan().path).toBe(join(dir, '.cadence/raf.yaml'));
    expect(loadPlan().lot('L1').title).toBe('Hérité');
  });

  it('R6 — plan: chemin.yaml : raf add écrit le plan', () => {
    const dir = gitRepo();
    writeFileSync(join(dir, 'cadence.yaml'), 'plan: suivi/plan.yaml\n');
    raf(dir, ['init', '--no-hook']);
    expect(raf(dir, ['add', 'Un lot']).code).toBe(0);
    expect(readFileSync(join(dir, 'suivi/plan.yaml'), 'utf8')).toContain('Un lot');
  });

  it('R6 — plan avec fields: : raf add refusé « plan en lecture seule »', () => {
    const dir = gitRepo();
    mkdirSync(join(dir, 'suivi'));
    writeFileSync(join(dir, 'suivi/plan.yaml'), 'lots: []\n');
    writeFileSync(join(dir, 'cadence.yaml'), 'plan:\n  path: suivi/plan.yaml\n  fields:\n    title: [name]\n');
    const r = raf(dir, ['add', 'Un lot']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('plan en lecture seule');
  });

  it('R7 — lead : isProject vrai avec .cadence/raf.yaml seul', () => {
    const dir = tempDir();
    expect(isProject(dir)).toBe(false);
    mkdirSync(join(dir, '.cadence'));
    writeFileSync(join(dir, '.cadence/raf.yaml'), 'lots: []\n');
    expect(isProject(dir)).toBe(true);
  });

  it('R7 — lead : message « aucun projet » cite .cadence/raf.yaml', () => {
    const dir = tempDir();
    const r = raf(dir, ['lead', 'tour']);
    expect(r.out).toContain('aucun projet');
    expect(r.out).toContain('.cadence/raf.yaml');
  });

  it('R10 — le texte d\'aide de raf cite .cadence/raf.yaml comme plan par défaut', () => {
    const r = raf(tempDir(), ['--help']);
    expect(r.out + r.err).toContain('Le plan est .cadence/raf.yaml');
  });

  it('R11 — cadence corrections lit et écrit toujours .cadence/corrections.json', async () => {
    const parent = tempDir();
    // L854 : la mesure lit les plans et les états de cadence run ; un projet au plan vide suffit.
    mkdirSync(join(parent, 'alpha/.cadence'), { recursive: true });
    mkdirSync(join(parent, '.cadence'));
    writeFileSync(join(parent, 'alpha/.cadence/raf.yaml'), 'lots: []\n');
    const cache = join(parent, '.cadence/corrections.json');
    const corrections = async (...argv: string[]) => {
      const err: string[] = [];
      const code = await run(['corrections', parent, ...argv], { cwd: parent, env: { RAF_TODAY: '2026-10-22', OLLAMA_HOST: 'http://127.0.0.1:1' }, out: () => {}, err: (l) => err.push(l), now: () => new Date('2026-10-22T09:00:00') });
      return { code, err: err.join('\n') };
    };
    expect((await corrections('--classify')).code).toBe(0);
    expect(JSON.parse(readFileSync(cache, 'utf8'))).toEqual({});
    writeFileSync(cache, '[]');
    const r = await corrections();
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(cache);
  });
});
