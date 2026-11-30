import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { lotSlug } from '../src/orchestrate/state.js';

import { parseBudget, parseOrchestrateArgs } from '../src/orchestrate/command-args.js';
import { cadenceHome, liveWaves, registerWave } from '../src/orchestrate/registry.js';
import { resumeAnswerHint } from '../src/orchestrate/table.js';

import { Plan } from '../src/plan.js';
import { git } from './orchestrate-harness.js';
import { removeDryRunBriefs, tempDir } from './helpers.js';

// L150 — le registre des vagues et les créneaux sont propres à CHAQUE test : sous charge, un test qui échoue (ou est
// interrompu par son délai) avant son unregisterWave() laissait sa vague vivante au suivant (« vagues en cours : 2 »).
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
});

describe('registre des vagues isolé par test (L150)', () => {
  it('un test laisse une vague vivante…', () => {
    registerWave(cadenceHome(), { pid: process.ppid, wave: 'laissee', started: '2026-10-09T12:00:00Z', cwd: '/x', repos: [], cap: 1 });
    expect(liveWaves(cadenceHome())).toHaveLength(1);
  });
  it('…le suivant ne la voit pas', () => {
    expect(liveWaves(cadenceHome())).toEqual([]);
  });
});

/** Plusieurs projets sous un même dossier parent, chacun son dépôt git et son plan. */
function parentWith(projects: Record<string, { title: string; estimate?: number; visible?: boolean; screen?: 'page' | 'component' | 'journey'; spec?: boolean; status?: 'doing'; after?: string[] }[]>) {
  const parent = tempDir();
  const dirs: Record<string, string> = {};
  for (const [name, lots] of Object.entries(projects)) {
    const dir = join(parent, name);
    mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.email', 't@example.com');
    git(dir, 'config', 'user.name', 'T');
    git(dir, 'config', 'commit.gpgsign', 'false');
    const plan = Plan.create(join(dir, 'docs/plan/raf.yaml'), name, 'L', '2026-09-01');
    for (const l of lots) {
      const id = plan.add(l.title, '2026-10-01', { estimate: l.estimate ?? 1, visible: l.visible || !!l.screen, screen: l.screen, spec: l.spec, after: l.after });
      if (l.status === 'doing') plan.setStatus(id, 'doing', '2026-10-01');
    }
    plan.save();
    // Le contrôle préalable (L77) a ses propres tests : ici il est coupé pour que les étapes attendues restent les mêmes.
    writeFileSync(join(dir, 'cadence.yaml'), 'orchestrate:\n  precheck: false\n');
    git(dir, 'add', '--', 'docs/plan/raf.yaml', 'cadence.yaml');
    git(dir, 'commit', '-q', '-m', 'chore: plan');
    dirs[name] = dir;
  }
  return { parent, dirs };
}

