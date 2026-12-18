import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { garderRunsVus, lireRunsVus } from '../src/lead/finis-vus.js';
import { runsDistants } from '../src/lead/runs-distants.js';
import { ecrireEtat } from '../src/lead/moteur-etat.js';
import { inscrireCreneau, prendreVerrou, rendreVerrou } from '../v2/src/verrou.js';
import { tempDir } from './helpers.js';

// Le mod est hors du typecheck de cadence (tsconfig.json) : ses modules sont chargés à l'exécution, par une URL que tsc ne suit pas.
const { COLLECTOR } = (await import(new URL('../plugins/cadence-hud/hooks/collect.ts', import.meta.url).href)) as { COLLECTOR: string };
type Engine = {
  runs: { machine: string; projet: string; lot: string; run?: string }[]; revues: number; actif: boolean; at: number | null; illisible: boolean;
  releves?: { machine: string; projet: string; lot: string; at: number; run?: string }[];
};
const format = (await import(new URL('../plugins/cadence-hud/hooks/format.ts', import.meta.url).href)) as {
  closeLine: (r: Record<string, unknown>, stale?: number, now?: number) => { text: string; live: boolean };
  engineRunRows: (engine: Engine | null) => string[];
};

// L1120 : le 09-12, la bande disait « rien ne tourne : tu peux fermer » alors que cadence L1003, L997 et L1002 tournaient sur mini-blue et dark-blue,
// lancés par dark-blue.sh et mini-blue-run.sh, hors du moteur : ni son état ni son journal ne les connaissaient. Ce que chaque machine montre est gardé
// par chaque tirage (cadence suivant, le tour, le moteur) dans <CADENCE_HOME>/moteur/runs-vus/ (src/lead/finis-vus.ts) : le collecteur le lit, sans ssh.
// Les relevés sont écrits ici par le vrai garderRunsVus : un format changé d'un côté rougit ce test.

const BOUCLE = `moteur-boucle-test-${process.pid}`;
const nettoyer: (() => void)[] = [];
afterEach(() => {
  for (const f of nettoyer.splice(0).reverse()) f();
});

