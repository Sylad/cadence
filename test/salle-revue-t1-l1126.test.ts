// L1126/t1 — revue du 10-12 20 h 38 (.cadence/revues/cadence-L1126_t1.md, avec le second avis) : les défauts du moteur, un test chacun, et
// chaque test essaie les deux côtés de sa règle.
// - une panne de source toujours active reste dans le fil (et donc comptée) sous 200 événements plus récents ;
// - deux runs successifs d'un même lot sur une machine n'héritent pas de la même étape de source ;
// - à minuit, une ligne « 23:58 » déjà lue est d'hier, pas de demain ;
// - un instantané distant plus ancien que celui affiché (synchro en retard) ne l'écrase pas.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { etapesDesSources, filDeBord } from '../src/salle/salle-evenements.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import { heureDe, lireJournal, lireSources, type Pannes } from '../src/salle/salle-sources.js';
import type { EtatMachine, Evenement, RunSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';
import { runDistant } from './salle-helpers.js';

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0)) await f(); });
const attendre = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

describe('L1126/t1 revue : une panne de source dans un fil chargé', () => {
  const m = new Date('2026-12-10T15:00:00Z');
  /** n lignes de journal plus récentes que la panne, en ISO. */
  function journal(n: number): string {
    return Array.from({ length: n }, (_, i) => `${new Date(m.getTime() + (i + 1) * 1000).toISOString()}\tlance\ttour\tatlas:L${i}\tligne ${i}`).join('\n');
  }

  it('sous 200 événements plus récents, la panne reste dans le fil, en tête, tant qu’elle dure ; guérie, elle part', () => {
    const p = tempDir(), log = join(p, 'moteur.log'), absente = join(p, 'absente.log'), pannes: Pannes = new Map();
    writeFileSync(log, `${journal(250)}\n`);
    const sources = [{ fichier: absente, machine: 'tour' }, { fichier: log, machine: 'tour' }];
    lireSources(sources, m, pannes); // la panne apparaît à 15 h 00
    const plusTard = new Date(m.getTime() + 10 * 60_000); // 250 lignes plus récentes qu'elle
    const fil = filDeBord([], lireSources(sources, plusTard, pannes), 20);
    expect(fil.filter((e) => e.panne).map((e) => [e.heure, e.texte.startsWith(absente)])).toEqual([[m.toISOString(), true]]);
    expect(fil[0]!.panne).toBe(true);
    expect(fil.filter((e) => !e.panne)).toHaveLength(200); // les autres restent coupés à 200
    writeFileSync(absente, '');
    expect(filDeBord([], lireSources(sources, plusTard, pannes), 20).filter((e) => e.panne)).toEqual([]);
  });

  it('une ligne ordinaire du même texte et de la même heure qu’une panne ne la fond pas', () => {
    const panne: Evenement = { heure: m.toISOString(), type: 'source', machine: 'tour', lot: '', texte: 'x illisible', panne: true };
    expect(filDeBord([], [panne, { ...panne, panne: undefined }], 20)).toHaveLength(2);
  });
});

describe('L1126/t1 revue : une étape de source va à un seul run', () => {
  const m = new Date('2026-12-10T16:30:00Z');
  const at = (h: string) => `2026-12-10T${h}:00.000Z`;
  const runA = runDistant('a', 'atlas', 'L1', 'Porte', 'vol', m, { machine: 'tour', debut: at('11:50') });
  const runB = runDistant('b', 'atlas', 'L1', 'Session', 'vol', m, { machine: 'tour', debut: at('16:00') });
  const etape = (h: string, texte = 'Pré-lecture'): Evenement => ({ heure: at(h), type: 'etape', machine: 'tour', lot: 'atlas:L1', texte });
  const noms = (r: RunSalle) => r.etapes.filter((e) => e.source).map((e) => e.nom);

  it('la pré-lecture de 11 h 58 reste au run de 11 h 50 ; celle de 16 h 05 va au run relancé à 16 h, pas aux deux', () => {
    const [a, b] = etapesDesSources([runA, runB], [etape('11:58')]);
    expect([noms(a!), noms(b!)]).toEqual([['Pré-lecture'], []]);
    const [a2, b2] = etapesDesSources([runA, runB], [etape('16:05')]);
    expect([noms(a2!), noms(b2!)]).toEqual([[], ['Pré-lecture']]);
  });

  it('une étape déclarée jusqu’à 10 min avant le lancement (le moteur choisit, puis lance) va au run qu’elle précède ; à 11 min, au run d’avant', () => {
    const [a, b] = etapesDesSources([runA, runB], [etape('15:50', 'Moteur')]);
    expect([noms(a!), noms(b!)]).toEqual([[], ['Moteur']]);
    const [a2, b2] = etapesDesSources([runA, runB], [etape('15:49', 'Moteur')]);
    expect([noms(a2!), noms(b2!)]).toEqual([['Moteur'], []]);
  });

  it('une étape plus ancienne que tout run de son lot de plus de 10 min ne va à aucun run', () => {
    const [a] = etapesDesSources([runA], [etape('11:39')]);
    expect(noms(a!)).toEqual([]);
    expect(noms(etapesDesSources([runA], [etape('11:41')])[0]!)).toEqual(['Pré-lecture']);
  });
});

