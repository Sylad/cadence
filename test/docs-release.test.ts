// L1364 (D-153) — une version ne part pas avec une doc ou un schéma périmé : docs.release, cadence release, cadence docs confirm.
// Source des données : les documents et sources de ce dépôt (cadence.yaml, docs.release : README.md, docs/fonctionnement-lot-{light,dark}.svg, v2/src/run/**),
// rejoués dans un dépôt d'essai réel (git, tag, remote nu).
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { run } from '../src/cli.js';
import { ecrireConfirmation, lireConfirmations } from '../src/docsync/docs-release-file.js';
import { etatDocs, pendantDe } from '../src/docsync/docs-release.js';
import { readDocsConfig } from '../src/docsync/docs-config.js';
import { isPlanOnly } from '../src/plan/audit.js';
import { planLoader } from '../src/plan/plan-config.js';
import { releaseMarquee } from '../src/release/release.js';
import { entreeDuLot } from './changelog-section.js';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const DAY = '2027-01-01';
const AT = `${DAY}T10:00:00`;
const FICHIER = '.cadence/docs-release.yaml';
const CLAIR = 'docs/fonctionnement-lot-light.svg';
const SOMBRE = 'docs/fonctionnement-lot-dark.svg';
const RUN = 'v2/src/run/run.ts';
const CLE = `docs:
  release:
    - doc: docs/fonctionnement-lot-*.svg
      from: [v2/src/run/**]
    - doc: README.md
      from: [src/cli.ts]
`;
const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

async function cli(cwd: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd, env: { RAF_TODAY: DAY, CADENCE_HOME: join(cwd, '..', 'maison-absente') }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(AT) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const write = (dir: string, file: string, text: string) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
};
let tour = 0;
/** Un commit qui change ces fichiers. */
function change(dir: string, sujet: string, ...fichiers: string[]): string {
  for (const f of fichiers) write(dir, f, `${sujet} ${++tour}\n`);
  git(dir, 'add', '--', ...fichiers);
  commit(dir, sujet, AT);
  return git(dir, 'rev-parse', 'HEAD');
}
const commiter = (dir: string, sujet = 'docs: relus') => { git(dir, 'add', '-A'); commit(dir, sujet, AT); };

/** Le dépôt d'essai : 1.2.3 publiée (tag poussé), la clé docs.release, une entrée de changelog à publier. */
function depot(cle = CLE): string {
  const dir = gitRepo();
  const remote = tempDir();
  git(remote, 'init', '-q', '--bare');
  git(dir, 'remote', 'add', 'origin', remote);
  write(dir, 'package.json', `${JSON.stringify({ name: 'outil-essai', version: '1.2.3' }, null, 2)}\n`);
  write(dir, 'CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n\n### Added\n\n- A thing.\n\n## [1.2.3] - 2026-10-01\n\n### Fixed\n\n- Old.\n');
  write(dir, 'cadence.yaml', cle);
  for (const f of [CLAIR, SOMBRE, 'README.md', RUN, 'src/cli.ts']) write(dir, f, `${f}\n`);
  commiter(dir, 'chore: initial');
  git(dir, 'tag', 'v1.2.3');
  git(dir, 'push', '-q', 'origin', 'HEAD', 'v1.2.3');
  return dir;
}
const regles = [{ doc: ['docs/fonctionnement-lot-*.svg'], from: ['v2/src/run/**'] }];
const perimes = (dir: string, r = regles) => etatDocs(dir, r).perimes.map((p) => p.document);
const confirmer = (dir: string, doc: string, raison = 'relu contre v2/src/run/run.ts') => cli(dir, 'docs', 'confirm', doc, '--reason', raison);