const iso = (min: number): string => new Date(Date.now() - min * 60_000).toISOString();
/** « AAAA-MM-JJ HH:MM » en heure locale, il y a `min` minutes : ce qu'écrit le moteur à son journal. */
const quand = (min: number): string => {
  const d = new Date(Date.now() - min * 60_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function lieux(): { home: string; parent: string; cwd: string; journal: string } {
  const root = tempDir(), home = join(root, 'home'), parent = join(root, 'dev'), cwd = join(parent, 'proj');
  mkdirSync(join(parent, '.cadence'), { recursive: true });
  mkdirSync(join(parent, '.cadence-run'), { recursive: true });
  mkdirSync(cwd, { recursive: true });
  return { home, parent, cwd, journal: join(parent, '.cadence', 'moteur.log') };
}

function collecte(home: string, cwd: string, env: Record<string, string | undefined> = {}): Engine | null {
  const base: Record<string, string | undefined> = { ...process.env, CADENCE_HOME: home, CADENCE_HUD_BOUCLE: BOUCLE, CADENCE_HUD_MACHINE: 'ici' };
  delete base.CADENCE_HUD_JOURNAL;
  const run = spawnSync('python3', ['-I', '-c', COLLECTOR], { encoding: 'utf8', cwd, env: { ...base, ...env } as NodeJS.ProcessEnv });
  expect(run.status, run.stderr).toBe(0);
  return (JSON.parse(run.stdout) as { moteur: Engine | null }).moteur;
}

type Vu = { cle: string; quoi: string; run?: string; enCours?: true };
const enCours = (cle: string, run?: string): Vu => ({ cle, quoi: 'run en cours', ...(run ? { run } : {}), enCours: true });
const fini = (cle: string, run?: string): Vu => ({ cle, quoi: 'run fini', ...(run ? { run } : {}) });
const garder = (home: string, machine: string, lu: string, runs: Vu[]): void => {
  expect(garderRunsVus(home, new Map([[machine, { lu, runs }]]))).toBe(true);
};
const ligne = (engine: Engine | null): string =>
  format.closeLine({ session: false, runs: 0, agents: 0, commands: 0, holds: 0, bench: false, engine }, 0, Date.now()).text;

/** Un run local vivant : son état, son verrou tenu par ce processus, son inscription au registre des créneaux (comme v2/src/run/run.ts). */
function runLocal(home: string, parent: string, id: string, lot: string): void {
  const avant = process.env.CADENCE_HOME;
  process.env.CADENCE_HOME = home;
  nettoyer.push(() => {
    if (avant === undefined) delete process.env.CADENCE_HOME;
    else process.env.CADENCE_HOME = avant;
  });
  const fichier = join(parent, '.cadence-run', `proj-${id}.json`);
  writeFileSync(fichier, JSON.stringify({ id, repo: join(parent, 'proj'), etat: 'en-cours', lot, demande: lot, debut: iso(10) }));
  const verrou = fichier.replace(/\.json$/, '.verrou');
  expect(prendreVerrou(verrou, 'session')).toBeNull();
  nettoyer.push(() => rendreVerrou(verrou));
  nettoyer.push(inscrireCreneau({ id, repo: join(parent, 'proj'), fichier }));
}

it('L1120 — le cas du 09-12 : trois runs lancés à la main (dark-blue.sh, mini-blue-run.sh), vus aux relevés, sans état ni journal du moteur : comptés et nommés avec leur machine', () => {
  const { home, cwd } = lieux();
  garder(home, 'dark-blue', iso(3), [enCours('cadence:L1003', 'r1003'), enCours('cadence:L997'), fini('cadence:L990', 'r990')]);
  garder(home, 'mini-blue', iso(2), [enCours('cadence:L1002', 'r1002')]);
  const moteur = collecte(home, cwd);
  expect(moteur).toMatchObject({ actif: false, illisible: false, revues: 0 });
  expect(moteur?.runs).toEqual([
    { machine: 'dark-blue', projet: 'cadence', lot: 'L1003', run: 'r1003' },
    { machine: 'dark-blue', projet: 'cadence', lot: 'L997' },
    { machine: 'mini-blue', projet: 'cadence', lot: 'L1002', run: 'r1002' },
  ]);
  // la date : celle du plus vieux relevé qui donne un run (sa lecture a commencé il y a 3 min)
  expect(Math.abs((moteur?.at ?? 0) - Date.parse(iso(3)))).toBeLessThan(5_000);
  expect(ligne(moteur)).toBe('▶ tourne encore : 3 runs du moteur (dark-blue 2, mini-blue 1)');
  expect(format.engineRunRows(moteur)).toEqual(['▶ sur dark-blue : cadence:L1003 · cadence:L997', '▶ sur mini-blue : cadence:L1002']);
});

it('L1120 — « tu peux fermer » seulement si rien ne vit nulle part : relevés sans run en cours, ou trop vieux (plus de 12 h)', () => {
  const { home, cwd } = lieux();
  garder(home, 'dark-blue', iso(5), [fini('cadence:L1003', 'r1003')]);
  garder(home, 'mini-blue', iso(13 * 60), [enCours('cadence:L1002', 'r1002')]);
  expect(collecte(home, cwd)).toBeNull();
  expect(ligne(null)).toBe('✓ rien ne tourne : tu peux fermer');
});

it('L1120 — un relevé vieux de 40 min compte, daté dans la ligne', () => {
  const { home, cwd } = lieux();
  garder(home, 'dark-blue', iso(40), [enCours('cadence:L1003')]);
  const moteur = collecte(home, cwd);
  expect(moteur?.runs).toHaveLength(1);
  expect(ligne(moteur)).toMatch(/^▶ tourne encore : 1 run du moteur \(dark-blue 1, état d'il y a (39|40|41) min\)$/);
});

it('L1120 — un run n’est compté qu’une fois : déjà au journal ou à l’état (machine sans la casse), ou run vivant d’ici (même id)', () => {
  const { home, cwd, parent, journal } = lieux();
  runLocal(home, parent, 'ici1', 'L5');
  writeFileSync(journal, `${quand(30)} LANCÉ Dark-Blue cadence:L1003\n`);
  ecrireEtat(home, {
    refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [],
    lances: [{ projet: 'eywa', lot: 'L40', machine: 'mini-blue', a: iso(20), run: 'y40' }],
  });
  garder(home, 'dark-blue', iso(2), [enCours('cadence:L1003', 'r1003'), enCours('proj:L5', 'ici1')]);
  garder(home, 'MINI-BLUE', iso(2), [enCours('eywa:L40', 'y40'), enCours('eywa:L41', 'y41')]);
  const moteur = collecte(home, cwd, { CADENCE_HUD_JOURNAL: journal });
  expect(moteur?.runs).toEqual([
    { machine: 'mini-blue', projet: 'eywa', lot: 'L40', run: 'y40' },
    { machine: 'Dark-Blue', projet: 'cadence', lot: 'L1003' },
    { machine: 'MINI-BLUE', projet: 'eywa', lot: 'L41', run: 'y41' },
  ]);
  expect(ligne(moteur)).toMatch(/^▶ tourne encore : 3 runs du moteur \(Dark-Blue 1, mini-blue 2\)$/);
  expect(format.engineRunRows(moteur)).toEqual(['▶ sur Dark-Blue : cadence:L1003', '▶ sur mini-blue : eywa:L40 · eywa:L41']);
});

it('L1120 — donnée périmée : un run que le journal ferme après le relevé a fini depuis ; fermé avant le relevé, c’est un run relancé à la main, il compte', () => {
  const { home, cwd, journal } = lieux();
  writeFileSync(journal, [
    `${quand(50)} LANCÉ dark-blue cadence:L1`,
    `${quand(10)} FINI dark-blue cadence:L1`, // fermé 10 min après le relevé de 20 min : fini depuis
    `${quand(50)} LANCÉ dark-blue cadence:L2`,
    `${quand(45)} A_REVOIR dark-blue cadence:L2`, // fermé avant le relevé : relancé à la main depuis (dark-blue.sh)
    '',
  ].join('\n'));
  garder(home, 'dark-blue', iso(20), [enCours('cadence:L1'), enCours('cadence:L2')]);
  const moteur = collecte(home, cwd, { CADENCE_HUD_JOURNAL: journal });
  expect(moteur?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: 'L2' }]);
});

it('L1120 — donnée périmée : un lot que l’état du moteur dit fini après le relevé ne compte plus ; fini avant, il compte', () => {
  const { home, cwd } = lieux();
  ecrireEtat(home, {
    refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [],
    lances: [
      { projet: 'cadence', lot: 'L1', machine: 'dark-blue', a: iso(60), fini: iso(5) },
      { projet: 'cadence', lot: 'L2', machine: 'dark-blue', a: iso(60), fini: iso(30) },
    ],
  });
  garder(home, 'dark-blue', iso(20), [enCours('cadence:L1'), enCours('cadence:L2')]);
  const moteur = collecte(home, cwd);
  expect(moteur?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: 'L2' }]);
});

