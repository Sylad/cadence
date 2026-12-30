// L1126/t1, passe 4 — revue du 10-12 21 h 42 (.cadence/revues/cadence-L1126_t1.md) : un test par défaut, chacun des deux côtés de sa règle.
// - majeur 1 : un fichier d'état qui n'est plus réécrit — la machine est dite figée depuis l'heure de son instantané, ses runs ne restent pas
//   « en vol » sans fin ;
// - majeur 2 : une étape de source sans machine va à un seul run, toutes machines confondues ;
// - mineur 4 : une heure sans date écrite par une horloge en avance, lue juste avant minuit ;
// - mineur 5 : une étiquette ne passe ni sous un appareil voisin ni sous ce qui l'entoure ; coupée, elle dit son texte entier au survol.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { FIGE_APRES_MS } from '../src/salle/salle-fige.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import { heureDe, lireJournal } from '../src/salle/salle-sources.js';
import type { EtatMachine, MachineSalle, RunSalle, VueSalle } from '../src/salle/salle-types.js';
// @ts-expect-error module de la page, sans déclaration de types
import { abandonne, boitesAppareils, boitesEtiquettes, depuisLe, disposerCarte, lueA, recouvre, sousEtiquette, texteLueA } from '../templates/salle/disposition.mjs';
import { tempDir } from './helpers.js';
import { runDistant } from './salle-helpers.js';
import { auRepos, AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });
const attendre = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const config = (machines: MachineConfig[], sources: ConfigSalle['sources'] = []): ConfigSalle => ({ machines, sources, bloqueApresMin: 20, port: 0, fichier: null });
const T0 = Date.parse('2026-12-10T15:00:00.000Z');
/** `n` minutes après 15 h 00 (avant, si n est négatif). */
const a = (n: number) => new Date(T0 + n * 60_000);

/** Une salle dont l'horloge et les lectures distantes sont données par le test ; `voir(t)` relit les machines distantes à l'instant t et rend la vue. */
async function salle(machines: MachineConfig[], lire: (m: MachineConfig, t: Date) => EtatMachine | Error, sources: ConfigSalle['sources'] = [], debut = a(0)) {
  let t = debut;
  const s = serveurSalle({ config: config(machines, sources), dossiers: [tempDir()], projets: [], env: process.env, compterCommits: async () => 1, maintenant: () => t,
    lireDistante: async (m) => { const r = lire(m, t); if (r instanceof Error) throw r; return r; } });
  await s.ecouter(0);
  fermer.push(s.fermer);
  await attendre(20);
  return { voir: async (quand: Date): Promise<VueSalle> => { t = quand; s.relireDistantes(); await attendre(20); return s.relire(); } };
}
const resume = (m: MachineSalle) => [m.figeDepuis, m.erreur, m.runs[0]!.statut, m.runs[0]!.raison];

