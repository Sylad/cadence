// L1346, relecture (défaut 2) : un run à plusieurs lots reste UN run. Sa question, sa décision et son coût se comptent une fois ; un passager qu'il a laissé
// sans commit n'en est pas un lot joué (panneau, mesure des livraisons, relance de la salle) ; le numéro d'un passager ne tient pas la réservation d'un autre projet.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { modeDuLot } from '../scripts/livraisons-sans-retouche.mjs';
import { runsLocaux } from '../src/salle/salle-local.js';
import { tempDir } from './helpers.js';

type Item = { lot: string; cost?: string; attente?: string; kind?: string };
type Vue = { aToi: { items: Item[] }; enCours: { items: Item[] } };
const mod = async (f: string) => await import(new URL(`../plugins/cadence-hud/hooks/${f}.ts`, import.meta.url).href) as Record<string, unknown>;
const { buildCadence, parseRunStates, RUN_STATES } = await mod('cadence') as {
  buildCadence: (input: object) => Vue; parseRunStates: (stdout: string) => { runs: object[] }; RUN_STATES: string;
};
const { holdAlive } = await mod('format') as { holdAlive: (hold: object, agents: string[], runs: object[]) => boolean };

const LOTS = ['L1346', 'L1347', 'L1351'];
const run = (plus: object = {}) => ({ id: 'r1', repo: '/p/atelier', lot: LOTS[0], lots: LOTS, etat: 'integre', live: false, portes: [true], cout: 0.1, vu: '2026-12-31T10:00:00Z', ...plus });
const vue = (runs: object[], lots: string[] = LOTS, closed: object[] = []): Vue => buildCadence({
  now: Date.parse('2026-12-31T12:00:00Z'), slots: { taken: 0, cap: 3 },
  board: { runs: { ok: true, value: { runs } }, tour: { ok: true, value: { rows: [{ project: 'atelier', lots: lots.map((id) => ({ id, status: 'doing' })), closed }] } } },
});
const dites = (v: Vue) => v.aToi.items.map((i) => [i.kind, i.lot]);

