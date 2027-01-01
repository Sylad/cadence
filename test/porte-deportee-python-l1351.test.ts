import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { lockfileFingerprint } from '../scripts/empreinte-dependances.mjs';
import { verifyGate } from '../src/verify/verify-gate.js';
import { fakeRemote } from './fake-ssh.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L1351, source : note du lot dans .cadence/raf.yaml, vécu du 31-12 à 13 h 43 sur maritime. porte.gate.install ajouté à cadence.yaml, la porte
// distante a dit « cache utilisé (empreinte a8edeb34) » (le cache rempli avant par copie) et n'a jamais joué l'installation : 2e porte rouge.
// Les .venv sont de vraies .venv (python3 -m venv), créées depuis un interpréteur rangé comme ceux d'uv, hors du projet ; le retirer donne le
// lien mort qu'une copie donne sur un hôte sans cet interpréteur. Les lignes de requirements.txt viennent de test/analyse-formatage-l1070.test.ts.
afterEach(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const REQUIREMENTS = 'pytest\nruff==0.6.0\n';
const LOCK = { 'package-lock.json': '{"lockfileVersion":3}\n' };

function project(files: Record<string, string>, name = 'maritime') {
  const remote = fakeRemote();
  const repo = join(tempDir(), name);
  mkdirSync(repo);
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@example.com'], ['config', 'user.name', 'T'], ['config', 'commit.gpgsign', 'false']]) git(repo, ...a);
  const p = { repo, remote, mark: join(tempDir(), 'installs.log'), work: join(remote.home, '.cadence-gate', name) };
  write(p, { '.gitignore': '.venv\nnode_modules\n', ...files });
  return p;
}
type Proj = ReturnType<typeof project>;

/** Écrit et commite des fichiers du projet. */
function write(p: Proj, files: Record<string, string>): void {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(p.repo, f)), { recursive: true });
    writeFileSync(join(p.repo, f), text);
  }
  git(p.repo, 'add', '.');
  git(p.repo, 'commit', '-q', '-m', 'suite');
}

