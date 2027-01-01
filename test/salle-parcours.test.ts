// L1347 : ce que le serveur de la salle ajoute à la vue (docs/salle.md, « Places »), sur le jeu figé test/fixtures/salle-places et de bout en bout.
process.env.TZ = 'Europe/Paris';
import { appendFileSync, mkdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigSalle } from '../src/salle/salle-config.js';
import { suiviDuParcours } from '../src/salle/salle-parcours.js';
import { messageDeVie, sansHeure, serveurSalle } from '../src/salle/salle-serveur.js';
import { lireJournal } from '../src/salle/salle-sources.js';
import type { EtatMachine, VueSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';
import { composerJeu, DOSSIER_JEU, HEURE_JEU, HISTOIRES } from './salle-jeu-fige.js';
import { serveurDeVues } from './salle-navigateur.js';

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });
const clair = (s: string) => s.replace(/\u00a0/g, ' ');

describe('le jeu figé', () => {
  it('la vue composée par le vrai serveur est celle du fichier ; 9 cartes, 6 entrées à regarder, comptées à la main', async () => {
    const { vue: v, histoires } = await composerJeu(Object.keys(HISTOIRES));
    await expect(`${JSON.stringify(v, null, 1)}\n`).toMatchFileSnapshot(join(DOSSIER_JEU, 'vue.json'));
    await expect(`${JSON.stringify(histoires, null, 1)}\n`).toMatchFileSnapshot(join(DOSSIER_JEU, 'histoires.json'));
    const cartes = v.lots!.filter((l) => l.colonne !== 'integres');
    expect(cartes.map((l) => [l.lot, l.colonne, l.signe ?? '', clair(l.note ?? '')]).sort()).toEqual([
      ['B31', 'code', 'entrop', 'en trop'], ['B32', 'correction', '', '1 refus'], ['B34', 'relecture', '', 'par sonnet'], ['B35', 'entree', 'ratee', 'ratée'],
      ['L201', 'code', '', ''], ['L202', 'tests', '', ''], ['L203', 'code', 'question', 'question'], ['L204', 'code', 'lu', 'lu à 12 h 58'], ['L210 + 2', 'code', '', ''],
    ]);
    expect(v.lots!.find((l) => l.cle === 'alpha:L210')!.lots).toEqual(['L210', 'L211', 'L212']);
    expect(v.afaire).toMatchObject({ n: 13, lots: [{ cle: 'alpha:L220' }, { cle: 'beta:B40' }], lue: HEURE_JEU.toISOString() });
    expect([v.phrase!.etat, clair(v.phrase!.detail)]).toEqual(['coince', '1 machine muette, le reste avance']);
    expect(v.regarder!.map((e) => [e.niveau, e.sujet, clair(e.texte).slice(0, 60)])).toEqual([
      ['rouge', 'est', 'ne répond plus depuis 12 h 58, ses lots sont montrés tels qu'], ['jaune', 'L203', '« La légende reste-t-elle ouverte sur un téléphone ? Ouverte'],
      ['jaune', 'Question', 'Le rapport du mois part-il à tous les lecteurs, ou aux seuls'], ['jaune', 'B35', 'conforme mais resté dehors, 3 h 33'],
      ['jaune', 'beta', 'mise en ligne bloquée : porte rouge au sha 811b941a0'], ['jaune', 'nord', '4 lots pour 3 places'],
    ]);
    expect(v.moyennes).toBeNull();
  });

  it('servi aux tests de la page : la vue, un signe de vie toutes les 5 s, l’histoire de chaque lot ; un lot inconnu : 404', async () => {
    const s = await serveurDeVues({ histoires: HISTOIRES, vieMs: 20 });
    fermer.push(s.fermer);
    s.pousser({ maintenant: HEURE_JEU.toISOString() } as VueSalle);
    const lecteur = (await fetch(`${s.url}flux`)).body!.getReader(), dec = new TextDecoder();
    let recu = '';
    while ((recu.match(/event: vie/g) ?? []).length < 2) recu += dec.decode((await lecteur.read()).value);
    await lecteur.cancel();
    expect(recu.split('\n\n')[1]).toBe(messageDeVie({ maintenant: HEURE_JEU.toISOString() }).trimEnd());
    const histoire = (cle: string) => fetch(`${s.url}histoire?lot=${encodeURIComponent(cle)}`);
    expect(await (await histoire('alpha:L202')).json()).toEqual(HISTOIRES['alpha:L202']);
    expect([(await histoire('alpha:L999')).status, (await fetch(`${s.url}histoire`)).status]).toEqual([404, 404]);
  });
});

