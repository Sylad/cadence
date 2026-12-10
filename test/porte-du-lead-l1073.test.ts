import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { lireMoteur } from '../src/lead/moteur-config.js';
import { versionIci, versionLue } from '../src/lead/moteur-machines.js';
import { porteDuTirage } from '../src/porte/porte-du-lead.js';
import { PorteRefusee } from '../src/porte/porte-config.js';
import { tempDir } from './helpers.js';

// L1073 : la config validée par un run distant (cadence 2.0.x) était refusée à la livraison par la porte du lead (cadence 3.x) — vécu 04-12,
// evatosorus L57 : porte.testReplay sur une porte composée. Deux gardes : le tirage (cadence suivant, moteur) juge le cadence.yaml avec ce que lit
// la porte de livraison de cette cadence (projet sauté, rien lancé) ; une machine du moteur qui déclare `version` ne reçoit un lot que si sa
// cadence est celle du lead (une config changée par le run lui-même serait sinon validée par d'autres règles).

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});

const T0 = new Date('2026-12-10T10:00:00Z');
const ICI = versionIci();
const COMPOSEE = 'porte:\n  test: cd back && npx vitest run && cd ../front && npx vitest run\n  testReplay: npx vitest run {files}\n';
const REFUS_COMPOSEE = 'porte.testReplay : refusé quand test est une porte composée';

