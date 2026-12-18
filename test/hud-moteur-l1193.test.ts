import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ecrireEtat, porteurIci, prendreVerrou as prendrePassage } from '../src/lead/moteur-etat.js';
import type { Lance } from '../src/lead/moteur-etat.js';
import { inscrireCreneau, prendreVerrou, rendreVerrou } from '../v2/src/verrou.js';
import { tempDir } from './helpers.js';

// Le mod est hors du typecheck de cadence (tsconfig.json) : son module est chargé à l'exécution, par une URL que tsc ne suit pas.
const { COLLECTOR } = (await import(new URL('../plugins/cadence-hud/hooks/collect.ts', import.meta.url).href)) as { COLLECTOR: string };

// L1193 : le 16-12 à 17 h 42, la bande disait « ✓ rien ne tourne : tu peux fermer » alors que 7 runs du moteur tournaient sur les 3 machines. Le collecteur
// rend désormais le moteur vu d'ici, lu dans son état (src/lead/moteur-etat.ts, écrit ici par le vrai ecrireEtat) : un champ renommé d'un côté rougit ce test.

type Moteur = { runs: { machine: string; projet: string; lot: string }[]; revues: number; actif: boolean; at: number | null; illisible: boolean } | null;

const nettoyer: (() => void)[] = [];
afterEach(() => {
  for (const f of nettoyer.splice(0).reverse()) f();
});

const vide = { refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [] };
const lance = (machine: string, lot: string, plus: Partial<Lance> = {}): Lance => ({ projet: 'cadence', lot, machine, a: '2026-12-16T16:00:00.000Z', ...plus });

// la vraie boucle du moteur peut tourner sur la machine qui joue ce test : le collecteur en cherche une au nom propre au test
const BOUCLE = `moteur-boucle-test-${process.pid}`;

function collecte(home: string, cwd: string): { moteur: Moteur; runs: { id: string }[] } {
  const run = spawnSync('python3', ['-I', '-c', COLLECTOR], { encoding: 'utf8', cwd, env: { ...process.env, CADENCE_HOME: home, CADENCE_HUD_BOUCLE: BOUCLE } });
  expect(run.status, run.stderr).toBe(0);
  return JSON.parse(run.stdout) as { moteur: Moteur; runs: { id: string }[] };
}

function lieux(): { home: string; cwd: string; parent: string; dir: string } {
  const root = tempDir(), home = join(root, 'home'), parent = join(root, 'dev'), dir = join(parent, '.cadence-run'), cwd = join(parent, 'proj');
  mkdirSync(dir, { recursive: true });
  mkdirSync(cwd, { recursive: true });
  return { home, cwd, parent, dir };
}

/** Un run local vivant : son état, son verrou tenu par ce processus, son inscription au registre des créneaux (comme v2/src/run/run.ts). */
function runLocal(home: string, dir: string, parent: string, id: string, lot: string): void {
  // le registre des créneaux suit CADENCE_HOME, comme pour run.ts
  const avant = process.env.CADENCE_HOME;
  process.env.CADENCE_HOME = home;
  nettoyer.push(() => {
    if (avant === undefined) delete process.env.CADENCE_HOME;
    else process.env.CADENCE_HOME = avant;
  });
  const fichier = join(dir, `proj-${id}.json`);
  writeFileSync(fichier, JSON.stringify({ id, repo: join(parent, 'proj'), etat: 'en-cours', lot, demande: lot, debut: '2026-12-16T16:00:00.000Z' }));
  const verrou = fichier.replace(/\.json$/, '.verrou');
  expect(prendreVerrou(verrou, 'session')).toBeNull();
  nettoyer.push(() => rendreVerrou(verrou));
  nettoyer.push(inscrireCreneau({ id, repo: join(parent, 'proj'), fichier }));
}

it('L1193 — sans moteur (ni état, ni passage, ni boucle), le collecteur rend moteur: null', () => {
  const { home, cwd } = lieux();
  expect(collecte(home, cwd).moteur).toBeNull();
});

