import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { inscrireCreneau, prendreVerrou, rendreVerrou } from '../v2/src/verrou.js';
import { tempDir } from './helpers.js';

// Le mod est hors du typecheck de cadence (tsconfig.json) : ses modules sont chargés à l'exécution, par une URL que tsc ne suit pas.
const { COLLECTOR } = (await import(new URL('../plugins/cadence-hud/hooks/collect.ts', import.meta.url).href)) as { COLLECTOR: string };
type Engine = { runs: { machine: string; projet: string; lot: string }[]; revues: number; actif: boolean; at: number | null; illisible: boolean };
type Info = { tool: string; label: string; since: number; persistent?: boolean; until?: number; seen?: number };
const format = (await import(new URL('../plugins/cadence-hud/hooks/format.ts', import.meta.url).href)) as {
  closeLine: (r: Record<string, unknown>, stale?: number, now?: number) => { text: string; live: boolean };
  splitCommands: (ids: readonly string[], info: Record<string, Info>, now: number) => { live: string[]; stale: string[] };
  notifiedLife: (origin: { kind?: string } | undefined, text: string) => string | null;
  withSeen: (info: Record<string, Info>, id: string, at: number) => Record<string, Info>;
  PERSISTENT_SILENCE_MS: number;
};

// Revue L1193 du 17-12, défaut 1 (majeur) : le moteur qui lance vraiment les runs (scripts/moteur-lots.sh) n'écrit pas moteur/etat.json, il écrit son
// journal <dossier du lead>/.cadence/moteur.log. Le 17-12 à 07 h 42, il a lancé 2 lots sur dark-blue : la bande devait dire « 2 runs du moteur
// (dark-blue 2) », et non « ✓ rien ne tourne » quand sa boucle est arrêtée.

const BOUCLE = `moteur-boucle-test-${process.pid}`;
const nettoyer: (() => void)[] = [];
const enfants: ChildProcess[] = [];
afterEach(() => {
  for (const f of nettoyer.splice(0).reverse()) f();
  for (const c of enfants.splice(0)) c.kill('SIGKILL');
});

/** « AAAA-MM-JJ HH:MM » en heure locale, il y a `min` minutes : ce qu'écrit le moteur. */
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

it('revue L1193, défaut 1 — le scénario du 17-12 : 2 LANCÉ sur dark-blue au journal, sans état ni boucle : « 2 runs du moteur (dark-blue 2) »', () => {
  const { home, cwd, journal } = lieux();
  writeFileSync(journal, [
    `${quand(40)} FABLE cadence:L1104 : 2 revues non conformes au journal du moteur → --modele fable`,
    `${quand(40)} LANCÉ dark-blue cadence:L1104`,
    `${quand(40)} LANCÉ dark-blue cadence:L1137`,
    `${quand(40)} ATTENTE mini-blue écartée par ou-lancer (chaude, chargée ou injoignable)`,
    '',
  ].join('\n'));
  const moteur = collecte(home, cwd);
  expect(moteur).toMatchObject({ actif: false, illisible: false, revues: 0 });
  expect(moteur?.runs).toEqual([
    { machine: 'dark-blue', projet: 'cadence', lot: 'L1104' },
    { machine: 'dark-blue', projet: 'cadence', lot: 'L1137' },
  ]);
  const at = moteur?.at ?? 0;
  expect(Math.abs(at - Date.now())).toBeLessThan(60_000);
  const ligne = format.closeLine({ session: false, runs: 0, agents: 0, commands: 0, holds: 0, bench: false, engine: moteur }, 0, Date.now());
  expect(ligne).toEqual({ text: '▶ tourne encore : 2 runs du moteur (dark-blue 2)', live: true });
});

