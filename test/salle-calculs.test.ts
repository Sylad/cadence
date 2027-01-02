// L1382 (docs/salle.md, « Calculations ») : les calculs de la salle sur un journal de 30 jours et des runs passés de 14 jours. Chaque valeur attendue est
// calculée à la main, le calcul écrit à côté. Les lignes ont la forme de test/fixtures/salle-11-12/moteur.log (joué entier plus bas), les runs celle de
// test/fixtures/salle-11-12/etats.json ; projets, lots et machines inventés.
process.env.TZ = 'Europe/Paris';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { coutsDe, histoireDe, journeeDe, moyennesDe, runsDuJour, tempsDe } from '../src/salle/salle-calculs.js';
import { calculsDeLaSalle } from '../src/salle/salle-chiffres.js';
import { indexerLignes } from '../src/salle/salle-lignes.js';
import { lotsDeLaSalle } from '../src/salle/salle-lots.js';
import { fourneesDe, runsDesLots } from '../src/salle/salle-runs.js';
import { lireJournal } from '../src/salle/salle-sources.js';
import type { MachineSalle, PassageRun, PasseRun, RunSalle } from '../src/salle/salle-types.js';

const T = new Date('2026-12-30T18:00:00'), CONNUS = ['alpha', 'beta', 'gamma'], MACHINES = ['tour', 'portable'];
const iso = (h: string, jour = '2026-12-30') => new Date(h.length > 5 ? h : `${jour}T${h}:00`).toISOString();

/** Un run passé : « S09:00 P09:20 S09:30 » sont ses étapes (S : Session, P : Porte, R : Revue, I : Intégré), jusqu'à `fin`. */
function passe(lot: string, jour: string, etapes: string, fin: string, plus: Partial<PasseRun> = {}): PasseRun {
  const noms: Record<string, string> = { S: 'Session', P: 'Porte', R: 'Revue', I: 'Intégré' }, pas = etapes.split(' ').filter(Boolean);
  const passages = pas.map((x, i): PassageRun => ({ nom: noms[x[0]!]!, debut: iso(x.slice(1), jour), fin: pas[i + 1] ? iso(pas[i + 1]!.slice(1), jour) : iso(fin, jour) }));
  return { id: `${jour}-${lot}-${pas[0]}`, projet: 'alpha', lot, debut: passages[0]?.debut ?? iso('09:00', jour), fin: iso(fin, jour), etat: 'integre', passages, ...plus };
}
const vol = (lot: string, debut: string, plus: Partial<RunSalle> = {}): RunSalle => ({ id: `vol-${lot}`, projet: 'alpha', lot, demande: `Lot ${lot}`, machine: 'tour', statut: 'vol',
  raison: '', etape: 'Session', etapes: [], passages: [{ nom: 'Session', debut: iso(debut) }], debut: iso(debut), dernier: iso('17:59'), ...plus });
const machine = (runs: RunSalle[] = [], plus: Partial<MachineSalle> = {}): MachineSalle => ({ nom: 'tour', libelle: '', lire: 'ssh', lu: T.toISOString(), runs, ...plus });

/** Un journal (lignes « HH:MM … » du 30, ou datées), des passes et des runs de la machine tour. */
function monde(lignes: string[], passes: PasseRun[] = [], machines: MachineSalle[] = [machine()], maintenant = T) {
  const texte = lignes.map((l) => `${/^\d{4}-/.test(l) ? l : `2026-12-30 ${l}`}\n`).sort((a, b) => (a.slice(0, 16) < b.slice(0, 16) ? -1 : a.slice(0, 16) > b.slice(0, 16) ? 1 : 0)).join('');
  const evs = lireJournal(texte, { maintenant, source: 'moteur' }), journal = indexerLignes(evs, { connus: CONNUS, machines: MACHINES });
  const runs = runsDesLots({ journal, machines, passes: new Map([['tour', passes]]), horsLecture: (m) => !!m.erreur, projet: (r) => r.projet });
  const duJour = runsDuJour(runs, journal, maintenant);
  return { journal, runs, duJour, moyennes: () => moyennesDe(runs, journal, maintenant), temps: () => tempsDe(runs, journal, maintenant), couts: () => coutsDe(duJour, maintenant),
    histoire: (cle: string) => histoireDe(cle, runs, journal, maintenant),
    chiffres: () => calculsDeLaSalle({ lectures: [{ evs, tronque: false }], connus: CONNUS, machines: MACHINES, maintenant, fournees: fourneesDe(passes) }) };
}
/** « code 09:00-09:20 » : les morceaux d'une histoire, lisibles. */
const h = (x: string | undefined) => (x ? new Date(x).toTimeString().slice(0, 5) : '…');
const morceaux = (x: ReturnType<typeof histoireDe>) => x!.passages.map((p) => `${p.etape} ${h(p.debut)}-${h(p.fin)}${p.cout === undefined ? '' : ` ${p.cout} $`}${p.resultat ? ` ${p.resultat}` : ''}${p.defauts === undefined ? '' : ` ${p.defauts}`}`);

const J = '2026-12-20', lance = (lot: string, heure: string, jour = J) => `${jour} ${heure} LANCÉ tour alpha:${lot}`;
/** Cinq runs de Code, de deux portes ou d'une. Code : 26 + 30 + 20 + 24 + 40 = 140, moyenne 28. Tests : 18 + 10 + 12 + 14 + 16 = 70, moyenne 14. */
const CINQ = [
  passe('L1', J, 'S09:00 P09:20 S09:30 P09:36', '09:44'), // code 20, porte 10, code 6, porte 8 : Code 26, Tests 18 (l'exemple de la fiche)
  passe('L2', J, 'S10:00 P10:30', '10:40'), passe('L3', J, 'S11:00 P11:20', '11:32'), passe('L4', J, 'S12:00 P12:24', '12:38'),
  passe('L5', J, 'S13:00 R13:30 S13:35 P13:40 I13:52', '13:56'), // la Revue interne reste dans Code : 40 ; Porte 12 + Intégré 4 = 16
];
const LANCES = [lance('L1', '09:00'), lance('L2', '10:00'), lance('L3', '11:00'), lance('L4', '12:00'), lance('L5', '13:00')];

