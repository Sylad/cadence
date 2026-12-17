// L1215 : un plan de plus d'1 Mo (raf.yaml à 1 048 680 octets le 17-12) cassait npm run service (« spawnSync git ENOBUFS ») et la release :
// execFileSync et spawnSync gardent 1 Mio de sortie par défaut. Tout appel synchrone de git passe par scripts/git-tampon.mjs (1 Gio, comme
// src/git.ts) ; le test de garde échoue si un execFileSync/spawnSync/execFile de git sans maxBuffer réapparaît dans src/ ou scripts/.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { GIT_MAX_BUFFER, gitSpawnSync, gitSync } from '../scripts/git-tampon.mjs';
import { checkLotsDone, mettreEnService } from '../scripts/mise-en-service.mjs';
import { run } from '../src/cli.js';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const DEUX_MO = 2 * 1024 * 1024;
afterAll(cleanupTempDirs);

/** Un plan d'au moins 2 Mo : L1 à Ln `done` (ou `statut`), titres longs, et un dernier lot `L7` du statut donné. */
function grosPlan(statutL7 = 'done'): string {
  const lignes = ['version: 1', 'project: "x"', 'prefix: L', 'lots:'];
  const titre = 'x'.repeat(400);
  let taille = 0;
  for (let i = 100; taille < DEUX_MO; i++) {
    const l = `  - { id: L${i}, title: "${titre} ${i}", status: done, estimate: 1, created: 2026-10-01 }`;
    lignes.push(l);
    taille += l.length + 1;
  }
  lignes.push(`  - { id: L7, title: "le lot de la release", status: ${statutL7}, estimate: 1, created: 2026-10-01 }`);
  return `${lignes.join('\n')}\n`;
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: GIT_MAX_BUFFER }).trim();

/** Dépôt avec un plan de 2 Mo commité, puis un commit du lot L7. */
function depotAuGrosPlan(statutL7 = 'done'): string {
  const dir = gitRepo();
  mkdirSync(join(dir, '.cadence'));
  writeFileSync(join(dir, '.cadence/raf.yaml'), grosPlan(statutL7));
  git(dir, 'add', '.');
  commit(dir, 'plan: L7');
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  git(dir, 'add', 'a.txt');
  commit(dir, 'feat(L7): le travail');
  return dir;
}

describe('L1215 — scripts/git-tampon.mjs, l’aide git commun', () => {
  it('lit en entier une sortie de 2 Mo, là où execFileSync et spawnSync sans maxBuffer échouent (ENOBUFS)', () => {
    const dir = depotAuGrosPlan();
    const attendu = readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8');
    expect(attendu.length).toBeGreaterThan(DEUX_MO);
    // le défaut de node casse bien à cette taille : sans quoi ce test ne prouverait rien
    expect(() => execFileSync('git', ['show', 'HEAD:.cadence/raf.yaml'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })).toThrow(/ENOBUFS/);
    expect((spawnSync('git', ['show', 'HEAD:.cadence/raf.yaml'], { cwd: dir, encoding: 'utf8' }).error as NodeJS.ErrnoException | undefined)?.code).toBe('ENOBUFS');

    expect(gitSync(['show', 'HEAD:.cadence/raf.yaml'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })).toBe(attendu);
    const r = gitSpawnSync(['show', 'HEAD:.cadence/raf.yaml'], { cwd: dir, encoding: 'utf8' });
    expect(r.error).toBeUndefined();
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(attendu);
    // sans encodage : un Buffer entier
    expect(gitSync(['show', 'HEAD:.cadence/raf.yaml'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] }).length).toBe(Buffer.byteLength(attendu));
  });

  it('une option maxBuffer plus petite ne réduit pas la marge ; une plus grande est gardée', () => {
    const dir = depotAuGrosPlan();
    expect(gitSync(['show', 'HEAD:.cadence/raf.yaml'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 }).length).toBeGreaterThan(DEUX_MO);
    expect(gitSpawnSync(['show', 'HEAD:.cadence/raf.yaml'], { cwd: dir, encoding: 'utf8', maxBuffer: 1024 }).status).toBe(0);
    expect(GIT_MAX_BUFFER).toBe(1024 * 1024 * 1024);
  });

  it('une erreur de git reste une erreur : code de sortie et stderr intacts', () => {
    const dir = gitRepo();
    expect(() => gitSync(['show', 'HEAD:absent'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })).toThrow();
    const r = gitSpawnSync(['show', 'HEAD:absent'], { cwd: dir, encoding: 'utf8' });
    expect(r.status).not.toBe(0);
    expect(r.error).toBeUndefined();
  });
});

