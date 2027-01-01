// L1347 (docs/salle.md, « Places ») : où est chaque lot. Critères 1, 2 et 4 de la fiche de la salle. Les lignes ont la forme de celles d'un vrai journal
// de moteur, test/fixtures/salle-11-12/moteur.log (joué entier plus bas) ; les types que ce journal n'a pas ont la même forme, avec le sens que leur
// donne docs/salle.md (« Line types »). Projets inventés : alpha, beta.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { indexerLignes } from '../src/salle/salle-lignes.js';
import { lotsDeLaSalle, placeDuLot, type DonneesDuLot, type EntreesLots } from '../src/salle/salle-lots.js';
import { lireJournal } from '../src/salle/salle-sources.js';
import type { MachineSalle, Moyennes, PlaceLot, RunSalle } from '../src/salle/salle-types.js';

process.env.TZ = 'Europe/Paris';
const T = new Date('2026-12-30T18:00:00');
const H = 3600_000;
const clair = (s: string | undefined) => s?.replace(/\u00a0/g, ' ');
const iso = (h: string) => new Date(h.length > 5 ? h : `2026-12-30T${h}:00`).toISOString();
/** L'instant « il y a `ms` », écrit comme le moteur l'écrit : à la minute. */
const ilYA = (ms: number) => { const d = new Date(T.getTime() - ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.toTimeString().slice(0, 5)}`; };
const CONNUS = ['alpha', 'beta'], MACHINES = ['tour', 'portable'];
const journalDe = (...lignes: string[]) => indexerLignes(
  lireJournal(lignes.map((l) => `${/^\d{4}-/.test(l) ? l : `2026-12-30 ${l}`}\n`).join(''), { maintenant: T, source: 'moteur' }), { connus: CONNUS, machines: MACHINES });

const SESSION = { etape: 'Session', passages: [{ nom: 'Session', debut: iso('17:00') }] };
const PORTE = { etape: 'Porte', passages: [{ nom: 'Session', debut: iso('17:00') }, { nom: 'Porte', debut: iso('17:40') }] };
const REVUE = { etape: 'Revue', passages: [{ nom: 'Session', debut: iso('17:00') }, { nom: 'Revue', debut: iso('17:45') }] };
const run = (plus: Partial<RunSalle> = {}): RunSalle => ({ id: 'r1', projet: 'alpha', lot: 'L1', demande: 'Lot L1', machine: 'tour', statut: 'vol', raison: '',
  etapes: [], debut: iso('17:00'), dernier: iso('17:59'), ...SESSION, ...plus });
const QUESTION = { statut: 'attend', raison: 'question posée', posee: iso('17:30') } as const;
const BLOQUE = { statut: 'bloque', raison: 'porte rouge, corrections épuisées', fin: iso('17:30') } as const;
const machine = (runs: RunSalle[] = [], plus: Partial<MachineSalle> = {}): MachineSalle => ({ nom: 'tour', libelle: '', lire: 'ssh', lu: T.toISOString(), runs, ...plus });
const MUETTE = { erreur: 'ssh : délai dépassé', lu: iso('17:20'), erreurDepuis: iso('17:20') };

/** La place du lot alpha:L1 seul, d'après son run et ses lignes. */
function place(o: { run?: RunSalle; machine?: Partial<MachineSalle>; lignes?: string[]; file?: boolean; statut?: string; auPlan?: boolean; cle?: string;
  moyennes?: Moyennes | null; sansSource?: boolean }) {
  const cle = o.cle ?? 'alpha:L1', journal = journalDe(...(o.lignes ?? [])).lots.get(cle);
  const d: DonneesDuLot = { cle, maintenant: T, avecSources: !o.sansSource, dansLaFile: !!o.file, auPlan: o.auPlan ?? o.statut !== undefined, moyennes: o.moyennes ?? null,
    ...(o.run ? { run: o.run, machine: machine([o.run], o.machine) } : {}), ...(journal ? { journal } : {}), ...(o.statut ? { statutPlan: o.statut } : {}) };
  return placeDuLot(d);
}
const regle = (o: Parameters<typeof place>[0]) => place(o)?.regle ?? null;

const LANCE = '09:00 LANCÉ tour alpha:L1', CONFORME = '17:10 REVUE alpha:L1 (tour/L1 d4b45c23b) : conforme → revues/alpha-L1.md';
const REFUS = '16:30 REVUE alpha:L1 (tour/L1 3a4e21f1b) : non conforme → revues/alpha-L1.md';
const INDECIS = '17:12 REVUE alpha:L1 (tour/L1 3a4e21f1b) : indécis → revues/alpha-L1.md';

describe('critère 1 : chaque règle seule vraie', () => {
  it.each<[string, Parameters<typeof place>[0], string, boolean]>([
    ['1', { run: run() }, 'code', true],
    ['2', { run: run(), lignes: [REFUS] }, 'correction', true],
    ['3', { run: run(PORTE) }, 'tests', true],
    ['4', { run: run(REVUE) }, 'relecture', true],
    ['5', { lignes: ['12:00 INTÉGRÉ-AUTO alpha:L1 : alpha:L1 : conforme, sur main, clos (testé)'] }, 'integres', false],
    ['6', { lignes: ['17:40 RELECTURE alpha:L1 : sonnet, 2e passe'] }, 'relecture', true],
    ['7a', { lignes: [CONFORME, '17:20 INTÉGRÉ-ÉCHEC alpha:L1 : conflit'] }, 'entree', false],
    ['7b', { lignes: [CONFORME] }, 'entree', false],
    ['8a', { lignes: ['17:20 CORRECTION-SUR-PLACE alpha:L1 : lancée'] }, 'correction', true],
    ['8b', { lignes: ['17:20 CORRECTION-AUTO alpha:L1 : en tête du moteur (non conforme n° 2)'] }, 'correction', false],
    ['9a', { lignes: ['17:20 REVUE-ÉCHEC alpha:L1 : worktree impossible sur main'] }, 'relecture', false],
    ['9b', { lignes: ['17:20 A_REVOIR tour alpha:L1 : 3 commit(s) gardés sur la branche tour/L1'] }, 'relecture', false],
    ['9c', { lignes: ['17:20 QUESTION tour alpha:L1 : décision du lead avant la revue (branche tour/L1) : quel port ?'] }, 'relecture', false],
    ['10', { file: true }, 'afaire', false],
  ])('règle %s', (r, o, colonne, actif) => { expect(place(o)).toMatchObject({ regle: r, colonne, actif }); });

  it('aucune règle : aucune colonne', () => { expect(place({})).toBeNull(); expect(place({ lignes: [LANCE] })).toBeNull(); });

  it.each([['lancée', '8a'], ['conflit seul, avant relecture', '8a'], ['reprise après coupure', '8a'], ['en attente d’une place', '8b'], ['relancée', '8b']])(
    'CORRECTION-SUR-PLACE « %s » → %s', (texte, r) => { expect(regle({ lignes: [`17:20 CORRECTION-SUR-PLACE alpha:L1 : ${texte}`] })).toBe(r); });

  it.each([['REVUE-VIDE', '9a'], ['RE-REVUE', '9b'], ['REVUE-PERDUE', '9b'], ['RÉPONDU', '9b'], ['CORRIGÉ-SUR-PLACE', '9b'], ['FINI', '9b'],
    ['CODEX-PROUVÉ', '8b'], ['CORRECTION-SUR-PLACE-ÉCHEC', '8b']])('%s → %s', (type, r) => { expect(regle({ lignes: [`17:20 ${type} alpha:L1 : x`] })).toBe(r); });

  it.each(['SUITE', 'LEÇONS', 'VOISINS', 'RELANCE', 'VIDE', 'ARRÊT', 'REFUS', 'LIVRÉ', 'NOUVEAU-MOT'])('%s ne place ni ne déplace rien', (type) => {
    expect(regle({ lignes: [`17:20 ${type} alpha:L1 : x`] })).toBeNull();
    expect(regle({ lignes: [CONFORME, `17:20 ${type} alpha:L1 : x`] })).toBe('7b');
  });
});

describe('critère 1 : l’ordre des règles, chaque paire possible', () => {
  const fini = '17:20 FINI tour alpha:L1 fini rc=integre → branche tour/L1', integre = '17:30 INTÉGRÉ alpha:L1 : sur main', relit = '17:40 RELECTURE alpha:L1 : sonnet';
  const lignes: Record<string, string[]> = {
    5: [integre], 6: [relit], '7a': [CONFORME, '17:20 SUITE-ÉCHEC alpha:L1 : x'], '7b': [CONFORME], '8a': ['17:20 CORRECTION-SUR-PLACE alpha:L1 : lancée'],
    '8b': [REFUS], '9a': [INDECIS], '9b': [fini], '9c': ['17:20 QUESTION tour alpha:L1 : x'],
  };
  // un run en vol sur une machine lue garde sa place, quoi que dise le journal
  for (const [r, etape] of [['1', SESSION], ['3', PORTE], ['4', REVUE]] as const) {
    it.each(Object.keys(lignes))(`${r} avant %s`, (autre) => {
      const refuse = r === '1' && (autre === '8a' || autre === '8b'); // refusé à son lancement : 2
      expect(regle({ run: run({ ...etape, debut: iso('17:50') }), lignes: lignes[autre]! })).toBe(refuse ? '2' : r);
    });
    it(`${r} avant 10`, () => { expect(regle({ run: run(etape), file: true })).toBe(r); });
  }
  it.each(Object.keys(lignes))('%s avant 10', (r) => { expect(regle({ lignes: lignes[r]!, file: true })).toBe(r); });
  it('2 avant 10 ; 2 avant 6', () => {
    expect(regle({ run: run(), lignes: [REFUS], file: true })).toBe('2');
    expect(regle({ run: run(), lignes: [REFUS, relit] })).toBe('2');
  });
  it('parmi 5 à 9, la dernière ligne décide ; à la même minute, l’ordre d’écriture', () => {
    expect(regle({ lignes: [CONFORME, '17:10 CORRECTION alpha:L1 : conflit au report'] })).toBe('8b');
    expect(regle({ lignes: ['17:10 CORRECTION alpha:L1 : conflit au report', CONFORME] })).toBe('7b');
    expect(regle({ lignes: [integre, relit] })).toBe('6'); // RELECTURE rouvre un lot intégré
  });
});

describe('critère 1 : cas nommés', () => {
  it('verdict indécis : seul, 9a ; après un conforme, il ne l’efface pas (une entrée ratée le reste) ; après un refus, le lot reste refusé', () => {
    expect(regle({ lignes: [INDECIS] })).toBe('9a');
    expect(regle({ lignes: [CONFORME, INDECIS] })).toBe('9a');
    expect(regle({ lignes: [CONFORME, INDECIS, '17:20 INTÉGRÉ-ÉCHEC alpha:L1 : x'] })).toBe('7a');
    expect(regle({ run: run({ debut: iso('17:50') }), lignes: [REFUS, INDECIS] })).toBe('2');
    expect(regle({ run: run({ debut: iso('17:50') }), lignes: [INDECIS] })).toBe('1');
  });

  it('machine muette puis REVUE indécise → 9a ; la même ligne avant la dernière lecture, ou une machine lue : le run garde sa place', () => {
    expect(regle({ run: run(), machine: MUETTE, lignes: ['17:30 REVUE alpha:L1 : indécis'] })).toBe('9a');
    expect(regle({ run: run(), machine: MUETTE, lignes: ['17:10 REVUE alpha:L1 : indécis'] })).toBe('1');
    expect(regle({ run: run(), lignes: ['17:30 REVUE alpha:L1 : indécis'] })).toBe('1');
    expect(regle({ run: run(), machine: { lu: iso('17:20'), figeDepuis: iso('17:20') }, lignes: ['17:30 REVUE alpha:L1 : indécis'] })).toBe('9a');
    expect(regle({ run: run(), machine: { ...MUETTE, erreurDepuis: new Date(T.getTime() - 29_000).toISOString() }, lignes: ['17:30 REVUE alpha:L1 : indécis'] })).toBe('1'); // pas encore muette
  });

  it('CODEX-PROUVÉ puis run relancé → 2 ; correction après conflit de report d’une passe conforme → 2, sans refus compté', () => {
    expect(regle({ run: run(), lignes: [LANCE, '16:40 CODEX-PROUVÉ alpha:L1 : 2 défauts'] })).toBe('2');
    const p = place({ run: run(), lignes: [LANCE, '16:20 REVUE alpha:L1 : conforme', '16:40 CORRECTION alpha:L1 : conflit au report'] });
    expect(p).toMatchObject({ regle: '2', note: 'en cours' });
  });

  it('refusé se juge au lancement : une ligne écrite après le LANCÉ, à la même minute comprise, ne compte pas', () => {
    expect(regle({ run: run({ debut: iso('17:00') }), lignes: ['17:00 CORRECTION alpha:L1 : x', '17:00 LANCÉ tour alpha:L1'] })).toBe('2');
    expect(regle({ run: run({ debut: iso('17:00') }), lignes: ['17:00 LANCÉ tour alpha:L1', '17:00 CORRECTION alpha:L1 : x'] })).toBe('1');
    expect(regle({ run: run({ debut: iso('17:00') }), lignes: ['17:05 CORRECTION alpha:L1 : x'] })).toBe('1');
  });

  it('INTÉGRÉ puis REVUE-ÉCHEC : toujours intégré ; INTÉGRÉ puis LANCÉ sans run : rouvert, aucune colonne', () => {
    const integre = '17:00 INTÉGRÉ alpha:L1 : sur main';
    expect(regle({ lignes: [integre, '17:20 REVUE-ÉCHEC alpha:L1 : worktree impossible sur main'] })).toBe('5');
    expect(regle({ lignes: [integre, '17:20 LANCÉ tour alpha:L1'] })).toBeNull();
    expect(regle({ lignes: [integre, '17:20 LANCÉ tour alpha:L1'], file: true })).toBe('10');
  });

  it('le lot compte le jour de son premier INTÉGRÉ : intégré hier puis de nouveau aujourd’hui, il n’est pas dans la liste du jour', () => {
    expect(regle({ lignes: ['2026-12-29 22:00 INTÉGRÉ alpha:L1 : x', '12:00 INTÉGRÉ alpha:L1 : x'] })).toBeNull();
    expect(regle({ lignes: ['2026-12-29 23:59 INTÉGRÉ alpha:L1 : x'] })).toBeNull();
    expect(regle({ lignes: ['2026-12-30 00:00 INTÉGRÉ alpha:L1 : x'] })).toBe('5');
  });

  it('âge : 7a et 9c à moins de 72 h, les autres à moins de 24 h', () => {
    const h = (n: number) => ilYA(n * H), corr = (n: number) => `${h(n)} CORRECTION alpha:L1 : x`;
    expect(regle({ lignes: [corr(23)] })).toBe('8b');
    expect(regle({ lignes: [corr(25)] })).toBeNull();
    const ratee = (n: number) => [`${h(90)} REVUE alpha:L1 : conforme`, `${h(n)} SUITE-ÉCHEC alpha:L1 : x`]; // le verdict, lui, n'a pas de borne
    expect(regle({ lignes: ratee(71) })).toBe('7a');
    expect(regle({ lignes: ratee(72) })).toBeNull();
    expect(regle({ lignes: [`${h(71)} QUESTION tour alpha:L1 : x`] })).toBe('9c');
    expect(regle({ lignes: [`${h(73)} QUESTION tour alpha:L1 : x`] })).toBeNull();
    for (const l of ['RELECTURE alpha:L1 : sonnet', 'REVUE alpha:L1 : conforme', 'CORRECTION-SUR-PLACE alpha:L1 : lancée', 'REVUE-VIDE alpha:L1 : x', 'FINI tour alpha:L1 : x'])
      expect([23, 24].map((n) => regle({ lignes: [`${h(n)} ${l}`] }) !== null), l).toEqual([true, false]);
  });

  it('plan : done ou dropped ne se place plus par une ligne ; absent du plan ou sans état, l’âge seul décide ; un run et un intégré restent', () => {
    for (const statut of ['done', 'dropped']) {
      expect(regle({ lignes: [CONFORME], statut })).toBeNull();
      expect(regle({ run: run(), statut })).toBe('1');
      expect(regle({ lignes: ['17:30 INTÉGRÉ alpha:L1 : x'], statut })).toBe('5');
    }
    expect([regle({ lignes: [CONFORME], statut: 'doing' }), regle({ lignes: [CONFORME], auPlan: true }), regle({ lignes: [CONFORME] })]).toEqual(['7b', '7b', '7b']);
  });

  it('un nom en majuscules sans chiffre, absent du plan, ne suit que la règle 6 ; au plan, ou avec un chiffre, il se place', () => {
    const v = (type: string) => [`17:20 ${type} alpha:VERSION : x`], cle = 'alpha:VERSION';
    expect(regle({ cle, lignes: v('RELECTURE') })).toBe('6');
    expect(regle({ cle, lignes: v('REVUE') })).toBeNull();
    expect(regle({ cle, lignes: v('FINI') })).toBeNull();
    expect(regle({ cle, lignes: v('INTÉGRÉ') })).toBeNull(); // « INTÉGRÉ alpha:VERSION » : du travail sur le dépôt, pas un lot intégré
    expect(regle({ cle, lignes: v('INTÉGRÉ'), statut: 'doing' })).toBe('5');
    expect(regle({ cle, lignes: v('FINI'), statut: 'doing' })).toBe('9b');
    expect(regle({ lignes: ['17:20 FINI alpha:L1 : x'] })).toBe('9b');
  });

  it('FINI : rc=integre et rc=0 parlent, un autre rc non', () => {
    expect(['rc=integre', 'rc=0', 'rc=1', 'rc=porte-rouge', 'rc=01'].map((rc) => regle({ lignes: [`17:20 FINI tour alpha:L1 fini ${rc} → x`] }))).toEqual(['9b', '9b', null, null, null]);
    expect(['(rc=integre)', 'rc=0, rendu', 'rc=0)', '(rc=1)', 'rc=porte-rouge,'].map((rc) => regle({ lignes: [`17:20 FINI tour alpha:L1 fini ${rc}`] }))).toEqual(['9b', '9b', '9b', null, null]);
  });

  it('REVUE-PERDUE après une ligne de correction : le lot garde sa place ; après autre chose, il attend un relecteur', () => {
    const perdue = '17:20 REVUE-PERDUE alpha:L1 : rendu sans revue ni suite au journal';
    for (const c of ['CORRECTION', 'CORRECTION-SUR-PLACE', 'CORRECTION-SUR-PLACE-ÉCHEC', 'CODEX-PROUVÉ']) expect(regle({ lignes: [`17:10 ${c} alpha:L1 : x`, perdue] }), c).toBe('8b');
    expect(regle({ lignes: ['17:10 RELECTURE alpha:L1 : sonnet', perdue] })).toBe('9b');
  });

  it('une ligne sans date ne place aucun lot', () => {
    expect(journalDe('x').lots.size).toBe(0);
    const evs = lireJournal('17:20\tcorrection\ttour\talpha:L1\tx\n', { maintenant: T });
    expect(evs[0]!.heureSeule).toBe(true);
    expect(indexerLignes(evs, { connus: CONNUS }).lots.size).toBe(0);
  });
});

describe('critère 2 : l’entrée ratée', () => {
  it('REVUE conforme puis SUITE-ÉCHEC → 7a ; INTÉGRÉ ensuite → 5', () => {
    const l = [LANCE, CONFORME, '17:20 SUITE-ÉCHEC alpha:L1 : x'];
    expect(place({ lignes: l })).toMatchObject({ regle: '7a', signe: 'ratee', note: 'ratée' });
    expect(regle({ lignes: [...l, '17:30 INTÉGRÉ alpha:L1 : x'] })).toBe('5');
  });
  it('SUITE-ÉCHEC ou INTÉGRÉ-ÉCHEC sans verdict conforme : place inchangée', () => {
    for (const e of ['SUITE-ÉCHEC', 'INTÉGRÉ-ÉCHEC']) {
      expect(regle({ lignes: [REFUS, `17:20 ${e} alpha:L1 : x`] })).toBe('8b');
      expect(regle({ lignes: ['17:00 A_REVOIR alpha:L1 : x', `17:20 ${e} alpha:L1 : x`] })).toBe('9b');
      expect(regle({ lignes: [`17:20 ${e} alpha:L1 : x`] })).toBeNull();
    }
  });
  it('un échec répété : l’attente court depuis le premier', () => {
    expect(place({ lignes: [CONFORME, '17:20 SUITE-ÉCHEC alpha:L1 : x', '17:50 SUITE-ÉCHEC alpha:L1 : x'] })!.depuis).toBe(iso('17:20'));
  });
});

describe('run vivant', () => {
  it('bloqué ou en attente, il cède à une ligne parlante postérieure à sa fin (L1243 : une correction en attente n’est plus « bloquée »)', () => {
    const corr = '17:40 CORRECTION alpha:L1 : en tête du moteur (non conforme n° 1)';
    expect(place({ run: run({ ...PORTE, ...BLOQUE }) })).toMatchObject({ regle: '3', signe: 'bloque', note: 'bloqué', actif: false, jusqua: iso('17:30') });
    expect(place({ run: run({ ...PORTE, ...BLOQUE }), lignes: [corr] })).toMatchObject({ regle: '8b', note: 'en file' });
    expect(regle({ run: run({ ...PORTE, ...BLOQUE }), lignes: ['17:20 CORRECTION alpha:L1 : x'] })).toBe('3'); // écrite avant sa fin
    expect(regle({ run: run(QUESTION), lignes: ['17:40 RÉPONDU tour alpha:L1 : x'] })).toBe('9b');
  });
  it('LANCÉ et QUESTION n’y mettent jamais fin', () => {
    for (const l of ['17:40 LANCÉ tour alpha:L1', '17:40 QUESTION tour alpha:L1 : x']) {
      expect(regle({ run: run(QUESTION), lignes: [l] }), l).toBe('1');
      expect(regle({ run: run(), machine: MUETTE, lignes: [l] }), l).toBe('1');
    }
  });
  it('arrêté, tranché ou fini : plus vivant', () => {
    expect(regle({ run: run({ ...BLOQUE, arrete: true }) })).toBeNull();
    expect(regle({ run: run({ ...BLOQUE, tranche: 'lot clos le 30-12' }) })).toBeNull();
    expect(regle({ run: run({ statut: 'fini', fin: iso('17:30') }) })).toBeNull();
  });
  it('sans aucune source, un run intégré aujourd’hui sur la principale est un intégré ; avec une source, sur une autre branche ou hier, non', () => {
    const fini = { statut: 'fini', integre: 'a41c9e0', principale: true, fin: iso('17:30') } as const;
    expect(regle({ run: run(fini), sansSource: true })).toBe('5');
    expect(regle({ run: run(fini) })).toBeNull();
    expect(regle({ run: run({ ...fini, principale: false }), sansSource: true })).toBeNull();
    expect(regle({ run: run({ ...fini, fin: iso('2026-12-29T17:30:00') }), sansSource: true })).toBeNull();
  });
});

describe('durée et signe d’une carte', () => {
  it('la durée est celle du passage en cours : une porte rejouée repart, maquette et session sont un seul séjour en Code', () => {
    const p = (...noms: [string, string][]) => noms.map(([nom, h]) => ({ nom, debut: iso(h) }));
    expect(place({ run: run({ etape: 'Porte', passages: p(['Session', '17:00'], ['Porte', '17:10'], ['Session', '17:20'], ['Porte', '17:40']) }) })!.depuis).toBe(iso('17:40'));
    expect(place({ run: run({ etape: 'Session', passages: p(['Maquette', '17:00'], ['Session', '17:20']) }) })!.depuis).toBe(iso('17:00'));
    // une machine d'une version plus ancienne ne rend que `etapes`
    const ancien = run({ etape: 'Porte', etapes: [{ nom: 'Lancé', etat: 'fait', debut: iso('17:00') }, { nom: 'Porte', etat: 'actif', debut: iso('17:30') }] });
    delete ancien.passages;
    expect(place({ run: ancien })).toMatchObject({ regle: '3', depuis: iso('17:30') });
  });

  it('une machine muette ou figée : « lu à », durée arrêtée à cette heure, jamais actif ; passe avant « bloqué »', () => {
    expect(place({ run: run(), machine: MUETTE })).toMatchObject({ signe: 'lu', actif: false, jusqua: iso('17:20') });
    expect(clair(place({ run: run(), machine: MUETTE })!.note)).toBe('lu à 17 h 20');
    expect(place({ run: run(), machine: { lu: iso('17:20'), figeDepuis: iso('17:20') } })).toMatchObject({ signe: 'lu', actif: false });
    expect(place({ run: run({ ...BLOQUE, fin: iso('17:10') }), machine: MUETTE })).toMatchObject({ signe: 'lu', jusqua: iso('17:10') }); // déjà arrêté avant
  });

  it('question, quota, question au journal', () => {
    expect(place({ run: run(QUESTION) })).toMatchObject({ signe: 'question', note: 'question', actif: false, jusqua: iso('17:30') });
    expect(place({ run: run({ ...QUESTION, raison: 'quota : reprise à 18:20' }) })).toMatchObject({ signe: 'attente', note: 'quota', actif: false });
    expect(clair(place({ run: run({ ...QUESTION, raison: 'quota jusqu’à 18:20 au moins, puis reprise' }) })!.note)).toBe('quota jusqu’à 18 h 20 au…'.slice(0, 24));
    expect(place({ lignes: ['17:20 QUESTION tour alpha:L1 : x'] })).toMatchObject({ signe: 'question', note: 'question', actif: false });
  });

  it('les notes sans signe : relecteur, modèle, conforme, refus', () => {
    expect(place({ lignes: ['17:40 RELECTURE alpha:L1 : sonnet, 2e passe'] })).toMatchObject({ note: 'par sonnet' });
    expect(place({ run: run({ ...REVUE, modele: 'opus' }) })).toMatchObject({ note: 'par opus' });
    expect(place({ run: run({ modele: 'opus' }) })!.note).toBeUndefined(); // en Relecture seulement
    expect(place({ lignes: [CONFORME] })).toMatchObject({ note: 'conforme' });
    const trois = [LANCE, '10:00 REVUE alpha:L1 : non conforme', '12:00 REVUE alpha:L1 : non conforme', REFUS];
    expect(place({ lignes: trois })).toMatchObject({ note: '3 refus, en file', refus: 3 });
    expect(place({ run: run(), lignes: trois })).toMatchObject({ note: '3 refus', refus: 3 });
    expect(place({ lignes: ['17:20 CORRECTION alpha:L1 : x'] })).toMatchObject({ note: 'en file' });
  });

  it('lent : 2 fois la moyenne exacte, 10 mesures et 15 min au moins, carte active ; sans moyennes, jamais', () => {
    const m = (minutes: number, mesures = 10): Moyennes => ({ code: { minutes, mesures }, tests: null, relecture: null, correction: null });
    expect(place({ run: run(), moyennes: m(30) })).toMatchObject({ signe: 'lent', note: '2 fois plus' }); // 60 min
    expect(place({ run: run(), moyennes: m(30.1) })!.signe).toBeUndefined();
    expect(place({ run: run(), moyennes: m(17) })).toMatchObject({ note: '3 fois plus' });
    expect(place({ run: run(), moyennes: m(30, 9) })!.signe).toBeUndefined();
    const court = (h: string) => run({ passages: [{ nom: 'Session', debut: iso(h) }] });
    expect([place({ run: court('17:45'), moyennes: m(5) })!.signe, place({ run: court('17:46'), moyennes: m(5) })!.signe]).toEqual(['lent', undefined]);
    expect(place({ run: run(QUESTION), moyennes: m(1) })!.signe).toBe('question');
    expect(place({ run: run(), moyennes: null })!.signe).toBeUndefined();
  });
});

describe('P14 : refus et défauts', () => {
  const de = (...l: string[]) => journalDe(...l).lots.get('alpha:L1');
  it('les refus comptent depuis le premier LANCÉ lu ; un indécis n’en est pas un', () => {
    expect(de('08:00 REVUE alpha:L1 : non conforme', LANCE, REFUS, INDECIS)!.refus).toBe(1);
    expect(de(LANCE, CONFORME)!.refus).toBe(0);
  });
  it('les défauts : la première ligne CODEX-PROUVÉ ou CORRECTION-SUR-PLACE après le refus, sinon la REVUE, sinon inconnus', () => {
    const revue = '16:30 REVUE alpha:L1 (tour/L1 3a4e21f1b) : non conforme, 4 défauts';
    expect(de(LANCE, revue, '16:40 CORRECTION-SUR-PLACE alpha:L1 : lancée, 3 défaut(s)', '16:50 CODEX-PROUVÉ alpha:L1 : 1 défaut')!.defauts).toBe(3);
    expect(de(LANCE, revue, '16:40 CORRECTION-SUR-PLACE alpha:L1 : lancée')!.defauts).toBe(4);
    expect(de(LANCE, REFUS)!.defauts).toBeUndefined();
    expect(de(LANCE, REFUS, '16:40 CODEX-PROUVÉ alpha:L1 : r2 défaut prouvé')!.defauts).toBeUndefined(); // « r2 » n'est pas un nombre
    expect(de(LANCE, REFUS, '16:40 CODEX-PROUVÉ alpha:L1 : (12 défaut(s) prouvés)')!.defauts).toBe(12);
    expect(de(LANCE, '15:00 CODEX-PROUVÉ alpha:L1 : 7 défauts', REFUS)!.defauts).toBeUndefined(); // avant ce refus
  });
});

/** Toute la salle : des machines, des lignes, un complément. */
const salle = (o: Partial<EntreesLots> & { lignes?: string[] }) => {
  const { lignes, ...reste } = o;
  return lotsDeLaSalle({ maintenant: T, machines: [], journal: journalDe(...(lignes ?? [])), avecSources: true, complement: null, plan: () => undefined, moyennes: null, ...reste });
};
const r = (n: number, plus: Partial<RunSalle> = {}) => run({ id: `r${n}`, lot: `L${n}`, debut: iso(`16:${String(n).padStart(2, '0')}`), ...plus });
const cles = (lots: PlaceLot[], colonne: string) => lots.filter((l) => l.colonne === colonne).map((l) => l.cle);

describe('les lots de la salle', () => {
  it('un lot n’a qu’une place, et la somme des cartes de chaque colonne égale son total (fournée comprise)', () => {
    const s = salle({ machines: [machine([r(1), r(2, PORTE), r(3, { ...QUESTION }), r(4, { ...BLOQUE }), r(5, { lot: 'L5', lots: ['L5', 'L6', 'L7'] })])],
      lignes: ['17:20 CORRECTION alpha:L8 : x', '17:20 CORRECTION-SUR-PLACE alpha:L9 : lancée', '17:10 REVUE beta:L1 : conforme', '17:20 SUITE-ÉCHEC beta:L1 : x',
        '17:10 REVUE beta:L2 : conforme', '12:00 INTÉGRÉ beta:L3 : x', '12:05 INTÉGRÉ beta:L4 : x', '17:30 RELECTURE beta:L5 : sonnet'] });
    expect(new Set(s.lots.map((l) => l.cle)).size).toBe(s.lots.length);
    const somme = (c: string) => s.lots.filter((l) => l.colonne === c).reduce((n, l) => n + (l.lots?.length ?? 1), 0);
    expect({ code: somme('code'), tests: somme('tests'), relecture: somme('relecture'), correction: somme('correction'), entree: somme('entree'), integres: somme('integres') })
      .toEqual({ code: s.totaux.code, tests: s.totaux.tests, relecture: s.totaux.relecture, correction: s.totaux.correction.n, entree: s.totaux.entree.n, integres: s.totaux.integres });
    expect(s.totaux).toMatchObject({ code: 6, tests: 1, relecture: 1, correction: { n: 2, enCours: 1, enFile: 1 }, entree: { n: 2, ratees: 1 }, integres: 2 });
  });

  it('run sans lot : sa clé est celle du run, son nom « sans lot », son titre sa demande coupée ; deux runs sans lot sont deux lots', () => {
    const sans = (id: string) => { const x = r(1, { id, demande: 'Ranger les journaux du dossier — puis les relire' }); delete x.lot; return x; };
    const s = salle({ machines: [machine([sans('a'), sans('b')])] });
    expect(s.lots).toHaveLength(2);
    expect(s.lots[0]).toMatchObject({ cle: 'alpha:#a', lot: 'sans lot', titreCourt: 'Ranger les journaux du dossier', colonne: 'code' });
    expect(s.totaux.code).toBe(2);
  });

  it('deux runs d’un lot font un lot : le dernier lancé, toutes machines confondues ; un run relancé ne compte pas', () => {
    const s = salle({ machines: [machine([r(1, { debut: iso('16:00'), ...BLOQUE })]), machine([r(1, { id: 'r9', debut: iso('16:30'), machine: 'portable' })], { nom: 'portable' })] });
    expect(s.lots.map((l) => [l.cle, l.machine])).toEqual([['alpha:L1', 'portable']]);
    expect(salle({ machines: [machine([r(1, { ...BLOQUE, relance: iso('17:00') })])] }).lots).toEqual([]);
  });

  it('fournée : une carte « L1 + 2 » à la place du porteur ; un porté qui a sa ligne ou son run, postérieurs, en sort', () => {
    const f = r(1, { lots: ['L1', 'L2', 'L3'], debut: iso('17:00') });
    const seule = salle({ machines: [machine([f], { creneaux: 3 })], lignes: ['16:00 CORRECTION alpha:L2 : avant le lancement'] });
    expect(seule.lots).toHaveLength(1);
    expect(seule.lots[0]).toMatchObject({ cle: 'alpha:L1', lot: 'L1 + 2', lots: ['L1', 'L2', 'L3'] });
    expect([seule.totaux.code, seule.rivieres[0]!.lots, seule.rivieres[0]!.tenues, seule.rivieres[0]!.libres]).toEqual([3, 3, 1, 2]);
    const ligne = salle({ machines: [machine([f])], lignes: ['17:20 CORRECTION alpha:L2 : x'] });
    expect(ligne.lots.map((l) => [l.cle, l.lot, l.colonne])).toEqual([['alpha:L1', 'L1 + 1', 'code'], ['alpha:L2', 'L2', 'correction']]);
    const relance = salle({ machines: [machine([f, r(3, { debut: iso('17:30') })])] });
    expect(relance.lots.map((l) => l.lot).sort()).toEqual(['L1 + 1', 'L3']);
  });

  it('l’INTÉGRÉ du porteur d’une fournée vaut tous ses lots', () => {
    const f = r(1, { lots: ['L1', 'L2', 'L3'], statut: 'fini', fin: iso('17:30') });
    const s = salle({ machines: [machine([f])], lignes: ['17:40 INTÉGRÉ alpha:L1 : sur main'] });
    expect([s.lots.length, s.totaux.integres]).toEqual([1, 3]);
  });

  it('un lot intégré un autre jour, sans run ni file, n’est plus cherché au plan ; l’horloge qui recule, son jour le rend', () => {
    const journal = journalDe('2026-12-29 17:00 INTÉGRÉ alpha:L1 : x', '2026-12-29 17:00 INTÉGRÉ alpha:L2 : x', '17:00 INTÉGRÉ alpha:L3 : x', '2026-12-29 20:00 FINI tour alpha:L4 : x');
    const a = (maintenant: Date, complement: EntreesLots['complement'] = null) => {
      const cherches: string[] = [], s = lotsDeLaSalle({ maintenant, machines: [], journal, avecSources: true, complement, moyennes: null, plan: (_, lot) => { cherches.push(lot); return undefined; } });
      return [cherches.sort(), s.lots.map((l) => l.cle), s.afaire.lots.map((l) => l.cle)];
    };
    expect(a(T)).toEqual([['L3', 'L4'], ['alpha:L4', 'alpha:L3'], []]);
    expect(a(T, { file: { n: 1, lots: [{ projet: 'alpha', lot: 'L1' }] } })).toEqual([['L1', 'L3', 'L4'], ['alpha:L4', 'alpha:L3'], ['alpha:L1']]);
    expect((a(new Date('2026-12-29T21:00:00'))[1] as string[]).filter((c) => c !== 'alpha:L3').sort()).toEqual(['alpha:L1', 'alpha:L2', 'alpha:L4']);
    expect(a(T)[1]).toEqual(['alpha:L4', 'alpha:L3']);
  });
  it('run arrêté en route : aucune colonne, rendu à part moins de 72 h ; une ligne ou un run postérieurs, ou la file, le retirent', () => {
    const arrete = (ms: number, plus: Partial<RunSalle> = {}) => r(1, { ...BLOQUE, arrete: true, debut: new Date(T.getTime() - ms - H).toISOString(), fin: new Date(T.getTime() - ms).toISOString(), dernier: new Date(T.getTime() - ms).toISOString(), ...plus });
    const a = (x: RunSalle, o: Parameters<typeof salle>[0] = {}) => salle({ machines: [machine([x])], ...o });
    expect(a(arrete(71 * H))).toMatchObject({ lots: [], arretes: [{ id: 'r1' }] });
    expect(a(arrete(72 * H)).arretes).toEqual([]);
    expect(a(arrete(2 * H), { lignes: ['17:20 A_REVOIR tour alpha:L1 : x'] }).arretes).toEqual([]);
    expect(a(arrete(2 * H), { lignes: ['17:20 LANCÉ tour alpha:L1'] }).arretes).toEqual([]);
    expect(a(arrete(2 * H), { lignes: ['12:00 LANCÉ tour alpha:L1'] }).arretes).toHaveLength(1);
    expect(a(arrete(2 * H), { complement: { file: { n: 1, lots: [{ projet: 'alpha', lot: 'L1' }] } } }).arretes).toEqual([]);
    expect(a(arrete(2 * H, { tranche: 'lot clos le 30-12' })).arretes).toEqual([]);
    expect(salle({ machines: [machine([arrete(2 * H), r(1, { id: 'r2', debut: iso('17:00') })])] }).arretes).toEqual([]);
  });

  it('titre : public, sinon title du plan, sinon la demande du run, sinon vide', () => {
    const o = { lignes: ['17:20 CORRECTION alpha:L8 : x'], machines: [machine([r(1, { demande: 'Lot L1 : ranger' })])] };
    const t = (plan: EntreesLots['plan']) => salle({ ...o, plan }).lots.map((l) => [l.cle, l.titre, l.titreCourt]);
    expect(t(() => ({ title: 'Interne : #3 du tri', public: 'Trier les mails ; puis les classer' }))[0]).toEqual(['alpha:L1', 'Trier les mails ; puis les classer', 'Trier les mails']);
    expect(t(() => ({ title: 'Trier' }))[0]).toEqual(['alpha:L1', 'Trier', 'Trier']);
    expect(t(() => undefined)).toEqual([['alpha:L1', 'Lot L1 : ranger', 'Lot L1 : ranger'], ['alpha:L8', '', '']]);
  });

  it('ordre d’une rivière : bloquées ; question ou lentes ; en vol, du plus long au plus court ; en attente ; en trop', () => {
    const d = (h: string) => ({ debut: iso(h), passages: [{ nom: 'Session', debut: iso(h) }] });
    const runs = [r(1, d('17:30')), r(2, d('17:00')), r(3, { ...d('16:00'), ...QUESTION, raison: 'quota' }), r(4, { ...d('16:00'), ...QUESTION }), r(5, { ...d('16:00'), ...BLOQUE }), r(6, d('17:40'))];
    const s = salle({ machines: [machine(runs, { creneaux: 2 })] });
    expect([...s.lots].sort((a, b) => a.rang! - b.rang!).map((l) => l.lot)).toEqual(['L5', 'L4', 'L2', 'L1', 'L3', 'L6']);
  });

  it('ordre des colonnes communes : Entrée, ratées d’abord puis la plus ancienne ; Correction, en cours puis la plus longue ; Intégrés, le dernier d’abord', () => {
    const s = salle({ lignes: ['17:00 REVUE alpha:L1 : conforme', '16:00 REVUE alpha:L2 : conforme', '17:10 REVUE alpha:L3 : conforme', '17:20 SUITE-ÉCHEC alpha:L3 : x',
      '16:00 CORRECTION alpha:L4 : x', '15:00 CORRECTION alpha:L5 : x', '17:50 CORRECTION-SUR-PLACE alpha:L6 : lancée', '10:00 INTÉGRÉ alpha:L7 : x', '11:00 INTÉGRÉ alpha:L8 : x'] });
    expect([cles(s.lots, 'entree'), cles(s.lots, 'correction'), cles(s.lots, 'integres')]).toEqual([['alpha:L3', 'alpha:L2', 'alpha:L1'], ['alpha:L6', 'alpha:L5', 'alpha:L4'], ['alpha:L8', 'alpha:L7']]);
  });
});

describe('critère 4 : les places', () => {
  it('l’ancienneté compare des instants, pas des textes : une heure avec son décalage passe à sa place', () => {
    const travaux = [{ nom: 'Audit', colonne: 'relecture' as const, debut: '2026-12-30T17:30:00+01:00' }];
    expect(salle({ lignes: ['17:50 RELECTURE alpha:L1 : opus', '17:10 RELECTURE alpha:L2 : opus'], complement: { travaux } }).lots.map((l) => l.lot)).toEqual(['L2', 'Audit', 'L1']);
  });
  const trop = (s: ReturnType<typeof salle>) => s.lots.filter((l) => l.enTrop).map((l) => l.lot);
  it('4 en vol pour 3 places : le dernier lancé est en trop ; 3 en vol et une question : aucun', () => {
    const quatre = salle({ machines: [machine([r(4), r(1), r(3), r(2)], { creneaux: 3 })] });
    expect(trop(quatre)).toEqual(['L4']);
    expect(quatre.lots.find((l) => l.lot === 'L4')).toMatchObject({ signe: 'entrop', note: 'en trop', actif: true });
    expect(quatre.rivieres[0]).toMatchObject({ texte: '4 lots, 3 places', depasse: true, libres: 0, tenues: 4 });
    const trois = salle({ machines: [machine([r(1), r(2), r(3), r(4, QUESTION)], { creneaux: 3 })] });
    expect(trop(trois)).toEqual([]);
    expect(trois.rivieres[0]).toMatchObject({ texte: '4 lots, 3 places', depasse: false, libres: 0 });
  });
  it('places à 0 : aucun en trop, « fermée », jamais dépassée ; places inconnues : le seul nombre de lots', () => {
    const fermee = salle({ machines: [machine([r(1), r(2)], { creneaux: 3 })], complement: { machines: { tour: { places: 0, prises: 2 } } } });
    expect(trop(fermee)).toEqual([]);
    expect(fermee.rivieres[0]).toMatchObject({ texte: '2 lots, fermée', places: 0, depasse: false, libres: null });
    const inconnues = salle({ machines: [machine([r(1)])] });
    expect(inconnues.rivieres[0]).toMatchObject({ texte: '1 lot', places: null, libres: null, depasse: false });
    expect(inconnues.totaux.machines).toEqual({ lots: 1, places: null, texte: '1 lot' });
  });
  it('machine muette avec 3 places au complément : « N lots », et le total sans elles ; sans lot connu : « lots inconnus »', () => {
    const c = { machines: { tour: { places: 3 }, portable: { places: 2 } } };
    const s = salle({ complement: c, machines: [machine([r(1)], MUETTE), machine([r(2, { machine: 'portable' })], { nom: 'portable' })] });
    expect(s.rivieres.map((x) => [x.texte, x.places])).toEqual([['1 lot', null], ['1 lot, 2 places', 2]]);
    expect(s.totaux.machines).toEqual({ lots: 2, places: 2, texte: '2 lots, 2 places' });
    expect(salle({ machines: [machine([], MUETTE)], complement: c }).rivieres[0]!.texte).toBe('lots inconnus');
    // figée : ses dernières places connues restent, comptées, sans mention de place libre
    expect(salle({ machines: [machine([r(1)], { lu: iso('17:20'), figeDepuis: iso('17:20') })], complement: c }).rivieres[0]).toMatchObject({ texte: '1 lot, 3 places', libres: null });
  });
  it('places prises : le complément quand il en compte plus que les runs ; places libres jamais sous 0', () => {
    const s = (prises: number) => salle({ machines: [machine([r(1)], { creneaux: 3 })], complement: { machines: { tour: { prises } } } }).rivieres[0]!;
    expect([s(0).libres, s(2).libres, s(4).libres]).toEqual([2, 1, 0]);
    expect([s(3).depasse, s(4).depasse]).toEqual([false, true]);
  });
  it('travail hors lot : une carte, aucune dans les nombres de lots, ses places tenues sur sa machine', () => {
    const s = salle({ machines: [machine([r(1)], { creneaux: 3 })],
      complement: { travaux: [{ nom: 'Publication', detail: 'porte en cours', machine: 'tour', debut: iso('17:30'), colonne: 'tests', places: 2 }] } });
    expect(s.lots.find((l) => l.signe === 'horslot')).toMatchObject({ lot: 'Publication', colonne: 'tests', note: 'hors lot', actif: true, machine: 'tour', places: 2 });
    expect(s.totaux).toMatchObject({ code: 1, tests: 0 });
    expect(s.rivieres[0]).toMatchObject({ lots: 1, tenues: 3, libres: 0, depasse: false });
  });
});

describe('P11 : à faire', () => {
  const file = { n: 5, lots: [{ lot: 'L1', projet: 'alpha', titre: 'Un' }, { lot: 'L2', projet: 'alpha', titre: 'Deux' }, { lot: 'L1', projet: 'beta', titre: 'Autre' }] };
  it('la file exclut les lots déjà placés, du total comme de la liste ; un même numéro d’un autre projet reste', () => {
    const s = salle({ machines: [machine([r(1)])], complement: { file } });
    expect(s.afaire).toMatchObject({ n: 4, entiere: true });
    expect(s.afaire.lots.map((l) => l.cle)).toEqual(['alpha:L2', 'beta:L1']);
  });
  it('sans file : les suivants sans place, plus le reste ; sans reste le total n’est pas mesuré ; sans rien, null', () => {
    const suivre = [{ titre: 'Un', lot: 'alpha:L1' }, { titre: 'Deux', lot: 'alpha:L2' }];
    const places = salle({ machines: [machine([r(1)])], complement: { file: { n: 2, lots: [{ projet: 'alpha', lot: 'alpha:L1', titre: 'x' }, { projet: 'alpha', lot: 'L2', titre: 'y' }] } } });
    expect([places.afaire.n, places.afaire.lots.map((l) => l.cle)]).toEqual([1, ['alpha:L2']]); // le nom entier dans `lot` ne double pas son projet
    const s = (complement: EntreesLots['complement']) => { const a = salle({ machines: [machine([r(1)])], complement }).afaire; return [a.n, a.lots.map((l) => l.cle), a.entiere]; };
    expect(s({ suivre, reste: 37 })).toEqual([38, ['alpha:L2'], false]);
    expect(s({ reste: 0 })).toEqual([0, [], false]);
    expect(s({ suivre })).toEqual([null, ['alpha:L2'], false]);
    expect(s({})).toEqual([null, [], false]);
    expect(s(null)).toEqual([null, [], false]);
    expect(s({ file: { lots: file.lots } })).toEqual([null, ['alpha:L2', 'beta:L1'], true]);
    expect(s({ file: { n: 0, lots: [] } })).toEqual([0, [], true]);
  });
});

describe('le vrai journal du 11-12 (test/fixtures/salle-11-12/moteur.log), à 9 h 10', () => {
  it('chaque lot à la place que dit sa dernière ligne', () => {
    const t = new Date('2026-12-11T09:10:00');
    const evs = lireJournal(readFileSync(new URL('./fixtures/salle-11-12/moteur.log', import.meta.url), 'utf8'), { maintenant: t, source: 'moteur' });
    const journal = indexerLignes(evs, { connus: ['cadence', 'atlas-web', 'status'], worktrees: new Map([['cadence-L1126_t1', 'cadence']]) });
    const s = lotsDeLaSalle({ maintenant: t, machines: [], journal, avecSources: true, complement: null, plan: () => undefined, moyennes: null });
    expect(Object.fromEntries(s.lots.map((l) => [l.cle, `${l.regle} ${l.note ?? ''}`.trim()]))).toEqual({
      'atlas-web:Q4/admin-7': '5', 'atlas-web:Q4/a-propos-2': '5', // INTÉGRÉ-AUTO à 09:04 et 08:53
      'cadence:L1061': '8b 1 refus, en file', 'status:L23': '8b 1 refus, en file', 'cadence:L1126/t2': '9a relu sans verdict',
    }); // L1083, L1084 et L1085 ont un LANCÉ en dernier et aucun run lu : aucune colonne
    expect(s.totaux.integres).toBe(2);
  });
});
