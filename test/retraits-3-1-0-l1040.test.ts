import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clePorte, migrerPorte, REFUS_ANCIENNE_CLE, REFUS_DEUX_CLES } from '../scripts/cle-porte.mjs';
import { commandesNommees } from '../scripts/commandes-du-brief.mjs';
import { COMMANDES_RETIREES, run } from '../src/cli.js';
import { porteSousAutreNom } from '../src/config/config-set.js';
import { PLAN_LEGACY } from '../src/plan/plan-config.js';
import { readPorteConfig, resolvePorte } from '../src/porte/porte-config.js';
import { cadenceHome } from '../src/registre/registry.js';
import { gitRepo, tempDir, testPackage } from './helpers.js';

// L1040 (3.1.0, D-56) : retrait de ce qui n'est plus utilisé — cadence orchestrate, raf did, raf quickwins, la clé orchestrate: de cadence.yaml et le
// plan hérité (PLAN_LEGACY). Chaque ancien nom tapé répond par son remplaçant ; ce que le compte pro utilise reste (raf public, title, uses, visible,
// cadence lead hold/release, le dossier ~/.cadence/orchestrate). Liste finale : docs/etudes/retraits-3.1.0.md.

const PLAN = 'project: demo\nprefix: L\nlots:\n  - { id: L1, title: Un lot, status: todo, every: 7, last: 2026-11-01 }\n  - { id: L2, title: Petit, status: todo, estimate: 0.25 }\n';

function cli(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-05' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-05T10:00:00') });
  return { code, out, err };
}

function put(dir: string, file: string, text: string): void {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
}

describe('commandes retirées : le remplaçant, code 2, rien de lu ni d\'écrit', () => {
  it.each([
    [['orchestrate'], 'cadence orchestrate est retiré (3.1.0)', 'cadence run "<demande>" --lot <lot>'],
    [['orchestrate', '--status'], 'cadence orchestrate est retiré (3.1.0)', 'cadence run --liste'],
    [['orchestrate', 'queue', 'show'], 'cadence orchestrate est retiré (3.1.0)', 'cadence lead tour'],
    [['did', 'L1'], 'raf did est retiré (3.1.0)', 'last: <AAAA-MM-JJ> sur le lot dans le plan'],
    [['did', 'L1', 'refait à la main'], 'raf did est retiré (3.1.0)', 'raf note <lot> "texte"'],
    [['quickwins'], 'raf quickwins est retiré (3.1.0)', 'cadence session start'],
    [['quickwins', '--by', 'equipe', '--max', '1'], 'raf quickwins est retiré (3.1.0)', 'raf now'],
  ])('%j : une ligne sur stderr qui nomme le remplaçant', async (argv, tete, remplacant) => {
    const dir = gitRepo();
    put(dir, '.cadence/raf.yaml', PLAN);
    const r = cli(dir, ...argv);
    expect(await r.code).toBe(2);
    expect(r.out).toEqual([]);
    expect(r.err).toHaveLength(1);
    expect(r.err[0]).toMatch(new RegExp(`^${tete.replace(/[()]/g, '\\$&')}`));
    expect(r.err[0]).toContain(remplacant);
    expect(r.err[0]).not.toMatch(/\n\s+at /);
    expect(readFileSync(join(dir, '.cadence/raf.yaml'), 'utf8')).toBe(PLAN); // raf did n'a plus posé last:
  });

  it('répond avant toute lecture du plan : même sans plan ni dépôt git', async () => {
    const r = cli(tempDir(), 'did', 'L9');
    expect(await r.code).toBe(2);
    expect(r.err).toEqual([COMMANDES_RETIREES['raf did']]);
  });

  it('une commande vivante voisine passe toujours : raf note, raf now (les lots prêts), raf list', async () => {
    const dir = gitRepo();
    put(dir, '.cadence/raf.yaml', PLAN);
    expect(await cli(dir, 'note', 'L1', 'refait').code).toBe(0);
    const now = cli(dir, 'now');
    expect(await now.code).toBe(0);
    expect(now.out.join('\n')).toContain('L2');
  });

  it('le binaire publié : cadence orchestrate nomme son remplaçant (ni « outil inconnu », ni pile), un outil jamais connu reste inconnu', () => {
    const bin = join(testPackage(), 'bin/cadence.js');
    const r = spawnSync(process.execPath, [bin, 'orchestrate', '--status'], { encoding: 'utf8', cwd: tempDir() });
    expect(r.status).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr.trim()).toBe(COMMANDES_RETIREES['cadence orchestrate']);
    const raf = spawnSync(process.execPath, [bin, 'raf', 'quickwins'], { encoding: 'utf8', cwd: tempDir() });
    expect(raf.status).toBe(2);
    expect(raf.stderr.trim()).toBe(COMMANDES_RETIREES['raf quickwins']);
    const inconnu = spawnSync(process.execPath, [bin, 'orchestre'], { encoding: 'utf8', cwd: tempDir() });
    expect(inconnu.status).toBe(2);
    expect(inconnu.stderr).toContain('outil inconnu : orchestre');
    // une commande de raf retirée n'est pas un outil de cadence : « cadence did » reste inconnu
    const did = spawnSync(process.execPath, [bin, 'did'], { encoding: 'utf8', cwd: tempDir() });
    expect(did.status).toBe(2);
    expect(did.stderr).toContain('outil inconnu : did');
  });

  it('l\'aide ne les décrit plus ; ce que le compte pro utilise y reste (raf public, title, uses, visible, cadence lead hold|release)', async () => {
    const r = cli(tempDir(), 'help');
    expect(await r.code).toBe(0);
    const aide = r.out.join('\n');
    expect(aide).not.toMatch(/^\s*(raf did|raf quickwins|cadence orchestrate)\b/m);
    expect(aide).not.toContain('raf quickwins');
    for (const garde of ['raf public <id>', 'raf title <id>', 'raf uses <lot>', 'raf visible <id>', 'cadence lead hold <étiquette>', 'lead release <étiquette>']) {
      expect(aide, garde).toContain(garde);
    }
  });
});