describe('L1126/t1 passe 4, majeur 1 : un fichier d’état figé', () => {
  const tour: MachineConfig = { nom: 'tour', libelle: '', lire: 'fichier', fichier: '/x' };
  /** Un instantané écrit à `lu`, un run en vol dont le dernier signe de vie est `dernier`. */
  const instantane = (lu: Date, dernier: Date): EtatMachine => ({ lu: lu.toISOString(), runs: [runDistant('r1', 'atlas', 'L1', 'Porte', 'vol', lu, { dernier: dernier.toISOString() })] });

  it('le fichier n’est plus réécrit : à 5 min d’âge il est encore actuel ; passé 5 min, la machine est figée depuis l’heure de son instantané', async () => {
    const fige = instantane(a(-2), a(-3)), { voir } = await salle([tour], () => fige);
    expect(resume((await voir(a(0))).machines[0]!)).toEqual([undefined, undefined, 'vol', '']);
    expect((await voir(new Date(a(-2).getTime() + FIGE_APRES_MS))).machines[0]!.figeDepuis).toBeUndefined(); // 5 min juste
    expect(resume((await voir(new Date(a(-2).getTime() + FIGE_APRES_MS + 1000))).machines[0]!)).toEqual([a(-2).toISOString(), undefined, 'vol', '']);
  });

  // L1126/t7 (revue de t6, majeur 2, décision du lead) : ce test disait « muets depuis bloqueApres (20 min), ils sont bloqués ». Plus aucun
  // « bloqué » ne se déduit d'un âge : la machine dit « figée depuis », ses runs restent tels qu'ils ont été lus. L1126/t8 (décision de Sylvain) :
  // la marque `cache` et le repli à 24 h sont retirés — aucun état n'est déduit de l'âge ; la page dessine ces runs en contour, « lue à HH:MM ».
  it('ses runs ne sont jamais dits bloqués ni repliés pour leur âge (17 min, 60 min, 23 h 59, 24 h 01) : en vol, tels que lus, « lue à HH:MM »', async () => {
    const fige = instantane(a(-2), a(-3)), { voir } = await salle([tour], () => fige);
    for (const t of [a(17), a(60), a(24 * 60 - 4), a(24 * 60 - 2)]) {
      const v = await voir(t), m = v.machines[0]!, r = m.runs[0]!;
      expect(resume(m)).toEqual([a(-2).toISOString(), undefined, 'vol', '']);
      expect([r.etapes.find((e) => e.nom === 'Porte')!.etat, r.dernier]).toEqual(['actif', a(-3).toISOString()]);
      expect(v.evenements.filter((e) => e.type === 'bloque')).toEqual([]);
      expect([lueA(m, r), abandonne(r, t.getTime(), lueA(m, r))]).toEqual([a(-2).toISOString(), false]);
    }
  });

  it('réécrit, il redevient actuel : plus de « figée », le run n’est plus « lue à »', async () => {
    let etat = instantane(a(-2), a(-3));
    const { voir } = await salle([tour], () => etat);
    const fige = (await voir(a(30))).machines[0]!;
    expect([fige.figeDepuis, fige.runs[0]!.statut, lueA(fige, fige.runs[0]!)]).toEqual([a(-2).toISOString(), 'vol', a(-2).toISOString()]);
    etat = instantane(a(30), a(29));
    const relue = (await voir(a(30))).machines[0]!;
    expect(resume(relue)).toEqual([undefined, undefined, 'vol', '']);
    expect(lueA(relue, relue.runs[0]!)).toBeUndefined();
  });

  it('un fichier déjà vieux au démarrage est figé dès la première vue, son run en vol reste en vol (jamais « sans événement depuis 601 min »)', async () => {
    const hier = instantane(a(-600), a(-601)), { voir } = await salle([tour], () => hier);
    expect(resume((await voir(a(0))).machines[0]!)).toEqual([a(-600).toISOString(), undefined, 'vol', '']);
  });

  it('une machine vivante dont l’horloge retarde de 7 min n’est pas figée tant que son instantané change ; arrêtée, elle l’est 5 min après son dernier changement', async () => {
    let dernierLu = a(-7);
    const { voir } = await salle([tour], (_m, t) => instantane(dernierLu = new Date(t.getTime() - 7 * 60_000), new Date(t.getTime() - 8 * 60_000)));
    expect((await voir(a(1))).machines[0]!.figeDepuis).toBeUndefined(); // lu a changé sous nos yeux : vieux de 7 min à notre horloge, mais vivant
    expect((await voir(a(2))).machines[0]!.figeDepuis).toBeUndefined();
    const arret = dernierLu, { voir: voir2 } = await salle([tour], (_m, t) => instantane(t.getTime() <= a(2).getTime() ? new Date(t.getTime() - 7 * 60_000) : arret, a(-9)));
    await voir2(a(1));
    await voir2(a(2)); // dernier changement vu à 15 h 02 ; ensuite le fichier ne bouge plus
    expect((await voir2(a(7))).machines[0]!.figeDepuis).toBeUndefined();
    expect((await voir2(new Date(a(7).getTime() + 1000))).machines[0]!.figeDepuis).toBe(a(-5).toISOString());
  });

  // L1126/t7 : disait « bloque, sans événement depuis 20 min » à 15 h 19 ; l'injoignable se dit sur la machine, pas sur ses runs
  it('une machine injoignable n’est pas dite figée (elle dit son erreur) ; ses derniers runs ne sont pas bloqués pour leur âge, ils restent ceux de sa dernière lecture', async () => {
    let panne = false;
    const { voir } = await salle([tour], () => (panne ? new Error('ENOENT: no such file') : instantane(a(0), a(-1))));
    await voir(a(0));
    panne = true;
    expect(resume((await voir(a(18))).machines[0]!)).toEqual([undefined, 'ENOENT: no such file', 'vol', '']);
    for (const t of [a(19), a(125)]) {
      const m = (await voir(t)).machines[0]!;
      expect(resume(m)).toEqual([undefined, 'ENOENT: no such file', 'vol', '']);
      expect([lueA(m, m.runs[0]!), m.erreurDepuis]).toEqual([a(0).toISOString(), a(18).toISOString()]);
    }
  });

  // passe « maquette + spec » (10-12) : l'étiquette d'un run en vol est son nom seul ; sur une machine figée l'appareil est grisé (test de page plus bas)
  // L1126/t8 : sur une machine figée, l'étiquette date la lecture (« lue à HH:MM ») et ne compte plus aucune durée, pas même pour un bloqué
  it('l’étiquette d’un run en vol ne compte aucun temps de vol ; machine figée : « lue à HH:MM » ; un bloqué dit « bloqué depuis », figé « bloqué · lue à »', () => {
    const r = runDistant('r1', 'atlas', 'L1', 'Porte', 'vol', a(0)), vu = a(-6).toISOString();
    expect(sousEtiquette(r, T0)).toBe('');
    expect(sousEtiquette(r, T0, vu)).toBe(texteLueA(vu, T0));
    expect(sousEtiquette({ ...r, statut: 'bloque' }, T0)).toMatch(/^bloqué depuis /);
    expect(sousEtiquette({ ...r, statut: 'bloque' }, T0, vu)).toBe(`bloqué · ${texteLueA(vu, T0)}`);
  });
});