describe('critère 3 : la moyenne de chaque étape', () => {
  it('cinq runs, dont un à deux portes : une mesure par run et par étape', () => {
    expect(monde(LANCES, CINQ).moyennes()).toEqual({ code: { minutes: 28, mesures: 5 }, tests: { minutes: 14, mesures: 5 }, relecture: null, correction: null });
  });
  it('quatre runs : aucune étape n’a 5 mesures, rien n’est affirmé', () => {
    expect(monde(LANCES.slice(1), CINQ.slice(1)).moyennes()).toBeNull();
  });
  it('un run lancé sur un lot refusé va à Correction, ses tests à Tests ; les corrections sur place et les relectures, une mesure par passage', () => {
    const lignes = [...LANCES, `${J} 14:00 LANCÉ tour alpha:L6`, `${J} 14:20 RELECTURE alpha:L6 : sonnet, 1re passe`, `${J} 14:28 REVUE alpha:L6 (tour/L6 d4b45c23b) : non conforme → x.md`, lance('L6', '14:30'),
      // corrections sur place : 4, 6, 8 et 11 min ; relectures : 8 (L6), puis 10, 6, 7 et 9 min
      ...[['L1', 4, 10], ['L2', 6, 6], ['L3', 8, 7], ['L4', 11, 9]].flatMap(([lot, c, r]) => [`${J} 15:00 CORRECTION-SUR-PLACE alpha:${lot} : lancée`,
        `${J} 15:${String(c).padStart(2, '0')} CORRIGÉ-SUR-PLACE alpha:${lot} : prêt`, `${J} 15:20 RELECTURE alpha:${lot} : sonnet, 2e passe`,
        `${J} 15:${20 + Number(r)} REVUE alpha:${lot} (tour/${lot} 3a4e21f1b) : conforme → x.md`])];
    const m = monde(lignes, [...CINQ, passe('L6', J, 'S14:00 P14:10', '14:18', { id: 'un' }), passe('L6', J, 'S14:30 P14:51', '15:01', { id: 'deux' })]).moyennes()!;
    expect(m.code).toEqual({ minutes: 25, mesures: 6 }); // (140 + 10) / 6
    expect(m.tests).toEqual({ minutes: 88 / 7, mesures: 7 }); // 70 + 8 + 10 = 88
    expect(m.correction).toEqual({ minutes: 10, mesures: 5 }); // 21 + 4 + 6 + 8 + 11 = 50
    expect(m.relecture).toEqual({ minutes: 8, mesures: 5 }); // 8 + 10 + 6 + 7 + 9 = 40
  });
  // un sixième run de 100 min de Code : compté, la moyenne ne serait plus 28
  it.each<[string, string[], Partial<PasseRun>]>([
    ['a posé une question', ['15:30 QUESTION tour alpha:L9 : quel port ?', '15:35 RÉPONDU tour alpha:L9', '16:50 A_REVOIR tour alpha:L9 : x'], {}],
    ['fini raté', ['16:50 FINI tour alpha:L9 rc=echec'], {}],
    ['abandonné', ['16:50 RELANCE tour alpha:L9 : machine redémarrée'], {}],
    ['sans commit', ['16:50 VIDE tour alpha:L9 : aucun commit'], {}],
    ['arrêté', ['16:50 ARRÊTÉ tour alpha:L9 : par le lead'], {}],
    ['en échec selon son état, sans ligne de fin', [], { etat: 'echec' }],
    ['aux étapes non lues', ['16:50 A_REVOIR tour alpha:L9 : x'], { passages: [] }],
  ])('un run %s ne se mesure pas', (_, suite, plus) => {
    const m = monde([...LANCES, lance('L9', '15:00'), ...suite.map((l) => `${J} ${l}`)], [...CINQ, passe('L9', J, 'S15:00 P16:40', '16:50', plus)]).moyennes()!;
    expect([m.code, m.tests]).toEqual([{ minutes: 28, mesures: 5 }, { minutes: 14, mesures: 5 }]);
  });
  it('le même run, rendu comme les autres, se mesure : (140 + 100) / 6 = 40', () => {
    expect(monde([...LANCES, lance('L9', '15:00'), `${J} 16:50 A_REVOIR tour alpha:L9 : x`], [...CINQ, passe('L9', J, 'S15:00 P16:40', '16:50')]).moyennes()!.code).toEqual({ minutes: 40, mesures: 6 });
  });
  it('un run passé minuit, ou fini il y a plus de 14 × 24 h, ne se mesure pas ; à 14 × 24 h pile, si', () => {
    const minuit = passe('L7', J, 'S23:00', '23:30', { fin: iso('2026-12-21T00:30:00') });
    const a = (h: string) => monde([], [...CINQ.slice(1), passe('L8', '2026-12-16', `S17:00 P17:${h === '18:00' ? 40 : 39}`, h), minuit]).moyennes();
    expect(a('17:59')).toBeNull();
    expect(a('18:00')!.code).toEqual({ minutes: 30.8, mesures: 5 }); // (30 + 20 + 24 + 40 + 40) / 5
  });
  it('un run sans Porte a une mesure de Code, aucune de Tests : pas un zéro', () => {
    const m = monde([], [...CINQ, passe('L8', J, 'S16:00', '16:28')]).moyennes()!;
    expect([m.code!.mesures, m.code!.minutes, m.tests]).toEqual([6, 28, { minutes: 14, mesures: 5 }]);
  });
  it('une fournée compte une fois ; un run rendu par deux machines aussi', () => {
    const f = passe('L1', J, 'S09:00 P09:20 S09:30 P09:36', '09:44', { lots: ['L1', 'L21', 'L22'] }), journal = indexerLignes([], { connus: CONNUS, machines: MACHINES });
    const runs = runsDesLots({ journal, machines: [], passes: new Map([['tour', [f, ...CINQ.slice(1)]], ['portable', [f]]]), horsLecture: () => false, projet: (r) => r.projet });
    expect(moyennesDe(runs, journal, T)!.code).toEqual({ minutes: 28, mesures: 5 });
  });
  it('une relecture perdue puis refaite se mesure depuis la dernière', () => {
    const lignes = ['L1', 'L2', 'L3', 'L4', 'L5'].flatMap((l) => [`${J} 10:00 RELECTURE alpha:${l} : sonnet`, `${J} 10:30 REVUE-PERDUE alpha:${l} : relue`, `${J} 11:00 RELECTURE alpha:${l} : sonnet`,
      `${J} 11:06 REVUE alpha:${l} (tour/${l} 3a4e21f1b) : conforme → x.md`]);
    expect(monde(lignes).moyennes()!.relecture).toEqual({ minutes: 6, mesures: 5 });
  });
  it('lent : 2 × la moyenne exacte, avec 10 mesures', () => {
    // 10 runs de Code de 20 min : 40 min est lent, 39 ne l'est pas
    const passes = Array.from({ length: 10 }, (_, i) => passe(`M${i}`, J, 'S09:00 P09:20', '09:25')), signe = (debut: string) => {
      const m = machine([vol('L50', debut)]), x = monde([`${debut} LANCÉ tour alpha:L50`], passes, [m]);
      return lotsDeLaSalle({ machines: [m], journal: x.journal, maintenant: T, avecSources: true, complement: null, moyennes: x.moyennes(), plan: () => undefined } as Parameters<typeof lotsDeLaSalle>[0]).lots[0]!.signe;
    };
    expect([signe('17:20'), signe('17:21')]).toEqual(['lent', undefined]);
  });
});