describe('cadence release : arrêt sur un document périmé', () => {
  it('preuve de la fiche : arrêt sur un schéma périmé, passage après correction, passage après confirmation', async () => {
    const dir = depot();
    expect((await cli(dir, 'release', 'minor', '--dry-run')).out).toContain('1.2.3 → 1.3.0');
    const sha = change(dir, 'feat: nouvelle étape du run', RUN);
    const arret = await cli(dir, 'release', 'minor', '--dry-run');
    expect(arret.code).toBe(1);
    expect(arret.out).toContain(`${SOMBRE}, ${CLAIR}`);
    expect(arret.out).toContain(`sources : ${RUN}`);
    expect(arret.out).toContain(`${sha.slice(0, 9)} feat: nouvelle étape du run`);
    expect(arret.out).toContain('depuis v1.2.3');
    expect(arret.out).not.toContain('README.md');
    expect(arret.out).not.toContain('1.3.0');

    change(dir, 'docs: schéma corrigé', CLAIR, SOMBRE);
    const corrige = await cli(dir, 'release', 'minor', '--dry-run');
    expect([corrige.code, corrige.out]).toEqual([0, expect.stringContaining('1.2.3 → 1.3.0')]);

    change(dir, 'refactor: run', RUN);
    expect((await cli(dir, 'release', 'minor', '--dry-run')).code).toBe(1);
    for (const d of [CLAIR, SOMBRE]) expect((await confirmer(dir, d)).code).toBe(0);
    commiter(dir);
    const confirme = await cli(dir, 'release', 'minor', '--dry-run');
    expect([confirme.code, confirme.out]).toEqual([0, expect.stringContaining('1.2.3 → 1.3.0')]);
  });

  it('sans --dry-run : code 1, aucun fichier écrit, ni gel ni marque de publication', async () => {
    const dir = depot();
    change(dir, 'feat: run', RUN);
    const maison = tempDir();
    const out: string[] = [];
    const avant = readFileSync(join(dir, 'package.json'), 'utf8');
    const code = releaseMarquee({ rest: ['minor'], dryRun: false, root: dir, today: DAY, out: (l) => out.push(l), marque: { home: maison, now: () => new Date(AT) } });
    expect(code).toBe(1);
    expect(out.join('\n')).toContain('rien n\'est joué ni écrit');
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(avant);
    expect(git(dir, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(maison, 'publications'))).toBe(false);
  });

  it('sans la clé docs.release : rien de changé, même source modifiée', async () => {
    const dir = depot('docs:\n  sync: []\n');
    change(dir, 'feat: run', RUN);
    const r = await cli(dir, 'release', 'minor', '--dry-run');
    expect(r.code, r.err).toBe(0);
    expect(r.out).not.toContain('docs.release');
  });

  it('les commandes imprimées se tapent telles quelles d\'un sous-dossier, la raison mise ; la confirmation pas encore commitée est dite', async () => {
    const dir = depot();
    change(dir, 'feat: run', RUN);
    const sous = join(dir, 'v2', 'src');
    const lignes = (await cli(sous, 'release', 'minor', '--dry-run')).out.split('\n').map((l) => l.trim());
    const confirmations = lignes.filter((l) => l.startsWith('cadence docs confirm '));
    expect(confirmations).toHaveLength(2);
    for (const l of confirmations) {
      const [, doc, raison] = /^cadence docs confirm (\S+) --reason "(.*)"$/.exec(l)!;
      expect((await cli(sous, 'docs', 'confirm', doc!, '--reason', raison!)).err).toContain('avec tes mots');
      expect((await cli(sous, 'docs', 'confirm', doc!, '--reason', 'relu contre run.ts')).code).toBe(0);
    }
    const avant = await cli(sous, 'release', 'minor', '--dry-run');
    expect(avant.code).toBe(1);
    expect(avant.out).toContain(`déjà confirmé, pas encore commité : ${SOMBRE}, ${CLAIR}`);
    write(dir, 'autre.txt', 'indexé par ailleurs');
    git(dir, 'add', 'autre.txt');
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@e.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@e.invalid' };
    const c = spawnSync('sh', ['-c', lignes.find((l) => l.startsWith('git add'))!], { cwd: sous, encoding: 'utf8', env });
    expect(c.status, c.stderr).toBe(0);
    expect(git(dir, 'show', '--format=', '--name-only', 'HEAD')).toBe(FICHIER);
    expect(perimes(dir)).toEqual([]);
  });

  it('la reprise --suite s\'arrête aussi ; le commit de version et son tag provisoire ne comptent pas comme un changement de source', () => {
    const r = [{ doc: ['README.md'], from: ['package.json', 'src/**'] }];
    const dir = depot();
    write(dir, 'package.json', `${JSON.stringify({ name: 'outil-essai', version: '1.3.0' }, null, 2)}\n`);
    commiter(dir, 'release: 1.3.0');
    git(dir, 'tag', 'v1.3.0');
    expect(etatDocs(dir, r, '1.3.0').perimes).toEqual([]);
    expect(etatDocs(dir, r, '1.3.0').tag).toBe('v1.2.3');
    git(dir, 'tag', '-d', 'v1.3.0');
    const fix = change(dir, 'fix: cli', 'src/cli.ts');
    expect(etatDocs(dir, r, '1.3.0').perimes).toEqual([{ document: 'README.md', sources: ['src/cli.ts'], commits: [{ sha: fix, sujet: 'fix: cli' }] }]);
    const out: string[] = [];
    expect(releaseMarquee({ rest: [], suite: true, dryRun: false, root: dir, today: DAY, out: (l) => out.push(l) })).toBe(1);
    expect(out.join('\n')).toContain('README.md');
  });

  it('une confirmation tient de part et d\'autre du commit de version', async () => {
    const dir = depot('docs:\n  release:\n    - doc: README.md\n      from: [package.json, src/**]\n');
    const r = [{ doc: ['README.md'], from: ['package.json', 'src/**'] }];
    change(dir, 'feat: cli', 'src/cli.ts');
    await confirmer(dir, 'README.md');
    commiter(dir);
    write(dir, 'package.json', `${JSON.stringify({ name: 'outil-essai', version: '1.3.0' }, null, 2)}\n`);
    commiter(dir, 'release: 1.3.0');
    change(dir, 'fix: ailleurs', 'autre.txt');
    expect(etatDocs(dir, r, '1.3.0').perimes).toEqual([]);
    change(dir, 'fix: cli', 'src/cli.ts');
    expect(etatDocs(dir, r, '1.3.0').perimes).toHaveLength(1);
    expect((await confirmer(dir, 'README.md')).code).toBe(0);
    commiter(dir);
    expect(etatDocs(dir, r, '1.3.0').perimes).toEqual([]);
  });
});

