import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { lireMoteur } from '../src/lead/moteur-config.js';
import { identiteDuCode, identiteLue, imprimerIdentite } from '../src/empreinte-du-code.js';
import { passage } from '../src/lead/moteur.js';
import { porteDuTirage } from '../src/porte/porte-du-lead.js';
import { refusAuCommit } from '../src/verify/config-du-run.js';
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
const ICI = identiteDuCode();
const NUMERO = ICI.split('+')[0]!;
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
    expect(() => porteDuTirage(dir)).toThrow(PorteRefusee);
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
    expect(r.out).toContain(`machine m1 : 0/1 places prises — libre, cadence 2.0.21 sur m1, ${NUMERO} ici : rien lancé`);
    expect(r.out).toContain(`mettre m1 en ${NUMERO}`);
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

  it('même identité (« v » initial admis) : lancé', async () => {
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

  it('identiteLue : comparaison exacte, aucune version prise au milieu d\'un texte, empreinte de 12 hex ou rien', () => {
    expect(identiteLue('3.1.1\n')).toEqual({ version: '3.1.1', empreinte: null });
    expect(identiteLue('v3.1.1\r\n')).toEqual({ version: '3.1.1', empreinte: null });
    expect(identiteLue('bienvenue\n3.1.10\n')?.version).toBe('3.1.10');
    expect(identiteLue('3.1.1-rc1')?.version).toBe('3.1.1-rc1');
    expect(identiteLue('3.1.1-rc1+0123456789ab')).toEqual({ version: '3.1.1-rc1', empreinte: '0123456789ab' });
    expect(identiteLue('3.1.10')?.version).not.toBe(identiteLue('3.1.1')?.version);
    expect(identiteLue('3.1.1-rc1')?.version).not.toBe(identiteLue('3.1.1')?.version);
    expect(identiteLue('node v22.1.0')).toBeNull();
    expect(identiteLue('3.1')).toBeNull();
    expect(identiteLue('')).toBeNull();
    // empreinte tronquée, trop longue, en majuscules : illisible, jamais prise pour une autre
    expect(identiteLue('3.1.1+0123456789a')).toBeNull();
    expect(identiteLue('3.1.1+0123456789abc')).toBeNull();
    expect(identiteLue('3.1.1+0123456789AB')).toBeNull();
  });

  it('clé version : une commande non vide, sinon refusée', () => {
    const m = { id: 'd', lancer: 'x', etat: 'y' };
    expect(lireMoteur('f', { machines: [{ ...m, version: 'ssh d cadence --version' }] }).machines[0]!.version).toBe('ssh d cadence --version');
    expect(lireMoteur('f', { machines: [m] }).machines[0]!.version).toBeUndefined();
    expect(() => lireMoteur('f', { machines: [{ ...m, version: ' ' }] })).toThrow('moteur.machines[0].version doit être une commande non vide');
  });
});

const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const commiter = (dir: string, m = 'c') => {
  execFileSync('git', [...ID, 'add', '-A'], { cwd: dir });
  execFileSync('git', [...ID, 'commit', '-qm', m], { cwd: dir });
};

