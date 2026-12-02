import { spawnSync } from 'node:child_process';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cleanupTempDirs, tempDir } from './helpers.js';

// L888 : le lecteur RUN_STATES du panneau cadence (mod cadence-hud) joué par python3 sur de vrais fichiers d'état : les dossiers lus, les runs écartés
// (clos, anciens non tenus), l'état vivant d'après le verrou, les champs repris, la clé lead.ux. Les tests du mod (claude plugin test) ne lancent pas python.

const { RUN_STATES } = (await import(new URL('../plugins/cadence-hud/hooks/cadence.ts', import.meta.url).href)) as { RUN_STATES: string };
afterAll(cleanupTempDirs);

type Run = { id: string; repo: string; lot: string | null; etat: string; live: boolean; role: string | null; cout: number; integre: string | null; portes: boolean[]; correction: boolean; visible: boolean | null; question: string | null; detail: string };

function read(folder: string, home: string): { runs: Run[]; leadUx: string } {
  const r = spawnSync('python3', ['-I', '-c', RUN_STATES, folder], { encoding: 'utf8', env: { ...process.env, CADENCE_HOME: home } });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout);
}

const state = (dir: string, name: string, body: Record<string, unknown>) => {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.json`);
  writeFileSync(file, JSON.stringify({ repo: '/p/a', demande: 'x', debut: '2026-12-02T09:00:00Z', detail: '', ...body }));
  return file;
};

describe('RUN_STATES (L888)', () => {
  it('lit le dossier, son parent et les dossiers inscrits ; écarte un run clos et un run ancien non tenu ; un run en cours sans verrou vivant est interrompu', () => {
    const root = tempDir();
    const folder = join(root, 'projets');
    const home = join(root, 'home');
    const here = join(folder, '.cadence-run');
    const above = join(root, '.cadence-run');
    const elsewhere = join(root, 'ailleurs', '.cadence-run');
    state(here, 'a', { id: 'a', lot: 'L1', etat: 'integre', cout_usd: 3.5, integre: '7108df7aa', portes: [{ ok: false }, { ok: true }], correction_revue: true, lot_visible: true });
    state(above, 'b', { id: 'b', lot: 'L2', etat: 'en-cours' });
    const inscrit = state(elsewhere, 'c', { id: 'c', lot: 'L3', etat: 'attente', detail: 'Quel nom ?\nsuite' });
    mkdirSync(join(home, 'runs'), { recursive: true });
    writeFileSync(join(home, 'runs', 'c.json'), JSON.stringify({ fichier: inscrit }));
    state(here, 'd', { id: 'd', lot: 'L4', etat: 'integre', clos: { date: 'x' } });
    const old = state(here, 'e', { id: 'e', lot: 'L5', etat: 'echec' });
    const vieux = (Date.now() - 8 * 24 * 3600_000) / 1000;
    utimesSync(old, vieux, vieux);
    // un run ancien mais tenu par un processus vivant (ce test) reste, vivant, avec son rôle
    const tenu = state(here, 'f', { id: 'f', lot: 'L6', etat: 'en-cours' });
    utimesSync(tenu, vieux, vieux);
    writeFileSync(join(here, 'f.verrou'), JSON.stringify({ pid: process.pid, role: 'session' }));

    const { runs, leadUx } = read(folder, home);
    const by = Object.fromEntries(runs.map((r) => [r.id, r]));
    expect(Object.keys(by).sort()).toEqual(['a', 'b', 'c', 'f']);
    expect(by.a).toMatchObject({ lot: 'L1', etat: 'integre', live: false, cout: 3.5, integre: '7108df7aa', portes: [false, true], correction: true, visible: true, question: null });
    expect(by.b).toMatchObject({ etat: 'interrompu', live: false, role: null, cout: 0, integre: null, portes: [], correction: false, visible: null });
    expect(by.c).toMatchObject({ etat: 'attente', question: 'Quel nom ?\nsuite', detail: 'Quel nom ?' });
    expect(by.f).toMatchObject({ etat: 'en-cours', live: true, role: 'session' });
    expect(leadUx).toBe('human');
  });

  it('lead.ux : « lead » sous la clé lead: du cadence.yaml du dossier ; ux: ailleurs ou absent : human', () => {
    const root = tempDir();
    const home = join(root, 'home');
    const folder = join(root, 'p');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'cadence.yaml'), 'priority: [a]\nlead:\n  chain: x\n\n  ux: "lead"\nhud:\n  ux: human\n');
    expect(read(folder, home).leadUx).toBe('lead');
    writeFileSync(join(folder, 'cadence.yaml'), 'priority: [a]\nlead:\n  chain: x\nhud:\n  ux: lead\n');
    expect(read(folder, home).leadUx).toBe('human');
    writeFileSync(join(folder, 'cadence.yaml'), 'lead:\n  ux: human\n');
    expect(read(folder, home).leadUx).toBe('human');
    expect(read(join(root, 'absent'), home)).toEqual({ runs: [], leadUx: 'human' });
  });
});
