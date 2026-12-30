// L1126/t8 : décision de Sylvain du 11-12 13 h 15 (« ok reco »), après sept passes sur les runs reconstruits depuis le journal du moteur.
// 1. Les runs d'une machine viennent UNIQUEMENT de son état (`cadence salle --etat`, local ou distant, qui lit ce que lit `cadence run --liste`).
// 2. Le journal du moteur, comme toute source, ne sert qu'au fil de bord et aux compteurs du jour : il ne crée, ne retire, ne bloque, ne remplace
//    et ne met en attente aucun run.
// 3. Une machine illisible le dit (« non lue depuis HH:MM — <raison> ») ; son ciel vide dit « runs inconnus : machine non lue » ; sa dernière
//    lecture réussie reste en contour, « lue à HH:MM », sans aucun état déduit de son âge.
// Chaque règle est jouée sur le vrai serveur (horloge, lecture ssh et journal donnés), et le test regarde ce que la page affiche.
process.env.TZ = 'Europe/Paris';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { etatDeCetteMachine } from '../src/salle/salle-commande.js';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import * as evenements from '../src/salle/salle-evenements.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import type { EtatMachine, MachineSalle, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { entreeDuLot } from './changelog-section.js';
import { tempDir } from './helpers.js';
import { ERREUR_SSH, MAINTENANT, vueFigee } from './salle-fixture-11-12.js';
import { runDistant } from './salle-helpers.js';
import { auRepos, AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const PAGE = '../templates/salle/';
const { bandeauNonLues, cielInconnu, etatsDeLaVue, raisonNonLue, texteQuestion } = await import(`${PAGE}bord.mjs`);
const { abandonne, lueA, remplacant, sousEtiquette, surLaCarte, texteLueA } = await import(`${PAGE}disposition.mjs`);

const a = (hm: string, jour = 11) => new Date(`2026-12-${String(jour).padStart(2, '0')}T${hm}:00+01:00`);
const cle = (r: RunSalle) => `${r.projet}:${r.lot}`;
/** Un run lu sur une machine : lancé à `hm`, en vol (dernier signe de vie 1 min après son lancement). */
const lu = (id: string, lot: string, hm: string, plus: Partial<RunSalle> = {}): RunSalle =>
  runDistant(id, lot.split(':')[0]!, lot.split(':')[1]!, 'Session', 'vol', a(hm), { debut: a(hm).toISOString(), dernier: new Date(a(hm).getTime() + 60_000).toISOString(), ...plus });

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

/**
 * Une salle de deux machines distantes, `big` et `tour`, et un journal du moteur. `voir(hm, journal)` écrit le journal, met l'horloge à `hm`,
 * relit les machines et rend la vue ; `etat[machine]` est ce que rend sa lecture ssh (une erreur : elle échoue).
 */
function salle(etat: Record<string, RunSalle[] | Error>) {
  const d = tempDir(), journal = join(d, 'moteur.log');
  writeFileSync(journal, '');
  const machines = [{ nom: 'big', libelle: '', lire: 'ssh', hote: 'big' }, { nom: 'tour', libelle: '', lire: 'ssh', hote: 'tour' }] as MachineConfig[];
  const config: ConfigSalle = { machines, sources: [{ nom: 'moteur', fichier: journal }], bloqueApresMin: 20, port: 0, fichier: null };
  let t = a('07:00');
  const s = serveurSalle({ config, dossiers: [], projets: [], env: {}, maintenant: () => t, compterCommits: async () => 0,
    lireDistante: (m): Promise<EtatMachine> => {
      const e = etat[m.nom]!;
      return e instanceof Error ? Promise.reject(e) : Promise.resolve({ lu: t.toISOString(), runs: e.map((r) => ({ ...r, machine: m.nom })) });
    } });
  fermer.push(s.fermer);
  return { etat, voir: async (hm: string, lignes: string[], jour = 11): Promise<{ v: VueSalle; ms: number }> => {
    writeFileSync(journal, lignes.map((l) => `2026-12-11 ${l}\n`).join(''));
    t = a(hm, jour);
    await s.relireDistantes();
    return { v: s.relire(), ms: t.getTime() };
  } };
}
/** Ce que la vue affiche : « runs en vol », les avions du ciel (machine, lot, statut, suite de l'étiquette), les lignes repliées, le texte sous le ciel. */
function affiche({ v, ms }: { v: VueSalle; ms: number }) {
  const e = etatsDeLaVue(v, ms), tous = v.machines.flatMap((m) => m.runs);
  return { enVol: e.enVol, replies: e.abandonnes.length, vide: e.aucun ? e.vide : '',
    ciel: v.machines.flatMap((m) => surLaCarte(m, ms, tous).map((r: RunSalle) => [m.nom, cle(r), r.statut, sousEtiquette(r, ms, lueA(m, r))].join(' | '))),
    inconnus: v.machines.filter((m) => !surLaCarte(m, ms, tous).length).map((m) => `${m.nom} : ${cielInconnu(m)}`),
    bandeau: bandeauNonLues(v, ms).map((g: { noms: string[]; texte: string }) => `${g.noms.join(' et ')} ${g.texte}`) };
}
const SSH = new Error('ssh: connect to host tour port 22: Connection refused');
const tour = (v: VueSalle) => v.machines.find((m) => m.nom === 'tour')!;

describe('L1126/t8 règle 1 : les runs viennent uniquement de l’état de chaque machine', () => {
  it('un LANCÉ du journal pour une machine non lue ne dessine aucun avion : 0 run, 0 « en vol », le ciel de la machine dit « runs inconnus » — la ligne reste au fil et compte « lancés »', async () => {
    const s = salle({ big: [], tour: SSH }), vu = await s.voir('09:00', ['08:00 LANCÉ tour cadence:L1']);
    expect(tour(vu.v).runs).toEqual([]);
    expect(affiche(vu)).toMatchObject({ enVol: 0, ciel: [], inconnus: ['big : ', 'tour : runs inconnus : machine non lue'] });
    // le journal garde ses deux usages : le fil de bord et les compteurs du jour
    expect(vu.v.evenements.map((e) => [e.type, e.machine, e.lot])).toEqual([['lancé', 'tour', 'cadence:L1']]);
    expect(vu.v.compteurs?.lances).toBe(1);
  });

  it('l’autre côté : dès que la machine est lue et dit ce run, il est là, plein, compté « en vol » — et il vient d’elle (son id, ses étapes)', async () => {
    const s = salle({ big: [], tour: [lu('t1', 'cadence:L1', '08:00')] }), vu = await s.voir('09:00', ['08:00 LANCÉ tour cadence:L1']);
    expect(tour(vu.v).runs.map((r) => [r.id, r.statut, r.etape])).toEqual([['t1', 'vol', 'Session']]);
    expect(affiche(vu)).toMatchObject({ enVol: 1, ciel: ['tour | cadence:L1 | vol | '], bandeau: [], inconnus: ['big : '] });
    expect(vu.v.compteurs?.lances).toBe(1); // la ligne et le run : un lancement
  });

  it('une machine lue qui ne dit aucun run n’en reçoit aucun du journal : « Aucun run en vol », sans réserve', async () => {
    const s = salle({ big: [], tour: [] }), vu = await s.voir('09:00', ['08:00 LANCÉ tour cadence:L1', '08:10 LANCÉ big cadence:L2']);
    expect(affiche(vu)).toMatchObject({ enVol: 0, ciel: [], vide: 'Aucun run en vol', bandeau: [], inconnus: ['big : ', 'tour : '] });
  });

  it('la vraie salle du 11-12 (tour et ci-runner : « cadence: command not found ») : aucun run sur elles, 2 en vol (ceux lus sur portable), les deux ciels disent « runs inconnus »', async () => {
    const v = await vueFigee(), vu = affiche({ v, ms: MAINTENANT.getTime() });
    expect(v.machines.map((m) => [m.nom, m.runs.filter((r) => r.statut !== 'fini').every((r) => r.machine === m.nom), m.nom === 'portable' || m.runs.length === 0])).toEqual(
      [['portable', true, true], ['tour', true, true], ['ci-runner', true, true]]);
    expect(vu.enVol).toBe(2);
    expect(vu.ciel.map((l: string) => l.split(' | ').slice(0, 3).join(' '))).toEqual(['portable atlas-web:N0/taf-echelle vol', 'portable atlas-web:Q4/admin-6 vol']);
    expect(vu.inconnus).toEqual(['tour : runs inconnus : machine non lue', 'ci-runner : runs inconnus : machine non lue']);
    expect(vu.bandeau).toEqual(['tour et ci-runner non lues depuis 09:00 — ssh : cadence absent · runs inconnus']);
    // le journal compte toujours : 10 lignes LANCÉ du jour + les 5 runs lus sur portable qu'aucune ne nomme
    expect(v.compteurs?.lances).toBe(15);
  });
});

describe('L1126/t8 règle 2 : le journal ne crée, ne retire, ne bloque, ne remplace et ne met en attente aucun run', () => {
  const LANCE = '08:00 LANCÉ tour p:L1';
  const MOTS = ['08:30 FINI tour p:L1 fini rc=integre', '08:30 INTÉGRÉ-AUTO p:L1 : conforme, sur main', '08:30 A_REVOIR tour p:L1 : 3 commit(s) gardés',
    '08:30 RELANCE tour p:L1 : arrêté sans commit (rc=1)', '08:30 VIDE tour p:L1', '08:30 QUESTION tour p:L1 : une question', '08:30 ÉCHEC tour p:L1 : porte rouge',
    '08:30 ARRÊT tour p:L1 : arrêté par le lead', '08:30 ARRÊTÉ tour p:L1 : arrêté par le lead (rc=143), pas relancé', '08:30 REFUS tour p:L1 : intégration refusée',
    '08:30 LANCÉ big p:L1', '08:30 LANCÉ tour p:L1'];

  it.each(MOTS)('machine lue, « %s » au journal : le run reste exactement ce que sa machine dit (en vol, plein, compté)', async (mot) => {
    const dit = lu('t1', 'p:L1', '08:00'), s = salle({ big: [], tour: [dit] });
    const sans = await s.voir('08:40', [LANCE]), avec = await s.voir('08:40', [LANCE, mot]);
    expect(tour(avec.v).runs).toEqual(tour(sans.v).runs);
    expect(tour(avec.v).runs).toEqual([{ ...dit, machine: 'tour' }]);
    expect(affiche(avec)).toMatchObject({ enVol: 1, ciel: ['tour | p:L1 | vol | '], replies: 0 });
    expect(avec.v.machines[0]!.runs).toEqual([]); // « LANCÉ big » ne crée rien sur big
  });

  it.each(MOTS)('machine lue à 08:05 puis ssh en échec, « %s » au journal : sa dernière lecture reste telle quelle, en contour « lue à 08:05 »', async (mot) => {
    const dit = lu('t1', 'p:L1', '08:00'), s = salle({ big: [], tour: [dit] });
    await s.voir('08:05', [LANCE]);
    s.etat.tour = SSH;
    const vu = await s.voir('08:40', [LANCE, mot]);
    expect(tour(vu.v).runs).toEqual([{ ...dit, machine: 'tour' }]);
    expect(affiche(vu)).toMatchObject({ ciel: ['tour | p:L1 | vol | lue à 08:05'], replies: 0 });
    expect(vu.v.machines[0]!.runs).toEqual([]);
  });

  it('le journal garde le fil et les compteurs : chaque ligne y est, « lancés » compte les deux LANCÉ, « revues » la REVUE', async () => {
    const s = salle({ big: [], tour: SSH });
    const { v } = await s.voir('09:00', [LANCE, '08:30 FINI tour p:L1 fini', '08:31 REVUE p:L1 : conforme', '08:40 LANCÉ big p:L2']);
    expect(v.evenements.map((e) => e.type)).toEqual(['lancé', 'revue', 'fini', 'lancé']);
    expect(v.compteurs).toMatchObject({ lances: 2, revues: 1 });
    expect(v.machines.flatMap((m) => m.runs)).toEqual([]);
  });

  it('le code ne porte plus la reconstruction : ni runsDuMoteur, ni runsDuCache, ni RETARD_LANCE_MS ; un run n’a plus de champ `moteur` ni `cache`', () => {
    expect(Object.keys(evenements).filter((k) => /runsDu|Moteur|Cache/.test(k))).toEqual([]);
    const src = ['salle-evenements.ts', 'salle-serveur.ts', 'salle-fige.ts', 'salle-types.ts'].map((f) => readFileSync(join(import.meta.dirname, '..', 'src', 'salle', f), 'utf8')).join('\n');
    expect(src).not.toMatch(/runsDuMoteur|runsDuCache|RETARD_LANCE_MS|FIN_MOTEUR|BLOCAGE_MOTEUR|moteur\?: boolean|cache\?: boolean/);
    const page = ['bord.mjs', 'disposition.mjs', 'salle.js'].map((f) => readFileSync(join(import.meta.dirname, PAGE, f), 'utf8')).join('\n');
    expect(page).not.toMatch(/r\.moteur|r\.cache|run\.moteur|nonProuve|arretDuLead|vu par le moteur|runs du journal du moteur/);
  });

  it('`cadence salle --etat` exporte les lignes des 24 dernières heures, toutes : celle de 23 h 59 sort, celle de 24 h 01 non ; 300 lignes ne sont pas coupées à 200', () => {
    const d = tempDir(), journal = join(d, 'moteur.log'), t = a('12:00');
    const il = (min: number) => new Date(t.getTime() - min * 60_000).toISOString();
    writeFileSync(journal, [`${il(24 * 60 + 1)}\tlancé\ttour\tp:L0\tvieux`, `${il(24 * 60 - 1)}\tlancé\ttour\tp:L1\tgardé`,
      ...Array.from({ length: 300 }, (_, i) => `${il(300 - i)}\tetape\ttour\tp:L1\tligne ${i}`)].join('\n') + '\n');
    const e = etatDeCetteMachine({ machines: [], sources: [{ nom: 'moteur', fichier: journal }], bloqueApresMin: 20, port: 0, fichier: null }, [], {}, t);
    expect(e.evenements!.length).toBe(301);
    expect(e.evenements!.filter((x) => x.type === 'lancé').map((x) => x.texte)).toEqual(['gardé']);
  });
});

describe('L1126/t8 règle 3 : une machine illisible le dit, son ciel n’est jamais vide et muet, sa dernière lecture reste en contour sans état déduit de son âge', () => {
  it('jamais lue : aucun avion, « runs inconnus : machine non lue » dans son ciel, bandeau « non lue depuis HH:MM — <raison> · runs inconnus », et pas « Aucun run en vol » tout court', async () => {
    const s = salle({ big: [], tour: SSH }), vu = await s.voir('08:00', []), apres = await s.voir('09:30', []);
    expect(affiche(apres)).toEqual({ enVol: 0, replies: 0, ciel: [], inconnus: ['big : ', 'tour : runs inconnus : machine non lue'],
      vide: 'Aucun run en vol sur les machines lues · runs inconnus sur tour',
      bandeau: ['tour non lue depuis 08:00 — ssh : ssh: connect to host tour port 22: Connection refused · runs inconnus'] });
    expect(etatsDeLaVue(vu.v, vu.ms).nonLues).toEqual(['tour']);
  });

  it('aucune machine lue : « Runs inconnus : aucune machine lue » ; toutes lues : « Aucun run en vol », aucune machine nommée', async () => {
    const aucune = await salle({ big: SSH, tour: SSH }).voir('08:00', []), toutes = await salle({ big: [], tour: [] }).voir('08:00', []);
    expect([affiche(aucune).vide, etatsDeLaVue(aucune.v, aucune.ms).nonLues]).toEqual(['Runs inconnus : aucune machine lue', ['big', 'tour']]);
    expect([affiche(toutes).vide, etatsDeLaVue(toutes.v, toutes.ms).nonLues]).toEqual(['Aucun run en vol', []]);
  });

  it('lue à 08:05 puis ssh en échec : 20 min, 23 h 50, 24 h 10 et 3 jours après, le run est le même, dans le ciel, jamais rouge, jamais replié, jamais compté « en vol » ; l’étiquette date la lecture', async () => {
    const dit = lu('t1', 'p:L1', '08:00'), s = salle({ big: [], tour: [dit] });
    const lue = await s.voir('08:05', []);
    expect(affiche(lue)).toMatchObject({ enVol: 1, ciel: ['tour | p:L1 | vol | '], bandeau: [] });
    s.etat.tour = SSH;
    // L1126/t9 (revue de t8, mineur 4) : le bandeau dit le jour comme l'avion — ce test figeait « non lue depuis 08:05 » trois jours après
    const suites: string[] = [];
    for (const [hm, jour, depuis] of [['08:25', 11, '08:05'], ['07:55', 12, 'hier à 08:05'], ['08:15', 12, 'hier à 08:05'], ['08:25', 14, 'le 11/12 à 08:05']] as const) {
      const vu = await s.voir(hm, [], jour), e = affiche(vu);
      expect(tour(vu.v).runs).toEqual([{ ...dit, machine: 'tour' }]);
      expect([e.enVol, e.replies, e.inconnus, e.ciel.length]).toEqual([0, 0, ['big : '], 1]);
      expect(e.bandeau).toEqual([`tour non lue depuis ${depuis} — ssh : ssh: connect to host tour port 22: Connection refused · les runs de sa dernière lecture restent dessinés en contour (« lue à… »)`]);
      suites.push(e.ciel[0]!);
    }
    expect(suites).toEqual(['tour | p:L1 | vol | lue à 08:05', 'tour | p:L1 | vol | lue hier à 08:05', 'tour | p:L1 | vol | lue hier à 08:05', 'tour | p:L1 | vol | lue le 11/12 à 08:05']);
    // l'autre côté : relue, elle redevient une machine comme les autres
    s.etat.tour = [dit];
    expect(affiche(await s.voir('08:30', [], 14))).toMatchObject({ enVol: 1, ciel: ['tour | p:L1 | vol | '], bandeau: [] });
  });

  it('un run lu bloqué ou en question reste ce qu’il était, sans durée qui court : « bloqué · lue à 08:05 », « question posée · lue à 08:05 » — jamais « depuis N min », jamais replié par l’âge', async () => {
    const bloque = lu('t1', 'p:L1', '07:00', { statut: 'bloque', raison: 'sans événement depuis 20 min' }), question = lu('t2', 'p:L2', '07:10', { statut: 'attend', raison: 'question posée' });
    const s = salle({ big: [], tour: [bloque, question] });
    const lue = await s.voir('08:05', []);
    expect(affiche(lue).ciel).toEqual(['tour | p:L1 | bloque | bloqué depuis 1 h 04', 'tour | p:L2 | attend | question posée · hors place']);
    s.etat.tour = SSH;
    const vu = await s.voir('08:35', []), e = etatsDeLaVue(vu.v, vu.ms);
    expect(affiche(vu).ciel).toEqual(['tour | p:L1 | bloque | bloqué · lue à 08:05', 'tour | p:L2 | attend | question posée · lue à 08:05']);
    expect(e.question.map((r: RunSalle) => texteQuestion(r, vu.ms, lueA(tour(vu.v), r)))).toEqual(['question posée depuis 07 h 11 · hors place · lue à 08:05']);
    // 3 jours après : le bloqué n'est pas replié (une machine lue, elle, replie un bloqué de plus de 24 h : l'autre côté de la garde)
    const tard = await s.voir('08:35', [], 14);
    expect(affiche(tard)).toMatchObject({ replies: 0 });
    expect(affiche(tard).ciel[0]).toBe('tour | p:L1 | bloque | bloqué · lue le 11/12 à 08:05');
    const r = tour(tard.v).runs[0]!;
    expect([abandonne(r, tard.ms, lueA(tour(tard.v), r)), abandonne(r, tard.ms, undefined), abandonne(r, a('08:35').getTime(), undefined)]).toEqual([false, true, false]);
  });

  it('rien n’est deviné d’un autre run : un run en vol de la dernière lecture n’est pas remplacé par un run plus récent de son lot ailleurs (deux avions) ; un bloqué lu, lui, l’est toujours', async () => {
    const s = salle({ big: [], tour: [lu('t1', 'cadence:L1', '08:00')] });
    await s.voir('08:05', []);
    s.etat.tour = SSH;
    s.etat.big = [lu('b1', 'cadence:L1', '10:00')];
    const vu = await s.voir('10:01', []);
    expect(affiche(vu)).toMatchObject({ enVol: 1, replies: 0, ciel: ['big | cadence:L1 | vol | ', 'tour | cadence:L1 | vol | lue à 08:05'] });
    const [vol, neuf] = [tour(vu.v).runs[0]!, vu.v.machines[0]!.runs[0]!];
    expect([remplacant(vol, [vol, neuf]), remplacant({ ...vol, statut: 'bloque' }, [vol, neuf])?.id, remplacant({ ...vol, statut: 'attend' }, [vol, neuf])?.id]).toEqual([undefined, 'b1', 'b1']);
  });

  it('lueA : l’heure de la dernière lecture pour un run pas fini d’une machine injoignable ou figée ; rien pour un run fini, ni pour une machine lue', () => {
    const r = lu('t1', 'p:L1', '08:00'), fini = { ...r, statut: 'fini' as const };
    const m = (plus: Partial<MachineSalle>) => ({ nom: 'tour', libelle: '', lire: 'ssh', runs: [], lu: a('08:05').toISOString(), ...plus }) as MachineSalle;
    expect([lueA(m({ erreur: 'x' }), r), lueA(m({ figeDepuis: a('07:50').toISOString() }), r), lueA(m({}), r), lueA(m({ erreur: 'x' }), fini), lueA(undefined, r)])
      .toEqual([a('08:05').toISOString(), a('07:50').toISOString(), undefined, undefined, undefined]);
    expect([texteLueA(a('08:05').toISOString(), a('23:59').getTime()), texteLueA(a('23:59').toISOString(), a('00:01', 12).getTime()), texteLueA(a('08:05', 9).toISOString(), a('08:00').getTime())])
      .toEqual(['lue à 08:05', 'lue hier à 23:59', 'lue le 09/12 à 08:05']);
  });

  it('la raison en quelques mots : ssh en échec (son message), commande absente (« cadence absent »), version sans salle', () => {
    const m = (erreur: string, lire = 'ssh') => ({ nom: 'tour', lire, erreur, runs: [] });
    expect([raisonNonLue(m(SSH.message)), raisonNonLue(m(ERREUR_SSH)), raisonNonLue(m('commande inconnue : salle (cadence --help)')), raisonNonLue(m('error: unknown command \'salle\'', 'commande')),
      raisonNonLue(m('commande inconnue : sallex'))])
      .toEqual(['ssh : ssh: connect to host tour port 22: Connection refused', 'ssh : cadence absent', 'ssh : version de cadence sans salle (à mettre à jour)', 'commande : version de cadence sans salle (à mettre à jour)',
        'ssh : commande inconnue : sallex']);
  });

  it('une machine figée (lue, mais son instantané n’est plus réécrit) : le bandeau la nomme aussi, ses avions en contour ont leur légende ; sans avion, « runs inconnus : machine figée »', () => {
    const ms = a('09:00').getTime(), fige = a('08:40').toISOString();
    const m = (runs: RunSalle[]) => ({ nom: 'tour', libelle: '', lire: 'fichier', lu: fige, figeDepuis: fige, runs }) as MachineSalle;
    const vue = (runs: RunSalle[]) => ({ machines: [m(runs)] });
    expect(bandeauNonLues(vue([lu('t1', 'p:L1', '08:00')]), ms).map((g: { texte: string }) => g.texte))
      .toEqual(['figée depuis 08:40 — son état n’est plus réécrit · les runs de sa dernière lecture restent dessinés en contour (« lue à… »)']);
    expect(bandeauNonLues(vue([]), ms).map((g: { texte: string }) => g.texte)).toEqual(['figée depuis 08:40 — son état n’est plus réécrit · runs inconnus']);
    expect([cielInconnu(m([])), cielInconnu({ nom: 'x', runs: [] })]).toEqual(['runs inconnus : machine figée', '']);
    expect(sousEtiquette(lu('t1', 'p:L1', '08:00'), ms, lueA(m([]), lu('t1', 'p:L1', '08:00')))).toBe('lue à 08:40');
  });

  it('le bandeau groupe par (heure, raison, ce qui est dessiné) : deux machines pareilles sont nommées ensemble, au pluriel ; une machine avec contour a sa ligne', () => {
    const ms = a('09:30').getTime(), h = a('09:00').toISOString();
    const m = (nom: string, runs: RunSalle[]) => ({ nom, libelle: '', lire: 'ssh', erreur: ERREUR_SSH, lu: h, erreurDepuis: h, runs }) as MachineSalle;
    expect(bandeauNonLues({ machines: [m('a', []), m('b', []), m('c', [lu('c1', 'p:L1', '08:00')]), m('d', [lu('d1', 'p:L2', '08:00')])] }, ms).map((g: { noms: string[]; texte: string }) => [g.noms.join('+'), g.texte])).toEqual([
      ['a+b', 'non lues depuis 09:00 — ssh : cadence absent · runs inconnus'],
      ['c+d', 'non lues depuis 09:00 — ssh : cadence absent · les runs de leur dernière lecture restent dessinés en contour (« lue à… »)']]);
  });
});

it('L1126/t8 docs/salle.md et le changelog disent la décision : état de chaque machine seul, journal pour le fil et les compteurs, « runs inconnus », « lue à », `lire: commande` pour ssh avec chemin', () => {
  const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'salle.md'), 'utf8').replace(/\s+/g, ' ');
  for (const dit of [/runs of a machine come only from its own state/i, /never creates, removes, blocks, replaces or suspends a run/i, /« runs inconnus : machine non lue »/, /« lue à HH:MM »/,
    /« non lue depuis HH:MM — <reason> »/, /lire: commande, commande: "ssh [^"]*\/[^"]*cadence salle --etat"/, /last 24 h/i]) expect(doc).toMatch(dit);
  // la doc ne décrit plus les runs du journal
  expect(doc).not.toMatch(/vu par le moteur|runs du journal du moteur|run du moteur sans fin écrite|48 h|engine's log wins|arrêté par le lead|détail non lu/);
  const duLot = entreeDuLot(join(import.meta.dirname, '..'), 'L1126'), entree = duLot.split('\n').find((l) => /L1126[,/ ]+(pass )?t8\b/.test(l)) ?? '';
  expect(entree).toMatch(/runs inconnus : machine non lue/);
  expect(entree).toMatch(/lue à HH:MM/);
  // les entrées des passes dont le comportement est retiré ne l'annoncent plus
  expect(duLot).not.toMatch(/vu par le moteur|engine's log wins|run du moteur sans fin écrite/);
});

describe.skipIf(!AVEC_CHROME)('L1126/t8 la page dans un vrai navigateur', () => {
  const lire = (n: { eval: <T>(e: string) => Promise<T> }) => n.eval<{ enVol: string; libelle: string; avions: [string, string, boolean, string][]; inconnus: string[]; nonlues: string; vide: string;
    marges: string[]; cartes: string[]; touches: string[][]; defile: boolean }>(auRepos(`(() => {
    const t = (s) => [...document.querySelectorAll(s)].filter((e) => e.getBoundingClientRect().width).map((e) => e.textContent.trim());
    const b = [...document.querySelectorAll('[data-etiquette]')].map((e) => [e.textContent, e.getBoundingClientRect()]).filter(([, r]) => r.width && r.height);
    const touches = []; for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) { const [p, r] = b[i], [q, s] = b[j];
      if (r.left < s.right && s.left < r.right && r.top < s.bottom && s.top < r.bottom) touches.push([p, q]); }
    return { enVol: document.getElementById('enVol').textContent, libelle: document.getElementById('enVol-lib').textContent,
      avions: [...document.querySelectorAll('#avions .appareil')].filter((g) => g.getBoundingClientRect().width).map((g) => [g.querySelector('[data-etiquette]').textContent, g.dataset.statut, g.classList.contains('contour'), g.querySelector(':scope > path').getAttribute('fill')]),
      inconnus: t('.ciel-inconnu'), nonlues: document.getElementById('nonlues').hidden ? '' : document.getElementById('nonlues').textContent,
      vide: document.getElementById('vide').hidden ? '' : document.getElementById('vide').textContent, marges: [...document.querySelectorAll('.etat-route')].map((e) => [...e.querySelectorAll('tspan')].map((x) => x.textContent).join(' ')),
      cartes: t('.machine .corps'), touches, defile: document.documentElement.scrollWidth > innerWidth }; })()`)); // L1301 : au repos, pas en plein glissement d'une vue à l'autre
  const capture = async (n: { capture: () => Promise<string> }, nom: string) => {
    if (!process.env.SALLE_CAPTURES) return;
    mkdirSync(process.env.SALLE_CAPTURES, { recursive: true });
    writeFileSync(join(process.env.SALLE_CAPTURES, nom), Buffer.from(await n.capture(), 'base64'));
  };

  it('1440 px : machine jamais lue → son ciel dit « runs inconnus : machine non lue », bandeau et compteur le disent ; lue puis perdue → avion en contour « lue à 08:05 », jamais rouge ; relue → avion plein', async () => {
    const dit = lu('t1', 'p:L1', '08:00'), s = salle({ big: [lu('b1', 'p:L9', '07:50')], tour: SSH }), journal = ['08:00 LANCÉ tour p:L1'];
    const { n, pousser } = await pageDeVues(1440, (await s.voir('08:02', journal)).v, fermer);
    const inconnue = await lire(n);
    expect(inconnue).toMatchObject({ enVol: '1', libelle: 'runs en vol (machines lues)', inconnus: ['runs inconnus : machine non lue'], marges: ['non lue depuis 08:02'], vide: '', touches: [], defile: false });
    expect(inconnue.avions.map((x) => x.slice(0, 3))).toEqual([['p:L9', 'vol', false]]);
    expect(inconnue.nonlues).toBe('tour non lue depuis 08:02 — ssh : ssh: connect to host tour port 22: Connection refused · runs inconnus');
    await capture(n, 'salle-t8-machine-non-lue-1440.png');
    // lue une fois, puis le ssh tombe : 100 min plus tard
    s.etat.tour = [dit];
    await pousser((await s.voir('08:05', journal)).v);
    const lue = await lire(n);
    expect([lue.enVol, lue.libelle, lue.inconnus, lue.nonlues, lue.avions.map((x) => x.slice(0, 3))]).toEqual(['2', 'runs en vol', [], '', [['p:L9', 'vol', false], ['p:L1', 'vol', false]]]);
    s.etat.tour = SSH;
    await pousser((await s.voir('09:45', [...journal, '09:30 ÉCHEC tour p:L1 : porte rouge'])).v);
    const perdue = await lire(n);
    expect(perdue).toMatchObject({ enVol: '1', libelle: 'runs en vol (machines lues)', inconnus: [], marges: ['non lue depuis 08:05'], touches: [], defile: false });
    expect(perdue.avions).toEqual([['p:L9', 'vol', false, perdue.avions[0]![3]], ['p:L1 · lue à 08:05', 'vol', true, '#05080d']]);
    expect(perdue.avions[0]![3]).not.toBe('#05080d'); // le run lu est plein
    expect(perdue.nonlues).toBe('tour non lue depuis 08:05 — ssh : ssh: connect to host tour port 22: Connection refused · les runs de sa dernière lecture restent dessinés en contour (« lue à… »)');
    expect(await n.eval<number>(`document.querySelectorAll('#avions .appareil[data-statut="bloque"]').length`)).toBe(0);
    // « À bord » du run en contour : mêmes mots que la carte
    await n.eval(`document.querySelector('#avions .appareil.contour').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    expect(await n.eval<string>(`document.getElementById('bord-nom').textContent + ' | ' + document.getElementById('bord-meta').textContent`)).toBe('p:L1 | tour · lancé par le moteur à 08 h 00 · lue à 08:05');
    await capture(n, 'salle-t8-derniere-lecture-contour-1440.png');
    // relue : plus de bandeau, l'avion est plein
    s.etat.tour = [dit];
    await pousser((await s.voir('09:50', journal)).v);
    const relue = await lire(n);
    expect([relue.enVol, relue.libelle, relue.nonlues, relue.marges, relue.avions.map((x) => x.slice(0, 3))]).toEqual(['2', 'runs en vol', '', [], [['p:L9', 'vol', false], ['p:L1', 'vol', false]]]);
  }, 90_000);

  it('1440 px : aucune machine lue, aucun run → sous le ciel « Runs inconnus : aucune machine lue », jamais « Aucun run en vol »', async () => {
    const { n } = await pageDeVues(1440, (await salle({ big: SSH, tour: SSH }).voir('08:02', [])).v, fermer);
    const vu = await lire(n);
    expect([vu.vide, vu.inconnus, vu.enVol, vu.libelle, vu.touches]).toEqual(['Runs inconnus : aucune machine lue', ['runs inconnus : machine non lue', 'runs inconnus : machine non lue'], '0', 'runs en vol (machines lues)', []]);
    await capture(n, 'salle-t8-aucune-machine-lue-1440.png');
  }, 90_000);

  it('téléphone (390 px) : la carte d’une machine non lue dit « runs inconnus : machine non lue », pas « aucun run » ; sa dernière lecture dit « lue à 08:05 » ; une machine lue sans run dit « aucun run »', async () => {
    const s = salle({ big: [], tour: SSH });
    const { n, pousser } = await pageDeVues(390, (await s.voir('08:02', [])).v, fermer);
    const inconnue = await lire(n);
    expect([inconnue.cartes, inconnue.defile, inconnue.touches]).toEqual([['aucun run', 'runs inconnus : machine non lue'], false, []]);
    await capture(n, 'salle-t8-machine-non-lue-390.png');
    s.etat.tour = [lu('t1', 'p:L1', '08:00')];
    await pousser((await s.voir('08:05', [])).v);
    s.etat.tour = SSH;
    await pousser((await s.voir('09:45', [])).v);
    const perdue = await lire(n);
    expect(perdue.cartes[1]).toMatch(/p:L1.*session · lue à 08:05/);
    expect([perdue.defile, perdue.touches]).toEqual([false, []]);
    expect(await n.eval<boolean>(`document.querySelector('.lr[data-run]').classList.contains('grise')`)).toBe(true);
    await capture(n, 'salle-t8-derniere-lecture-390.png');
  }, 90_000);

  it('la vraie salle du 11-12 à 1440 px : 2 avions pleins sur portable, « runs inconnus : machine non lue » sur tour et ci-runner, aucune étiquette n’en touche une autre', async () => {
    const { n } = await pageDeVues(1440, await vueFigee(), fermer);
    const vu = await lire(n);
    expect(vu.avions.map((x) => x.slice(0, 3))).toEqual([['atlas-web:N0/taf-echelle', 'vol', false], ['atlas-web:Q4/admin-6', 'vol', false]]);
    expect([vu.enVol, vu.libelle, vu.inconnus, vu.marges, vu.touches, vu.defile]).toEqual(['2', 'runs en vol (machines lues)', ['runs inconnus : machine non lue', 'runs inconnus : machine non lue'],
      ['non lue depuis 09:00', 'non lue depuis 09:00'], [], false]);
    expect(vu.nonlues).toBe('tour et ci-runner non lues depuis 09:00 — ssh : cadence absent · runs inconnus');
    await capture(n, 'salle-t8-fixture-11-12-1440.png');
  }, 90_000);
});
