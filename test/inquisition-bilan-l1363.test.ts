// L1363, critère 1 : le bilan des minutes d'un lot ferme à la minute près, et ce qu'aucun champ ne dit reste « non classé ».
// États réels : test/fixtures/salle-11-12/etats.json (65 runs de la machine du lead au 11-12, anonymisés) ; les étapes suivent le format de noterEtape.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bilanDuLot, type Bilan, finDuRun, repartir, type RunLu } from '../src/inquisition/bilan.js';

const t = (h: string) => `2026-12-10T${h}Z`;
const now = new Date(t('20:00:00'));
const un = (x: Partial<RunLu>): RunLu => ({ id: 'r1', etat: 'integre', debut: t('10:00:00'), vivant: false, ecrit: Date.parse(t('12:00:00')), ...x });
const minutes = (b: Bilan | null) => Object.fromEntries(b!.causes.map((c) => [c.cause, c.minutes]));
const ferme = (b: Bilan) => {
  expect(b.causes.reduce((s, c) => s + c.minutes, 0)).toBe(b.minutes);
  expect(b.minutes).toBe(Math.round((Date.parse(b.fin) - Date.parse(b.debut)) / 60_000));
};

describe('bilan des minutes (L1363)', () => {
  it('chaque étape notée est rangée sous son nom, la somme est la durée du lot', () => {
    const b = bilanDuLot([un({
      etapes: [{ nom: 'session', depuis: t('10:00:00') }, { nom: 'porte', depuis: t('10:40:20') }, { nom: 'session', depuis: t('10:55:40') }, { nom: 'revue', depuis: t('11:10:00') }, { nom: 'integration', depuis: t('11:20:00') }, { nom: 'fin', depuis: t('11:22:00') }],
      travail: [{ debut: t('10:00:00'), fin: t('11:22:00') }],
    })], [], { now, ferme: false })!;
    expect(minutes(b)).toEqual({ session: 55, porte: 15, revue: 10, integration: 2 });
    expect(b.minutes).toBe(82);
    ferme(b);
  });

  it('un run sans étape notée est « non classé », jamais deviné', () => {
    const b = bilanDuLot([un({})], [], { now, ferme: false })!;
    expect(minutes(b)).toEqual({ 'non-classe': 120 });
  });

  it('une étape au nom inconnu est « non classé »', () => {
    expect(minutes(bilanDuLot([un({ etapes: [{ nom: 'mystere', depuis: t('10:00:00') }, { nom: 'fin', depuis: t('11:00:00') }] })], [], { now, ferme: false }))).toEqual({ 'non-classe': 60 });
  });

  it('l\'attente entre deux tours porte l\'état noté avec la réponse ; sans réponse notée elle est non classée', () => {
    const etapes = [{ nom: 'session', depuis: t('10:00:00') }, { nom: 'fin', depuis: t('10:30:00') }, { nom: 'session', depuis: t('11:30:00') }, { nom: 'fin', depuis: t('12:00:00') }];
    const travail = [{ debut: t('10:00:00'), fin: t('10:30:00') }, { debut: t('11:30:00'), fin: t('12:00:00') }];
    expect(minutes(bilanDuLot([un({ etapes, travail, reponses: [{ date: t('11:29:59'), etat: 'attente' }] })], [], { now, ferme: false }))).toEqual({ session: 60, 'attente:attente': 60 });
    expect(minutes(bilanDuLot([un({ etapes, travail })], [], { now, ferme: false }))).toEqual({ session: 60, 'non-classe': 60 });
  });

  it('une étape dont le tour est mort sans noter sa fin, puis repris, est non classée', () => {
    const etapes = [{ nom: 'session', depuis: t('10:00:00') }, { nom: 'session', depuis: t('13:00:00') }, { nom: 'fin', depuis: t('13:30:00') }];
    expect(minutes(bilanDuLot([un({ etapes, travail: [{ debut: t('12:59:59'), fin: t('13:30:00') }] })], [], { now, ferme: false }))).toEqual({ 'non-classe': 180, session: 30 });
  });

  it('deux runs qui se recouvrent ne comptent pas deux fois la même minute', () => {
    const run = (id: string, de: string, a: string): RunLu => un({ id, debut: t(de), etapes: [{ nom: 'session', depuis: t(de) }, { nom: 'fin', depuis: t(a) }], travail: [{ debut: t(de), fin: t(a) }] });
    const b = bilanDuLot([run('a', '10:00:00', '11:00:00'), run('b', '10:30:00', '11:30:00')], [], { now, ferme: false })!;
    expect(minutes(b)).toEqual({ session: 90 });
  });

  it('l\'attente après un run rendu court jusqu\'à maintenant ; le lot clos au plan l\'arrête', () => {
    const r = un({ etat: 'porte-rouge', etapes: [{ nom: 'porte', depuis: t('10:00:00') }, { nom: 'fin', depuis: t('11:00:00') }] });
    expect(minutes(bilanDuLot([r], [], { now, ferme: false }))).toEqual({ porte: 60, 'attente:porte-rouge': 540 });
    expect(minutes(bilanDuLot([r], [], { now, ferme: true }))).toEqual({ porte: 60 });
    expect(minutes(bilanDuLot([{ ...r, clos: { date: t('12:00:00') } }], [], { now, ferme: false }))).toEqual({ porte: 60, 'attente:porte-rouge': 60 });
  });

  it('un run « en-cours » sans processus est mort à la dernière écriture de son état ; vivant, il travaille encore', () => {
    const r = un({ etat: 'en-cours', etapes: [{ nom: 'session', depuis: t('10:00:00') }] });
    expect(minutes(bilanDuLot([r], [], { now, ferme: false }))).toEqual({ session: 120, 'attente:mort': 480 });
    expect(minutes(bilanDuLot([{ ...r, vivant: true }], [], { now, ferme: false }))).toEqual({ session: 600 });
  });

  it('la livraison prend ses étapes, l\'attente entre l\'intégration et la livraison est dite', () => {
    const r = un({ etapes: [{ nom: 'session', depuis: t('10:00:00') }, { nom: 'fin', depuis: t('11:00:00') }] });
    const b = bilanDuLot([r], [{ etape: 'ci', debut: t('11:30:00'), fin: t('11:40:00') }, { etape: 'deploiement 1/2', debut: t('11:40:00'), fin: t('11:45:00') }], { now, ferme: true })!;
    expect(minutes(b)).toEqual({ session: 60, 'attente:integre': 30, ci: 10, deploiement: 5 });
    ferme(b);
  });

  it('un run daté après maintenant n\'est pas lu, aucun run : pas de bilan', () => {
    expect(bilanDuLot([un({ debut: '2027-01-01T00:00:00Z' })], [], { now, ferme: false })).toBeNull();
    expect(bilanDuLot([], [], { now, ferme: false })).toBeNull();
  });

  it('les minutes entières somment au total, quels que soient les restes', () => {
    expect(repartir(new Map([['a', 90_000], ['b', 90_000], ['c', 90_000]]))).toEqual({ minutes: 5, causes: [{ cause: 'a', minutes: 2 }, { cause: 'b', minutes: 2 }, { cause: 'c', minutes: 1 }] });
    expect(repartir(new Map([['a', 20_000], ['b', 20_000]])).causes.reduce((s, c) => s + c.minutes, 0)).toBe(1);
  });

  it('les 65 états réels du 11-12 : chaque bilan ferme, seul et par lot', () => {
    const lus = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'salle-11-12', 'etats.json'), 'utf8')) as { maintenant: string; etats: { etat: RunLu & { repo: string; lot?: string }; mtime: string; vivant?: boolean }[] };
    const parLot = new Map<string, RunLu[]>();
    for (const e of lus.etats) {
      const cle = `${e.etat.repo}:${e.etat.lot ?? e.etat.id}`;
      parLot.set(cle, [...(parLot.get(cle) ?? []), { ...e.etat, vivant: e.vivant === true, ecrit: Date.parse(e.mtime) }]);
    }
    expect(parLot.size).toBeGreaterThan(20);
    const maintenant = new Date(lus.maintenant);
    let bilans = 0;
    for (const runs of parLot.values()) {
      const b = bilanDuLot(runs, [], { now: maintenant, ferme: false });
      if (!b) continue;
      ferme(b); bilans++;
      for (const r of runs) expect(finDuRun(r, maintenant.getTime())).toBeGreaterThanOrEqual(Date.parse(r.debut));
    }
    expect(bilans).toBeGreaterThan(20);
  });
});