/** Un lot du jour : lancé à `hh`:00 ; Code 20, Porte 5, attente 5, relecture 10, attente `reste`, intégré. */
const lotDuJour = (lot: string, hh: string, reste: number, projet = 'alpha', jour = '2026-12-30') => ({
  passe: passe(lot, jour, `S${hh}:00 P${hh}:20`, `${hh}:25`, { projet }),
  lignes: [`LANCÉ tour ${projet}:${lot}`, `A_REVOIR tour ${projet}:${lot} : 1 commit(s) gardés`, `RELECTURE ${projet}:${lot} : sonnet, 1re passe`,
    `REVUE ${projet}:${lot} (tour/${lot} d4b45c23b) : conforme → x.md`, `INTÉGRÉ-AUTO ${projet}:${lot} : clos (testé)`].map((l, i) => `${jour} ${hh}:${[0, 25, 30, 40, 40 + reste][i]!.toString().padStart(2, '0')} ${l}`) });
const depuis = (lots: ReturnType<typeof lotDuJour>[], lignes: string[] = []) => monde([...lots.flatMap((l) => l.lignes), ...lignes], lots.map((l) => l.passe)).temps();

describe('critère 3 : où passe le temps', () => {
  it('cinq lots du jour : le projet qui a pris le plus de temps, puis les autres ; les étapes font le total', () => {
    // alpha : 3 lots de 41, 41 et 42 min, 124 min ; beta et gamma : 50 et 45 min. Attente : 5 + 1, 5 + 1, 5 + 2, moyenne 6,33 → 6 ; total 41,33 → 41
    const t = depuis([lotDuJour('L1', '09', 1), lotDuJour('L2', '10', 1), lotDuJour('L3', '11', 2), lotDuJour('B1', '12', 10, 'beta'), lotDuJour('G1', '13', 5, 'gamma')]);
    expect(t).toEqual({ fenetre: 1, groupes: [{ nom: 'alpha', lots: 3, attente: 6, code: 20, tests: 5, relecture: 10, correction: 0 },
      // (50 + 45) / 2 = 47,5 → 48 ; attente (15 + 10) / 2 = 12,5 → 13 ; 13 + 20 + 5 + 10 = 48
      { nom: 'Autres', lots: 2, attente: 13, code: 20, tests: 5, relecture: 10, correction: 0 }] });
  });
  it('l’écart d’arrondi va à la plus grande étape', () => {
    // deux étapes à x,5 : attente 6,5 → 7 et tests 5,5 → 6, total 42 : la plus grande (Code) passe de 20 à 19
    const l = (lot: string, hh: string, plus: number) => ({ passe: passe(lot, '2026-12-30', `S${hh}:00 P${hh}:20`, `${hh}:${25 + plus}`),
      lignes: [`${hh}:00 LANCÉ tour alpha:${lot}`, `${hh}:32 RELECTURE alpha:${lot} : sonnet`, `${hh}:42 REVUE alpha:${lot} (tour/L1 d4b45c23b) : conforme`, `${hh}:42 INTÉGRÉ-AUTO alpha:${lot} : clos`].map((x) => `2026-12-30 ${x}`) });
    const g = depuis([l('L1', '09', 0), l('L2', '10', 1), l('L3', '11', 0), l('L4', '12', 1), l('L5', '13', 0), l('L6', '14', 1)]).groupes[0]!;
    expect(g).toEqual({ nom: 'alpha', lots: 6, attente: 7, code: 19, tests: 6, relecture: 10, correction: 0 });
    expect(g.attente + g.code + g.tests + g.relecture + g.correction).toBe(42);
  });
  it('quatre lots aujourd’hui et un il y a 13 jours : les 14 jours ; il y a 14 jours : rien', () => {
    const quatre = ['09', '10', '11', '12'].map((hh, i) => lotDuJour(`L${i}`, hh, 1));
    expect(depuis([...quatre, lotDuJour('L9', '09', 1, 'alpha', '2026-12-17')])).toMatchObject({ fenetre: 14, groupes: [{ nom: 'alpha', lots: 5 }] });
    expect(depuis([...quatre, lotDuJour('L9', '09', 1, 'alpha', '2026-12-16')])).toEqual({ fenetre: 14, groupes: [] });
  });
  it('un lot dont un run n’est pas lu n’y est pas : ses tests sont inconnus, pas nuls', () => {
    const lots = ['09', '10', '11', '12', '13'].map((hh, i) => lotDuJour(`L${i}`, hh, 1));
    expect(monde(lots.flatMap((l) => l.lignes), lots.slice(1).map((l) => l.passe)).temps()).toEqual({ fenetre: 14, groupes: [] });
  });
});

