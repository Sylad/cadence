import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { verdictFor } from '../src/porte/gate-verdict.js';
import { machineDePorte } from '../src/lead/lancement.js';
import { verifyGate, verifyTests } from '../src/verify/verify-gate.js';
import { fakeRemote, type FakeRemote } from './fake-ssh.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L1030 : la porte (verify --gate --sha) et les tests ciblés d'une revue (--tests) joués sur la machine que retient la clé `lancement:` parmi les
// machines qui déclarent `porte` (une destination ssh, ou `local`), avec les mêmes sondes et les mêmes seuils que les lancements de runs ; le verdict
// est noté ici. Sans machine qui déclare `porte`, rien ne change : les sondes ne sont pas lancées.

afterEach(cleanupTempDirs);

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/** Une machine de la sortie des sondes (forme plate : une entrée par machine). */
const m = (id: string, cpu: number, temp = 50, memGo = 30) => ({ id, cpuPercent: cpu, memory: { availableBytes: memGo * 1e9 }, temperatures: { cpuCelsius: temp } });

interface Proj {
  parent: string;
  repo: string;
  sha: string;
  remote: FakeRemote;
  mark: string;
  /** Fichier écrit à chaque lancement des sondes. */
  sondees: string;
}

/**
 * Un dossier de lead (`parent`, son cadence.yaml porte `lancement:`) et un projet dedans. `machines` : le YAML de `lancement.machines` ; `sortie` :
 * ce que rendent les sondes. `{MARK}` dans la porte devient le fichier-témoin (où les commandes ont tourné).
 */
