// L1382 (critère 18, docs/salle.md, « Reliability and cost ») : ce que le serveur fait avancer ligne par ligne est ce qu'il aurait compté de zéro. Les
// lignes sont celles du vrai journal du 11-12, test/fixtures/salle-11-12/moteur.log, rendues au serveur morceau par morceau.
process.env.TZ = 'Europe/Paris';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { calculsDeLaSalle, suiviDesChiffres } from '../src/salle/salle-chiffres.js';
import { ajoutDe, parAjout, parPas, prolonger, recentesDe } from '../src/salle/salle-evenements.js';
import { indexerLignes, suiviDuJournal } from '../src/salle/salle-lignes.js';
import { rangerLignes, suiviDesRangees } from '../src/salle/salle-rangees.js';
import { lireJournal } from '../src/salle/salle-sources.js';
import type { Evenement } from '../src/salle/salle-types.js';

const NOMS = { connus: ['atlas-web', 'cadence', 'status'], machines: ['tour', 'portable', 'ci-runner'] }, MIN = 60_000;
const FIN = new Date('2026-12-11T09:11:30'), TOUT = lireJournal(readFileSync(new URL('./fixtures/salle-11-12/moteur.log', import.meta.url), 'utf8'), { maintenant: FIN, source: 'moteur' });
const ligne = (heure: string, type = 'lancé', lot = 'cadence:L1', plus: Partial<Evenement> = {}): Evenement => ({ heure: new Date(heure).toISOString(), type, machine: 'tour', lot, texte: '', ...plus });
/** Le journal du 11-12 tel qu'il a grandi : `n` lectures, chacune prolongeant la précédente. */
function lectures(n: number): Evenement[][] {
  const pas = Math.ceil(TOUT.length / n), l = [TOUT.slice(0, pas)];
  for (let i = pas; i < TOUT.length; i += pas) l.push(prolonger(l.at(-1)!, TOUT.slice(i, i + pas)));
  return l;
}

describe('un journal qui grandit', () => {
  it('le jeu a de quoi compter', () => { expect([TOUT.length > 30, lectures(12).length]).toEqual([true, 10]); });
  it('les lignes rangées, l’index des lots et les chiffres sont, à chaque pas, ceux d’un calcul de zéro', () => {
    const ranger = suiviDesRangees(), journal = suiviDuJournal(), chiffres = suiviDesChiffres();
    for (const [i, evs] of lectures(12).entries()) {
      const o = { lectures: [{ evs, tronque: false }], ...NOMS, maintenant: new Date(FIN.getTime() + i * 20_000) };
      expect(ranger([evs], NOMS)).toEqual(rangerLignes(evs, NOMS));
      const suivi = journal([evs], NOMS), neuf = indexerLignes(evs, NOMS);
      expect(new Map([...suivi.lots].sort())).toEqual(new Map([...neuf.lots].sort()));
      expect(suivi.bloquees).toEqual(neuf.bloquees);
      expect(chiffres(o)).toEqual(calculsDeLaSalle(o));
    }
  });
  it('l’heure qui passe, sans ligne neuve, à la minute, à l’heure et au jour : ceux d’un calcul de zéro', () => {
    const chiffres = suiviDesChiffres(), lues = [{ evs: TOUT, tronque: false }];
    for (const min of [0, 1, 49, 600, 900, 1439, 1441, 2900]) {
      const o = { lectures: lues, ...NOMS, maintenant: new Date(FIN.getTime() + min * MIN) };
      expect(chiffres(o)).toEqual(calculsDeLaSalle(o));
    }
  });
  it('seuls les lots que nomment les lignes neuves sont relus', () => {
    const a = [ligne('2026-12-11T08:00'), ligne('2026-12-11T08:01', 'lancé', 'cadence:L2')], b = prolonger(a, [ligne('2026-12-11T08:30', 'a_revoir')]), journal = suiviDuJournal(), un = journal([a], NOMS), deux = journal([b], NOMS);
    expect([deux.lots.get('cadence:L2') === un.lots.get('cadence:L2'), deux.lots.get('cadence:L1')!.lignes.length, un.lots.get('cadence:L1')!.lignes.length]).toEqual([true, 2, 1]);
  });
  it('une ligne neuve plus vieille que la dernière prend sa place ; une ligne déjà vue, sa panne ou son heure seule n’ajoutent rien', () => {
    const a = [ligne('2026-12-11T08:00'), ligne('2026-12-11T08:10')], ranger = suiviDesRangees(), un = ranger([a], NOMS);
    const b = prolonger(a, [a[0]!, ligne('2026-12-11T08:11', 'source', '', { panne: true }), ligne('2026-12-11T08:12', 'fini', 'cadence:L1', { heureSeule: true })]);
    expect(ranger([b], NOMS)).toBe(un);
    const heures = ranger([prolonger(b, [ligne('2026-12-11T08:05')])], NOMS).map((l) => l.e.heure.slice(14, 16));
    expect(heures).toEqual(['00', '05', '10']);
  });
  it('un nom de projet de plus, une lecture remplacée ou retirée : tout est repris', () => {
    const a = [ligne('2026-12-11T08:00', 'lancé', 'wt:L1')], b = [ligne('2026-12-11T08:10')], ranger = suiviDesRangees();
    const lots = (l: Evenement[][], worktrees?: Map<string, string>) => ranger(l, { ...NOMS, worktrees }).map((x) => x.e.lot);
    expect([lots([a, b]), lots([a, b], new Map([['wt', 'cadence']])), lots([b]), lots([a])]).toEqual([['wt:L1', 'cadence:L1'], ['cadence:L1', 'cadence:L1'], ['cadence:L1'], ['wt:L1']]);
  });
});