/** Une salle sur de vrais fichiers : une machine lue par commande, un journal, une heure qu'on avance. */
function salle(journal: string, etat: () => Partial<EtatMachine> = () => ({})) {
  const d = realpathSync(tempDir()), fichier = join(d, 'moteur.log');
  writeFileSync(fichier, journal);
  let t = new Date('2026-12-30T18:00:00');
  const config: ConfigSalle = { machines: [{ nom: 'tour', libelle: '', lire: 'commande', commande: 'x' }], sources: [{ nom: 'moteur', fichier }], bloqueApresMin: 20, port: 0, fichier: null };
  const s = serveurSalle({ config, dossiers: [], projets: [join(d, 'alpha')], env: {}, maintenant: () => t, compterCommits: async () => 0, lirePlan: () => null,
    lireDistante: async () => ({ lu: t.toISOString(), runs: [], ...etat() }) });
  fermer.push(s.fermer);
  return { s, d, fichier, a: (h: string) => { t = new Date(h); }, lire: async () => { await s.relireDistantes(); return s.relire(); } };
}
const places = (v: VueSalle) => v.lots!.map((l) => `${l.cle} ${l.colonne}`);

describe('de bout en bout', () => {
  it('une source qui ne se lit plus : ses dernières lignes placent encore les lots, à côté de son entrée rouge ; relue, l’entrée part', async () => {
    const r = salle('2026-12-30 17:30 A_REVOIR tour alpha:L1 : 3 commit(s) gardés\n');
    expect(places(await r.lire())).toEqual(['alpha:L1 relecture']);
    utimesSync(r.fichier, new Date('2026-12-30T17:30:00'), new Date('2026-12-30T17:30:00')); // écrit avant l'heure de la salle, comme en vrai
    await r.lire();
    rmSync(r.fichier);
    mkdirSync(r.fichier); // un dossier à sa place : illisible
    const v = await r.lire();
    expect([places(v), v.regarder!.map((e) => [e.niveau, e.sujet]), v.phrase!.etat]).toEqual([['alpha:L1 relecture'], [['rouge', 'moteur']], 'coince']);
    rmSync(r.fichier, { recursive: true });
    writeFileSync(r.fichier, '2026-12-30 17:40 INTÉGRÉ alpha:L1 : clos\n');
    const relue = await r.lire();
    expect([places(relue), relue.regarder]).toEqual([['alpha:L1 integres'], []]);
  });

  it('une ligne ajoutée déplace le lot à la lecture suivante ; à minuit les intégrés repartent de zéro', async () => {
    const r = salle('2026-12-30 17:30 REVUE alpha:L1 : conforme → x.md\n');
    expect((await r.lire()).totaux).toMatchObject({ entree: { n: 1 }, integres: 0 });
    appendFileSync(r.fichier, '2026-12-30 17:59 INTÉGRÉ-AUTO alpha:L1 : clos\n');
    expect((await r.lire()).totaux).toMatchObject({ entree: { n: 0 }, integres: 1 });
    r.a('2026-12-31T00:01:00');
    expect((await r.lire()).totaux).toMatchObject({ entree: { n: 0 }, integres: 0 });
  });

  it('une ligne exportée par une autre machine, à plus de 5 min dans le futur, est ignorée partout ; à 5 min, non', async () => {
    const ligne = (h: string, lot: string) => lireJournal(`${h} A_REVOIR tour alpha:${lot} : x\n`, { maintenant: new Date('2026-12-30T20:00:00'), source: 'moteur' });
    const r = salle('', () => ({ evenements: [...ligne('2026-12-30 18:05', 'L1'), ...ligne('2026-12-30 18:06', 'L2')] }));
    const v = await r.lire();
    expect([places(v), v.evenements.map((e) => e.lot)]).toEqual([['alpha:L1 relecture'], ['alpha:L1']]);
  });

  it('la question entière est dans « À regarder », pas dans les runs de la vue', async () => {
    const entiere = `Quel port, ${'x'.repeat(300)}`;
    const r = salle('', () => ({ runs: [{ id: 'r1', projet: 'alpha', lot: 'L1', demande: '', machine: 'tour', statut: 'attend', raison: 'question posée', etape: 'Session', etapes: [],
      debut: '2026-12-30T16:00:00.000Z', dernier: '2026-12-30T16:30:00.000Z', question: 'Quel port ? (question entière : /x/r1.json)', questionEntiere: entiere }] }));
    const v = await r.lire();
    expect(JSON.stringify(v).split(entiere)).toHaveLength(2);
    expect(v.regarder![0]!.texte).toContain(entiere);
  });
});

