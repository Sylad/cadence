// Revue L855 r1. M1 : `cadence config set porte.<clé>` sur un dépôt non migré (orchestrate: seule) créait porte: à côté, qui l'emportait : la porte perdait
// test et build, et config set commitait la perte. Désormais le projet est sauté avec renvoi vers cadence migrate ; porte: et orchestrate: ensemble sont
// refusés à la lecture (jamais la perte silencieuse de test/build). M2 : la doc de la bande ne décrit plus les vagues. m4 : withoutDeleted retiré.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { porteSousAutreNom } from '../src/config/config-set.js';
import { porteWarnings, readPorteConfig, resolvePorte } from '../src/porte/porte-config.js';
import { REFUS_ANCIENNE_CLE, REFUS_DEUX_CLES } from '../scripts/cle-porte.mjs';
import { tempDir } from './helpers.js';

const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });

function cadence(cwd: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd, env: { RAF_TODAY: '2026-11-30' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-11-30T09:00:00') }) as number;
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un projet commité sous `parent` : dépôt, plan raf, cadence.yaml `yaml`. */
function project(parent: string, name: string, yaml: string) {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'cadence.yaml'), yaml);
  const init = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  init('init', '-q', '-b', 'main');
  init('config', 'user.email', 't@example.com');
  init('config', 'user.name', 'T');
  init('config', 'commit.gpgsign', 'false');
  cadence(dir, 'init', '--project', name, '--no-hook');
  init('add', '-A');
  init('commit', '-q', '-m', 'init');
  return dir;
}

const NON_MIGRE = 'orchestrate:\n  test: npm test\n  build: npm run build\n';

describe('revue L855 r1, M1 : config set porte.<clé> ne désactive plus la porte d\'un dépôt non migré', () => {
  it('le cas du rapport : orchestrate: { test, build } puis config set porte.prodAccess true --all → arrêt avant toute écriture (l\'ancien nom est refusé depuis L1040), renvoi vers cadence migrate, rien écrit ni commité', () => {
    const parent = tempDir();
    const a = project(parent, 'alpha', NON_MIGRE);
    const r = cadence(parent, 'config', 'set', 'porte.prodAccess', 'true', '--all');
    expect(r.code).toBe(1);
    expect(r.out).toContain(`✗ alpha · arrêt : la config ne se relit pas, avant toute modification : cadence.yaml : ${REFUS_ANCIENNE_CLE}`);
    expect(r.out).toContain('0 fait, 0 sauté, arrêt sur un projet');
    expect(readFileSync(join(a, 'cadence.yaml'), 'utf8')).toBe(NON_MIGRE);
    expect(git(a, 'rev-list', '--count', 'HEAD').trim()).toBe('1');
    expect(resolvePorte(join(a, 'cadence.yaml'), true)).toMatchObject({ test: 'npm test', build: 'npm run build' });
  });

  it('après cadence migrate (porte:), la même commande pose la clé et garde test et build', () => {
    const parent = tempDir();
    const a = project(parent, 'alpha', NON_MIGRE.replace('orchestrate:', 'porte:'));
    const r = cadence(parent, 'config', 'set', 'porte.prodAccess', 'true', '--all');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/✓ alpha · L1 · porte\.prodAccess = true · commit/);
    expect(readPorteConfig(join(a, 'cadence.yaml'))).toMatchObject({ test: 'npm test', build: 'npm run build', prodAccess: true });
  });

  it('orchestrate.<clé> : toujours sautée (plus lue depuis 3.1.0, L1040), la clé à poser est porte.<clé> ; porte.<clé> sur un dépôt non migré : renvoi vers cadence migrate', () => {
    const ancien = (k: string) => `orchestrate: (ancien nom de porte:) n'est plus lue depuis 3.1.0 : poser porte.${k}`;
    expect(porteSousAutreNom('porte:\n  test: npm test\n', 'orchestrate.build')).toBe(ancien('build'));
    expect(porteSousAutreNom('plan:\n  path: .cadence/raf.yaml\n', 'orchestrate.test')).toBe(ancien('test'));
    expect(porteSousAutreNom('', 'orchestrate.test')).toBe(ancien('test'));
    expect(porteSousAutreNom(NON_MIGRE, 'orchestrate.prodAccess')).toBe(ancien('prodAccess'));
    expect(porteSousAutreNom(NON_MIGRE, 'porte')).toBe(`la porte de ce projet ne se lit pas — ${REFUS_ANCIENNE_CLE} ; puis reposer porte`);
    expect(porteSousAutreNom('', 'porte.test')).toBeNull();
    expect(porteSousAutreNom(NON_MIGRE, 'docs.since')).toBeNull();
  });

  it('porte: et orchestrate: ensemble (posés à la main) : config set s\'arrête avant toute écriture et dit pourquoi', () => {
    const parent = tempDir();
    const deux = `${NON_MIGRE}porte:\n  prodAccess: true\n`;
    const a = project(parent, 'alpha', deux);
    const r = cadence(parent, 'config', 'set', 'docs.since', '2026-11-01', '--all');
    expect(r.code).toBe(1);
    expect(r.out).toContain('✗ alpha · arrêt : la config ne se relit pas, avant toute modification');
    expect(r.out).toContain(REFUS_DEUX_CLES);
    expect(readFileSync(join(a, 'cadence.yaml'), 'utf8')).toBe(deux);
  });
});

