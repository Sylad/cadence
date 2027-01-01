// L1298 (D-134) : les chiffres de la version enrichie de la salle, comptés sur les lignes entières des sources déclarées (salle-chiffres.ts).
// Les lignes ont les formes du vrai journal d'un moteur, test/fixtures/salle-11-12/moteur.log (11-12, 07:31 à 09:06, anonymisé) : ce journal est
// rejoué tel quel plus bas ; le journal figé reprend ses formes (verdict après « (branche sha) : », INTÉGRÉ-AUTO, « FINI <machine> <lot> »).
process.env.TZ = 'Europe/Paris';
import { appendFileSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { chiffresDeLaSalle, type EntreesChiffres } from '../src/salle/salle-chiffres.js';
import { lireSalle, type ConfigSalle } from '../src/salle/salle-config.js';
import { compteursDuJour, etapesDesSources, livraisonConnue } from '../src/salle/salle-evenements.js';
import { sansHeure, serveurSalle } from '../src/salle/salle-serveur.js';
import { lireEntieres, lireJournal, lireSources, type SourcesLues } from '../src/salle/salle-sources.js';
import type { ChiffresSalle, RunSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';

const T = new Date('2026-12-30T15:00:00');
const chiffres = (texte: string, o: Partial<EntreesChiffres> & { tronque?: boolean } = {}): ChiffresSalle => {
  const maintenant = o.maintenant ?? T;
  return chiffresDeLaSalle({ lectures: [{ evs: lireJournal(texte, { maintenant, source: 'moteur' }), tronque: !!o.tronque }], connus: [], ...o, maintenant });
};
const l = (...lignes: string[]) => `${lignes.join('\n')}\n`;
/** `n` lots du projet `p` intégrés le `jour` à 10:00. */
const integres = (jour: string, n: number, p = 'alpha') => Array.from({ length: n }, (_, i) => `${jour} 10:00 INTÉGRÉ-AUTO ${p}:${jour.slice(8)}-${i} : clos`);

// 30-12, à la main : L1 relu trois fois (1re non conforme), intégré deux fois ; L2 du premier coup, lancé la veille avant minuit ; L3 sans LANCÉ ;
// L4 intégré sans revue ; L5 relu, pas intégré. Le 28-12 a des lignes sans intégration, le 29-12 en a deux, le 27-12 aucune ligne.
const FIGE = l(
  '2026-12-26 09:00 INTÉGRÉ alpha:L90 : 2 commit(s) reporté(s) sur main 1a2b3c4d5',
  '2026-12-28 09:00 LANCÉ tour alpha:L91',
  '2026-12-29 23:50 LANCÉ tour beta:L2',
  '2026-12-29 11:00 INTÉGRÉ-AUTO alpha:L92 : clos', '2026-12-29 12:00 INTÉGRÉ-AUTO beta:L93 : clos', '2026-12-29 12:30 INTÉGRÉ-AUTO beta:L93 : clos',
  '2026-12-30 00:00 LANCÉ tour alpha:L1',
  '2026-12-30 01:00 FINI tour alpha:L1 fini rc=integre',
  '2026-12-30 01:10 REVUE alpha:L1 (tour/L1 d4b45c23b) : non conforme → .cadence/revues/alpha-L1.md',
  '2026-12-30 02:00 FINI tour alpha:L1 fini rc=integre',
  '2026-12-30 02:30 REVUE alpha:L1 (tour/L1 d4b45c23c) : non conforme → .cadence/revues/alpha-L1.md',
  '2026-12-30 03:00 FINI portable beta:L2 fini rc=integre',
  '2026-12-30 03:40 REVUE beta:L2 (portable/L2 07797fa81) : conforme → .cadence/revues/beta-L2.md',
  '2026-12-30 03:50 INTÉGRÉ-AUTO beta:L2 : beta:L2 : conforme, sur main, clos (testé)',
  '2026-12-30 04:00 REVUE alpha:L1 : conforme → .cadence/revues/alpha-L1.md',
  '2026-12-30 05:00 INTÉGRÉ alpha:L1 : 2 commit(s) reporté(s) sur main 1a2b3c4d5',
  '2026-12-30 06:00 INTÉGRÉ alpha:L1 : 1 commit(s) reporté(s) sur main 2a2b3c4d5',
  '2026-12-30 07:00 REVUE gamma:L3 : conforme → .cadence/revues/gamma-L3.md',
  '2026-12-30 07:05 INTÉGRÉ-AUTO gamma:L3 : clos',
  '2026-12-30 08:00 LANCÉ tour gamma:L4', '2026-12-30 09:00 INTÉGRÉ-AUTO gamma:L4 : clos',
  '2026-12-30 09:30 REVUE-ÉCHEC gamma:L6 : worktree impossible sur main',
  '2026-12-30 10:00 REVUE beta:L5 : indécis (session de revue arrêtée sans ligne VERDICT) → x.md',
  '2026-12-30 11:00 LIVRÉ alpha:L1 : sha=1a2b3c4d5e6f7 en ligne', '2026-12-30 12:00 LIVRÉ-AUTO alpha:L1 : sha=2a2b3c4 en ligne', '2026-12-30 12:30 LIVRÉ beta:L2 : en ligne',
);

describe('L1298 : les chiffres d’un journal figé, comptés à la main', () => {
  const c = chiffres(FIGE);
  it('1. intégrés : lots distincts du jour (L1 intégré deux fois compte un) et record des jours d’avant, avec sa date', () => {
    expect(c.integres).toMatchObject({ n: 4, record: { n: 2, jour: '2026-12-29' }, rouge: false });
  });
  it('2. premier coup : première revue du lot, « non conforme » n’en est pas un, un lot sans REVUE n’entre pas dans `sur`', () => {
    expect(c.premierCoup).toMatchObject({ n: 2, sur: 3, pourcent: 66.7 });
  });
  it('3. délai : premier LANCÉ → première intégration du jour, minuit passé compris ; lot sans LANCÉ hors du calcul', () => {
    // L1 00:00 → 05:00 = 300 ; L2 23:50 la veille → 03:50 = 240 ; L4 60
    expect(c.delai).toMatchObject({ minutes: 240, lots: 3 });
  });
  it('4. attente de relecture : la mise en revue qui précède chaque REVUE, servie une seule fois', () => {
    // L1 10, 30 ; sa REVUE de 04:00 n'a pas de mise en revue à elle (le FINI de 02:00 a déjà servi) ; L2 40 ; L3 et L5 sans FINI
    expect(c.attenteRelecture).toMatchObject({ minutes: 30, relectures: 3 });
  });
  it('5. étapes du jour', () => {
    expect(c.etapes).toEqual({ lances: 2, relus: 6, conformes: 3, integres: 4, misEnLigne: 2, renvois: 3 });
  });
  it('6. par jour : 14 jours finissant aujourd’hui, null sans aucune ligne, 0 avec des lignes sans intégration', () => {
    expect(c.parJour).toHaveLength(14);
    expect(c.parJour[0]).toEqual({ jour: '2026-12-17', n: null });
    expect(c.parJour.slice(-5)).toEqual([{ jour: '2026-12-26', n: 1 }, { jour: '2026-12-27', n: null }, { jour: '2026-12-28', n: 0 },
      { jour: '2026-12-29', n: 2 }, { jour: '2026-12-30', n: 4 }]);
  });
  it('7. par projet : lots distincts, du plus grand au plus petit puis par nom, depuis le premier jour lu', () => {
    expect(c.parProjet).toEqual({ depuis: '2026-12-26', projets: [{ projet: 'alpha', n: 3 }, { projet: 'beta', n: 2 }, { projet: 'gamma', n: 2 }] });
    expect(c.depuis).toBe(new Date('2026-12-26T09:00:00').toISOString());
  });
  it('8. en ligne : la dernière ligne LIVRÉ de chaque projet, la plus récente d’abord ; sans sha lisible, null', () => {
    expect(c.enLigne).toEqual([{ projet: 'beta', heure: new Date('2026-12-30T12:30:00').toISOString(), sha: null },
      { projet: 'alpha', heure: new Date('2026-12-30T12:00:00').toISOString(), sha: '2a2b3c4' }]);
    expect(chiffres(l('2026-12-30 11:00 LIVRÉ alpha:L1 : sha=1a2b3c4d5e6f7a8b en ligne')).enLigne![0]!.sha).toBe('1a2b3c4d5');
  });
});

/** Tous les nombres d'une valeur, bornes des seuils exceptées. */
const nombres = (v: unknown): number[] => (typeof v === 'number' ? [v] : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => (k === 'borne' ? [] : nombres(x))) : []);

describe('L1298 : rien de mesuré n’est null, jamais 0 ni NaN', () => {
  it.each([['aucune source', { lectures: [], maintenant: T, connus: [] }], ['source vide', { lectures: [{ evs: [], tronque: false }], maintenant: T, connus: [] }]])('%s', (_, e) => {
    const c = chiffresDeLaSalle(e);
    expect(nombres(c)).toEqual([]);
    expect(c).toMatchObject({ depuis: null, integres: { n: null, record: null, rouge: false }, premierCoup: { n: null, sur: null, pourcent: null, rouge: false },
      delai: { minutes: null, lots: null, rouge: false }, attenteRelecture: { minutes: null, relectures: null, rouge: false },
      etapes: { lances: null, relus: null, conformes: null, integres: null, misEnLigne: null, renvois: null }, parProjet: { depuis: null, projets: null }, enLigne: null });
    expect(c.parJour.map((j) => j.n)).toEqual(Array(14).fill(null));
  });
  it('des lignes hier, aucune aujourd’hui : le jour est null, le record reste', () => {
    const c = chiffres(l(...integres('2026-12-29', 3)));
    expect(c.integres).toMatchObject({ n: null, record: { n: 3, jour: '2026-12-29' }, rouge: false });
    expect(c.etapes.lances).toBeNull();
    expect(c.enLigne).toBeNull();
  });
  it('des lignes aujourd’hui sans intégration : 0 mesuré, médianes et pourcentage null', () => {
    const c = chiffres(l('2026-12-30 09:00 LANCÉ tour alpha:L1'));
    expect(c.integres).toMatchObject({ n: 0, record: null });
    expect(c.premierCoup).toMatchObject({ n: 0, sur: 0, pourcent: null });
    expect(c.delai).toMatchObject({ minutes: null, lots: 0 });
    expect(c.enLigne).toEqual([]);
  });
  it('une panne et une ligne d’heure seule (jour pas sûr) ne mesurent rien', () => {
    expect(nombres(chiffres('09:00\tINTÉGRÉ\ttour\talpha:L1\tclos\n'))).toEqual([]);
    const panne = { heure: T.toISOString(), type: 'source', machine: '', lot: '', texte: 'illisible', panne: true };
    expect(nombres(chiffresDeLaSalle({ lectures: [{ evs: [panne], tronque: false }], maintenant: T, connus: [] }))).toEqual([]);
  });
});

describe('L1298 : les bords', () => {
  it('minuit : 23:59 la veille est d’hier, 00:00 est d’aujourd’hui, demain ne compte pas', () => {
    const c = chiffres(l('2026-12-29 23:59 INTÉGRÉ a:L1 : x', '2026-12-30 00:00 INTÉGRÉ a:L2 : x', '2026-12-31 00:00 INTÉGRÉ a:L3 : x'));
    expect(c.parJour.slice(-2)).toEqual([{ jour: '2026-12-29', n: 1 }, { jour: '2026-12-30', n: 1 }]);
    expect(c.parProjet.projets).toEqual([{ projet: 'a', n: 2 }]);
  });
  it('record : les 29 jours avant aujourd’hui (L1382 : ceux du graphique), le 29e compris, le 30e exclu ; à égalité le plus récent', () => {
    expect(chiffres(l(...integres('2026-12-01', 5), ...integres('2026-12-20', 2))).integres.record).toEqual({ n: 5, jour: '2026-12-01' });
    expect(chiffres(l(...integres('2026-11-30', 5), ...integres('2026-12-20', 2), ...integres('2026-12-21', 2))).integres.record).toEqual({ n: 2, jour: '2026-12-21' });
  });
  it('par projet : 14 jours au plus, le même premier jour que `parJour`', () => {
    const c = chiffres(l(...integres('2026-12-16', 5), ...integres('2026-12-17', 1)));
    expect(c.parProjet).toEqual({ depuis: '2026-12-17', projets: [{ projet: 'alpha', n: 1 }] });
  });
  it('attente sur 24 h glissantes : une REVUE d’il y a 24 h compte, une minute avant non', () => {
    const paire = (h: string) => ['2026-12-29 14:00 FINI tour a:L1 fini', `2026-12-29 ${h} REVUE a:L1 : conforme → x`];
    expect(chiffres(l(...paire('15:00'))).attenteRelecture).toMatchObject({ minutes: 60, relectures: 1 });
    expect(chiffres(l(...paire('14:59'), '2026-12-30 08:00 LANCÉ tour a:L2')).attenteRelecture).toMatchObject({ minutes: null, relectures: 0 });
    expect(chiffres(l(...paire('14:59'))).attenteRelecture).toMatchObject({ minutes: null, relectures: null }); // aucune ligne en 24 h : pas mesuré
  });
  it('un FINI écrit après la REVUE ne la mesure pas, même à la même minute', () => {
    expect(chiffres(l('2026-12-30 09:00 REVUE a:L1 : conforme → x', '2026-12-30 09:00 FINI tour a:L1 fini')).attenteRelecture.relectures).toBe(0);
    expect(chiffres(l('2026-12-30 09:00 FINI tour a:L1 fini', '2026-12-30 09:00 REVUE a:L1 : conforme → x')).attenteRelecture).toMatchObject({ minutes: 0, relectures: 1 });
  });
  it('un lot intégré deux fois : son délai s’arrête à la première intégration du jour', () => {
    const c = chiffres(l('2026-12-30 08:00 LANCÉ tour a:L1', '2026-12-30 09:00 INTÉGRÉ a:L1 : x', '2026-12-30 12:00 INTÉGRÉ a:L1 : y'));
    expect(c.delai).toMatchObject({ minutes: 60, lots: 1 });
  });
  it('par projet : le plus grand nombre d’abord, même contre l’ordre des noms', () => {
    const c = chiffres(l(...integres('2026-12-30', 1, 'alpha'), ...integres('2026-12-30', 3, 'zeta')));
    expect(c.parProjet.projets).toEqual([{ projet: 'zeta', n: 3 }, { projet: 'alpha', n: 1 }]);
  });
  it('un LANCÉ lu seulement après l’intégration n’est pas son lancement', () => {
    expect(chiffres(l('2026-12-30 09:00 INTÉGRÉ a:L1 : x', '2026-12-30 10:00 LANCÉ tour a:L1')).delai).toMatchObject({ minutes: null, lots: 0 });
  });
  it('changement d’heure : le jour de 25 h (25-10) reste un jour, la suite des jours n’en saute aucun', () => {
    const jours = chiffres(l('2026-10-25 23:30 INTÉGRÉ a:L1 : x'), { maintenant: new Date('2026-10-26T00:10:00') }).parJour;
    expect(jours.slice(-3)).toEqual([{ jour: '2026-10-24', n: null }, { jour: '2026-10-25', n: 1 }, { jour: '2026-10-26', n: null }]);
  });
  it('journal lu à partir du milieu : le premier jour, incomplet, est null et la date de départ réelle est rendue', () => {
    const texte = l(...integres('2026-12-28', 9), ...integres('2026-12-29', 2), ...integres('2026-12-30', 1));
    const c = chiffres(texte, { tronque: true });
    expect(c.parJour.slice(-3).map((j) => j.n)).toEqual([null, 2, 1]);
    expect(c.integres.record).toEqual({ n: 2, jour: '2026-12-29' });
    expect(c.parProjet).toEqual({ depuis: '2026-12-29', projets: [{ projet: 'alpha', n: 3 }] });
    expect(c.depuis).toBe(new Date('2026-12-28T10:00:00').toISOString());
    expect(chiffres(l(...integres('2026-12-30', 1)), { tronque: true }).integres.n).toBeNull(); // même aujourd'hui est incomplet
  });
  it('un worktree compte pour son projet, la même ligne lue dans deux sources compte une fois', () => {
    const evs = (t: string) => ({ evs: lireJournal(t, { maintenant: T }), tronque: false });
    const t = l('2026-12-30 09:00 INTÉGRÉ alpha-L1_t1:L1/t1 : x', '2026-12-30 09:00 LANCÉ tour alpha:L2');
    const c = chiffresDeLaSalle({ lectures: [evs(t), evs(t)], maintenant: T, connus: ['alpha'], worktrees: new Map([['alpha-L1_t1', 'alpha']]) });
    expect(c.parProjet.projets).toEqual([{ projet: 'alpha', n: 1 }]);
    expect(c.etapes.lances).toBe(1);
  });
  it('une ligne LIVRÉ qui ne nomme que le projet : reconnu parmi les projets du dossier, sinon le compte est inconnu, pas 0', () => {
    const t = l('2026-12-30 09:00 LIVRÉ alpha 1a2b3c4d5');
    expect(chiffres(t, { connus: ['alpha'] })).toMatchObject({ etapes: { misEnLigne: 1 }, enLigne: [{ projet: 'alpha', sha: '1a2b3c4d5' }] });
    expect(chiffres(t, { connus: ['alp'] })).toMatchObject({ etapes: { misEnLigne: null }, enLigne: null });
  });
  it.each([['LIVRÉ tour alpha 1a2b3c4d5', '1a2b3c4d5'], ['LIVRÉ alpha: en ligne 1a2b3c4d5', null], ['LIVRÉ alpha : en ligne 1a2b3c4d5', null], ['LIVRÉ alpha: 1a2b3c4d5', '1a2b3c4d5']])(
    '« %s » : le projet, après sa machine ou avant deux points ; le sha, le mot qui suit le projet (%s)', (t, sha) => {
    expect(chiffres(l(`2026-12-30 09:00 ${t}`), { connus: ['alpha'], machines: ['tour'] }).enLigne).toEqual([{ projet: 'alpha', heure: new Date('2026-12-30T09:00:00').toISOString(), sha }]);
    expect(chiffres(l('2026-12-30 09:00 LIVRÉ avec alpha 1a2b3c4d5'), { connus: ['alpha'], machines: ['tour'] }).enLigne).toBeNull(); // « avec » n'est pas une machine
  });
  it('des lignes LIVRÉ dont une sans projet connu : la liste rend les autres, le compte est inconnu', () => {
    const c = chiffres(l('2026-12-30 09:00 LIVRÉ alpha 1a2b3c4d5', '2026-12-30 09:01 LIVRÉ zeta 2a2b3c4d5'), { connus: ['alpha'] });
    expect(c.enLigne).toHaveLength(1);
    expect(c.etapes.misEnLigne).toBeNull();
  });
  // Revue de L1298 (défaut 2) : le sha se lit à sa place (champ `sha=`, ou mot qui suit le projet), jamais à l'aspect d'un mot du texte.
  it.each([['sur main 1a2b3c4d5', null], ['1a2b3c4d5 puis 2a2b3c4d5', null], ['le 20261230', null], ['effacee', null], ['sha=1a2b3c4d5 puis 2a2b3c4d5', '1a2b3c4d5'],
    ['sha=effacee', 'effacee'], ['sha=20261230', '20261230'], ['sha=', null], ['sha=pas-un-sha suivi de 1a2b3c4d5', null]])(
    'ligne LIVRÉ d’un lot : le sha est celui du champ `sha=`, rien d’autre : « %s » → %s', (texte, sha) => {
      expect(chiffres(l(`2026-12-30 09:00 LIVRÉ a:L1 : ${texte}`)).enLigne![0]!.sha).toBe(sha);
    });
});

// Relecture du lot : plusieurs sources, dont une qui manque ou n'est lue qu'en partie.
describe('L1298 : une source illisible ou lue en partie', () => {
  const evs = (t: string) => lireJournal(t, { maintenant: T });
  const petite = l('2026-12-29 10:00 ETAPE tour alpha:9 pré-lecture', '2026-12-30 10:00 ETAPE tour alpha:9 pré-lecture');
  it('une source déclarée illisible : un 0 des autres n’est pas mesuré, il est null ; ce qu’elles comptent reste', () => {
    const c = chiffres(petite, { illisibles: 1 });
    expect(nombres(c)).toEqual([]);
    expect(c.integres.record).toBeNull();
    expect([c.enLigne, c.parProjet.projets]).toEqual([null, null]);
    expect(chiffres(petite).integres).toMatchObject({ n: 0, record: { n: 0 } }); // toutes lues : 0 est mesuré
    expect(chiffres(l(...integres('2026-12-30', 2)), { illisibles: 1 })).toMatchObject({ integres: { n: 2 }, etapes: { integres: 2, lances: null } });
  });
  it('une source illisible : un compte partiel sous le record n’est pas une zone rouge', () => {
    const t = l(...integres('2026-12-29', 20), ...integres('2026-12-30', 1));
    expect(chiffres(t).integres.rouge).toBe(true);
    expect(chiffres(t, { illisibles: 1 }).integres.rouge).toBe(false);
  });
  it('une source tronquée sans une seule ligne datée : aucun de ses jours n’est entier, un 0 des autres est null', () => {
    const c = chiffresDeLaSalle({ lectures: [{ evs: evs(petite), tronque: false }, { evs: [], tronque: true }], maintenant: T, connus: [] });
    expect([c.etapes.lances, c.etapes.relus, c.integres.n]).toEqual([null, null, 0]); // sans intégration lue, elle ne retire rien aux intégrations
  });
  it('une source tronquée : les lignes de son jour incomplet ne font pas un compte partiel', () => {
    const lances = (tronque: boolean) => chiffresDeLaSalle({ lectures: [{ evs: evs(petite), tronque: false }, { evs: evs(l('2026-12-30 08:00 LANCÉ tour alpha:L1')), tronque }],
      maintenant: T, connus: [] }).etapes.lances;
    expect([lances(false), lances(true)]).toEqual([1, null]);
  });
  it('une source annexe tronquée, sans intégration, ne retire rien aux jours du moteur', () => {
    const moteur = { evs: evs(l(...integres('2026-12-28', 3), ...integres('2026-12-29', 3), ...integres('2026-12-30', 3))), tronque: false };
    const seul = chiffresDeLaSalle({ lectures: [moteur], maintenant: T, connus: [] });
    const c = chiffresDeLaSalle({ lectures: [moteur, { evs: evs(l('2026-12-30 08:00 ETAPE tour alpha:9 pré-lecture')), tronque: true }], maintenant: T, connus: [] });
    expect([c.integres, c.parJour, c.parProjet]).toEqual([seul.integres, seul.parJour, seul.parProjet]);
    expect(c.etapes).toEqual({ lances: null, relus: null, conformes: null, integres: 3, misEnLigne: null, renvois: null }); // son jour lu en partie : un 0 n'est pas sûr
  });
  it('une source tronquée qui intègre, elle, coupe les jours qu’elle n’a pas en entier', () => {
    const c = chiffresDeLaSalle({ lectures: [{ evs: evs(l(...integres('2026-12-28', 3), ...integres('2026-12-30', 3))), tronque: false },
      { evs: evs(l(...integres('2026-12-28', 1, 'beta'), ...integres('2026-12-29', 1, 'beta'))), tronque: true }], maintenant: T, connus: [] });
    expect(c.parJour.slice(-3).map((j) => j.n)).toEqual([null, 1, 3]);
    expect(c.parProjet.depuis).toBe('2026-12-29');
  });
});

describe('L1298 : le verdict se lit à sa place', () => {
  const premier = (texte: string) => chiffres(l(`2026-12-30 08:00 REVUE a:L1 ${texte}`, '2026-12-30 09:00 INTÉGRÉ a:L1 : x')).premierCoup;
  it.each([
    [': conforme → f.md', 1, 1], ['(tour/L1 d4b45c23b) : conforme → f.md', 1, 1], [': conforme : revue auto a047413ad → f.md', 1, 1],
    [': non conforme → conforme.md', 0, 1], [': non conforme (second avis) → f.md', 0, 1], ['(tour/conforme d4b45c23b) : non conforme → f.md', 0, 1],
    [': indécis (rien de conforme) → f.md', 0, 0], // L1347 : « indécis » n'est pas un verdict
    ['(feat(x) d4b45c23b) : conforme → f.md', 1, 1], ['(cadence/x d4b45c23b) conforme → f.md', 1, 1], ['(feat(conforme) d4b45c23b) : non conforme → f.md', 0, 1],
    [': relu, tout est conforme', 0, 0], ['(tour/L1 d4b45c23b) sans verdict', 0, 0],
  ])('« REVUE a:L1 %s » : %i sur %i', (texte, n, sur) => { expect(premier(texte)).toMatchObject({ n, sur }); });
});

describe('L1298 : une intégration est la même partout', () => {
  it.each([['INTÉGRÉ', 1], ['INTÉGRÉ-AUTO', 1], ['INTEGRE', 1], ['INTÉGRÉ-ÉCHEC', 0], ['INTÉGRATION', 0], ['RÉINTÉGRÉ', 0]])('%s : %i dans les chiffres et dans l’en-tête', (mot, n) => {
    const evs = lireJournal(l(`2026-12-30 09:00 ${mot} a:L1 : x`), { maintenant: T });
    expect(chiffresDeLaSalle({ lectures: [{ evs, tronque: false }], maintenant: T, connus: [] }).integres.n).toBe(n);
    expect(compteursDuJour([], evs, T).integresSeuls).toBe(n);
  });
});

describe('L1298 : LIVRÉ-AUTO et REVUE-AUTO sont une livraison et une revue pour toute la vue', () => {
  const run: RunSalle = { id: 'r1', machine: '', projet: 'a', lot: 'L1', demande: '', debut: '2026-12-30T08:00:00.000Z', dernier: '2026-12-30T09:00:00.000Z',
    fin: '2026-12-30T09:00:00.000Z', statut: 'fini', integre: true, raison: '', etapes: [] } as unknown as RunSalle;
  it.each([['LIVRÉ', 'En prod', true], ['LIVRÉ-AUTO', 'En prod', true], ['REVUE-AUTO', 'Revue', false], ['LIVRÉ-ÉCHEC', undefined, false]])('%s : étape %s, livraison connue %s', (mot, etape, prod) => {
    const evs = lireJournal(l(`2026-12-30 11:00 ${mot} a:L1 : x`), { maintenant: T });
    expect(etapesDesSources([run], evs)[0]!.etapes.map((e) => e.nom)).toEqual(etape ? [etape] : []);
    expect(livraisonConnue([], evs)).toBe(prod);
  });
});

describe('L1298 : les zones rouges', () => {
  const S = lireSalle({ salle: {} }, 'c.yaml').seuils!;
  it('intégrés : sous 10 % du record, à partir de 14 h seulement', () => {
    const j = (n: number, h: string) => chiffres(l(...integres('2026-12-29', 20), '2026-12-30 08:00 LANCÉ tour a:L1', ...integres('2026-12-30', n)), { maintenant: new Date(`2026-12-30T${h}`) }).integres;
    expect(j(1, '14:00:00').rouge).toBe(true);
    expect(j(1, '13:59:59').rouge).toBe(false);
    expect(j(2, '14:00:00').rouge).toBe(false); // 10 % pile n'est pas dessous
    expect(j(1, '14:00:00').borne).toEqual({ sousPourcentDuRecord: 10, desHeure: 14 });
  });
  it('premier coup : sous 40 %, à partir de 5 lots seulement', () => {
    const p = (bons: number, sur: number) => chiffres(l(...Array.from({ length: sur }, (_, i) => [`2026-12-30 08:00 REVUE a:L${i} : ${i < bons ? '' : 'non '}conforme → f`, `2026-12-30 09:00 INTÉGRÉ a:L${i} : x`]).flat())).premierCoup;
    expect(p(1, 5)).toMatchObject({ rouge: true, borne: { sousPourcent: 40, desLots: 5 } });
    expect(p(1, 4).rouge).toBe(false);
    expect(p(2, 5).rouge).toBe(false); // 40 % pile
  });
  it('délai dès 480 min, attente dès 60 min', () => {
    const d = (fin: string) => chiffres(l('2026-12-30 01:00 LANCÉ tour a:L1', `2026-12-30 ${fin} INTÉGRÉ a:L1 : x`)).delai;
    expect(d('09:00')).toMatchObject({ minutes: 480, rouge: true, borne: { desMinutes: 480 } });
    expect(d('08:59').rouge).toBe(false);
    const w = (fin: string) => chiffres(l('2026-12-30 01:00 FINI tour a:L1 fini', `2026-12-30 ${fin} REVUE a:L1 : conforme → f`)).attenteRelecture;
    expect(w('02:00')).toMatchObject({ minutes: 60, rouge: true, borne: { desMinutes: 60 } });
    expect(w('01:59').rouge).toBe(false);
  });
  it('salle.seuils remplace les défauts un par un', () => {
    expect(S).toEqual({ integres: 10, integresDes: 14, premierCoup: 40, premierCoupDes: 5, delai: 480, attente: 60 });
    expect(lireSalle({ salle: { seuils: { delai: 90, integresDes: 0 } } }, 'c.yaml').seuils).toEqual({ ...S, delai: 90, integresDes: 0 });
    expect(chiffres(l('2026-12-30 01:00 LANCÉ tour a:L1', '2026-12-30 02:00 INTÉGRÉ a:L1 : x'), { seuils: { ...S, delai: 60 } }).delai.rouge).toBe(true);
  });
  it.each([[{ delai: 0 }, 'delai'], [{ attente: '60' }, 'attente'], [{ integres: 101 }, 'integres'], [{ integres: -1 }, 'integres'], [{ integresDes: 24 }, 'integresDes'],
    [{ premierCoup: 4.5 }, 'premierCoup'], [{ premierCoupDes: 0 }, 'premierCoupDes']])('valeur invalide %j : l’erreur nomme la clé', (seuils, cle) => {
    expect(() => lireSalle({ salle: { seuils } }, 'c.yaml')).toThrow(`c.yaml : salle.seuils.${cle} doit être un entier`);
  });
  it('clé inconnue sous salle.seuils (faute de frappe) : refusée en la nommant', () => {
    expect(() => lireSalle({ salle: { seuils: { delais: 90 } } }, 'c.yaml')).toThrow('c.yaml : salle.seuils.delais : clé inconnue');
  });
  it('salle.seuils qui n’est pas une table : refusé', () => {
    expect(() => lireSalle({ salle: { seuils: 10 } }, 'c.yaml')).toThrow('c.yaml : salle.seuils doit être une table');
  });
});

describe('L1298 : le vrai journal du 11-12 (test/fixtures/salle-11-12/moteur.log), compté à la main', () => {
  const c = chiffres(readFileSync(new URL('./fixtures/salle-11-12/moteur.log', import.meta.url), 'utf8'), { maintenant: new Date('2026-12-11T09:11:30') });
  // L1382 : la première REVUE du jour de chaque lot : admin-7, a-propos-2, L1083, L1061 et L23, toutes non conformes (avant : les 2 lots intégrés)
  it('10 lancés, 8 relus dont 2 conformes, 2 lots intégrés, 0 du premier coup sur 5', () => {
    expect(c.etapes).toEqual({ lances: 10, relus: 8, conformes: 2, integres: 2, misEnLigne: 0, renvois: 6 });
    expect(c.premierCoup).toMatchObject({ n: 0, sur: 5, pourcent: 0, rouge: true });
  });
  it('délai : admin-7 07:31 → 09:04 (93), a-propos-2 07:32 → 08:53 (81), médiane 87', () => {
    expect(c.delai).toMatchObject({ minutes: 87, lots: 2 });
  });
  it('attente (voisin 1 de la revue) : les 8 relectures ont leur mise en revue, 6 par A_REVOIR et 2 par FINI : 4 6 7 7 7 8 8 8, médiane 7', () => {
    expect(c.attenteRelecture).toMatchObject({ minutes: 7, relectures: 8, rouge: false });
  });
});

// Revue de L1298 (.cadence/revues/cadence-L1298.md) : lignes recopiées du vrai journal du moteur (~/projects/developpeur/.cadence/moteur.log), texte
// coupé après le verdict ou le sha. Un lot part en revue par FINI, A_REVOIR, RÉPONDU ou RE-REVUE ; chaque mise en revue sert une seule relecture.
describe('L1298 : l’attente de relecture sur les vraies lignes du moteur', () => {
  const attente = (quand: string, ...lignes: string[]) => chiffres(l(...lignes), { maintenant: new Date(quand) }).attenteRelecture;
  const L1125 = [
    '2026-12-29 23:33 LANCÉ big-blue cadence:L1125',
    '2026-12-30 00:49 FINI big-blue cadence:L1125 fini rc=integre → branche big-blue/L1125 à revoir et intégrer',
    '2026-12-30 06:12 REVUE-PERDUE cadence:L1125 : rendu sans revue ni suite au journal — remis en file (big-blue/L1125)',
    '2026-12-30 06:49 REVUE cadence:L1125 (big-blue/L1125 43ea9be02) : non conforme → .cadence/revues/cadence-L1125.md',
    '2026-12-30 07:15 LANCÉ mini-blue cadence:L1125',
    '2026-12-30 08:03 QUESTION mini-blue cadence:L1125 : décision du lead avant la revue (branche mini-blue/L1125)',
    '2026-12-30 08:06 RÉPONDU mini-blue cadence:L1125 : recommandation du run acceptée par le lead — part en revue',
    '2026-12-30 08:35 REVUE cadence:L1125 (mini-blue/L1125 00d7a092f) : non conforme → .cadence/revues/cadence-L1125.md',
    '2026-12-30 08:47 LANCÉ dark-blue cadence:L1125',
    '2026-12-30 09:55 QUESTION dark-blue cadence:L1125 : décision du lead avant la revue (branche dark-blue/L1125)',
    '2026-12-30 09:57 RÉPONDU dark-blue cadence:L1125 : recommandation du run tenue (INCONNU sur un passage rouge), envoyé en revue',
    '2026-12-30 10:02 REVUE cadence:L1125 (dark-blue/L1125 902ea4e30) : non conforme → .cadence/revues/cadence-L1125.md',
    '2026-12-30 10:04 LANCÉ dark-blue cadence:L1125',
    '2026-12-30 11:19 A_REVOIR dark-blue cadence:L1125 : 8 commit(s) gardés sur la branche dark-blue/L1125 jusqu\'à la revue (D-57)',
    '2026-12-30 11:24 REVUE cadence:L1125 (dark-blue/L1125 360f257a4) : conforme → .cadence/revues/cadence-L1125.md',
  ];
  it('défaut 1, cadence:L1125 le 30-12 : le FINI de 00:49 ne sert que la revue de 06:49 ; les suivantes partent de RÉPONDU et de A_REVOIR', () => {
    // 00:49 → 06:49 = 360 ; 08:06 → 08:35 = 29 ; 09:57 → 10:02 = 5 ; 11:19 → 11:24 = 5 : médiane 17 (avant : 360, 466, 553, 635)
    expect(attente('2026-12-30T13:17:30', ...L1125)).toMatchObject({ minutes: 17, relectures: 4, rouge: false });
  });
  it('un nouveau LANCÉ retire la mise en revue qui n’a pas servi : la REVUE d’après ne mesure rien', () => {
    expect(attente('2026-12-30T13:17:30', L1125[1]!, L1125[4]!, L1125[7]!)).toMatchObject({ minutes: null, relectures: 0 });
  });
  it('voisin 2, cadence:L1268 le 19-12 : RÉPONDU 14:24 → REVUE 14:34 (10), puis FINI 15:48 → REVUE 16:02 (14) : médiane 12', () => {
    expect(attente('2026-12-19T16:05:00',
      '2026-12-19 14:11 QUESTION dark-blue cadence:L1268',
      '2026-12-19 14:24 RÉPONDU dark-blue cadence:L1268 : oui, garder ce partage — part en revue',
      '2026-12-19 14:34 REVUE cadence:L1268 (dark-blue/L1268 6321b302d) : non conforme',
      '2026-12-19 14:56 LANCÉ big-blue cadence:L1268',
      '2026-12-19 15:48 FINI big-blue cadence:L1268 fini rc=integre',
      '2026-12-19 16:02 REVUE cadence:L1268 (big-blue/L1268 b442cfac7) : non conforme')).toMatchObject({ minutes: 12, relectures: 2 });
  });
  it('voisin 3, cadence:L1095 le 16-12 : la RE-REVUE de 17:53 date la seconde relecture (10 et 10), pas le FINI de 12:37 (326, rouge)', () => {
    expect(attente('2026-12-16T18:04:00',
      '2026-12-16 12:37 FINI big-blue cadence:L1095 fini rc=integre',
      '2026-12-16 12:47 REVUE cadence:L1095 (big-blue/L1095 e31c160e2) : non conforme',
      '2026-12-16 17:53 RE-REVUE cadence:L1095',
      '2026-12-16 18:03 REVUE cadence:L1095 (big-blue/L1095 e31c160e2) : non conforme')).toMatchObject({ minutes: 10, relectures: 2, rouge: false });
  });
  it('voisin 4, cadence:L1228 : une mise en revue sortie des 24 h (A_REVOIR la veille à 20:36) date encore la REVUE qui y reste : 687 min, rouge', () => {
    expect(attente('2026-12-18T21:00:00',
      '2026-12-17 20:36 A_REVOIR mini-blue cadence:L1228',
      '2026-12-18 08:03 REVUE cadence:L1228 (mini-blue/L1228 a8b5838d3) : conforme')).toMatchObject({ minutes: 687, relectures: 1, rouge: true });
  });
  it.each(['REVUE-PERDUE', 'QUESTION', 'RELANCE', 'ARBITRÉ', 'CORRECTION-AUTO', 'DÉCISION-PRISE'])('%s n’est pas une mise en revue (liste fermée de quatre mots)', (mot) => {
    expect(attente('2026-12-30T13:17:30', `2026-12-30 09:00 ${mot} tour cadence:L1125 : x`, L1125[14]!)).toMatchObject({ minutes: null, relectures: 0 });
  });
});

describe('L1298 : le sha d’une livraison sur les vraies lignes du moteur', () => {
  const enLigne = (ligne: string, o: Partial<EntreesChiffres> = {}) => chiffres(l(ligne), { connus: ['avatar-pandora', 'cadence', 'maritime-atlas'], ...o }).enLigne;
  it('défaut 2 : un sha tout en chiffres (avatar-pandora 4514600, le 30-12 à 12:12)', () => {
    expect(enLigne('2026-12-30 12:12 LIVRÉ-AUTO avatar-pandora 4514600 : porte verte, poussé, rien à déployer (plan seul) — tmp/livraison-auto/avatar-pandora-1230-1150.txt'))
      .toEqual([{ projet: 'avatar-pandora', heure: new Date('2026-12-30T12:12:00').toISOString(), sha: '4514600' }]);
  });
  it('défaut 2 : deux sha sur la ligne (cadence dcc94ad, « d3bafc5 + plan », le 17-12) : celui qui suit le projet', () => {
    expect(enLigne('2026-12-17 18:15 LIVRÉ-AUTO cadence dcc94ad : porte verte (d3bafc5 + plan), poussé (pas de clé deliver ; lancé par le lead)', { maintenant: new Date('2026-12-17T19:00:00') }))
      .toMatchObject([{ projet: 'cadence', sha: 'dcc94ad' }]);
  });
  it('voisin 5 : un sha tout en lettres hexadécimales (edaeceded, commit de L394)', () => {
    expect(enLigne('2026-12-30 15:55 LIVRÉ-AUTO cadence edaeceded : porte verte, poussé')).toMatchObject([{ projet: 'cadence', sha: 'edaeceded' }]);
  });
  it('voisin 6 : une machine au nom hexadécimal, une livraison sans sha : null, pas le nom de la machine', () => {
    expect(enLigne('2026-12-30 15:55 LIVRÉ 6f9c33acb802 cadence : en ligne', { machines: ['6f9c33acb802'] })).toMatchObject([{ projet: 'cadence', sha: null }]);
  });
  it('voisin 7 : ligne tabulée d’un lot, le champ `sha=` du texte', () => {
    expect(enLigne('2026-12-30 15:55\tLIVRÉ\ttour\tcadence:L1298\tsha=186667d7a')).toMatchObject([{ projet: 'cadence', sha: '186667d7a' }]);
  });
  it('ligne d’un lot qui cite le sha d’un autre dépôt (maritime-atlas:I-GRAF1, le 18-12, aetherwx-gitops a643488) : null', () => {
    expect(enLigne('2026-12-18 12:54 LIVRÉ big-blue maritime-atlas:I-GRAF1 : aetherwx-gitops a643488 poussé par le lead (check-monitoring.sh vert), ArgoCD monitoring Synced Healthy',
      { maintenant: new Date('2026-12-18T13:00:00') })).toMatchObject([{ projet: 'maritime-atlas', sha: null }]);
  });
});

// Second avis sur 94872f4e3 (défaut 1) : le champ lot d'une source tabulée peut porter le lot seul (docs/salle.md) ; il ne nomme alors aucun projet.
describe('L1298 : un lot écrit seul ne nomme aucun projet', () => {
  const tab = (mot: string, lot: string, texte = 'sha=94872f4e3') => `2026-12-30 11:00\t${mot}\ttour\t${lot}\t${texte}`;
  const de = (lignes: string[], o: Partial<EntreesChiffres> = {}) =>
    chiffres(l(...lignes), { connus: ['cadence'], machines: ['tour'], maintenant: new Date('2026-12-30T13:00:00'), ...o });
  const heure = new Date('2026-12-30T11:00:00').toISOString();

  it.each(['L1298', 'L1126/t2', ':L1298'])('défaut 1 : « %s » est un lot intégré, jamais un projet des intégrations ni des livraisons', (lot) => {
    const c = de([tab('INTÉGRÉ', lot), tab('LIVRÉ', lot)]);
    expect(c.integres.n).toBe(1);
    expect(c.parProjet).toEqual({ depuis: null, projets: null });
    expect(c.enLigne).toBeNull();
    expect(c.etapes.misEnLigne).toBeNull();
  });
  it('à côté de lots « projet:lot » : la liste rend les projets nommés, le compte des mises en ligne est inconnu', () => {
    const c = de([tab('INTÉGRÉ', 'cadence:L1'), tab('INTÉGRÉ', 'L1298'), tab('LIVRÉ', 'cadence:L1'), tab('LIVRÉ', 'L1298')]);
    expect(c.integres.n).toBe(2);
    expect(c.parProjet.projets).toEqual([{ projet: 'cadence', n: 1 }]);
    expect(c.enLigne).toEqual([{ projet: 'cadence', heure, sha: '94872f4e3' }]);
    expect(c.etapes.misEnLigne).toBeNull();
  });
  it.each(['cadence', 'cadence-L1298'])('sans « : », « %s » est un projet du dossier ou son worktree : il le nomme', (lot) => {
    const c = de([tab('INTÉGRÉ', lot), tab('LIVRÉ', lot)], { worktrees: new Map([['cadence-L1298', 'cadence']]) });
    expect(c.parProjet.projets).toEqual([{ projet: 'cadence', n: 1 }]);
    expect(c.enLigne).toEqual([{ projet: 'cadence', heure, sha: '94872f4e3' }]);
    expect(c.etapes.misEnLigne).toBe(1);
  });
  it.each(['cadence sha=94872f4e3', 'tour cadence: sha=94872f4e3'])('lot seul et projet en tête du texte (« %s ») : la livraison est la sienne', (texte) => {
    const c = de([tab('LIVRÉ', 'L1298', texte)]);
    expect(c.enLigne).toEqual([{ projet: 'cadence', heure, sha: '94872f4e3' }]);
    expect(c.etapes.misEnLigne).toBe(1);
  });
  it('lot seul, sha hors du champ `sha=` : null, la ligne porte un lot', () => {
    expect(de([tab('LIVRÉ', 'L1298', 'cadence 94872f4e3')]).enLigne).toEqual([{ projet: 'cadence', heure, sha: null }]);
  });
});

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0)) await f(); });