it('revue L1193, défaut 1 — toute ligne plus récente de la même machine et du même projet:lot ferme le run ; une autre machine, un autre projet ou un autre lot non', () => {
  const { home, cwd, journal } = lieux();
  const fermes = ['FINI', 'A_REVOIR', 'INTÉGRÉ', 'RELANCE', 'QUESTION', 'VIDE', 'ARRÊTÉ'];
  writeFileSync(journal, [
    ...fermes.flatMap((mot, i) => [`${quand(60)} LANCÉ dark-blue cadence:L${i}`, `${quand(30)} ${mot} dark-blue cadence:L${i} : fin`]),
    `${quand(60)} LANCÉ dark-blue cadence:L100`,
    `${quand(30)} FINI mini-blue cadence:L100 rc=integre`, // une autre machine : ne ferme pas
    `${quand(60)} LANCÉ mini-blue eywa:L7`,
    `${quand(30)} FINI mini-blue cadence:L7 rc=integre`, // un autre projet, même lot : ne ferme pas
    `${quand(60)} LANCÉ mini-blue eywa:L1`,
    `${quand(30)} FINI mini-blue eywa:L11 rc=integre`, // un lot qui commence pareil : ne ferme pas
    `${quand(50)} LANCÉ big-blue cadence:L200`,
    `${quand(45)} FINI big-blue cadence:L200 rc=integre`,
    `${quand(20)} LANCÉ big-blue cadence:L200`, // relancé après sa fin : ouvert de nouveau
    `${quand(10)} REVUE cadence:L200 (big-blue/L200 0ea9001) : non conforme → .cadence/revues/cadence-L200.md`, // sans machine : ne ferme pas
    '',
  ].join('\n'));
  expect(collecte(home, cwd)?.runs).toEqual([
    { machine: 'dark-blue', projet: 'cadence', lot: 'L100' },
    { machine: 'mini-blue', projet: 'eywa', lot: 'L7' },
    { machine: 'mini-blue', projet: 'eywa', lot: 'L1' },
    { machine: 'big-blue', projet: 'cadence', lot: 'L200' },
  ]);
});

it('revue L1193, défaut 1 — un LANCÉ de plus de 12 h sans suite n’est plus un run vivant ; à 11 h 50 il l’est encore', () => {
  const { home, cwd, journal } = lieux();
  writeFileSync(journal, `${quand(12 * 60 + 10)} LANCÉ dark-blue maritime-atlas:FOUDRE-VIDE1\n${quand(11 * 60 + 50)} LANCÉ mini-blue fonds-ecran:L13\n`);
  expect(collecte(home, cwd)?.runs).toEqual([{ machine: 'mini-blue', projet: 'fonds-ecran', lot: 'L13' }]);
  // seul le vieux : aucun run, ni boucle, ni état : pas de moteur à montrer
  writeFileSync(journal, `${quand(12 * 60 + 10)} LANCÉ dark-blue maritime-atlas:FOUDRE-VIDE1\n`);
  expect(collecte(home, cwd)).toBeNull();
});

it('revue L1193, défaut 1 — une dernière ligne sans fin de ligne s’écrit encore : ni ouverture fantôme, ni fermeture tronquée', () => {
  const { home, cwd, journal } = lieux();
  writeFileSync(journal, `${quand(30)} LANCÉ dark-blue cadence:L1193\n${quand(1)} LANCÉ mini-blue cadence:L11`);
  expect(collecte(home, cwd)?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: 'L1193' }]);
  writeFileSync(journal, `${quand(30)} LANCÉ dark-blue cadence:L1193\n${quand(1)} FINI dark-blue cadence:L1193`);
  expect(collecte(home, cwd)?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: 'L1193' }]);
  writeFileSync(journal, `${quand(30)} LANCÉ dark-blue cadence:L1193\n${quand(1)} FINI dark-blue cadence:L1193 rc=integre\n`);
  expect(collecte(home, cwd)).toBeNull();
});

