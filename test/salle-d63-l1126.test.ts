// L1126/t4 (sous-lot neuf, périmètre fermé) : D-63 et les trois défauts que la revue de t9 a notés hors périmètre. Un test (ou plus) par point,
// chaque règle essayée des deux côtés.
// 1. D-63 (spec v3, § 2 point 6) : l'océan est trié par commits décroissants par défaut (à égalité, ordre priority:) ; « Trier : commits ·
//    priorité » dans l'en-tête de sa carte, choix gardé en localStorage, état actif par aria-pressed + soulignement, cibles ≥ 24 px.
// 2. Deux instantanés différents d'une machine au même « lu » : le même reste affiché quel que soit l'ordre d'arrivée.
// 3. Deux vrais LANCÉ identiques (même lot, machine, minute, texte) d'un même journal comptent pour deux ; la même ligne lue par plusieurs
//    lecteurs du même fichier compte une fois.
// 4. docs/salle.md dit le repli réel d'une question (disposition.mjs, `remplacant`).
process.env.TZ = 'Europe/Paris';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { etatDeCetteMachine } from '../src/salle/salle-commande.js';
import type { ConfigSalle, MachineConfig } from '../src/salle/salle-config.js';
import { compteursDuJour, dedoublonner, filDeBord } from '../src/salle/salle-evenements.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import { lireJournal } from '../src/salle/salle-sources.js';
import type { EtatMachine, ProjetSalle, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { entreeDuLot } from './changelog-section.js';
import { tempDir } from './helpers.js';
import { runDistant } from './salle-helpers.js';
import { AVEC_CHROME, pageDeVues } from './salle-navigateur.js';

const PAGE = '../templates/salle/';
const { CLE_TRI_OCEAN, triOcean, trierOcean } = await import(`${PAGE}bord.mjs`);
const { horsDuCiel, questionAncienne, remplacant } = await import(`${PAGE}disposition.mjs`);

const RACINE = join(import.meta.dirname, '..');
const DOC = readFileSync(join(RACINE, 'docs', 'salle.md'), 'utf8').replace(/\s+/g, ' ');
const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });
const attendre = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Des projets dans l'ordre priority: (rang 1, 2, 3…), chacun avec ses commits. */
const projets = (liste: [string, number | null][]): ProjetSalle[] => liste.map(([nom, commits30], i) => ({ nom, rang: i + 1, commits30, integresAujourdhui: 0 }));
// ordre priority: ≠ ordre des commits ; « status » et « alfred » à égalité (114), dans cet ordre de priorité ; « perdu » : git illisible
const OCEAN = projets([['cadence', 300], ['status', 114], ['atlas-web', 1657], ['alfred', 114], ['perdu', null], ['vide', 0]]);
const noms = (l: ProjetSalle[]) => l.map((p) => p.nom);

