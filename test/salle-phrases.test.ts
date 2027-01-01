// L1347 (docs/salle.md, « Places ») : la phrase d'état, « À regarder » et les phrases des événements. Lignes de la forme de
// test/fixtures/salle-11-12/moteur.log ; les raisons sont celles que rend src/salle/salle-etapes.ts et les exemples de test/salle-textes.test.ts.
import { describe, expect, it } from 'vitest';
import { indexerLignes } from '../src/salle/salle-lignes.js';
import { lotsDeLaSalle } from '../src/salle/salle-lots.js';
import { avecPhrases, aRegarder, phraseDe, type EntreesTextes } from '../src/salle/salle-phrases.js';
import { lireJournal } from '../src/salle/salle-sources.js';
import { filDeBord } from '../src/salle/salle-evenements.js';
import type { ChiffresSalle, DonneesComplement, Evenement, MachineSalle, Moyennes, RunSalle, VueSalle } from '../src/salle/salle-types.js';

process.env.TZ = 'Europe/Paris';
const T = new Date('2026-12-30T18:00:00');
const iso = (h: string) => new Date(`2026-12-30T${h}:00`).toISOString();
const clair = (s: string) => s.replace(/\u00a0/g, ' ');
const NOMS = { connus: ['alpha', 'beta'], machines: ['tour', 'portable'] };
const run = (n: number, plus: Partial<RunSalle> = {}): RunSalle => ({ id: `r${n}`, projet: 'alpha', lot: `L${n}`, demande: '', machine: 'tour', statut: 'vol', raison: '', etape: 'Session',
  etapes: [], passages: [{ nom: 'Session', debut: iso('17:50') }], debut: iso('17:50'), dernier: iso('17:59'), ...plus });
const question = (n: number, plus: Partial<RunSalle> = {}) => run(n, { statut: 'attend', raison: 'question posée', posee: iso('17:55'), ...plus });
const bloque = (n: number, plus: Partial<RunSalle> = {}) => run(n, { statut: 'bloque', raison: 'porte rouge, corrections épuisées', fin: iso('17:55'), ...plus });
const arrete = (n: number) => bloque(n, { arrete: true, raison: 'processus du run arrêté', fin: iso('17:20'), dernier: iso('17:20') });
const machine = (runs: RunSalle[], plus: Partial<MachineSalle> = {}): MachineSalle => ({ nom: 'tour', libelle: '', lire: 'ssh', lu: T.toISOString(), runs, ...plus });
const MUETTE = { erreur: 'ssh : délai dépassé', lu: iso('12:58'), erreurDepuis: iso('12:58') };
const panne = (source: string): Evenement => ({ heure: iso('16:00'), type: 'source', machine: '', lot: '', texte: '/x/moteur.log illisible : ENOENT: no such file or directory', source, panne: true });

interface Cas { machines?: MachineSalle[]; lignes?: string[]; complement?: DonneesComplement; echec?: string; pannes?: Evenement[]; moyennes?: Moyennes; attente?: { minutes: number; rouge: boolean } }
function entrees(o: Cas): EntreesTextes {
  const machines = o.machines ?? [machine([])];
  const journal = indexerLignes(lireJournal((o.lignes ?? []).map((l) => `2026-12-30 ${l}\n`).join(''), { maintenant: T, source: 'moteur' }), NOMS);
  const lots = lotsDeLaSalle({ maintenant: T, machines, journal, avecSources: true, complement: o.complement ?? null, plan: () => undefined, moyennes: o.moyennes ?? null });
  const complement: VueSalle['complement'] = o.complement || o.echec ? { donnees: o.complement ?? null, lu: iso('17:59'), ...(o.echec ? { echec: o.echec } : {}) } : undefined;
  const attente = o.attente && { attenteRelecture: { ...o.attente, relectures: 3, borne: { desMinutes: 60 } } } as ChiffresSalle;
  return { maintenant: T, machines, journal, lots, pannes: o.pannes ?? [], complement, chiffres: attente, noms: NOMS };
}
const phrase = (o: Cas) => { const p = phraseDe(entrees(o)); return [p.etat, clair(p.titre), clair(p.detail)]; };
const regarder = (o: Cas) => aRegarder(entrees(o)).map((e) => [e.niveau, e.sujet, clair(e.texte)]);

