import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plan, RafError, type PlanFormat, type PlanReader } from '../src/plan/plan.js';
import { NativeReader } from '../src/plan/plan-native.js';
import { ForeignPlan } from '../src/plan/plan-foreign.js';
import { DOCS_OK_FILE } from '../src/docsync/docs-ok-file.js';
import { tempDir } from './helpers.js';

// L606 (E5 de docs/etudes/ensemble-2026-11.md) — plan natif et plan lu : deux implémentations d'un même contrat `PlanReader`,
// jouées ici sur le même plan écrit dans les deux formats ; `Plan` garde l'écriture et délègue sa lecture.

const NATIVE = `version: 1
project: demo
prefix: L
lots:
  - id: L1
    title: Premier lot
    status: doing
    estimate: 0.5
    tasks:
      - { id: t1, title: Sous-tâche, status: done }
  - id: L2
    title: Second lot
    status: todo
    estimate: 1
`;

const FOREIGN = `taches:
  - ident: L1
    titre: Premier lot
    etat: doing
    effort: 0.5
  - ident: L1/t1
    titre: Sous-tâche
    parent: L1
    etat: done
  - ident: L2
    titre: Second lot
    etat: todo
    effort: 1
`;

const FORMAT: PlanFormat = {
  lots: 'taches',
  fields: { id: ['ident'], title: ['titre'], status: ['etat'], estimate: ['effort'], parent: ['parent'] },
  statuses: {},
  estimates: {},
};

function plans() {
  const dir = tempDir();
  mkdirSync(join(dir, '.cadence'));
  mkdirSync(join(dir, 'docs'));
  writeFileSync(join(dir, '.cadence', 'raf.yaml'), NATIVE);
  writeFileSync(join(dir, 'docs', 'taches.yaml'), FOREIGN);
  writeFileSync(join(dir, 'cadence.yaml'), 'plan:\n  path: docs/taches.yaml\n');
  const config = join(dir, 'cadence.yaml');
  return {
    dir,
    native: Plan.load(join(dir, '.cadence', 'raf.yaml'), { config }),
    foreign: Plan.load(join(dir, 'docs', 'taches.yaml'), { format: FORMAT, config }),
  };
}

const shape = (p: Plan) => p.lots().map((l) => ({ id: l.id, title: l.title, status: l.status, estimate: l.estimate, tasks: l.tasks }));

describe('L606 — un contrat de lecture, deux implémentations', () => {
  it('les deux lectures rendent les mêmes lots et les mêmes références pour le même plan', () => {
    const { native, foreign } = plans();
    expect(shape(foreign)).toEqual(shape(native));
    const text = 'feat(L1/t1): avance, voir L2';
    expect(foreign.refs(text)).toEqual(native.refs(text));
    expect(foreign.refs(text)).toEqual([{ lot: 'L1', task: 't1' }, { lot: 'L2' }]);
    expect(native.lot('L2').title).toBe('Second lot');
    expect(foreign.lot('L2').title).toBe('Second lot');
  });

  it('chacune garde ce qui lui est propre : écriture, archive, champs, fichiers tenus', () => {
    const { native, foreign } = plans();
    expect([native.readonly, foreign.readonly]).toEqual([false, true]);
    expect([native.hasPublicField, foreign.hasPublicField]).toEqual([true, false]);
    expect([native.hasVisibleField, foreign.hasVisibleField]).toEqual([true, false]);
    expect(native.rawEntries().map((r) => r.id)).toEqual(['L1', 'L2']);
    expect(foreign.rawEntries().map((r) => r.ident)).toEqual(['L1', 'L1/t1', 'L2']);
    expect(foreign.archiveFiles()).toEqual([]);
    expect(native.files).toEqual([]);
    expect(foreign.files).toEqual([DOCS_OK_FILE]);
    expect(() => foreign.setEstimate('L1', 2)).toThrow(/lecture seule/);
    native.setEstimate('L1', 2);
    native.save();
    expect(Plan.load(native.path).lot('L1').estimate).toBe(2);
  });

  it('docs-ok : dans le plan natif, dans le fichier de cadence pour un plan lu', () => {
    const { dir, native, foreign } = plans();
    const before = readFileSync(foreign.path, 'utf8');
    foreign.setDocsOk('L1', 'rien à documenter', '2026-12-01');
    expect(readFileSync(foreign.path, 'utf8')).toBe(before);
    expect(readFileSync(join(dir, DOCS_OK_FILE), 'utf8')).toContain('L1: { date: 2026-12-01, reason: rien à documenter }');
    expect(foreign.lot('L1').docsOk).toEqual({ date: '2026-12-01', reason: 'rien à documenter' });
    expect(() => foreign.setDocsOk('L9', 'raison', '2026-12-01')).toThrow(/lot inconnu : L9/);
    native.setDocsOk('L2', 'déjà à jour', '2026-12-01');
    expect(native.lot('L2').docsOk).toEqual({ date: '2026-12-01', reason: 'déjà à jour' });
  });

  it('un plan lu sans la clé de sa liste est refusé à la lecture, comme avant', () => {
    const { dir } = plans();
    writeFileSync(join(dir, 'docs', 'vide.yaml'), 'autre: []\n');
    expect(() => Plan.load(join(dir, 'docs', 'vide.yaml'), { format: FORMAT })).toThrow(RafError);
    expect(() => Plan.load(join(dir, 'docs', 'vide.yaml'), { format: FORMAT })).toThrow(/la clé « taches » doit porter la liste des lots/);
  });

  it('les deux classes implémentent le contrat ; plan.ts ne choisit le format qu’une fois et passe sous 1 000 lignes', () => {
    const readers: PlanReader[] = [NativeReader.prototype, ForeignPlan.prototype];
    for (const r of readers) for (const m of ['lots', 'refs', 'rawEntries', 'archiveFiles', 'heldFiles', 'acknowledgeDocs'] as const) expect(typeof r[m]).toBe('function');
    const source = readFileSync(new URL('../src/plan/plan.ts', import.meta.url), 'utf8');
    expect(source.match(/settings\.format/g)).toHaveLength(2); // le seul choix, à la construction : `settings.format ? new ForeignPlan(…, settings.format, …) : new NativeReader(…)`
    expect(source).not.toMatch(/if \(!?this\.settings\.format|this\.foreign/);
    expect(source.split('\n').length).toBeLessThan(1000);
  });
});