describe('arguments', () => {
  it('lots, modèle, budget, options à valeur facultative', () => {
    expect(parseOrchestrateArgs(['ol:L22', 'cadence:L18@haiku', 'L3', '--budget', '1.5M', '--dry-run'])).toMatchObject({
      lots: [{ project: 'ol', lot: 'L22' }, { project: 'cadence', lot: 'L18', model: 'haiku' }, { lot: 'L3' }],
      budget: 1_500_000,
      dryRun: true,
    });
    expect(parseOrchestrateArgs(['--status']).status).toBe(true);
    expect(parseOrchestrateArgs(['--status', '2026-10-04-1412']).status).toBe('2026-10-04-1412');
    expect(parseOrchestrateArgs(['--resume', '--budget', '1M', '--answer', 'ol:L22', 'SQLite'])).toMatchObject({ resume: true, budget: 1_000_000, answers: [{ project: 'ol', lot: 'L22', text: 'SQLite' }] });
    expect(parseOrchestrateArgs(['--resume', 'L3']).lots).toEqual([{ project: undefined, lot: 'L3', model: undefined }]);
    expect(parseOrchestrateArgs(['a:L1@gpt']).lots).toEqual([{ project: 'a', lot: 'L1', model: 'gpt' }]); // L345 : nom libre, plus de « modèle inconnu »
    expect(() => parseOrchestrateArgs(['--parallel'])).toThrow(/option inconnue/);
  });
  it('L201 — le projet d\'un lot peut être un chemin (projet imbriqué de lead tour --depth) : groupe/gamma:L1', () => {
    expect(parseOrchestrateArgs(['groupe/gamma:L1', 'groupe/gamma:Q4/x-1@haiku', 'a/b/c:L2']).lots).toEqual([
      { project: 'groupe/gamma', lot: 'L1', model: undefined },
      { project: 'groupe/gamma', lot: 'Q4/x-1', model: 'haiku' },
      { project: 'a/b/c', lot: 'L2', model: undefined },
    ]);
    expect(parseOrchestrateArgs(['--resume', 'groupe/gamma:L1']).lots).toEqual([{ project: 'groupe/gamma', lot: 'L1', model: undefined }]);
    expect(lotSlug('groupe/gamma', 'L1')).toBe('groupe__gamma--L1');
  });
  it('L120 — un id de lot peut contenir « / » : le premier « : » sépare le projet, « @ » final le modèle', () => {
    expect(parseOrchestrateArgs(['maritime-atlas:Q4/accueil-4-ux12', 'a:Q4/x-1@haiku', 'Q4/y-2']).lots).toEqual([
      { project: 'maritime-atlas', lot: 'Q4/accueil-4-ux12', model: undefined },
      { project: 'a', lot: 'Q4/x-1', model: 'haiku' },
      { project: undefined, lot: 'Q4/y-2', model: undefined },
    ]);
    expect(parseOrchestrateArgs(['--resume', '--answer', 'ma:Q4/a-1', 'oui']).answers).toEqual([{ project: 'ma', lot: 'Q4/a-1', text: 'oui' }]);
    expect(parseOrchestrateArgs(['--status', 'ma:Q4/a-1']).lots).toEqual([{ project: 'ma', lot: 'Q4/a-1', model: undefined }]);
    for (const id of ['maritime-atlas:R-M7/ux-1', 'maritime-atlas:NC2.4/scores-versionnes', 'maritime-atlas:E-DI0/tranches-spec-22-09']) {
      expect(parseOrchestrateArgs(['--status', id])).toMatchObject({ lots: [{ project: 'maritime-atlas', lot: id.split(':')[1] }], status: true });
      expect(parseOrchestrateArgs(['--resume', id])).toMatchObject({ lots: [{ lot: id.split(':')[1] }], resume: true });
    }
    expect(parseOrchestrateArgs(['--status', '2026-10-04-1412']).status).toBe('2026-10-04-1412');
    expect(parseOrchestrateArgs(['a:Q4/x@gpt']).lots).toEqual([{ project: 'a', lot: 'Q4/x', model: 'gpt' }]);
  });
  it('budget', () => {
    expect([parseBudget('1500000'), parseBudget('1.5M'), parseBudget('800k'), parseBudget('2M')]).toEqual([1_500_000, 1_500_000, 800_000, 2_000_000]);
    expect(() => parseBudget('beaucoup')).toThrow(/--budget invalide/);
  });
});

describe('une vague', () => {

  it('L309 — l\'indication reste relue comme une vague quand l\'id ressemble à un lot (suite2)', () => {
    const hint = resumeAnswerHint('suite2', { project: 'a', lot: 'L1' });
    expect(hint).toBe('cadence orchestrate --resume --wave suite2 --answer a:L1 "…"');
    expect(parseOrchestrateArgs(hint.replace('cadence orchestrate ', '').replace('"…"', 'ok').split(' '))).toMatchObject({ resume: 'suite2', lots: [], answers: [{ project: 'a', lot: 'L1', text: 'ok' }] });
  });
});

describe('point d\'entrée', () => {
  it('bin/cadence.js route « orchestrate » vers le CLI, dont l\'aide le dit retiré (L850)', async () => {
    const bin = readFileSync(new URL('../bin/cadence.js', import.meta.url), 'utf8');
    expect(bin).toMatch(/\[[^\]]*'orchestrate'[^\]]*\]\.includes\(tool\)/);
    const out: string[] = [];
    await run(['help'], { cwd: process.cwd(), env: {}, out: (l) => out.push(l), err: () => {}, now: () => new Date() });
    expect(out.join('\n')).toMatch(/cadence orchestrate\s+retiré \(L850/);
  });
});