describe('L1073 (revue) — le tirage juge aussi le cadence.yaml de HEAD, d\'où part le run', () => {
  it('HEAD refusé, arbre corrigé sans commit : sauté, la raison nomme le commit', async () => {
    const parent = tempDir();
    const dir = await projet(parent, 'alpha', COMPOSEE);
    commiter(dir);
    const tete = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
    writeFileSync(join(dir, 'cadence.yaml'), 'porte:\n  test: "true"\n');
    const s = await suivant(parent);
    expect(s.next).toBeNull();
    expect(s.skipped[0]!.reason).toBe(`porte refusée, cadence.yaml : au commit HEAD ${tete} : ${REFUS_COMPOSEE} (&&, ||, sous-shell) : le rejeu seul ne vaut que pour un lanceur unique`);
  });

  it('HEAD accepté, arbre gâté sans commit : sauté aussi (le prochain commit l\'emporterait), sans « au commit »', async () => {
    const parent = tempDir();
    const dir = await projet(parent, 'alpha', 'porte:\n  test: "true"\n');
    commiter(dir);
    writeFileSync(join(dir, 'cadence.yaml'), COMPOSEE);
    const s = await suivant(parent);
    expect(s.next).toBeNull();
    expect(s.skipped[0]!.reason).toMatch(new RegExp(`^porte refusée, cadence.yaml : ${REFUS_COMPOSEE}`));
  });

  it('HEAD et arbre acceptés (identiques ou non) : tiré ; HEAD sans cadence.yaml : l\'arbre seul', async () => {
    const parent = tempDir();
    const dir = await projet(parent, 'alpha', 'porte:\n  test: "true"\n');
    commiter(dir);
    expect((await suivant(parent)).next).toMatchObject({ project: 'alpha' });
    writeFileSync(join(dir, 'cadence.yaml'), 'porte:\n  test: npx vitest run\n');
    expect((await suivant(parent)).next).toMatchObject({ project: 'alpha' });
    const q = tempDir();
    const d2 = await projet(q, 'beta', null);
    commiter(d2);
    writeFileSync(join(d2, 'cadence.yaml'), 'porte:\n  test: "true"\n');
    expect((await suivant(q)).next).toMatchObject({ project: 'beta' });
  });

  it('revue du 12-12 (mineur 6) : HEAD sans cadence.yaml, arbre refusé (fichier non suivi) : sauté, comme verify --gate qui lit l\'arbre', async () => {
    const q = tempDir();
    const d = await projet(q, 'beta', null);
    commiter(d);
    writeFileSync(join(d, 'cadence.yaml'), COMPOSEE);
    const s = await suivant(q);
    expect(s.next).toBeNull();
    expect(s.skipped[0]!.reason).toMatch(new RegExp(`^porte refusée, cadence.yaml : ${REFUS_COMPOSEE}`));
  });
});

/**
 * Une copie git d'un faux paquet au commit : package.json (version, `files` : scripts/s.mjs publié), `fichiers` (chemin → contenu) commités,
 * dist/ ignoré par git comme dans cadence. `produits` : écrits après le commit (dist/ : jamais suivis).
 */
function copie(fichiers: Record<string, string>, o: { version?: string; produits?: Record<string, string> } = {}): string {
  const r = tempDir();
  const ecrire = (f: string, t: string) => {
    mkdirSync(join(r, f, '..'), { recursive: true });
    writeFileSync(join(r, f), t);
  };
  ecrire('package.json', JSON.stringify({ name: 'p', version: o.version ?? '3.1.1', files: ['bin', 'dist', 'scripts/s.mjs', 'README.md'] }));
  ecrire('.gitignore', 'dist/\nv2/dist/\n');
  for (const [f, t] of Object.entries(fichiers)) ecrire(f, t);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: r, stdio: 'ignore' });
  commiter(r);
  for (const [f, t] of Object.entries(o.produits ?? {})) ecrire(f, t);
  return r;
}
const hex = (identite: string): string => identite.split('+')[1]!;

