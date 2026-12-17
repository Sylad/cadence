// L1214 (suite de L1208) : à peu de workers, la porte d'un cadence run allonge le délai de ses commandes (L812, jusqu'à 4 fois : 120 min) et le
// note à son entrée « porte » (delai_ms, v2/src/run/rejeu.ts). La salle prend le plus grand de 90 min et de ce délai : un run vivant muet
// depuis 95 min est en vol, il n'est bloqué qu'au-delà de 120. Le délai d'une porte d'avant (porte rejouée après correction) ne compte pas.
import { utimesSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runDeEtat, statutDuRun, type EtatBrut } from '../src/salle/salle-etapes.js';
import { filDeBord } from '../src/salle/salle-evenements.js';
import { runsLocaux } from '../src/salle/salle-local.js';
import { tempDir } from './helpers.js';
import { etatRun, projet } from './salle-helpers.js';

const MAINTENANT = new Date('2026-12-17T12:10:00Z');
const MIN = 60_000;
const avant = (min: number) => new Date(MAINTENANT.getTime() - min * MIN).toISOString();
const signaux = (o: Partial<Parameters<typeof statutDuRun>[1]> = {}) =>
  ({ vivant: true, dernier: MAINTENANT.toISOString(), maintenant: MAINTENANT, bloqueApresMin: 20, machine: 'm', ...o });
/** Un run en cours, entré dans sa porte il y a `porte` min, dont la porte a noté `delai_ms`. */
const enPorte = (porte: number, delai_ms?: number): EtatBrut => ({
  id: 'r', repo: '/x/projet', lot: 'L1', etat: 'en-cours', debut: avant(porte + 30),
  etapes: [{ nom: 'session', depuis: avant(porte + 29) }, { nom: 'porte', depuis: avant(porte), ...(delai_ms === undefined ? {} : { delai_ms }) }],
});
const statut = (e: EtatBrut, muet: number, o = {}) => statutDuRun(e, signaux({ dernier: avant(muet), ...o }));

describe('L1214 — la salle suit le délai réel des commandes de la porte', () => {
  it('délai noté 120 min (porte au plancher) : 95 et 119 min muet → vol ; 120, 121, 150 → bloqué, la raison dit 120', () => {
    for (const m of [95, 119]) expect(statut(enPorte(m, 120 * MIN), m)).toEqual({ statut: 'vol', raison: `porte en cours depuis ${m} min` });
    for (const m of [120, 121, 150])
      expect(statut(enPorte(m, 120 * MIN), m)).toEqual({ statut: 'bloque', raison: `porte sans événement depuis ${m} min (délai de ses commandes : 120 min)` });
  });

  it('sans délai noté (état d’avant L1214, ou porte qui ne l’a pas encore écrit) : 90 min comme avant — 95 min muet est bloqué', () => {
    expect(statut(enPorte(89), 89).statut).toBe('vol');
    expect(statut(enPorte(95), 95)).toEqual({ statut: 'bloque', raison: 'porte sans événement depuis 95 min (délai de ses commandes : 90 min)' });
  });

  it('un délai noté plus court que 90 min (part pleine : 30 min) ne raccourcit pas le délai de la salle', () => {
    expect(statut(enPorte(60, 30 * MIN), 60).statut).toBe('vol');
    expect(statut(enPorte(90, 30 * MIN), 90).raison).toBe('porte sans événement depuis 90 min (délai de ses commandes : 90 min)');
  });

  it('un délai de quelques secondes de plus que 120 min compte en minutes entières vers le haut : 120 min muet reste en vol', () => {
    expect(statut(enPorte(120, 120 * MIN + 1), 120).statut).toBe('vol');
    expect(statut(enPorte(121, 120 * MIN + 1), 121).raison).toBe('porte sans événement depuis 121 min (délai de ses commandes : 121 min)');
  });

  it('un délai illisible (texte, nul, négatif, infini) est ignoré : 90 min', () => {
    for (const d of ['7200000', 0, -1, Number.POSITIVE_INFINITY, Number.NaN] as unknown as number[])
      expect(statut(enPorte(95, d), 95).raison).toBe('porte sans événement depuis 95 min (délai de ses commandes : 90 min)');
  });

  it('porte rejouée après correction : le délai de la porte d’avant (120) ne vaut pas pour la nouvelle entrée, encore sans délai', () => {
    const e: EtatBrut = { ...enPorte(200), etapes: [
      { nom: 'porte', depuis: avant(200), delai_ms: 120 * MIN } as never, { nom: 'session', depuis: avant(150) }, { nom: 'porte', depuis: avant(100) }] };
    expect(statut(e, 95).statut).toBe('bloque');
    const note: EtatBrut = { ...e, etapes: [...e.etapes!.slice(0, 2), { nom: 'porte', depuis: avant(100), delai_ms: 120 * MIN } as never] };
    expect(statut(note, 95).statut).toBe('vol');
  });

  it('un délai réglé à la main (porteApresMin) plus long que le délai noté l’emporte ; plus court, le délai noté l’emporte', () => {
    expect(statut(enPorte(130, 120 * MIN), 130, { porteApresMin: 140 }).statut).toBe('vol');
    expect(statut(enPorte(45, 120 * MIN), 45, { porteApresMin: 40 }).statut).toBe('vol');
  });

  it('le fil de bord date le blocage au délai noté (dernier signe de vie + 120 min)', () => {
    const r = runDeEtat(enPorte(150, 120 * MIN), signaux({ dernier: avant(130) }))!;
    expect(filDeBord([r], [], 20).find((x) => x.type === 'bloque')!.heure).toBe(new Date(Date.parse(avant(130)) + 120 * MIN).toISOString());
  });

  it('lu sur le disque : l’état écrit par la porte avec delai_ms, muet depuis 95 min, verrou vivant → en vol', () => {
    const p = tempDir(), repo = projet(p, 'app');
    const f = etatRun(p, { ...enPorte(95, 120 * MIN), id: '9', repo }, { vivant: true });
    for (const x of [f, f.replace(/\.json$/, '.verrou')]) utimesSync(x, new Date(avant(95)), new Date(avant(95)));
    const r = runsLocaux({ dossiers: [p], machine: 'm', maintenant: MAINTENANT, bloqueApresMin: 20, env: { CLAUDE_CONFIG_DIR: join(p, 'claude') } })[0]!;
    expect([r.statut, r.raison]).toEqual(['vol', 'porte en cours depuis 95 min']);
    const g = etatRun(p, { ...enPorte(95), id: '8', repo }, { vivant: true });
    for (const x of [g, g.replace(/\.json$/, '.verrou')]) utimesSync(x, new Date(avant(95)), new Date(avant(95)));
    const r2 = runsLocaux({ dossiers: [p], machine: 'm', maintenant: MAINTENANT, bloqueApresMin: 20, env: { CLAUDE_CONFIG_DIR: join(p, 'claude') } }).find((x) => x.raison !== r.raison)!;
    expect(r2.statut).toBe('bloque');
  });
});