describe('la phrase : la première vraie', () => {
  it('1. rien lu encore', () => {
    const vide = { lu: undefined, enLecture: true } as Partial<MachineSalle>;
    expect(phrase({ machines: [machine([], vide), machine([], { ...vide, nom: 'portable' })] })).toEqual(['lecture', 'Lecture en cours', '2 machines']);
    expect(phrase({ machines: [machine([], vide), machine([], { nom: 'portable' })] })[0]).toBe('arret'); // une machine lue suffit
    const ratee = (ms: number) => machine([], { lu: undefined, erreur: 'ssh : code 255', erreurDepuis: new Date(T.getTime() - ms).toISOString() });
    expect(phrase({ machines: [ratee(5000)] })).toEqual(['lecture', 'Lecture en cours', '1 machine']); // une première lecture ratée n'est pas un arrêt
    expect(phrase({ machines: [ratee(60_000)] })[0]).toBe('coince');
  });
  it('2. ça coince : chaque panne, termes nuls omis, avant le moteur arrêté ; « le reste avance » s’il reste une carte active', () => {
    const tout = { machines: [machine([bloque(1), arrete(2), run(3)]), machine([], { ...MUETTE, nom: 'portable' })], pannes: [panne('moteur')], complement: { moteur: { etat: 'arrete' as const } } };
    expect(phrase(tout)).toEqual(['coince', 'Ça coince', '1 lot bloqué, 1 lot arrêté en route, 1 machine muette, 1 source illisible, le reste avance']);
    expect(phrase({ machines: [machine([bloque(1), bloque(2)])] })).toEqual(['coince', 'Ça coince', '2 lots bloqués']);
    expect(phrase({ machines: [machine([arrete(1), arrete(2)])] })[2]).toBe('2 lots arrêtés en route');
  });
  it('3. moteur arrêté : depuis quand, trois termes au plus, ou aucun lot', () => {
    const moteur = { etat: 'arrete' as const, depuis: iso('17:00'), raison: 'nuit' };
    expect(phrase({ complement: { moteur } })).toEqual(['arrete', 'Moteur arrêté', 'depuis 17 h 00, aucun lot en cours']);
    expect(phrase({ complement: { moteur }, machines: [machine([run(1)])] })[2]).toBe('depuis 17 h 00, 1 se code');
    expect(phrase({ complement: { moteur: { etat: 'marche' } } })[0]).toBe('arret');
  });
  it('4. ça avance : trois termes, dans l’ordre ; une question n’y change rien', () => {
    const p = (etape: string) => ({ etape, passages: [{ nom: etape, debut: iso('17:50') }] });
    expect(phrase({ machines: [machine([run(1), run(2), run(3, p('Porte')), run(4, p('Revue')), question(5)])], lignes: ['17:30 CORRECTION-SUR-PLACE beta:L9 : lancée'] }))
      .toEqual(['avance', 'Ça avance', '2 se codent, 1 en tests, 1 est relu']);
    expect(phrase({ machines: [machine([run(1, { lots: ['L1', 'L2'] })])], lignes: ['17:30 CORRECTION-SUR-PLACE beta:L9 : lancée'] })[2]).toBe('2 se codent, 1 se corrige');
    expect(phrase({ complement: { travaux: [{ nom: 'Publication', colonne: 'tests', machine: 'tour' }] } })).toEqual(['avance', 'Ça avance', 'Publication en cours']);
  });
  it('5. à l’arrêt : ce qui attend ; sinon aucun lot, et la file', () => {
    expect(phrase({ machines: [machine([question(1, { raison: 'quota : reprise à 18:30' }), question(2), question(3)])], lignes: ['17:30 CORRECTION beta:L9 : x'] }))
      .toEqual(['arret', 'À l’arrêt', '1 attend le quota, 2 posent une question, 1 attend sa correction']);
    expect(phrase({ lignes: ['17:30 FINI beta:L1 : x', '17:30 FINI beta:L2 : x', '17:30 REVUE beta:L3 : conforme', '17:30 REVUE beta:L4 : conforme'] })[2]).toBe('2 attendent un relecteur, 2 attendent leur entrée');
    expect([phrase({}), phrase({ complement: { file: { n: 12 } } }), phrase({ complement: { file: { n: 0 } } })].map((p) => p[2])).toEqual(['aucun lot en cours', 'aucun lot en cours, 12 à faire', 'aucun lot en cours']);
  });
});

