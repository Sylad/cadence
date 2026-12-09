import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { gitRepo } from './helpers.js';

// L997 : sur un dépôt dont le plan est déjà à .cadence/raf.yaml, cadence migrate ne refuse plus pour des « lecteurs non traités » : rien n'est
// déplacé, le renommage orchestrate: → porte: ne dépend pas d'eux. Vécu le 02-12 sur cluster-sante (tableau.py lit docs/plan/taches.yaml de
// maritime, test_tableau.sh en fabrique un) et canopy-map-ui (RELEASE_NOTES.md cite docs/plans, un test vérifie que docs/plans/ n'existe pas).

const YAML = 'orchestrate:\n  test: npm test\n';
const PLAN = 'version: 1\nproject: demo\nprefix: L\nlots: []\n';

function put(dir: string, f: string, t: string) {
  mkdirSync(dirname(join(dir, f)), { recursive: true });
  writeFileSync(join(dir, f), t);
}

function depot(plan: string, files: Record<string, string>): string {
  const repo = gitRepo();
  put(repo, plan, PLAN);
  put(repo, 'cadence.yaml', YAML);
  for (const [f, t] of Object.entries(files)) put(repo, f, t);
  return repo;
}

const migrate = async (repo: string, ...args: string[]) => {
  const out: string[] = [], err: string[] = [];
  const code = await run(['migrate', ...args], { cwd: repo, env: {}, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date() });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

const read = (repo: string, f: string) => readFileSync(join(repo, f), 'utf8');

const CLUSTER_SANTE = {
  'tableau.py': "PLAN = Path.home() / 'maritime' / 'docs/plan/taches.yaml'\nlots = yaml.safe_load(open(PLAN))\n",
  'tests/test_tableau.sh': '#!/bin/sh\nmkdir -p "$T/maritime/docs/plan"\nprintf "lots: []\\n" > "$T/maritime/docs/plan/taches.yaml"\n',
};

describe('cadence migrate, plan déjà à .cadence/raf.yaml (L997)', () => {
  it('cluster-sante : les mentions de docs/plan d\'un autre dépôt ne bloquent pas, la clé est renommée sans migrate.keep', async () => {
    const repo = depot('.cadence/raf.yaml', CLUSTER_SANTE);
    const r = await migrate(repo);
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    expect(read(repo, 'cadence.yaml')).toBe('porte:\n  test: npm test\n');
    expect(r.out).toContain('cadence.yaml : orchestrate: renommée porte:');
    expect(r.out).toContain('plan : déjà à .cadence/raf.yaml');
    // nommées, laissées telles quelles
    expect(r.out).toContain("laissés tels quels (le plan est déjà à .cadence/raf.yaml, rien n'est déplacé) : 3 mention(s) de docs/plan");
    expect(r.out).toContain('tableau.py:1');
    expect(r.out).toContain('tests/test_tableau.sh:2');
    expect(r.out).toContain('tests/test_tableau.sh:3');
    expect(read(repo, 'tableau.py')).toBe(CLUSTER_SANTE['tableau.py']);
    expect(read(repo, 'tests/test_tableau.sh')).toBe(CLUSTER_SANTE['tests/test_tableau.sh']);
  });

  it('--dry-run sort en 0 et décrit la même chose sans rien toucher', async () => {
    const repo = depot('.cadence/raf.yaml', CLUSTER_SANTE);
    const r = await migrate(repo, '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out).toContain('tableau.py:1');
    expect(read(repo, 'cadence.yaml')).toBe(YAML);
  });

  it('les lecteurs exacts de docs/plan/raf.yaml restent réécrits à côté des mentions laissées', async () => {
    const repo = depot('.cadence/raf.yaml', { ...CLUSTER_SANTE, 'scripts/plan.sh': 'cat docs/plan/raf.yaml\n' });
    const r = await migrate(repo);
    expect(r.code).toBe(0);
    expect(read(repo, 'scripts/plan.sh')).toBe('cat .cadence/raf.yaml\n');
    expect(r.out).toContain('tableau.py:1');
  });

  it('le plan encore à docs/plan/raf.yaml : un lecteur non traité refuse toujours, rien n\'est modifié', async () => {
    const repo = depot('docs/plan/raf.yaml', CLUSTER_SANTE);
    const r = await migrate(repo);
    expect(r.code).toBe(2);
    expect(r.err).toContain('lecteur(s) non traité(s)');
    expect(r.err).toContain('tableau.py:1');
    expect(existsSync(join(repo, 'docs/plan/raf.yaml'))).toBe(true);
    expect(read(repo, 'cadence.yaml')).toBe(YAML);
  });

  it('canopy-map-ui : docs/plans (un autre dossier) n\'est pas un lecteur du plan, même quand le plan est déplacé', async () => {
    const files = {
      'RELEASE_NOTES.md': 'Les plans de conception sont sous docs/plans/ et docs/planning.md.\n',
      'src/app/repo-format.spec.ts': "it('pas de docs/plans', () => {\n  expect(existsSync(join(root, 'docs/plans'))).toBe(false);\n});\n",
    };
    const legacy = depot('docs/plan/raf.yaml', files);
    const r = await migrate(legacy);
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    expect(existsSync(join(legacy, '.cadence/raf.yaml'))).toBe(true);
    expect(read(legacy, 'RELEASE_NOTES.md')).toBe(files['RELEASE_NOTES.md']);
    expect(r.out).not.toContain('laissés tels quels');
    const moved = depot('.cadence/raf.yaml', files);
    const m = await migrate(moved);
    expect(m.code).toBe(0);
    expect(m.out).not.toContain('laissés tels quels');
  });

  it('docs/plan/ (le dossier, avec sa barre) et docs/plan en fin de phrase restent des lecteurs non traités', async () => {
    const repo = depot('docs/plan/raf.yaml', { 'a.md': 'voir docs/plan/\n', 'b.md': 'tout est dans docs/plan.\n' });
    const r = await migrate(repo);
    expect(r.code).toBe(2);
    expect(r.err).toContain('a.md:1');
    expect(r.err).toContain('b.md:1');
  });
});