describe('docs.release : ce qui compte comme périmé', () => {
  it('un document changé avant sa source reste périmé, après elle ou avec elle il est à jour', () => {
    const dir = depot();
    change(dir, 'docs: avant', CLAIR, SOMBRE);
    change(dir, 'feat: run', RUN);
    expect(perimes(dir)).toEqual([SOMBRE, CLAIR]);
    change(dir, 'docs: après', CLAIR, SOMBRE);
    expect(perimes(dir)).toEqual([]);
    change(dir, 'feat: run et schéma', RUN, CLAIR, SOMBRE);
    expect(perimes(dir)).toEqual([]);
  });

  it('un document changé sur une branche parallèle ne couvre pas la source ; la fusion elle-même ne compte pas comme un changement', () => {
    const dir = depot();
    const base = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD');
    git(dir, 'checkout', '-q', '-b', 'doc');
    change(dir, 'docs: en parallèle', CLAIR, SOMBRE);
    git(dir, 'checkout', '-q', base);
    const sha = change(dir, 'feat: run', RUN);
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e.invalid', 'merge', '-q', '--no-ff', '-m', 'fusion', 'doc'], { cwd: dir, stdio: 'ignore' });
    expect(etatDocs(dir, regles).perimes.map((p) => p.commits.map((c) => c.sha))).toEqual([[sha], [sha]]);
  });

  it('une source supprimée compte ; un fichier hors des motifs ou exclu par « ! » ne compte pas', () => {
    const dir = depot();
    change(dir, 'test: run', 'v2/src/run/run.test.ts', 'ailleurs.ts');
    expect(perimes(dir, [{ doc: [CLAIR], from: ['v2/src/run/**', '!**/*.test.ts'] }])).toEqual([]);
    git(dir, 'rm', '-q', RUN);
    commit(dir, 'feat: retiré', AT);
    expect(perimes(dir, [{ doc: [CLAIR], from: ['v2/src/run/**', '!**/*.test.ts'] }])).toEqual([SOMBRE, CLAIR]);
  });

  it('clair et sombre se changent ensemble : l\'un sans l\'autre met l\'autre dans la liste, le rattraper l\'en sort', () => {
    const dir = depot();
    for (const [change1, attendu] of [[CLAIR, SOMBRE], [SOMBRE, CLAIR]] as const) {
      change(dir, `docs: ${change1} seul`, change1);
      expect(etatDocs(dir, regles).perimes.map((p) => [p.document, p.pendant, p.sources])).toEqual([[attendu, change1, [change1]]]);
      change(dir, 'docs: l\'autre', attendu);
      expect(perimes(dir)).toEqual([]);
    }
  });

  it('un pendant confirmé sort de la liste ; un nouveau changement d\'un seul côté y remet l\'autre', async () => {
    const dir = depot();
    change(dir, 'docs: clair seul', CLAIR);
    expect((await confirmer(dir, SOMBRE, 'couleur propre au clair')).code).toBe(0);
    commiter(dir);
    expect(perimes(dir)).toEqual([]);
    change(dir, 'docs: sombre seul', SOMBRE);
    expect(perimes(dir)).toEqual([CLAIR]);
  });

  it('pendantDe : light/dark et clair/sombre entiers dans le nom, jamais un morceau de mot ni un pendant absent', () => {
    const tout = () => true;
    expect(['a/x-light.svg', 'a/x-dark.svg', 'x_clair.png', 'x.sombre.png', 'light.svg'].map((f) => pendantDe(f, tout))).toEqual(['a/x-dark.svg', 'a/x-light.svg', 'x_sombre.png', 'x.clair.png', 'dark.svg']);
    expect(['x-highlight.svg', 'lightning.svg', 'light/x.svg', 'README.md'].map((f) => pendantDe(f, tout))).toEqual([null, null, null, null]);
    expect(pendantDe('x-light.svg', () => false)).toBeNull();
  });

  it('un motif qui ne désigne aucun fichier est refusé en le nommant', async () => {
    const dir = depot(CLE.replace('README.md', 'LISEZMOI.md'));
    const r = await cli(dir, 'release', 'minor', '--dry-run');
    expect([r.code, r.err]).toEqual([2, expect.stringContaining('docs.release[1].doc « LISEZMOI.md »')]);
    expect(() => etatDocs(dir, [{ doc: [CLAIR], from: ['v2/src/rnu/**'] }])).toThrow('docs.release[0].from « v2/src/rnu/** »');
  });

  it('une clé mal écrite refuse la version, la nomme et dit quel fichier corriger', async () => {
    const r = await cli(depot('docs:\n  release:\n    - doc: README.md\n      form: [src/cli.ts]\n'), 'release', 'minor', '--dry-run');
    expect(r.code).toBe(2);
    expect(r.err).toContain('1.3.0 non publiée');
    expect(r.err).toContain('docs.release[0].form inconnu (attendu : doc, from) ; corriger cadence.yaml');
  });

  it('sans version publiée, toute l\'histoire compte et le message le dit', async () => {
    const dir = depot();
    git(dir, 'tag', '-d', 'v1.2.3');
    change(dir, 'feat: run', RUN);
    const r = await cli(dir, 'release', 'minor', '--dry-run');
    expect([r.code, r.out]).toEqual([1, expect.stringContaining('aucune version vX.Y.Z publiée')]);
  });
});