describe('à regarder : chaque cas et son texte', () => {
  const ratee = (n: number, h: string) => [`10:00 REVUE alpha:L${n} : conforme`, `${h} SUITE-ÉCHEC alpha:L${n} : x`];
  it.each<[string, Cas, string[][]]>([
    ['rien', { machines: [machine([run(1)])] }, []],
    ['lot bloqué', { machines: [machine([bloque(1)])] }, [['rouge', 'L1', 'bloqué : porte rouge, corrections épuisées']]],
    ['arrêté en route', { machines: [machine([arrete(1)])] }, [['rouge', 'L1', 'arrêté en route à 17 h 20 : processus du run arrêté']]],
    ['machine muette', { machines: [machine([run(1)], MUETTE)], complement: { machines: { tour: { ecartee: 'trop chaude' } } } },
      [['rouge', 'tour', 'ne répond plus depuis 12 h 58, ses lots sont montrés tels qu’à cette heure']]],
    ['machine jamais lue', { machines: [machine([], { ...MUETTE, lu: undefined } as never)] }, [['rouge', 'tour', 'ne répond pas, ses lots sont inconnus']]],
    ['source illisible', { pannes: [panne('pré-lecture')] }, [['rouge', 'pré-lecture', 'ne se lit plus : ENOENT: no such file or directory']]],
    ['moteur arrêté', { complement: { moteur: { etat: 'arrete', depuis: iso('17:00'), raison: 'nuit (jusqu’à 6 h)' } } }, [['jaune', 'Moteur', 'arrêté depuis 17 h 00 : nuit']]],
    ['moteur arrêté, sans heure ni raison', { complement: { moteur: { etat: 'arrete' } } }, [['jaune', 'Moteur', 'arrêté']]],
    ['question entière', { machines: [machine([question(1, { question: 'Quel port ? (question entière : /x/r1.json)', questionEntiere: 'DÉCISION-LEAD : Quel port ?\n4317 ou 4318' })])] },
      [['jaune', 'L1', '« Quel port ?\n4317 ou 4318 »']]],
    ['question d’une machine plus ancienne', { machines: [machine([question(1, { question: 'Quel port ? (question entière : /x/r1.json)' })])] }, [['jaune', 'L1', '« Quel port ? »']]],
    ['question non lue', { machines: [machine([question(1)])] }, [['jaune', 'L1', 'attend une réponse, question non lue']]],
    ['un quota n’est pas une question', { machines: [machine([question(1, { raison: 'quota' })])] }, []],
    ['question au journal', { lignes: ['17:30 QUESTION tour alpha:L1 : décision du lead avant la revue (branche tour/L1) : DÉCISION-LEAD : quel port ?'] }, [['jaune', 'L1', '« quel port ? »']]],
    ['question d’un run non lue, dite par le journal', { machines: [machine([question(1)])], lignes: ['17:55 QUESTION tour alpha:L1 : décision du lead (branche tour/L1) : quel port ?'] },
      [['jaune', 'L1', '« quel port ? »']]],
    ['question d’un run non lue, le journal n’en a qu’une d’avant ce run', { machines: [machine([question(1)])], lignes: ['10:00 QUESTION tour alpha:L1 : décision du lead (branche tour/L1) : quel port ?'] },
      [['jaune', 'L1', 'attend une réponse, question non lue']]],
    ['question au journal sans son texte', { lignes: ['17:30 QUESTION tour alpha:L1 : décision du lead avant la revue'] }, [['jaune', 'L1', 'attend une réponse, question non lue']]],
    ['question du complément', { complement: { questions: [{ texte: 'Garder le port ?' }, {}] } }, [['jaune', 'Question', 'Garder le port ?']]],
    ['une entrée ratée', { lignes: ratee(1, '14:27') }, [['jaune', 'L1', 'conforme mais resté dehors, 3 h 33']]],
    ['deux entrées ratées', { lignes: [...ratee(1, '14:27'), ...ratee(2, '15:00')] }, [['jaune', '2 lots restés dehors', 'L1, L2 : conformes, 3 h 33 au plus']]],
    ['cinq entrées ratées', { lignes: [1, 2, 3, 4, 5].flatMap((n) => ratee(n, `14:2${n}`)) }, [['jaune', '5 lots restés dehors', 'L1, L2, L3 et 2 autres : conformes, 3 h 39 au plus']]],
    ['livraison bloquée', { lignes: ['10:00 LIVRÉ alpha 1a2b3c4', '17:30 LIVRAISON-BLOQUÉE alpha : porte rouge au sha 811b941 — runs en vol : 2'] }, [['jaune', 'alpha', 'mise en ligne bloquée : porte rouge au sha 811b941']]],
    ['livraison bloquée puis faite', { lignes: ['17:30 LIVRAISON-BLOQUÉE alpha : x', '17:40 LIVRAISON-PARTIELLE alpha : y'] }, []],
    ['machine figée', { machines: [machine([run(1)], { lu: iso('12:58'), figeDepuis: iso('12:58') })] }, [['jaune', 'tour', 'n’envoie plus rien depuis 12 h 58']]],
    ['machine écartée', { complement: { machines: { tour: { ecartee: 'trop chaude' } } } }, [['jaune', 'tour', 'trop chaude']]],
    ['écartée et dépassée', { machines: [machine([run(1), run(2)], { creneaux: 1 })], complement: { machines: { tour: { ecartee: 'trop chaude' } } } }, [['jaune', 'tour', 'trop chaude, 2 lots pour 1 place']]],
    ['plus de places prises que de cartes', { machines: [machine([run(1)], { creneaux: 3 })], complement: { machines: { tour: { prises: 4 } } } }, [['jaune', 'tour', '4 places prises pour 3']]],
    ['places tenues par un travail hors lot', { machines: [machine([run(1)], { creneaux: 2 })], complement: { travaux: [{ nom: 'Banc', machine: 'tour', places: 2 }] } }, [['jaune', 'tour', '3 places tenues pour 2']]],
    ['lot lent', { machines: [machine([run(1, { passages: [{ nom: 'Session', debut: iso('16:46') }] })])], moyennes: { code: { minutes: 30, mesures: 50 }, tests: null, relecture: null, correction: null } },
      [['jaune', 'L1', '1 h 14 de code, 2 fois plus que la moyenne']]],
    ['relectures en retard', { attente: { minutes: 72, rouge: true } }, [['jaune', 'Relecture', 'un lot attend son relecteur 1 h 12, seuil 1 h']]],
    ['relectures à l’heure', { attente: { minutes: 30, rouge: false } }, []],
    ['complément en échec', { echec: 'code 1 : pas de réseau' }, [['jaune', 'Relevé des places', 'ne répond plus : code 1']]],
  ])('%s', (_, cas, attendu) => { expect(regarder(cas)).toEqual(attendu); });

  it('les rouges d’abord, dans l’ordre du tableau, puis de la plus ancienne à la plus récente ; le projet est à part', () => {
    const o = { machines: [machine([question(1), bloque(2, { fin: iso('17:40') }), bloque(3, { fin: iso('17:30') }), arrete(4)], { creneaux: 9 })], pannes: [panne('moteur')], echec: 'code 1' };
    expect(regarder(o).map((e) => e[1])).toEqual(['L3', 'L2', 'L4', 'moteur', 'L1', 'Relevé des places']);
    expect(aRegarder(entrees(o))[0]).toMatchObject({ projet: 'alpha', depuis: iso('17:30') });
  });
  it('deux questions du complément se rangent par instant, quel que soit leur décalage horaire', () => {
    const q = (texte: string, depuis: string) => ({ texte, depuis });
    expect(regarder({ complement: { questions: [q('b', '2026-12-30T16:50:00.000Z'), q('a', '2026-12-30T17:30:00+01:00')] } }).map((e) => e[2])).toEqual(['a', 'b']);
  });
  it('sur une machine muette, une question et un blocage déjà lus restent', () => {
    expect(regarder({ machines: [machine([question(1, { posee: iso('12:00') }), bloque(2, { fin: iso('12:00') })], MUETTE)] }).map((e) => e[1])).toEqual(['L2', 'tour', 'L1']);
  });
});

