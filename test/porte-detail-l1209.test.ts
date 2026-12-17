// L1209 (issue #84) : une étape rouge de verify --gate sans test nommé écrit sa sortie entière dans un fichier détail, à côté de l'état du dépôt,
// et en imprime le chemin ; --garder garde la copie jetable au rouge et en imprime le chemin.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { verifyGate } from '../src/verify/verify-gate.js';
import { DETAIL_DIR, DETAIL_KEEP } from '../src/verify/verify-gate-detail.js';
import { sharedStateDir } from '../src/session/state.js';
import { fakeRemote } from './fake-ssh.js';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

// Les copies gardées vivent hors des dossiers de test (tmpdir) : retirées ici, comme un utilisateur le ferait avec la commande imprimée.
const gardees: { repo: string; dir: string }[] = [];
afterEach(() => {
  for (const g of gardees.splice(0)) {
    try {
      git(g.repo, 'worktree', 'remove', '--force', g.dir);
    } catch {
      // déjà retirée
    }
  }
  cleanupTempDirs();
});

function project(yaml: string, verify = '  inPlace: false\n'): { repo: string; sha: string } {
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), `${yaml}verify:\n${verify}`);
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  return { repo, sha: git(repo, 'rev-parse', 'HEAD') };
}

async function gate(repo: string, sha: string, o: { garder?: boolean; now?: () => Date; env?: Record<string, string | undefined> } = {}) {
  const lines: string[] = [];
  const cfg = join(repo, 'cadence.yaml');
  const code = await verifyGate({ repo, sha, config: readPorteConfig(cfg), verify: readVerifyConfig(cfg), out: (l) => lines.push(l), garder: o.garder, now: o.now, env: o.env });
  const copie = lines.join('\n').match(/copie jetable gardée au rouge \(--garder\) : (\S+)/)?.[1];
  if (copie) gardees.push({ repo, dir: copie });
  return { code, lines, text: lines.join('\n'), copie };
}