describe('L1126/t1 revue : une heure sans date, à minuit', () => {
  const local = (j: number, h: number, mn: number) => new Date(2026, 11, j, h, mn, 0, 0);

  it('à 00 h 01, « 23:58 » est d’hier ; « 00:00 » d’aujourd’hui ; « 00:05 » (horloge un peu en avance) aussi', () => {
    const minuit = local(11, 0, 1);
    expect(heureDe('23:58', minuit)).toBe(local(10, 23, 58).toISOString());
    expect(heureDe('00:00', minuit)).toBe(local(11, 0, 0).toISOString());
    expect(heureDe('00:05', minuit)).toBe(local(11, 0, 5).toISOString());
  });

  it('à 14 h, « 14:05 » est d’aujourd’hui (10 min d’avance au plus) ; « 14:12 » est d’hier', () => {
    const quatorze = local(10, 14, 0);
    expect(heureDe('14:05', quatorze)).toBe(local(10, 14, 5).toISOString());
    expect(heureDe('14:12', quatorze)).toBe(local(9, 14, 12).toISOString());
  });

  it('la même ligne relue avant et après minuit garde la même heure : un événement, jamais dans le futur', () => {
    const ligne = '23:58\tlance\ttour\tatlas:L1\tlancé';
    const avant = lireJournal(ligne, { maintenant: local(10, 23, 59) }), apres = lireJournal(ligne, { maintenant: local(11, 0, 1) });
    expect(apres.map((e) => e.heure)).toEqual(avant.map((e) => e.heure));
    expect(Date.parse(apres[0]!.heure)).toBeLessThan(local(11, 0, 1).getTime());
  });
});

describe('L1126/t1 revue : un instantané distant en retard', () => {
  const config = (machines: MachineConfig[]): ConfigSalle => ({ machines, sources: [], bloqueApresMin: 20, port: 0, fichier: null });
  const tour: MachineConfig = { nom: 'tour', libelle: '', lire: 'fichier', fichier: '/x' };
  const m = new Date();
  const instantane = (lu: string, etape: string): EtatMachine => ({ lu, runs: [runDistant('r1', 'atlas', 'L1', etape, 'vol', m)] });

  async function serveur(reponses: (EtatMachine | Error)[]) {
    const p = tempDir();
    mkdirSync(join(p, 'x'), { recursive: true });
    let i = 0;
    const s = serveurSalle({ config: config([tour]), dossiers: [p], projets: [], env: process.env, compterCommits: async () => 1,
      lireDistante: async () => { const r = reponses[Math.min(i++, reponses.length - 1)]!; if (r instanceof Error) throw r; return r; } });
    await s.ecouter(0);
    fermer.push(s.fermer);
    await attendre(20);
    const lire = async () => { s.relireDistantes(); await attendre(20); const t = s.relire().machines[0]!; return [t.lu, t.runs[0]?.etape, t.erreur]; };
    return { s, lire };
  }

  it('15 h 05 en Porte puis 15 h 00 en Session : la vue garde 15 h 05 en Porte ; 15 h 10 en Revue la remplace', async () => {
    const { s, lire } = await serveur([instantane('2026-12-10T15:05:00.000Z', 'Porte'), instantane('2026-12-10T15:00:00.000Z', 'Session'),
      instantane('2026-12-10T15:10:00.000Z', 'Revue')]);
    expect(s.relire().machines[0]!.lu).toBe('2026-12-10T15:05:00.000Z');
    expect(await lire()).toEqual(['2026-12-10T15:05:00.000Z', 'Porte', undefined]);
    expect(await lire()).toEqual(['2026-12-10T15:10:00.000Z', 'Revue', undefined]);
  });

  it('après une panne, un instantané plus ancien que l’affiché ne le remplace pas et ne laisse pas dire l’ancienne erreur', async () => {
    const { lire } = await serveur([instantane('2026-12-10T15:05:00.000Z', 'Porte'), new Error('ENOENT: no such file'),
      instantane('2026-12-10T15:00:00.000Z', 'Session')]);
    expect(await lire()).toEqual(['2026-12-10T15:05:00.000Z', 'Porte', 'ENOENT: no such file']);
    const [lu, etape, erreur] = await lire();
    expect([lu, etape]).toEqual(['2026-12-10T15:05:00.000Z', 'Porte']);
    expect(erreur).toMatch(/^instantané du \d\d:\d\d:\d\d, plus ancien que celui affiché$/);
  });
});
