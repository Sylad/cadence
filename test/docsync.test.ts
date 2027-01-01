import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { run } from '../src/cli.js';
import { readDocsConfig } from '../src/docsync/docs-config.js';
import { docSyncMatcher } from '../src/docsync/docsync.js';

import { commit, gitRepo, tempDir } from './helpers.js';

async function cad(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-10-09' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-10-09T18:30:00') });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
const write = (dir: string, file: string, text = 'x') => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
/** Un commit réel : les fichiers écrits, indexés par chemin explicite, sujet donné. */
function work(dir: string, subject: string, files: string[], date = '2026-10-09T10:00:00') {
  for (const f of files) write(dir, f, `${subject}\n${Math.random()}`);
  git(dir, 'add', '--', ...files);
  commit(dir, subject, date);
}

const CONFIG = `docs:
  sync:
    - paths: [src/**, bin/*.js]
      docs: [README.md, docs/usage.md]
    - paths: [templates/]
      docs: [CLAUDE.md]
`;

/** Un dépôt avec un lot L1 en cours et la règle docs.sync déclarée. */
async function repo(config = CONFIG) {
  const dir = gitRepo();
  await cad(dir, 'init', '--project', 'demo', '--no-hook');
  await cad(dir, 'add', 'Un lot');
  await cad(dir, 'start', 'L1');
  write(dir, 'cadence.yaml', config);
  git(dir, 'add', '--', '.cadence', 'cadence.yaml');
  commit(dir, 'chore(L1): départ', '2026-10-09T08:00:00');
  return dir;
}

describe('docs.sync : lecture de la clé', () => {
  const read = (text: string) => {
    const f = join(tempDir(), 'cadence.yaml');
    writeFileSync(f, text);
    return readDocsConfig(f);
  };

  it('lit les paires chemins → documents, et la date since', () => {
    expect(read(CONFIG).sync).toEqual([
      { paths: ['src/**', 'bin/*.js'], docs: ['README.md', 'docs/usage.md'] },
      { paths: ['templates/'], docs: ['CLAUDE.md'] },
    ]);
    expect(read(`docs:\n  since: 2026-10-01\n  sync: [{ paths: src/**, docs: README.md }]\n`)).toEqual({ since: '2026-10-01', sync: [{ paths: ['src/**'], docs: ['README.md'] }] });
  });

  it('absente : aucune règle ; fichier absent : aucune règle', () => {
    expect(read('qa: {}\n')).toEqual({ sync: [] });
    expect(readDocsConfig(join(tempDir(), 'rien.yaml'))).toEqual({ sync: [] });
  });

  it('refuse une forme fausse, en nommant la clé', () => {
    expect(() => read('docs: 3\n')).toThrow(/docs doit être un objet/);
    expect(() => read('docs: { autre: 1 }\n')).toThrow(/docs\.autre inconnu/);
    expect(() => read('docs: { sync: 3 }\n')).toThrow(/docs\.sync doit être une liste/);
    expect(() => read('docs: { sync: [{ paths: [a] }] }\n')).toThrow(/docs\.sync\[0\]\.docs/);
    expect(() => read('docs: { sync: [{ docs: [a] }] }\n')).toThrow(/docs\.sync\[0\]\.paths/);
    expect(() => read('docs: { sync: [{ paths: [a], docs: [b], x: 1 }] }\n')).toThrow(/docs\.sync\[0\]\.x inconnu/);
    expect(() => read('docs: { sync: [{ paths: [""], docs: [b] }] }\n')).toThrow(/docs\.sync\[0\]\.paths/);
    expect(() => read('docs: { since: hier }\n')).toThrow(/docs\.since/);
  });

  it('docs.release (L1364) : document et sources en motif ou en liste ; absente, la clé n\'est pas rendue', () => {
    expect(read('docs:\n  release:\n    - doc: docs/fonctionnement-lot-*.svg\n      from: [v2/src/run/**, "!**/*.test.ts"]\n').release)
      .toEqual([{ doc: ['docs/fonctionnement-lot-*.svg'], from: ['v2/src/run/**', '!**/*.test.ts'] }]);
    expect(read(CONFIG)).not.toHaveProperty('release');
  });

  it.each([
    ['release:', /docs\.release doit être une liste non vide/],
    ['release: []', /docs\.release doit être une liste non vide/],
    ['release: [README.md]', /docs\.release\[0\] doit être un objet/],
    ['release: [{ doc: a, from: b, form: c }]', /docs\.release\[0\]\.form inconnu/],
    ['release: [{ doc: a }]', /docs\.release\[0\]\.from : au moins un chemin/],
    ['release: [{ doc: a, from: "!b" }]', /docs\.release\[0\]\.from : au moins un chemin/],
    ['release: [{ doc: " ", from: b }]', /docs\.release\[0\]\.doc : au moins un chemin/],
  ])('docs.release mal écrite est refusée : %s', (cle, attendu) => {
    expect(() => read(`docs:\n  ${cle}\n`)).toThrow(attendu);
  });
});

