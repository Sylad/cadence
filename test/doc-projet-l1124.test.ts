import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { initCadence, run } from '../src/cli.js';
import { validateConfig } from '../src/config/config-set.js';
import { avecSync, poserReadme } from '../src/cli/init-doc.js';
import { docManques, readmeDe } from '../src/docsync/doc-projet.js';
import { readDocsConfig } from '../src/docsync/docs-config.js';
import { tourRow } from '../src/lead/lead.js';
import { gitRepo, tempDir, testPackage } from './helpers.js';

// L1124 : le cas vécu est alfred, créé le 05-12 par le seul `raf init` (.cadence/raf.yaml, lot L1124) : les projets d'essai naissent de la même commande.
// Les cadence.yaml viennent de ce dépôt (sa propre clé docs.sync) et de docs/news.md (la clé docs.articles seule).
const JOUR = '2026-12-10';
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => { process.env.CADENCE_HOME = tempDir(); });
afterEach(() => { process.env.CADENCE_HOME = fileHome; });

const lire = (...p: string[]) => readFileSync(join(...p), 'utf8');
async function jouer(cwd: string, argv: string[]) {
  const out: string[] = [];
  const io = {
    cwd, env: { RAF_TODAY: JOUR, CADENCE_HOME: process.env.CADENCE_HOME, CLAUDE_CONFIG_DIR: tempDir(), PATH: process.env.PATH },
    out: (l: string) => out.push(l), err: (l: string) => out.push(l), now: () => new Date(`${JOUR}T09:00:00`),
  };
  const code = await (argv[0] === 'init' ? initCadence(argv.slice(1), io) : run(argv, io));
  return { code, out: out.join('\n'), doc: out.flatMap((l) => l.split('\n')).filter((l) => l.startsWith('doc · ')) };
}

/** Un projet créé comme alfred : dépôt git et `raf init`, rien d'autre. */
async function commeAlfred(parent: string, chemin: string, nom = chemin): Promise<string> {
  const dir = join(parent, chemin);
  mkdirSync(dir, { recursive: true });
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@example.com'], ['config', 'user.name', 'T'], ['config', 'commit.gpgsign', 'false']]) {
    execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  }
  expect(await run(['init', '--project', nom, '--no-hook'], { cwd: dir, env: { RAF_TODAY: JOUR }, out: () => {}, err: () => {}, now: () => new Date() })).toBe(0);
  return dir;
}

/** La clé `docs:` de docs/news.md qui ne porte que des articles, lue dans la page. */
const ARTICLES = /```yaml\n(docs:\n {2}articles:\n[\s\S]*?)```/.exec(lire('docs/news.md'))![1]!;