it('L1120 — réponse en retard : le relevé lu est celui dont la lecture a commencé le plus tard, pas le dernier fichier écrit ; un fichier illisible fait lire le précédent', () => {
  const { home, cwd } = lieux();
  const dir = join(home, 'moteur', 'runs-vus', 'm-dark-blue');
  mkdirSync(dir, { recursive: true });
  const recent = Date.now() - 60_000, ancien = Date.now() - 10 * 60_000;
  // le plus récent dit le run fini ; l'ancien (le run en cours), écrit après lui, ne l'emporte pas
  writeFileSync(join(dir, `${recent}-1-aa.json`), JSON.stringify({ lu: new Date(recent).toISOString(), runs: [fini('cadence:L1003')] }));
  writeFileSync(join(dir, `${ancien}-2-bb.json`), JSON.stringify({ lu: new Date(ancien).toISOString(), runs: [enCours('cadence:L1003')] }));
  expect(collecte(home, cwd)).toBeNull();
  // un relevé plus récent encore, coupé à l'écriture : illisible, le précédent décide
  writeFileSync(join(dir, `${Date.now()}-3-cc.json`), '{"lu": "');
  expect(collecte(home, cwd)).toBeNull();
  // même instant au nom de fichier : le nom départage, comme lireRunsVus
  const m = join(home, 'moteur', 'runs-vus', 'm-mini-blue');
  mkdirSync(m, { recursive: true });
  writeFileSync(join(m, `${recent}-1-aa.json`), JSON.stringify({ lu: new Date(recent).toISOString(), runs: [fini('eywa:L1')] }));
  writeFileSync(join(m, `${recent}-1-bb.json`), JSON.stringify({ lu: new Date(recent).toISOString(), runs: [enCours('eywa:L1')] }));
  utimesSync(join(m, `${recent}-1-aa.json`), new Date(), new Date());
  expect(collecte(home, cwd)?.runs).toEqual([{ machine: 'mini-blue', projet: 'eywa', lot: 'L1' }]);
});

