import { describe, expect, it } from 'vitest';
import { chmodSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tempDir } from './helpers.js';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const workflow = readFileSync(join(root, '.github/workflows/publish.yml'), 'utf8');

describe('publish.yml', () => {
  it('épingle npm sur la majeure 11 (≥ 11.5.1 pour la publication de confiance)', () => {
    expect(workflow).toContain('npm install -g npm@^11.5.1');
    expect(workflow).not.toContain('npm@latest');
  });

  it('utilise actions/checkout et actions/setup-node en v5 (Node 20 déprécié sur les actions v4)', () => {
    expect(workflow).toContain('uses: actions/checkout@v5');
    expect(workflow).toContain('uses: actions/setup-node@v5');
    expect(workflow).not.toMatch(/actions\/(checkout|setup-node)@v4/);
  });

  it('récupère tout l\'historique, comme tests.yml (L336 : changelog.test.ts cherche les commits des lots sous le dernier tag)', () => {
    const tests = readFileSync(join(root, '.github/workflows/tests.yml'), 'utf8');
    for (const text of [workflow, tests]) expect(text).toMatch(/uses: actions\/checkout@v5\n[ \t]+with:\n(?:[ \t]+.*\n)*?[ \t]+fetch-depth: 0\n/);
  });

  it('contrôle le tag contre package.json et les deux fichiers du plugin', () => {
    for (const file of ['package.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json']) {
      expect(workflow).toContain(file);
    }
  });
});

describe('outils système des tests (L261)', () => {
  const tests = readFileSync(join(root, '.github/workflows/tests.yml'), 'utf8');

  it.each([['publish.yml', workflow], ['tests.yml', tests]])('%s installe poppler-utils après un apt-get update, avant npm ci', (_n, text) => {
    const install = text.indexOf('apt-get install -y poppler-utils');
    expect(install).toBeGreaterThan(-1);
    const update = text.indexOf('apt-get update');
    expect(update).toBeGreaterThan(-1);
    expect(update).toBeLessThan(install);
    expect(install).toBeLessThan(text.indexOf('- run: npm ci'));
  });
});