it('revue L1193, défaut 1 — le journal se trouve en remontant depuis le cwd (dossier du lead) ; CADENCE_HUD_JOURNAL en nomme un autre', () => {
  const { home, cwd, journal } = lieux();
  writeFileSync(journal, `${quand(5)} LANCÉ dark-blue cadence:L1\n`);
  const profond = join(cwd, 'src', 'a');
  mkdirSync(profond, { recursive: true });
  expect(collecte(home, profond)?.runs).toEqual([{ machine: 'dark-blue', projet: 'cadence', lot: 'L1' }]);
  const autre = join(tempDir(), 'm.log');
  writeFileSync(autre, `${quand(5)} LANCÉ mini-blue eywa:L2\n`);
  expect(collecte(home, cwd, { CADENCE_HUD_JOURNAL: autre })?.runs).toEqual([{ machine: 'mini-blue', projet: 'eywa', lot: 'L2' }]);
});

it('revue L1193, défaut 1 — un run du journal déjà vivant ici (cette machine, même lot, clone de ce projet) compte une fois ; ailleurs ou autre projet, il compte', () => {
  const { home, cwd, parent, journal } = lieux();
  const avant = process.env.CADENCE_HOME;
  process.env.CADENCE_HOME = home;
  nettoyer.push(() => {
    if (avant === undefined) delete process.env.CADENCE_HOME;
    else process.env.CADENCE_HOME = avant;
  });
  // un run local tel que cadence run l'écrit : dépôt cloné « .bb-<projet>-<lot> », état dans .cadence-run, verrou tenu, inscrit au registre
  const locaux: [string, string, string][] = [['r1', '.bb-cadence-L1193', 'L1193'], ['r2', '.bb-maritime-atlas-Q4_accueil-4-ux9', 'Q4/accueil-4-ux9']];
  for (const [id, depot, lot] of locaux) {
    const fichier = join(parent, '.cadence-run', `${depot}-${id}.json`);
    writeFileSync(fichier, JSON.stringify({ id, repo: join(parent, depot), etat: 'en-cours', lot, debut: new Date().toISOString() }));
    const verrou = fichier.replace(/\.json$/, '.verrou');
    expect(prendreVerrou(verrou, 'session')).toBeNull();
    nettoyer.push(() => rendreVerrou(verrou));
    nettoyer.push(inscrireCreneau({ id, repo: join(parent, depot), fichier }));
  }
  writeFileSync(journal, [
    `${quand(20)} LANCÉ Ici cadence:L1193`, // ce run-ci (nom de machine en capitales) : déjà compté
    `${quand(20)} LANCÉ ici maritime-atlas:Q4/accueil-4-ux9`, // l'autre run local : déjà compté
    `${quand(20)} LANCÉ dark-blue cadence:L1193`, // même lot sur une autre machine : un autre run
    `${quand(20)} LANCÉ ici eywa:L1193`, // même lot d'un autre projet, ici : un autre run
    `${quand(20)} LANCÉ ici atlas:Q4/accueil-4-ux9`, // projet dont le nom finit celui du clone : un autre run
    '',
  ].join('\n'));
  expect(collecte(home, cwd)?.runs).toEqual([
    { machine: 'dark-blue', projet: 'cadence', lot: 'L1193' },
    { machine: 'ici', projet: 'eywa', lot: 'L1193' },
    { machine: 'ici', projet: 'atlas', lot: 'Q4/accueil-4-ux9' },
  ]);
});

it('revue L1193, défaut 1 — un journal qui ne se lit pas est un état illisible, jamais « rien ne tourne »', () => {
  if (process.getuid?.() === 0) return; // root lit tout : le cas ne se fabrique pas
  const { home, cwd, journal } = lieux();
  writeFileSync(journal, `${quand(5)} LANCÉ dark-blue cadence:L1\n`);
  chmodSync(journal, 0o000);
  nettoyer.push(() => chmodSync(journal, 0o644));
  const moteur = collecte(home, cwd);
  expect(moteur).toMatchObject({ illisible: true, runs: [] });
  expect(format.closeLine({ session: false, runs: 0, agents: 0, commands: 0, holds: 0, bench: false, engine: moteur }).live).toBe(true);
});