describe('critère 3 : les 30 jours, le record, le premier coup, la durée, les livraisons', () => {
  const lignes = [
    '2026-12-01 09:00 LANCÉ tour alpha:L1', '2026-12-01 10:00 INTÉGRÉ alpha:L1 : clos', '2026-12-01 10:00 INTÉGRÉ alpha:L2 : clos', '2026-12-01 10:00 INTÉGRÉ alpha:L3 : clos',
    '2026-12-28 09:00 LANCÉ tour alpha:L4', '2026-12-28 09:30 REVUE alpha:L4 (tour/L1 d4b45c23b) : non conforme', '2026-12-28 09:40 REVUE alpha:L5 (tour/L1 d4b45c23b) : conforme',
    '2026-12-29 08:00 LANCÉ tour alpha:L6', '2026-12-29 09:00 INTÉGRÉ alpha:L4 : clos', '2026-12-29 09:10 INTÉGRÉ alpha:L6 : clos', '2026-12-29 11:00 LIVRÉ alpha 3928a9ef5',
    '2026-12-30 09:00 REVUE alpha:L4 (tour/L1 d4b45c23b) : conforme', '2026-12-30 09:30 INTÉGRÉ alpha:L4 : clos', '2026-12-30 10:00 LIVRÉ alpha 1a2b3c4', '2026-12-30 11:00 LIVRÉ alpha 2b3c4d5', '2026-12-30 12:00 LIVRÉ beta'];
  const { chiffres, performance } = monde(lignes).chiffres(), jour = (j: string) => performance.jours.find((x) => x.jour === j);
  it('30 jours, du 1er au 30 ; un jour sans ligne n’est pas mesuré', () => {
    expect([performance.jours.length, performance.jours[0]!.jour, performance.jours.at(-1)!.jour]).toEqual([30, '2026-12-01', '2026-12-30']);
    expect(jour('2026-12-15')).toEqual({ jour: '2026-12-15', integres: null, premierCoup: null, duree: null });
  });
  it('un lot intégré deux fois compte le premier jour ; sa durée va de son premier LANCÉ à son premier INTÉGRÉ', () => {
    // le 29 : L4, 24 h = 1 440 min, et L6, 70 min ; médiane 755. Le 30 : L4 encore, pas compté
    expect([jour('2026-12-01'), jour('2026-12-29'), jour('2026-12-30')]).toMatchObject([{ integres: 3, duree: 60 }, { integres: 2, duree: 755 }, { integres: 0, duree: null }]);
  });
  it('du premier coup : le jour de la première REVUE ; un jour sans lot jugé est null', () => {
    expect([jour('2026-12-28')!.premierCoup, jour('2026-12-29')!.premierCoup, jour('2026-12-30')!.premierCoup]).toEqual([{ n: 1, sur: 2 }, null, null]);
  });
  it('record : le 1er, 29 jours avant ; une mise en ligne par ligne LIVRÉ, la dernière d’abord', () => {
    expect([performance.record, chiffres.integres.record]).toEqual([{ n: 3, jour: '2026-12-01' }, { n: 3, jour: '2026-12-01' }]);
    expect(chiffres.livraisons).toEqual({ n: 3, hier: 1, liste: [{ projet: 'beta', heure: iso('12:00') }, { projet: 'alpha', heure: iso('11:00'), sha: '2b3c4d5' }, { projet: 'alpha', heure: iso('10:00'), sha: '1a2b3c4' }] });
  });
  it('une fournée intégrée : chacun de ses lots, mais un seul du premier coup et une seule durée', () => {
    const f = passe('L1', '2026-12-30', 'S09:00 P09:30', '09:40', { lots: ['L1', 'L2', 'L3'] });
    const c = monde(['09:00 LANCÉ tour alpha:L1', '09:50 REVUE alpha:L1 (tour/L1 d4b45c23b) : conforme', '10:00 INTÉGRÉ alpha:L1 : clos'], [f]).chiffres().performance.jours.at(-1);
    expect(c).toEqual({ jour: '2026-12-30', integres: 3, premierCoup: { n: 1, sur: 1 }, duree: 60 });
  });
});