it('L1120 — deux entrées qui pourraient se confondre : le nom de machine encodé (« dark%2Fblue ») et un projet au chemin avec « : » (le lot est après le dernier « : »)', () => {
  const { home, cwd } = lieux();
  garder(home, 'dark/blue', iso(2), [enCours('a:b:L1')]);
  garder(home, 'dark-blue', iso(2), [enCours('a:b:L1')]);
  const moteur = collecte(home, cwd);
  expect(moteur?.runs).toEqual([
    { machine: 'dark/blue', projet: 'a:b', lot: 'L1' }, // « m-dark%2Fblue » se range avant « m-dark-blue »
    { machine: 'dark-blue', projet: 'a:b', lot: 'L1' },
  ]);
});

it('L1120 — des relevés qui ne se lisent pas ne valent jamais « rien ne tourne » ; une entrée mal formée est passée', () => {
  const { home, cwd } = lieux();
  garder(home, 'dark-blue', iso(2), [enCours(':L1'), enCours('cadence:'), enCours('sansdeuxpoints')]);
  expect(collecte(home, cwd)).toBeNull();
  const base = join(home, 'moteur', 'runs-vus');
  chmodSync(base, 0o000);
  nettoyer.push(() => chmodSync(base, 0o755));
  const moteur = collecte(home, cwd);
  // root lit un dossier sans droits : le test n'a de sens que pour un autre compte
  if (process.getuid?.() !== 0) {
    expect(moteur).toMatchObject({ illisible: true });
    expect(ligne(moteur)).toMatch(/^\? état du moteur illisible/);
  }
});

// Revue L1120 (second avis, majeur 1) : L997 relancé à la main (run r2) après la fin de r1 ; l'état du moteur dit r1 fini après le relevé qui montre r2
// en cours. Le collecteur comparait projet et lot seulement : r2 était caché, « tu peux fermer » pendant que r2 tournait.
it('revue L1120 — un run relancé (autre id) que l’état dit fini après le relevé : c’est l’ancien run qui a fini, le nouveau compte', () => {
  const { home, cwd } = lieux();
  ecrireEtat(home, {
    refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [],
    lances: [{ projet: 'cadence', lot: 'L997', machine: 'dark-blue', a: iso(90), run: 'r1', fini: iso(2) }],
  });
  garder(home, 'dark-blue', iso(5), [enCours('cadence:L997', 'r2')]);
  const moteur = collecte(home, cwd);
  expect(moteur?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: 'L997', run: 'r2' }]);
  expect(ligne(moteur)).toMatch(/^▶ tourne encore : 1 run du moteur \(dark-blue 1\)$/);
});

it('revue L1120 — témoin : le même run (même id) que l’état dit fini après le relevé a fini depuis ; un relevé sans id garde la règle des dates', () => {
  const { home, cwd } = lieux();
  ecrireEtat(home, {
    refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [],
    lances: [
      { projet: 'cadence', lot: 'L997', machine: 'dark-blue', a: iso(90), run: 'r1', fini: iso(2) },
      { projet: 'cadence', lot: 'L998', machine: 'dark-blue', a: iso(90), run: 'r8', fini: iso(2) },
    ],
  });
  garder(home, 'dark-blue', iso(5), [enCours('cadence:L997', 'r1'), enCours('cadence:L998')]);
  expect(collecte(home, cwd)).toMatchObject({ runs: [] });
});

it('revue L1120 — un run relancé à la main que le journal dit fermé après le relevé : l’état nomme le run du moteur (autre id), le relancé compte', () => {
  const { home, cwd, journal } = lieux();
  writeFileSync(journal, `${quand(90)} LANCÉ dark-blue cadence:L997\n${quand(2)} FINI dark-blue cadence:L997\n`);
  ecrireEtat(home, {
    refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [],
    lances: [{ projet: 'cadence', lot: 'L997', machine: 'dark-blue', a: iso(90), run: 'r1', fini: iso(2) }],
  });
  garder(home, 'dark-blue', iso(5), [enCours('cadence:L997', 'r2')]);
  expect(collecte(home, cwd, { CADENCE_HUD_JOURNAL: journal })?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: 'L997', run: 'r2' }]);
});