function projet(porte: string, o: { machines?: string; sortie?: unknown; verify?: string } = {}): Proj {
  const remote = fakeRemote();
  const parent = tempDir();
  const mark = join(tempDir(), 'ran.log');
  const sondees = join(tempDir(), 'sondees.log');
  writeFileSync(join(parent, 'sondes.json'), JSON.stringify(o.sortie ?? { machines: [m('big', 60), m('dark', 10)] }));
  writeFileSync(join(parent, 'cadence.yaml'), `lancement:\n  sondes: echo x >> ${sondees}; cat sondes.json\n  machines: ${o.machines ?? '[{ id: big, porte: local }, { id: dark, porte: dark-wsl }]'}\n`);
  const repo = join(parent, 'depot');
  mkdirSync(repo);
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@example.com'], ['config', 'user.name', 'T'], ['config', 'commit.gpgsign', 'false']]) git(repo, ...a);
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n${porte.replaceAll('{MARK}', mark)}verify:\n${o.verify ?? '  inPlace: false\n'}`);
  writeFileSync(join(repo, 'a.test.ts'), 'x\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  return { parent, repo, sha: git(repo, 'rev-parse', 'HEAD'), remote, mark, sondees };
}

const lire = (f: string): string[] => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);

async function jouer(p: Proj, tests?: string[]) {
  const lines: string[] = [];
  const cfg = join(p.repo, 'cadence.yaml');
  const ctx = { repo: p.repo, sha: p.sha, config: readPorteConfig(cfg), verify: readVerifyConfig(cfg), env: p.remote.env, out: (l: string) => lines.push(l) };
  const code = tests ? await verifyTests(ctx, tests) : await verifyGate(ctx);
  return { code, lines, text: lines.join('\n') };
}

const TEST = '  test: echo "tests $(pwd)" >> {MARK}\n';
const REPLAY = '  testReplay: echo "replay {files} $(pwd)" >> {MARK}\n';

describe('L1030 — machineDePorte : la machine de la porte selon lancement:', () => {
  it('sans machine qui déclare porte : null, et les sondes ne sont pas lancées', () => {
    const p = projet(TEST, { machines: '[big, dark]' });
    expect(machineDePorte(p.repo, p.remote.env)).toBeNull();
    expect(lire(p.sondees)).toEqual([]);
  });

  it('retient la moins chargée sous ses seuils parmi les seules machines qui déclarent porte', () => {
    const p = projet(TEST, { machines: '[{ id: big, porte: local }, { id: dark, porte: dark-wsl }, mini]', sortie: { machines: [m('big', 60), m('dark', 30), m('mini', 1)] } });
    const r = machineDePorte(p.repo, p.remote.env)!;
    expect(r.choix).toBe('dark');
    expect(r.porte).toBe('dark-wsl');
    expect(r.machines.map((x) => x.id)).toEqual(['big', 'dark']);
  });

  it('une machine chaude est écartée : la porte va sur la froide, même si elle est plus chargée', () => {
    const p = projet(TEST, { sortie: { machines: [m('big', 5, 96), m('dark', 50)] } });
    expect(machineDePorte(p.repo, p.remote.env)).toMatchObject({ choix: 'dark', porte: 'dark-wsl' });
  });

  it('porte mal formée : la clé est refusée et dite, jamais devinée', () => {
    const p = projet(TEST, { machines: '[{ id: dark, porte: "-oProxy=x" }]' });
    const r = machineDePorte(p.repo, p.remote.env)!;
    expect(r.porte).toBeNull();
    expect(r.erreur).toMatch(/lancement\.machines\[0\]\.porte doit être « local » ou une destination ssh/);
  });
});

describe('L1030 — verify --gate sur la machine que retient lancement:', () => {
  it('machine distante retenue : la porte joue sur sa destination, le verdict est noté ici', async () => {
    const p = projet(TEST);
    const r = await jouer(p);
    expect(r.code).toBe(0);
    expect(r.lines[0]).toBe(`verify --gate ${p.sha.slice(0, 7)} : lancement: (${join(p.parent, 'cadence.yaml')}) retient dark : porte jouée sur dark-wsl`);
    expect(r.lines.some((l) => /^ {2}machine dark : processeur 10 % .* — retenue$/.test(l))).toBe(true);
    expect(r.text).toContain("porte jouée sur l'hôte dark-wsl");
    expect(lire(p.mark)[0]).toContain(join(p.remote.home, '.cadence-gate', 'depot', 'wt'));
    expect(verdictFor(p.repo, p.sha)?.code).toBe(0);
  });

  it('cette machine retenue (porte: local) : aucune commande ssh, copie jetable locale', async () => {
    const p = projet(TEST, { sortie: { machines: [m('big', 5), m('dark', 50)] } });
    const r = await jouer(p);
    expect(r.code).toBe(0);
    expect(r.lines[0]).toContain('retient big, cette machine : porte jouée ici');
    expect(p.remote.commands()).toEqual([]);
    expect(r.text).toMatch(/porte jouée dans une copie jetable/);
  });

  it('aucune machine sous ses seuils : la porte joue ici, la sortie dit pourquoi', async () => {
    const p = projet(TEST, { sortie: { machines: [m('big', 5, 96), m('dark', 90)] } });
    const r = await jouer(p);
    expect(r.code).toBe(0);
    expect(r.lines[0]).toContain('aucune machine sous les seuils pour la porte : porte jouée sur cette machine');
    expect(p.remote.commands()).toEqual([]);
  });

  it('sondes en échec : la porte joue ici, avec la cause', async () => {
    const p = projet(TEST);
    writeFileSync(join(p.parent, 'sondes.json'), 'pas du json');
    const r = await jouer(p);
    expect(r.code).toBe(0);
    expect(r.lines[0]).toMatch(/disponibilité des machines inconnue : sortie des sondes illisible .* porte jouée sur cette machine/);
  });

  it('destination injoignable : repli sur la porte locale, jamais un rouge', async () => {
    const p = projet(TEST);
    p.remote.down();
    const r = await jouer(p);
    expect(r.code).toBe(0);
    expect(r.text).toContain('porte déportée indisponible sur dark-wsl');
    expect(r.text).toMatch(/porte jouée dans une copie jetable/);
  });

  it('porte.gate.host l\'emporte : les sondes ne sont pas lancées', async () => {
    const p = projet(`${TEST}  gate:\n    host: fixe\n`);
    const r = await jouer(p);
    expect(r.code).toBe(0);
    expect(lire(p.sondees)).toEqual([]);
    expect(r.text).toContain("porte jouée sur l'hôte fixe");
  });

  it('verify.inPlace: true : ni sondes ni ssh', async () => {
    const p = projet(TEST, { verify: '  inPlace: true\n' });
    const r = await jouer(p);
    expect(r.code).toBe(0);
    expect(lire(p.sondees)).toEqual([]);
    expect(p.remote.commands()).toEqual([]);
  });
});

describe('L1030 — verify --gate --tests : les tests ciblés d\'une revue', () => {
  it('joués par porte.testReplay sur la machine retenue, sans build ni verdict noté', async () => {
    const p = projet(`  build: echo build >> {MARK}\n${TEST}${REPLAY}`);
    const r = await jouer(p, ['a.test.ts', 'b.test.ts']);
    expect(r.code).toBe(0);
    const ran = lire(p.mark);
    expect(ran).toHaveLength(1);
    expect(ran[0]).toMatch(new RegExp(`^replay a\\.test\\.ts b\\.test\\.ts ${join(p.remote.home, '.cadence-gate', 'depot', 'wt')}`));
    expect(r.text).toContain('aucun verdict noté pour le sha');
    expect(verdictFor(p.repo, p.sha)).toBeNull();
  });

  it('rouge : code 1, non rejoué', async () => {
    const p = projet(`${TEST}  testReplay: echo "r {files}" >> {MARK}; exit 1\n`);
    const r = await jouer(p, ['a.test.ts']);
    expect(r.code).toBe(1);
    expect(lire(p.mark)).toHaveLength(1);
    expect(verdictFor(p.repo, p.sha)).toBeNull();
  });

  it('sans testReplay, sans fichier ou avec un chemin qui sort du dépôt : rien n\'est joué (code 2)', async () => {
    expect((await jouer(projet(TEST), ['a.test.ts'])).code).toBe(2);
    const p = projet(`${TEST}${REPLAY}`);
    expect((await jouer(p, [])).code).toBe(2);
    const r = await jouer(p, ['../x.test.ts']);
    expect(r.code).toBe(2);
    expect(r.text).toContain('chemin refusé « ../x.test.ts »');
    expect(lire(p.mark)).toEqual([]);
    expect(lire(p.sondees)).toEqual([]);
  });

  it('cadence verify --tests sans --gate est refusé', async () => {
    const p = projet(`${TEST}${REPLAY}`);
    const err: string[] = [];
    const code = await run(['verify', '--tests', 'a.test.ts'], { cwd: p.repo, env: p.remote.env, out: () => {}, err: (l) => err.push(l), now: () => new Date() });
    expect(code).not.toBe(0);
    expect(err.join('\n')).toContain('--tests ne va qu\'avec --gate --sha');
  });
});