describe('critère 3 : les coûts du jour', () => {
  it('par étape, sur les runs finis aujourd’hui ; un run sans coût est dit ; la fournée compte ses lots', () => {
    const passes = [passe('L1', '2026-12-30', 'S09:00 P09:20', '09:30', { cout: 1.25 }), passe('L2', '2026-12-30', 'S10:00', '10:30', { cout: 2.1, lots: ['L2', 'L3'] }),
      passe('L4', '2026-12-30', 'S11:00', '11:30'), passe('L5', '2026-12-30', 'S12:00', '12:30', { cout: 0.4 }), passe('L6', J, 'S12:00', '12:30', { cout: 50 })];
    const c = monde(['08:00 REVUE alpha:L5 (tour/L1 d4b45c23b) : non conforme', '12:00 LANCÉ tour alpha:L5', '13:00 LANCÉ tour alpha:L7', '13:40 A_REVOIR tour alpha:L7 : x', '14:00 LANCÉ tour alpha:L8', '14:20 QUESTION tour alpha:L8 : quel port ?'],
      passes, [machine([vol('L10', '17:00', { cout: 9 })])]).couts();
    // code : 1,25 + 2,10 = 3,35 sur L1, L2 et L3 ; sans coût : L4 et L7 (non lu, fini) ; pas L8, qui attend une réponse, ni L10, en vol, ni L6, d'un autre jour
    expect(c).toEqual({ code: { total: 3.35, lots: 3, sans: 2 }, correction: { total: 0.4, lots: 1, sans: 0 } });
  });
  it('aucun run fini : aucune étape, pas un zéro', () => { expect(monde([]).couts()).toEqual({}); });
  it('les coûts bruts de six vrais runs (test/fixtures/run-etats-l795) : leur somme est arrondie une fois, pas à chaque run', () => {
    const d = new URL('./fixtures/run-etats-l795/', import.meta.url), bruts = readdirSync(d).filter((f) => f.startsWith('alpha-')).map((f) => (JSON.parse(readFileSync(new URL(f, d), 'utf8')) as { cout_usd?: number }).cout_usd)
      .filter((c) => c !== undefined);
    const passes = bruts.map((cout, i) => passe(`L${i}`, '2026-12-30', `S1${i}:00`, `1${i}:30`, { cout }));
    // 4,5147872 + 9,2307196 + 1,9325524 + 1,398171 + 2,6680098 + 1,5522262 = 21,2964662 ; arrondi à chaque run : 21,29
    expect(monde([], passes).couts()).toEqual({ code: { total: 21.3, lots: 6, sans: 0 } });
  });
});

describe('P15 : l’histoire d’un lot', () => {
  const lignes = ['09:00 LANCÉ tour alpha:L1', '09:40 A_REVOIR tour alpha:L1 : 2 commit(s) gardés', '09:45 RELECTURE alpha:L1 : sonnet, 1re passe', '09:55 REVUE alpha:L1 (tour/L1 d4b45c23b) : non conforme, 3 défauts → x.md',
    '10:00 LANCÉ tour alpha:L1', '10:30 A_REVOIR tour alpha:L1 : x', '10:31 RELECTURE alpha:L1 : sonnet, 2e passe', '10:41 REVUE alpha:L1 (tour/L1 3a4e21f1b) : conforme → x.md', '10:50 INTÉGRÉ-AUTO alpha:L1 : clos'];
  const passes = [passe('L1', '2026-12-30', 'S09:00 P09:25', '09:40', { cout: 1.5 }), passe('L1', '2026-12-30', 'S10:00 P10:20', '10:30', { cout: 0.5 })];
  it('du premier LANCÉ au premier INTÉGRÉ, sans trou de plus d’une minute qui ne soit dit', () => {
    const x = monde(lignes, passes).histoire('alpha:L1');
    expect(morceaux(x)).toEqual(['code 09:00-09:25 1.5 $', 'tests 09:25-09:40', 'attente 09:40-09:45', 'relecture 09:45-09:55 à corriger 3', 'attente 09:55-10:00',
      'correction 10:00-10:20 0.5 $', 'tests 10:20-10:30', 'relecture 10:31-10:41 conforme', 'attente 10:41-10:50']);
    expect(x!.total).toEqual({ duree: 110, cout: 2, auMoins: true }); // le coût des relectures n'est écrit nulle part
  });
  it('pas encore intégré : jusqu’à maintenant ; en vol, son coût est « au moins »', () => {
    const x = monde(['17:00 LANCÉ tour alpha:L1'], [], [machine([vol('L1', '17:00', { cout: 3 })])]).histoire('alpha:L1');
    expect([morceaux(x), x!.total]).toEqual([['code 17:00-… 3 $'], { duree: 60, cout: 3, auMoins: true }]);
  });
  it('une question : le run s’arrête, le lot attend ; répondue, l’attente est entre les deux', () => {
    const r = vol('L1', '16:00', { statut: 'attend', raison: 'question posée', posee: iso('16:30'), cout: 2, passages: [{ nom: 'Session', debut: iso('16:00') }] });
    expect(morceaux(monde(['16:00 LANCÉ tour alpha:L1', '16:30 QUESTION tour alpha:L1 : quel port ?'], [], [machine([r])]).histoire('alpha:L1'))).toEqual(['code 16:00-16:30 2 $', 'attente 16:30-…']);
    const p = passe('L1', '2026-12-30', 'S09:00', '10:00');
    expect(morceaux(monde(['09:00 LANCÉ tour alpha:L1', '09:20 QUESTION tour alpha:L1 : quel port ?', '09:50 RÉPONDU tour alpha:L1', '10:00 INTÉGRÉ alpha:L1 : clos'], [p]).histoire('alpha:L1')))
      .toEqual(['code 09:00-09:20', 'attente 09:20-09:50', 'code 09:50-10:00']);
  });
  it('un run non lu : ses lignes disent sa fin, son coût est inconnu ; un lot dont rien n’est lu : null', () => {
    const x = monde(['09:00 LANCÉ tour alpha:L1', '09:30 VIDE tour alpha:L1 : aucun commit', '10:00 LANCÉ tour alpha:L1', '10:20 A_REVOIR tour alpha:L1 : x', '10:30 INTÉGRÉ alpha:L1 : clos']);
    expect([morceaux(x.histoire('alpha:L1')), x.histoire('alpha:L1')!.total, x.histoire('alpha:L404')]).toEqual([['code 09:00-09:30', 'attente 09:30-10:00', 'code 10:00-10:20', 'attente 10:20-10:30'], { duree: 90, auMoins: true }, null]);
  });
});