describe('cadence docs confirm', () => {
  it('note le sha relu, le jour et la raison ; un nouveau changement de source l\'annule, un autre commit non', async () => {
    const dir = depot();
    const sha = change(dir, 'feat: run', RUN);
    const r = await confirmer(dir, CLAIR, 'relu : « étapes » et # inchangés');
    expect(r.out).toContain(`git add :/${FICHIER}`);
    expect(lireConfirmations(readFileSync(join(dir, FICHIER), 'utf8')).get(CLAIR)).toMatchObject({ sha, date: DAY, reason: 'relu : « étapes » et # inchangés' });
    commiter(dir);
    change(dir, 'chore: ailleurs', 'ailleurs.ts');
    expect(perimes(dir)).toEqual([SOMBRE]);
    change(dir, 'feat: run encore', RUN);
    expect(perimes(dir)).toEqual([SOMBRE, CLAIR]);
  });

  it('garde les autres confirmations et les commentaires ; un fichier illisible est refusé, jamais écrasé', async () => {
    const dir = depot();
    change(dir, 'feat: run', RUN);
    await confirmer(dir, CLAIR);
    write(dir, FICHIER, `# note à la main\n${readFileSync(join(dir, FICHIER), 'utf8')}`);
    await confirmer(dir, SOMBRE);
    const texte = readFileSync(join(dir, FICHIER), 'utf8');
    expect([...lireConfirmations(texte).keys()]).toEqual([CLAIR, SOMBRE]);
    expect(texte).toContain('# note à la main');
    write(dir, FICHIER, 'a: [\n');
    expect((await confirmer(dir, CLAIR)).code).toBe(2);
    expect(readFileSync(join(dir, FICHIER), 'utf8')).toBe('a: [\n');
  });

  it('un sha tout en chiffres se relit en texte ; une entrée incomplète est refusée en la nommant', () => {
    const dir = tempDir();
    ecrireConfirmation(dir, CLAIR, { sha: '1234567890'.repeat(4), sources: '12e4', date: DAY, reason: 'relu' });
    expect(lireConfirmations(readFileSync(join(dir, FICHIER), 'utf8')).get(CLAIR)).toEqual({ sha: '1234567890'.repeat(4), sources: '12e4', date: DAY, reason: 'relu' });
    expect(() => lireConfirmations('README.md: { sha: "a", date: "2027-01-01", reason: "x" }')).toThrow('README.md sans « sources »');
  });

  it('refuse sans raison, sur un document non couvert, et tant que le document ou une source n\'est pas commité', async () => {
    const dir = depot();
    change(dir, 'feat: run', RUN);
    expect((await cli(dir, 'docs', 'confirm', CLAIR)).err).toContain('--reason');
    expect((await confirmer(dir, CLAIR, '  ')).code).toBe(2);
    expect((await confirmer(dir, 'src/cli.ts')).err).toContain(`ceux qui le sont : README.md, ${SOMBRE}, ${CLAIR}`);
    for (const f of [CLAIR, RUN, SOMBRE, 'v2/src/run/neuf.ts']) {
      write(dir, f, 'en cours');
      expect((await confirmer(dir, CLAIR)).err, f).toContain(`${f} pas encore commité`);
      git(dir, 'stash', 'push', '-u', '-q');
      git(dir, 'stash', 'drop', '-q');
    }
    expect(existsSync(join(dir, FICHIER))).toBe(false);
  });

  it('à jour : le dit et n\'écrit rien ; sans la clé, ou sous-commande inconnue : refusé', async () => {
    const dir = depot();
    const r = await confirmer(dir, CLAIR);
    expect([r.code, r.out, existsSync(join(dir, FICHIER))]).toEqual([0, expect.stringContaining('rien à confirmer'), false]);
    expect((await cli(dir, 'docs', 'infirmer', CLAIR, '--reason', 'x')).err).toContain('usage : cadence docs confirm');
    expect((await cli(dir, 'docs', 'confirm', CLAIR, SOMBRE, '--reason', 'x')).code).toBe(2);
    const sans = depot('docs:\n  sync: []\n');
    expect((await confirmer(sans, CLAIR)).err).toContain('pas de clé docs.release');
  });

  it('le chemin se donne aussi depuis le dossier courant ; un nom qui désigne deux documents est refusé', async () => {
    const dir = depot('docs:\n  release:\n    - doc: [README.md, docs/README.md]\n      from: [src/cli.ts]\n'.replace(', docs/README.md', ''));
    write(dir, 'docs/README.md', 'x');
    write(dir, 'cadence.yaml', 'docs:\n  release:\n    - doc: [README.md, docs/README.md, docs/fonctionnement-lot-light.svg]\n      from: [src/cli.ts]\n');
    commiter(dir, 'docs: deux');
    change(dir, 'feat: cli', 'src/cli.ts');
    expect((await confirmer(join(dir, 'docs'), 'fonctionnement-lot-light.svg')).code).toBe(0);
    expect((await confirmer(join(dir, 'docs'), 'README.md')).err).toContain('désigne README.md et docs/README.md');
  });

  it('un commit de confirmation seul est un commit de plan (sans lot, il n\'est pas orphelin) ; avec un autre fichier, non', () => {
    const dir = depot();
    writeFileSync(join(dir, 'cadence.yaml'), CLE);
    run(['init', '--project', 'demo', '--no-hook'], { cwd: dir, env: { RAF_TODAY: DAY }, out: () => {}, err: () => {}, now: () => new Date(AT) });
    commiter(dir, 'chore: plan');
    const seul = change(dir, 'docs: documents relus avant la version', FICHIER);
    const mele = change(dir, 'docs: documents relus avant la version', FICHIER, 'src/cli.ts');
    const plan = planLoader(dir)();
    expect([seul, mele].map((s) => isPlanOnly(s, plan, dir))).toEqual([true, false]);
  });
});

