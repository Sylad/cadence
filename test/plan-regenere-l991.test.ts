import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { git } from './session-harness.js';
import { cleanupTempDirs, gitRepo } from './helpers.js';

// L991 — vécu 01-12 ol-companion : `raf add` puis `raf public L276`, plan.json (déclaré dans plan.files, régénéré par plan.regenerate) laissé
// périmé, la porte rougit deux fois. raf rejoue désormais plan.regenerate après TOUTE écriture du plan, pas seulement done : la copie publiée
// suit le plan et la ligne « à commiter » la nomme.

afterEach(cleanupTempDirs);

function cli(repo: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: repo, env: { RAF_TODAY: '2026-12-09' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-09T10:00:00Z') });
  return { code: code as number, out: out.join('\n'), err: err.join('\n') };
}

const PLAN_JSON = 'pub/plan.json';
/** Une copie publiée du plan comme celle d'ol-companion : déclarée dans plan.files, régénérée par plan.regenerate (pas de plan.onWrite). */
const REGENERE = `plan:\n  files: [${PLAN_JSON}]\n  regenerate: 'mkdir -p pub && cp .cadence/raf.yaml ${PLAN_JSON}'\n`;
const published = (repo: string) => readFileSync(join(repo, PLAN_JSON), 'utf8');
const plan = (repo: string) => readFileSync(join(repo, '.cadence/raf.yaml'), 'utf8');

/** Un dépôt au plan commité (L1 à faire) avec sa copie publiée à jour, tout commité. */
function depot(config: string) {
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), config);
  cli(repo, 'init', '--project', 'demo');
  cli(repo, 'add', 'Lot un');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'chore: plan');
  return repo;
}

describe('raf rejoue plan.regenerate après toute écriture du plan', () => {
  it('raf add puis raf public (le cas d\'ol-companion) : plan.json suit le plan, la ligne « à commiter » le nomme', () => {
    const repo = depot(REGENERE);
    expect(published(repo)).toBe(plan(repo));
    const add = cli(repo, 'add', 'Lot deux');
    expect(add.code).toBe(0);
    expect(published(repo)).toBe(plan(repo));
    expect(add.out).toContain(`git add -- .cadence/raf.yaml ${PLAN_JSON} && git commit -m 'plan: L2 ajouté' -- .cadence/raf.yaml ${PLAN_JSON}`);
    const pub = cli(repo, 'public', 'L2', 'Deuxième lot');
    expect(pub.code).toBe(0);
    expect(published(repo)).toContain('Deuxième lot');
    expect(pub.out).toContain(`-- .cadence/raf.yaml ${PLAN_JSON}`);
    // La copie publiée est déjà régénérée : la commande ne la rejoue pas.
    expect(pub.out).not.toContain('( mkdir');
  });

  it.each([
    ['note', ['note', 'L1', 'une note']],
    ['start', ['start', 'L1']],
    ['done', ['done', 'L1', '--force']],
  ])('raf %s : la copie publiée est régénérée', (_, argv) => {
    const repo = depot(REGENERE);
    expect(cli(repo, ...argv).code).toBe(0);
    expect(published(repo)).toBe(plan(repo));
  });

  it('raf review et raf ux : la copie publiée est régénérée, la commande commite le plan avec elle', () => {
    const repo = depot(REGENERE);
    for (const kind of ['review', 'ux']) {
      cli(repo, kind, 'enable');
      git(repo, 'commit', '-qam', `chore: ${kind}`);
      const r = cli(repo, kind, 'L1', 'conforme');
      expect(r.code).toBe(0);
      expect(published(repo)).toBe(plan(repo));
      expect(r.out).toContain(`-- .cadence/raf.yaml ${PLAN_JSON}`);
      expect(r.out).not.toContain('( mkdir');
      git(repo, 'commit', '-qam', `plan: ${kind}`);
    }
  });

  it('plan.regenerate en échec : le plan est écrit quand même, l\'échec dit sur stderr, la commande proposée la rejoue', () => {
    const repo = depot(`plan:\n  files: [${PLAN_JSON}]\n  regenerate: 'echo titre public absent >&2; exit 3'\n`);
    const r = cli(repo, 'note', 'L1', 'une note');
    expect(r.code).toBe(0);
    expect(plan(repo)).toContain('une note');
    expect(r.err).toContain('plan.regenerate en échec');
    expect(r.err).toContain('titre public absent');
    expect(r.out).toContain("( echo titre public absent >&2; exit 3 ) && git add -- .cadence/raf.yaml && git commit -m 'plan: L1 note ajoutée'");
  });

  it('une lecture du plan ne régénère rien ; sans plan.regenerate, la sortie est inchangée', () => {
    const repo = depot(REGENERE);
    writeFileSync(join(repo, PLAN_JSON), 'à la main\n');
    expect(cli(repo, 'list').code).toBe(0);
    expect(published(repo)).toBe('à la main\n');
    expect(cli(depot(''), 'start', 'L1').out).toBe('L1 → doing');
  });
});
