// L963 : la porte d'un lot qui change un verrou de dépendances (package-lock.json) joue sur des node_modules installés depuis ce verrou.
// Vécu finance L168 (29-11) : porte verte, CI rouge sur react-router 1.170 — les écarts de versions lus par la porte ne disaient rien, la CI a joué npm ci.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { verifyGate } from '../src/verify/verify-gate.js';
import { remettreANiveau } from '../scripts/environnement-porte.mjs';
import { environnementDuRun } from '../scripts/environnement-run.mjs';
import { MARQUE, marquer, referenceParDefaut, verrouChange } from '../scripts/verrou-lot.mjs';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const lockfile = (paquets: Record<string, string>) =>
  JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'x' }, ...Object.fromEntries(Object.entries(paquets).map(([n, v]) => [`node_modules/${n}`, { version: v }])) } });

const EN_DESACCORD = 'npm error `npm ci` can only install packages when your package.json and package-lock.json or npm-shrinkwrap.json are in sync.\n'
  + 'npm error Missing: @tanstack/react-router@1.170.0 from lock file';

/** Un faux `npm` seul devant /usr/bin : `npm ci` note son dossier, puis refait node_modules d'après package-lock.json, ou échoue avec `echec` en sortie. */
function fauxNpm(echec?: string): { env: Record<string, string | undefined>; appels: () => string[] } {
  const bin = join(tempDir(), 'bin'), log = join(bin, 'npm.log');
  mkdirSync(bin);
  const corps = echec !== undefined
    ? `rm -rf node_modules && mkdir node_modules\ncat <<'FIN' >&2\n${echec}\nFIN\nexit 1\n`
    : 'rm -rf node_modules && mkdir node_modules && cp package-lock.json node_modules/.package-lock.json\n';
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$PWD $*" >> ${log}\n${corps}`);
  chmodSync(join(bin, 'npm'), 0o755);
  return { env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` }, appels: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []) };
}

/**
 * Un dépôt dont main porte react-router 1.160.0 au verrou, et une branche de lot qui monte le verrou à 1.170.0. node_modules dit à jour du verrou
 * du lot (node_modules/.package-lock.json, comme après un « npm install » de la session) : les écarts de versions ne voient rien.
 */
function lotQuiMonte(): { repo: string; sha: string } {
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: "true"\n');
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'x' }));
  writeFileSync(join(repo, 'package-lock.json'), lockfile({ '@tanstack/react-router': '1.160.0' }));
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'init');
  git(repo, 'checkout', '-qb', 'lot');
  writeFileSync(join(repo, 'package-lock.json'), lockfile({ '@tanstack/react-router': '1.170.0' }));
  git(repo, 'commit', '-qam', 'monte react-router');
  mkdirSync(join(repo, 'node_modules'));
  writeFileSync(join(repo, 'node_modules', '.package-lock.json'), lockfile({ '@tanstack/react-router': '1.170.0' }));
  return { repo, sha: git(repo, 'rev-parse', 'HEAD') };
}

describe('remettreANiveau : verrou changé par le lot (L963)', () => {
  it('verrou changé contre main, versions dites à jour : npm ci joué, ligne qui le dit, node_modules marqué ; la porte suivante ne le rejoue pas', () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm();
    const r = remettreANiveau({ qui: 'porte du run', racine: repo, env: npm.env, node: null, reference: 'main' });
    expect(npm.appels()).toEqual([`${repo} ci`]);
    expect(r.problemes).toEqual([]);
    expect(r.remis).toEqual([{ dossier: repo, ecarts: 0, ms: expect.any(Number) }]);
    expect(r.lignes).toHaveLength(1);
    expect(r.lignes[0]).toMatch(new RegExp(`^porte du run : \\./package-lock\\.json changé par le lot \\(contre main\\) : npm ci joué dans ${repo} `
      + '\\(\\d+,\\d s\\), la porte joue sur les node_modules de ce verrou$'));
    expect(existsSync(join(repo, 'node_modules', MARQUE))).toBe(true);
    const encore = remettreANiveau({ qui: 'porte du run', racine: repo, env: npm.env, node: null, reference: 'main' });
    expect(npm.appels()).toHaveLength(1);
    expect(encore).toEqual({ problemes: [], remis: [], lignes: [] });
  });

  it('verrou identique à la référence : pas de npm ci, même sans marque', () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm();
    git(repo, 'branch', '-f', 'cible', 'lot');
    const r = remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'cible' });
    expect(npm.appels()).toEqual([]);
    expect(r).toEqual({ problemes: [], remis: [], lignes: [] });
  });

  it('sans référence ou référence inconnue : rien de plus qu\'avant (écarts de versions seuls)', () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm();
    expect(remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null }).remis).toEqual([]);
    expect(remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'inconnue' }).remis).toEqual([]);
    expect(npm.appels()).toEqual([]);
  });

  it('marque d\'un autre verrou (npm ci fait avant que le lot ne change le verrou) : npm ci rejoué', () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm();
    writeFileSync(join(repo, 'node_modules', MARQUE), 'empreinte-d-un-autre-verrou\n');
    remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'main' });
    expect(npm.appels()).toEqual([`${repo} ci`]);
  });

  it('npm ci refuse le verrou du lot (désaccord avec package.json) : cause rendue, marquée verrouRefuse, remise à niveau qui dit de corriger le lot', () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm(EN_DESACCORD);
    const r = remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'main' });
    expect(r.problemes).toHaveLength(1);
    expect(r.problemes[0].verrouRefuse).toBe(true);
    expect(r.problemes[0].probleme).toMatch(/^npm ci a échoué dans \. \(code 1, \d+,\d s\), joué par la porte parce que \.\/package-lock\.json changé par le lot \(contre main\)/);
    expect(r.problemes[0].probleme).toContain('| npm error Missing: @tanstack/react-router@1.170.0 from lock file');
    expect(r.problemes[0].remede).toContain('npm install dans ., puis commiter package.json et package-lock.json ensemble');
    expect(existsSync(join(repo, 'node_modules', MARQUE))).toBe(false);
  });

  it('npm ci en échec réseau sur le verrou du lot : pas un refus du verrou (environnement, pas rouge du lot)', () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm('npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org failed');
    const r = remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'main' });
    expect(r.problemes).toHaveLength(1);
    expect(r.problemes[0].verrouRefuse).toBeUndefined();
  });
});

describe('porte du run : environnementDuRun (L963)', () => {
  const run = (repo: string) => ({ id: 'r1', worktree: repo, cible: 'main' });

  it('verrou du lot refusé par npm ci : une porte rouge du lot (la session corrige), pas un environnement périmé', () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm(EN_DESACCORD);
    const r = environnementDuRun(run(repo), () => {}, null, npm.env);
    expect(r.vieux).toBeNull();
    expect(r.rouge).toContain('porte du run : le package-lock.json du lot est refusé par npm ci, comme il le sera en CI (L963)');
    expect(r.rouge).toContain('Missing: @tanstack/react-router@1.170.0 from lock file');
    expect(r.rouge).toContain('npm install dans ce dossier');
  });

  it('échec réseau : environnement périmé rendu au lead, comme avant', () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm('npm error code ENOTFOUND');
    const r = environnementDuRun(run(repo), () => {}, null, npm.env);
    expect(r.rouge).toBeNull();
    expect(r.vieux).toContain('porte du run : environnement périmé');
  });

  it('verrou changé et npm ci réussi : ni rouge ni périmé, la ligne au journal ; un refus du registre passe tel quel sans npm ci', () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm(), lignes: string[] = [];
    expect(environnementDuRun(run(repo), (l) => lignes.push(l), 'refus du registre', npm.env)).toEqual({ vieux: null, rouge: 'refus du registre' });
    expect(npm.appels()).toEqual([]);
    expect(environnementDuRun(run(repo), (l) => lignes.push(l), null, npm.env)).toEqual({ vieux: null, rouge: null });
    expect(npm.appels()).toEqual([`${repo} ci`]);
    expect(lignes.join('\n')).toContain('changé par le lot (contre main)');
  });
});

describe('verify --gate (L963)', () => {
  async function gate(repo: string, sha: string, env: Record<string, string | undefined>) {
    const lines: string[] = [];
    const f = join(repo, 'cadence.yaml');
    const code = await verifyGate({ repo, sha, config: readPorteConfig(f), verify: readVerifyConfig(f), out: (l) => lines.push(l), env });
    return { code, text: lines.join('\n') };
  }

  it('branche dont le verrou diffère de main : npm ci joué avant la porte (dans la copie jetable, L1008), puis vert', async () => {
    const { repo, sha } = lotQuiMonte(), npm = fauxNpm();
    const r = await gate(repo, sha, npm.env);
    expect(npm.appels()).toEqual([expect.stringMatching(/cadence-verify-[^/]+ ci$/)]);
    expect(r.code).toBe(0);
    expect(r.text).toContain('package-lock.json changé par le lot (contre main) : npm ci joué');
  });

  it('verrou du lot refusé par npm ci : rien n\'est joué (code 2), la cause et le geste dits', async () => {
    const { repo, sha } = lotQuiMonte(), npm = fauxNpm(EN_DESACCORD);
    const r = await gate(repo, sha, npm.env);
    expect(r.code).toBe(2);
    expect(r.text).toContain('changé par le lot (contre main)');
    expect(r.text).toContain('npm install dans ., puis commiter package.json et package-lock.json ensemble');
    expect(r.text).not.toMatch(/✓|✗/);
  });
});

describe('verrou-lot.mjs', () => {
  it('referenceParDefaut : origin/main avant main, null hors d\'un dépôt', () => {
    const { repo } = lotQuiMonte();
    expect(referenceParDefaut(repo)).toBe('main');
    git(repo, 'update-ref', 'refs/remotes/origin/main', 'main');
    expect(referenceParDefaut(repo)).toBe('origin/main');
    expect(referenceParDefaut(tempDir())).toBeNull();
  });

  it('verrouChange : un dossier sans node_modules n\'est pas jugé ; un verrou absent à la référence est changé', () => {
    const { repo } = lotQuiMonte();
    expect(verrouChange(repo, repo, 'main')).toBe('main');
    const neuf = join(repo, 'web');
    mkdirSync(join(neuf, 'node_modules'), { recursive: true });
    writeFileSync(join(neuf, 'package-lock.json'), lockfile({}));
    expect(verrouChange(repo, neuf, 'main')).toBe('main');
    const sansNm = join(repo, 'api');
    mkdirSync(sansNm);
    writeFileSync(join(sansNm, 'package-lock.json'), lockfile({}));
    expect(verrouChange(repo, sansNm, 'main')).toBeNull();
  });

  it('marquer : la marque d\'un node_modules copié par liens durs (worktree d\'un run) n\'est jamais écrite à travers le lien', () => {
    const { repo } = lotQuiMonte(), copie = join(tempDir(), 'copie');
    writeFileSync(join(repo, 'node_modules', MARQUE), 'marque de l\'arbre principal\n');
    mkdirSync(copie);
    writeFileSync(join(copie, 'package-lock.json'), lockfile({ a: '1.0.0' }));
    execFileSync('cp', ['-al', join(repo, 'node_modules'), join(copie, 'node_modules')]);
    marquer(copie);
    expect(readFileSync(join(repo, 'node_modules', MARQUE), 'utf8')).toBe('marque de l\'arbre principal\n');
    expect(readFileSync(join(copie, 'node_modules', MARQUE), 'utf8')).toMatch(/^[0-9a-f]{64}\n$/);
  });
});

/** Revue L963 (majeur) : le lot monte react-router dans le verrou sans npm install ; node_modules reste en 1.160.0 : un écart. */
function lotSansInstall(): { repo: string; sha: string } {
  const { repo, sha } = lotQuiMonte();
  writeFileSync(join(repo, 'node_modules', '.package-lock.json'), lockfile({ '@tanstack/react-router': '1.160.0' }));
  return { repo, sha };
}
const RESEAU = 'npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org failed';

describe('revue L963 (majeur) : verrou du lot avec écart de versions', () => {
  it('npm ci refuse le verrou : verrouRefuse aussi, la remise à niveau dit de corriger le lot', () => {
    const { repo } = lotSansInstall(), npm = fauxNpm(EN_DESACCORD);
    const r = remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'main' });
    expect(npm.appels()).toEqual([`${repo} ci`]);
    expect(r.problemes).toHaveLength(1);
    expect(r.problemes[0].verrouRefuse).toBe(true);
    expect(r.problemes[0].probleme).toContain('1 écart(s) : @tanstack/react-router 1.160.0 installé, 1.170.0 au lockfile');
    expect(r.problemes[0].remede).toContain('npm install dans ., puis commiter package.json et package-lock.json ensemble');
  });

  it('échec réseau : pas un refus du verrou', () => {
    const { repo } = lotSansInstall(), npm = fauxNpm(RESEAU);
    expect(remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'main' }).problemes[0].verrouRefuse).toBeUndefined();
  });

  it('écart sur un verrou identique à la référence, npm ci qui refuse : pas un rouge du lot, remise à niveau npm ci seule', () => {
    const { repo } = lotSansInstall(), npm = fauxNpm(EN_DESACCORD);
    git(repo, 'branch', '-f', 'cible', 'lot');
    const r = remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'cible' });
    expect(r.problemes[0].verrouRefuse).toBeUndefined();
    expect(r.problemes[0].remede).toBe(`cd ${repo} && npm ci`);
  });

  it('npm ci réussi : la ligne dit l\'écart et le verrou changé', () => {
    const { repo } = lotSansInstall(), npm = fauxNpm();
    const r = remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'main' });
    expect(r.lignes[0]).toContain('q : ./node_modules en retard sur ./package-lock.json (1 écart(s)), ./package-lock.json changé par le lot (contre main) : npm ci joué');
  });

  it('dans cadence run : une porte rouge du lot, pas un environnement périmé', () => {
    const { repo } = lotSansInstall(), npm = fauxNpm(EN_DESACCORD);
    const r = environnementDuRun({ id: 'r1', worktree: repo, cible: 'main' }, () => {}, null, npm.env);
    expect(r.vieux).toBeNull();
    expect(r.rouge).toContain('porte du run : le package-lock.json du lot est refusé par npm ci');
  });

  it('verify --gate : la remise à niveau dit npm install puis commiter les deux fichiers', async () => {
    const { repo, sha } = lotSansInstall(), npm = fauxNpm(EN_DESACCORD), lines: string[] = [], f = join(repo, 'cadence.yaml');
    const code = await verifyGate({ repo, sha, config: readPorteConfig(f), verify: readVerifyConfig(f), out: (l) => lines.push(l), env: npm.env });
    expect(code).toBe(2);
    expect(lines.join('\n')).toContain('npm install dans ., puis commiter package.json et package-lock.json ensemble');
  });
});

describe('revue L963 : la marque tient au node_modules installé, jamais au seul verrou', () => {
  const gateCopie = (repo: string, env: Record<string, string | undefined>) => {
    const sha = git(repo, 'rev-parse', 'HEAD'), f = join(repo, 'cadence.yaml'), l: string[] = [];
    return verifyGate({ repo, sha, config: readPorteConfig(f), verify: readVerifyConfig(f), out: (x) => l.push(x), env }).then((code) => ({ code, text: l.join('\n') }));
  };
  const enCopie = (repo: string) => {
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: "true"\nverify:\n  inPlace: false\n');
    git(repo, 'commit', '-qam', 'copie');
  };

  it('copie jetable : l\'arbre principal ne vient pas de ce verrou, chaque porte y rejoue npm ci ; aucune marque hors de node_modules', async () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm();
    enCopie(repo);
    const r1 = await gateCopie(repo, npm.env);
    expect(r1.code).toBe(0);
    expect(r1.text).toContain('copie jetable');
    expect(npm.appels()).toHaveLength(1);
    expect(npm.appels()[0]).not.toBe(`${repo} ci`); // joué dans la copie, pas dans l'arbre principal
    expect(existsSync(join(repo, 'node_modules', MARQUE))).toBe(false);
    const r2 = await gateCopie(repo, npm.env);
    expect(r2.code).toBe(0);
    expect(npm.appels()).toHaveLength(2);
    expect(readdirSync(join(repo, '.git')).filter((x) => x.startsWith('cadence-verrou'))).toEqual([]);
  });

  it('copie jetable d\'un arbre principal installé par la porte depuis ce verrou : sa marque suit node_modules, npm ci pas rejoué', async () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm();
    enCopie(repo);
    remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'main' });
    expect(npm.appels()).toEqual([`${repo} ci`]);
    expect((await gateCopie(repo, npm.env)).code).toBe(0);
    expect(npm.appels()).toHaveLength(1);
  });

  it('un autre worktree du dépôt au même verrou, sans marque dans son node_modules : verrou changé, npm ci joué', () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm(), autre = join(tempDir(), 'autre');
    remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'main' });
    git(repo, 'worktree', 'add', '-q', '--detach', autre, 'HEAD');
    mkdirSync(join(autre, 'node_modules'));
    writeFileSync(join(autre, 'node_modules', '.package-lock.json'), lockfile({ '@tanstack/react-router': '1.170.0' }));
    expect(verrouChange(autre, autre, 'main')).toBe('main');
    expect(remettreANiveau({ qui: 'q', racine: autre, env: npm.env, node: null, reference: 'main' }).remis).toHaveLength(1);
    expect(npm.appels()).toEqual([`${repo} ci`, `${autre} ci`]);
  });

  it('npm install fait après la marque (node_modules/.package-lock.json réécrit), même verrou : la marque ne vaut plus', () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm();
    remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'main' });
    expect(verrouChange(repo, repo, 'main')).toBeNull();
    writeFileSync(join(repo, 'node_modules', '.package-lock.json'), lockfile({ '@tanstack/react-router': '1.170.0', extra: '1.0.0' }));
    expect(verrouChange(repo, repo, 'main')).toBe('main');
  });

  it('package.json changé après la marque, même verrou : npm ci rejoué', () => {
    const { repo } = lotQuiMonte(), npm = fauxNpm();
    remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'main' });
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'x', description: 'autre' }));
    remettreANiveau({ qui: 'q', racine: repo, env: npm.env, node: null, reference: 'main' });
    expect(npm.appels()).toHaveLength(2);
  });
});