describe('L1126/t1 passe 4, majeur 2 : une étape de source sans machine, deux machines', () => {
  const machines: MachineConfig[] = [{ nom: 'tour', libelle: '', lire: 'fichier', fichier: '/t' }, { nom: 'ci', libelle: '', lire: 'fichier', fichier: '/c' }];
  const jour = (h: string) => new Date(`2026-12-10T${h}:00.000Z`);
  const maintenant = jour('16:30');
  /** Le lot atlas:L1 a un run lancé à 11 h 50 sur tour et un autre à 16 h sur ci. */
  const lire = (m: MachineConfig): EtatMachine => ({ lu: maintenant.toISOString(), runs: [m.nom === 'tour'
    ? runDistant('a', 'atlas', 'L1', 'Porte', 'vol', maintenant, { machine: 'tour', debut: jour('11:50').toISOString() })
    : runDistant('b', 'atlas', 'L1', 'Session', 'vol', maintenant, { machine: 'ci', debut: jour('16:00').toISOString() })] });
  /** Les étapes de source reçues par le run de chaque machine, après une ligne de journal « etape » à `h` pour `machine` (« - » : aucune). */
  async function recues(h: string, machine: string) {
    const log = join(tempDir(), 'moteur.log');
    writeFileSync(log, `${jour(h).toISOString()}\tetape\t${machine}\tatlas:L1\tPré-lecture\n`);
    const { voir } = await salle(machines, lire, [{ fichier: log }], maintenant);
    const v = await voir(maintenant);
    return Object.fromEntries(v.machines.map((m) => [m.nom, m.runs[0]!.etapes.filter((e) => e.source).map((e) => e.nom)]));
  }

  it('l’étape de 16 h 05 sans machine va au seul run de ci (16 h), pas aussi à celui de tour (11 h 50)', async () => {
    expect(await recues('16:05', '-')).toEqual({ tour: [], ci: ['Pré-lecture'] });
  });

  it('celle de 11 h 58 sans machine va au seul run de tour : le dernier du lot lancé au plus 10 min après elle', async () => {
    expect(await recues('11:58', '-')).toEqual({ tour: ['Pré-lecture'], ci: [] });
  });

  it('une étape qui nomme sa machine reste sur elle : 16 h 05 pour tour va au run de tour, même si celui de ci est plus récent', async () => {
    expect(await recues('16:05', 'tour')).toEqual({ tour: ['Pré-lecture'], ci: [] });
  });
});