describe('la clé orchestrate: n\'est plus lue : la porte est refusée et nomme cadence migrate', () => {
  it('clePorte : porte: seule lue, orchestrate: seule ou à côté refusée', () => {
    expect(clePorte({ porte: { test: 'a' } })).toEqual({ valeur: { test: 'a' } });
    expect(clePorte({ orchestrate: { test: 'b' } })).toEqual({ valeur: undefined, refus: REFUS_ANCIENNE_CLE });
    expect(clePorte({ porte: { test: 'a' }, orchestrate: { test: 'b' } })).toEqual({ valeur: { test: 'a' }, refus: REFUS_DEUX_CLES });
    expect(clePorte({ plan: {} })).toEqual({ valeur: undefined });
    expect(REFUS_ANCIENNE_CLE).toContain('cadence migrate la renomme porte:');
  });

  it('verify --gate, spec green… (readPorteConfig) : orchestrate: seule est refusée, jamais lue vide (une porte sans test ni build passerait)', () => {
    const dir = tempDir();
    const f = join(dir, 'cadence.yaml');
    writeFileSync(f, 'orchestrate:\n  test: npx vitest run\n');
    expect(() => readPorteConfig(f)).toThrow(/orchestrate: \(ancien nom de porte:\) n'est plus lue depuis 3\.1\.0.*cadence migrate/);
    writeFileSync(f, 'porte:\n  test: npx vitest run\n');
    expect(readPorteConfig(f).test).toBe('npx vitest run');
  });

  it('cadence migrate lit encore la porte d\'avant (resolvePorte ancienNom) et la renomme ; la porte relue est la même', () => {
    const dir = tempDir();
    const avant = join(dir, 'avant.yaml');
    writeFileSync(avant, 'orchestrate:\n  test: npx vitest run\n  build: npx tsc\n');
    expect(() => resolvePorte(avant)).toThrow(/cadence migrate/);
    const lue = resolvePorte(avant, true);
    const m = migrerPorte(readFileSync(avant, 'utf8'));
    expect(m.renommee).toBe(true);
    const apres = join(dir, 'apres.yaml');
    writeFileSync(apres, m.texte!);
    expect(resolvePorte(apres)).toEqual(lue);
    expect(lue.test).toBe('npx vitest run');
  });

  it('cadence verify --gate sur un dépôt non migré : refus (code 2) qui nomme cadence migrate, aucune commande jouée', async () => {
    const dir = gitRepo();
    put(dir, '.cadence/raf.yaml', PLAN);
    put(dir, 'cadence.yaml', 'orchestrate:\n  test: touch joue.txt\n');
    spawnSync('git', ['add', '-A'], { cwd: dir });
    spawnSync('git', ['commit', '-qm', 'base'], { cwd: dir });
    const r = cli(dir, 'verify', '--gate', '--sha', 'HEAD');
    expect(await r.code).toBe(2);
    expect(r.err.join('\n')).toContain('cadence migrate la renomme porte:');
    expect(existsSync(join(dir, 'joue.txt'))).toBe(false);
  });

  it('cadence config set : orchestrate.<clé> n\'est plus posée (porte.<clé> à la place) ; porte.<clé> sur un dépôt non migré attend cadence migrate', () => {
    expect(porteSousAutreNom('porte:\n  test: x\n', 'orchestrate.test')).toBe('orchestrate: (ancien nom de porte:) n\'est plus lue depuis 3.1.0 : poser porte.test');
    expect(porteSousAutreNom('plan: {}\n', 'orchestrate')).toBe('orchestrate: (ancien nom de porte:) n\'est plus lue depuis 3.1.0 : poser porte');
    expect(porteSousAutreNom('orchestrate:\n  test: x\n', 'porte.build')).toContain('cadence migrate la renomme porte:');
    expect(porteSousAutreNom('orchestrate:\n  test: x\n', 'porte.build')).toContain('puis reposer porte.build');
    expect(porteSousAutreNom('porte:\n  test: x\n', 'porte.build')).toBeNull();
    expect(porteSousAutreNom('orchestrate:\n  test: x\n', 'hook.docs')).toBeNull();
  });

  it('le brief de cadence run nomme les commandes sous porte.* (plus de nom lu à choisir)', () => {
    const dir = tempDir();
    put(dir, 'docs/specs/accueil/fiche.yaml', 'ecran: {}\n');
    const texte = commandesNommees(dir, clePorte({ porte: { build: 'npx tsc', test: 'npx vitest run' } }), 'Corrige le bouton').texte;
    expect(texte).toContain('- Build (porte.build) : `npx tsc`.');
    expect(texte).toContain('- Tests (porte.test) : `npx vitest run`.');
    expect(commandesNommees(dir, clePorte({ orchestrate: { build: 'npx tsc' } }), 'Corrige le bouton').texte).not.toContain('npx tsc');
  });
});

describe('le plan hérité (PLAN_LEGACY) n\'est plus lu : refus qui nomme cadence migrate', () => {
  it('seul : chaque commande du plan est refusée (code 2), le fichier n\'est pas touché ; après cadence migrate, la même commande passe', async () => {
    const dir = gitRepo();
    put(dir, PLAN_LEGACY, PLAN);
    const r = cli(dir, 'list');
    expect(await r.code).toBe(2);
    expect(r.err.join('\n')).toContain(`${PLAN_LEGACY}, qui n'est plus lu depuis 3.1.0 : cadence migrate le déplace vers .cadence/raf.yaml`);
    expect(readFileSync(join(dir, PLAN_LEGACY), 'utf8')).toBe(PLAN);
    expect(await cli(dir, 'migrate').code).toBe(0);
    const apres = cli(dir, 'list');
    expect(await apres.code).toBe(0);
    expect(apres.out.join('\n')).toContain('L1');
  });

  it('à côté de .cadence/raf.yaml : celui-ci fait foi, l\'ancien est dit ignoré', async () => {
    const dir = gitRepo();
    put(dir, '.cadence/raf.yaml', PLAN);
    put(dir, PLAN_LEGACY, PLAN.replace('Un lot', 'Ancien'));
    const r = cli(dir, 'show', 'L1');
    expect(await r.code).toBe(0);
    expect(r.out.join('\n')).toContain('Un lot');
    expect(r.err.join('\n')).toContain(`${PLAN_LEGACY} n'est plus lu (3.1.0)`);
  });

  it('cadence lead tour : le projet non migré reste au tableau, sa ligne dit le refus et cadence migrate', async () => {
    const parent = tempDir();
    const dir = join(parent, 'ancien');
    mkdirSync(dir);
    gitRepo(dir);
    put(dir, PLAN_LEGACY, PLAN);
    const r = cli(parent, 'lead', 'tour', parent, '--json');
    expect(await r.code).toBe(0);
    const rows = JSON.parse(r.out.join('\n')).projects ?? JSON.parse(r.out.join('\n'));
    const row = (Array.isArray(rows) ? rows : []).find((x: { project: string }) => x.project === 'ancien');
    expect(row?.error).toContain('cadence migrate');
  });
});

describe('gardé : le dossier ~/.cadence/orchestrate (cadence-hud, lead hold) reste le défaut, CADENCE_HOME le remplace', () => {
  it('cadenceHome', () => {
    expect(cadenceHome({ HOME: '/h' })).toBe(join('/h', '.cadence', 'orchestrate'));
    expect(cadenceHome({ HOME: '/h', CADENCE_HOME: '/ailleurs' })).toBe('/ailleurs');
  });
});