describe('les totaux qui avancent', () => {
  const a = [ligne('2026-12-11T08:00')], lire = () => { const vus: number[] = []; return { vus, total: parPas(() => ({ n: 0 }), (t, e: Evenement) => { vus.push(instant(e)); t.n++; }) }; }, instant = (e: Evenement) => new Date(e.heure).getMinutes();
  it('reprennent aux lignes neuves ; un tableau sans lien repart de zéro', () => {
    const { vus, total } = lire(), b = prolonger(a, [ligne('2026-12-11T08:07')]);
    expect([total(a).n, total(b).n, total(b).n, total([...b]).n]).toEqual([1, 2, 2, 2]);
    expect(vus).toEqual([0, 7, 0, 7]);
  });
  it('un pas sauté, ou deux suites du même tableau : chaque total est juste', () => {
    const { total } = lire(), b = prolonger(a, [ligne('2026-12-11T08:07')]), c = prolonger(b, [ligne('2026-12-11T08:08')]), d = prolonger(a, [ligne('2026-12-11T08:09')]);
    expect([total(a).n, total(c).n, total(d).n, total(a).n]).toEqual([1, 3, 2, 1]);
  });
  it('un seul pas est retenu ; une valeur nulle se garde aussi', () => {
    const b = prolonger(a, [ligne('2026-12-11T08:07')]), c = prolonger(b, [ligne('2026-12-11T08:08')]);
    expect([ajoutDe(b), ajoutDe(c)!.avant === b]).toEqual([undefined, true]);
    let fois = 0;
    const rien = parAjout<null>(() => { fois++; return null; }, () => null);
    expect([rien(b), rien(c), rien(c), fois]).toEqual([null, null, null, 1]);
  });
  it('les lignes récentes : une sort quand son heure passe, une neuve entre, l’horloge qui recule rend la première', () => {
    const t = (h: string) => new Date(`2026-12-11T${h}`), recentes = recentesDe(10 * MIN, (e) => e.type === 'lancé'), b = prolonger(a, [ligne('2026-12-11T08:07'), ligne('2026-12-11T08:08', 'fini')]);
    const minutes = (evs: Evenement[], h: string) => recentes(evs, t(h)).map(instant);
    expect([minutes(a, '08:10'), minutes(b, '08:10'), minutes(b, '08:11'), minutes(b, '08:10')]).toEqual([[0], [0, 7], [7], [0, 7]]);
  });
});