describe('docs.sync : motifs de chemins', () => {
  const m = (p: string, f: string) => docSyncMatcher(p)(f);
  it('* reste dans un dossier, ** le traverse, / final prend tout le dossier, chemin exact sinon', () => {
    expect(m('src/**', 'src/a/b.ts')).toBe(true);
    expect(m('src/*.ts', 'src/a/b.ts')).toBe(false);
    expect(m('src/*.ts', 'src/b.ts')).toBe(true);
    expect(m('templates/', 'templates/orchestrate/x.md')).toBe(true);
    expect(m('templates/', 'templatesX/x.md')).toBe(false);
    expect(m('README.md', 'README.md')).toBe(true);
    expect(m('README.md', 'docs/README.md')).toBe(false);
    expect(m('a.b', 'aXb')).toBe(false); // le point n'est pas un joker
  });
});

describe('docs.sync : exclusions', () => {
  it('un motif « !… » écarte les fichiers qu\'il désigne (tests), sans rien déclencher seul', async () => {
    const dir = await repo(`docs:\n  sync:\n    - paths: [src/**, '!**/*.test.ts']\n      docs: [README.md]\n`);
    work(dir, 'feat(L1): test seul', ['src/a.test.ts', 'src/deep/b.test.ts']);
    expect((await cad(dir, 'check')).out).not.toContain('documentation en retard');
    work(dir, 'feat(L1): code', ['src/a.ts']);
    const { out } = await cad(dir, 'check');
    expect(out).toContain('src/a.ts sans toucher README.md');
    expect(out).not.toContain('a.test.ts');
  });
});

