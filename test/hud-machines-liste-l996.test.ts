import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { cmdRun } from '../v2/src/run/cli.js';
import { prendreVerrou, rendreVerrou } from '../v2/src/verrou.js';
import { tempDir } from './helpers.js';

// Le mod est hors du typecheck de cadence (tsconfig.json) : son module est chargé à l'exécution, par une URL que tsc ne suit pas.
type Run = { id: string; repo: string | null; lot: string | null; etat: string; live: boolean; since: number | null; titre: string; notes: string[] };
const { parseListe } = (await import(new URL('../plugins/cadence-hud/hooks/machines.ts', import.meta.url).href)) as { parseListe: (s: string) => Run[] };
const { COLLECTOR } = (await import(new URL('../plugins/cadence-hud/hooks/collect.ts', import.meta.url).href)) as { COLLECTOR: string };

// L996 : le panneau des machines lit la sortie de `cadence run --liste` d'une autre machine. Ses tests unitaires (plugins/cadence-hud/tests/machines.test.ts)
// jouent des sorties enregistrées ; celui-ci joue parseListe sur la sortie du vrai cmdRun, sur des états écrits au format de v2/src/run/run.ts :
// une ligne de --liste qui change de forme rougit ce test.

const verrous: string[] = [];
afterEach(() => {
  for (const v of verrous.splice(0)) rendreVerrou(v);
});

function depot(): { repo: string; runs: string } {
  const parent = realpathSync(tempDir()), repo = join(parent, 'proj'), runs = join(parent, '.cadence-run');
  mkdirSync(repo, { recursive: true });
  mkdirSync(runs, { recursive: true });
  const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
  return { repo, runs };
}

function etat(d: { repo: string; runs: string }, id: string, champs: Record<string, unknown>): string {
  const fichier = join(d.runs, `proj-${id}.json`);
  writeFileSync(fichier, JSON.stringify({ id, repo: d.repo, fichier, branche: `cadence/run-${id}`, cible: 'main', base: 'HEAD', worktree: join(d.runs, `proj-${id}`), etat: 'en-cours', demande: 'x', debut: '2026-12-02T08:00:00.000Z', cout_usd: 0, detail: '', ...champs }));
  return fichier;
}

async function liste(repo: string): Promise<string> {
  const lignes: string[] = [];
  const code = await cmdRun(['--liste'], { cwd: repo, env: {}, out: (l) => lignes.push(l), err: () => {}, now: () => new Date() });
  expect(code).toBe(0);
  return lignes.join('\n');
}

it('L996 — parseListe lit la sortie du vrai cadence run --liste : en cours tenu, question, interrompu, intégré ; « aucun run » ne fait aucun run', async () => {
  const d = depot();
  expect(parseListe(await liste(d.repo))).toEqual([]);
  const joue = etat(d, '20261202083140-1503460', { demande: 'Lot L996 (cadence) : un panneau des machines\nla suite' });
  expect(prendreVerrou(joue.replace(/\.json$/, '.verrou'), 'session')).toBeNull();
  verrous.push(joue.replace(/\.json$/, '.verrou'));
  etat(d, '20261202071502-88213', { etat: 'attente', demande: 'Lot L990 : fiche', detail: 'Faut-il garder A4 ?' });
  etat(d, '20261201220011-77120', { demande: 'L985 — banc' }); // en-cours sur disque, aucun porteur : interrompu
  etat(d, '20261202061500-4420', { etat: 'integre', demande: 'TYPO-1 : coquilles' });
  const sortie = await liste(d.repo);
  const runs = Object.fromEntries(parseListe(sortie).map((r) => [r.id, r]));
  expect(Object.keys(runs).sort(), sortie).toEqual(['20261201220011-77120', '20261202061500-4420', '20261202071502-88213', '20261202083140-1503460']);
  expect(runs['20261202083140-1503460']).toMatchObject({ etat: 'en-cours', live: true, lot: 'L996', titre: 'Lot L996 (cadence) : un panneau des machines', since: Date.UTC(2026, 11, 2, 8, 31, 40) });
  expect(runs['20261202071502-88213']).toMatchObject({ etat: 'attente', live: false, lot: 'L990' });
  expect(runs['20261201220011-77120']).toMatchObject({ etat: 'interrompu', live: false, lot: 'L985', titre: 'L985 — banc' });
  expect(runs['20261202061500-4420']).toMatchObject({ etat: 'integre', live: false, lot: 'TYPO-1' });
});

it('L996 — le collecteur de la bande rend la question d’un run en attente (le detail de son état), pour la machine locale du panneau', () => {
  const d = depot();
  etat(d, '20261202071502-88213', { etat: 'attente', demande: 'Lot L990 : fiche', detail: 'Faut-il garder A4 ?\nDétail' });
  etat(d, '20261202061500-4420', { etat: 'porte-rouge', demande: 'L9', detail: 'sortie de la porte' });
  const run = spawnSync('python3', ['-I', '-c', COLLECTOR], { encoding: 'utf8', cwd: d.repo, env: { ...process.env, CADENCE_HOME: join(d.runs, 'home') } });
  expect(run.status, run.stderr).toBe(0);
  const shown = (JSON.parse(run.stdout) as { shownRuns: { id: string; question: string | null }[] }).shownRuns;
  expect(Object.fromEntries(shown.map((r) => [r.id, r.question]))).toEqual({ '20261202071502-88213': 'Faut-il garder A4 ?\nDétail', '20261202061500-4420': null });
});