describe('L1215 — un plan de 2 Mo est lu par la mise en service et la release', () => {
  it('mise en service : checkLotsDone lit le plan de 2 Mo (git show HEAD:.cadence/raf.yaml) et laisse passer le lot rendu', () => {
    const dir = depotAuGrosPlan('done');
    expect(() => checkLotsDone(dir, 'HEAD', undefined)).not.toThrow();
  });

  it('mise en service : le lot pas rendu d’un plan de 2 Mo est refusé pour sa vraie raison, pas par ENOBUFS', () => {
    const dir = depotAuGrosPlan('todo');
    expect(() => checkLotsDone(dir, 'HEAD', undefined)).toThrow(/L7/);
    expect(() => checkLotsDone(dir, 'HEAD', undefined)).not.toThrow(/ENOBUFS/);
  });

  it('mise en service : mettreEnService met en service un commit dont le plan fait 2 Mo', () => {
    const dir = depotAuGrosPlan('done');
    mkdirSync(join(dir, 'bin'));
    for (const b of ['raf.js', 'cadence.js']) writeFileSync(join(dir, 'bin', b), '');
    writeFileSync(join(dir, 'package.json'), '{ "name": "cadence-essai", "version": "0.0.0" }\n');
    git(dir, 'add', 'bin', 'package.json');
    commit(dir, 'feat(L7): les lanceurs');
    const root = join(tempDir(), 'share');
    const r = mettreEnService({
      repo: dir, rev: 'HEAD', root, binDir: join(tempDir(), 'bin'),
      install: (d: string) => { mkdirSync(join(d, 'dist')); writeFileSync(join(d, 'dist', 'cli.js'), ''); },
      inUse: () => new Set<string>(), launchDirs: [], modDir: join(tempDir(), 'mod'), syncMod: () => ({ updated: false }), gitHeadPublie: () => ({ raison: 'non publié (essai)' }),
    });
    expect(r.sha).toBe(git(dir, 'rev-parse', 'HEAD'));
  });

  it('release : cadence release patch prépare la version d’un dépôt dont le plan fait 2 Mo', () => {
    const dir = depotAuGrosPlan('done');
    const put = (f: string, t: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), t); };
    put('v2/bin/cadence2.js', "console.log(\"banc vert sur l'empreinte test\");\n");
    put('package.json', `${JSON.stringify({ name: 'acme-tool', version: '1.2.3' }, null, 2)}\n`);
    put('package-lock.json', `${JSON.stringify({ name: 'acme-tool', version: '1.2.3', lockfileVersion: 3, packages: { '': { name: 'acme-tool', version: '1.2.3' } } }, null, 2)}\n`);
    put('CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- A thing (L7).\n\n## [1.2.3] - 2026-10-01\n\n### Fixed\n\n- Old.\n');
    git(dir, 'add', '.');
    commit(dir, 'chore(L7): paquet');
    const out: string[] = [];
    const err: string[] = [];
    const code = run(['release', 'patch'], {
      cwd: dir, env: { RAF_TODAY: '2026-10-26' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-10-26T09:00:00'),
    }) as number;
    expect(err.join('\n')).not.toMatch(/ENOBUFS/);
    expect(code, err.join('\n')).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version).toBe('1.2.4');
  });
});

// ── la garde : aucun appel synchrone de git sans maxBuffer dans src/ ni scripts/ ──

/** Les fichiers de code de `dir`, récursivement. */
function fichiersDeCode(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === 'node_modules' ? [] : fichiersDeCode(p);
    return /\.(?:ts|mts|cts|js|mjs|cjs)$/.test(n) && !/\.d\.m?ts$/.test(n) ? [p] : [];
  });
}

/** Le texte sans ses commentaires (// et /* *\/), chaînes et gabarits laissés tels quels ; les positions sont gardées (commentaires blanchis). */
function sansCommentaires(s: string): string {
  let o = '';
  for (let i = 0; i < s.length;) {
    const c = s[i]!;
    if (c === '/' && s[i + 1] === '/') {
      const fin = s.indexOf('\n', i);
      const j = fin < 0 ? s.length : fin;
      o += ' '.repeat(j - i);
      i = j;
    } else if (c === '/' && s[i + 1] === '*') {
      const fin = s.indexOf('*/', i + 2);
      const j = fin < 0 ? s.length : fin + 2;
      o += s.slice(i, j).replace(/[^\n]/g, ' ');
      i = j;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += s[j] === '\\' ? 2 : 1;
      o += s.slice(i, j + 1);
      i = j + 1;
    } else {
      o += c;
      i++;
    }
  }
  return o;
}

/**
 * Les appels de git sans maxBuffer de `texte` : execFileSync/spawnSync/execFile('git', …) et execSync/exec('git …'), leurs arguments lus
 * jusqu'à la parenthèse fermante (sur plusieurs lignes) ; un appel passe s'il nomme maxBuffer (clé ou raccourci). spawn('git') n'a pas de
 * tampon (des flux) : il n'est pas cherché. Rend les numéros de ligne.
 */