describe('L1073 (revue du 10-12) — l\'identité : les sources suivies par git, jamais les fichiers produits', () => {
  const base = { 'src/porte/porte-config.ts': 'export const a = 1;', 'v2/src/run/run.ts': 'x', 'bin/cadence.js': 'b', 'scripts/s.mjs': 's', 'package-lock.json': '{"v":1}' };
  const construit = { 'dist/porte/porte-config.js': 'export const a = 1;', 'v2/dist/run/run.js': 'x' };

  it('le format est <version>+<12 hex> ; chaque source exécutée la change (src/, v2/src/, bin/, script publié, verrou des dépendances)', () => {
    const a = identiteDuCode({ racine: copie(base) });
    expect(a).toMatch(/^3\.1\.1\+[0-9a-f]{12}$/);
    expect(identiteDuCode({ racine: copie(base) })).toBe(a);
    for (const f of Object.keys(base)) expect(identiteDuCode({ racine: copie({ ...base, [f]: 'changé' }) }), f).not.toBe(a);
    expect(identiteDuCode({ racine: copie(base, { version: '3.1.10' }) })).toBe(`3.1.10+${hex(a)}`);
  });

  it('deux copies au même commit : un fichier périmé dans dist/ (source supprimée, tsc ne vide pas dist/) ne change pas l\'empreinte ; dist/ absent non plus', () => {
    const sans = identiteDuCode({ racine: copie(base) });
    const propre = identiteDuCode({ racine: copie(base, { produits: construit }) });
    const perimes = { ...construit, 'dist/orchestrate/cycle/a.js': 'vieux', 'dist/testgate.js': 'vieux', 'v2/dist/vieux.js': 'vieux' };
    const r = copie(base, { produits: perimes });
    expect(propre).toBe(sans);
    expect(identiteDuCode({ racine: r })).toBe(sans);
    // le même dossier, avant et après l'ajout d'un fichier périmé
    writeFileSync(join(r, 'dist/config.js'), 'encore un');
    expect(identiteDuCode({ racine: r })).toBe(sans);
  });

  it('un commit de plan, une doc, un test, un outil de test de scripts/ (non publié) ne la changent pas', () => {
    const a = identiteDuCode({ racine: copie(base) });
    const autres = { '.cadence/raf.yaml': 'lots: []', 'docs/x.md': '# x', 'test/t.test.ts': 't', 'scripts/golden-master.mjs': 'outil', 'scripts/fumee/f.mjs': 'outil' };
    expect(identiteDuCode({ racine: copie({ ...base, ...autres }) })).toBe(a);
    // le même outil, une fois publié (dans files), compte
    expect(identiteDuCode({ racine: copie({ ...base, ...autres, 'scripts/s.mjs': 'outil' }) })).not.toBe(a);
  });

  it('deux arbres qui ne diffèrent que par la frontière entre fichiers, ou par un nom, ne se confondent pas', () => {
    const a = identiteDuCode({ racine: copie({ 'src/a.ts': '12', 'src/b.ts': '3' }) });
    expect(identiteDuCode({ racine: copie({ 'src/a.ts': '1', 'src/b.ts': '23' }) })).not.toBe(a);
    expect(identiteDuCode({ racine: copie({ 'src/a.ts': '12', 'src/c.ts': '3' }) })).not.toBe(a);
    expect(identiteDuCode({ racine: copie({ 'src/a.ts': '12', 'src/b.ts': '3' }) })).toBe(a);
  });

  it('relue à chaque appel : une source suivie changée sans commit, ou supprimée, est vue aussitôt ; remise, l\'empreinte revient', () => {
    const r = copie(base);
    const a = identiteDuCode({ racine: r });
    writeFileSync(join(r, 'src/porte/porte-config.ts'), 'export const a = 3;');
    const change = identiteDuCode({ racine: r });
    expect(change).not.toBe(a);
    execFileSync('rm', [join(r, 'src/porte/porte-config.ts')]);
    expect([a, change]).not.toContain(identiteDuCode({ racine: r }));
    writeFileSync(join(r, 'src/porte/porte-config.ts'), base['src/porte/porte-config.ts']);
    expect(identiteDuCode({ racine: r })).toBe(a);
  });

  it('une variable GIT_DIR posée par un hook ne fait pas lire un autre dépôt', () => {
    const r = copie(base);
    const a = identiteDuCode({ racine: r });
    const autre = copie({ 'src/z.ts': 'z' });
    process.env.GIT_DIR = join(autre, '.git');
    try {
      expect(identiteDuCode({ racine: r })).toBe(a);
    } finally {
      delete process.env.GIT_DIR;
    }
  });

  it('git en échec dans une copie git (dépôt cassé) : une erreur qui le dit, jamais une empreinte partielle', () => {
    const r = copie(base);
    writeFileSync(join(r, '.git/HEAD'), 'cassé');
    expect(() => identiteDuCode({ racine: r })).toThrow(`empreinte du code : git ls-files en échec dans ${r}`);
  });

  it('copie compilée : une source modifiée après le build (git pull sans npm run prepare) = erreur qui nomme le fichier et la commande ; reconstruit : l\'identité', () => {
    const r = copie(base, { produits: { ...construit, 'dist/empreinte-du-code.js': 'x', 'v2/dist/cli.js': 'x' } });
    const dater = (f: string, s: number) => utimesSync(join(r, f), s, s);
    for (const f of Object.keys(base)) dater(f, 1000);
    dater('dist/empreinte-du-code.js', 2000);
    dater('v2/dist/cli.js', 2000);
    const a = identiteDuCode({ racine: r });
    expect(a).toMatch(/^3\.1\.1\+[0-9a-f]{12}$/);
    // la borne : une source de la même date que le build n'est pas plus récente
    dater('src/porte/porte-config.ts', 2000);
    expect(identiteDuCode({ racine: r })).toBe(a);
    dater('src/porte/porte-config.ts', 2001);
    expect(() => identiteDuCode({ racine: r })).toThrow(`empreinte du code : dist/ pas reconstruit dans ${r} (src/porte/porte-config.ts modifié après le dernier build) — y lancer npm run prepare`);
    expect(() => identiteDuCode({ racine: r, execute: 'dist' })).toThrow('npm run prepare');
    // sous les tests, les sources sont le code exécuté : rien à comparer
    expect(identiteDuCode({ racine: r, execute: 'src' })).toBe(a);
    // un fichier périmé de dist/, même récent, ne répare ni ne casse rien ; seul le build compte
    writeFileSync(join(r, 'dist/testgate.js'), 'vieux');
    expect(() => identiteDuCode({ racine: r })).toThrow('src/porte/porte-config.ts');
    dater('dist/empreinte-du-code.js', 2002);
    expect(identiteDuCode({ racine: r })).toBe(a);
    // v2 a son propre build ; bin/, un script, le verrou ne sont pas compilés : leur date ne dit rien
    dater('v2/src/run/run.ts', 2001);
    expect(() => identiteDuCode({ racine: r })).toThrow('(v2/src/run/run.ts modifié après le dernier build)');
    dater('v2/dist/cli.js', 2001);
    for (const f of ['bin/cadence.js', 'scripts/s.mjs', 'package-lock.json']) dater(f, 9000);
    expect(identiteDuCode({ racine: r })).toBe(a);
  });

  it('paquet publié (pas de .git) : le numéro seul, jamais une empreinte tirée de dist/ ; avec ou sans fichier périmé', () => {
    const paquet = tempDir();
    for (const [f, t] of Object.entries({ 'package.json': JSON.stringify({ name: 'p', version: '3.1.1', files: ['dist'] }), 'bin/cadence.js': 'b', 'scripts/s.mjs': 's', ...construit })) {
      mkdirSync(join(paquet, f, '..'), { recursive: true });
      writeFileSync(join(paquet, f), t);
    }
    expect(identiteDuCode({ racine: paquet })).toBe('3.1.1');
    writeFileSync(join(paquet, 'dist/perime.js'), 'vieux');
    expect(identiteDuCode({ racine: paquet })).toBe('3.1.1');
  });

  it('imprimerIdentite : identité = sortie et code 0 ; calcul en échec = code 1 et la raison, rien sur la sortie ; numéro seul = dit sur la sortie d\'erreur', () => {
    const jouer = (identite: () => string) => {
      const out: string[] = [];
      const err: string[] = [];
      return { code: imprimerIdentite({ out: (l) => out.push(l), err: (l) => err.push(l) }, identite), out, err };
    };
    expect(jouer(() => '3.1.1+0123456789ab')).toEqual({ code: 0, out: ['3.1.1+0123456789ab'], err: [] });
    expect(jouer(() => { throw new Error('empreinte du code : dist/ construit depuis d\'autres sources'); })).toEqual({ code: 1, out: [], err: ['empreinte du code : dist/ construit depuis d\'autres sources'] });
    const seul = jouer(() => '3.1.1');
    expect(seul.code).toBe(0);
    expect(seul.out).toEqual(['3.1.1']);
    expect(seul.err.join('\n')).toContain('ce paquet n\'est pas une copie git, ses sources ne sont pas suivies — numéro seul');
  });

  it('cadence --version --empreinte imprime l\'identité de ce paquet ; --version seul, le numéro', async () => {
    const d = tempDir();
    expect((await cad(d, '--version', '--empreinte')).out).toBe(ICI);
    expect((await cad(d, '--version')).out).toBe(NUMERO);
  });

  it('moteur : même numéro, empreinte différente : rien lancé, le trou dit les deux empreintes', async () => {
    const autre = `${NUMERO}+${ICI.endsWith('000000000000') ? '111111111111' : '000000000000'}`;
    const p = parentMoteur(`echo ${autre}`);
    await projet(p, 'alpha', 'porte:\n  test: "true"\n');
    const r = await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual([]);
    expect(r.out).toContain(`cadence ${NUMERO} sur m1 mais code différent (empreinte ${autre.split('+')[1]} là-bas, ${ICI.split('+')[1]} ici : sources d'un autre commit, ou changées sans commit)`);
    // revue du 10-12 : le conseil ne dit plus de reconstruire (reconstruire ne change pas l'empreinte des sources)
    expect(r.out).toContain('mettre les deux copies au même commit');
    expect(r.out).not.toContain('npm run prepare');
  });

  it('moteur : même numéro sans empreinte (cadence --version, ou une cadence qui ne la connaît pas) : rien lancé, la commande à mettre est dite', async () => {
    const p = parentMoteur(`echo ${NUMERO}`);
    await projet(p, 'alpha', 'porte:\n  test: "true"\n');
    const r = await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual([]);
    expect(r.out).toContain(`cadence ${NUMERO} sur m1 sans empreinte du code`);
    expect(r.out).toContain('« cadence --version --empreinte », depuis une copie git de cadence');
  });
});