describe('revue L855 r1, M1 : porte: et orchestrate: ensemble sont refusés à la lecture, jamais la perte silencieuse de test/build', () => {
  it('readPorteConfig lève, quelle que soit la clé qui porte test et build ; porteWarnings refuse de même', () => {
    for (const texte of [`${NON_MIGRE}porte:\n  prodAccess: true\n`, 'porte:\n  test: neuve\norchestrate:\n  build: ancien\n']) {
      const f = join(tempDir(), 'cadence.yaml');
      writeFileSync(f, texte);
      expect(() => readPorteConfig(f)).toThrow(`${f} : ${REFUS_DEUX_CLES}`);
      expect(() => porteWarnings(f)).toThrow(REFUS_DEUX_CLES);
    }
  });

  it('cadence verify --gate sur un tel dépôt : refusé, la raison dite (rien n\'est rejoué à moitié)', async () => {
    const parent = tempDir();
    const a = project(parent, 'alpha', `${NON_MIGRE}porte:\n  prodAccess: true\n`);
    const out: string[] = [];
    const code = await run(['verify', '--gate', '--sha', 'HEAD'], { cwd: a, env: { RAF_TODAY: '2026-11-30' }, out: (l) => out.push(l), err: (l) => out.push(l), now: () => new Date('2026-11-30T09:00:00') });
    expect(code).not.toBe(0);
    expect(out.join('\n')).toContain(REFUS_DEUX_CLES);
  });
});

describe('revue L855 r1, M2 : la doc de la bande suit la bande sans vague', () => {
  const lire = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  it.each([
    ['docs/cadence-hud.md'],
    ['plugins/cadence-hud/README.md'],
    ['plugins/cadence-hud/.claude-plugin/plugin.json'],
    ['.claude-plugin/marketplace.json'],
  ])('%s ne promet plus de vague dans la bande, ni waves/ ni orchestrate --status', (f) => {
    const t = lire(f);
    expect(t).not.toMatch(/live `?cadence orchestrate`? waves?|running cadence orchestrate waves|vagues cadence orchestrate en cours/);
    expect(t).not.toContain('cadence orchestrate --status');
    expect(t).not.toContain('cadence orchestrate --resume');
    expect(t).not.toMatch(/Waves are read from disk|The waves are read from disk/);
    expect(t).not.toContain('**Wave table.**');
    expect(t).not.toContain('`lanes` of the wave registry');
  });

  it('la page dit ce que la bande montre maintenant : runs, créneaux sans vague, collecteur sans waves/', () => {
    const t = lire('docs/cadence-hud.md');
    expect(t).toContain('**No wave table (L855).**');
    expect(t).toContain('The collector no longer reads waves');
    expect(t).toContain('The free slots are the cap minus the lead sessions minus the live runs');
    expect(t).toContain('▶ run cadence:L687');
  });
});

describe('revue L855 r1, mineurs : plus de conseil vers une clé orchestrate.*, plus d\'option withoutDeleted', () => {
  const lire = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  it.each([
    ['src/perf/perf.ts', 'alléger (seuil du lot léger, orchestrate.review.threshold)'],
    ['scripts/rejeu-rouges.mjs', 'déclarer orchestrate.testReplay'],
    ['scripts/rejeu-rouges.mjs', 'orchestrate.test est une commande composée'],
    ['src/cli.ts', 'orchestrate.continue'],
    ['src/cli.ts', 'orchestrate.worktreeDeps'],
    ['scripts/porte-rapide.mjs', 'orchestrate.test «'],
    ['src/git.ts', 'withoutDeleted?'],
    ['src/docsync/docsync.ts', 'withoutDeleted?'],
  ])('%s ne contient plus « %s »', (f, mot) => {
    expect(lire(f)).not.toContain(mot);
  });

  it('cadence perf conseille review.smallLines, la clé que lit la revue conseillée (L976)', () => {
    expect(lire('src/perf/perf.ts')).toContain('review.smallLines');
  });
});
