import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cible } from '../src/bench/cible.js';
import { bench } from '../src/bench/cli.js';
import { coutEstime, coutsMesures, plafondSemaine, refusSoir, sousPlafond } from '../src/bench/semaine.js';
import { ioTest } from './cli.test.js';
import { dossierTemp } from './temp.js';

// L937 (D-45, piste 2) : le banc de semaine coûtait 136 à 162 $ par passage (5 à 6 % du quota hebdo, 25 et 26-11). Le banc ciblé ne joue plus que
// les séquences touchées qui tiennent sous 2 % du quota hebdo, estimé sur leurs derniers rapports ; ni lui ni le mécanique ne partent après 20 h en
// semaine (un banc porte l'horodatage 2026-11-25-2147).

/** Une racine de banc : `passages` = [séquence, coût des bras, vert] dans l'ordre de l'historique, chacun avec son rapport. */
function racineAvec(passages: [string, number, boolean][]): { racine: string; hist: string[] } {
  const racine = dossierTemp('l937-racine-');
  mkdirSync(join(racine, 'rapports'), { recursive: true });
  passages.forEach(([seq, cout, vert], i) => {
    const run = `2026-11-${String(10 + i).padStart(2, '0')}-1000-abc`;
    appendFileSync(join(racine, 'historique.jsonl'), `${JSON.stringify({ type: 'sequence', sequence: seq, run, repetition: 1, candidat: 'cadence-run', reference: 'A', vert })}\n`);
    const etapes = { A: [{ mesure: { cout_usd: cout * 0.4 } }], 'cadence-run': [{ mesure: { cout_usd: cout * 0.35 } }, { mesure: { cout_usd: cout * 0.25 } }] };
    writeFileSync(join(racine, 'rapports', `${run}-${seq}-r1.json`), JSON.stringify({ resultat: { etapes } }));
  });
  return { racine, hist: readFileSync(join(racine, 'historique.jsonl'), 'utf8').split('\n') };
}

describe('plafond de coût du banc de semaine (L937)', () => {
  it('2 % du quota hebdo estimé (54 $), ou CADENCE_BANC_SEMAINE_USD ; un texte est refusé', () => {
    expect(plafondSemaine({})).toBe(54);
    expect(plafondSemaine({ CADENCE_BANC_SEMAINE_USD: '30' })).toBe(30);
    expect(plafondSemaine({ CADENCE_BANC_SEMAINE_USD: '0' })).toBe(0);
    expect(plafondSemaine({ CADENCE_BANC_SEMAINE_USD: 'beaucoup' })).toMatch(/nombre de dollars ≥ 0, pas « beaucoup »/);
    expect(plafondSemaine({ CADENCE_BANC_SEMAINE_USD: '-5' })).toMatch(/≥ 0/);
  });
  it('le coût d\'une répétition : somme des bras de son rapport, médiane des 3 derniers passages cadence-run contre A', () => {
    const { racine, hist } = racineAvec([['long', 400, true], ['long', 150, true], ['court', 40, true], ['long', 160, true], ['long', 140, false]]);
    appendFileSync(join(racine, 'historique.jsonl'), `${JSON.stringify({ type: 'sequence', sequence: 'long', run: 'x', candidat: 'vanilla', reference: 'A' })}\n`); // autre bras : ignoré
    expect(coutsMesures(racine, hist, 'long').map(Math.round)).toEqual([400, 150, 160, 140]);
    expect(coutEstime(coutsMesures(racine, hist, 'long'))).toBeCloseTo(150);
    expect(coutEstime([10, 30])).toBe(20);
    expect(coutEstime([])).toBeNull();
  });
  it('sous le plafond : la séquence la plus souvent rouge d\'abord, tant que la somme tient ; jamais mesurée ou trop chère : laissée au complet', () => {
    const { racine, hist } = racineAvec([['aether-b68', 150, true], ['aether-b68-court', 40, true], ['ol-court', 30, true], ['ol-court', 30, false]]);
    const s = sousPlafond(racine, hist, ['aether-b68', 'aether-b68-court', 'ol-court', 'neuve'], 54);
    expect(s.jouees.map((j) => j.id)).toEqual(['ol-court']); // rouge récemment : jouée d'abord ; aether-b68-court ne tient plus (30 + 40 > 54)
    expect(s.laissees).toEqual([
      { id: 'aether-b68', raison: '~150 $, au-delà du plafond (30 $ déjà pris sur 54 $)' },
      { id: 'aether-b68-court', raison: '~40 $, au-delà du plafond (30 $ déjà pris sur 54 $)' },
      { id: 'neuve', raison: 'coût jamais mesuré' }]);
    expect(sousPlafond(racine, hist, ['aether-b68', 'aether-b68-court'], 54).jouees.map((j) => j.id)).toEqual(['aether-b68-court']);
  });
});