describe('les phrases des événements', () => {
  const phrases = (lignes: string[], runs: RunSalle[] = []) => {
    const sources = lireJournal(lignes.map((l) => `2026-12-30 ${l}\n`).join(''), { maintenant: T, source: 'moteur' });
    return avecPhrases(filDeBord(runs, sources, 20), runs, indexerLignes(sources, NOMS), NOMS).flatMap((e) => (e.phrase ? [[clair(e.phrase.texte), e.phrase.niveau ?? '']] : []));
  };
  it.each<[string, string, string]>([
    ['LANCÉ tour alpha:L1', 'L1 lancé sur tour', ''], ['LANCÉ alpha:L1', 'L1 lancé', ''], ['FINI tour alpha:L1 fini rc=1 → x', 'L1 arrêté sans finir', 'jaune'],
    ['FINI tour alpha:L1 fini rc=integre → x', 'L1 codé, attend un relecteur', ''], ['A_REVOIR tour alpha:L1 : 3 commit(s)', 'L1 codé, attend un relecteur', ''],
    ['RELECTURE alpha:L1 : sonnet, 2e passe', 'L1 relu par sonnet', ''], ['RELECTURE alpha:L1', 'L1 en relecture', ''], ['REVUE alpha:L1 (tour/L1 d4b45c23b) : conforme → x', 'L1 conforme', ''],
    ['REVUE alpha:L1 : non conforme', 'L1 à corriger', ''], ['CODEX-PROUVÉ alpha:L1 : 2 défauts', 'L1 à corriger', ''], ['REVUE alpha:L1 : indécis', 'L1 relu sans verdict', ''],
    ['CORRECTION-SUR-PLACE alpha:L1 : lancée', 'L1 en correction', ''], ['CORRIGÉ-SUR-PLACE alpha:L1 : x', 'L1 corrigé', ''], ['INTÉGRÉ-AUTO alpha:L1 : x', 'L1 intégré', 'vert'],
    ['LIVRÉ alpha 1a2b3c4', 'alpha mis en ligne', 'vert'], ['LIVRAISON-BLOQUÉE alpha : x', 'alpha : mise en ligne bloquée', 'jaune'], ['QUESTION tour alpha:L1 : x', 'L1 pose une question', 'jaune'],
    ['RÉPONDU alpha:L1 : x', 'réponse donnée à L1', ''], ['BLOQUÉ alpha:L1 : x', 'L1 bloqué', 'rouge'], ['REFUS tour alpha:L1 : x', 'L1 non lancé sur tour', 'jaune'], ['RELANCE tour alpha:L1 : x', 'L1 relancé', ''],
  ])('%s', (ligne, texte, niveau) => { expect(phrases([`17:30 ${ligne}`])).toEqual([[texte, niveau]]); });
  it('une machine bloquée ; un type absent du tableau et une ligne sans lot n’ont pas de phrase', () => {
    expect(avecPhrases(lireJournal('2026-12-30 17:30\tbloqué\ttour\t\tdisque plein\n', { maintenant: T }), [], indexerLignes([], NOMS), NOMS)[0]!.phrase).toEqual({ texte: 'tour bloqué', niveau: 'rouge' });
    expect(phrases(['17:30 SUITE alpha:L1 : x', '17:30 CORRECTION alpha:L1 : x', '17:30 CORRECTION-SUR-PLACE alpha:L1 : en attente', '17:30 NOUVEAU alpha:L1 : x', '17:30 LANCÉ rien'])).toEqual([]);
  });
  it('une entrée ratée n’en est une qu’après un verdict conforme', () => {
    expect(phrases(['17:30 SUITE-ÉCHEC alpha:L1 : x'])).toEqual([]);
    expect(phrases(['17:20 REVUE alpha:L1 : conforme', '17:30 SUITE-ÉCHEC alpha:L1 : x'])[0]).toEqual(['L1 : entrée ratée', 'jaune']);
  });
  it('FINI et A_REVOIR du même lot à moins de 2 min : une seule phrase ; à 2 min, deux', () => {
    expect(phrases(['17:30 FINI alpha:L1 : x', '17:31 A_REVOIR alpha:L1 : x', '17:31 A_REVOIR alpha:L2 : x'])).toHaveLength(2);
    expect(phrases(['17:30 FINI alpha:L1 : x', '17:32 A_REVOIR alpha:L1 : x'])).toHaveLength(2);
  });
  it('un fait dit par un run et par une ligne à 10 min près n’a qu’une phrase ; le run seul a la sienne', () => {
    const r = run(1, { debut: iso('17:33'), passages: [], etapes: [{ nom: 'Revue', etat: 'actif', debut: iso('17:40') }] });
    expect(phrases(['17:30 LANCÉ tour alpha:L1'], [r])).toEqual([['L1 lancé sur tour', '']]);
    expect(phrases([], [r])).toEqual([['L1 lancé sur tour', '']]); // et son entrée dans « Revue » n'est pas un verdict
    expect(phrases(['17:20 LANCÉ tour alpha:L1'], [r])).toHaveLength(2);
  });
  it('d’un run : question (jamais un quota), blocage, fin, intégration sur la principale ou non', () => {
    const fin = (plus: Partial<RunSalle>) => phrases([], [run(1, { debut: iso('12:00'), ...plus })]).filter(([t]) => !t!.includes('lancé')).map(([t]) => t);
    expect(fin({ statut: 'attend', raison: 'question posée' })).toEqual(['L1 pose une question']);
    expect(fin({ statut: 'attend', raison: 'quota' })).toEqual([]);
    expect(fin({ statut: 'bloque', raison: 'x', fin: iso('17:00') })).toEqual(['L1 bloqué']);
    expect(fin({ statut: 'fini', fin: iso('17:00') })).toEqual(['L1 codé, attend un relecteur']);
    expect(fin({ statut: 'fini', fin: iso('17:00'), integre: 'a41c9e0', principale: false })).toEqual(['L1 codé, attend un relecteur']);
    expect(fin({ statut: 'fini', fin: iso('17:00'), integre: 'a41c9e0', principale: true })).toEqual(['L1 intégré']);
    expect(fin({ statut: 'fini', fin: iso('17:00'), integre: 'a41c9e0' })).toEqual([]); // sa branche n'est pas connue
  });
});