describe('L1126/t4 (1) D-63 : l’océan trié par commits décroissants, ou par priorité', () => {
  it('par commits : du plus grand au plus petit ; à égalité l’ordre priority: ; zéro avant un compte illisible, qui ferme la liste', () => {
    expect(noms(trierOcean(OCEAN, 'commits'))).toEqual(['atlas-web', 'cadence', 'status', 'alfred', 'vide', 'perdu']);
    // l'égalité suit le rang, pas la place dans la liste : la même liste retournée rend le même ordre
    expect(noms(trierOcean([...OCEAN].reverse(), 'commits'))).toEqual(['atlas-web', 'cadence', 'status', 'alfred', 'vide', 'perdu']);
  });

  it('par priorité : l’ordre priority: (le rang), quels que soient les commits et l’ordre reçu ; la liste reçue n’est pas modifiée', () => {
    const recu = [...OCEAN].reverse(), avant = noms(recu);
    expect(noms(trierOcean(recu, 'priorite'))).toEqual(['cadence', 'status', 'atlas-web', 'alfred', 'perdu', 'vide']);
    expect(noms(recu)).toEqual(avant);
  });

  it('le choix lu : « priorite » seulement s’il est écrit tel quel ; rien, une valeur inconnue ou « commits » → commits (le défaut)', () => {
    expect([triOcean('priorite'), triOcean('commits'), triOcean(null), triOcean(''), triOcean('PRIORITE'), triOcean('rang')])
      .toEqual(['priorite', 'commits', 'commits', 'commits', 'commits', 'commits']);
    expect(CLE_TRI_OCEAN).toBe('cadence.salle.tri-ocean');
  });

  it('la doc et le changelog disent le tri, son défaut, le sélecteur et où le choix est gardé', () => {
    expect(DOC).toMatch(/\*\*L'océan\*\*: the commits of each project over the last 30 days, sorted by commits, most first \(ties: the order of `priority:`/);
    expect(DOC).toMatch(/« Trier : commits · priorité »/);
    expect(DOC).toMatch(/localStorage/);
    expect(DOC).toMatch(/`aria-pressed`/);
    const t4 = entreeDuLot(RACINE, 'L1126').split('\n').filter((l) => /D-63/.test(l)).join('\n');
    expect(t4).toMatch(/sorted by commits/);
    expect(t4).toMatch(/« Trier : commits · priorité »/);
  });
});

describe.skipIf(!AVEC_CHROME)('L1126/t4 (1) D-63 dans un vrai navigateur', () => {
  const vue = (): VueSalle => ({ maintenant: new Date().toISOString(), bloqueApresMin: 20, machines: [{ nom: 'big', libelle: '', lire: 'local', lu: new Date().toISOString(), runs: [] }],
    evenements: [], projets: OCEAN, compteurs: { lances: 0, integresSeuls: 0, revues: 0 }, sources: [] });
  interface Lu { ordre: string[]; valeurs: string[]; largeurs: number[]; boutons: { tri: string; texte: string; actif: string | null; souligne: boolean; l: number; h: number; dedans: boolean }[];
    groupe: string | null; libelle: string; garde: string | null; defile: boolean; titre: string }
  const lire = (n: { eval: <T>(e: string) => Promise<T> }) => n.eval<Lu>(`(() => {
    const boite = document.getElementById('echelle').closest('.box').getBoundingClientRect(), tri = document.querySelector('.tri');
    return { ordre: [...document.querySelectorAll('#echelle .bar .n')].map((e) => e.textContent), valeurs: [...document.querySelectorAll('#echelle .bar .v')].map((e) => e.textContent),
      largeurs: [...document.querySelectorAll('#echelle .bar .fill')].map((e) => Math.round(e.getBoundingClientRect().width)),
      boutons: [...document.querySelectorAll('.tri button')].map((b) => { const r = b.getBoundingClientRect(), s = getComputedStyle(b);
        return { tri: b.dataset.tri, texte: b.textContent, actif: b.getAttribute('aria-pressed'), souligne: s.textDecorationLine.includes('underline'), l: r.width, h: r.height,
          dedans: r.left >= boite.left && r.right <= boite.right && r.top >= boite.top && r.bottom <= boite.bottom }; }),
      groupe: tri.getAttribute('role'), libelle: tri.textContent.replace(/\\s+/g, ' ').trim(), garde: localStorage.getItem('${CLE_TRI_OCEAN}'),
      defile: document.documentElement.scrollWidth > innerWidth, titre: tri.closest('.box').querySelector('h2').textContent }; })()`);
  const COMMITS = ['atlas-web', 'cadence', 'status', 'alfred', 'vide', 'perdu'], PRIORITE = ['cadence', 'status', 'atlas-web', 'alfred', 'perdu', 'vide'];
  const capture = async (n: { capture: () => Promise<string> }, nom: string) => {
    if (!process.env.SALLE_CAPTURES) return;
    mkdirSync(process.env.SALLE_CAPTURES, { recursive: true });
    writeFileSync(join(process.env.SALLE_CAPTURES, nom), Buffer.from(await n.capture(), 'base64'));
  };

  it('1440 px : commits par défaut ; un clic sur « priorité » change l’ordre, l’état actif et le choix gardé ; il tient à la vue suivante et au rechargement ; « commits » y revient', async () => {
    const { n, pousser } = await pageDeVues(1440, vue(), fermer);
    const defaut = await lire(n);
    expect(defaut.ordre).toEqual(COMMITS);
    expect(defaut.valeurs).toEqual(['1657', '300', '114', '114', '0', '—']);
    // la barre suit la valeur de sa ligne : la plus longue en tête, puis jamais plus longue que la précédente
    expect(defaut.largeurs[0]).toBeGreaterThan(100);
    expect(defaut.largeurs).toEqual([...defaut.largeurs].sort((x, y) => y - x));
    expect(defaut.boutons.map((b) => [b.tri, b.texte, b.actif, b.souligne])).toEqual([['commits', 'commits', 'true', true], ['priorite', 'priorité', 'false', false]]);
    expect([defaut.groupe, defaut.libelle, defaut.garde, defaut.titre]).toEqual(['group', 'Trier : commits · priorité', null, 'L\'océan : commits des 30 derniers jours']);
    await capture(n, 'salle-d63-commits-1440.png');

    await n.eval(`document.querySelector('.tri button[data-tri="priorite"]').click()`);
    const prio = await lire(n);
    expect(prio.ordre).toEqual(PRIORITE);
    expect(prio.valeurs).toEqual(['300', '114', '1657', '114', '—', '0']); // chaque valeur reste sur la ligne de son projet
    expect(prio.boutons.map((b) => [b.tri, b.actif, b.souligne])).toEqual([['commits', 'false', false], ['priorite', 'true', true]]);
    expect(prio.garde).toBe('priorite');
    await capture(n, 'salle-d63-priorite-1440.png');
    // une vue neuve ne remet pas le défaut
    await pousser({ ...vue(), projets: OCEAN.map((p) => (p.nom === 'vide' ? { ...p, commits30: 5 } : p)) });
    expect((await lire(n)).ordre).toEqual(PRIORITE);
    // rechargement : le choix gardé est repris
    await n.eval('location.reload()');
    await attendre(300);
    await n.eval(`new Promise((ok) => (function f() { if (window.salleEtat && window.salleEtat().vues >= 1) ok(true); else setTimeout(f, 50); })())`);
    const recharge = await lire(n);
    expect([recharge.ordre, recharge.garde]).toEqual([PRIORITE, 'priorite']);
    expect(recharge.boutons.map((b) => b.actif)).toEqual(['false', 'true']);
    // et retour : au clavier comme au clic, un bouton natif
    await n.eval(`document.querySelector('.tri button[data-tri="commits"]').click()`);
    const retour = await lire(n);
    expect([retour.ordre.slice(0, 2), retour.garde, retour.boutons.map((b) => b.actif)]).toEqual([['atlas-web', 'cadence'], 'commits', ['true', 'false']]);
    expect(await n.eval<string[]>(`[...document.querySelectorAll('.tri button')].map((b) => b.tagName + ':' + b.type)`)).toEqual(['BUTTON:button', 'BUTTON:button']);
  }, 90_000);

  it('un choix gardé illisible (« rang ») vaut le défaut : commits', async () => {
    const { n } = await pageDeVues(1440, vue(), fermer);
    await n.eval(`localStorage.setItem('${CLE_TRI_OCEAN}', 'rang'); location.reload()`);
    await attendre(300);
    await n.eval(`new Promise((ok) => (function f() { if (window.salleEtat && window.salleEtat().vues >= 1) ok(true); else setTimeout(f, 50); })())`);
    const lu = await lire(n);
    expect([lu.ordre, lu.boutons.map((b) => b.actif)]).toEqual([COMMITS, ['true', 'false']]);
  }, 90_000);

  it('à 320, 390, 600, 840, 1280 px et en paysage 844 × 390 : cibles ≥ 24 px, dans la carte, sans se toucher, sans défilement horizontal', async () => {
    const { n } = await pageDeVues(1280, vue(), fermer);
    for (const [l, h] of [[320, 900], [390, 900], [600, 900], [840, 900], [1280, 900], [844, 390]] as const) {
      await n.largeur(l, h);
      await attendre(150);
      const lu = await lire(n), ou = `${l}×${h}`;
      for (const b of lu.boutons) {
        expect(b.l, `${ou} ${b.tri} largeur`).toBeGreaterThanOrEqual(24);
        expect(b.h, `${ou} ${b.tri} hauteur`).toBeGreaterThanOrEqual(24);
        expect(b.dedans, `${ou} ${b.tri} dans la carte`).toBe(true);
      }
      expect(lu.defile, `${ou} défilement`).toBe(false);
      const touche = await n.eval<boolean>(`(() => { const [a, b] = [...document.querySelectorAll('.tri button')].map((x) => x.getBoundingClientRect());
        const h2 = document.querySelector('.tri').closest('.box').querySelector('h2').getBoundingClientRect(), t = (p, q) => p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom;
        return t(a, b) || t(a, h2) || t(b, h2); })()`);
      expect(touche, `${ou} boutons et titre`).toBe(false);
      if (l === 390) await capture(n, 'salle-d63-commits-390.png');
    }
  }, 90_000);
});

describe('L1126/t4 (2) deux instantanés différents au même « lu »', () => {
  const tour: MachineConfig = { nom: 'tour', libelle: '', lire: 'fichier', fichier: '/x' };
  const config: ConfigSalle = { machines: [tour], sources: [], bloqueApresMin: 20, port: 0, fichier: null };
  const m = new Date('2026-12-11T15:05:00.000Z'), LU = m.toISOString();
  /** Un instantané lu à `lu` : un run à `etape`, dont le dernier signe de vie est à `dernier` minutes avant 15 h 05. */
  const instantane = (etape: string, dernier: number, lu = LU, plus: Partial<RunSalle> = {}): EtatMachine =>
    ({ lu, runs: [runDistant('r1', 'atlas', 'L1', etape, 'vol', m, { dernier: new Date(m.getTime() - dernier * 60_000).toISOString(), ...plus })] });

  async function serveur(reponses: (EtatMachine | Error)[]) {
    let i = 0;
    const s = serveurSalle({ config, dossiers: [], projets: [], env: {}, maintenant: () => new Date(m.getTime() + 1_000), compterCommits: async () => 1,
      lireDistante: async () => { const r = reponses[Math.min(i++, reponses.length - 1)]!; if (r instanceof Error) throw r; return r; } });
    await s.ecouter(0);
    fermer.push(s.fermer);
    await attendre(20);
    const voir = () => { const t = s.relire().machines[0]!; return [t.lu, t.runs[0]?.etape, t.runs[0]?.raison ?? '', t.erreur]; };
    const lire = async () => { await s.relireDistantes(); return voir(); };
    return { voir, lire };
  }

  it('le plus avancé reste, dans les deux ordres d’arrivée : Porte (signe de vie à 15 h 04) contre Session (15 h 00)', async () => {
    const porte = instantane('Porte', 1), session = instantane('Session', 5);
    const un = await serveur([porte, session]);
    expect(un.voir()).toEqual([LU, 'Porte', '', undefined]);
    expect(await un.lire()).toEqual([LU, 'Porte', '', undefined]); // l'instantané en retard n'écrase plus l'autre
    const deux = await serveur([session, porte]);
    expect(deux.voir()).toEqual([LU, 'Session', '', undefined]);
    expect(await deux.lire()).toEqual([LU, 'Porte', '', undefined]); // l'autre côté : le plus avancé, arrivé second, remplace
  });

  it('aussi avancés l’un que l’autre : un départage qui ne dépend pas de l’ordre d’arrivée (le même gagne dans les deux sens)', async () => {
    const x = instantane('Porte', 1, LU, { raison: 'a' }), y = instantane('Porte', 1, LU, { raison: 'b' });
    const un = await serveur([x, y]), deux = await serveur([y, x]);
    const finUn = await un.lire(), finDeux = await deux.lire();
    expect(finUn).toEqual(finDeux);
    expect(finUn[2]).toBe('b');
  });

  it('le même instantané relu ne change rien ; un « lu » plus récent remplace toujours, même moins avancé ; un « lu » plus ancien jamais, même plus avancé', async () => {
    const plusTard = new Date(m.getTime() + 60_000).toISOString(), plusTot = new Date(m.getTime() - 60_000).toISOString();
    const s = await serveur([instantane('Porte', 1), instantane('Porte', 1), instantane('Session', 5, plusTard), instantane('Revue', 0, plusTot)]);
    expect(await s.lire()).toEqual([LU, 'Porte', '', undefined]);
    expect(await s.lire()).toEqual([plusTard, 'Session', '', undefined]);
    expect(await s.lire()).toEqual([plusTard, 'Session', '', undefined]);
  });

  it('après une panne, un instantané du même « lu » moins avancé ne remplace pas l’affiché, et la machine dit pourquoi au lieu de l’ancienne erreur ; le plus avancé la lève', async () => {
    const s = await serveur([instantane('Porte', 1), new Error('ENOENT: no such file'), instantane('Session', 5), instantane('Revue', 0)]);
    expect(await s.lire()).toEqual([LU, 'Porte', '', 'ENOENT: no such file']);
    const [lu, etape, , erreur] = await s.lire();
    expect([lu, etape]).toEqual([LU, 'Porte']);
    expect(erreur).toMatch(/^instantané du \d\d:\d\d:\d\d, moins avancé que celui affiché, lu à la même heure$/);
    expect(await s.lire()).toEqual([LU, 'Revue', '', undefined]);
  });

  it('la doc le dit', () => {
    expect(DOC).toMatch(/Two different snapshots read at the same time/);
  });
});

describe('L1126/t4 (3) deux vrais LANCÉ identiques comptent pour deux', () => {
  const T = new Date('2026-12-11T12:30:00+01:00');
  const JOURNAL = ['2026-12-11 09:05 LANCÉ portable api:L9 choisi', '2026-12-11 09:05 LANCÉ portable api:L9 choisi', '2026-12-11 09:20 REVUE api:L9 : conforme', ''].join('\n');
  const lire = () => lireJournal(JOURNAL, { maintenant: T, source: 'moteur' });

  it('lireJournal : la seconde ligne identique d’un fichier porte « fois: 2 » ; une ligne unique ne porte rien', () => {
    expect(lire().map((e) => [e.type, e.lot, e.fois])).toEqual([['lancé', 'api:L9', undefined], ['lancé', 'api:L9', 2], ['revue', 'api:L9', undefined]]);
    // trois identiques : 1, 2, 3 ; une ligne différente au milieu ne compte pas
    const trois = lireJournal(['09:05\tlance\ttour\tp:L1\tx', '09:05\tlance\ttour\tp:L1\ty', '09:05\tlance\ttour\tp:L1\tx', '09:05\tlance\ttour\tp:L1\tx'].join('\n'), { maintenant: T });
    expect(trois.map((e) => [e.texte, e.fois])).toEqual([['x', undefined], ['y', undefined], ['x', 2], ['x', 3]]);
  });

  it('dedoublonner et les compteurs : le même fichier lu par trois lecteurs → deux lancements et une revue (ni un, ni six)', () => {
    const troisLecteurs = [...lire(), ...lire(), ...lire()];
    expect(dedoublonner(troisLecteurs).map((e) => e.type)).toEqual(['lancé', 'lancé', 'revue']);
    expect(compteursDuJour([], troisLecteurs, T)).toEqual({ lances: 2, integresSeuls: 0, revues: 1 });
    // l'autre côté : une seule ligne LANCÉ dans le fichier, lue trois fois, reste un lancement
    const une = () => lireJournal(JOURNAL.split('\n').slice(1).join('\n'), { maintenant: T, source: 'moteur' });
    expect(compteursDuJour([], [...une(), ...une(), ...une()], T).lances).toBe(1);
  });

  it('le fil de bord garde les deux lignes ; l’export de `cadence salle --etat` aussi, avec leur rang', () => {
    expect(filDeBord([], [...lire(), ...lire()], 20).map((e) => e.type)).toEqual(['revue', 'lancé', 'lancé']);
    const p = tempDir();
    writeFileSync(join(p, 'moteur.log'), JSON.stringify('').slice(0, 0) + JOURNAL);
    const config: ConfigSalle = { machines: [], sources: [{ fichier: join(p, 'moteur.log') }], bloqueApresMin: 20, port: 0, fichier: null };
    const etat = etatDeCetteMachine(config, [], {}, T);
    expect(etat.evenements!.filter((e) => e.type === 'lancé').map((e) => e.fois ?? 1).sort()).toEqual([1, 2]);
  });

  it('la salle entière : un journal lu ici et exporté par une machine distante → « lancés aujourd’hui » 2 et deux lignes au fil', async () => {
    const p = tempDir();
    writeFileSync(join(p, 'moteur.log'), JOURNAL);
    const tour: MachineConfig = { nom: 'tour', libelle: '', lire: 'ssh', hote: 'tour' };
    const config: ConfigSalle = { machines: [tour], sources: [{ fichier: join(p, 'moteur.log') }], bloqueApresMin: 20, port: 0, fichier: null };
    const distant = etatDeCetteMachine(config, [], {}, T);
    const s = serveurSalle({ config, dossiers: [], projets: [], env: {}, maintenant: () => T, compterCommits: async () => 0, lireDistante: async () => distant });
    fermer.push(s.fermer);
    await s.relireDistantes();
    const v = s.relire();
    expect(v.compteurs).toEqual({ lances: 2, integresSeuls: 0, revues: 1 });
    expect(v.evenements.map((e) => e.type)).toEqual(['revue', 'lancé', 'lancé']);
  });

  it('la doc le dit : deux lignes identiques d’un même fichier sont deux événements', () => {
    expect(DOC).toMatch(/Two identical lines of one file are two events/);
  });
});

describe('L1126/t4 (4) docs/salle.md dit le repli réel d’une question', () => {
  const t = Date.parse('2026-12-11T15:00:00+01:00');
  const il_y_a = (h: number) => new Date(t - h * 3600_000).toISOString();
  const question = (h: number): RunSalle => runDistant('q1', 'api', 'L1', 'Session', 'attend', new Date(t), { raison: 'question posée', debut: il_y_a(h + 1), dernier: il_y_a(h) });

  it('le code : une question n’est jamais repliée par l’âge (30 h : bandeau seul), mais l’est dès que son lot est relancé', () => {
    const q = question(30);
    expect([questionAncienne(q, t), horsDuCiel(q, t, [q])]).toEqual([true, false]);
    const relance = runDistant('r2', 'api', 'L1', 'Session', 'vol', new Date(t), { debut: il_y_a(1) });
    expect(remplacant(q, [q, relance])).toBe(relance);
    expect(horsDuCiel(q, t, [q, relance])).toBe(true);
    // l'autre côté : un run d'un autre lot, ou lancé avant la question, ne la replie pas
    expect(horsDuCiel(q, t, [q, { ...relance, lot: 'L2' }])).toBe(false);
    expect(horsDuCiel(q, t, [q, { ...relance, debut: il_y_a(40) }])).toBe(false);
  });

  it('le tableau des états ne dit plus « a question never folds » sans réserve : jamais à 24 h, repliée à 14 jours (L1297) ou quand son lot est relancé', () => {
    expect(DOC).not.toMatch(/a question never folds(:| by age)/);
    expect(DOC).toMatch(/a question never folds at 24 h \(past 2 h it is under the question icon only\); it folds after 14 days \(L1297\), like any stopped or waiting run once its lot is launched again \(« relancé à HH:MM »\)/);
  });
});
