import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { cleanupTempDirs, gitRepo, tempDir } from './helpers.js';

// L1203 (issue #82) : la ligne d'état du PreCompact lit le dossier du lead à la profondeur `depth:` déclarée, comme `lead tour`.
afterEach(cleanupTempDirs);

async function compactage(cwd: string) {
  const out: string[] = [];
  await run(['claude-hook', 'compactage'], { cwd, env: { CADENCE_HOME: tempDir() }, out: (l) => out.push(l), err: () => {}, now: () => new Date(2026, 11, 17, 9, 30),
    stdin: () => JSON.stringify({ cwd, hook_event_name: 'PreCompact', trigger: 'auto' }) });
  return out.join('\n');
}

/** Un projet git `groupe/depot` sous `lead`, avec un run vivant dans `groupe/.cadence-run` et une demande ouverte D-1 dans son registre. */
function projetDeGroupe(lead: string, groupe: string, lot: string): string {
  mkdirSync(join(lead, groupe));
  const app = gitRepo(join(lead, groupe));
  mkdirSync(join(app, '.cadence', 'demandes'), { recursive: true });
  writeFileSync(join(app, '.cadence', 'raf.yaml'), 'project: app\nlots: []\n');
  writeFileSync(join(app, '.cadence', 'demandes', 'D-1.json'), JSON.stringify({ id: 'D-1', etat: 'ouverte', texte: `demande de ${groupe}` }));
  mkdirSync(join(lead, groupe, '.cadence-run'));
  writeFileSync(join(lead, groupe, '.cadence-run', 'depot-1.json'), JSON.stringify({ id: `run-${groupe}`, repo: app, etat: 'attente', lot, demande: `travail ${groupe}` }));
  return app;
}

describe('L1203 — consigne de compactage à la profondeur du dossier', () => {
  it('depth: 2 : le run vivant et la D-1 ouverte d\'un projet de groupe sont listés ; à depth: 1 ils ne le sont pas (même lecture que le tour)', async () => {
    const lead = tempDir();
    projetDeGroupe(lead, 'groupe', 'L7');
    writeFileSync(join(lead, 'cadence.yaml'), 'priority: [depot]\ndepth: 2\ngardes:\n  compactage: on\n');
    const t = await compactage(lead);
    expect(t).toContain('- run groupe/depot run-groupe (L7) : attente — travail groupe');
    expect(t).toContain('- demande groupe/depot D-1 : demande de groupe');
    expect(t).not.toMatch(/aucun run non fini|aucune demande ouverte/);

    writeFileSync(join(lead, 'cadence.yaml'), 'priority: [depot]\ndepth: 1\ngardes:\n  compactage: on\n');
    expect(await compactage(lead)).toMatch(/- aucun run non fini\n- aucune demande ouverte$/);
  });

  it('deux projets de même nom dans deux groupes ne se confondent pas : chacun garde son chemin', async () => {
    const lead = tempDir();
    projetDeGroupe(lead, 'a', 'L1');
    projetDeGroupe(lead, 'b', 'L1');
    writeFileSync(join(lead, 'cadence.yaml'), 'priority: [depot]\ndepth: 2\ngardes:\n  compactage: on\n');
    const t = await compactage(lead);
    expect(t).toContain('- run a/depot run-a (L1)');
    expect(t).toContain('- run b/depot run-b (L1)');
    expect(t).toContain('- demande a/depot D-1 : demande de a');
    expect(t).toContain('- demande b/depot D-1 : demande de b');
  });

  it('lancé depuis le dépôt du projet de groupe, la ligne est la même (le dossier du lead est retrouvé, ses runs non doublés)', async () => {
    const lead = tempDir();
    const app = projetDeGroupe(lead, 'groupe', 'L7');
    writeFileSync(join(lead, 'cadence.yaml'), 'priority: [depot]\ndepth: 2\ngardes:\n  compactage: on\n');
    const t = await compactage(app);
    expect(t.match(/- run groupe\/depot run-groupe/g)).toHaveLength(1);
    expect(t.match(/- demande groupe\/depot D-1/g)).toHaveLength(1);
  });

  it('un depth: illisible retombe sur un niveau, comme le tour, sans faire tomber la consigne', async () => {
    const lead = tempDir();
    projetDeGroupe(lead, 'groupe', 'L7');
    writeFileSync(join(lead, 'cadence.yaml'), 'priority: [depot]\ndepth: deux\ngardes:\n  compactage: on\n');
    const t = await compactage(lead);
    expect(t).toMatch(/^Consigne de compactage \(cadence\)/);
    expect(t).toMatch(/- aucun run non fini\n- aucune demande ouverte$/);
  });
});