/** Un journal sur le disque, daté d'une heure passée. */
function surDisque(texte: string, modifie = new Date('2026-12-30T12:00:00')) {
  const f = join(realpathSync(tempDir()), 'moteur.log');
  writeFileSync(f, texte);
  utimesSync(f, modifie, modifie);
  return f;
}

const petiteSource = l('2026-12-30 10:00 ETAPE tour alpha:9 pré-lecture');
describe('L1298 : les lignes entières et le serveur', () => {
  it('les lignes de plus de 24 h servent aux chiffres, jamais au fil', () => {
    const f = surDisque(l(...integres('2026-12-20', 1), ...integres('2026-12-30', 1)));
    expect(lireEntieres([{ fichier: f }], T).lectures[0]!.evs).toHaveLength(2);
    expect(lireSources([{ fichier: f }], T)).toHaveLength(1);
  });
  it('un journal de plus de 8 Mio est dit lu à partir du milieu ; 8 Mio pile est entier', () => {
    const ligne = '2026-12-30 09:00 NOTE a:L1 : x\n', plein = ligne + '#'.repeat(8 * 1024 * 1024 - Buffer.byteLength(ligne) - 1) + '\n';
    expect(lireEntieres([{ fichier: surDisque(plein) }], T).lectures[0]!.tronque).toBe(false);
    expect(lireEntieres([{ fichier: surDisque(`#${plein}`) }], T).lectures[0]!.tronque).toBe(true);
  });
  it('les lignes d’un fichier inchangé sont le même tableau d’une lecture à l’autre ; une source illisible n’a pas de lecture', () => {
    const f = surDisque(FIGE), lues: SourcesLues = new Map(), lire = () => lireEntieres([{ fichier: f }, { fichier: `${f}.absent` }], T, new Map(), lues);
    const a = lire(), b = lire();
    expect(b.lectures[0]!.evs).toBe(a.lectures[0]!.evs);
    expect([a.lectures.length, a.pannes.length]).toEqual([1, 1]);
  });

  const salle = (f: string, o: Partial<ConfigSalle> = {}) => {
    let t = T;
    const s = serveurSalle({ config: { machines: [], sources: [{ fichier: f }], bloqueApresMin: 20, port: 0, fichier: null, ...o }, dossiers: [], projets: [], env: {},
      maintenant: () => t, compterCommits: async () => 0 });
    fermer.push(s.fermer);
    return (d: Date) => { t = d; return s.relire(); };
  };
  it('la vue porte les chiffres ; ils ne sont recalculés que si la minute ou la source a changé', () => {
    const f = surDisque(FIGE), voir = salle(f);
    const a = voir(T).chiffres!;
    expect(a.integres.n).toBe(4);
    expect(voir(new Date('2026-12-30T15:00:58')).chiffres).toBe(a); // même minute, même source : le même objet, rien n'est recompté
    const b = voir(new Date('2026-12-30T15:01:00')).chiffres!;
    expect(b).not.toBe(a);
    expect(b).toEqual(a);
    appendFileSync(f, '2026-12-30 13:00 INTÉGRÉ a:L77 : x\n');
    utimesSync(f, new Date('2026-12-30T13:00:00'), new Date('2026-12-30T13:00:00'));
    expect(voir(new Date('2026-12-30T15:01:02')).chiffres!.integres.n).toBe(5);
  });
  it('un fichier daté du futur, relu à chaque fois, ne fait pas recompter dans la même minute', () => {
    const voir = salle(surDisque(FIGE, new Date('2026-12-30T18:00:00')));
    expect(voir(new Date('2026-12-30T15:00:02')).chiffres).toBe(voir(new Date('2026-12-30T15:00:01')).chiffres);
  });
  it('une source qui devient illisible change les chiffres dans la même minute', () => {
    const f = surDisque(petiteSource), sources = [{ fichier: f }, { fichier: `${f}.bis` }];
    writeFileSync(`${f}.bis`, petiteSource);
    const voir = salle(f, { sources });
    expect(voir(T).chiffres!.integres.n).toBe(0);
    rmSync(`${f}.bis`);
    expect(voir(T).chiffres!.integres.n).toBeNull();
  });
  it('la minute qui passe sans rien de neuf ne change pas la vue poussée à la page', () => {
    const voir = salle(surDisque(FIGE));
    expect(sansHeure(voir(new Date('2026-12-30T15:02:00')))).toBe(sansHeure(voir(T)));
  });
  it('une machine de la config, en tête d’une ligne LIVRÉ, n’est pas prise pour le projet', () => {
    const f = surDisque('2026-12-30 09:00 LIVRÉ tour alpha 1a2b3c4d5\n');
    const s = serveurSalle({ config: { machines: [{ nom: 'tour', lire: 'local' }], sources: [{ fichier: f }], bloqueApresMin: 20, port: 0, fichier: null } as unknown as ConfigSalle,
      dossiers: [], projets: ['/x/alpha'], env: {}, maintenant: () => T, compterCommits: async () => 0 });
    fermer.push(s.fermer);
    expect(s.relire().chiffres!.enLigne).toMatchObject([{ projet: 'alpha', sha: '1a2b3c4d5' }]);
  });
  it('les seuils de la config arrivent jusqu’à la vue', () => {
    const seuils = lireSalle({ salle: { seuils: { delai: 100 } } }, 'c.yaml').seuils!;
    expect(salle(surDisque(FIGE), { seuils })(T).chiffres!.delai).toMatchObject({ rouge: true, borne: { desMinutes: 100 } });
  });
});