describe('P16 : la journée des machines', () => {
  const barres = (lignes: string[], passes: PasseRun[], m: MachineSalle, travaux: unknown[] = []) => journeeDe(['tour'], monde(lignes, passes, [m]).duJour, { travaux } as unknown as Parameters<typeof journeeDe>[2])[0]!.barres
    .map((b) => [b.libelle, h(b.debut), b.fin === null ? null : h(b.fin), b.genre]);
  it('fini, en cours, sans fin connue, hors lot ; commencé hier : seulement s’il vit encore ou a fini aujourd’hui', () => {
    const m = machine([vol('L3', '17:00'), vol('L4', '2026-12-29T23:00:00')]);
    const hier = passe('L5', '2026-12-29', 'S23:30', '23:40', { fin: iso('00:20') });
    expect(barres(['09:00 LANCÉ tour alpha:L1', '12:00 LANCÉ tour alpha:L2', '2026-12-29 12:00 LANCÉ tour alpha:L6'], [passe('L1', '2026-12-30', 'S09:00', '09:30', { lots: ['L1', 'L8', 'L9'] }), hier], m,
      [{ nom: 'sauvegarde', detail: '', machine: 'tour', debut: iso('15:00'), colonne: 'tests', places: 1 }])).toEqual([
      ['L4', '23:00', null, 'cours'], ['L5', '23:30', '00:20', 'fini'], ['L1 + 2', '09:00', '09:30', 'fini'], ['L2', '12:00', null, 'inconnu'], ['sauvegarde', '15:00', null, 'horslot'], ['L3', '17:00', null, 'cours']]);
  });
  it('une machine qu’on ne lit plus : sa barre s’arrête à sa dernière lecture ; une ligne dit la fin du run : fini', () => {
    const m = machine([vol('L3', '12:00')], { erreur: 'ssh : délai dépassé', lu: iso('12:58') });
    expect(barres(['12:00 LANCÉ tour alpha:L3'], [], m)).toEqual([['L3', '12:00', '12:58', 'cours']]);
    expect(barres(['12:00 LANCÉ tour alpha:L3', '13:30 A_REVOIR tour alpha:L3 : x'], [], m)).toEqual([['L3', '12:00', '13:30', 'fini']]);
  });
});

describe('les runs d’un lot', () => {
  it('un LANCÉ et son run à 10 min au plus ; à 11, deux runs ; le même run ne sert qu’une fois', () => {
    const n = (debut: string) => monde(['09:00 LANCÉ tour alpha:L1'], [passe('L1', '2026-12-30', `S${debut}`, '09:40')]).runs.duLot('alpha:L1').length;
    expect([n('09:10'), n('09:11')]).toEqual([1, 2]);
    expect(monde(['09:00 LANCÉ tour alpha:L1', '09:05 LANCÉ tour alpha:L1'], [passe('L1', '2026-12-30', 'S09:05', '09:40')]).runs.duLot('alpha:L1').map((r) => !!r.etat)).toEqual([false, true]);
  });
  it('le vrai journal du 11-12 : les runs de admin-7, non lus, finis par leur ligne', () => {
    const maintenant = new Date('2026-12-11T09:11:30'), evs = lireJournal(readFileSync(new URL('./fixtures/salle-11-12/moteur.log', import.meta.url), 'utf8'), { maintenant, source: 'moteur' });
    const journal = indexerLignes(evs, { connus: ['atlas-web', 'cadence', 'status'], machines: ['tour', 'portable', 'ci-runner'] });
    const runs = runsDesLots({ journal, machines: [], passes: new Map(), horsLecture: () => false, projet: (r) => r.projet }), x = histoireDe('atlas-web:Q4/admin-7', runs, journal, maintenant)!;
    expect([x.total.duree, x.total.auMoins, x.passages.at(-1)!.fin]).toEqual([93, true, new Date('2026-12-11T09:04:00').toISOString()]); // 07:31 → 09:04
  });
});