function appelsSansTampon(texte: string): number[] {
  const s = sansCommentaires(texte);
  const re = /\b(?:execFileSync|spawnSync|execFile)\s*\(\s*(['"`])git\1\s*[,)]|\b(?:execSync|exec)\s*\(\s*(['"`])git\s/g;
  const lignes: number[] = [];
  for (let m = re.exec(s); m; m = re.exec(s)) {
    let prof = 0;
    let j = s.indexOf('(', m.index);
    for (; j < s.length; j++) {
      const c = s[j];
      if (c === "'" || c === '"' || c === '`') {
        let k = j + 1;
        while (k < s.length && s[k] !== c) k += s[k] === '\\' ? 2 : 1;
        j = k;
      } else if (c === '(' || c === '[' || c === '{') prof++;
      else if (c === ')' || c === ']' || c === '}') {
        prof--;
        if (prof === 0) break;
      }
    }
    // le contenu des chaînes est retiré : un « maxBuffer: » dans un argument de git n'est pas l'option
    const appel = s.slice(m.index, j + 1).replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, "''");
    if (!/\bmaxBuffer\s*[:,}]/.test(appel)) lignes.push(s.slice(0, m.index).split('\n').length);
  }
  return lignes;
}

describe('L1215 — la garde : un appel de git sans maxBuffer dans src/ ou scripts/ fait échouer ce test', () => {
  it('la recherche voit les formes d’appel (multi-ligne, guillemets doubles, execFile, execSync) et ignore commentaires et maxBuffer nommé', () => {
    expect(appelsSansTampon("execFileSync('git', ['log'], { cwd });")).toEqual([1]);
    expect(appelsSansTampon('x;\nconst r = spawnSync(\n  "git",\n  args,\n  { cwd, encoding: "utf8" },\n);')).toEqual([2]);
    expect(appelsSansTampon("execFile('git', ['-C', d], { timeout: 1 }, (e, o) => f(o));")).toEqual([1]);
    expect(appelsSansTampon('execSync(`git log --format=%H`, { cwd });')).toEqual([1]);
    expect(appelsSansTampon("execFileSync('git', args);")).toEqual([1]);
    // un maxBuffer dans un commentaire ou une chaîne de l'appel ne compte pas
    expect(appelsSansTampon("execFileSync('git', args, { cwd /* maxBuffer: 1 */ });")).toEqual([1]);
    expect(appelsSansTampon("spawnSync('git', ['log', '--grep=maxBuffer:'], { cwd });")).toEqual([1]);
    // un maxBuffer passé, en clé ou en raccourci, ou un appel en commentaire : rien
    expect(appelsSansTampon("execFileSync('git', args, { cwd, maxBuffer: GIT_MAX_BUFFER });")).toEqual([]);
    expect(appelsSansTampon("spawnSync('git', args, { cwd, maxBuffer });")).toEqual([]);
    expect(appelsSansTampon("// execFileSync('git', args)\n/* spawnSync('git', a) */")).toEqual([]);
    // spawn rend des flux, sans tampon ; une autre commande n'est pas cherchée
    expect(appelsSansTampon("spawn('git', ['push'], { cwd });\nexecFileSync('npm', ['pack']);\nexecFileSync('gitk', []);")).toEqual([]);
  });

  it('aucun execFileSync/spawnSync/execFile de git sans maxBuffer dans src/ ni scripts/ : passer par gitSync/gitSpawnSync (scripts/git-tampon.mjs)', () => {
    const fautes: string[] = [];
    const fichiers = [...fichiersDeCode(join(REPO, 'src')), ...fichiersDeCode(join(REPO, 'scripts'))];
    expect(fichiers.length).toBeGreaterThan(100);
    for (const f of fichiers) {
      for (const l of appelsSansTampon(readFileSync(f, 'utf8'))) fautes.push(`${relative(REPO, f)}:${l}`);
    }
    expect(fautes, `appels de git sans maxBuffer (1 Mio par défaut : ENOBUFS au-delà) — utiliser gitSync/gitSpawnSync de scripts/git-tampon.mjs :\n${fautes.join('\n')}`).toEqual([]);
  });

  it('l’aide est bien réutilisé : les fichiers cités au lot passent par scripts/git-tampon.mjs', () => {
    const cites = ['scripts/golden-master.mjs', 'scripts/lot-de-config.mjs', 'scripts/mise-en-service.mjs', 'scripts/registre-etats.mjs', 'scripts/fusion-budget.mjs',
      'src/spec-montee.ts', 'src/lead/essai-tour.ts', 'src/release/release.ts', 'src/release/release-suite.ts', 'src/inspect/inspect-read.ts', 'src/git.ts'];
    for (const f of cites) expect(readFileSync(join(REPO, f), 'utf8'), f).toMatch(/from '(?:\.\.?\/)+(?:scripts\/)?git-tampon\.mjs'/);
  });
});