describe('L1126/t1 passe 4, mineur 4 : une heure sans date, avant minuit', () => {
  const local = (j: number, h: number, mn: number) => new Date(2026, 11, j, h, mn, 0, 0);

  it('lu à 23 h 55, « 00:02 » (horloge en avance de 7 min) est de la minute qui vient, pas d’il y a 23 h 53 ; « 00:05 » aussi (10 min juste)', () => {
    expect(heureDe('00:02', local(10, 23, 55))).toBe(local(11, 0, 2).toISOString());
    expect(heureDe('00:05', local(10, 23, 55))).toBe(local(11, 0, 5).toISOString());
  });

  it('lu à 23 h 55, « 00:06 » (11 min d’avance, au-delà de la tolérance) est de ce matin ; « 23:50 » et « 23:59 » sont d’aujourd’hui', () => {
    expect(heureDe('00:06', local(10, 23, 55))).toBe(local(10, 0, 6).toISOString());
    expect(heureDe('23:50', local(10, 23, 55))).toBe(local(10, 23, 50).toISOString());
    expect(heureDe('23:59', local(10, 23, 55))).toBe(local(10, 23, 59).toISOString());
  });

  it('la même ligne « 00:02 » lue à 23 h 55 puis à 00 h 03 garde la même heure : un seul événement, récent', () => {
    const ligne = '00:02\tetape\ttour\tatlas:L1\tPré-lecture';
    const avant = lireJournal(ligne, { maintenant: local(10, 23, 55) }), apres = lireJournal(ligne, { maintenant: local(11, 0, 3) });
    expect(avant.map((e) => e.heure)).toEqual([local(11, 0, 2).toISOString()]);
    expect(apres.map((e) => e.heure)).toEqual(avant.map((e) => e.heure));
  });
});

/** La route chargée du mineur 5 : chaque étiquette a un voisin sur son chemin — appareil, disque d'un bloqué, anneaux d'un intégré. */
function chargee(maintenant: Date, lotA = 'L1'): RunSalle[] {
  const il = (min: number) => new Date(maintenant.getTime() - min * 60_000).toISOString();
  const r = (id: string, lot: string, etape: string, statut: RunSalle['statut'], lance: number, plus: Partial<RunSalle> = {}) =>
    runDistant(id, 'atlas', lot, etape, statut, maintenant, { machine: 'tour', debut: il(lance), ...plus });
  return [
    // L1126/t2 : les rangées sont de part et d'autre de la ligne (0 dessus, 1 au-dessus, 2 au-dessous, 3 au-dessus de 1, 4 au-dessous de 2) ;
    // c passe en rangée 3 pour rester juste au-dessus de b, d en rangée 2
    r('a', lotA, 'Session', 'vol', 50), // rangée 0 : son étiquette file vers la colonne Porte
    r('b', 'L2', 'Porte', 'vol', 40), // rangée 1, colonne suivante : sur le chemin de l'étiquette de a
    r('c', 'L3', 'Porte', 'bloque', 20, { dernier: il(0) }), // rangée 3, juste au-dessus de b, même colonne, au même point de son glissement : son disque couvre le départ de l'étiquette de b
    r('d', 'L4', 'Intégré', 'fini', 30, { integre: 'abc1234', fin: il(1) }), // rangée 2 : anneaux de 30 px, étiquette à gauche
    r('e', 'L5', 'Revue', 'vol', 10), // rangée 4 : sous d, à sa droite, les anneaux de d
  ];
}
const seul = (maintenant: Date, lotA = 'L1') => [chargee(maintenant, lotA)[0]!];
/** Passe « maquette + spec » : l'étiquette d'un run en vol est son nom seul ; pour qu'elle atteigne son voisin, le lot de a est long (selon la largeur).
 * L1297 : plus long qu'avant, pour ne tenir ni avant son voisin ni après lui ; un nom qui tient après lui y est posé entier (salle-affichages-l1297). */