describe('§ 3 : un lot porté sort de sa fournée', () => {
  const dernier = (x: ReturnType<typeof monde>) => x.chiffres().performance.jours.at(-1);
  const fournee = passe('L1', '2026-12-30', 'S09:00', '09:40', { lots: ['L1', 'L2', 'L3'] });
  const base = ['09:00 LANCÉ tour alpha:L1', '09:40 A_REVOIR tour alpha:L1 : x', '09:50 REVUE alpha:L1 (tour/L1 d4b45c23b) : conforme', '10:00 INTÉGRÉ alpha:L1 : clos'];
  it('resté dans la fournée : intégré avec elle', () => {
    const x = monde(base, [fournee]);
    expect([dernier(x), x.runs.porteurDe('alpha:L2')]).toEqual([{ jour: '2026-12-30', integres: 3, premierCoup: { n: 1, sur: 1 }, duree: 60 }, 'alpha:L1']);
  });
  it.each([['sa propre REVUE', '09:45 REVUE alpha:L2 (tour/L2 3a4e21f1b) : non conforme'], ['sa propre correction', '09:46 CORRECTION alpha:L2 : en file'], ['son propre lancement', '09:46 LANCÉ tour alpha:L2']])(
    '%s, postérieure au lancement : il n’est ni intégré ni porté avec elle', (_, ligne) => {
      const x = monde([...base, ligne], [fournee]);
      expect([dernier(x)!.integres, x.runs.porteurDe('alpha:L2'), x.runs.porteurDe('alpha:L3')]).toEqual([2, undefined, 'alpha:L1']);
    });
  it('une ligne d’avant la fournée, ou qui ne dit rien du lot, ne l’en sort pas', () => {
    expect(dernier(monde([...base, '08:30 REVUE alpha:L2 (tour/L2 3a4e21f1b) : non conforme', '09:30 NOTE alpha:L3 : vue'], [fournee]))!.integres).toBe(3);
  });
  it('sa propre REVUE le juge à part, et son histoire montre la fournée puis ses lignes', () => {
    const x = monde([...base, '09:45 REVUE alpha:L2 (tour/L2 3a4e21f1b) : non conforme', '11:00 LANCÉ tour alpha:L2'], [fournee, passe('L2', '2026-12-30', 'S11:00', '11:30')]);
    expect(dernier(x)!.premierCoup).toEqual({ n: 1, sur: 2 });
    expect(morceaux(x.histoire('alpha:L2'))).toEqual(['code 09:00-09:40', 'attente 09:40-11:00', 'correction 11:00-11:30', 'attente 11:30-…']);
  });
  it('fournée ratée, puis le porteur relancé seul : son intégration ne vaut que pour lui', () => {
    const x = monde(['09:00 LANCÉ tour alpha:L1', '09:30 FINI tour alpha:L1 rc=echec', '10:00 LANCÉ tour alpha:L1', '10:30 A_REVOIR tour alpha:L1 : x', '10:50 INTÉGRÉ alpha:L1 : clos'],
      [passe('L1', '2026-12-30', 'S09:00', '09:30', { etat: 'echec', lots: ['L1', 'L2', 'L3'] }), passe('L1', '2026-12-30', 'S10:00', '10:30')]);
    expect([dernier(x)!.integres, x.runs.porteurDe('alpha:L2')]).toEqual([1, undefined]);
  });
  it('le LANCÉ de la fournée elle-même, écrit jusqu’à 10 min après son départ, n’est pas une relance ; à 11 min, si', () => {
    const n = (min: string) => dernier(monde([`09:${min} LANCÉ tour alpha:L1`, '10:00 INTÉGRÉ alpha:L1 : clos'], [fournee]))!.integres;
    expect([n('10'), n('11')]).toEqual([3, 1]);
  });
});

describe('une relecture ou une correction sur place finit toujours', () => {
  const debut = ['09:00 LANCÉ tour alpha:L1', '09:30 A_REVOIR tour alpha:L1 : x'], p = [passe('L1', '2026-12-30', 'S09:00', '09:30')];
  const lot = (...lignes: string[]) => morceaux(monde([...debut, ...lignes], p).histoire('alpha:L1')).slice(1);
  /** La même suite de lignes sur cinq lots : ce qui s'en mesure. */
  const mesures = (...lignes: string[]) => monde(['L1', 'L2', 'L3', 'L4', 'L5'].flatMap((l) => [...debut, ...lignes].map((x) => x.replaceAll('alpha:L1', `alpha:${l}`)))).moyennes();
  const preuve = ['09:35 RELECTURE alpha:L1 : sonnet', '09:45 CODEX-PROUVÉ alpha:L1 : 1 défaut'];
  it('une preuve de Codex sans REVUE finit la relecture, qui ne se mesure pas', () => {
    const suite = [...preuve, '09:46 CORRECTION-SUR-PLACE alpha:L1 : lancée', '10:00 CORRIGÉ-SUR-PLACE alpha:L1 : prêt'];
    expect(lot(...suite)).toEqual(['attente 09:30-09:35', 'relecture 09:35-09:45', 'correction 09:46-10:00', 'attente 10:00-…']);
    expect(mesures(...suite)).toMatchObject({ relecture: null, correction: { minutes: 14, mesures: 5 } });
  });
  it('une preuve de Codex, puis la REVUE : la relecture va jusqu’à la REVUE et se mesure', () => {
    const suite = [...preuve, '09:55 REVUE alpha:L1 (tour/L1 d4b45c23b) : conforme'];
    expect(lot(...suite)).toEqual(['attente 09:30-09:35', 'relecture 09:35-09:55 conforme', 'attente 09:55-…']);
    expect(mesures(...suite)!.relecture).toEqual({ minutes: 20, mesures: 5 });
  });
  it.each(['REVUE-ÉCHEC alpha:L1 : délai dépassé', 'REVUE-VIDE alpha:L1 : rien d’écrit', 'REVUE-PERDUE alpha:L1 : relue'])('%s interrompt la relecture, sans mesure', (ligne) => {
    const suite = ['09:35 RELECTURE alpha:L1 : sonnet', `09:50 ${ligne}`];
    expect(lot(...suite)).toEqual(['attente 09:30-09:35', 'relecture 09:35-09:50', 'attente 09:50-…']);
    expect(mesures(...suite)).toBeNull();
  });
  it.each(['CORRECTION-SUR-PLACE-ÉCHEC alpha:L1 : rien de commité', 'CORRECTION alpha:L1 : en file'])('%s interrompt la correction, sans mesure', (ligne) => {
    const suite = ['09:40 CORRECTION-SUR-PLACE alpha:L1 : lancée', `09:50 ${ligne}`];
    expect(lot(...suite)).toEqual(['attente 09:30-09:40', 'correction 09:40-09:50', 'attente 09:50-…']);
    expect(mesures(...suite)).toBeNull();
  });
  it('en cours : ouverte, et une seule à la fois', () => {
    expect(lot('09:35 RELECTURE alpha:L1 : sonnet')).toEqual(['attente 09:30-09:35', 'relecture 09:35-…']);
    expect(lot(...preuve, '09:46 CORRECTION-SUR-PLACE alpha:L1 : lancée')).toEqual(['attente 09:30-09:35', 'relecture 09:35-09:45', 'correction 09:46-…']);
  });
  it('une correction reprise se mesure depuis son début, comme le dit le moteur (le vrai journal du 30-12 : « 39 min »)', () => {
    const suite = ['17:06 CORRECTION-SUR-PLACE alpha:L1 : lancée, 4 défaut(s), refus n° 1', '17:36 CORRECTION-SUR-PLACE alpha:L1 : délai de 30m dépassé, jugée sur ses commits',
      '17:37 CORRECTION-SUR-PLACE alpha:L1 : reprise qualité, 2 ligne(s)', '17:45 CORRIGÉ-SUR-PLACE alpha:L1 : 4 défaut(s), 39 min'];
    expect(lot(...suite)).toEqual(['attente 09:30-17:06', 'correction 17:06-17:45', 'attente 17:45-…']);
    expect(mesures(...suite)!.correction).toEqual({ minutes: 39, mesures: 5 });
  });
});