describe('L1124 — lead tour et session start signalent un projet sans README ou sans docs.sync', () => {
  it('une ligne par projet au tour ; le geste cité, joué par un shell depuis le dossier du tour, éteint la ligne', async () => {
    const lead = tempDir();
    await commeAlfred(lead, 'alfred');
    await commeAlfred(lead, "l'autre projet");
    const tour = await jouer(lead, ['lead', 'tour']);
    expect(tour.code).toBe(0);
    expect(tour.doc).toEqual([
      'doc · alfred : ni README ni clé docs.sync — (cd alfred && cadence init) pose ce qui manque, à relire et compléter',
      "doc · l'autre projet : ni README ni clé docs.sync — (cd 'l'\\''autre projet' && cadence init) pose ce qui manque, à relire et compléter",
    ]);
    // lancé d'ailleurs (lead tour <dossier>) : le chemin part du dossier où l'on tape
    expect((await jouer(join(lead, 'alfred'), ['lead', 'tour', lead])).doc[0]).toContain('— cadence init pose');
    expect((await jouer(join(lead, 'alfred'), ['lead', 'tour', lead])).doc[1]).toContain("— (cd '../l'\\''autre projet' && cadence init) pose");
    const bin = tempDir();
    writeFileSync(join(bin, 'cadence'), `#!/bin/sh\nexec "${process.execPath}" "${join(testPackage(), 'bin', 'cadence.js')}" "$@"\n`, { mode: 0o755 });
    for (const l of tour.doc) {
      execFileSync('sh', ['-c', / — (\(cd .*\)) pose /.exec(l)![1]!], { cwd: lead, stdio: 'ignore', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDE_CONFIG_DIR: tempDir() } });
    }
    // la mesure du lot : aucun projet du tour sans README ni docs.sync ; et le dossier du lead n'a rien reçu
    expect((await jouer(lead, ['lead', 'tour'])).doc).toEqual([]);
    expect(readdirSync(lead).sort()).toEqual(['alfred', "l'autre projet"]);
  }, 60_000);

  it('chaque manque se dit seul ; --json porte le même fait, absent quand tout y est ; --court et --panneau ne le portent pas', async () => {
    const lead = tempDir();
    const sansSync = await commeAlfred(lead, 'a');
    const sansReadme = await commeAlfred(lead, 'b');
    const complet = await commeAlfred(lead, 'c');
    writeFileSync(join(sansSync, 'README.md'), '# a\n');
    writeFileSync(join(sansReadme, 'cadence.yaml'), lire('cadence.yaml'));
    writeFileSync(join(complet, 'README.md'), lire('README.md'));
    writeFileSync(join(complet, 'cadence.yaml'), lire('cadence.yaml'));
    expect((await jouer(lead, ['lead', 'tour'])).doc.map((l) => l.split(' — ')[0])).toEqual(['doc · a : pas de clé docs.sync dans cadence.yaml', 'doc · b : pas de README']);
    const json = JSON.parse((await jouer(lead, ['lead', 'tour', '--json'])).out) as { docManques?: string[] }[];
    expect(json.map((r) => r.docManques)).toEqual([['docs.sync'], ['README'], undefined]);
    expect((await jouer(lead, ['lead', 'tour', '--court'])).doc).toEqual([]);
    expect((await jouer(lead, ['lead', 'tour', '--json', '--panneau'])).out).not.toContain('docManques');
  });

  it('deux projets de même nom de dossier (depth 2) : chacun sa ligne, son chemin et son geste', async () => {
    const lead = tempDir();
    await commeAlfred(lead, 'x/beta', 'beta');
    const autre = await commeAlfred(lead, 'y/beta', 'beta');
    writeFileSync(join(autre, 'README.md'), '# beta\n');
    expect((await jouer(lead, ['lead', 'tour', '--depth', '2'])).doc.map((l) => l.split(' pose ')[0])).toEqual([
      'doc · x/beta : ni README ni clé docs.sync — (cd x/beta && cadence init)',
      'doc · y/beta : pas de clé docs.sync dans cadence.yaml — (cd y/beta && cadence init)',
    ]);
  });

  it('session start le dit aussi, puis se tait une fois cadence init joué dans le projet ; le tour lancé du projet même cite cadence init seul', async () => {
    const dir = await commeAlfred(tempDir(), 'alfred');
    const ligne = 'doc · alfred : ni README ni clé docs.sync — cadence init, lancé dans ce projet, pose ce qui manque, à relire et compléter';
    expect((await jouer(dir, ['session', 'start'])).doc).toEqual([ligne]);
    expect((await jouer(dir, ['lead', 'tour'])).doc).toEqual(['doc · alfred : ni README ni clé docs.sync — cadence init pose ce qui manque, à relire et compléter']);
    expect((await jouer(dir, ['init'])).code).toBe(0);
    expect((await jouer(dir, ['session', 'start'])).doc).toEqual([]);
    rmSync(join(dir, 'README.md')); // l'état est relu à chaque appel
    expect((await jouer(dir, ['session', 'start'])).doc.map((l) => l.split(' — ')[0])).toEqual(['doc · alfred : pas de README']);
  });

  it('un README se reconnaît à la racine, casse et extension libres ; un dossier, un nom voisin ou docs/README.md n\'en est pas un', () => {
    for (const nom of ['README.md', 'readme.md', 'README', 'Readme.rst', 'README.fr.md']) {
      const dir = tempDir();
      writeFileSync(join(dir, nom), 'x\n');
      expect(readmeDe(dir)).toBe(nom);
    }
    const dir = tempDir();
    mkdirSync(join(dir, 'README'));
    mkdirSync(join(dir, 'docs'));
    writeFileSync(join(dir, 'docs', 'README.md'), 'x\n');
    writeFileSync(join(dir, 'README-old.md'), 'x\n');
    expect(readmeDe(dir)).toBeNull();
  });

  it('docs.sync : une liste vide est un choix écrit, une clé sans valeur manque ; un yaml illisible ne dit rien de la clé, sa propre erreur sort', async () => {
    const dir = await commeAlfred(tempDir(), 'alfred');
    writeFileSync(join(dir, 'README.md'), 'x\n');
    const avec = (yaml: string) => { writeFileSync(join(dir, 'cadence.yaml'), yaml); return docManques(dir, null); };
    expect(avec('docs:\n  sync: []\n')).toEqual([]);
    expect(avec('docs:\n  sync:\n')).toEqual(['docs.sync']);
    expect(avec(ARTICLES)).toEqual(['docs.sync']);
    expect(avec('docs: [\n')).toEqual([]);
    expect(tourRow(dir, JOUR).error).toMatch(/cadence\.yaml illisible/);
  });
});