const LOT_LONG: Record<number, string> = { 1440: 'lot-au-nom-vraiment-tres-long-qui-file-jusque-sous-son-voisin-de-droite-et-encore-au-dela',
  700: 'lot-au-nom-vraiment-long-de-37-lettres' };

describe('L1126/t1 passe 4, mineur 5 : une étiquette ne passe ni sous un appareil voisin ni sous son halo (disposition)', () => {
  const mesure = (t: string, taille = 13) => t.length * taille * 0.62;
  type Boite = { id: string; x: number; y: number; l: number; h: number };
  type Appareil = { id: string; x: number; largeur: number; etiquette: { titre: string; suite: string; coupee: boolean; complet: string; debut: number; fin: number } };
  const maintenant = new Date('2026-12-10T15:00:00.000Z');
  const carte = (runs: RunSalle[], largeur: number) => disposerCarte([{ nom: 'tour', runs }], largeur, mesure, maintenant.getTime());

  it.each([1440, 1000, 700, 600])('à %i px : aucune boîte d’étiquette ne recouvre la boîte d’un autre appareil (halo, disque, anneaux) ni une autre étiquette', (largeur) => {
    const c = carte(chargee(maintenant), largeur), etiquettes = boitesEtiquettes(c) as Boite[], appareils = boitesAppareils(c) as Boite[];
    expect(appareils.map((b) => b.l / 2)).toEqual([13, 13, 30, 20, 13]); // dans l'ordre de lancement (a, b, d, c, e) : halo, halo, anneaux, disque du bloqué, halo
    for (const e of etiquettes) for (const b of appareils) if (b.id !== e.id) expect(recouvre(e, b), `${largeur} : étiquette de ${e.id} sous ${b.id}`).toBe(false);
    for (const [i, e] of etiquettes.entries()) for (const f of etiquettes.slice(i + 1)) expect(recouvre(e, f), `${largeur} : ${e.id} / ${f.id}`).toBe(false);
    for (const e of etiquettes) { expect(e.x).toBeGreaterThanOrEqual(0); expect(e.x + e.l).toBeLessThanOrEqual(largeur); }
  });

  it.each([1440, 700])('à %i px : l’étiquette de a, arrêtée avant l’appareil b, est coupée (…) et garde son texte entier ; seul sur sa route, a l’a entière', (largeur) => {
    const de = (runs: RunSalle[]) => (carte(runs, largeur).appareils as Appareil[]).find((x) => x.id === 'tour/a')!;
    const entier = `atlas:${LOT_LONG[largeur]!}`;
    const coupee = de(chargee(maintenant, LOT_LONG[largeur])), libre = de(seul(maintenant, LOT_LONG[largeur]));
    expect([libre.etiquette.coupee, `${libre.etiquette.titre}${libre.etiquette.suite}`]).toEqual([false, entier]);
    expect(coupee.etiquette.coupee).toBe(true);
    expect(coupee.etiquette.complet).toBe(entier);
    const montre = `${coupee.etiquette.titre}${coupee.etiquette.suite}`;
    // le début du texte, suivi de « … »
    expect(entier.startsWith(montre.replace(/…$/, '')) && montre.length < entier.length && montre.endsWith('…'), montre).toBe(true);
    expect(coupee.largeur).toBeLessThan(libre.largeur);
  });

  it('l’étiquette de b commence après le disque du bloqué c, posé au-dessus de lui dans la même colonne ; sans c, tout près de b', () => {
    const tous = chargee(maintenant), de = (runs: RunSalle[]) => (carte(runs, 1440).appareils as Appareil[]).find((x) => x.id === 'tour/b')!;
    const avec = de(tous), sans = de(tous.filter((r) => r.id !== 'c'));
    expect(sans.etiquette.debut - sans.x).toBe(18);
    expect(avec.etiquette.debut - avec.x).toBeGreaterThanOrEqual(20); // le rayon du disque
    expect(avec.etiquette.coupee).toBe(false);
  });
});