describe("--goal et clé goal: du lot (L258) : l'objectif remplace le titre dans le brief, relayé dans le tableau", () => {
  const STALE = 'B28.4 titre périmé';
  const GOAL = 'Livrer le sous-lot B28.6 seul';

  /** Un projet à un lot ; `key` pose `goal:` sous le titre dans le plan commité. */
  function withGoalKey(key?: string) {
    const { parent, dirs } = parentWith({ a: [{ title: STALE }] });
    if (key !== undefined) {
      const file = join(dirs.a, 'docs/plan/raf.yaml');
      writeFileSync(file, readFileSync(file, 'utf8').replace(`title: ${STALE}\n`, `title: ${STALE}\n    goal: ${key}\n`));
      git(dirs.a, 'commit', '-qam', 'chore: plan goal');
    }
    return { parent, dirs };
  }
  /** Les briefs d'un lot rendus par `--dry-run`, lus puis supprimés. */
  const dryBriefs = (out: string) => {
    const files = [...out.matchAll(/^\s*brief : (.+?)\s*$/gm)].map((m) => m[1]!);
    const texts = files.map((f) => readFileSync(f, 'utf8'));
    removeDryRunBriefs(out);
    return texts;
  };

  it("R1 — --goal prend un texte non vide et s'applique à exactement un lot lancé", () => {
    expect(parseOrchestrateArgs(['a:L1', '--goal', 'Faire X']).goal).toBe('Faire X');
    expect(parseOrchestrateArgs(['a:L1']).goal).toBeUndefined();
    expect(() => parseOrchestrateArgs(['a:L1', '--goal'])).toThrow(/--goal attend une valeur/);
    expect(() => parseOrchestrateArgs(['a:L1', '--goal', '  '])).toThrow(/--goal attend un texte non vide/);
  });

  it("R2 — la clé goal: du lot est lue par le plan ; vide ou absente, le lot n'a pas d'objectif propre", () => {
    const { dirs } = withGoalKey('"  Objectif à jour  "');
    expect(Plan.load(join(dirs.a, 'docs/plan/raf.yaml')).lot('L1').goal).toBe('Objectif à jour');
    const empty = withGoalKey('""');
    expect(Plan.load(join(empty.dirs.a, 'docs/plan/raf.yaml')).lot('L1').goal).toBeUndefined();
    const none = withGoalKey();
    expect(Plan.load(join(none.dirs.a, 'docs/plan/raf.yaml')).lot('L1').goal).toBeUndefined();
  });

  /**
   * Un plan tenu par un autre outil (en lecture seule, clés mappées par `fields:`), lot en cours : son objectif est la clé `objectif`,
   * mappée sur `goal` si `mapGoal`. Retourne le dossier parent.
   */
  function mappedPlan(mapGoal: boolean, goalKey = 'objectif') {
    const { parent, dirs } = parentWith({ a: [{ title: 'inutile' }] });
    git(dirs.a, 'rm', '-q', '--', 'docs/plan/raf.yaml');
    mkdirSync(join(dirs.a, 'docs/suivi'), { recursive: true });
    writeFileSync(join(dirs.a, 'docs/suivi/taches.yaml'), `taches:\n- id: B28.4\n  titre: ${STALE}\n  etat: en_cours\n  ${goalKey}: ${GOAL}\n`);
    writeFileSync(join(dirs.a, 'cadence.yaml'), `plan:\n  path: docs/suivi/taches.yaml\n  lots: taches\n  fields: { title: titre, status: etat${mapGoal ? ', goal: objectif' : ''} }\n  statuses: { doing: en_cours }\norchestrate:\n  precheck: false\n`);
    git(dirs.a, 'add', '--', 'docs/suivi/taches.yaml', 'cadence.yaml');
    git(dirs.a, 'commit', '-qm', 'chore: plan tenu par un autre outil');
    return parent;
  }
});
