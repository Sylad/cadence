// L1214 : la porte d'un cadence run note dans son état, à l'entrée « porte », le délai de ses commandes qu'imprime la ligne « porte du run »
// (allongé jusqu'à 4 fois quand les workers sont réduits, L812) ; la salle le lit pour ne pas dire « bloqué » un run vivant dont les tests tournent.
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { noterDelaiCommandes, noterEtape } from '../../scripts/etapes-du-run.mjs';
import { jouerPorte } from '../src/run/porte-run.js';
import { jouerCommandes } from '../src/run/rejeu.js';
import { io } from './run-outils.js';
import { dossierTemp } from './temp.js';

type Etapes = { etapes?: { nom: string; depuis: string; delai_ms?: number }[] };
const PLANCHER = { workers: 4, part: 16, raison: 'plancher' }, PLEINE = { workers: 16, part: 16, raison: 'part pleine' };
const derniere = (e: Etapes) => e.etapes!.at(-1)!;
/** Un état entré dans sa porte (noterEtape), avec une copie de l'état à chaque sauvegarde. */
function enPorte(worktree = dossierTemp('l1214-')) {
  const e = noterEtape({ worktree }, 'porte') as Etapes & { worktree: string };
  const sauves: string[] = [];
  return { e, sauves, sauver: () => { sauves.push(JSON.stringify(e)); } };
}

describe('L1214 — le délai des commandes de la porte, noté à son entrée « porte »', () => {
  it('au plancher (¼ des workers) : 4 fois le délai, noté et sauvé AVANT les commandes (la salle le lit pendant qu’elles tournent)', () => {
    const { e, sauves, sauver } = enPorte(), { l, out } = io();
    expect(jouerCommandes(['true'], e, out, 1000, { workers: PLANCHER, sauver }).p.ok).toBe(true);
    expect(derniere(e).delai_ms).toBe(4000);
    expect(l[0]).toContain('délai de chaque commande 0,1 min');
    expect(sauves).toHaveLength(1);
    expect(JSON.parse(sauves[0]!).etapes.at(-1).delai_ms).toBe(4000);
  });

  it('sauvé avant la première commande : une commande rouge (ou un run tué pendant elle) laisse le délai sur le disque', () => {
    const { e, sauves, sauver } = enPorte();
    expect(jouerCommandes(['false', 'true'], e, io().out, 1000, { workers: PLANCHER, sauver }).p.ok).toBe(false);
    expect(sauves.map((s) => JSON.parse(s).etapes.at(-1).delai_ms)).toEqual([4000]);
  });

  it('à la part pleine : le délai tel quel (pas d’allongement inventé)', () => {
    const { e, sauver } = enPorte();
    jouerCommandes(['true'], e, io().out, 1000, { workers: PLEINE, sauver });
    expect(derniere(e).delai_ms).toBe(1000);
  });

  it('une porte rejouée sans autre étape entre les deux : le délai de la dernière porte remplace l’ancien (plus long ou plus court)', () => {
    const { e, sauver } = enPorte();
    jouerCommandes(['true'], e, io().out, 1000, { workers: PLANCHER, sauver });
    jouerCommandes(['true'], e, io().out, 1000, { workers: PLEINE, sauver });
    expect(e.etapes!.map((x) => [x.nom, x.delai_ms])).toEqual([['porte', 1000]]);
    jouerCommandes(['true'], e, io().out, 1000, { workers: PLANCHER, sauver });
    expect(derniere(e).delai_ms).toBe(4000);
  });

  it('une porte rejouée après une correction : la nouvelle entrée a son délai, l’ancienne garde le sien', () => {
    const { e, sauver } = enPorte();
    jouerCommandes(['true'], e, io().out, 1000, { workers: PLANCHER, sauver });
    noterEtape(e, 'session');
    noterEtape(e, 'porte');
    expect(derniere(e).delai_ms).toBeUndefined(); // pas hérité de la porte d'avant
    jouerCommandes(['true'], e, io().out, 1000, { workers: PLEINE, sauver });
    expect(e.etapes!.map((x) => [x.nom, x.delai_ms])).toEqual([['porte', 4000], ['session', undefined], ['porte', 1000]]);
  });

  it('sans sauver : rien n’est noté ni sauvé', () => {
    const { e } = enPorte();
    expect(jouerCommandes(['true'], e, io().out, 1000, { workers: PLANCHER }).p.ok).toBe(true);
    expect(derniere(e).delai_ms).toBeUndefined();
  });

  it('sans commande (--sans-porte) : rien n’est noté ni sauvé', () => {
    const { e, sauves, sauver } = enPorte();
    jouerCommandes([], e, io().out, 1000, { workers: PLANCHER, sauver });
    expect(derniere(e).delai_ms).toBeUndefined();
    expect(sauves).toEqual([]);
  });

  it('noterDelaiCommandes : seulement sur une entrée « porte » en dernier ; ailleurs l’état ne change pas', () => {
    const sansEtape: Etapes = {};
    expect(noterDelaiCommandes(sansEtape, 5000)).toBe(sansEtape);
    expect(sansEtape).toEqual({});
    const enSession = noterEtape(noterEtape({}, 'porte'), 'session') as Etapes;
    noterDelaiCommandes(enSession, 5000);
    expect(enSession.etapes!.map((x) => x.delai_ms)).toEqual([undefined, undefined]);
    const fini = noterEtape(noterEtape({}, 'porte'), 'fin') as Etapes;
    noterDelaiCommandes(fini, 5000);
    expect(fini.etapes!.every((x) => x.delai_ms === undefined)).toBe(true);
  });

  it('jouerPorte : le délai noté et sauvé une fois ; rejouée sans sauver, rien ne change', () => {
    const w = dossierTemp('l1214-git-');
    execFileSync('git', ['init', '-q', '-b', 'main', w]);
    execFileSync('git', ['-C', w, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'début']);
    const f = noterEtape({ worktree: w, cible: 'main', id: 'r1', lot: 'L1' }, 'porte') as Etapes & { worktree: string; cible: string; id: string };
    const sauves: string[] = [];
    expect(jouerPorte(['true'], f, () => {}, () => { sauves.push(JSON.stringify(f)); }).ok).toBe(true);
    const note = derniere(f).delai_ms;
    expect(note).toBeGreaterThanOrEqual(30 * 60_000); // PORTE_MS, allongé selon les workers de la machine
    expect(note).toBeLessThanOrEqual(120 * 60_000);
    expect(sauves).toHaveLength(1);
    expect(JSON.parse(sauves[0]!).etapes.at(-1).delai_ms).toBe(note);
    const g = noterEtape({ worktree: w, cible: 'main', id: 'r2' }, 'porte') as Etapes & { worktree: string; cible: string; id: string };
    expect(jouerPorte(['true'], g, () => {}).ok).toBe(true);
    expect(derniere(g).delai_ms).toBeUndefined();
    expect(sauves).toHaveLength(1);
  });
});