describe('docs.release de ce dépôt : clé, aide, doc, changelog et skill', () => {
  const REPO = join(import.meta.dirname, '..');
  const lire = (f: string) => readFileSync(join(REPO, f), 'utf8');

  it('README.md, chaque schéma de docs/ et les images de la salle sont couverts ; chaque motif désigne un fichier', () => {
    const etat = etatDocs(REPO, readDocsConfig(join(REPO, 'cadence.yaml')).release!);
    const images = git(REPO, 'ls-files', 'docs/*.svg', 'docs/*.png', 'docs/*.gif').split('\n').filter((f) => f.split('/').length === 2);
    expect(images).toContain('docs/salle-des-machines.gif');
    expect(etat.documents).toEqual(expect.arrayContaining(['README.md', ...images]));
  });

  it('l\'aide, le binaire, les pages, le fragment et le skill lead disent la commande et la clé', () => {
    const commande = 'cadence docs confirm <doc> --reason';
    expect(lire('src/cli.ts')).toContain(commande);
    expect(lire('bin/cadence.js')).toContain('\'docs\'');
    expect(lire('docs/releasing.md')).toContain('### Documents to reread\n');
    for (const f of ['docs/releasing.md', 'docs/config.md', 'docs/lead.md', 'skills/lead/SKILL.md']) expect(lire(f), f).toContain(commande);
    for (const t of [lire('docs/releasing.md'), lire('docs/config.md'), lire('skills/lead/SKILL.md'), entreeDuLot(REPO, 'L1364')]) expect(t).toContain('`docs.release`');
  });

  it('rien de propre au dossier de l\'auteur dans le code ni la doc de la commande', () => {
    const PROPRE = /\/home\/|sylva|developpeur|mini-blue|maritime|alfred|pandora/i;
    const section = lire('docs/releasing.md').split('### Documents to reread')[1]!.split('\n### ')[0]!;
    for (const t of [section, entreeDuLot(REPO, 'L1364'), ...['src/docsync/docs-release.ts', 'src/docsync/docs-release-file.ts', 'src/cli/docs-command.ts'].map(lire)]) expect(t).not.toMatch(PROPRE);
  });
});
