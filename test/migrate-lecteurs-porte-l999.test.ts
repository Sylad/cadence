import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { porteReaders } from '../src/migrate/migrate-lecteurs-porte.js';
import { isTestFile } from '../src/test-files.js';
import { gitRepo } from './helpers.js';

// L999 : cadence migrate nomme (chemin:ligne) les tests du projet qui lisent la clé orchestrate de cadence.yaml, qui rougiraient après le renommage
// (blue-fleet, le 02-12 : frontend/src/deliver.test.ts) ; il migre quand même, sauf --strict qui refuse sans rien modifier.

const YAML = 'orchestrate:\n  test: npm test\n';

/** Un dépôt jetable au plan déjà déplacé, son cadence.yaml sous orchestrate: et `files`. */
function depot(files: Record<string, string>): string {
  const repo = gitRepo();
  const put = (f: string, t: string) => {
    mkdirSync(dirname(join(repo, f)), { recursive: true });
    writeFileSync(join(repo, f), t);
  };
  put('.cadence/raf.yaml', 'version: 1\nproject: demo\nprefix: L\nlots: []\n');
  put('cadence.yaml', YAML);
  for (const [f, t] of Object.entries(files)) put(f, t);
  return repo;
}

const migrate = async (repo: string, ...args: string[]) => {
  const out: string[] = [], err: string[] = [];
  const code = await run(['migrate', ...args], { cwd: repo, env: {}, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date() });
  return { code, out, err: err.join('\n') };
};

const LECTEUR = {
  'frontend/src/deliver.test.ts': "import { parse } from 'yaml';\nconst config = parse(readFileSync('../cadence.yaml', 'utf8'));\nexpect(config.orchestrate.test).toBe('npm test');\n",
};

describe('cadence migrate : les tests qui lisent la clé orchestrate (L999)', () => {
  it('un test qui lit orchestrate est nommé chemin:ligne sur stderr, et la clé est migrée quand même', async () => {
    const repo = depot(LECTEUR);
    const r = await migrate(repo);
    expect(r.code).toBe(0);
    expect(r.err).toContain('1 fichier(s) de test lisent la clé orchestrate de cadence.yaml');
    expect(r.err).toContain('faites-leur lire porte');
    expect(r.err).toContain('  frontend/src/deliver.test.ts:3  expect(config.orchestrate.test).toBe(\'npm test\');');
    expect(r.out).toContain('cadence.yaml : orchestrate: renommée porte:');
    expect(readFileSync(join(repo, 'cadence.yaml'), 'utf8')).toBe('porte:\n  test: npm test\n');
  });

  it('sans lecteur : aucun avertissement ; un fichier hors des tests ou un mot plus long (orchestrated) ne compte pas', async () => {
    const repo = depot({ 'src/app.ts': 'const k = cfg.orchestrate;\n', 'test/a.test.ts': '// orchestrated by the lead\nexpect(cfg.porte.test).toBe(1);\n' });
    const r = await migrate(repo);
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    expect(readFileSync(join(repo, 'cadence.yaml'), 'utf8')).toBe('porte:\n  test: npm test\n');
  });

  it('--strict refuse, rien n\'est modifié, et nomme les lecteurs ; sans lecteur, --strict migre', async () => {
    const repo = depot({ ...LECTEUR, 'tests/test_conf.py': "assert conf['orchestrate']['test']\n" });
    const r = await migrate(repo, '--strict');
    expect(r.code).toBe(2);
    expect(r.err).toContain('migration refusée (--strict), aucun fichier modifié : 2 fichier(s) de test');
    expect(r.err).toContain('frontend/src/deliver.test.ts:3');
    expect(r.err).toContain("tests/test_conf.py:1  assert conf['orchestrate']['test']");
    expect(r.out).toEqual([]);
    expect(readFileSync(join(repo, 'cadence.yaml'), 'utf8')).toBe(YAML);
    const libre = depot({});
    expect((await migrate(libre, '--strict')).code).toBe(0);
    expect(readFileSync(join(libre, 'cadence.yaml'), 'utf8')).toBe('porte:\n  test: npm test\n');
  });

  it('--dry-run nomme aussi les lecteurs, sans rien toucher ; une clé déjà renommée ne cherche plus de lecteur', async () => {
    const repo = depot(LECTEUR);
    const r = await migrate(repo, '--dry-run');
    expect(r.code).toBe(0);
    expect(r.err).toContain('frontend/src/deliver.test.ts:3');
    expect(readFileSync(join(repo, 'cadence.yaml'), 'utf8')).toBe(YAML);
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: npm test\n');
    expect((await migrate(repo)).err).toBe('');
  });

  it('--strict ne compte pas une ligne de commentaire entière : //, #, <!--, /* … */, JSDoc et bloc sur plusieurs lignes (L1004)', async () => {
    const commentaires = {
      'test/a.test.ts': [
        "// orchestrate: est l'ancien nom de porte:",
        '/* orchestrate */',
        '/**',
        ' * lisait orchestrate avant 3.0.0',
        ' */',
        '/*',
        '   config.orchestrate.test, plus lu',
        '*/',
        "expect(config.porte.test).toBe('npm test');",
      ].join('\n'),
      'tests/test_conf.py': "# conf['orchestrate'] n'existe plus\nassert conf['porte']['test']\n",
      'test/vue.spec.js': '<!-- orchestrate -->\n',
    };
    const repo = depot(commentaires);
    const r = await migrate(repo, '--strict');
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    expect(readFileSync(join(repo, 'cadence.yaml'), 'utf8')).toBe('porte:\n  test: npm test\n');
  });

  it('après un commentaire, le code qui lit orchestrate reste nommé, à son numéro de ligne ; un commentaire en fin de ligne ne la retire pas (L1004)', () => {
    const repo = depot({
      'test/a.test.ts': "/*\n orchestrate\n*/\nconst t = cfg.orchestrate.test;\n// orchestrate\nconst b = cfg.orchestrate.build; // ancien nom\n",
    });
    expect(porteReaders(repo, ['test/a.test.ts']).map((r) => `${r.line} ${r.text}`)).toEqual([
      '4 const t = cfg.orchestrate.test;',
      '6 const b = cfg.orchestrate.build; // ancien nom',
    ]);
  });

  it('ce qui est un fichier de test', () => {
    for (const f of ['frontend/src/deliver.test.ts', 'a.spec.js', 'x.test.mjs', 'tests/test_conf.py', 'pkg/conf_test.go', 'test/helpers.ts', 'src/__tests__/x.ts']) expect(isTestFile(f), f).toBe(true);
    for (const f of ['src/deliver/deliver.ts', 'cadence.yaml', 'docs/testing.md', 'contest/x.ts']) expect(isTestFile(f), f).toBe(false);
  });
});