it('revue L1193, défaut 1 — un passage de scripts/moteur-lots.sh en cours rend le moteur actif (sans nom de test imposé)', async () => {
  const { home, cwd } = lieux();
  const script = join(tempDir(), 'moteur-lots.sh');
  writeFileSync(script, 'sleep 30\n');
  enfants.push(spawn('bash', [script], { stdio: 'ignore' }));
  await new Promise(r => setTimeout(r, 300));
  expect(collecte(home, cwd, { CADENCE_HUD_BOUCLE: undefined })).toMatchObject({ actif: true });
  // avec un nom imposé (les tests), seul ce nom est cherché : le passage ci-dessus ne compte plus
  expect(collecte(home, cwd)).toBeNull();
});

// Revue L1193 du 17-12, défaut 2 (mineur) : l'avis de fin d'un Monitor persistant se perd : la bande gardait « 1 moniteur » jusqu'au redémarrage.

const H = 3600_000, NOW = Date.parse('2026-12-17T09:00:00.000Z');

it('revue L1193, défaut 2 — un moniteur persistant muet depuis 6 h est « sans fin vue » ; un événement récent le garde en cours', () => {
  const info: Record<string, Info> = {
    jeune: { tool: 'Monitor', label: 'a', since: NOW - (format.PERSISTENT_SILENCE_MS - 60_000), persistent: true },
    muet: { tool: 'Monitor', label: 'b', since: NOW - format.PERSISTENT_SILENCE_MS, persistent: true },
    parle: { tool: 'Monitor', label: 'c', since: NOW - 30 * H, persistent: true, seen: NOW - 10 * 60_000 },
    vieuxSigne: { tool: 'Monitor', label: 'd', since: NOW - 30 * H, persistent: true, seen: NOW - 7 * H },
  };
  expect(format.PERSISTENT_SILENCE_MS).toBe(6 * H);
  expect(format.splitCommands(['jeune', 'muet', 'parle', 'vieuxSigne'], info, NOW)).toEqual({ live: ['jeune', 'parle'], stale: ['muet', 'vieuxSigne'] });
  // la bande repasse au vert, en disant la commande sans fin vue
  const { live, stale } = format.splitCommands(['muet'], info, NOW);
  expect(live).toEqual([]);
  expect(format.closeLine({ session: false, runs: 0, agents: 0, commands: 0, monitors: 0, holds: 0, bench: false, engine: null }, stale.length, NOW))
    .toEqual({ text: '✓ rien ne tourne : tu peux fermer (1 cmd sans fin vue : /hud cmd)', live: false });
});

it('revue L1193, défaut 2 — notifiedLife : un événement de tâche est un signe de vie ; une fin, un prompt tapé, une notification sans id non', () => {
  const n = { kind: 'task-notification' };
  expect(format.notifiedLife(n, '<task-id>m1</task-id> <event>LANCÉ dark-blue</event>')).toBe('m1');
  expect(format.notifiedLife(n, '<task-id>m1</task-id><status>completed</status>')).toBeNull();
  expect(format.notifiedLife(n, '<task-id>m1</task-id> [Monitor expired after 10m]')).toBeNull();
  expect(format.notifiedLife({ kind: 'user' }, '<task-id>m1</task-id> <event>x</event>')).toBeNull();
  expect(format.notifiedLife(undefined, '<task-id>m1</task-id>')).toBeNull();
  expect(format.notifiedLife(n, 'un événement sans id')).toBeNull();
});

it('revue L1193, défaut 2 — withSeen : un signe plus ancien arrivé en retard ne recule pas le dernier ; une commande déjà finie n’est pas recréée', () => {
  const info: Record<string, Info> = { m: { tool: 'Monitor', label: 'm', since: NOW - 8 * H, persistent: true } };
  const recent = format.withSeen(info, 'm', NOW - 60_000);
  expect(recent.m?.seen).toBe(NOW - 60_000);
  expect(format.withSeen(recent, 'm', NOW - 7 * H).m?.seen).toBe(NOW - 60_000);
  expect(format.withSeen(recent, 'm', NOW).m?.seen).toBe(NOW);
  expect(format.withSeen(info, 'fini', NOW)).toEqual(info);
  expect(info.m?.seen).toBeUndefined();
});