describe('L1124 — cadence init propose un README minimal et une clé docs.sync', () => {
  it('README : rôle, briques, schéma Mermaid à remplir, au nom du projet ; docs.sync nomme les dossiers de code du projet et se valide', async () => {
    const dir = gitRepo();
    mkdirSync(join(dir, 'backend'));
    mkdirSync(join(dir, 'frontend'));
    const r = await jouer(dir, ['init', '--project', "demo $& $'"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('README.md : posé, à remplir (rôle, briques, schéma Mermaid)');
    const readme = lire(dir, 'README.md');
    expect(readme.split('\n')[0]).toBe("# demo $& $'");
    expect(readme).toMatch(/## Rôle\n[\s\S]*## Briques\n[\s\S]*## Schéma\n\n```mermaid\nflowchart LR\n/);
    const yaml = join(dir, 'cadence.yaml');
    expect(() => validateConfig(yaml, dir)).not.toThrow();
    expect(readDocsConfig(yaml).sync).toEqual([{ paths: ['backend/**', 'frontend/**', '!**/*.test.*', '!**/test/**', '!**/tests/**'], docs: ['README.md', 'docs/**'] }]);
  });

  it('la règle posée agit : un lot en cours qui change le code sans la doc est un écart, plus après une écriture du README', async () => {
    const dir = gitRepo();
    mkdirSync(join(dir, 'src'));
    await jouer(dir, ['init', '--no-hook']);
    const commit = (f: string, m: string) => {
      writeFileSync(join(dir, f), `${m}\n`);
      execFileSync('git', ['add', '-A'], { cwd: dir });
      execFileSync('git', ['commit', '-q', '--no-verify', '-m', m], { cwd: dir });
    };
    await jouer(dir, ['add', 'un lot', '--estimate', '1']);
    await jouer(dir, ['start', 'L1']);
    commit('note.txt', 'chore: socle');
    commit('src/a.test.ts', 'feat(L1): un test');
    expect((await jouer(dir, ['check'])).out).not.toMatch(/documentation en retard/);
    commit('src/a.ts', 'feat(L1): du code');
    expect((await jouer(dir, ['check'])).out).toMatch(/L1 : documentation en retard — src\/a\.ts sans toucher README\.md ou docs\/\*\*/);
    commit('README.md', 'docs(L1): le rôle');
    expect((await jouer(dir, ['check'])).out).not.toMatch(/documentation en retard/);
  });

  it('un README déjà là (autre casse) est gardé et nommé par la règle ; rejoué, rien ne change', async () => {
    const dir = gitRepo();
    writeFileSync(join(dir, 'readme.rst'), 'le mien\n');
    expect((await jouer(dir, ['init'])).out).toContain('readme.rst : déjà là, gardé');
    expect(existsSync(join(dir, 'README.md'))).toBe(false);
    expect(readDocsConfig(join(dir, 'cadence.yaml')).sync[0]).toMatchObject({ paths: expect.arrayContaining(['src/**']), docs: ['readme.rst', 'docs/**'] });
    const avant = [lire(dir, 'cadence.yaml'), lire(dir, 'readme.rst')];
    const r = await jouer(dir, ['init']);
    expect(r.out).toContain('cadence.yaml : docs déjà là, gardé');
    expect([lire(dir, 'cadence.yaml'), lire(dir, 'readme.rst')]).toEqual(avant);
  });

  it('une clé docs: déjà là sans sync (docs.articles, docs/news.md) reçoit sync, le reste du fichier inchangé', async () => {
    for (const articles of [ARTICLES, ARTICLES.replace(/^ {2}/gm, '    '), ARTICLES.replace('docs:\n', 'docs:   # la doc\n  # les articles\n\n'), ARTICLES.replace(/\n/g, '\r\n')]) {
      const dir = gitRepo();
      const texte = `# le mien\nporte:\n  test: npm test   # la suite\n${articles}bounds: []\n`;
      writeFileSync(join(dir, 'cadence.yaml'), texte);
      const r = await jouer(dir, ['init']);
      expect(r.out).toContain('cadence.yaml : docs.sync ajouté à la clé docs déjà là');
      expect(r.out).not.toContain('docs déjà là, gardé');
      const apres = lire(dir, 'cadence.yaml');
      const lignes = apres.split('\n');
      let i = 0;
      for (const l of texte.trimEnd().split('\n')) i = lignes.indexOf(l, i) + 1 || expect.fail(`ligne perdue : ${l}`);
      expect(parse(apres).docs.articles).toEqual(parse(articles).docs.articles);
      expect(readDocsConfig(join(dir, 'cadence.yaml')).sync).toHaveLength(1);
      expect(docManques(dir, null)).toEqual([]);
    }
  });

  it('docs: vide, sur une ligne, entre guillemets, ancrée, ou sync: sans valeur : init complète la clé, garde le reste et ses commentaires, la ligne s\'éteint', async () => {
    const cas: [string, object][] = [
      ['docs: { since: 2026-10-09 }   # la doc\n', { since: '2026-10-09' }],
      ['docs:\n  sync:\n', {}], ['docs:\n  sync: ~   # à voir\n  since: 2026-10-09\n', { since: '2026-10-09' }],
      ['docs:\n    since: 2026-10-09\n    sync: null\n', { since: '2026-10-09' }], ['docs:\n  since: 2026-10-09\n  sync:', { since: '2026-10-09' }],
      ['docs: ~\n', {}], ['docs:\n', {}], ['docs:', {}], ['docs:   # la doc\n', {}], ['docs: {}\n', {}],
      ['"docs":\n  since: 2026-10-09\n', { since: '2026-10-09' }], ['docs: &d\n  since: 2026-10-09\n', { since: '2026-10-09' }],
    ];
    for (const [docs, reste] of cas) for (const suite of docs.endsWith('\n') ? ['', 'bounds: []   # vide\n'] : ['']) {
      const dir = gitRepo();
      writeFileSync(join(dir, 'cadence.yaml'), `# le mien\n${docs}${suite}`);
      expect((await jouer(dir, ['init'])).out, docs).toContain('docs.sync ajouté à la clé docs déjà là');
      const apres = lire(dir, 'cadence.yaml');
      const { sync, ...autres } = parse(apres).docs;
      expect([sync.length, autres], docs).toEqual([1, reste]);
      for (const c of `${docs}${suite}`.match(/#.*/g) ?? []) expect(apres).toContain(c);
      expect(readDocsConfig(join(dir, 'cadence.yaml')).sync, docs).toHaveLength(1);
      expect(docManques(dir, null)).toEqual([]);
    }
  });

  it('docs: que init ne réécrit pas (commentaire dans les accolades) : rien d\'écrit, la clé dite remplace l\'ancienne telle quelle', async () => {
    const dir = gitRepo();
    const docs = 'docs: { # la doc\n  since: 2026-10-09 }\n';
    writeFileSync(join(dir, 'cadence.yaml'), `${docs}bounds: []\n`);
    const r = await jouer(dir, ['init']);
    expect(r.code).toBe(0);
    const avant = lire(dir, 'cadence.yaml');
    expect(avant).toContain(docs);
    const cle = /toute la clé docs, par :\n(docs:\n(?: .*\n)+)/.exec(`${r.out}\n`)![1]!;
    writeFileSync(join(dir, 'cadence.yaml'), avant.replace(docs, () => cle));
    expect(docManques(dir, null)).toEqual([]);
    expect(parse(lire(dir, 'cadence.yaml'))).toMatchObject({ docs: { since: '2026-10-09' }, bounds: [] });
    // valeur qui n'est pas une table : rien d'écrit non plus
    expect(avecSync(dir, 'docs: README.md\n')).toBeNull();
  });

  it('aucun dossier de code reconnu : le rapport le dit, que la clé soit posée ou complétée ; un fichier nommé bin n\'en est pas un', async () => {
    const dit = 'aucun dossier de code reconnu, docs.sync vise src/**';
    for (const yaml of [null, ARTICLES]) {
      const dir = gitRepo();
      mkdirSync(join(dir, 'alfred'));
      writeFileSync(join(dir, 'bin'), '#!/bin/sh\n');
      if (yaml) writeFileSync(join(dir, 'cadence.yaml'), yaml);
      expect((await jouer(dir, ['init'])).out).toContain(dit);
      expect(readDocsConfig(join(dir, 'cadence.yaml')).sync[0]!.paths).not.toContain('bin/**');
      const avec = gitRepo();
      mkdirSync(join(avec, 'src'));
      if (yaml) writeFileSync(join(avec, 'cadence.yaml'), yaml);
      expect((await jouer(avec, ['init'])).out).not.toContain(dit);
    }
  });

  it('un lien README cassé, en boucle ou vers un dossier n\'est pas un README ; vers un fichier, si ; README.md passe avant README.fr.md', async () => {
    const dir = gitRepo();
    mkdirSync(join(dir, 'pages'));
    writeFileSync(join(dir, 'pages/accueil.md'), '# x\n');
    for (const cible of ['nexiste-pas', 'README.md', 'pages']) {
      symlinkSync(cible, join(dir, 'README.md'));
      expect(docManques(dir, null), cible).toContain('README');
      expect(poserReadme(dir, '# {{PROJET}}\n', 'demo'), cible).toContain('un dossier ou un lien sans fichier porte ce nom');
      rmSync(join(dir, 'README.md'));
    }
    symlinkSync('pages/accueil.md', join(dir, 'README.md'));
    writeFileSync(join(dir, 'README.fr.md'), '# x\n');
    expect(readmeDe(dir)).toBe('README.md');
  });

  it('un projet dont le nom commence par un tiret : le cd du geste marche', async () => {
    const lead = tempDir();
    await commeAlfred(lead, '-tiret', 'tiret');
    const { doc } = await jouer(lead, ['lead', 'tour']);
    const cd = /\((cd .*) && cadence init\)/.exec(doc[0]!)![1]!;
    expect(execFileSync('sh', ['-c', `${cd} && ls -d .cadence`], { cwd: lead, encoding: 'utf8' })).toBe('.cadence\n');
  });

  it('README.md apparu entre la lecture et l\'écriture : gardé, et dit ; un dossier de ce nom : init va au bout et dit quoi faire', async () => {
    const dir = gitRepo();
    // le gabarit est rempli juste après la lecture du dossier : c'est là qu'un autre écrit le sien
    const gabarit = { replace: () => { writeFileSync(join(dir, 'README.md'), 'le sien\n'); return 'le nôtre\n'; } } as unknown as string;
    expect(poserReadme(dir, gabarit, 'demo')).toBe('README.md : apparu pendant cadence init, gardé');
    expect(lire(dir, 'README.md')).toBe('le sien\n');

    const autre = gitRepo();
    mkdirSync(join(autre, 'README.md'));
    const r = await jouer(autre, ['init']);
    expect(r.out).toContain("README.md : un dossier ou un lien sans fichier porte ce nom, rien d'écrit ; à renommer ou retirer, puis rejouer cadence init");
    expect(readDocsConfig(join(autre, 'cadence.yaml')).sync).toHaveLength(1);
    renameSync(join(autre, 'README.md'), join(autre, 'lisez-moi'));
    expect((await jouer(autre, ['init'])).out).toContain('README.md : posé, à remplir');
    expect(docManques(autre, null)).toEqual([]);
  });

  it('un dossier de lead hors git ne reçoit ni README ni docs.sync', async () => {
    const dir = tempDir();
    expect((await jouer(dir, ['init'])).code).toBe(0);
    expect(existsSync(join(dir, 'README.md'))).toBe(false);
    expect(parse(lire(dir, 'cadence.yaml'))).not.toHaveProperty('docs');
    // une clé docs: déjà là n'y est pas complétée non plus
    const avec = tempDir();
    writeFileSync(join(avec, 'cadence.yaml'), ARTICLES);
    await jouer(avec, ['init']);
    expect(parse(lire(avec, 'cadence.yaml')).docs).toEqual(parse(ARTICLES).docs);
  });
});