describe('L1346, défaut 2 : une fournée ne demande qu\'une décision', () => {
  it('sa question est comptée une fois, au porteur', () => {
    expect(dites(vue([run({ etat: 'attente', question: 'Quelle couleur ?' })]))).toEqual([['question', 'L1346']]);
  });

  it('rendue (porte rouge), elle aussi ; porteur livré, la décision reste, sur un passager', () => {
    const rouge = run({ etat: 'porte-rouge', portes: [false, false] });
    expect(dites(vue([rouge]))).toEqual([['rendu', 'L1346']]);
    expect(dites(vue([rouge], ['L1347', 'L1351'], [{ id: 'L1346', delivered: true }]))).toEqual([['rendu', 'L1347']]);
  });

  it('deux runs du même lot de deux projets restent deux décisions', () => {
    const deux = buildCadence({ now: Date.now(), slots: { taken: 0, cap: 3 }, board: { runs: { ok: true, value: { runs: [run({ etat: 'attente' }), run({ etat: 'attente', repo: '/p/vitrine' })] } } } });
    expect(deux.aToi.items).toHaveLength(2);
  });

  it('son coût est compté au porteur, pas sur chaque lot ; un passager garde celui de ses propres runs', () => {
    const couts = (runs: object[]) => Object.fromEntries(vue(runs).enCours.items.map((i) => [i.lot, i.cost]));
    expect(couts([run()])).toEqual({ L1346: '0,10 $', L1347: 'compté sur L1346', L1351: 'compté sur L1346' });
    const seul = run({ id: 'r0', lot: 'L1351', lots: undefined, cout: 2, vu: '2026-12-31T09:00:00Z' });
    expect(couts([seul, run()])).toMatchObject({ L1346: '0,10 $', L1351: '2,00 $' });
  });

  it('le passager qu\'un run fini a laissé sans commit, lu dans son état, n\'est pas annoncé livrable', () => {
    const d = tempDir(), dossier = join(d, 'atelier'), etats = join(dossier, '.cadence-run');
    mkdirSync(etats, { recursive: true });
    const ecrire = (nom: string, etat: object) => writeFileSync(join(etats, `${nom}.json`), JSON.stringify(etat));
    ecrire('a', { id: 'r1', repo: '/p/atelier', lot: 'L1346', lots: LOTS, lots_sans_commit: ['L1351'], etat: 'integre', integre: 'c0c7816', portes: [{ ok: true }] });
    // arrêté en route : il se reprend, ses lots sont tous encore les siens, quoi qu'une lecture d'avant ait noté
    ecrire('b', { id: 'r2', repo: '/p/atelier', lot: 'L1400', lots: ['L1400', 'L1401'], lots_sans_commit: ['L1401'], etat: 'en-cours', portes: [] });
    const lu = spawnSync('python3', ['-I', '-c', RUN_STATES, dossier], { env: { ...process.env, CADENCE_HOME: d }, encoding: 'utf8' });
    expect(lu.status, lu.stderr).toBe(0);
    const items = vue(parseRunStates(lu.stdout).runs, [...LOTS, 'L1400', 'L1401']).enCours.items;
    expect(items.map((i) => i.lot).sort()).toEqual(['L1346', 'L1347', 'L1400', 'L1401']);
    expect(items.find((i) => i.lot === 'L1346')?.attente).toContain('livrable c0c7816');
  });

  it('la mesure des livraisons ne prête pas le mode de la fournée au passager resté sans commit', () => {
    const fournee = { repo: '/p/atelier', lot: 'L1346', lots: LOTS, lots_sans_commit: ['L1351'], debut: '2026-12-31T14:54:23.070Z', etat: 'integre', mode: 'complet' };
    const repris = { repo: '/p/atelier', lot: 'L1351', debut: '2026-12-31T14:54:24.945Z', etat: 'integre', mode: 'leger' };
    expect(modeDuLot({ id: 'L1351' }, [fournee, repris])).toBe('run-leger');
    expect(modeDuLot({ id: 'L1347' }, [fournee, repris])).toBe('run-complet');
  });

  it('la salle ne dit pas un lot relancé par une fournée qui l\'a laissé sans commit', () => {
    const relance = (sans: string[]) => {
      const d = tempDir(), repo = join(d, 'atelier'), etats = join(d, '.cadence-run');
      mkdirSync(repo, { recursive: true }); mkdirSync(etats, { recursive: true });
      const ecrire = (id: string, etat: object) => writeFileSync(join(etats, `atelier-${id}.json`), JSON.stringify({ id, repo, ...etat }));
      ecrire('a', { lot: 'L1351', etat: 'echec', debut: '2026-12-31T10:00:00Z' });
      ecrire('b', { lot: 'L1346', lots: ['L1346', 'L1351'], lots_sans_commit: sans, etat: 'integre', debut: '2026-12-31T11:00:00Z' });
      const runs = runsLocaux({ dossiers: [d], machine: 'm', maintenant: new Date(), bloqueApresMin: 20, env: {} });
      return runs.find((r) => r.id === 'a')?.relance;
    };
    expect(relance(['L1351'])).toBeUndefined();
    expect(relance([])).toBe('2026-12-31T11:00:00Z');
  });

  it('le numéro d\'un passager ne tient pas la réservation qui nomme un autre projet', () => {
    const passager = run({ lot: 'L305', lots: ['L305', 'L304'], role: 'session' });
    const vivante = (label: string) => holdAlive({ label, expires: '2026-12-17T10:00:00Z' }, [], [passager]);
    expect(['revue-L304-vitrine', 'vitrine:L304'].map(vivante)).toEqual([false, false]);
    expect(['revue-L304', 'L304', 'revue-L304-atelier', 'atelier:L304', 'revue-L305-vitrine'].map(vivante)).toEqual([true, true, true, true, true]);
  });
});