describe('arrêt du soir (L937)', () => {
  it('en semaine, refus à partir de 20 h à Paris ; le week-end, jamais', () => {
    expect(refusSoir(new Date('2026-11-23T18:59:00Z'))).toBeNull(); // lundi 19 h 59
    expect(refusSoir(new Date('2026-11-23T19:00:00Z'))).toMatch(/refusé à 20 h 00 : après l'arrêt du soir .* --malgre-heure/);
    expect(refusSoir(new Date('2026-11-25T20:47:00Z'))).toMatch(/à 21 h 47/); // le banc 2026-11-25-2147, un mercredi
    expect(refusSoir(new Date('2026-11-27T22:30:00Z'))).toMatch(/23 h 30/); // vendredi soir
    expect(refusSoir(new Date('2026-11-28T20:47:00Z'))).toBeNull(); // samedi : banc du week-end
    expect(refusSoir(new Date('2026-11-29T21:00:00Z'))).toBeNull(); // dimanche
    expect(refusSoir(new Date('2026-11-24T06:00:00Z'))).toBeNull(); // mardi 7 h
  });
  it('bench mecanique refuse en semaine après 20 h, avant tout contrôle (code 2)', async () => {
    const r = dossierTemp('l937-meca-');
    const io = { ...ioTest({ BENCH_ROOT: r, HOME: r }), now: () => new Date('2026-11-25T20:47:00Z') };
    expect(await bench(['mecanique'], io)).toBe(2);
    expect(io.erreurs).toEqual([expect.stringMatching(/^banc de semaine refusé à 21 h 47/)]);
  });
});

describe('cadence2 bench cible sous le plafond (L937)', () => {
  const git = (d: string, ...a: string[]) => execFileSync('git', a, { cwd: d, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const ecrire = (d: string, f: string, t: string) => { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), t); };
  /** Un dépôt publié puis un commit qui touche le run ; une racine avec aether-b68 (~150 $) et aether-b68-court (~40 $), sans « couvre ». */
  const banc = (env: NodeJS.ProcessEnv = {}, quand = '2026-11-09T10:00:00Z') => {
    const depot = dossierTemp('l937-depot-');
    git(depot, 'init', '-q'); git(depot, 'config', 'user.email', 't@t'); git(depot, 'config', 'user.name', 't');
    ecrire(depot, 'v2/src/run/run.ts', 'export const a = 1;\n');
    git(depot, 'add', '.'); git(depot, 'commit', '-qm', 'release: 1.0.0');
    ecrire(depot, 'v2/src/run/run.ts', 'export const a = 2;\n'); git(depot, 'commit', '-qam', 'feat: lot');
    const { racine } = racineAvec([['aether-b68', 150, true], ['aether-b68-court', 40, true]]);
    for (const id of ['aether-b68', 'aether-b68-court']) ecrire(racine, `sequences/${id}/sequence.yaml`, 'projet: p\n');
    const appels: string[][] = [];
    const lancer = async (args: string[]) => {
      const io = { ...ioTest({ BENCH_ROOT: racine, HOME: racine, ...env }), now: () => new Date(quand) };
      const rc = await cible(args, io, { repo: depot, sequence: async (a) => { appels.push(a); return 0; } });
      return { rc, io, appels };
    };
    return lancer;
  };
  it('ne joue que ce qui tient sous 54 $ : la séquence courte, une répétition ; la longue reste au complet ; le coût mesuré est dit', async () => {
    const { rc, io, appels } = await banc()([]);
    expect(rc).toBe(0);
    expect(appels).toEqual([['aether-b68-court', '--repetitions', '1', '--candidat', 'cadence-run', '--reference', 'A']]);
    expect(io.sortie).toContain('banc ciblé : séquence aether-b68 laissée au banc complet de la publication (~150 $, au-delà du plafond (0 $ déjà pris sur 54 $))');
    expect(io.sortie.join('\n')).toMatch(/aether-b68-court ~40 \$ ; coût estimé 40 \$ sous le plafond de 54 \$/);
    expect(io.sortie.at(-1)).toBe('banc ciblé : coût mesuré des bras 40 $ (plafond 54 $, L937)');
  });
  it('--sans-plafond joue tout ; un plafond à 0 ne joue rien (code 0) ; un plafond illisible est refusé (code 2)', async () => {
    expect((await banc()(['--sans-plafond'])).appels.map((a) => a[0])).toEqual(['aether-b68', 'aether-b68-court']);
    const zero = await banc({ CADENCE_BANC_SEMAINE_USD: '0' })([]);
    expect([zero.rc, zero.appels]).toEqual([0, []]);
    expect(zero.io.sortie.join('\n')).toMatch(/aucune séquence touchée ne tient sous le plafond de 0 \$/);
    const large = await banc({ CADENCE_BANC_SEMAINE_USD: '500' })([]);
    expect(large.appels.map((a) => a[0])).toEqual(['aether-b68', 'aether-b68-court']);
    const faux = await banc({ CADENCE_BANC_SEMAINE_USD: 'x' })([]);
    expect(faux.rc).toBe(2);
    expect(faux.io.erreurs.join('\n')).toMatch(/bench cible refusé : CADENCE_BANC_SEMAINE_USD/);
  });
  it('après 20 h en semaine : refusé (code 2) sans rien jouer, sauf --malgre-heure ; --liste répond toujours', async () => {
    const soir = banc({}, '2026-11-25T20:47:00Z');
    const r = await soir([]);
    expect([r.rc, r.appels]).toEqual([2, []]);
    expect(r.io.erreurs.join('\n')).toMatch(/banc de semaine refusé à 21 h 47/);
    expect((await soir(['--malgre-heure'])).appels.map((a) => a[0])).toEqual(['aether-b68-court']);
    const l = await soir(['--liste']);
    expect([l.rc, l.appels.length]).toEqual([0, 1]); // l'appel du --malgre-heure d'avant ; --liste n'en ajoute aucun
    expect(await banc({}, '2026-11-28T20:47:00Z')([])).toMatchObject({ rc: 0 }); // samedi soir
  });
});
