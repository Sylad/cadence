// L1126/t7 : la revue de la passe t6 (~/projects/developpeur/.cadence/revues/cadence-L1126_t6.md, 11-12 11 h 49). Principe inchangé : AUCUN état
// « bloqué » ne se déduit d'un silence ou d'un âge, nulle part — ni pour un run du journal du moteur (t6), ni pour ce qui reste en cache d'une
// machine qu'on ne lit plus. Chaque scénario de la revue est joué sur le vrai serveur (horloge, lecture ssh et journal donnés), et le test
// regarde ce que la VUE affiche : compteur « runs en vol », avions du ciel, ligne repliée, bandeau des machines non lues.
// - Majeur 1 : un run en vol que rien ne prouve sort du ciel dès qu'un run plus récent de son lot existe, sur quelque machine que ce soit.
// - Majeur 2 : la ligne du journal l'emporte sur le cache d'une machine injoignable ; un FINI le retire ; jamais « sans événement depuis N min ».
// - Mineur 3 : la clé d'une ligne inclut sa machine. Mineur 4 : « relancé à HH:MM », « arrêté par le lead ».
process.env.TZ = 'Europe/Paris';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { runsDuCache, runsDuMoteur } from '../src/salle/salle-evenements.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import type { EtatMachine, Evenement, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { entreeDuLot } from './changelog-section.js';
import { tempDir } from './helpers.js';
import { runDistant } from './salle-helpers.js';
import { AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const PAGE = '../templates/salle/';
const { bandeauNonLues, etatsDeLaVue, ligneRepliee, titreReplies } = await import(`${PAGE}bord.mjs`);
const { abandonne, couleurAppareil, remplacant, sousEtiquette, surLaCarte } = await import(`${PAGE}disposition.mjs`);

const a = (hm: string, jour = 11) => new Date(`2026-12-${jour}T${hm}:00+01:00`);
const cle = (r: RunSalle) => `${r.projet}:${r.lot}`;
const ligne = (hm: string, type: string, m: string, lot: string, texte = '', jour = 11): Evenement =>
  ({ heure: a(hm, jour).toISOString(), type, machine: m, lot, texte, source: 'moteur' });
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
/** Ce que la vue affiche : le compteur « runs en vol », les avions du ciel (machine, lot, statut, contour), les lignes repliées et leur titre. */
function affiche({ v, ms }: { v: VueSalle; ms: number }) {
  const e = etatsDeLaVue(v, ms), tous = v.machines.flatMap((m) => m.runs);
  return { enVol: e.enVol,
    ciel: v.machines.flatMap((m) => surLaCarte(m, ms, tous).map((r: RunSalle) => `${m.nom} ${cle(r)} ${r.statut}${r.moteur ? ' contour' : ''}`)),
    replies: e.abandonnes.map((x: object) => ligneRepliee(x, ms)), titre: titreReplies(e.abandonnes) };
}
const SSH = new Error('ssh: connect to host tour port 22: Connection refused');

describe('L1126/t7 majeur 1 : un run en vol que rien ne prouve sort du ciel dès qu’un run plus récent de son lot existe, quelle que soit la machine', () => {
  const LANCE = ['08:00 LANCÉ tour cadence:L1'];

  it('scénario de la revue : tour injoignable, LANCÉ tour cadence:L1 à 08:00 ; à 10:00 le lead relance L1 à la main sur big (aucune ligne LANCÉ) — un seul avion, « runs en vol » 1, l’ancien replié « relancé à 10:00 »', async () => {
    const s = salle({ big: [], tour: SSH });
    // avant la relance : le run du journal vole, seul
    expect(affiche(await s.voir('09:59', LANCE))).toEqual({ enVol: 1, ciel: ['tour cadence:L1 vol contour'], replies: [], titre: '' });
    // t6 : deux avions pour un lot et « runs en vol » 2 jusqu'au lendemain 08:00
    const avant = await s.voir('09:59', LANCE);
    expect(bandeauNonLues(avant.v, avant.ms).map((b: { texte: string }) => b.texte)).toEqual(['non lue depuis 09:59 (ssh : ssh: connect to host tour port 22: Connection refused) — ses runs viennent du journal du moteur, dessinés en contour']);
    s.etat.big = [lu('b1', 'cadence:L1', '10:00')];
    const apres = await s.voir('10:01', LANCE);
    expect(affiche(apres)).toEqual({ enVol: 1, ciel: ['big cadence:L1 vol'],
      replies: [{ texte: 'cadence:L1 sur tour, relancé à 10:00' }], titre: '1 run arrêté' });
    // le bandeau de la machine ne promet plus d'avion en contour : il n'y en a plus dans le ciel
    expect(bandeauNonLues(apres.v, apres.ms).map((b: { texte: string }) => b.texte)).toEqual(['non lue depuis 09:59 (ssh : ssh: connect to host tour port 22: Connection refused)']);
  });

  it('l’autre côté : un run d’un autre lot, d’un autre projet, ou un run du même lot lancé AVANT lui ne le remplace pas — deux avions, « runs en vol » 2', async () => {
    for (const autre of [lu('b1', 'cadence:L2', '10:00'), lu('b1', 'atlas:L1', '10:00'), lu('b1', 'cadence:L1', '07:59')]) {
      const s = salle({ big: [autre], tour: SSH });
      expect(affiche(await s.voir('10:01', LANCE))).toEqual({ enVol: 2, ciel: [`big ${cle(autre)} vol`, 'tour cadence:L1 vol contour'], replies: [], titre: '' });
    }
  });

  it('le run plus récent peut être fini, ou n’être connu que par le journal (LANCÉ big à 10:00, big injoignable aussi) : l’ancien quitte le ciel de même', async () => {
    const s = salle({ big: [lu('b1', 'cadence:L1', '10:00', { statut: 'fini', fin: a('10:30').toISOString(), integre: 'abc1234' })], tour: SSH });
    const fini = affiche(await s.voir('10:40', LANCE));
    expect([fini.enVol, fini.ciel, fini.replies]).toEqual([0, [], [{ texte: 'cadence:L1 sur tour, relancé à 10:00' }]]);
    const s2 = salle({ big: SSH, tour: SSH });
    expect(affiche(await s2.voir('10:01', [...LANCE, '10:00 LANCÉ big cadence:L1']))).toEqual({ enVol: 1, ciel: ['big cadence:L1 vol contour'], replies: [], titre: '' });
  });

  it('le cache d’une machine injoignable suit la même règle ; deux runs LUS du même lot, eux, sont deux avions (rien ne dit que l’ancien est arrêté)', async () => {
    // tour lue à 08:05 (cadence:L1 lancé à 08:00, à la main), puis ssh en échec ; relancé à 10:00 sur big
    const s = salle({ big: [], tour: [lu('t1', 'cadence:L1', '08:00')] });
    await s.voir('08:05', []);
    s.etat.tour = SSH;
    expect(affiche(await s.voir('09:59', []))).toEqual({ enVol: 1, ciel: ['tour cadence:L1 vol'], replies: [], titre: '' });
    s.etat.big = [lu('b1', 'cadence:L1', '10:00')];
    const vu = affiche(await s.voir('10:01', []));
    expect([vu.enVol, vu.ciel, vu.titre]).toEqual([1, ['big cadence:L1 vol'], '1 run arrêté']);
    expect(vu.replies).toEqual([{ texte: 'cadence:L1 sur tour, relancé à 10:00 — nettoyer :', commande: 'cadence run --clore t1' }]);
    // les deux machines lues : deux runs vivants, deux avions
    const s2 = salle({ big: [lu('b1', 'cadence:L1', '10:00')], tour: [lu('t1', 'cadence:L1', '08:00')] });
    expect(affiche(await s2.voir('10:01', []))).toEqual({ enVol: 2, ciel: ['big cadence:L1 vol', 'tour cadence:L1 vol'], replies: [], titre: '' });
  });

  it('remplacant, cas par cas : en vol et vu par le moteur ou en cache, oui ; en vol et lu, non ; sans lot, non', () => {
    const neuf = lu('n', 'p:L1', '10:00'), vieux = lu('v', 'p:L1', '08:00');
    expect(remplacant({ ...vieux, moteur: true }, [neuf])).toBe(neuf);
    expect(remplacant({ ...vieux, cache: true }, [neuf])).toBe(neuf);
    expect(remplacant(vieux, [neuf])).toBeUndefined();
    expect(remplacant({ ...vieux, cache: true, lot: undefined }, [{ ...neuf, lot: undefined }])).toBeUndefined();
    expect(remplacant({ ...neuf, moteur: true }, [vieux])).toBeUndefined(); // plus ancien que lui : pas une relance
  });
});

describe('L1126/t7 majeur 2 : le journal du moteur l’emporte sur le cache d’une machine injoignable ; jamais « bloqué » par l’âge', () => {
  /** tour lue à 08:05 avec p:L1 lancé à 08:00 (son LANCÉ est au journal), puis le ssh échoue. */
  const lueUneFois = async (journal: string[], run = lu('t1', 'p:L1', '08:00')) => {
    const s = salle({ big: [], tour: [run] });
    await s.voir('08:05', journal);
    s.etat.tour = SSH;
    return s;
  };
  const LANCE = '08:00 LANCÉ tour p:L1';

  it('scénario de la revue : cache lu à 08:05, puis ssh en échec — à 08:25, 09:40 et 23 h 50 après, le run est en vol, jamais rouge ; la machine, elle, dit « non lue depuis 08:05 »', async () => {
    const s = await lueUneFois([LANCE]);
    for (const [hm, jour] of [['08:24', 11], ['08:25', 11], ['09:40', 11], ['07:50', 12]] as const) {
      const vue = await s.voir(hm, [LANCE], jour), r = vue.v.machines[1]!.runs[0]!;
      expect(affiche(vue)).toEqual({ enVol: 1, ciel: ['tour p:L1 vol'], replies: [], titre: '' }); // t6 : « bloqué · sans événement depuis 20 min » dès 08:25
      expect([r.statut, r.raison, r.cache, r.etapes.some((e) => e.etat === 'rouge'), sousEtiquette(r, vue.ms, vue.v.machines[1]!.lu)]).toEqual(['vol', '', true, false, '']);
      expect(couleurAppareil(r, 'Code', true)).toBe('--dim'); // grisé (« vu à 08:05 »), pas rouge
      expect(vue.v.evenements.filter((e) => e.type === 'bloque')).toEqual([]);
      expect(bandeauNonLues(vue.v).map((b: { texte: string }) => b.texte)).toEqual(['non lue depuis 08:05 (ssh : ssh: connect to host tour port 22: Connection refused)']);
    }
  });

  it('24 h après son dernier signe de vie (08:01), il quitte le ciel et « runs en vol » pour la ligne repliée — replié, pas « bloqué »', async () => {
    const s = await lueUneFois([LANCE]);
    const avant = await s.voir('08:00', [], 12), apres = await s.voir('08:02', [], 12);
    expect([affiche(avant).enVol, affiche(apres).enVol, affiche(apres).ciel]).toEqual([1, 0, []]);
    expect(apres.v.machines[1]!.runs[0]!.statut).toBe('vol');
    expect(affiche(apres).replies).toEqual([{ texte: 'p:L1 sur tour, sans bouger depuis 24 h 01 — nettoyer :', commande: 'cadence run --clore t1' }]);
    expect(abandonne({ ...apres.v.machines[1]!.runs[0]!, cache: undefined }, apres.ms)).toBe(false); // lu sur sa machine, un run en vol ne se replie jamais par l'âge
  });

  it.each(['FINI tour p:L1 fini rc=integre', 'INTÉGRÉ-AUTO p:L1 : conforme, sur main', 'A_REVOIR tour p:L1 : 3 commit(s) gardés'])('« %s » au journal retire le run resté en cache (t6 : il restait rouge jusqu’au repli de 24 h)', async (fin) => {
    const s = await lueUneFois([LANCE]);
    expect(affiche(await s.voir('09:44', [LANCE])).ciel).toEqual(['tour p:L1 vol']);
    const vue = await s.voir('09:46', [LANCE, `09:45 ${fin}`]);
    expect(affiche(vue)).toEqual({ enVol: 0, ciel: [], replies: [], titre: '' });
    expect(vue.v.machines[1]!.runs).toEqual([]);
  });

  it('l’autre côté : la fin d’un autre lot, d’une autre machine, ou écrite avant son lancement, ne le retire pas ; une étape ou une REVUE le date seulement', async () => {
    for (const autre of ['09:45 FINI tour p:L2 fini', '09:45 FINI big p:L1 fini', '07:59 FINI tour p:L1 fini']) {
      const s = await lueUneFois([LANCE]);
      expect(affiche(await s.voir('09:46', [autre, LANCE].sort())).ciel).toEqual(['tour p:L1 vol']);
    }
    const s = await lueUneFois([LANCE]), vue = await s.voir('09:46', [LANCE, '09:30 REVUE p:L1 (tour/L1 abc) : conforme']);
    expect(vue.v.machines[1]!.runs.map((r) => [r.statut, r.dernier])).toEqual([['vol', a('09:30').toISOString()]]);
  });

  it('variante de la revue : cache lu à 07:52 sans fin, RELANCE à 07:54, LANCÉ à 07:55 — la relance n’est plus masquée : un avion, celui de 07:55, en contour', async () => {
    const journal = ['07:40 LANCÉ tour p:L1', '07:54 RELANCE tour p:L1 : arrêté sans commit (rc=1), relancé au prochain passage', '07:55 LANCÉ tour p:L1'];
    const s = salle({ big: [], tour: [lu('t1', 'p:L1', '07:40')] });
    await s.voir('07:52', journal.slice(0, 1));
    s.etat.tour = SSH;
    const vue = await s.voir('08:00', journal);
    expect(affiche(vue)).toEqual({ enVol: 1, ciel: ['tour p:L1 vol contour'], replies: [], titre: '' });
    expect(vue.v.machines[1]!.runs.map((r) => [r.id, r.debut])).toEqual([[`moteur ${a('07:55').toISOString()} p:L1`, a('07:55').toISOString()]]);
    // sans la ligne RELANCE (seul le LANCÉ de 07:55, 15 min après le lancement lu) : même vue
    expect(affiche(await s.voir('08:00', [journal[0]!, journal[2]!])).ciel).toEqual(['tour p:L1 vol contour']);
  });

  it('second avis : cache du run de 08:00, FINI à 08:02, relance à 08:06 — l’ancien est retiré, la relance vole (elle était masquée par la marge de 10 min)', async () => {
    const s = await lueUneFois([LANCE]), vue = await s.voir('08:10', [LANCE, '08:02 FINI tour p:L1 fini rc=1', '08:06 LANCÉ tour p:L1']);
    expect(affiche(vue)).toEqual({ enVol: 1, ciel: ['tour p:L1 vol contour'], replies: [], titre: '' });
    expect(vue.v.machines[1]!.runs.map((r) => r.debut)).toEqual([a('08:06').toISOString()]);
  });

  it('la ligne LANCÉ du run lui-même (de 10 min avant son lancement à 1 min après) n’est pas une relance : il reste, une fois, plein', async () => {
    for (const hm of ['07:51', '08:00', '08:01']) { // le run est lancé à 08:00:00
      const s = await lueUneFois([`${hm} LANCÉ tour p:L1`]), vue = await s.voir('08:30', [`${hm} LANCÉ tour p:L1`]);
      expect(affiche(vue).ciel).toEqual(['tour p:L1 vol']);
      expect(vue.v.machines[1]!.runs.map((r) => r.id)).toEqual(['t1']);
    }
    // les deux bornes de l'autre côté : 11 min avant, c'est la ligne d'un run d'avant (il reste, daté de rien) ; 2 min après, une relance
    const cache = [{ ...lu('t1', 'p:L1', '08:00'), machine: 'tour', cache: true }];
    expect(runsDuCache('tour', [ligne('07:49', 'lancé', 'tour', 'p:L1')], cache).map((r) => r.id)).toEqual(['t1']);
    expect(runsDuCache('tour', [ligne('08:02', 'lancé', 'tour', 'p:L1')], cache)).toEqual([]);
  });

  it('un mot du moteur pour un run en vol du cache : ÉCHEC le bloque (par ce mot, depuis cette ligne), QUESTION le fait attendre ; un run lancé à la main (sans LANCÉ) suit les lignes écrites après son lancement', async () => {
    const s = await lueUneFois([LANCE]), echec = await s.voir('09:10', [LANCE, '09:00 ÉCHEC tour p:L1 : porte rouge']);
    const r = echec.v.machines[1]!.runs[0]!;
    expect([r.statut, r.raison, r.dernier, sousEtiquette(r, echec.ms)]).toEqual(['bloque', 'échec écrit par le moteur : porte rouge', a('09:00').toISOString(), 'bloqué depuis 10 min']);
    expect(r.etapes.filter((e) => e.etat === 'rouge').map((e) => e.nom)).toEqual(['Session']);
    const question = await s.voir('09:10', [LANCE, '09:00 QUESTION tour p:L1 : quelle base ?']);
    expect(question.v.machines[1]!.runs.map((x) => [x.statut, x.raison])).toEqual([['attend', 'question posée']]);
    const main = await lueUneFois([]);
    expect(affiche(await main.voir('09:10', ['09:00 FINI tour p:L1 fini rc=integre']))).toEqual({ enVol: 0, ciel: [], replies: [], titre: '' });
  });

  it('runsDuCache ne touche que les runs marqués `cache` : un run fini (non marqué), un run sans lot, un run d’une machine lue restent tels quels', () => {
    const fini = ligne('09:00', 'fini', 'tour', 'p:L1'), r = { ...lu('t1', 'p:L1', '08:00'), machine: 'tour' };
    expect(runsDuCache('tour', [fini], [r])).toEqual([r]);
    expect(runsDuCache('tour', [fini], [{ ...r, cache: true, lot: undefined }]).length).toBe(1);
    expect(runsDuCache('tour', [fini], [{ ...r, cache: true }])).toEqual([]);
    // un run déjà bloqué ou en attente dans le cache garde son état lu, mais une fin ou une relance le retire aussi
    const bloque = { ...r, cache: true, statut: 'bloque' as const, raison: 'porte rouge, corrections épuisées' };
    expect(runsDuCache('tour', [ligne('09:00', 'question', 'tour', 'p:L1')], [bloque]).map((x) => [x.statut, x.raison])).toEqual([['bloque', 'porte rouge, corrections épuisées']]);
    expect(runsDuCache('tour', [ligne('09:00', 'lancé', 'big', 'p:L1')], [bloque])).toEqual([]);
  });

  it('une machine lue ne reçoit ni marque `cache` ni run du journal : son run en vol, que le journal dit FINI, reste ce que sa machine dit', async () => {
    const s = salle({ big: [], tour: [lu('t1', 'p:L1', '08:00')] });
    const vue = await s.voir('09:46', [LANCE, '09:45 FINI tour p:L1 fini']);
    expect(vue.v.machines[1]!.runs.map((r) => [r.id, r.statut, r.cache])).toEqual([['t1', 'vol', undefined]]);
  });

  it('le code ne porte plus la règle d’âge : salle-fige.ts ne fabrique aucun « bloque », aLInstant ne reçoit plus bloqueApres', () => {
    const fige = readFileSync(join(import.meta.dirname, '..', 'src', 'salle', 'salle-fige.ts'), 'utf8');
    expect(fige).not.toMatch(/runsPerimes|statut: 'bloque'|sans événement/);
    expect(fige).toMatch(/export function aLInstant\(lue: MachineSalle \| undefined, suivi: SuiviLu \| undefined, t: Date\)/);
  });
});

describe('L1126/t7 mineur 3 : la clé d’une ligne inclut sa machine', () => {
  it('deux LANCÉ du même lot, à la même minute, même texte, sur tour puis big (toutes deux non lues) : deux lignes au fil, deux lancés, l’avion est sur big', async () => {
    const s = salle({ big: SSH, tour: SSH }), vue = await s.voir('08:10', ['08:00 LANCÉ tour p:L1', '08:00 LANCÉ big p:L1']);
    expect(affiche(vue)).toEqual({ enVol: 1, ciel: ['big p:L1 vol contour'], replies: [], titre: '' }); // t6 : fusionnées, l'avion restait sur tour
    expect(vue.v.evenements.filter((e) => e.type === 'lancé').map((e) => e.machine).sort()).toEqual(['big', 'tour']);
    expect(vue.v.compteurs!.lances).toBe(2);
  });

  it('l’autre côté : la même ligne écrite deux fois (un journal lu par deux chemins) reste une ligne, un lancé', async () => {
    const s = salle({ big: SSH, tour: SSH }), vue = await s.voir('08:10', ['08:00 LANCÉ tour p:L1', '08:00 LANCÉ tour p:L1']);
    expect([vue.v.evenements.filter((e) => e.type === 'lancé').length, vue.v.compteurs!.lances, affiche(vue).ciel]).toEqual([1, 1, ['tour p:L1 vol contour']]);
  });
});

describe('L1126/t7 mineur 4 : un run du moteur replié dit ce qu’on sait de lui', () => {
  const lance = ligne('08:00', 'lancé', 'tour', 'p:L1');
  const replie = (r: RunSalle, tous: RunSalle[], t: Date) => { const e = etatsDeLaVue({ machines: [{ nom: 'tour', runs: tous }] }, t.getTime()); return { lignes: e.abandonnes.map((x: object) => ligneRepliee(x, t.getTime())), titre: titreReplies(e.abandonnes) }; };

  it('relancé : « relancé à HH:MM », sans commande, compté « arrêté » (t6 : « run du moteur sans fin écrite — vérifier »)', () => {
    const [r] = runsDuMoteur('tour', [lance], []), neuf = { ...lu('b1', 'p:L1', '10:00'), machine: 'big' };
    expect(replie(r!, [r!, neuf], a('10:05'))).toEqual({ lignes: [{ texte: 'p:L1 sur tour, relancé à 10:00' }], titre: '1 run arrêté' });
  });

  it('arrêté par le lead (« ARRÊT … par le lead ») : « arrêté par le lead » une fois replié ; un autre ARRÊT, ou un run sans fin, garde « sans fin écrite — vérifier »', () => {
    const [lead] = runsDuMoteur('tour', [lance, ligne('08:30', 'arrêt', 'tour', 'p:L1', 'arrêté par le lead')], []);
    expect(replie(lead!, [lead!], a('08:31', 12))).toEqual({ lignes: [{ texte: 'p:L1 sur tour, arrêté par le lead' }], titre: '1 run arrêté' });
    expect(replie(lead!, [lead!], a('08:29', 12)).lignes).toEqual([]); // avant 24 h : rouge dans le ciel, pas replié
    const [sigterm] = runsDuMoteur('tour', [lance, ligne('08:30', 'arrêt', 'tour', 'p:L1', 'SIGTERM reçu')], []);
    expect(replie(sigterm!, [sigterm!], a('08:31', 12))).toEqual({ lignes: [{ texte: 'p:L1 sur tour, run du moteur sans fin écrite — vérifier sur tour' }], titre: '1 run du moteur sans fin écrite' });
    const [echec] = runsDuMoteur('tour', [lance, ligne('08:30', 'échec', 'tour', 'p:L1', 'tué par le lead')], []); // un ÉCHEC n'est pas un ARRÊT
    expect(replie(echec!, [echec!], a('08:31', 12)).titre).toBe('1 run du moteur sans fin écrite');
    const [muet] = runsDuMoteur('tour', [lance], []);
    expect(replie(muet!, [muet!], a('08:01', 12)).titre).toBe('1 run du moteur sans fin écrite');
    expect(replie(muet!, [muet!, lead!], a('08:31', 12)).titre).toBe('1 run arrêté · 1 run du moteur sans fin écrite');
  });
});

it('docs/salle.md et le changelog disent la règle de t7', () => {
  const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'salle.md'), 'utf8').replace(/\s+/g, ' ');
  expect(doc).toMatch(/are never « bloqué » for their age/);
  expect(doc).toMatch(/the engine's log wins over what is left of its last read/);
  expect(doc).toMatch(/« relancé à HH:MM »/);
  expect(doc).toMatch(/« arrêté par le lead »/);
  expect(doc).not.toMatch(/also on a frozen or unreachable machine, counted by the room/);
  expect(doc).not.toMatch(/a run in flight is « bloqué » \(« sans événement depuis N min »\), since its machine/);
  const entree = entreeDuLot(join(import.meta.dirname, '..'), 'L1126');
  expect(entree).toMatch(/pass t7/);
  expect(entree).toMatch(/no longer turned « bloqué » after `bloqueApres` minutes/);
  expect(entree).toMatch(/« relancé à HH:MM »/);
});