const detailDir = (repo: string) => join(sharedStateDir(repo), DETAIL_DIR);
const details = (repo: string) => (existsSync(detailDir(repo)) ? readdirSync(detailDir(repo)).sort() : []);
const printed = (text: string): string[] => [...text.matchAll(/sortie entière de l'étape \(\d+ ligne\(s\)\) : (\S+)/g)].map((m) => m[1]);

describe('L1209 — la sortie entière d\'une étape rouge sans test nommé', () => {
  it('étape rouge de 50 lignes sans nom de test : le fichier tient les 50 lignes, son chemin est imprimé, la copie est présente au rouge (--garder)', async () => {
    const { repo, sha } = project('porte:\n  test: "seq 1 50; exit 1"\n');
    const r = await gate(repo, sha, { garder: true });
    expect(r.code).toBe(1);
    // les 10 dernières lignes restent imprimées, le reste est dans le fichier
    expect(r.text).toContain('  | 50');
    expect(r.text).not.toContain('  | 40\n');
    const [file] = printed(r.text);
    expect(file).toBeDefined();
    expect(r.text).toContain("sortie entière de l'étape (50 ligne(s))");
    expect(file.startsWith(detailDir(repo))).toBe(true);
    expect(readFileSync(file, 'utf8').split('\n').filter(Boolean)).toEqual(Array.from({ length: 50 }, (_, i) => String(i + 1)));
    // la copie : gardée, son chemin imprimé, encore un worktree du dépôt, au sha
    expect(r.copie).toBeDefined();
    expect(existsSync(join(r.copie!, 'cadence.yaml'))).toBe(true);
    expect(git(r.copie!, 'rev-parse', 'HEAD')).toBe(sha);
    expect(git(repo, 'worktree', 'list', '--porcelain')).toContain(r.copie!);
    expect(r.text).toContain(`worktree remove --force ${r.copie}`);
    // la ligne de la copie vient avant la ligne de verdict, qui reste la dernière
    expect(r.lines.at(-1)).toMatch(/: rouge \(1 étape sur 1\)$/);
  });

  it('sans --garder : la copie est retirée au rouge et la sortie dit comment la garder ; le fichier détail est écrit quand même', async () => {
    const { repo, sha } = project('porte:\n  test: "seq 1 50; exit 1"\n');
    const r = await gate(repo, sha);
    expect(r.code).toBe(1);
    expect(r.copie).toBeUndefined();
    expect(r.text).toContain('copie jetable retirée ; --garder la garde au rouge');
    expect(git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length).toBe(1);
    expect(printed(r.text)).toHaveLength(1);
    expect(details(repo)).toHaveLength(1);
  });

  it('vert, même avec --garder : ni fichier détail ni copie gardée, aucune ligne de copie', async () => {
    const { repo, sha } = project('porte:\n  test: "seq 1 50"\n');
    const r = await gate(repo, sha, { garder: true });
    expect(r.code).toBe(0);
    expect(r.copie).toBeUndefined();
    expect(r.text).not.toContain('copie jetable retirée');
    expect(details(repo)).toEqual([]);
  });

  it('un rouge qui nomme ses tests n\'écrit pas de fichier détail (la liste des tests suffit)', async () => {
    const { repo, sha } = project(`porte:\n  test: "printf ' FAIL  test/a.test.ts > une règle\\\\n'; exit 1"\n`);
    const r = await gate(repo, sha);
    expect(r.code).toBe(1);
    expect(r.text).toContain('test/a.test.ts > une règle');
    expect(printed(r.text)).toEqual([]);
    expect(details(repo)).toEqual([]);
  });

  it('build et tests rouges sans nom : un fichier par étape, chacun avec sa propre sortie', async () => {
    const { repo, sha } = project('porte:\n  build: "echo sortie-build; exit 2"\n  test: "echo sortie-tests; exit 1"\n');
    const r = await gate(repo, sha);
    const files = printed(r.text);
    expect(files).toHaveLength(2);
    expect(readFileSync(files[0], 'utf8')).toBe('sortie-build\n');
    expect(readFileSync(files[1], 'utf8')).toBe('sortie-tests\n');
  });
});

describe('L1209 — deux portes à la suite, données périmées, écriture impossible (D-87)', () => {
  it('deux portes rouges du même sha à la même heure : deux fichiers distincts, le premier n\'est pas écrasé par le second', async () => {
    const compteur = join(tempDir(), 'n');
    writeFileSync(compteur, '0');
    const { repo, sha } = project(`porte:\n  test: "n=$(($(cat ${compteur}) + 1)); echo $n > ${compteur}; echo passage-$n; exit 1"\n`);
    const now = () => new Date('2026-12-17T12:00:00Z'); // même horodatage aux deux passages
    const a = printed((await gate(repo, sha, { now })).text);
    const b = printed((await gate(repo, sha, { now })).text);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0]).not.toBe(b[0]);
    expect(readFileSync(a[0], 'utf8')).toBe('passage-1\n');
    expect(readFileSync(b[0], 'utf8')).toBe('passage-2\n');
  });

  it(`au-delà de ${DETAIL_KEEP} fichiers, les plus anciens partent — jamais celui qui vient d'être écrit, même daté avant les autres`, async () => {
    const { repo, sha } = project('porte:\n  test: "echo boom; exit 1"\n');
    mkdirSync(detailDir(repo), { recursive: true });
    const anciens = Array.from({ length: DETAIL_KEEP + 5 }, (_, i) => `2030-01-01T00-00-${String(i).padStart(2, '0')}-000Z-aaaaaaa-tests-1-0000000${i % 10}.txt`);
    for (const n of anciens) writeFileSync(join(detailDir(repo), n), 'vieux\n');
    // une horloge en retard : le nouveau fichier se trie avant tous les autres
    const r = await gate(repo, sha, { now: () => new Date('2000-01-01T00:00:00Z') });
    const [file] = printed(r.text);
    expect(readFileSync(file, 'utf8')).toBe('boom\n');
    const restent = details(repo);
    expect(restent).toHaveLength(DETAIL_KEEP);
    expect(restent).toContain(file.slice(detailDir(repo).length + 1));
    expect(restent).toContain(anciens.at(-1));
    expect(restent).not.toContain(anciens[0]);
  });

  it('dossier détail impossible à écrire : la sortie le dit sans nommer de chemin, la porte reste rouge (code 1)', async () => {
    const { repo, sha } = project('porte:\n  test: "seq 1 50; exit 1"\n');
    writeFileSync(detailDir(repo), 'un fichier à la place du dossier');
    const r = await gate(repo, sha);
    expect(r.code).toBe(1);
    expect(printed(r.text)).toEqual([]);
    expect(r.text).toMatch(/sortie entière de l'étape non écrite \(.+\) — seule la fin ci-dessus est gardée/);
    expect(r.text).toContain('  | 50');
  });

  it('porte sur l\'hôte, connexion perdue après l\'écriture du détail : le fichier de la tentative perdue est retiré, seul celui de la porte locale reste et c\'est lui qui est imprimé', async () => {
    const remote = fakeRemote();
    const { repo, sha } = project('porte:\n  build: "echo boom-$(pwd); exit 1"\n  test: "echo PERDU >/dev/null; true"\n  gate:\n    host: machine\n');
    remote.lose('PERDU');
    const r = await gate(repo, sha, { env: remote.env });
    expect(r.text).toContain('connexion perdue avec machine pendant la porte — rejouée en local');
    expect(r.code).toBe(1);
    const files = printed(r.text);
    expect(files).toHaveLength(1);
    expect(details(repo)).toEqual([files[0].slice(detailDir(repo).length + 1)]);
    expect(readFileSync(files[0], 'utf8')).toMatch(/cadence-verify-/); // la sortie de la copie locale, pas celle de l'hôte
  });

  it('porte sur l\'hôte, rouge, avec --garder : le fichier détail est écrit et la sortie dit que --garder est sans effet', async () => {
    const remote = fakeRemote();
    const { repo, sha } = project('porte:\n  test: "seq 1 50; exit 1"\n  gate:\n    host: machine\n');
    const r = await gate(repo, sha, { env: remote.env, garder: true });
    expect(r.code).toBe(1);
    expect(r.text).toContain("porte jouée sur l'hôte machine");
    expect(r.text).toContain('--garder sans effet, la porte a joué sur l\'hôte');
    expect(r.copie).toBeUndefined();
    expect(readFileSync(printed(r.text)[0], 'utf8').split('\n').filter(Boolean)).toHaveLength(50);
    // revue L1209 (défaut 1) : la ligne --garder vient avant le verdict de l'hôte, qui reste la dernière ligne (programmes qui lisent la dernière ligne)
    expect(r.lines.at(-1)).toMatch(/: rouge \(1 étape sur 1\)$/);
    const garder = r.lines.findIndex((l) => l.includes('--garder sans effet'));
    expect(garder).toBeGreaterThan(r.lines.findIndex((l) => l.includes("sortie entière de l'étape (50 ligne(s))")));
    expect(r.lines[garder]).toContain('fichier détail ci-dessus');
  });

  it.each([
    ['sans sortie', 'false'],
    ['qui nomme son test', `printf ' FAIL  test/a.test.ts > une règle\\n'; exit 1`],
  ])('porte sur l\'hôte, rouge %s, avec --garder : aucun fichier détail, et la ligne --garder n\'en cite aucun (revue L1209, second avis)', async (_, cmd) => {
    const remote = fakeRemote();
    const { repo, sha } = project(`porte:\n  test: "${cmd}"\n  gate:\n    host: machine\n`);
    const r = await gate(repo, sha, { env: remote.env, garder: true });
    expect(r.code).toBe(1);
    expect(details(repo)).toEqual([]);
    expect(r.text).toContain('--garder sans effet, la porte a joué sur l\'hôte (sa copie y est retirée)');
    expect(r.text).not.toContain('fichier détail');
    expect(r.lines.at(-1)).toMatch(/: rouge \(1 étape sur 1\)$/);
  });

  it('en place (verify.inPlace: true) avec --garder : rien n\'est retiré, la sortie le dit ; le fichier détail est écrit', async () => {
    const { repo, sha } = project('porte:\n  test: "seq 1 50; exit 1"\n', '  inPlace: true\n');
    const r = await gate(repo, sha, { garder: true });
    expect(r.code).toBe(1);
    expect(r.text).toContain('--garder sans effet, la porte a joué dans l\'arbre principal');
    expect(printed(r.text)).toHaveLength(1);
  });
});

describe('L1209 — porte en parties : la cause d\'une partie sans test nommé n\'est pas masquée par le test rouge d\'une autre (revue L1209, second avis)', () => {
  const parts = (api: string, web: string) => project(`porte:\n  test:\n    - { dir: api, run: "${api}" }\n    - { dir: web, run: "${web}" }\n`);
  const avecDossiers = (p: { repo: string; sha: string }) => {
    for (const d of ['api', 'web']) {
      mkdirSync(join(p.repo, d), { recursive: true });
      writeFileSync(join(p.repo, d, '.garde'), '');
    }
    git(p.repo, 'add', '.');
    git(p.repo, 'commit', '-q', '-m', 'parties');
    return { repo: p.repo, sha: git(p.repo, 'rev-parse', 'HEAD') };
  };
  const nomme = `printf ' FAIL  a.test.ts > cas\\\\n'; exit 1`;

  it('compilation rouge dans api (60 lignes), test nommé rouge dans web : le test est listé, la fin imprimée est celle d\'api, le fichier détail tient tout', async () => {
    const { repo, sha } = avecDossiers(parts('echo COMPILATION ERROR; seq 1 60; exit 1', nomme));
    const r = await gate(repo, sha);
    expect(r.code).toBe(1);
    expect(r.text).toContain('  - a.test.ts > cas');
    expect(r.text).toContain('(au moins un échec que la sortie ne rattache à aucun test : api)');
    // la fin imprimée est celle d'api (51 à 60), pas la fin de la sortie fusionnée, qui finit sur le test nommé de web
    expect(r.text).toContain('  | 51\n');
    expect(r.text).toContain('  | 60');
    expect(r.text).not.toMatch(/ {2}\| +FAIL/);
    const [file] = printed(r.text);
    expect(file).toBeDefined();
    const tout = readFileSync(file, 'utf8');
    expect(tout).toContain('COMPILATION ERROR');
    expect(tout).toContain('a.test.ts > cas');
  });

  it('les deux parties nomment leur test rouge : aucun fichier détail, aucune fin imprimée', async () => {
    const { repo, sha } = avecDossiers(parts(nomme.replace('a.test', 'b.test'), nomme));
    const r = await gate(repo, sha);
    expect(r.code).toBe(1);
    expect(r.text).toContain('  - a.test.ts > cas');
    expect(r.text).toContain('  - b.test.ts > cas');
    expect(r.text).not.toContain('  | ');
    expect(details(repo)).toEqual([]);
  });

  it('partie api rouge sans sortie, web nomme son test : rien à montrer pour api, aucun fichier détail', async () => {
    const { repo, sha } = avecDossiers(parts('exit 1', nomme));
    const r = await gate(repo, sha);
    expect(r.code).toBe(1);
    expect(r.text).toContain('parties rouges : api (code 1), web (code 1)');
    expect(details(repo)).toEqual([]);
  });
});

describe('L1209 — cadence verify --garder', () => {
  const io = (cwd: string) => {
    const lines: string[] = [];
    return { lines, io: { cwd, env: {}, out: (l: string) => lines.push(l), err: (l: string) => lines.push(l), now: () => new Date('2026-12-17T12:00:00Z') } };
  };

  it('--gate --garder : la copie est gardée au rouge, son chemin imprimé', async () => {
    const { repo, sha } = project('porte:\n  test: "seq 1 50; exit 1"\n');
    const c = io(repo);
    expect(await run(['verify', '--gate', '--garder', '--sha', sha], c.io)).toBe(1);
    const copie = c.lines.join('\n').match(/copie jetable gardée au rouge \(--garder\) : (\S+)/)?.[1];
    expect(copie).toBeDefined();
    gardees.push({ repo, dir: copie! });
    expect(existsSync(copie!)).toBe(true);
  });

  it('--garder sans --gate est refusé', async () => {
    const { repo } = project('porte:\n  test: "true"\n');
    const c = io(repo);
    expect(await run(['verify', '--garder'], c.io)).toBe(2);
    expect(c.lines.join('\n')).toContain('--garder ne va qu\'avec --gate');
  });
});