it('L1193 — les runs du moteur sur toutes ses machines, sans ceux qui sont déjà des runs vivants d’ici (même id, ou même dépôt et lot), ni les finis', () => {
  const { home, cwd, parent, dir } = lieux();
  runLocal(home, dir, parent, 'ici1', 'L1193');
  runLocal(home, dir, parent, 'ici2', 'L1192');
  ecrireEtat(home, {
    ...vide,
    lances: [
      lance('fixe', 'L1193', { run: 'ici1' }), // déjà compté ici (même id)
      lance('fixe', 'L1192', { depot: join(parent, 'proj') }), // pas encore d'id, même dépôt et même lot qu'un run d'ici
      lance('fixe', 'L1180', { depot: join(parent, 'proj') }), // même dépôt, autre lot : un autre run
      lance('dark-blue', 'L1190', { run: 'x1' }),
      lance('dark-blue', 'L1191', { run: 'ici1' }), // même id sur une autre machine mais autre lot : pas confondu
      lance('mini-blue', 'L40', { projet: 'eywa', run: 'y1' }),
      lance('mini-blue', 'L41', { projet: 'eywa', run: 'y2', fini: '2026-12-16T16:30:00.000Z' }), // fini
    ],
  });
  const out = collecte(home, cwd);
  expect(out.runs.map(r => r.id).sort()).toEqual(['ici1', 'ici2']);
  expect(out.moteur).toMatchObject({ revues: 0, actif: false, illisible: false });
  expect(out.moteur?.runs).toEqual([
    { machine: 'fixe', projet: 'cadence', lot: 'L1180' },
    { machine: 'dark-blue', projet: 'cadence', lot: 'L1190', run: 'x1' }, // 2e revue L1120 : un run porte son id
    { machine: 'dark-blue', projet: 'cadence', lot: 'L1191', run: 'ici1' },
    { machine: 'mini-blue', projet: 'eywa', lot: 'L40', run: 'y1' },
  ]);
  expect(typeof out.moteur?.at).toBe('number');
  expect(Math.abs((out.moteur?.at ?? 0) - Date.now())).toBeLessThan(60_000);
});

it('L1193 — une revue jetable vivante compte, une revue rendue ou à porteur mort non ; une intégration vivante rend le moteur actif', () => {
  const { home, cwd } = lieux();
  const moi = porteurIci();
  ecrireEtat(home, {
    ...vide,
    lances: [
      lance('fixe', 'L1', { fini: 'x', revue: { a: 'x', fichier: 'r1', ...moi } }),
      lance('fixe', 'L2', { fini: 'x', revue: { a: 'x', fichier: 'r2', ...moi, verdict: 'conforme', fin: 'y' } }),
      lance('fixe', 'L3', { fini: 'x', revue: { a: 'x', fichier: 'r3', pid: 2 ** 22 + 7 } }),
      lance('fixe', 'L4', { fini: 'x', revue: { a: 'x', fichier: 'r4', pid: moi.pid, start: 'une-autre-heure' } }), // pid repris : mort
    ],
  });
  expect(collecte(home, cwd).moteur).toEqual(expect.objectContaining({ runs: [], revues: 1, actif: false }));
  ecrireEtat(home, { ...vide, lances: [lance('fixe', 'L5', { fini: 'x', enIntegration: moi })] });
  expect(collecte(home, cwd).moteur).toMatchObject({ runs: [], revues: 0, actif: true });
});

it('L1193 — un passage en cours (verrou du passage tenu par un vivant) rend le moteur actif, même sans état ; un verrou de mort non', () => {
  const { home, cwd } = lieux();
  const rendre = prendrePassage(home);
  expect(rendre).not.toBeNull();
  try {
    expect(collecte(home, cwd).moteur).toMatchObject({ actif: true, runs: [], illisible: false });
  } finally {
    rendre?.();
  }
  writeFileSync(join(home, 'moteur', 'passage.verrou'), JSON.stringify({ pid: 2 ** 22 + 7 }));
  expect(collecte(home, cwd).moteur).toBeNull();
  writeFileSync(join(home, 'moteur', 'passage.verrou'), String(process.pid)); // un pid seul, verrou d'avant l'heure de démarrage
  expect(collecte(home, cwd).moteur).toMatchObject({ actif: true });
});

it('L1193 — un état du moteur illisible est dit illisible, jamais lu comme « aucun run »', () => {
  const { home, cwd } = lieux();
  mkdirSync(join(home, 'moteur'), { recursive: true });
  for (const texte of ['{', '[]', '{"lances": "x"}']) {
    writeFileSync(join(home, 'moteur', 'etat.json'), texte);
    expect(collecte(home, cwd).moteur).toMatchObject({ illisible: true, runs: [] });
  }
});

const enfants: ChildProcess[] = [];
afterEach(() => {
  for (const c of enfants.splice(0)) c.kill('SIGKILL');
});

it('L1193 — la boucle du moteur (son script lancé par bash) rend le moteur actif ; le collecteur ne se prend pas pour elle', async () => {
  const { home, cwd } = lieux();
  // sans boucle : le collecteur ne se voit pas lui-même
  expect(collecte(home, cwd).moteur).toBeNull();
  const scripts = tempDir();
  const boucle = join(scripts, `${BOUCLE}.sh`);
  writeFileSync(boucle, 'sleep 30\n');
  const enfant = spawn('bash', [boucle], { stdio: 'ignore' });
  enfants.push(enfant);
  await new Promise(r => setTimeout(r, 300));
  expect(collecte(home, cwd).moteur).toMatchObject({ actif: true, runs: [] });
  // un processus qui n'a le nom qu'en argument (un éditeur, un grep) n'est pas la boucle
  enfant.kill('SIGKILL');
  const lecteur = spawn('sleep', ['30', boucle], { stdio: 'ignore' });
  enfants.push(lecteur);
  await new Promise(r => setTimeout(r, 300));
  expect(collecte(home, cwd).moteur).toBeNull();
});