describe('étape de contrôle du tag', () => {
  const files = ['package.json', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json'];
  const read = (f: string) => JSON.parse(readFileSync(join(root, f), 'utf8'));
  const version: string = read('package.json').version;
  const step = workflow.match(/- name: Le tag correspond[^\n]*\n\s+run: \|\n((?:\s{10}.*\n|\n)+)/)?.[1];

  // Exécute le script de l'étape tel quel, dans une copie des trois fichiers de version.
  const runStep = (tag: string, edit?: (dir: string) => void) => {
    const dir = tempDir();
    try {
      mkdirSync(join(dir, '.claude-plugin'));
      for (const f of files) cpSync(join(root, f), join(dir, f));
      edit?.(dir);
      return spawnSync('bash', ['-e', '-c', step!], { cwd: dir, env: { ...process.env, GITHUB_REF_NAME: tag }, encoding: 'utf8' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('trouve le script de l\'étape', () => {
    expect(step).toBeTruthy();
  });

  it('passe quand le tag est la version des trois fichiers', () => {
    expect(runStep(`v${version}`).status).toBe(0);
  });

  it('échoue sur un tag faux', () => {
    const r = runStep('v99.99.99');
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('tag v99.99.99 ≠ version de package.json');
  });

  it.each(files.slice(1))('échoue quand %s est resté sur une autre version', (file) => {
    const r = runStep(`v${version}`, (dir) => {
      const json = JSON.parse(readFileSync(join(dir, file), 'utf8'));
      if (json.plugins) json.plugins[0].version = '0.0.0';
      else json.version = '0.0.0';
      writeFileSync(join(dir, file), JSON.stringify(json));
    });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain(`≠ version de ${file}`);
  });
});

describe('versions du plugin', () => {
  it('plugin.json et marketplace.json suivent package.json', () => {
    const read = (f: string) => JSON.parse(readFileSync(join(root, f), 'utf8'));
    const version = read('package.json').version;
    expect(read('.claude-plugin/plugin.json').version).toBe(version);
    expect(read('.claude-plugin/marketplace.json').plugins[0].version).toBe(version);
  });
});

describe('notes de version', () => {
  const step = workflow.match(/- name: Le CHANGELOG a une section pour le tag\n\s+run: \|\n((?:\s{10}.*\n|\n)+)/)?.[1];
  const changelog = '# Changelog\n\n## [1.2.0] - 2026-01-02\n\n### Added\n- thing (L1)\n\n## [1.1.0] - 2026-01-01\n\n- older\n';

  // Exécute le script de l'étape tel quel, dans un dossier avec un CHANGELOG donné.
  const runNotes = (tag: string, text: string) => {
    const dir = tempDir();
    try {
      writeFileSync(join(dir, 'CHANGELOG.md'), text);
      const r = spawnSync('bash', ['-e', '-c', step!], { cwd: dir, env: { ...process.env, GITHUB_REF_NAME: tag, RUNNER_TEMP: dir }, encoding: 'utf8' });
      let notes: string | undefined;
      try { notes = readFileSync(join(dir, 'release-notes.md'), 'utf8'); } catch { /* aucune note écrite */ }
      return { ...r, notes };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('trouve le script de l\'étape', () => {
    expect(step).toBeTruthy();
  });

  it('écrit la section du tag, rien des autres', () => {
    const r = runNotes('v1.2.0', changelog);
    expect(r.status).toBe(0);
    expect(r.notes).toContain('thing (L1)');
    expect(r.notes).not.toContain('older');
    expect(r.notes).not.toContain('## [');
  });

  it('prend aussi la dernière section du fichier', () => {
    expect(runNotes('v1.1.0', changelog).notes).toContain('older');
  });

  it('refuse un tag sans section', () => {
    const r = runNotes('v1.3.0', changelog);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('CHANGELOG.md');
  });

  it('refuse une section vide', () => {
    expect(runNotes('v1.2.0', '## [1.2.0] - 2026-01-02\n\n## [1.1.0]\n- x\n').status).toBe(1);
  });

  it('ne prend pas 1.2.0 pour un préfixe de 1.2.01 ou 11.2.0', () => {
    expect(runNotes('v1.2.0', '## [11.2.0]\n- x\n').status).toBe(1);
    expect(runNotes('v1.2.0', '## [1.2.01]\n- x\n').status).toBe(1);
  });

  it('crée la release GitHub avec ces notes, après la publication', () => {
    expect(workflow).toMatch(/contents: write/);
    const publish = workflow.indexOf('npm publish');
    const release = workflow.indexOf('gh release create');
    expect(release).toBeGreaterThan(publish);
    expect(workflow).toContain('--notes-file');
  });

  it('ne laisse pas le jeton en écriture dans .git/config', () => {
    expect(workflow).toMatch(/actions\/checkout@v5\n\s+with:\n\s+persist-credentials: false/);
  });

  it('contrôle le CHANGELOG avant toute publication', () => {
    expect(workflow.indexOf('Le CHANGELOG a une section')).toBeLessThan(workflow.indexOf('npm publish'));
  });
});

describe('doublon de run pour un même tag (L64)', () => {
  const step = workflow.match(/- name: La version est-elle déjà au registre\n\s+id: registry\n\s+run: \|\n((?:\s{10}.*\n|\n)+)/)?.[1];

  // Exécute le script de l'étape avec un faux `npm view` : sortie et code donnés.
  const runRegistry = (npmView: { out: string; code: number }) => {
    const dir = tempDir();
    try {
      mkdirSync(join(dir, 'bin'));
      writeFileSync(join(dir, 'bin', 'npm'), `#!/bin/sh\necho "$@" > "${dir}/npm-args"\necho "${npmView.out}"\nexit ${npmView.code}\n`, { mode: 0o755 });
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'cadence-x', version: '1.2.3' }));
      writeFileSync(join(dir, 'output'), '');
      const r = spawnSync('bash', ['-e', '-c', step!], {
        cwd: dir,
        env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, GITHUB_REF_NAME: 'v1.2.3', GITHUB_OUTPUT: join(dir, 'output') },
        encoding: 'utf8',
      });
      return { ...r, output: readFileSync(join(dir, 'output'), 'utf8'), args: readFileSync(join(dir, 'npm-args'), 'utf8') };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('sérialise les runs d\'un même ref sans annuler celui qui publie', () => {
    expect(workflow).toMatch(/concurrency:\n\s+group: publish-\$\{\{ github\.ref \}\}\n\s+cancel-in-progress: false/);
  });

  it('trouve le script de l\'étape', () => {
    expect(step).toBeTruthy();
  });

  it('déjà au registre : sort en succès, dit pourquoi, published=true', () => {
    const r = runRegistry({ out: '1.2.3', code: 0 });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('1.2.3 est déjà publiée sur npm');
    expect(r.output).toContain('published=true');
    expect(r.args).toContain('cadence-x@1.2.3');
  });

  it('absente du registre (E404) : published=false', () => {
    const r = runRegistry({ out: 'npm error code E404', code: 1 });
    expect(r.status).toBe(0);
    expect(r.output).toContain('published=false');
  });

  it('erreur du registre autre que E404 (5xx, réseau) : échoue, n\'écrit aucun published', () => {
    for (const out of ['npm error code E500', 'npm error code ENOTFOUND']) {
      const r = runRegistry({ out, code: 1 });
      expect(r.status).toBe(1);
      expect(r.stdout).toContain(out);
      expect(r.output).toBe('');
    }
  });

  it('npm publish est sauté quand la version est déjà publiée, la release n\'est créée que si absente', () => {
    expect(workflow).toMatch(/- name: Publier sur npm\n\s+if: steps\.registry\.outputs\.published != 'true'\n/);
    expect(workflow).toMatch(/gh release view "\$GITHUB_REF_NAME"[\s\S]*gh release create/);
  });

  it('le contrôle du registre précède npm publish', () => {
    expect(workflow.indexOf('id: registry')).toBeLessThan(workflow.indexOf('npm publish --access'));
  });

  describe('npm publish perd la course contre la propagation du registre', () => {
    const publish = workflow.match(/- name: Publier sur npm\n\s+if:[^\n]*\n\s+env:\n[^\n]*\n\s+run: \|\n((?:\s{10}.*\n|\n)+)/)?.[1];

    // Exécute le script de l'étape avec un faux `npm publish` : sortie et code donnés.
    const runPublish = (npmPublish: { out: string; code: number }) => {
      const dir = tempDir();
      try {
        mkdirSync(join(dir, 'bin'));
        writeFileSync(join(dir, 'bin', 'npm'), `#!/bin/sh\ncat <<'EOF'\n${npmPublish.out}\nEOF\nexit ${npmPublish.code}\n`, { mode: 0o755 });
        return spawnSync('bash', ['-e', '-c', publish!], { cwd: dir, env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, GITHUB_REF_NAME: 'v1.2.3' }, encoding: 'utf8' });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };

    it('trouve le script de l\'étape, qui publie en public avec provenance', () => {
      expect(publish).toBeTruthy();
      expect(publish).toContain('npm publish --access public --provenance');
    });

    it('publication réussie : succès', () => {
      expect(runPublish({ out: '+ cadence-x@1.2.3', code: 0 }).status).toBe(0);
    });

    it.each(['npm error code EPUBLISHCONFLICT', 'npm error 403 You cannot publish over the previously published versions: 1.2.3.'])(
      'conflit « déjà publiée » (%s) : succès, avec un message explicite',
      (out) => {
        const r = runPublish({ out, code: 1 });
        expect(r.status).toBe(0);
        expect(r.stdout).toContain('1.2.3 est déjà publiée sur npm');
      },
    );

    it('suite rouge de prepublishOnly qui cite le motif de conflit (titre de test vitest) : le run reste rouge', () => {
      const out = [
        ' FAIL  test/publish-workflow.test.ts > conflit (npm error code EPUBLISHCONFLICT)',
        '   × conflit (npm error 403 You cannot publish over the previously published versions: 1.2.3.)',
        '\u001b[31m × conflit (npm error code EPUBLISHCONFLICT)\u001b[39m',
        'npm error code ELIFECYCLE',
      ].join('\n');
      expect(runPublish({ out, code: 1 }).status).toBe(1);
    });

    it('autre échec de npm publish : le run reste rouge', () => {
      const r = runPublish({ out: 'npm error code E401', code: 1 });
      expect(r.status).toBe(1);
      expect(r.stdout).toContain('E401');
    });
  });

  describe('étape release GitHub (faux gh)', () => {
    const release = workflow.match(/- name: Release GitHub avec la section du CHANGELOG\n\s+env:\n[^\n]*\n\s+run: \|\n((?:\s{10}.*\n|\n)+)/)?.[1];

    // Exécute le script de l'étape avec un faux `gh` : `release view` répond view, les autres appels sont journalisés.
    const runRelease = (view: { out: string; code: number }) => {
      const dir = tempDir();
      try {
        mkdirSync(join(dir, 'bin'));
        writeFileSync(
          join(dir, 'bin', 'gh'),
          `#!/bin/sh\necho "$@" >> "${dir}/gh-calls"\nif [ "$1 $2" = "release view" ]; then\n  echo "${view.out}" >&2\n  exit ${view.code}\nfi\n`,
          { mode: 0o755 },
        );
        writeFileSync(join(dir, 'gh-calls'), '');
        const r = spawnSync('bash', ['-e', '-c', release!], {
          cwd: dir,
          env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, GITHUB_REF_NAME: 'v1.2.3', RUNNER_TEMP: dir },
          encoding: 'utf8',
        });
        return { ...r, calls: readFileSync(join(dir, 'gh-calls'), 'utf8').trim().split('\n') };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };

    it('trouve le script de l\'étape', () => {
      expect(release).toBeTruthy();
    });

    it('release présente : aucun create', () => {
      const r = runRelease({ out: '', code: 0 });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('existe déjà');
      expect(r.calls.some((c) => c.startsWith('release create'))).toBe(false);
    });

    it('release absente : create avec le titre, les notes et --verify-tag', () => {
      const r = runRelease({ out: 'release not found', code: 1 });
      expect(r.status).toBe(0);
      const create = r.calls.find((c) => c.startsWith('release create'));
      expect(create).toMatch(/^release create v1\.2\.3 --title v1\.2\.3 --notes-file \S*release-notes\.md --verify-tag$/);
    });

    it('erreur de gh release view autre que « introuvable » (réseau, 5xx) : échoue, ne dit pas « existe », ne crée rien', () => {
      const r = runRelease({ out: 'error connecting to api.github.com', code: 1 });
      expect(r.status).toBe(1);
      expect(r.stdout).not.toContain('existe déjà');
      expect(r.stdout).toContain('error connecting');
      expect(r.calls.some((c) => c.startsWith('release create'))).toBe(false);
    });
  });

  it('le commentaire sur prepublishOnly accompagne npm publish, et dit qu\'il est sauté si la version est déjà publiée', () => {
    const comment = workflow.indexOf('prepublishOnly');
    expect(comment).toBeGreaterThan(workflow.indexOf('id: registry'));
    expect(comment).toBeLessThan(workflow.indexOf('- name: Publier sur npm'));
    expect(workflow.slice(comment, workflow.indexOf('- name: Publier sur npm'))).toMatch(/sauté[^\n]*(typecheck|tests)|(typecheck|tests)[^\n]*sauté/i);
  });
});

describe('étape « Paquet sous npm publish --dry-run » de tests.yml (L515, L834)', () => {
  const tests = readFileSync(join(root, '.github/workflows/tests.yml'), 'utf8');
  const step = tests.match(/- name: Paquet sous npm publish --dry-run\n(?:\s+continue-on-error: false\n)?\s+run: \|\n((?:\s{10}.*\n)+)/)?.[1];

  // Exécute le script de l'étape tel quel, avec un faux npm qui écrit `output` et sort avec `code`.
  const run = (code: number, output: string) => {
    const dir = tempDir();
    writeFileSync(join(dir, 'sortie.txt'), output);
    writeFileSync(join(dir, 'npm'), `#!/bin/sh\ncat "${join(dir, 'sortie.txt')}"\nexit ${code}\n`);
    chmodSync(join(dir, 'npm'), 0o755);
    return spawnSync('bash', ['-e', '-c', step!], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, encoding: 'utf8' });
  };

  it('l\'étape est trouvée', () => {
    expect(step).toBeDefined();
  });

  it('dry-run vert : étape verte', () => {
    expect(run(0, 'npm notice Publishing\n').status).toBe(0);
  });

  it('refus « previously published » de npm (version déjà publiée) : toléré, et dit', () => {
    const r = run(1, 'npm error code E403\nnpm error 403 403 Forbidden - PUT: You cannot publish over the previously published versions: 0.1.0.\n');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('déjà publiée');
  });

  it('refus EPUBLISHCONFLICT (ancien format npm ERR!) : toléré', () => {
    expect(run(1, 'npm ERR! code EPUBLISHCONFLICT\n').status).toBe(0);
  });

  it('rouge de la suite qui cite « previously published » sans ligne d\'erreur de npm : reste rouge', () => {
    const r = run(1, ' FAIL  test/x.test.ts > refuse previously published\nnpm error code ELIFECYCLE\nnpm error prepublishOnly failed\n');
    expect(r.status).toBe(1);
  });

  it('autre échec de npm (réseau, authentification) : reste rouge', () => {
    expect(run(1, 'npm error code E401\nnpm error Unable to authenticate\n').status).toBe(1);
  });

  it('échec sans aucune sortie : reste rouge', () => {
    expect(run(1, '').status).toBe(1);
  });
});

describe('L418 — le code de sortie d’une étape est le vrai (28-10 : un rouge masqué par `| tail`)', () => {
  const lignes = (f: string) => readFileSync(join(root, '.github/workflows', f), 'utf8').split('\n').filter((l) => !l.trim().startsWith('#'));
  it.each(['publish.yml', 'tests.yml'])('%s : aucun pipe dans une commande (un `| grep` final lit un code qui n’est pas celui de la suite)', (f) => {
    const pipes = lignes(f).filter((l) => !/run: \|\s*$/.test(l))
      .filter((l) => /(^|[^|])\|([^|]|$)/.test(l.replace(/'[^']*'|"[^"]*"/g, '')));
    expect(pipes).toEqual([]);
  });

  it('publish.yml : le conflit de publication se lit sur la sortie capturée de npm publish, sans pipe', () => {
    expect(workflow).toMatch(/grep -qE '\^npm \(error\|ERR!\) \(code EPUBLISHCONFLICT[^\n]*<<< "\$out" \|\| exit 1/);
  });
});

describe('le registre donne le commit du tag, que npm run service acceptera (L964)', () => {
  const step = workflow.match(/- name: Le registre donne le commit du tag[^\n]*\n\s+run: \|\n((?:\s{10}.*\n|\n)+)/)?.[1];
  const SHA = 'a'.repeat(40);

  // Exécute le script de l'étape avec un faux `npm view` qui répond, appel après appel, les gitHead donnés (le dernier se répète).
  const runGitHead = (reponses: string[]) => {
    const dir = tempDir();
    try {
      mkdirSync(join(dir, 'bin'));
      writeFileSync(join(dir, 'reponses'), reponses.join('\n') + '\n');
      writeFileSync(
        join(dir, 'bin', 'npm'),
        `#!/bin/sh\necho "$@" >> "${dir}/npm-args"\nr="$(head -n 1 "${dir}/reponses")"\n[ "$(wc -l < "${dir}/reponses")" -gt 1 ] && sed -i 1d "${dir}/reponses"\necho "$r"\n`,
        { mode: 0o755 },
      );
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'cadence-x', version: '1.2.3' }));
      const r = spawnSync('bash', ['-e', '-c', step!], {
        cwd: dir,
        env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, GITHUB_REF_NAME: 'v1.2.3', GITHUB_SHA: SHA, PAUSE_REGISTRE: '0' },
        encoding: 'utf8',
      });
      return { ...r, appels: readFileSync(join(dir, 'npm-args'), 'utf8').trim().split('\n') };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("trouve le script de l'étape, la dernière du workflow (après npm publish et la release)", () => {
    expect(step).toBeTruthy();
    expect(workflow.indexOf('- name: Le registre donne le commit du tag')).toBeGreaterThan(workflow.indexOf('gh release create'));
  });

  it('gitHead = commit du tag : vert, et dit que npm run service l’acceptera', () => {
    const r = runGitHead([SHA]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`npm run service -- v1.2.3 l'acceptera`);
    expect(r.appels).toEqual(['view cadence-x@1.2.3 gitHead']);
  });

  it('registre en retard (rien, puis le gitHead) : redemande, puis vert', () => {
    const r = runGitHead(['', '', SHA]);
    expect(r.status).toBe(0);
    expect(r.appels).toHaveLength(3);
  });

  it('gitHead absent ou autre commit après 40 essais : rouge, et dit que npm run service refusera la version', () => {
    for (const [reponse, dit] of [['', 'aucun gitHead'], ['b'.repeat(40), 'b'.repeat(40)]]) {
      const r = runGitHead([reponse]);
      expect(r.status).toBe(1);
      expect(r.appels).toHaveLength(40);
      expect(r.stdout).toContain(`le registre donne « ${dit} » pour cadence-x@1.2.3, le tag v1.2.3 pointe ${SHA} : npm run service -- v1.2.3 refusera cette version`);
    }
  });
});