describe('L1073 (revue) — moteur : la cadence relue avant chaque lancement ; une connexion coupée garde sa place', () => {
  /** m1 à `places` places ; `lancer` reçoit {projet} ; la commande version lit version.txt. */
  function machine(places: number, lancer: string): string {
    const p = tempDir();
    writeFileSync(join(p, 'etat-m1.json'), '[]');
    writeFileSync(join(p, 'version.txt'), `${ICI}\n`);
    writeFileSync(join(p, 'cadence.yaml'), ['moteur:', '  machines:', '    - id: m1', `      places: ${places}`,
      `      lancer: 'echo "{machine} {projet}:{lot}" >> ${p}/lances.log; ${lancer}'`, "      etat: 'cat etat-m1.json'", "      version: 'cat version.txt'", ''].join('\n'));
    return p;
  }

  it('la machine change de code pendant le 1er lancement : le 2e lot n\'est pas lancé au même passage, le trou le dit', async () => {
    const p = machine(2, `test {projet} = alpha && echo 2.0.21 > ${'$'}(dirname {dir})/version.txt; true`);
    for (const n of ['alpha', 'beta']) await projet(p, n, 'porte:\n  test: "true"\n');
    const r = await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual(['m1 alpha:L1']);
    expect(r.out).toContain(`machine m1 : 1/2 places prises — 1 libre, trou : cadence 2.0.21 sur m1, ${NUMERO} ici`);
  });

  it('la machine ne change pas : les deux places sont prises au même passage', async () => {
    const p = machine(2, 'true');
    for (const n of ['alpha', 'beta']) await projet(p, n, 'porte:\n  test: "true"\n');
    await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm1 beta:L1']);
  });

  it('revue (mineur 3) : sans plafond de runs, ssh coupé (255) sur une machine à une place : pas de 2e run au même passage, la ligne le dit', async () => {
    const p = machine(1, 'echo Connection closed >&2; exit 255');
    for (const n of ['alpha', 'beta']) await projet(p, n, 'porte:\n  test: "true"\n');
    const r = await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual(['m1 alpha:L1']);
    expect(r.out).toContain('machine m1 : 1/1 places prises, dont 1 par un lancement en échec qui a pu démarrer');
    expect(r.out).not.toContain('plafond de runs');
  });

  it('sans plafond, deux places : 255 en garde une, le lot suivant prend l\'autre ; un refus franc (code 1) la rend', async () => {
    const p = machine(2, 'case {projet} in alpha) echo Connection closed >&2; exit 255;; beta) exit 1;; esac');
    for (const n of ['alpha', 'beta', 'gamma', 'delta']) await projet(p, n, 'porte:\n  test: "true"\n');
    const r = await cad(p, 'moteur', 'passe');
    // tirage alphabétique : alpha (255, place gardée), beta (code 1, place rendue), delta lancé ; gamma attend
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm1 beta:L1', 'm1 delta:L1']);
    expect(r.out).toContain('machine m1 : 2/2 places prises, dont 1 par un lancement en échec qui a pu démarrer');
  });

  /**
   * dark (une place, ssh coupé : 255 à chaque lancement) et m2 (`places2` places, sain) ; les deux états se lisent (la coupure ne touche que le lancement).
   * `parDepot` : runs au plus par dépôt (L1096 ; 1 quand un douteux doit tenir son dépôt).
   */
  function deuxMachines(places2 = 1, parDepot?: number): string {
    const p = tempDir();
    writeFileSync(join(p, 'etat.json'), '[]');
    const m = (id: string, lancer: string) => [`    - id: ${id}`, `      lancer: 'echo "{machine} {projet}:{lot}" >> ${p}/lances.log; ${lancer}'`, "      etat: 'cat etat.json'"];
    writeFileSync(join(p, 'cadence.yaml'), ['moteur:', ...(parDepot ? [`  parDepot: ${parDepot}`] : []), '  machines:', ...m('dark', 'echo Connection closed >&2; exit 255'), ...m('m2', 'true'), `      places: ${places2}`, ''].join('\n'));
    return p;
  }
  const etatMoteur = () => JSON.parse(readFileSync(join(home, 'moteur', 'etat.json'), 'utf8')) as { lances: { projet: string; machine: string; douteux?: string }[]; refus: Record<string, number> };

  it('revue du 12-12 (majeur 2) : dark à une place rend 255, trois projets tirables — un seul douteux, un seul refus ; m2 prend le suivant, le 3e n\'est ni lancé ni refusé', async () => {
    const p = deuxMachines();
    for (const n of ['alpha', 'beta', 'gamma']) await projet(p, n, 'porte:\n  test: "true"\n');
    const r = await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual(['dark alpha:L1', 'm2 beta:L1']);
    expect(etatMoteur().lances.map((l) => `${l.machine} ${l.projet}${l.douteux ? ' douteux' : ''}`)).toEqual(['dark alpha douteux', 'm2 beta']);
    expect(etatMoteur().refus).toEqual({ 'alpha:L1': 1 });
    expect(r.out).toContain('machine dark : 1/1 places prises, dont 1 par un lancement en échec qui a pu démarrer');
    expect(r.out).toContain('machine m2 : 1/1 places prises');
  });

  it('revue du 12-12 (majeur 2) : la coupure dure, passage suivant pendant la grâce — ni le douteux ni un autre lot de son projet ne part sur m2 (place libre), aucun refus de plus', async () => {
    const p = deuxMachines(2, 1);
    for (const n of ['alpha', 'beta']) await projet(p, n, 'porte:\n  test: "true"\n');
    // un 2e lot d'alpha : le projet entier est tenu par le douteux (son dépôt, un run au plus : L1096), pas seulement son lot
    const plan = Plan.load(join(p, 'alpha', '.cadence/raf.yaml'));
    plan.add('Lot alpha 2', '2026-12-10', { estimate: 1 });
    plan.save();
    const r1 = await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual(['dark alpha:L1', 'm2 beta:L1']);
    expect(r1.out).toContain('machine m2 : 1/2 places prises');
    const r2 = await cad(p, 'moteur', 'passe');
    expect(lances(p)).toEqual(['dark alpha:L1', 'm2 beta:L1']);
    expect(etatMoteur().refus).toEqual({ 'alpha:L1': 1 });
    expect(r2.out).toContain('machine dark : 1/1 places prises');
    expect(r2.out).not.toContain('refusé');
  });
});

