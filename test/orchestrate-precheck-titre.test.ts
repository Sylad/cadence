import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { tempDir } from './helpers.js';
import { lotSlug } from './etat-de-vague.js';
import { writeJournal, writeWave } from './perf-helpers.js';
import { runVague } from './journaux-de-vague.js';

describe('cadence perf — part de « oui » du précheck (L288)', () => {
  const TODAY = '2026-10-16';
  const CUR = '2026-10-12';
  const PREV = '2026-10-05';
  let seq = 0;
  function ctx() {
    const root = tempDir();
    const runs = join(root, '.cadence', 'runs');
    mkdirSync(runs, { recursive: true });
    writeWave(runs, 'w1', '2026-10-01T08:00:00');
    return { root, runs };
  }
  const lot = (c: ReturnType<typeof ctx>, day: string, precheck?: string, status = 'ready') =>
    writeJournal(c.runs, 'w1', 'alpha', `L${++seq}`, { status, ...(precheck ? { precheck } : {}), steps: [{ kind: 'precheck', ended: `${day}T08:00:00` }, { kind: 'implement', ended: `${day}T09:00:00` }] });
  const json = async (root: string) => {
    const out: string[] = [];
    await runVague(['perf', '--json'], { cwd: root, env: { RAF_TODAY: TODAY }, out: (l) => out.push(l), err: () => {}, now: () => new Date(`${TODAY}T10:00:00`) });
    return JSON.parse(out.join('\n'));
  };

  it('R12 — la part de « oui » est comptée par fenêtre : 1 lot sur 4 avant, 0 sur 2 après', async () => {
    const c = ctx();
    lot(c, PREV, 'oui', 'handed-back');
    lot(c, PREV, 'partiel');
    lot(c, PREV, 'non');
    lot(c, PREV, 'non');
    lot(c, CUR, 'non');
    lot(c, CUR, 'partiel');
    const d = await json(c.root);
    expect(d.precheck.yes.previous).toBe(0.25);
    expect(d.precheck.yes.lots.previous).toBe(4);
    expect(d.precheck.yes.current).toBe(0);
    expect(d.precheck.yes.lots.current).toBe(2);
  });

  it('R13 — un lot sans précheck (aucune étape precheck, donc aucun verdict) n\'entre pas au dénominateur ; sans verdict, la part est n/d', async () => {
    const c = ctx();
    writeJournal(c.runs, 'w1', 'alpha', `L${++seq}`, { status: 'ready', steps: [{ kind: 'implement', ended: `${CUR}T09:00:00` }] });
    lot(c, CUR, 'oui', 'handed-back');
    const d = await json(c.root);
    expect(d.precheck.yes.current).toBe(1);
    expect(d.precheck.yes.lots.current).toBe(1);
    expect(d.precheck.yes.previous).toBeNull();
  });

  it('R17 — un journal d\'avant L288 (sans precheckVerdict) rend son verdict : « oui » si le lot a été rendu « livrable déjà présent », « partiel » s\'il porte un constat de précheck, « non » sinon', async () => {
    const c = ctx();
    const old = (day: string, extra: Record<string, unknown>) => {
      const slug = `L${++seq}`;
      writeJournal(c.runs, 'w1', 'alpha', slug, { status: 'ready', steps: [{ kind: 'precheck', ended: `${day}T08:00:00` }, { kind: 'implement', ended: `${day}T09:00:00` }] });
      const file = join(c.runs, 'w1', `${lotSlug('alpha', slug)}.json`);
      const rec = JSON.parse(readFileSync(file, 'utf8'));
      writeFileSync(file, JSON.stringify({ ...rec, ...extra }));
    };
    old(CUR, { status: 'handed-back', outcome: 'livrable déjà présent : tout est là (a.ts:1)' });
    old(CUR, { precheck: 'A pre-check found part of the deliverable' });
    old(CUR, {});
    old(CUR, { status: 'handed-back', outcome: 'revue non conforme après 2 passes' });
    const d = await json(c.root);
    expect(d.precheck.yes.lots.current).toBe(4);
    expect(d.precheck.yes.current).toBe(0.25);
  });

  it('R22 — un journal écrit depuis L288 dont le rapport du précheck était illisible (sans precheckVerdict, avertissement « illisible » gardé) n\'est pas compté « non » : il sort du dénominateur', async () => {
    const c = ctx();
    const unreadable = (warning: string) => {
      const slug = `L${++seq}`;
      writeJournal(c.runs, 'w1', 'alpha', slug, { status: 'ready', steps: [{ kind: 'precheck', ended: `${CUR}T08:00:00` }, { kind: 'implement', ended: `${CUR}T09:00:00` }] });
      const file = join(c.runs, 'w1', `${lotSlug('alpha', slug)}.json`);
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), warnings: [warning] }));
    };
    unreadable('contrôle préalable illisible, implémentation lancée : JSON invalide');
    lot(c, CUR, 'oui', 'handed-back');
    lot(c, CUR, 'non');
    const d = await json(c.root);
    expect(d.precheck.yes.lots.current).toBe(2);
    expect(d.precheck.yes.current).toBe(0.5);
    // Un autre avertissement ne change rien : le journal d'avant L288 sans verdict reste un « non ».
    unreadable('contrôle préalable : rapport du modèle local illisible (x), repli sur Sonnet');
    expect((await json(c.root)).precheck.yes.lots.current).toBe(3);
  });

  it('R14 — l\'indicateur est une information : ni ⚠ ni jumeau, même quand la part de « oui » double', async () => {
    const c = ctx();
    for (let i = 0; i < 6; i++) lot(c, PREV, i === 0 ? 'oui' : 'non', i === 0 ? 'handed-back' : 'ready');
    for (let i = 0; i < 6; i++) lot(c, CUR, i < 4 ? 'oui' : 'non', i < 4 ? 'handed-back' : 'ready');
    const d = await json(c.root);
    expect(d.precheck.yes.warn).toBe(false);
    expect(d.precheck.yes.twin).toBeNull();
  });

  it('R15 — la ligne texte nomme l\'indicateur', async () => {
    const c = ctx();
    lot(c, CUR, 'oui', 'handed-back');
    const out: string[] = [];
    await runVague(['perf'], { cwd: c.root, env: { RAF_TODAY: TODAY }, out: (l) => out.push(l), err: () => {}, now: () => new Date(`${TODAY}T10:00:00`) });
    expect(out.join('\n')).toContain('part de « oui » du précheck');
  });
});