describe.skipIf(!AVEC_CHROME)('L1126/t7 la page, à 1440 px', () => {
  const lire = (n: { eval: <T>(s: string) => Promise<T> }) => n.eval<{ enVol: string; avions: [string, string, boolean][]; replies: string[]; titre: string; nonlues: string; marges: string }>(`(() => ({
    enVol: document.getElementById('enVol').textContent,
    avions: [...document.querySelectorAll('#avions .appareil')].map((g) => [g.querySelector('[data-etiquette]').textContent, g.dataset.statut, g.classList.contains('contour')]),
    titre: document.querySelector('#abandonnes').hidden ? '' : document.querySelector('#abandonnes summary').textContent,
    replies: document.querySelector('#abandonnes').hidden ? [] : [...document.querySelectorAll('#abandonnes li')].map((li) => li.textContent),
    nonlues: document.getElementById('nonlues').hidden ? '' : document.getElementById('nonlues').textContent,
    marges: document.getElementById('carte').textContent }))()`);
  const capture = async (n: { capture: () => Promise<string> }, nom: string) => {
    if (!process.env.SALLE_CAPTURES) return;
    mkdirSync(process.env.SALLE_CAPTURES, { recursive: true });
    writeFileSync(join(process.env.SALLE_CAPTURES, nom), Buffer.from(await n.capture(), 'base64'));
  };

  it('relance à la main sur une autre machine : avant, un avion en contour sur tour et « 1 » en vol ; après, un seul avion (big), « 1 » en vol, l’ancien sous le ciel « relancé à 10:00 »', async () => {
    const s = salle({ big: [], tour: SSH }), journal = ['08:00 LANCÉ tour cadence:L1'];
    const { n, pousser } = await pageDeVues(1440, (await s.voir('09:59', journal)).v, fermer);
    const avant = await lire(n);
    expect([avant.enVol, avant.avions, avant.replies]).toEqual(['1', [['cadence:L1 · vu par le moteur, dernière ligne il y a 1 h 59', 'vol', true]], []]);
    expect([/dessinés en contour/.test(avant.nonlues), /runs du journal du moteur/.test(avant.marges)]).toEqual([true, true]);
    s.etat.big = [lu('b1', 'cadence:L1', '10:00')];
    await pousser((await s.voir('10:01', journal)).v);
    const apres = await lire(n);
    expect([apres.enVol, apres.avions, apres.titre, apres.replies]).toEqual(['1', [['cadence:L1', 'vol', false]], '1 run arrêté', ['cadence:L1 sur tour, relancé à 10:00']]);
    // la légende suit le rendu : plus aucun avion en contour sur tour, donc plus de « runs du journal du moteur » ni de « dessinés en contour »
    expect([/dessinés en contour/.test(apres.nonlues), /runs du journal du moteur/.test(apres.marges), /tour.*non lue depuis 09:59/.test(apres.nonlues)]).toEqual([false, false, true]);
    await capture(n, 'salle-t7-relance-autre-machine-1440.png');
  }, 90_000);

  it('cache lu puis ssh en échec, 100 min plus tard : l’avion n’est pas rouge, la machine dit « non lue depuis 08:05 » ; le FINI du journal le retire ; cache périmé puis RELANCE et LANCÉ : l’avion de la relance, en contour', async () => {
    const LANCE = '08:00 LANCÉ tour p:L1', s = salle({ big: [], tour: [lu('t1', 'p:L1', '08:00')] });
    await s.voir('08:05', [LANCE]);
    s.etat.tour = SSH;
    const { n, pousser } = await pageDeVues(1440, (await s.voir('09:40', [LANCE])).v, fermer);
    const vu = await lire(n);
    expect([vu.enVol, vu.avions, vu.replies]).toEqual(['1', [['p:L1', 'vol', false]], []]);
    expect(vu.nonlues).toMatch(/tour.*non lue depuis 08:05/);
    expect(vu.marges).toMatch(/non lue depuis 08:05/);
    expect(await n.eval<number>(`document.querySelectorAll('#avions .appareil[data-statut="bloque"]').length`)).toBe(0);
    await capture(n, 'salle-t7-cache-ssh-en-echec-1440.png');
    await pousser((await s.voir('09:46', [LANCE, '09:45 FINI tour p:L1 fini rc=integre'])).v);
    const fini = await lire(n);
    expect([fini.enVol, fini.avions, fini.replies]).toEqual(['0', [], []]);
    await pousser((await s.voir('09:50', [LANCE, '09:45 RELANCE tour p:L1 : arrêté sans commit (rc=1), relancé au prochain passage', '09:48 LANCÉ tour p:L1'])).v);
    const relance = await lire(n);
    expect([relance.enVol, relance.avions]).toEqual(['1', [['p:L1 · vu par le moteur, dernière ligne il y a 2 min', 'vol', true]]]);
    expect(relance.marges).toMatch(/runs du journal du moteur/);
    await capture(n, 'salle-t7-cache-puis-relance-1440.png');
  }, 90_000);
});
