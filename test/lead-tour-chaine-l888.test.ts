import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tourRow } from '../src/lead/lead.js';
import { gitRepo } from './helpers.js';

// L888 : ce que `cadence lead tour --json` porte en plus pour la chaîne du panneau cadence (mod cadence-hud) : l'issue de la revue de code et du verdict UX,
// le lot visible, le lot « à décider » et depuis quand, la dernière note de QA ; pour un lot clos, le jour de sa livraison et sa QA.

const lot = (id: string, status: string, extra = '') => `  - id: ${id}\n    title: "Titre ${id}"\n    status: ${status}\n    estimate: 1\n${extra}`;

function nativeProject(lots: string): string {
  const dir = gitRepo();
  mkdirSync(join(dir, '.cadence'));
  writeFileSync(join(dir, '.cadence/raf.yaml'), `version: 1\nproject: demo\nprefix: L\nlots:\n${lots}`);
  return dir;
}
const byId = (dir: string, id: string) => tourRow(dir, '2026-12-02').lots!.find((l) => l.id === id)!;

describe('lead tour --json : champs de la chaîne du panneau cadence (L888)', () => {
  it('revue et verdict UX : le jour et l’issue, conforme ou non ; absents sans verdict', () => {
    const dir = nativeProject(
      lot('L1', 'doing', '    review: { date: 2026-12-01, verdict: "conforme" }\n    ux: { date: 2026-12-02, verdict: "non conforme : bouton coupé" }\n') +
        lot('L2', 'doing', '    review: { date: 2026-11-30, verdict: "non conforme — 2 majeurs" }\n    ux: { date: 2026-12-01, verdict: "conforme sur pièces" }\n') +
        lot('L3', 'doing'),
    );
    expect(byId(dir, 'L1')).toMatchObject({ reviewed: true, review: { date: '2026-12-01', ok: true }, ux: { date: '2026-12-02', ok: false } });
    expect(byId(dir, 'L2')).toMatchObject({ review: { date: '2026-11-30', ok: false }, ux: { date: '2026-12-01', ok: true } });
    expect(byId(dir, 'L3').review).toBeUndefined();
    expect(byId(dir, 'L3').ux).toBeUndefined();
  });

  it('visible : posé pour un lot visible, absent sinon', () => {
    const dir = nativeProject(lot('L1', 'doing', '    visible: true\n') + lot('L2', 'doing'));
    expect(byId(dir, 'L1').visible).toBe(true);
    expect(byId(dir, 'L2').visible).toBeUndefined();
  });

  it('« à décider » : depuis la dernière note qui le dit, sinon la création ; titre compris ; absent d’un lot sans', () => {
    const dir = nativeProject(
      lot('L1', 'todo', '    created: 2026-11-20\n    notes:\n      - { date: 2026-11-22, text: "à décider : garder ou non" }\n      - { date: 2026-11-25, text: "toujours à décider" }\n      - { date: 2026-11-27, text: "autre chose" }\n') +
        `  - id: L2\n    title: "Choix du format (à décider)"\n    status: todo\n    estimate: 1\n    created: 2026-11-18\n` +
        `  - id: L4\n    title: "à décider sans date"\n    status: todo\n    estimate: 1\n` +
        lot('L3', 'todo', '    created: 2026-11-18\n'),
    );
    expect(byId(dir, 'L1').decide).toEqual({ since: '2026-11-25' });
    expect(byId(dir, 'L2').decide).toEqual({ since: '2026-11-18' });
    expect(byId(dir, 'L4').decide).toEqual({});
    expect(byId(dir, 'L3').decide).toBeUndefined();
  });

  it('QA : la note la plus récente qui commence par « QA » fait foi ; non conforme ou bloquant = ko ; une note qui cite QA au milieu ne compte pas', () => {
    const dir = nativeProject(
      lot('L1', 'doing', '    notes:\n      - { date: 2026-11-30, text: "QA : 2 bloquants sur /joueurs" }\n      - { date: 2026-12-01, text: "QA conforme après correctif" }\n') +
        lot('L2', 'doing', '    notes:\n      - { date: 2026-12-01, text: "QA conforme" }\n      - { date: 2026-12-02, text: "QA non conforme : page vide" }\n') +
        lot('L3', 'doing', '    notes:\n      - { date: 2026-12-01, text: "la QA est à relancer" }\n'),
    );
    expect(byId(dir, 'L1').qa).toEqual({ date: '2026-12-01', ok: true });
    expect(byId(dir, 'L2').qa).toEqual({ date: '2026-12-02', ok: false });
    expect(byId(dir, 'L3').qa).toBeUndefined();
  });

  it('QA (L888/t1) : « 0 bloquant », « aucun bloquant », « non bloquant » restent conformes (notes réelles de finance-tracker) ; un bloquant compté ou nu reste ko', () => {
    const notes = [
      // notes réelles de finance-tracker/.cadence/raf.yaml (revue de L888, constat 1)
      'QA prod 28-10 (0672868) : conforme, 0 bloquant',
      'QA de prod 22-10 … : 0 bloquant, 0 non bloquant',
      'QA 16-10 : … 10/24 sous-lignes tronquées',
      'QA : aucun bloquant',
      'QA : aucun point bloquant, 2 remarques',
      'QA: 0 blocking, no blocking issue',
      // ko
      'QA : 1 bloquant, 0 non bloquant',
      'QA : 10 bloquants sur /budget',
      'QA : bloquant sur /joueurs',
      'QA : aucun bloquant mais non conforme sur /export',
      'QA: 2 blocking issues',
      'QA non conforme bloquant',
    ];
    const dir = nativeProject(notes.map((text, i) => lot(`L${i + 1}`, 'doing', `    notes:\n      - { date: 2026-12-02, text: "${text}" }\n`)).join(''));
    expect(notes.map((_, i) => byId(dir, `L${i + 1}`).qa?.ok)).toEqual([true, true, true, true, true, true, false, false, false, false, false, false]);
  });

  it('lots clos : jour de livraison, QA et visible portés quand le plan les dit, absents sinon', () => {
    const dir = nativeProject(
      lot('L1', 'done', '    finished: 2026-12-02\n    visible: true\n    delivered: { date: 2026-12-02, sha: abc1234 }\n    notes:\n      - { date: 2026-12-02, text: "QA conforme" }\n') +
        lot('L2', 'done', '    finished: 2026-12-01\n'),
    );
    expect(tourRow(dir, '2026-12-02').closed).toEqual([
      { id: 'L1', finished: '2026-12-02', delivered: true, deliveredOn: '2026-12-02', qa: { date: '2026-12-02', ok: true }, visible: true },
      { id: 'L2', finished: '2026-12-01' },
    ]);
  });

  it('une sous-tâche ne porte aucun champ de chaîne', () => {
    const dir = nativeProject(lot('L7', 'doing', '    visible: true\n    tasks:\n      - { id: 1, title: "à décider", status: todo }\n'));
    const sub = byId(dir, 'L7/1');
    expect(sub).toEqual({ id: 'L7/1', title: 'à décider', status: 'todo', after: [], parent: 'L7' });
  });
});