describe('L1382 : l’histoire d’un lot, servie', () => {
  const PASSE = { id: 'p1', projet: 'alpha', lot: 'L1', lots: ['L1', 'L2'], debut: '2026-12-30T15:00:00.000Z', fin: '2026-12-30T15:40:00.000Z', etat: 'integre', cout: 1.5,
    passages: [{ nom: 'Session', debut: '2026-12-30T15:00:00.000Z', fin: '2026-12-30T15:30:00.000Z' }, { nom: 'Porte', debut: '2026-12-30T15:30:00.000Z', fin: '2026-12-30T15:40:00.000Z' }] };
  const JOURNAL = '2026-12-30 16:00 LANCÉ tour alpha:L1\n2026-12-30 16:40 INTÉGRÉ alpha:L1 : clos\n';
  const demander = async (r: ReturnType<typeof salle>) => {
    const url = await r.s.ecouter(0);
    await r.lire();
    return async (q: string) => { const x = await fetch(`${url}histoire${q}`); return { code: x.status, corps: await x.json() as Record<string, unknown> }; };
  };
  it('200 : le lot, et celui que porte sa fournée sous son propre nom ; 404 : un lot dont rien n’est lu, ou aucun lot', async () => {
    const r = salle(JOURNAL, () => ({ passes: [PASSE] })), d = await demander(r);
    const attendu = { projet: 'alpha', titre: '', lots: ['L1', 'L2'], total: { duree: 40, cout: 1.5, auMoins: false },
      passages: [{ etape: 'code', debut: PASSE.debut, fin: '2026-12-30T15:30:00.000Z', cout: 1.5 }, { etape: 'tests', debut: '2026-12-30T15:30:00.000Z', fin: PASSE.fin }] };
    expect([await d('?lot=alpha%3AL1'), await d('?lot=alpha%3AL2')]).toEqual([{ code: 200, corps: { cle: 'alpha:L1', lot: 'L1', ...attendu } }, { code: 200, corps: { cle: 'alpha:L2', lot: 'L2', ...attendu } }]);
    expect([await d('?lot=alpha%3AL9'), await d(''), await d('?lot=__proto__')]).toEqual(Array(3).fill({ code: 404, corps: { erreur: 'lot inconnu' } }));
  });
  it('503 et la raison, quand rien n’est lu et qu’une machine ne répond plus ; ce qu’elle a déjà rendu reste servi, et hors de la vue', async () => {
    let coupee = false;
    const r = salle(JOURNAL, () => { if (coupee) throw new Error('ssh : délai dépassé'); return { passes: [PASSE] }; }), d = await demander(r);
    coupee = true;
    const v = await r.lire();
    expect(v.machines[0]!.erreur).toContain('ssh : délai dépassé');
    expect(await d('?lot=alpha%3AL9')).toEqual({ code: 503, corps: { erreur: v.machines[0]!.erreur } });
    expect((await d('?lot=alpha%3AL1')).corps.total).toEqual({ duree: 40, cout: 1.5, auMoins: false });
    expect([JSON.stringify(v).includes('passes'), v.chiffres!.integres.n, v.chiffres!.couts]).toEqual([false, 2, { code: { total: 1.5, lots: 2, sans: 0 } }]);
  });
  it('un run qui passe à ses Tests se voit à la lecture suivante, dans la même minute', async () => {
    const session = { nom: 'Session', debut: '2026-12-30T16:30:00.000Z' }, porte = { nom: 'Porte', debut: '2026-12-30T16:50:00.000Z' };
    let passages: object[] = [session];
    const r = salle('', () => ({ runs: [{ id: 'r1', projet: 'alpha', lot: 'L1', demande: 'Lot L1', machine: 'tour', statut: 'vol', raison: '', etape: 'Session', etapes: [], passages, debut: session.debut, dernier: session.debut }] as never }));
    utimesSync(r.fichier, new Date(session.debut), new Date(session.debut)); // au repos : rien d'autre que le run ne change
    const d = await demander(r);
    const etapes = async () => { await r.lire(); return ((await d('?lot=alpha%3AL1')).corps.passages as { etape: string }[]).map((p) => p.etape); };
    expect(await etapes()).toEqual(['code']);
    passages = [{ ...session, fin: porte.debut }, porte];
    r.a('2026-12-30T18:00:10');
    expect(await etapes()).toEqual(['code', 'tests']);
  });
  it('une machine d’une version plus ancienne, sans passes : le coût est inconnu, pas nul', async () => {
    const r = salle(JOURNAL), v = await r.lire();
    expect([v.chiffres!.couts, v.chiffres!.integres.n]).toEqual([{ code: { total: 0, lots: 0, sans: 1 } }, 1]);
  });
});