/** Une vraie .venv dans `dir`, dont l'interpréteur est un chemin hors du projet (rendu). */
function venv(p: Proj, dir = '.venv'): string {
  const python = join(tempDir(), 'uv', 'python3.12');
  mkdirSync(dirname(python));
  symlinkSync(execFileSync('sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).trim(), python);
  rmSync(join(p.repo, dir), { recursive: true, force: true });
  execFileSync(python, ['-m', 'venv', '--without-pip', join(p.repo, dir)]);
  return python;
}

const installs = (p: Proj): number => (existsSync(p.mark) ? readFileSync(p.mark, 'utf8').split('\n').filter(Boolean).length : 0);
/** Une installation qui note son passage puis pose une .venv sur l'hôte. */
const INSTALL = (p: Proj, extra = ''): string => `echo install >> ${p.mark} && python3 -m venv --without-pip .venv${extra}`;
const caches = (p: Proj): string[] => readdirSync(join(p.work, 'deps'));

async function gate(p: Proj, install?: string, test = '.venv/bin/python -c "print(1)"', extra = '', ou = '    host: machine\n') {
  const cfg = join(tempDir(), 'cadence.yaml');
  writeFileSync(cfg, `porte:\n  test: ${JSON.stringify(test)}\n${extra}  gate:\n${ou}${install ? `    install: ${JSON.stringify(install)}\n` : ''}verify:\n  inPlace: false\n`);
  const lines: string[] = [];
  const code = await verifyGate({ repo: p.repo, sha: git(p.repo, 'rev-parse', 'HEAD'), config: readPorteConfig(cfg), verify: readVerifyConfig(cfg), env: p.remote.env, out: (l) => lines.push(l) });
  return { code, text: lines.join('\n'), first: lines[0]! };
}

describe('L1351 — le cache de la porte distante suit gate.install et les dépendances Python', () => {
  it('R16 — 31-12 13 h 43 : gate.install ajouté après un cache rempli par copie, l\'installation est jouée', async () => {
    const p = project({ ...LOCK, 'requirements.txt': REQUIREMENTS });
    venv(p);
    expect((await gate(p)).first).toContain('cache rempli par copie');
    const r = await gate(p, INSTALL(p));
    expect(r.first).toContain('cache rempli par gate.install');
    expect(r.first).not.toContain('cache utilisé');
    expect(installs(p)).toBe(1);
    expect(r.code).toBe(0);
    // Le geste nominal d'après : la même installation sert, sans être rejouée.
    expect((await gate(p, INSTALL(p))).first).toContain('cache utilisé');
    expect(installs(p)).toBe(1);
  });

  it('R3 — gate.install changée : installation rejouée, sous une autre empreinte', async () => {
    const p = project({ ...LOCK });
    const a = await gate(p, INSTALL(p));
    const b = await gate(p, INSTALL(p, ' --system-site-packages'));
    expect(b.first).toContain('cache rempli par gate.install');
    expect(installs(p)).toBe(2);
    const fp = (l: string) => l.split('empreinte ')[1]!.slice(0, 8);
    expect(fp(a.first)).not.toBe(fp(b.first));
  });

  it('gate.install retirée : le cache installé n\'est pas repris comme une copie', async () => {
    const p = project({ ...LOCK });
    await gate(p, INSTALL(p));
    venv(p);
    expect((await gate(p)).first).toContain('cache rempli par copie');
  });

  for (const f of ['requirements.txt', 'pyproject.toml']) {
    it(`${f} changé à lockfile égal : installation rejouée ; un autre fichier changé : non`, async () => {
      const p = project({ ...LOCK, [f]: REQUIREMENTS });
      await gate(p, INSTALL(p));
      write(p, { 'lisez-moi.md': 'texte\n' });
      expect((await gate(p, INSTALL(p))).first).toContain('cache utilisé');
      write(p, { [f]: `${REQUIREMENTS}black\n` });
      expect((await gate(p, INSTALL(p))).first).toContain('cache rempli par gate.install');
      expect(installs(p)).toBe(2);
    });
  }

  it('deux projets homonymes sur le même hôte : chacun ses dépendances, selon son requirements.txt', async () => {
    const a = project({ ...LOCK, 'requirements.txt': REQUIREMENTS });
    const b = { ...project({ ...LOCK, 'requirements.txt': `${REQUIREMENTS}black\n` }), remote: a.remote, work: a.work, mark: a.mark };
    await gate(a, INSTALL(a));
    expect((await gate(b, INSTALL(a))).first).toContain('cache rempli par gate.install');
    expect((await gate(a, INSTALL(a))).first).toContain('cache utilisé');
    expect(installs(a)).toBe(2);
    expect(caches(a)).toHaveLength(2);
  });

  it('R18 — requirements.txt sans aucun lockfile : gate.install est jouée', async () => {
    const p = project({ 'requirements.txt': REQUIREMENTS });
    const r = await gate(p, INSTALL(p));
    expect(r.first).toContain('cache rempli par gate.install');
    expect(r.code).toBe(0);
  });

  it('pyproject.toml sans lockfile, sans install : la porte joue sur l\'hôte sans cache, comme avant, même avec une .venv locale et un hôte d\'une autre plateforme', async () => {
    const p = project({ 'pyproject.toml': '[tool.ruff]\n' });
    venv(p);
    p.remote.machine({ arch: 'aarch64' });
    const r = await gate(p, undefined, 'true');
    expect(r.first).toContain('porte jouée sur l\'hôte machine');
    expect(r.first).toContain('sans cache (aucun lockfile au sha, gate.install absent)');
  });

  it('R18 — les noms couverts, et leurs voisins qui ne le sont pas', () => {
    const oui = ['.python-version', 'Pipfile', 'Requirements.txt', 'environment.yml', 'pdm.lock', 'pylock.toml', 'requirements-dev.lock', 'requirements/dev/base.txt', 'requirements3.txt', 'api/pyproject.toml', 'constraints.txt', 'constraints/base.txt', 'dev-requirements.txt', 'requirements-dev.txt', 'requirements.in', 'requirements.txt', 'requirements/base.txt', 'requirements_dev.txt', 'setup.cfg', 'setup.py'];
    const non = ['docs/requirements.md', 'outils/requirements', 'src/requirements.py', 'pyproject.toml.bak', 'mesrequirements.txt', 'notes.txt', 'front/node_modules/x/pyproject.toml'];
    const p = project(Object.fromEntries(oui.map((f) => [f, 'x\n'])));
    for (const f of non) {
      mkdirSync(dirname(join(p.repo, f)), { recursive: true });
      writeFileSync(join(p.repo, f), 'x\n');
    }
    git(p.repo, 'add', '-f', '.');
    git(p.repo, 'commit', '-q', '-m', 'voisins');
    expect(lockfileFingerprint(p.repo, 'HEAD')!.files).toEqual([...oui].sort());
  });

  it('copie : requirements.txt local différent de celui du sha, la copie est refusée et la cause dit lequel', async () => {
    const p = project({ ...LOCK, 'requirements.txt': REQUIREMENTS });
    venv(p);
    writeFileSync(join(p.repo, 'requirements.txt'), 'black\n');
    const r = await gate(p);
    expect(r.text).toContain('cache de dépendances impossible sur machine (gate.install absent et requirements.txt local différent de celui du sha : dépendances locales non copiées) — repli sur la porte locale');
  });
});

describe('L1351 — l\'empreinte suit les listes qu\'un fichier de dépendances ou gate.install cite', () => {
  /** La liste citée change seule : l'installation est rejouée. */
  async function rejouee(p: Proj, install: string, liste: string): Promise<void> {
    await gate(p, install, 'true');
    expect((await gate(p, install, 'true')).first).toContain('cache utilisé');
    write(p, { [liste]: 'pytest==8.3.0\n' });
    expect((await gate(p, install, 'true')).first).toContain('cache rempli par gate.install');
    expect(installs(p)).toBe(2);
  }
  const PIN = 'pytest==8.0.0\n';

  it('R3 — requirements.txt cite -c constraints/base.txt, seule la version imposée change : installation rejouée', async () => {
    const p = project({ ...LOCK, 'requirements.txt': '-c constraints/base.txt\npytest\n', 'constraints/base.txt': PIN });
    await rejouee(p, INSTALL(p), 'constraints/base.txt');
  });

  it('R3 — gate.install cite une liste au nom libre, sans aucun autre fichier de dépendances : jouée, et rejouée quand la liste change', async () => {
    const p = project({ 'outils/prod.pins': PIN });
    await rejouee(p, INSTALL(p, ' && true -r outils/prod.pins'), 'outils/prod.pins');
  });

  it('R18 — toutes les formes de citation, de proche en proche, relatives au fichier qui cite', () => {
    const cites = {
      'requirements.txt': '-r deps/a.pins\n-rdeps/b.pins\n--requirement=deps/c.pins\n--requirement deps/d.pins\n-c "deps/e.pins"\n--constraint=deps/f.pins  # pourquoi\n-r \\\ndeps/coupee.pins\n-r "deps/ma liste.pins"\n',
      'deps/a.pins': '-c ../pins/g.pins\n-r a.pins\n',
      'environment.yml': 'dependencies:\n  - pip:\n    - -r conda/pip.pins\n',
      'api/setup.cfg': '[options]\ninstall_requires = file: reqs/h.txt, reqs/i.txt\n',
      'front/pyproject.toml': '[tool.setuptools.dynamic]\ndependencies = { file = ["j.txt",\n  "k.in"] }\n',
    };
    const listes = ['deps/b.pins', 'deps/c.pins', 'deps/d.pins', 'deps/e.pins', 'deps/f.pins', 'deps/coupee.pins', 'pins/g.pins', 'conda/pip.pins', 'api/reqs/h.txt', 'api/reqs/i.txt', 'front/j.txt', 'front/k.in', 'outils/x.pins', 'outils/y.pins', 'outils/z.pins', 'deps/ma liste.pins'];
    const p = project({ ...cites, ...Object.fromEntries(listes.map((f) => [f, PIN])) });
    const install = 'pip install -r outils/x.pins -c \'outils/y.pins\' && cp -r outils /tmp/copie && bash -c "pip install -r outils/z.pins"';
    expect(lockfileFingerprint(p.repo, 'HEAD', install)!.files).toEqual([...Object.keys(cites), ...listes].sort());
  });

  it('R18 — voisins non suivis : commentaire, adresse, chemin hors dépôt ou absent, option de pytest, readme', () => {
    const declares = {
      'requirements.txt': '# -r non/commente.pins\n-r https://example.com/x.txt\n-r /etc/hosts\n-r ../dehors.txt\n-r absente.txt\npytest  # -r non/commente.pins\n',
      'pyproject.toml': '[project]\nreadme = { file = "README.md" }\n[tool.pytest.ini_options]\naddopts = "-c pytest.ini"\n',
    };
    const p = project({ ...declares, 'non/commente.pins': PIN, 'README.md': 'x\n', 'pytest.ini': '[pytest]\n', 'etc/hosts': 'x\n' });
    expect(lockfileFingerprint(p.repo, 'HEAD', 'npm ci')!.files).toEqual(Object.keys(declares).sort());
  });

  it('R18 — liste citée à travers un dossier lien symbolique, ou elle-même un lien hors du dépôt : couverte', async () => {
    const p = project({ 'vendor/base.pins': PIN, 'requirements.txt': '-r partage/base.pins\n-r dehors.pins\n' });
    symlinkSync('vendor', join(p.repo, 'partage'));
    symlinkSync(join(tempDir(), 'ailleurs'), join(p.repo, 'dehors.pins'));
    write(p, {});
    expect(lockfileFingerprint(p.repo, 'HEAD')!.files).toEqual(['dehors.pins', 'partage/base.pins', 'requirements.txt']);
    await rejouee(p, INSTALL(p), 'vendor/base.pins');
  });

  it('copie : une liste citée modifiée en local, la copie est refusée et la cause la nomme', async () => {
    const p = project({ ...LOCK, 'requirements.txt': '-r deps/a.pins\n', 'deps/a.pins': PIN });
    venv(p);
    writeFileSync(join(p.repo, 'deps/a.pins'), 'pytest==8.3.0\n');
    expect((await gate(p)).text).toContain('gate.install absent et deps/a.pins local différent de celui du sha : dépendances locales non copiées');
  });
});

describe('L1351 — gate.install sans gate.host : docs/remote-gate.md dit vrai', () => {
  /** Les clés qui, sans gate.host, pourraient désigner une machine, chacune posée comme un projet la pose. */
  const poser: Record<string, (p: Proj) => string> = {
    overflow: () => '    overflow: machine\n',
    lancement: (p) => {
      writeFileSync(join(p.repo, '..', 'sondes.json'), JSON.stringify({ machines: [{ id: 'dark', cpuPercent: 10, memory: { availableBytes: 30e9 }, temperatures: { cpuCelsius: 50 } }] }));
      writeFileSync(join(p.repo, '..', 'cadence.yaml'), 'lancement:\n  sondes: cat sondes.json\n  machines: [{ id: dark, porte: machine }]\n');
      return '';
    },
  };

  it('chaque clé que la page dit désigner la machine fait bien jouer gate.install sur une autre machine', async () => {
    const page = readFileSync(new URL('../docs/remote-gate.md', import.meta.url), 'utf8');
    const phrase = /Both serve when .*?\. /.exec(page)![0];
    const citees = Object.keys(poser).filter((cle) => new RegExp(`\`${cle}:?\``).test(phrase));
    expect(citees).toContain('lancement');
    for (const cle of citees) {
      const p = project({ ...LOCK });
      const r = await gate(p, INSTALL(p), undefined, '', `${poser[cle]!(p)}    refs: [main]\n`);
      expect(r.text, `${cle} est citée par « ${phrase.trim()} »`).toContain('porte jouée sur l\'hôte machine');
      expect(installs(p)).toBe(1);
      expect(git(join(p.work, 'repo.git'), 'rev-parse', 'refs/heads/main')).toBe(git(p.repo, 'rev-parse', 'main'));
    }
  });

  it('overflow et install, sans host : la porte joue en local, sans ssh, install dans la copie jetable d\'ici (L1377)', async () => {
    const p = project({ ...LOCK });
    await gate(p, INSTALL(p), 'true', '', poser.overflow!(p));
    expect(p.remote.commands()).toEqual([]);
    expect(installs(p)).toBe(1);
  });
});

describe('L1351 — une .venv dont l\'interpréteur est absent de l\'hôte est refusée avec la cause', () => {
  const refus = (lien: string, cible: string) =>
    `cache de dépendances impossible sur machine (.venv inutilisable sur machine : ${lien} vise ${cible}, absent de cet hôte ; déclarer porte.gate.install dans cadence.yaml pour l'installer sur l'hôte, et lancer ses outils par .venv/bin/python -m <outil>) — repli sur la porte locale`;

  it('R16 — copie refusée, aucun cache gardé ; le remède du message (déclarer gate.install) marche', async () => {
    const p = project({ ...LOCK });
    const python = venv(p);
    rmSync(python);
    const r = await gate(p);
    expect(r.text).toContain(refus('.venv/bin/python', python));
    expect(caches(p)).toEqual([]);
    const apres = await gate(p, INSTALL(p));
    expect(apres.first).toContain('cache rempli par gate.install');
    expect(apres.code).toBe(0);
  });

  it('interpréteur disparu de l\'hôte depuis la copie : le cache n\'est plus repris ; .venv refaite : copie refaite', async () => {
    const p = project({ ...LOCK });
    const python = venv(p);
    expect((await gate(p)).first).toContain('cache rempli par copie');
    rmSync(python);
    expect((await gate(p)).text).toContain(refus('.venv/bin/python', python));
    venv(p);
    const r = await gate(p);
    expect(r.first).toContain('cache rempli par copie');
    expect(r.code).toBe(0);
  });

  it('cache périmé et .venv locale déjà refaite : refait dans la même porte, sans refus', async () => {
    const p = project({ ...LOCK });
    const python = venv(p);
    await gate(p);
    rmSync(python);
    venv(p);
    const r = await gate(p);
    expect(r.first).toContain('cache rempli par copie');
    expect(r.code).toBe(0);
    expect(caches(p)).toHaveLength(1);
  });

  it('deux .venv : seule celle qui est morte est nommée ; un chemin avec espace et « MISS » passe', async () => {
    const p = project({ ...LOCK, 'mon api MISS/app.py': 'print(1)\n' });
    venv(p);
    const python = venv(p, 'mon api MISS/.venv');
    expect((await gate(p)).first).toContain('cache rempli par copie');
    expect((await gate(p)).first).toContain('cache utilisé');
    rmSync(python);
    expect((await gate(p)).text).toContain(refus('mon api MISS/.venv/bin/python', python));
  });

  it('.venv elle-même un lien vers un dossier absent de l\'hôte : refusée', async () => {
    const p = project({ ...LOCK });
    const cible = join(tempDir(), 'venvs', 'maritime');
    symlinkSync(cible, join(p.repo, '.venv'));
    expect((await gate(p)).text).toContain(refus('.venv', cible));
  });

  it('posée par gate.install avec un interpréteur retiré ensuite : la cause nomme gate.install, pas le remède déjà appliqué', async () => {
    const p = project({ ...LOCK });
    const r = await gate(p, 'mkdir -p .venv/bin && ln -s "$PWD/absent/python3" .venv/bin/python');
    expect(r.text).toMatch(/\(\.venv inutilisable sur machine : \.venv\/bin\/python vise \S+-i\/absent\/python3, absent de cet hôte ; posée ainsi par porte\.gate\.install\) — repli/);
    expect(caches(p)).toEqual([]);
  });

  it('deux portes en même temps sur un cache mort, .venv locale refaite : les deux jouent, un seul cache sain reste', async () => {
    for (let tour = 0; tour < 3; tour++) {
      const p = project({ ...LOCK });
      const python = venv(p);
      await gate(p);
      rmSync(python);
      venv(p);
      const deux = await Promise.all([gate(p), gate(p)]);
      for (const r of deux) expect(r.text).toContain('porte jouée sur l\'hôte machine');
      expect(deux.map((r) => r.code)).toEqual([0, 0]);
      expect(caches(p)).toHaveLength(1);
      expect((await gate(p)).first).toContain('cache utilisé');
    }
  }, 60_000);

  it('deux portes en même temps sur un cache mort posé par gate.install : installé de nouveau, aucune des deux n\'est refusée', async () => {
    for (let tour = 0; tour < 3; tour++) {
      const p = project({ ...LOCK });
      const python = join(tempDir(), 'python3');
      const vrai = execFileSync('sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).trim();
      symlinkSync(vrai, python);
      writeFileSync(`${p.mark}.cible`, python);
      const install = `mkdir -p .venv/bin && ln -s "$(cat ${p.mark}.cible)" .venv/bin/python`;
      await gate(p, install);
      rmSync(python);
      writeFileSync(`${p.mark}.cible`, vrai);
      for (const r of await Promise.all([gate(p, install), gate(p, install)])) expect(r.text).toContain('porte jouée sur l\'hôte machine');
      expect(caches(p)).toHaveLength(1);
    }
  }, 60_000);

  it('connexion perdue pendant le retrait du cache mort : la cause dit la connexion', async () => {
    const p = project({ ...LOCK });
    const python = venv(p);
    await gate(p);
    rmSync(python);
    venv(p);
    p.remote.loseNth('-morte', 1);
    expect((await gate(p)).text).toContain('retrait du cache impossible : Connection to machine closed by remote host.');
  });

  it('cache mort et requirements.txt local modifié : les deux causes sont dites', async () => {
    const p = project({ ...LOCK, 'requirements.txt': REQUIREMENTS });
    const python = venv(p);
    await gate(p);
    rmSync(python);
    writeFileSync(join(p.repo, 'requirements.txt'), 'black\n');
    const { text } = await gate(p);
    expect(text).toContain(`.venv/bin/python vise ${python}, absent de cet hôte`);
    expect(text).toContain('cache retiré, non refait : gate.install absent et requirements.txt local différent');
  });

  it.skipIf(process.getuid?.() === 0)('interpréteur dans un dossier fermé à ce compte : dit illisible, pas absent', async () => {
    const p = project({ ...LOCK });
    const python = venv(p);
    chmodSync(dirname(python), 0o000);
    const { text } = await gate(p);
    chmodSync(dirname(python), 0o755);
    expect(text).toContain(`vise ${python}, illisible par ce compte (dossier ${dirname(python)} fermé)`);
    expect(text).not.toContain('absent de cet hôte');
  });

  it('requirements.txt suivi comme lien symbolique, arbre propre : la copie est faite, et la cible changée change l\'empreinte', async () => {
    const p = project({ ...LOCK, 'deps/liste': REQUIREMENTS });
    symlinkSync('deps/liste', join(p.repo, 'requirements.txt'));
    write(p, {});
    venv(p);
    expect((await gate(p)).first).toContain('cache rempli par copie');
    write(p, { 'deps/liste': 'black\n' });
    expect((await gate(p)).first).toContain('cache rempli par copie');
    symlinkSync(join(tempDir(), 'ailleurs'), join(p.repo, 'constraints.txt'));
    write(p, {});
    expect((await gate(p)).first).toContain('cache rempli par copie');
  });

  it('.venv morte sous un dossier de porte.worktreeDeps : refusée elle aussi', async () => {
    const p = project({ ...LOCK, '.gitignore': 'services\n' });
    const python = venv(p, 'services/api/.venv');
    rmSync(python);
    expect((await gate(p, undefined, 'true', '  worktreeDeps: [services]\n')).text).toContain(refus('services/api/.venv/bin/python', python));
  });

  it('gate.install déclarée sans aucun fichier de dépendances au sha : la ligne dit qu\'elle n\'est pas jouée', async () => {
    const p = project({ 'app.txt': 'x\n' });
    expect((await gate(p, INSTALL(p), 'true')).first).toContain('sans cache (aucun lockfile ni fichier de dépendances Python au sha : gate.install non jouée)');
    expect(installs(p)).toBe(0);
  });
});