describe.skipIf(!AVEC_CHROME)('L1126/t1 passe 4 : mesuré dans un vrai navigateur', () => {
  const vue = (runs: RunSalle[], tour: Partial<MachineSalle> = {}): VueSalle => ({ maintenant: new Date().toISOString(), bloqueApresMin: 20, projets: [], evenements: [],
    machines: [{ nom: 'portable', libelle: '', lire: 'local', runs: [runDistant('p', 'atlas', 'L9', 'Session', 'vol', new Date(), { machine: 'portable' })] },
      { nom: 'tour', libelle: '', lire: 'fichier', runs, ...tour }] });
  /** Les étiquettes d'appareil dont la boîte posée touche les formes d'un autre appareil (avion, halo, disque, anneaux). */
  const SOUS_UN_APPAREIL = `(() => { const apps = [...document.querySelectorAll('#avions .appareil')].map((g) => ({ id: g.dataset.run, e: g.querySelector('.etiquette').getBoundingClientRect(),
      formes: [...g.querySelectorAll(':scope > path, :scope > circle:not(.eclat), :scope > .anneaux circle')].map((f) => f.getBoundingClientRect()) }));
    const touche = (p, q) => p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom;
    return { formes: apps.map((x) => x.formes.length), sous: apps.flatMap((x) => apps.filter((y) => y !== x && x.e.width && y.formes.some((f) => touche(x.e, f))).map((y) => x.id + ' sous ' + y.id)) }; })()`;
  const ETIQUETTE = (id: string) => `(() => { const g = document.querySelector('#avions [data-run="${id}"]'); return { texte: g.querySelector('.etiquette text').textContent, survol: g.querySelector('.etiquette title')?.textContent ?? null }; })()`;

  it.each([1440, 700])('à %i px : aucune étiquette sous un appareil voisin ni sous son halo ; coupée, elle porte son texte entier au survol', async (largeur) => {
    const { n, pousser } = await pageDeVues(largeur, vue(chargee(new Date(), LOT_LONG[largeur])), fermer);
    const m = await n.eval<{ formes: number[]; sous: string[] }>(auRepos(SOUS_UN_APPAREIL));
    expect(m.formes.every((f) => f >= 2) && m.formes.length === 6, JSON.stringify(m.formes)).toBe(true); // la mesure voit bien l'avion et ce qui l'entoure
    expect(m.sous).toEqual([]);
    const entier = `atlas:${LOT_LONG[largeur]!}`;
    const coupee = await n.eval<{ texte: string; survol: string | null }>(ETIQUETTE('tour/a'));
    expect(coupee.survol).toBe(entier);
    expect(entier.startsWith(coupee.texte.replace(/…$/, '')) && coupee.texte.length < entier.length && coupee.texte.endsWith('…'), coupee.texte).toBe(true);
    await pousser(vue(seul(new Date(), LOT_LONG[largeur]))); // plus de voisin sur son chemin : entière, sans titre de survol
    expect(await n.eval(ETIQUETTE('tour/a'))).toEqual({ texte: entier, survol: null });
  }, 60_000);

  it('à 390 px : sur la ligne d’un run, aucun texte ne passe sous son appareil ; le nom coupé porte son texte entier au survol', async () => {
    const { n } = await pageDeVues(390, vue(chargee(new Date(), 'lot-au-nom-vraiment-tres-long')), fermer);
    const m = await n.eval<{ sous: number; lignes: number; nom: { coupe: boolean; texte: string; survol: string | null }; etat: (string | null)[] }>(`(() => {
      const touche = (p, q) => p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom;
      const lignes = [...document.querySelectorAll('#cartes-etroites .lr')], avions = lignes.map((l) => l.querySelector('.av').getBoundingClientRect());
      const textes = lignes.flatMap((l) => [...l.querySelectorAll('.n, .d, .e')].map((t) => t.getBoundingClientRect()));
      const nom = document.querySelector('#cartes-etroites .lr[data-run="tour/a"] .n'), etat = document.querySelector('#cartes-etroites .lr[data-run="tour/a"] .e');
      return { lignes: lignes.length, sous: textes.filter((t) => avions.some((v) => touche(t, v))).length,
        nom: { coupe: nom.scrollWidth > nom.clientWidth, texte: nom.textContent, survol: nom.getAttribute('title') }, etat: [etat.textContent, etat.getAttribute('title')] }; })()`);
    expect([m.lignes, m.sous]).toEqual([6, 0]);
    expect(m.nom).toEqual({ coupe: true, texte: 'atlas:lot-au-nom-vraiment-tres-long', survol: 'atlas:lot-au-nom-vraiment-tres-long' });
    expect(m.etat).toEqual(['session', 'session']);
  }, 60_000);

  const figee = (depuis?: string) => vue([runDistant('t', 'atlas', 'L1', 'Porte', 'vol', new Date(), { machine: 'tour' })], depuis ? { figeDepuis: depuis, lu: depuis } : {});
  const DEPUIS = '2026-12-10T14:27:41.000Z';

  // passe « maquette + spec » : « figée depuis HH:MM » sur sa ligne (le détail au survol), ses avions grisés ; plus rien dans la phrase du titre.
  // L1126/t8 : l'avion est en contour (fond de la carte, trait gris) et son étiquette date la lecture (« lue à HH:MM »).
  // L1126/t9 : « figée depuis » dit le jour quand ce n'est pas aujourd'hui, comme « lue … » (depuisLe).
  it('à 1440 px : une machine figée le dit sur sa ligne (pointillé ambre) et son run est grisé, pas celui des autres ; relue, plus rien de tel', async () => {
    const { n, pousser } = await pageDeVues(1440, figee(DEPUIS), fermer);
    const lire = () => n.eval(`[[...document.querySelectorAll('.etat-route')].map((t) => [t.querySelector('title').textContent, [...t.querySelectorAll('tspan')].map((s) => s.textContent).join(' ')]),
      [...document.querySelectorAll('line.route')].map((l) => l.getAttribute('stroke-dasharray')),
      ...['tour/t', 'portable/p'].map((id) => { const g = document.querySelector('#avions [data-run="' + id + '"]'); return [g.classList.contains('grise'), g.querySelector('path').getAttribute('fill'), g.querySelector('.etiquette text').textContent]; })]`);
    expect(await lire()).toEqual([[[`figée ${depuisLe(DEPUIS)} : son état n’est plus réécrit`, `figée ${depuisLe(DEPUIS)}`]], [null, '6 6'], [true, '#05080d', `atlas:L1 · ${texteLueA(DEPUIS)}`], [false, '#3ee07a', 'atlas:L9']]);
    expect(await n.eval(`document.querySelector('#avions [data-run="tour/t"] path').getAttribute('stroke')`)).toBe('#8a9aab');
    await pousser(figee());
    // L1126/t2 : relu, son avion à Porte prend la couleur de l'étape (ambre, comme la maquette)
    expect(await lire()).toEqual([[], [null, null], [false, '#ffb627', 'atlas:L1'], [false, '#3ee07a', 'atlas:L9']]);
  }, 60_000);

  it('à 390 px : la carte de la machine figée le dit, la ligne de son run est grisée et dit « lue à » ; relue, plus rien de tel', async () => {
    const { n, pousser } = await pageDeVues(390, figee(DEPUIS), fermer);
    const lire = () => n.eval(`[...document.querySelectorAll('#cartes-etroites .machine')].map((m) => [m.classList.contains('panne-m'), m.querySelector('.md').textContent, m.querySelector('.lr').classList.contains('grise'), m.querySelector('.lr .e').textContent])`);
    expect(await lire()).toEqual([[false, '', false, 'session'], [true, `figée ${depuisLe(DEPUIS)}`, true, `porte · ${texteLueA(DEPUIS)}`]]);
    await pousser(figee());
    expect(await lire()).toEqual([[false, '', false, 'session'], [false, '', false, 'porte']]);
  }, 60_000);
});