describe('L1073 (revue du 10-12, mineur) — moteur : l\'identité du lead calculée seulement pour une clé version, un calcul en échec ne perd pas un lancement', () => {
  const passe = (p: string, identite: () => string): string =>
    passage(p, '2026-12-10', { env: { RAF_TODAY: '2026-12-10', HOME: home, CADENCE_HOME: home, CADENCE_MAX_SESSIONS: '3' }, now: T0, horloge: () => T0, home, identite }).join('\n');
  /** m1 à deux places, `version` imprime l'identité `v`. */
  function deuxPlaces(v: string): string {
    const p = tempDir();
    writeFileSync(join(p, 'etat-m1.json'), '[]');
    writeFileSync(join(p, 'cadence.yaml'), ['moteur:', '  machines:', '    - id: m1', '      places: 2',
      `      lancer: 'echo "{machine} {projet}:{lot}" >> ${p}/lances.log'`, "      etat: 'cat etat-m1.json'", `      version: 'echo ${v}'`, ''].join('\n'));
    return p;
  }
  const V = '3.1.1+0123456789ab';

  it('machine sans clé version : l\'identité du lead n\'est jamais calculée, le lot part', async () => {
    const p = parentMoteur(null);
    await projet(p, 'alpha', 'porte:\n  test: "true"\n');
    let appels = 0;
    passe(p, () => { appels += 1; throw new Error('ne doit pas être calculée'); });
    expect(appels).toBe(0);
    expect(lances(p)).toEqual(['m1 alpha:L1']);
  });

  it('machine avec clé version : relue avant chaque lancement (2 lots, 2 lectures)', async () => {
    const p = deuxPlaces(V);
    for (const n of ['alpha', 'beta']) await projet(p, n, 'porte:\n  test: "true"\n');
    let appels = 0;
    passe(p, () => { appels += 1; return V; });
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm1 beta:L1']);
    expect(appels).toBe(2);
  });

  it('le calcul échoue avant le 2e lancement : trou qui le dit, le 1er lot reste noté et n\'est pas relancé au passage suivant', async () => {
    const p = deuxPlaces(V);
    for (const n of ['alpha', 'beta']) await projet(p, n, 'porte:\n  test: "true"\n');
    let appels = 0;
    const out = passe(p, () => {
      appels += 1;
      if (appels > 1) throw new Error('ENOENT: no such file or directory, open src/x.ts\nsuite');
      return V;
    });
    expect(lances(p)).toEqual(['m1 alpha:L1']);
    expect(out).toContain('1 libre, trou : identité du code du lead illisible (ENOENT: no such file or directory, open src/x.ts) : rien lancé sur m1');
    expect(out).not.toContain('suite');
    passe(p, () => V);
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm1 beta:L1']);
  });

  it('une exception après un lancement (journal du moteur remplacé par un dossier pendant le lancement) : le passage lève, mais le lot lancé est noté dans l\'état', async () => {
    const p = tempDir();
    const journal = join(home, 'moteur', 'journal.jsonl');
    writeFileSync(join(p, 'etat-m1.json'), '[]');
    writeFileSync(join(p, 'cadence.yaml'), ['moteur:', '  machines:', '    - id: m1', '      places: 2',
      `      lancer: 'echo "{machine} {projet}:{lot}" >> ${p}/lances.log; rm -f ${journal}; mkdir -p ${journal}'`, "      etat: 'cat etat-m1.json'", ''].join('\n'));
    for (const n of ['alpha', 'beta']) await projet(p, n, 'porte:\n  test: "true"\n');
    expect(() => passe(p, () => V)).toThrow(/EISDIR/);
    expect(lances(p)).toEqual(['m1 alpha:L1']);
    const etat = JSON.parse(readFileSync(join(home, 'moteur', 'etat.json'), 'utf8')) as { lances: { projet: string; lot: string }[] };
    expect(etat.lances.map((l) => `${l.projet}:${l.lot}`)).toEqual(['alpha:L1']);
    // le journal réparé, le passage suivant ne relance pas alpha
    execFileSync('rm', ['-rf', journal]);
    writeFileSync(join(p, 'cadence.yaml'), readFileSync(join(p, 'cadence.yaml'), 'utf8').replace(/; rm -f .*'/, "'"));
    passe(p, () => V);
    expect(lances(p)).toEqual(['m1 alpha:L1', 'm1 beta:L1']);
  });

  it('le calcul échoue dès le 1er : rien lancé, la machine le dit', async () => {
    const p = deuxPlaces(V);
    await projet(p, 'alpha', 'porte:\n  test: "true"\n');
    const out = passe(p, () => { throw new Error('empreinte du code : dist/ construit depuis d\'autres sources'); });
    expect(lances(p)).toEqual([]);
    expect(out).toContain('machine m1 : 0/2 places prises — libre, identité du code du lead illisible (empreinte du code : dist/ construit depuis d\'autres sources)');
  });

  it('lead sans empreinte (paquet publié) : rien lancé, le trou dit que c\'est le lead qui n\'en a pas', async () => {
    const p = deuxPlaces(V);
    await projet(p, 'alpha', 'porte:\n  test: "true"\n');
    const out = passe(p, () => '3.1.1');
    expect(lances(p)).toEqual([]);
    expect(out).toContain('cadence 3.1.1 ici sans empreinte du code (paquet publié, pas une copie git), 0123456789ab sur m1');
    // les deux sans empreinte : celle de la machine est dite d'abord (la commande à corriger)
    const q = deuxPlaces('3.1.1');
    await projet(q, 'alpha', 'porte:\n  test: "true"\n');
    expect(passe(q, () => '3.1.1')).toContain('cadence 3.1.1 sur m1 sans empreinte du code');
    expect(lances(q)).toEqual([]);
  });
});

describe('L1073 — refusAuCommit, le juge que la porte de cadence run charge (v2/src/run/config-du-lead.ts)', () => {
  it('juge le fichier du commit, pas celui de l\'arbre ; absent au commit : null (les défauts) ; commit introuvable : un refus qui le dit', async () => {
    const parent = tempDir();
    const dir = await projet(parent, 'alpha', COMPOSEE);
    expect(refusAuCommit(dir, 'HEAD')).toBe(`commit HEAD introuvable dans ${dir}`);
    commiter(dir, 'refusé');
    writeFileSync(join(dir, 'cadence.yaml'), 'porte:\n  test: "true"\n');
    expect(refusAuCommit(dir, 'HEAD')).toMatch(new RegExp(`^${REFUS_COMPOSEE}`));
    commiter(dir, 'accepté');
    expect(refusAuCommit(dir, 'HEAD')).toBeNull();
    expect(refusAuCommit(dir, 'HEAD~1')).toMatch(new RegExp(`^${REFUS_COMPOSEE}`));
    execFileSync('git', ['rm', '-q', 'cadence.yaml'], { cwd: dir });
    commiter(dir, 'sans config');
    writeFileSync(join(dir, 'cadence.yaml'), COMPOSEE);
    expect(refusAuCommit(dir, 'HEAD')).toBeNull();
  });
});