async function cad(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-10', HOME: home, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '3' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => T0 });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un projet `name` sous `parent` avec un lot tirable ; `yaml` null : pas de cadence.yaml. */
async function projet(parent: string, name: string, yaml: string | null): Promise<string> {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  await cad(dir, 'init', '--project', name, '--no-hook');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  plan.add(`Lot ${name}`, '2026-12-10', { estimate: 1 });
  plan.save();
  if (yaml === null) execFileSync('rm', ['-f', join(dir, 'cadence.yaml')]);
  else writeFileSync(join(dir, 'cadence.yaml'), yaml);
  return dir;
}

const suivant = async (parent: string) => {
  const r = await cad(parent, 'suivant', '--json');
  return JSON.parse(r.out) as { next: { project: string; lot: string } | null; skipped: { project: string; reason: string }[] };
};

describe('L1073 — le tirage juge le cadence.yaml avec la porte de livraison du lead', () => {
  it('porte.testReplay sur une porte composée (le vécu) : projet sauté avec la raison de la porte, le suivant dans l\'ordre est tiré', async () => {
    const parent = tempDir();
    await projet(parent, 'alpha', COMPOSEE);
    await projet(parent, 'beta', 'porte:\n  test: "true"\n');
    const s = await suivant(parent);
    expect(s.next).toMatchObject({ project: 'beta', lot: 'L1' });
    expect(s.skipped).toHaveLength(1);
    expect(s.skipped[0]!.project).toBe('alpha');
    expect(s.skipped[0]!.reason).toMatch(new RegExp(`^porte refusée, cadence.yaml : ${REFUS_COMPOSEE}`));
    // la raison ne porte pas le chemin du fichier (une ligne de tour lisible)
    expect(s.skipped[0]!.reason).not.toContain(parent);
  });

  it('la même config, refusée par verify --gate (code 2, rien joué) avec la même raison : le tirage et la porte lisent par la même fonction', async () => {
    const parent = tempDir();
    const dir = await projet(parent, 'alpha', COMPOSEE);
    writeFileSync(join(dir, 'f.txt'), 'x');
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A'], { cwd: dir });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: dir });
    const r = await cad(dir, 'verify', '--gate', '--sha', 'HEAD');
    expect(r.code).toBe(2);
    expect(r.err).toContain(REFUS_COMPOSEE);
    expect(() => porteDuTirage(join(dir, 'cadence.yaml'))).toThrow(PorteRefusee);
  });

  it('chaque refus de la porte de livraison saute le projet (verify:, run.memoryMax, testReplay sans {files}, YAML illisible), plus seulement l\'ancien nom orchestrate:', async () => {
    const parent = tempDir();
    await projet(parent, 'a1', 'verify:\n  inPlace: oui\n');
    await projet(parent, 'a2', 'run:\n  memoryMax: beaucoup\n');
    await projet(parent, 'a3', 'porte: [\n');
    await projet(parent, 'a4', 'porte:\n  test: "true"\n  testReplay: npx vitest run\n'); // sans {files}
    await projet(parent, 'z', 'porte:\n  test: "true"\n');
    // test/setup-env.ts pose CADENCE_MEMORY_MAX=false, qui passe avant run.memoryMax : vide, le fichier est lu, comme sur le lead
    const avant = process.env.CADENCE_MEMORY_MAX;
    process.env.CADENCE_MEMORY_MAX = '';
    let s: Awaited<ReturnType<typeof suivant>>;
    try {
      s = await suivant(parent);
    } finally {
      process.env.CADENCE_MEMORY_MAX = avant;
    }
    expect(s.next).toMatchObject({ project: 'z' });
    const raisons = Object.fromEntries(s.skipped.map((x) => [x.project, x.reason]));
    expect(Object.keys(raisons).sort()).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(raisons.a1).toMatch(/^porte refusée, cadence.yaml : verify.inPlace/);
    expect(raisons.a2).toMatch(/^porte refusée, cadence.yaml : .*memoryMax/);
    // YAML illisible : déjà sauté avant L1073 par la lecture du plan, qui lit aussi cadence.yaml
    expect(raisons.a3).toMatch(/cadence\.yaml illisible/);
    expect(raisons.a4).toMatch(/^porte refusée, cadence.yaml : porte.testReplay : la commande doit contenir \{files\}/);
  });

  it('sans cadence.yaml ou avec une porte acceptée, le projet est tiré ; une porte corrigée est tirée au tirage suivant (rien gardé)', async () => {
    const parent = tempDir();
    const dir = await projet(parent, 'alpha', COMPOSEE);
    await projet(parent, 'beta', null);
    expect((await suivant(parent)).next).toMatchObject({ project: 'beta' });
    writeFileSync(join(dir, 'cadence.yaml'), 'porte:\n  test: npx vitest run\n  testReplay: npx vitest run {files}\n');
    const s = await suivant(parent);
    expect(s.next).toMatchObject({ project: 'alpha' });
    expect(s.skipped).toEqual([]);
  });
});

/** Un dossier parent avec une machine `m1` dont la commande `version` est `version` ; le lancement écrit dans lances.log. */
function parentMoteur(version: string | null): string {
  const p = tempDir();
  writeFileSync(join(p, 'etat-m1.json'), '[]');
  const lignes = ['moteur:', '  machines:', '    - id: m1', `      lancer: 'echo "{machine} {projet}:{lot}" >> ${p}/lances.log'`, "      etat: 'cat etat-m1.json'"];
  if (version !== null) lignes.push(`      version: '${version}'`);
  writeFileSync(join(p, 'cadence.yaml'), `${lignes.join('\n')}\n`);
  return p;
}
const lances = (p: string): string[] => (existsSync(join(p, 'lances.log')) ? readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n') : []);

describe('L1073 — moteur : une machine dont la cadence n\'est pas celle du lead ne reçoit aucun lot', () => {
  it('version différente : rien lancé, un trou qui dit les deux versions ; machine mise à jour : lancé au passage suivant (rien gardé)', async () => {
    const p = parentMoteur('cat version.txt');
    writeFileSync(join(p, 'version.txt'), '2.0.21\n');
    await projet(p, 'alpha', 'porte:\n  test: "true"\n');
    const r = await cad(p, 'moteur', 'passe');
    expect(r.code).toBe(0);
    expect(lances(p)).toEqual([]);
    expect(r.out).toContain(`machine m1 : 0/1 places prises — libre, cadence 2.0.21 sur m1, ${ICI} ici : rien lancé`);
    expect(r.out).toContain(`mettre m1 en ${ICI}`);
    writeFileSync(join(p, 'version.txt'), `${ICI}\n`);
    await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual(['m1 alpha:L1']);
  });

  it('réseau tombé (ssh code 255) ou délai : rien lancé, et le message dit l\'échec, jamais une version', async () => {
    const p = parentMoteur('echo "ssh: connect to host dark port 22: Network is unreachable" >&2; exit 255');
    await projet(p, 'alpha', 'porte:\n  test: "true"\n');
    const r = await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual([]);
    expect(r.out).toContain('version de cadence en échec (code 255 : ssh: connect to host dark port 22: Network is unreachable), rien lancé');
    expect(r.out).not.toMatch(/cadence \S+ sur m1/);
  });

  it('sortie illisible (pas une version seule sur la dernière ligne) : rien lancé, jamais lue comme la même version', async () => {
    const p = parentMoteur(`echo "cadence ${ICI} (node v22.1.0)"`);
    await projet(p, 'alpha', 'porte:\n  test: "true"\n');
    const r = await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual([]);
    expect(r.out).toContain('version de cadence illisible');
  });

  it('même version (« v » initial admis) : lancé', async () => {
    const p = parentMoteur(`echo v${ICI}`);
    await projet(p, 'alpha', 'porte:\n  test: "true"\n');
    await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual(['m1 alpha:L1']);
  });

  it('sans clé version : lancé, rien vérifié', async () => {
    const q = parentMoteur(null);
    await projet(q, 'alpha', 'porte:\n  test: "true"\n');
    await cad(q, 'moteur', 'passe');
    expect(lances(q)).toEqual(['m1 alpha:L1']);
  });

  it('un projet dont le lead refuserait la porte n\'est pas lancé, même sur une machine à la bonne version ; la place libre est un trou qui le nomme', async () => {
    const p = parentMoteur(`echo ${ICI}`);
    await projet(p, 'alpha', COMPOSEE);
    const r = await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual([]);
    expect(r.out).toContain('trou : aucun lot tirable, projets sautés : alpha (porte refusée, cadence.yaml : porte.testReplay');
  });

  it('versionLue : comparaison exacte, aucune version prise au milieu d\'un texte', () => {
    expect(versionLue('3.1.1\n')).toBe('3.1.1');
    expect(versionLue('v3.1.1\r\n')).toBe('3.1.1');
    expect(versionLue('bienvenue\n3.1.10\n')).toBe('3.1.10');
    expect(versionLue('3.1.1-rc1')).toBe('3.1.1-rc1');
    expect(versionLue('3.1.10')).not.toBe(versionLue('3.1.1'));
    expect(versionLue('3.1.1-rc1')).not.toBe(versionLue('3.1.1'));
    expect(versionLue('node v22.1.0')).toBeNull();
    expect(versionLue('3.1')).toBeNull();
    expect(versionLue('')).toBeNull();
  });

  it('clé version : une commande non vide, sinon refusée', () => {
    const m = { id: 'd', lancer: 'x', etat: 'y' };
    expect(lireMoteur('f', { machines: [{ ...m, version: 'ssh d cadence --version' }] }).machines[0]!.version).toBe('ssh d cadence --version');
    expect(lireMoteur('f', { machines: [m] }).machines[0]!.version).toBeUndefined();
    expect(() => lireMoteur('f', { machines: [{ ...m, version: ' ' }] })).toThrow('moteur.machines[0].version doit être une commande non vide');
  });
});