// Revue L1120 (second avis, mineur 3) : le seul relevé d'une machine, illisible (coupé à l'écriture : « { »), était passé sans rien dire : ligne verte.
it('revue L1120 — une machine dont aucun relevé ne se lit : « ? état du moteur illisible », jamais « tu peux fermer »', () => {
  const { home, cwd } = lieux();
  const dir = join(home, 'moteur', 'runs-vus', 'm-dark-blue');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${Date.now()}-1-aa.json`), '{');
  const moteur = collecte(home, cwd);
  expect(moteur).toMatchObject({ illisible: true, runs: [] });
  expect(ligne(moteur)).toMatch(/^\? état du moteur illisible/);
  // une forme étrange (JSON lisible, sans « lu » ni « runs ») ne vaut pas mieux
  writeFileSync(join(dir, `${Date.now()}-1-aa.json`), '{"x": 1}');
  expect(collecte(home, cwd)).toMatchObject({ illisible: true });
  // le relevé suivant, lisible, décide : la machine est lue. Le fichier illisible, plus récent, ne le fait plus retirer aussitôt écrit (avant, il
  // restait le seul gardé : la machine ne se lisait plus jamais, ni du HUD ni des tirages)
  garder(home, 'dark-blue', iso(3), [enCours('cadence:L1003')]);
  expect(collecte(home, cwd)).toMatchObject({ illisible: false, runs: [{ machine: 'dark-blue', projet: 'cadence', lot: 'L1003' }] });
  expect(lireRunsVus(home).get('dark-blue')?.runs).toEqual([enCours('cadence:L1003')]);
  expect(readdirSync(dir)).toHaveLength(1);
});

// Revue L1120 (premier avis, mineur 2) : un run arrêté sur une question (QUESTION au journal, `question` dans l'état de la machine) restait « en cours »
// au relevé : la bande disait « ▶ tourne encore » quand il attend Sylvain.
it('revue L1120 — un run arrêté sur une question n’est pas compté en cours : le relevé le marque, le collecteur le passe', () => {
  const { home, cwd } = lieux();
  const p = tempDir();
  writeFileSync(join(p, 'etat-dark.json'), JSON.stringify([
    { id: 'r5', projet: 'alpha', lot: 'L1', question: 'Quel nom ?' },
    { id: 'r6', projet: 'alpha', lot: 'L2' },
  ]));
  writeFileSync(join(p, 'cadence.yaml'), ['moteur:', '  machines:', '    - id: dark', "      lancer: 'true'", "      etat: 'cat etat-dark.json'"].join('\n') + '\n');
  expect(runsDistants(p, [], { env: process.env, now: new Date(), home })).not.toBeNull();
  const vu = lireRunsVus(home).get('dark');
  expect(vu?.runs).toEqual([
    expect.objectContaining({ cle: 'alpha:L1', run: 'r5', enCours: true, question: true }),
    expect.objectContaining({ cle: 'alpha:L2', run: 'r6', enCours: true }),
  ]);
  expect(vu?.runs[1]).not.toHaveProperty('question');
  const moteur = collecte(home, cwd);
  expect(moteur?.runs).toEqual([{ machine: 'dark', projet: 'alpha', lot: 'L2', run: 'r6' }]);
});

it('2e revue L1120 — l’id du run suit du relevé (et de l’état) jusqu’à la bande : `runs` et `releves` le portent, absent quand la source ne le donne pas', () => {
  const { home, cwd } = lieux();
  ecrireEtat(home, { refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [], lances: [{ projet: 'maritime-atlas', lot: 'Q4/accueil-4', machine: 'mini-blue', a: iso(20), run: '20261209150000-1' }] });
  garder(home, 'dark-blue', iso(3), [enCours('cadence:L1003', 'r1003'), enCours('cadence:L997')]);
  const moteur = collecte(home, cwd);
  expect(moteur?.runs).toEqual([
    { machine: 'mini-blue', projet: 'maritime-atlas', lot: 'Q4/accueil-4', run: '20261209150000-1' },
    { machine: 'dark-blue', projet: 'cadence', lot: 'L1003', run: 'r1003' },
    { machine: 'dark-blue', projet: 'cadence', lot: 'L997' },
  ]);
  expect(moteur?.releves?.map(({ at: _at, ...r }) => r)).toEqual([
    { machine: 'dark-blue', projet: 'cadence', lot: 'L1003', run: 'r1003' },
    { machine: 'dark-blue', projet: 'cadence', lot: 'L997' },
  ]);
});