describe('au repos, rien n’est recompté ni poussé', () => {
  const vide = (maintenant: Date): VueSalle => ({ maintenant: maintenant.toISOString(), machines: [], evenements: [], projets: [], bloqueApresMin: 20 });
  it('un plan est relu au plus toutes les 10 s', () => {
    const parcours = suiviDuParcours(), t0 = new Date('2026-12-30T18:00:00').getTime(), lus: number[] = [];
    const evs = lireJournal('2026-12-30 17:30 A_REVOIR alpha:L1 : x\n', { maintenant: new Date(t0), source: 'moteur' });
    for (const s of [0, 2, 9, 10, 12]) {
      const maintenant = new Date(t0 + s * 1000);
      parcours(vide(maintenant), { lignes: [evs], avecSources: true, noms: { connus: ['alpha'] }, projets: ['/x/alpha'], lirePlan: () => { lus.push(s); return null; }, maintenant });
    }
    expect(lus).toEqual([0, 10]);
  });
  it('deux projets du même nom : aucun plan n’est lu, on ne devine pas', () => {
    const maintenant = new Date('2026-12-30T18:00:00'), evs = lireJournal('2026-12-30 17:30 A_REVOIR alpha:L1 : x\n', { maintenant, source: 'moteur' });
    const v = suiviDuParcours()(vide(maintenant), { lignes: [evs], avecSources: true, noms: { connus: ['alpha'] }, projets: ['/x/alpha', '/y/alpha'], maintenant,
      lirePlan: () => { throw new Error('lu'); } });
    expect(places(v)).toEqual(['alpha:L1 relecture']);
  });
  it('l’heure de lecture de la file ne pousse pas une vue ; sa valeur, si', () => {
    const v = (lue: string, n: number) => sansHeure({ ...vide(new Date()), afaire: { n, lots: [], lue, entiere: true } });
    expect(v('a', 3)).toBe(v('b', 3));
    expect(v('a', 3)).not.toBe(v('a', 4));
  });
});