describe('raf check : docs.sync', () => {
  it('signale un lot dont les commits touchent les chemins sans toucher le document, avec la liste calculée', async () => {
    const dir = await repo();
    work(dir, 'feat(L1): code', ['src/a.ts', 'src/b.ts']);
    const { code, out } = await cad(dir, 'check');
    expect(code).toBe(1);
    expect(out).toMatch(/✗ L1 : documentation en retard — src\/a\.ts, src\/b\.ts sans toucher README\.md ou docs\/usage\.md \(docs\.sync\)/);
  });

  it('un document touché par un commit du lot, même plus tard ou à part, lève le constat', async () => {
    const dir = await repo();
    work(dir, 'feat(L1): code', ['src/a.ts']);
    work(dir, 'docs(L1): readme', ['README.md']);
    const { code, out } = await cad(dir, 'check');
    expect(out).not.toContain('documentation en retard');
    expect(code).toBe(0);
  });

  it('une règle par paire : le document de l\'une ne couvre pas l\'autre', async () => {
    const dir = await repo();
    work(dir, 'feat(L1): code', ['src/a.ts', 'templates/x.md', 'README.md']);
    const { out } = await cad(dir, 'check');
    expect(out).toContain('templates/x.md sans toucher CLAUDE.md');
    expect(out).not.toContain('sans toucher README.md');
  });

  it('un commit sans les chemins ne déclenche rien ; sans clé docs.sync, rien non plus', async () => {
    const dir = await repo();
    work(dir, 'feat(L1): autre', ['scripts/x.sh']);
    expect((await cad(dir, 'check')).out).not.toContain('documentation en retard');
    const nu = await repo('qa: {}\n');
    work(nu, 'feat(L1): code', ['src/a.ts']);
    expect((await cad(nu, 'check')).out).not.toContain('documentation en retard');
  });

  it('le « What\'s new » écrit dans le commit de version ne compte pas comme documentation', async () => {
    const dir = await repo();
    work(dir, 'chore: readme', ['README.md']);
    write(dir, 'README.md', "# x\n\n## What's new\n\n- 1.0\n\n## Usage\n\nu\n");
    git(dir, 'add', '--', 'README.md');
    commit(dir, 'chore: readme neuf', '2026-10-09T09:00:00');
    work(dir, 'feat(L1): code', ['src/a.ts']);
    write(dir, 'README.md', "# x\n\n## What's new\n\n- 1.1\n\n## Usage\n\nu\n");
    write(dir, 'CHANGELOG.md', '## 1.1\n');
    git(dir, 'add', '--', 'README.md', 'CHANGELOG.md');
    commit(dir, 'chore(L1): version 1.1', '2026-10-09T11:00:00');
    const { out } = await cad(dir, 'check');
    expect(out).toContain('L1 : documentation en retard');
  });

  it('un lot terminé n\'est audité que depuis docs.since', async () => {
    const dir = await repo(`${CONFIG}  since: 2026-10-10\n`);
    work(dir, 'feat(L1): code', ['src/a.ts']);
    await cad(dir, 'done', 'L1');
    expect((await cad(dir, 'check')).out).not.toContain('documentation en retard');
    const avant = await repo(`${CONFIG}  since: 2026-10-01\n`);
    work(avant, 'feat(L1): code', ['src/a.ts']);
    await cad(avant, 'done', 'L1');
    expect((await cad(avant, 'check')).out).toContain('L1 : documentation en retard');
  });

  it('un lot terminé le jour même de docs.since est audité', async () => {
    const dir = await repo(`${CONFIG}  since: 2026-10-09\n`);
    work(dir, 'feat(L1): code', ['src/a.ts']);
    await cad(dir, 'done', 'L1');
    expect((await cad(dir, 'check')).out).toContain('L1 : documentation en retard');
  });
});