describe('des états mal datés ou à départager', () => {
  it('une heure de début vide ou impossible : ce run est ignoré, les autres se mesurent, rien ne lève', () => {
    for (const debut of ['', 'x']) {
      const x = monde([], [...CINQ, passe('L9', J, 'S15:00', '15:30', { debut })], [machine([vol('L10', '17:00', { debut })])]);
      expect([x.moyennes()!.code, x.histoire('alpha:L9'), x.histoire('alpha:L10')]).toEqual([{ minutes: 28, mesures: 5 }, null, null]);
    }
  });
  it('deux runs à portée d’un LANCÉ : celui de sa machine, même plus loin', () => {
    const journal = monde(['09:00 LANCÉ tour alpha:L1', '09:00 NOTE alpha:L1 : vue']).journal;
    const runs = runsDesLots({ journal, machines: [], horsLecture: () => false, projet: (r) => r.projet,
      passes: new Map([['portable', [passe('L1', '2026-12-30', 'S09:01', '09:30', { id: 'loin' })]], ['tour', [passe('L1', '2026-12-30', 'S09:05', '09:40', { id: 'ici' })]]]) });
    expect(runs.duLot('alpha:L1').map((r) => [r.etat?.id, r.lignes.length])).toEqual([['ici', 1], ['loin', 0]]);
  });
  describe('deux copies d’un même run sur deux machines (cas vécu de L1297) : la plus avancée reste', () => {
    const copie = (etat: string, fin: string, cout: number) => passe('L1', '2026-12-30', 'S09:00 P09:30', fin, { id: 'r1', etat, cout });
    const lu = (machines: MachineSalle[], passes: [string, PasseRun[]][]) => {
      const journal = indexerLignes([], { connus: CONNUS, machines: MACHINES }), r = runsDesLots({ journal, machines, passes: new Map(passes), horsLecture: () => false, projet: (x) => x.projet }).duLot('alpha:L1');
      return r.map((x) => [x.etat!.cout, x.etat!.vivant, x.etat!.fin === undefined ? null : h(iso(new Date(x.etat!.fin).toISOString()))]);
    };
    const avancee = copie('integre', '11:00', 5), vue = (plus: Partial<RunSalle>) => [machine([vol('L1', '09:00', { id: 'r1', cout: 2, ...plus })])];
    it('close sur sa question ici, intégrée là : l’intégrée, dans les deux ordres', () => {
      const deux: [string, PasseRun[]][] = [['tour', [copie('attente', '09:40', 2)]], ['portable', [avancee]]];
      expect([lu([], deux), lu([], [...deux].reverse())]).toEqual([[[5, false, '11:00']], [[5, false, '11:00']]]);
    });
    it.each<[string, Partial<RunSalle>]>([['en question', { statut: 'attend', posee: iso('09:40') }], ['répondue puis tuée, encore dite en vol', { dernier: iso('10:00') }]])('%s dans la vue, intégrée là : l’intégrée', (_, plus) => {
      expect(lu(vue(plus), [['portable', [avancee]]])).toEqual([[5, false, '11:00']]);
    });
    it('répondue ici et en vol, close là sur la question : celle en vol, sans fin', () => {
      expect(lu(vue({ dernier: iso('17:59') }), [['portable', [copie('attente', '09:40', 1)]]])).toEqual([[2, true, null]]);
    });
    it('bloquée ici, sa passe lue sur les deux machines : elle garde sa place, et sa fin', () => {
      const p = copie('porte-rouge', '10:00', 2);
      expect(lu(vue({ statut: 'bloque', posee: iso('09:50') }), [['portable', [p]], ['tour', [p]]])).toEqual([[2, true, '10:00']]);
    });
  });
  it('une source illisible : un jour à 0 intégré n’est pas mesuré ; sinon, c’est un vrai 0', () => {
    const evs = lireJournal('2026-12-30 09:00 LANCÉ tour alpha:L1\n', { maintenant: T, source: 'moteur' });
    const n = (illisibles: number) => calculsDeLaSalle({ lectures: [{ evs, tronque: false }], connus: CONNUS, maintenant: T, illisibles }).performance.jours.at(-1)!.integres;
    expect([n(0), n(1)]).toEqual([0, null]);
  });
});