describe('cadence lead tour : docs.sync', () => {
  it('affiche le lot en retard de documentation dans la dérive du projet', async () => {
    const root = tempDir();
    const dir = join(root, 'alpha');
    mkdirSync(dir);
    for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@e.x'], ['config', 'user.name', 'T'], ['config', 'commit.gpgsign', 'false']]) git(dir, ...a);
    await cad(dir, 'init', '--project', 'alpha', '--no-hook');
    await cad(dir, 'add', 'Un lot');
    await cad(dir, 'start', 'L1');
    write(dir, 'cadence.yaml', CONFIG);
    git(dir, 'add', '--', '.cadence', 'cadence.yaml');
    commit(dir, 'chore(L1): départ', '2026-10-09T08:00:00');
    work(dir, 'feat(L1): code', ['src/a.ts']);
    const { out } = await cad(root, 'lead', 'tour');
    expect(out).toContain('documentation en retard');
    expect(out).toMatch(/dérive 1 \(✗ L1 : documentation en retard/);
  });
});

describe('docs.sync : un lot de refactor ne demande pas de documentation (L537)', () => {
  it('R1 — des commits « refactor(L1): … » seuls ne rendent pas la documentation en retard', async () => {
    const dir = await repo();
    work(dir, 'refactor(L1): découpe interne', ['src/a.ts', 'src/b.ts']);
    const { code, out } = await cad(dir, 'check');
    expect(out).not.toContain('documentation en retard');
    expect(code).toBe(0);
  });

  it('R2 — un commit feat/fix du même lot garde l\'écart, sans lister les fichiers du refactor', async () => {
    const dir = await repo();
    work(dir, 'refactor(L1): découpe interne', ['src/a.ts']);
    work(dir, 'fix(L1): comportement', ['src/b.ts']);
    const { out } = await cad(dir, 'check');
    expect(out).toContain('src/b.ts sans toucher README.md');
    expect(out).not.toContain('src/a.ts');
  });

  it('R3 — « refactor! » (rupture) et un sujet qui ne commence pas par refactor restent des commits de comportement', async () => {
    const dir = await repo();
    work(dir, 'refactor(L1)!: rupture de la sortie', ['src/a.ts']);
    expect((await cad(dir, 'check')).out).toContain('documentation en retard');
    const nu = await repo();
    work(nu, 'feat(L1): refactor de la commande', ['src/a.ts']);
    expect((await cad(nu, 'check')).out).toContain('documentation en retard');
  });

  it('R4 — le sujet est lu : portée facultative, portée composée ; majuscule et « ! » restent des changements', async () => {
    for (const [subject, gap] of [['refactor: x', false], ['refactor(L1/t2): x', false], ['refactor(L1)!: x', true], ['Refactor(L1): x', true], ['feat(L1): x', true]] as const) {
      const dir = await repo();
      work(dir, subject, ['src/a.ts']);
      expect((await cad(dir, 'check')).out.includes('documentation en retard'), subject).toBe(gap);
    }
  });

  it('R5 — un document écrit dans un commit refactor compte pour le feat du même lot', async () => {
    const dir = await repo();
    work(dir, 'feat(L1): comportement', ['src/a.ts']);
    work(dir, 'refactor(L1): réécrit la doc', ['README.md']);
    expect((await cad(dir, 'check')).out).not.toContain('documentation en retard');
  });

  it('R6 — un refactor dont le corps porte « BREAKING CHANGE: » reste un changement', async () => {
    const dir = await repo();
    work(dir, 'refactor(L1): renomme la sortie\n\nBREAKING CHANGE: la sortie change', ['src/a.ts']);
    expect((await cad(dir, 'check')).out).toContain('documentation en retard');
    const pied = await repo();
    work(pied, 'refactor(L1): x\n\ntexte\nBREAKING-CHANGE: y', ['src/a.ts']);
    expect((await cad(pied, 'check')).out).toContain('documentation en retard');
    const cite = await repo();
    work(cite, 'refactor(L1): x\n\nun BREAKING CHANGE: cité en ligne', ['src/a.ts']);
    expect((await cad(cite, 'check')).out).not.toContain('documentation en retard');
  });
});

describe('docs.sync : un refactor suivi de corrections inertes ne demande pas de documentation (L542)', () => {
  /** Un commit qui écrit `text` dans `file`, sujet donné. */
  function commitText(dir: string, subject: string, file: string, text: string) {
    write(dir, file, text);
    git(dir, 'add', '--', file);
    commit(dir, subject, '2026-10-09T10:00:00');
  }
  const BASE = "import { a } from './a.js';\nexport function f() {\n  return 1;\n}\n";
  const DOCUMENTED = "/**\n * Retourne un.\n */\nexport function f() {\n  return 1;\n}\n";

  it('R7 — refactor puis fix(imports), fix(commentaire) et fix(test) : pas de retard', async () => {
    const dir = await repo();
    commitText(dir, 'refactor(L1): découpe', 'src/b.ts', BASE);
    commitText(dir, 'fix(L1): import corrigé', 'src/b.ts', BASE.replace("'./a.js'", "'./c.js'"));
    commitText(dir, 'fix(L1): commentaire', 'src/b.ts', `// la fonction\n${BASE.replace("'./a.js'", "'./c.js'")}`);
    commitText(dir, 'fix(L1): test', 'src/b.test.ts', 'it("x", () => {});\n');
    const { code, out } = await cad(dir, 'check');
    expect(out).not.toContain('documentation en retard');
    expect(code).toBe(0);
  });

  it('R7b — un fix(test) sur un test Go, Python ou rangé sous spec/ est inerte aussi : la règle des fichiers de test est celle de cadence migrate (L1004)', async () => {
    for (const file of ['src/pkg/conf_test.go', 'src/tests/test_conf.py', 'src/spec/helpers.ts']) {
      const dir = await repo();
      commitText(dir, 'refactor(L1): découpe', 'src/b.ts', BASE);
      commitText(dir, 'fix(L1): test', file, 'export const k = 2;\n');
      expect((await cad(dir, 'check')).out, file).not.toContain('documentation en retard');
    }
  });

  it('R8 — un fix qui change une ligne de code après le refactor garde l\'écart, sans les fichiers inertes', async () => {
    const dir = await repo();
    commitText(dir, 'refactor(L1): découpe', 'src/b.ts', BASE);
    commitText(dir, 'refactor(L1): déplace', 'src/c.ts', BASE);
    commitText(dir, 'fix(L1): import', 'src/c.ts', BASE.replace("'./a.js'", "'./d.js'"));
    commitText(dir, 'fix(L1): sortie', 'src/b.ts', BASE.replace('return 1', 'return 2'));
    const { out } = await cad(dir, 'check');
    expect(out).toContain('src/b.ts sans toucher README.md');
    expect(out).not.toContain('src/c.ts');
  });

  it('R9 — sans refactor dans le lot, un fix d\'import seul reste un changement', async () => {
    const dir = await repo();
    commitText(dir, 'fix(L1): import', 'src/b.ts', BASE);
    expect((await cad(dir, 'check')).out).toContain('documentation en retard');
  });

  it('R10 — un feat, ou un fix portant BREAKING CHANGE, après le refactor reste un changement', async () => {
    const feat = await repo();
    work(feat, 'refactor(L1): découpe', ['src/a.ts']);
    commitText(feat, 'feat(L1): import', 'src/b.ts', BASE);
    expect((await cad(feat, 'check')).out).toContain('documentation en retard');
    const cassant = await repo();
    commitText(cassant, 'refactor(L1): découpe', 'src/b.ts', BASE);
    commitText(cassant, 'fix(L1): commentaire\n\nBREAKING CHANGE: sortie', 'src/b.ts', `// x\n${BASE}`);
    expect((await cad(cassant, 'check')).out).toContain('documentation en retard');
  });

  it('R11 — une ligne de code mêlée à des imports dans un même fix compte', async () => {
    const dir = await repo();
    commitText(dir, 'refactor(L1): découpe', 'src/b.ts', BASE);
    commitText(dir, 'fix(L1): imports', 'src/b.ts', `${BASE.replace("'./a.js'", "'./c.js'")}export const k = 2;\n`);
    expect((await cad(dir, 'check')).out).toContain('src/b.ts');
  });

  it('R12 — un fix qui ne retouche que des lignes « * … » de JSDoc après le refactor est inerte (L489, L490)', async () => {
    const dir = await repo();
    commitText(dir, 'refactor(L1): découpe', 'src/b.ts', DOCUMENTED);
    commitText(dir, 'fix(L1): commentaire JSDoc', 'src/b.ts', DOCUMENTED.replace('Retourne un.', 'Retourne un, toujours.'));
    expect((await cad(dir, 'check')).out).not.toContain('documentation en retard');
  });

  it('R13 — une ligne « * … » qui est une multiplication (se termine par « ; ») reste du code', async () => {
    const dir = await repo();
    const produit = 'export const k =\n  2\n  * 3;\n';
    commitText(dir, 'refactor(L1): découpe', 'src/b.ts', 'export const k =\n  2\n  * 2;\n');
    commitText(dir, 'fix(L1): produit', 'src/b.ts', produit);
    expect((await cad(dir, 'check')).out).toContain('src/b.ts');
  });

  it('R14 — un fix inerte écrit AVANT le refactor reste un changement', async () => {
    const dir = await repo();
    commitText(dir, 'fix(L1): import', 'src/b.ts', BASE);
    commitText(dir, 'refactor(L1): découpe', 'src/c.ts', BASE);
    expect((await cad(dir, 'check')).out).toContain('src/b.ts');
  });

  it('R15 — un fix qui seulement retire ou ajoute « export » devant une déclaration est inerte (L490)', async () => {
    const dir = await repo();
    commitText(dir, 'refactor(L1): découpe', 'src/b.ts', 'export async function refusal() {\n  return 1;\n}\n');
    commitText(dir, 'fix(L1): refusal interne', 'src/b.ts', 'async function refusal() {\n  return 1;\n}\n');
    expect((await cad(dir, 'check')).out).not.toContain('documentation en retard');
  });

  it('R16 — un fix qui exporte une nouvelle déclaration (sans version non exportée retirée) reste un changement', async () => {
    const dir = await repo();
    commitText(dir, 'refactor(L1): découpe', 'src/b.ts', 'function refusal() {\n  return 1;\n}\n');
    commitText(dir, 'fix(L1): export ajouté', 'src/b.ts', 'function refusal() {\n  return 1;\n}\nexport function autre() {\n  return 2;\n}\n');
    expect((await cad(dir, 'check')).out).toContain('src/b.ts');
  });
});
