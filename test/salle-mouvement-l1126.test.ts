// L1126/t1 — le mouvement des appareils jugé « très bizarre » par Sylvain (10-12 16 h 12), et la revue de la passe d'avant (b9fafa21).
// Critère du lot : sur une suite de vues de 4 runs, aucune permutation de rangée, aucun saut de mise en page, chaque changement d'étape montre un
// trajet continu (~0,6 s) ; la traînée part de la balise Lancé ; l'éclair part à l'arrivée et un clic ne l'annule pas ; deux intégrations d'une
// même machine ont chacune leur trajet ; deux runs de même id sur deux machines restent deux ; une nuit de vues ne fait rien croître.
// Mesuré dans un vrai Chrome sans tête, piloté par CDP (test/salle-navigateur.ts) : le test pousse les vues une à une et lit la page.
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
// @ts-expect-error module de la page, sans déclaration de types
import { attribuerRangs, boitesEtiquettes, depuisLe, disposerCarte, memoireCarte, recouvre, sousEtiquette } from '../templates/salle/disposition.mjs';
import type { EtapeRun, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { auRepos, AVEC_CHROME, navigateur, serveurDeVues } from './salle-navigateur.js';

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

const BASE = ['Lancé', 'Session', 'Porte', 'Intégré'];
const avant = (min: number, t = Date.now()) => new Date(t - min * 60_000).toISOString();

/** Un run de `machine` lancé il y a `lance` min, à l'étape `etape` de la chaîne `noms`. */
function run(machine: string, id: string, etape: string, o: { lance?: number; statut?: RunSalle['statut']; noms?: string[]; fin?: number } = {}): RunSalle {
  const noms = o.noms ?? BASE, statut = o.statut ?? 'vol', ici = noms.indexOf(etape), lance = o.lance ?? 30;
  const etapes = noms.map((nom, i): EtapeRun => ({ nom, etat: statut === 'fini' || i < ici ? 'fait' : i === ici ? (statut === 'bloque' ? 'rouge' : 'actif') : 'avenir',
    ...(i <= ici ? { debut: avant(lance - i * 2) } : {}) }));
  return { id, projet: 'atlas', lot: id, demande: `Lot ${id}`, machine, statut, etape, etapes, debut: avant(lance), dernier: avant(1),
    raison: statut === 'bloque' ? 'porte rouge, corrections épuisées' : statut === 'fini' ? 'intégré (abc1234)' : '',
    ...(statut === 'fini' ? { integre: 'abc1234', fin: avant(o.fin ?? 0) } : {}), ...(statut === 'bloque' ? { reprendre: `cadence run --reponse ${id} "…"` } : {}) };
}
function vue(machines: { nom: string; creneaux?: number; runs: RunSalle[] }[]): VueSalle {
  return { maintenant: new Date().toISOString(), bloqueApresMin: 20, projets: [], evenements: machines.flatMap((m) => m.runs.map((r) => ({ heure: r.debut, type: 'lance', machine: m.nom, lot: `atlas:${r.lot}`, texte: r.demande, run: r.id }))),
    machines: machines.map((m) => ({ nom: m.nom, libelle: '', lire: 'local' as const, ...(m.creneaux ? { creneaux: m.creneaux } : {}), runs: m.runs })) };
}

/** La page de la salle ouverte sur un serveur de vues, à `largeur` px. */
async function page(largeur: number, premiere: VueSalle) {
  const s = await serveurDeVues();
  fermer.push(s.fermer);
  s.pousser(premiere);
  const n = await navigateur(largeur);
  fermer.push(n.fermer);
  await n.aller(s.url);
  await n.eval(attendreQue(`document.body && !document.body.classList.contains('charge') && document.fonts.status === 'loaded' && window.salleEtat`));
  await n.eval(attendreQue('window.salleEtat().vues >= 1'));
  /** Pousse une vue et attend que la page l'ait rendue. */
  const pousser = async (v: VueSalle) => {
    const vues = await n.eval<number>('window.salleEtat().vues');
    s.pousser(v);
    await n.eval(attendreQue(`window.salleEtat().vues > ${vues}`));
  };
  return { n, s, pousser };
}

/** Une expression qui attend (au plus 5 s) que `cond` soit vraie, puis joue `ensuite`. */
const attendreQue = (cond: string, ensuite = '') => `new Promise((ok, ko) => { const t0 = performance.now(); (function f() {
  if (${cond}) { ${ensuite}; ok(true); } else if (performance.now() - t0 > 5000) ko(new Error('attente : ${cond.replace(/'/g, '')}')); else requestAnimationFrame(f); })(); })`;

/**
 * L1301 : lit la page dans le tour de script où elle a rendu la vue qui rend `cond` vraie, avant toute image. Les transitions de cette vue existent, le
 * temps ne peut pas avancer pendant la lecture, et `a(ms)` les met toutes à `ms` de leur départ : la lecture ne dépend pas de la vitesse de la machine.
 * Rien n'est mis en pause : `a(0)` rend la main au navigateur, qui joue le trajet. À poser avant de pousser la vue ; `LU` attend le résultat.
 */
const auRendu = (cond: string, lecture: string) => `void (window.__lu = new Promise((ok, ko) => {
  const fin = setTimeout(() => ko(new Error('attente : ${cond.replace(/['"]/g, '')}')), 5000);
  const o = new MutationObserver(() => { if (!(${cond})) return; o.disconnect(); clearTimeout(fin);
    const anims = ['avions', 'trainees'].flatMap((id) => document.getElementById(id).getAnimations({ subtree: true })), a = (ms) => { for (const x of anims) x.currentTime = ms; };
    try { ok((() => { ${lecture} })()); } catch (e) { ko(e); } });
  o.observe(document.body, { subtree: true, childList: true, attributes: true }); }))`;
const LU = 'window.__lu';
/** Dans la page : où est l'appareil `id`, d'où part sa traînée et jusqu'où elle va. */
const ou = (id: string) => `(() => { const m = (e) => new DOMMatrix(getComputedStyle(e).transform), t = document.querySelector('#trainees [data-run="${id}"]'), g = m(document.querySelector('#avions [data-run="${id}"]'));
  return { x: g.e, y: g.f, tx: m(t).e, ty: m(t).f, w: parseFloat(getComputedStyle(t.firstChild).width) }; })()`;
interface Ou { x: number; y: number; tx: number; ty: number; w: number }

/** Les blocs de la page : haut et hauteur de chacun. */
const BLOCS = `(() => { const r = (s) => { const e = document.querySelector(s).getBoundingClientRect(); return [Math.round(e.top), Math.round(e.height)]; };
  return { carte: r('#carte-bloc'), bord: r('#bord'), bas: r('.low')[0] }; })()`; // le fil, en bas, grandit vers le bas : seul son haut compte
/** La position (fin de trajet) de chaque appareil, par clé. */
const POSITIONS = `Object.fromEntries([...document.querySelectorAll('#avions .appareil')].map((g) => { const m = new DOMMatrix(getComputedStyle(g).transform); return [g.dataset.run, [Math.round(m.e), Math.round(m.f)]]; }))`;

describe('L1126/t1 rangées : un appareil garde sa rangée, une route garde sa hauteur (disposition, sans navigateur)', () => {
  const mesure = (t: string, taille = 13) => t.length * taille * 0.62;
  const r = (id: string, min: number) => ({ id, machine: 'm', debut: avant(min) });

  it('un nouveau run prend la première rangée libre ; les autres ne bougent pas ; un run parti libère la sienne', () => {
    const a = attribuerRangs(new Map(), [r('a', 50), r('b', 40), r('c', 30)]);
    const b = attribuerRangs(a, [r('b', 40), r('c', 30), r('d', 10)]); // a part, d arrive
    expect([...b.entries()].sort()).toEqual([['m/b', 1], ['m/c', 2], ['m/d', 0]]);
    const c = attribuerRangs(b, [r('b', 40), r('c', 30), r('d', 10), r('e', 5), r('f', 1)]);
    expect([c.get('m/e'), c.get('m/f')]).toEqual([3, 4]);
  });

  it('la route réserve ses créneaux (5 rangées sans config) et ne rétrécit pas quand un run s’intègre puis part (l’éclair ne la fait pas grandir)', () => {
    const memoire = memoireCarte(), t = Date.now();
    const m = (runs: RunSalle[], creneaux?: number) => [{ nom: 'tour', runs, ...(creneaux ? { creneaux } : {}) }];
    const h = (runs: RunSalle[], creneaux?: number) => disposerCarte(m(runs, creneaux), 1200, mesure, t, memoire).hauteur;
    const deux = [run('tour', 'a', 'Porte'), run('tour', 'b', 'Session')];
    const h0 = h(deux, 2);
    expect(h([run('tour', 'a', 'Intégré', { statut: 'fini' }), deux[1]!], 2)).toBe(h0); // a s'intègre : son éclair est sur sa rangée
    expect(h([deux[1]!], 2)).toBe(h0); // a parti (éclair expiré) : la route ne rétrécit pas
    // L1126/t3 (maquette v3) : toute voie a au moins la hauteur de 5 rangées — un troisième run au-delà des 2 créneaux déclarés n'y change rien
    expect(h([...deux, run('tour', 'c', 'Lancé')], 2)).toBe(h0);
    // revue L1126/t1 (second avis) : sans créneaux déclarés, 5 rangées réservées — le 4e et le 5e run n'agrandissent pas la carte, le 6e oui
    const sans = memoireCarte(), hs = (n: number) => disposerCarte(m(Array.from({ length: n }, (_, i) => run('tour', `r${i}`, 'Porte', { lance: 40 - i }))), 1200, mesure, t, sans).hauteur;
    const h1 = hs(1);
    expect([hs(3), hs(4), hs(5)]).toEqual([h1, h1, h1]);
    const h6 = hs(6);
    expect(h6).toBeGreaterThan(h1);
    expect(hs(1)).toBe(h6); // les autres partis : la 6e rangée reste réservée, rien ne remonte
  });

  it('le 4e run d’une machine arrive sans déplacer les trois autres ni la machine suivante ; étiquettes d’une ligne, sans recouvrement', () => {
    const memoire = memoireCarte(), t = Date.now();
    const runs = (n: number) => Array.from({ length: n }, (_, i) => run('tour', `r${i}`, 'Porte', { lance: 40 - i }));
    // les mêmes runs d'une vue à l'autre (mêmes heures d'étape : le glissement dans la colonne en dépend)
    const tous = runs(4), ci = run('ci', 'z', 'Session');
    const carte = (n: number) => disposerCarte([{ nom: 'tour', runs: tous.slice(0, n) }, { nom: 'ci', runs: [ci] }], 1200, mesure, t, memoire);
    const pos = (c: { appareils: { id: string; x: number; y: number }[] }) => Object.fromEntries(c.appareils.map((a) => [a.id, [a.x, a.y]]));
    const p3 = pos(carte(3)), c4 = carte(4), p4 = pos(c4);
    for (const id of Object.keys(p3)) expect(p4[id], id).toEqual(p3[id]);
    const b = boitesEtiquettes(c4) as { x: number; y: number; l: number; h: number }[];
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) expect(recouvre(b[i], b[j])).toBe(false);
  });

  // passe « maquette + spec » (10-12) : les colonnes sont celles de la maquette ; « Revue » n'existe que prouvée (source de moteur déclarée, ou un
  // run qui a une revue), puis reste ; une étape déclarée par une source (« Pré-lecture ») n'a pas de colonne, elle se lit dans « À bord »
  it('les colonnes de la maquette sont là d’emblée : avec une source de moteur, une Revue qui commence ne déplace aucun appareil resté à son étape', () => {
    // l'horloge figée (L1126/t2) : les runs sont datés par Date.now() à chaque appel ; sous la charge de la suite, une milliseconde passait entre les
    // deux dispositions et l'appareil « a » glissait de 3e-5 px
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    onTestFinished(() => { vi.useRealTimers(); });
    const t = Date.now(), base = ['Lecture', 'Code', 'Tests', 'Porte', 'Intégré'], six = ['Lecture', 'Code', 'Tests', 'Porte', 'Revue', 'Intégré'];
    const noms = (c: { colonnes: { nom: string }[] }) => c.colonnes.map((k) => k.nom);
    const chaine = ['Lancé', 'Session', 'Porte', 'Revue', 'Intégré'], memoire = memoireCarte();
    const avantRevue = disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Session'), run('tour', 'b', 'Porte', { lance: 20 })] }], 1200, mesure, t, memoire, { revue: true });
    expect(noms(avantRevue)).toEqual(six);
    const apres = disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Session'), run('tour', 'b', 'Revue', { lance: 20, noms: chaine })] }], 1200, mesure, t, memoire, { revue: true });
    const x = (c: { appareils: { id: string; x: number }[] }, id: string) => c.appareils.find((a) => a.id === id)!.x;
    expect(x(apres, 'tour/a')).toBe(x(avantRevue, 'tour/a'));
    expect(x(apres, 'tour/b')).toBeGreaterThan(x(avantRevue, 'tour/b'));
    // sans source de moteur ni revue : pas de colonne Revue (absente, pas vide) ; un run qui en a une la fait entrer, et elle reste
    const m2 = memoireCarte();
    expect(noms(disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Session')] }], 1200, mesure, t, m2))).toEqual(base);
    expect(noms(disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Revue', { noms: chaine })] }], 1200, mesure, t, m2))).toEqual(six);
    expect(noms(disposerCarte([{ nom: 'tour', runs: [] }], 1200, mesure, t, m2))).toEqual(six);
    // « En prod » : seulement avec une livraison connue
    expect(noms(disposerCarte([{ nom: 'tour', runs: [] }], 1200, mesure, t, memoireCarte(), { prod: true }))).toEqual([...base, 'En prod']);
    // une étape déclarée par une source n'ajoute aucune colonne
    expect(noms(disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Session', { noms: ['Pré-lecture', ...BASE] })] }], 1200, mesure, t, memoireCarte()))).toEqual(base);
  });

  it('un appareil glisse dans sa colonne avec le temps passé dans son étape, sans jamais atteindre la suivante ; bloqué ou plus lu, il ne glisse plus', () => {
    const t = Date.now(), x = (r: RunSalle, quand = t, plus = {}) => { const c = disposerCarte([{ nom: 'tour', runs: [r], ...plus }], 1200, mesure, quand, memoireCarte());
      return { x: c.appareils[0].x as number, code: c.colonnes[1].x as number, tests: c.colonnes[2].x as number }; };
    const r = { ...run('tour', 'a', 'Session', { lance: 0 }), dernier: new Date(t).toISOString() };
    r.etapes[1]!.debut = new Date(t).toISOString();
    const p0 = x(r), p10 = x(r, t + 10 * 60_000), p600 = x(r, t + 600 * 60_000);
    expect(p0.x).toBe(p0.code); // à l'entrée dans l'étape : sur sa balise
    expect(p10.x).toBeGreaterThan(p0.x + 20);
    expect(p600.x).toBeGreaterThan(p10.x);
    expect(p600.x).toBeLessThan(p600.tests - 20); // dix heures plus tard : toujours avant la colonne suivante
    // un run bloqué, ou d'une machine qu'on ne lit plus, reste où son dernier signe de vie l'a laissé
    expect(x({ ...r, statut: 'bloque' }, t + 600 * 60_000).x).toBe(p0.x);
    expect(x(r, t + 600 * 60_000, { erreur: 'ssh', lu: new Date(t).toISOString() }).x).toBe(p0.x);
  });

  // L1126/t2 (vu par le lead le 10-12 à 23 h 45) : comme la maquette, les avions sont posés sur la ligne de leur machine, pas au-dessus : la
  // rangée 0 (le plus ancien) sur la ligne, puis une au-dessus, une au-dessous, à 26 px ; avant, la route passait sous toutes les rangées
  it('les avions sont sur la ligne de leur machine : le plus ancien dessus, les suivants de part et d’autre, avec 1, 2, 3 ou 4 rangées', () => {
    for (const creneaux of [1, 2, 3, 4]) {
      const runs = Array.from({ length: creneaux }, (_, i) => run('tour', `r${i}`, 'Porte', { lance: 40 - i }));
      const c = disposerCarte([{ nom: 'tour', creneaux, runs }], 1200, mesure);
      expect(c.appareils.map((a: { y: number }) => a.y - c.routes[0].y), `${creneaux} rangées`).toEqual([0, -26, 26, -52].slice(0, creneaux));
    }
  });

  it('deux runs intégrés d’une même machine dans la même vue : deux appareils à Intégré, chacun sur sa rangée', () => {
    const c = disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Intégré', { statut: 'fini' }), run('tour', 'b', 'Intégré', { statut: 'fini', lance: 20 })] }], 1200, mesure);
    const int = c.colonnes.find((x: { nom: string }) => x.nom === 'Intégré').x;
    expect(c.appareils.map((a: { id: string; x: number; eclair: boolean }) => [a.id, a.x, a.eclair])).toEqual([['tour/a', int, true], ['tour/b', int, true]]);
    expect(new Set(c.appareils.map((a: { y: number }) => a.y)).size).toBe(2);
  });

  // spec v3, R4 (était 15 min) : l'avion file vers Intégré, éclair, et quitte le ciel 2 min après
  it('un intégré reste 2 min à Intégré ; à 2 min, il part ; un fini sans intégration n’y est pas', () => {
    const at = (fin: number) => disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Intégré', { statut: 'fini', fin })] }], 1200, mesure).appareils.length;
    expect([at(1.9), at(2.1)]).toEqual([1, 0]);
    const sans = { ...run('tour', 'b', 'Porte', { statut: 'fini' }), integre: undefined };
    expect(disposerCarte([{ nom: 'tour', runs: [sans] }], 1200, mesure).appareils).toEqual([]);
  });

  it('la traînée part de la première balise (Lecture), même quand une source déclare une étape avant le lancement', () => {
    const noms = ['Pré-lecture', ...BASE];
    const c = disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Porte', { noms })] }], 1200, mesure);
    expect(c.colonnes[0].nom).toBe('Lecture');
    expect(c.appareils[0].depart).toBe(c.colonnes[0].x);
    expect(c.appareils[0].x).toBeGreaterThan(c.colonnes[3].x - 1); // dans la colonne Porte
  });

  // passe « maquette + spec » : l'étiquette d'un run en vol est son nom seul (maquette) ; un bloqué dit depuis quand (« < 1 min », jamais « 0 min »)
  it('l’étiquette d’un run en vol ne dit que son nom ; bloqué, elle dit « bloqué depuis N min », « < 1 min » au départ', () => {
    const t = Date.now(), r1 = run('tour', 'a', 'Porte', { lance: 7 });
    expect(sousEtiquette(r1, t)).toBe('');
    const b = (dernier: string) => sousEtiquette({ ...r1, statut: 'bloque', dernier }, t);
    expect(b(avant(7, t))).toBe('bloqué depuis 7 min');
    expect(b(new Date(t - 20_000).toISOString())).toBe('bloqué depuis < 1 min');
    expect(b(avant(75, t))).toBe('bloqué depuis 1 h 15');
    // spec v3, R5 : une question n'occupe pas de place du moteur (« hors place ») ; un quota, si
    expect(sousEtiquette({ ...r1, statut: 'attend', raison: 'question posée' }, t)).toBe('question posée · hors place');
    expect(sousEtiquette({ ...r1, statut: 'attend', raison: 'quota : reprise à 14:00' }, t)).toBe('quota : reprise à 14:00');
  });
});

describe.skipIf(!AVEC_CHROME)('L1126/t1 mouvement dans un vrai navigateur', () => {
  it('changement d’étape : un trajet continu de ~0,6 s le long de la rangée ; la traînée part de Lancé et s’allonge avec l’appareil', async () => {
    const { n, s } = await page(1440, vue([{ nom: 'tour', runs: [run('tour', 'a', 'Session'), run('tour', 'b', 'Lancé', { lance: 5 })] }]));
    await n.eval(attendreQue(`document.querySelectorAll('#avions .appareil').length === 2`));
    const lance = await n.eval<number>(`+[...document.querySelectorAll('.lib-col')].find((t) => t.textContent === 'Lecture').getAttribute('x')`);
    const x0 = (await n.eval<Ou>(auRepos(ou('tour/a')))).x;
    // L1301 : lu image par image, l'appareil avait 33 ms d'avance sur sa traînée en CI (593,68 contre 597,285 : elle à 0 ms, lui à deux images) ; les
    // instants sont posés, l'accord se lit à chacun d'eux avec la même marge.
    await n.eval(auRendu(`document.querySelector('#avions [data-run="tour/a"]').dataset.colonne === 'Porte'`,
      `const out = []; for (let t = 0; t <= 1000; t += 20) { a(t); out.push({ t, ...${ou('tour/a')} }); } a(0); return out;`));
    s.pousser(vue([{ nom: 'tour', runs: [run('tour', 'a', 'Porte'), run('tour', 'b', 'Lancé', { lance: 5 })] }]));
    const out = await n.eval<(Ou & { t: number })[]>(LU);
    const x1 = out.at(-1)!.x, entre = out.filter((e) => e.x > x0 + 1 && e.x < x1 - 1);
    expect(x1).toBeGreaterThan(x0 + 100);
    expect(out[0]!.x).toBeCloseTo(x0, 0); // il part d'où il était
    expect(entre.length, JSON.stringify(out.map((e) => Math.round(e.x)))).toBeGreaterThanOrEqual(20); // des positions intermédiaires : pas de saut
    expect(out.every((e, i) => i === 0 || e.x >= out[i - 1]!.x - 0.5)).toBe(true); // vers l'avant seulement
    expect(new Set(out.map((e) => Math.round(e.y))).size).toBe(1); // le long de sa rangée
    const arrivee = out.find((e) => Math.abs(e.x - x1) < 0.5)!.t;
    expect(arrivee).toBeGreaterThan(400);
    expect(arrivee).toBeLessThan(900);
    // le trajet, joué par le navigateur, finit là où il devait ; la traînée aussi
    const fin = await n.eval<Ou>(auRepos(ou('tour/a')));
    expect(Math.abs(fin.x - x1)).toBeLessThan(5); // au plus le glissement dans la colonne, entre-temps
    for (const e of [...out, fin]) { expect(e.tx).toBeCloseTo(lance, 0); expect(e.ty).toBeCloseTo(e.y, 0); expect(e.tx + e.w).toBeCloseTo(e.x, -0.5); }
    const b = await n.eval<{ tx: number }>(`({ tx: new DOMMatrix(getComputedStyle(document.querySelector('#trainees [data-run="tour/b"]')).transform).e })`);
    expect(b.tx).toBeCloseTo(lance, 0); // la traînée de b (à Lancé) aussi : comparée à la colonne, pas à celle de a
  }, 60_000);

  // revue L1126/t1 (second avis) : aussi avec la réserve par défaut (3 rangées), où le 4e run arrive en cours de suite
  it.each([[1440, 4], [1440, undefined], [700, undefined], [390, undefined]])('à %i px (créneaux : %s), une suite de 4 runs : aucune permutation de rangée, aucun bloc qui saute (blocages, « À bord », éclair, départ)', async (largeur, creneaux) => {
    const six = ['Lancé', 'Maquette', 'Session', 'Porte', 'Revue', 'Intégré'];
    const suite = [
      [run('tour', 'a', 'Session', { lance: 40 }), run('tour', 'b', 'Session', { lance: 30 }), run('tour', 'c', 'Lancé', { lance: 20, noms: six })],
      [run('tour', 'a', 'Porte', { lance: 40 }), run('tour', 'b', 'Session', { lance: 30 }), run('tour', 'c', 'Maquette', { lance: 20, noms: six }), run('tour', 'd', 'Lancé', { lance: 1 })],
      [run('tour', 'a', 'Intégré', { lance: 40, statut: 'fini' }), run('tour', 'b', 'Porte', { lance: 30 }), run('tour', 'c', 'Revue', { lance: 20, noms: six, statut: 'bloque' }), run('tour', 'd', 'Session', { lance: 1 })],
      [run('tour', 'a', 'Intégré', { lance: 40, statut: 'fini' }), run('tour', 'b', 'Intégré', { lance: 30 }), run('tour', 'c', 'Revue', { lance: 20, noms: six, statut: 'bloque' }), run('tour', 'd', 'Porte', { lance: 1, statut: 'bloque' })],
      [run('tour', 'a', 'Intégré', { lance: 40, statut: 'fini', fin: 16 }), run('tour', 'b', 'Intégré', { lance: 30, statut: 'fini' }), run('tour', 'c', 'Revue', { lance: 20, noms: six }), run('tour', 'd', 'Porte', { lance: 1 })],
    ].map((runs) => vue([{ nom: 'tour', ...(creneaux ? { creneaux } : {}), runs }, { nom: 'ci', runs: [run('ci', 'z', 'Porte', { lance: 50 })] }]));
    const { n, pousser } = await page(largeur, suite[0]!);
    const blocs0 = await n.eval<Record<string, number[]>>(BLOCS);
    const ys = new Map<string, number>();
    for (const [i, v] of suite.entries()) {
      if (i) await pousser(v);
      const { blocs, pos } = await n.eval<{ blocs: Record<string, number[]>; pos: Record<string, [number, number]> }>(auRepos(`{ blocs: ${BLOCS}, pos: ${POSITIONS} }`)); // trajets finis
      expect(blocs, `vue ${i + 1}`).toEqual(blocs0);
      if (largeur < 600) continue;
      // L1126/t2 : le plus ancien sur la ligne, le suivant au-dessus, le troisième au-dessous (avions sur leur ligne, comme la maquette)
      if (i === 0) expect(pos['tour/b']![1] < pos['tour/a']![1] && pos['tour/a']![1] < pos['tour/c']![1]).toBe(true);
      for (const [id, [, y]] of Object.entries(pos)) {
        if (ys.has(id)) expect(y, `${id}, vue ${i + 1}`).toBe(ys.get(id));
        ys.set(id, y);
      }
    }
    expect(await n.eval<number>(`document.querySelectorAll('#avions .appareil[data-statut="bloque"], .lr.bloque').length`)).toBe(0); // la dernière vue n'a plus de bloqué
    if (largeur >= 600) expect([...ys.keys()].sort()).toEqual(['ci/z', 'tour/a', 'tour/b', 'tour/c', 'tour/d']);
  }, 90_000);

  // passe « maquette + spec » : plus de ligne d'alerte (absente de la maquette) ; un run bloqué est un avion rouge qui dit « bloqué depuis N min »
  it('deux runs bloqués : chacun est rouge et dit « bloqué depuis », la carte ne saute pas, et chacun se choisit d’un clic', async () => {
    const v = (bloques: number) => vue([{ nom: 'tour', runs: [run('tour', 'a', 'Porte', { statut: bloques > 0 ? 'bloque' : 'vol', lance: 40 }),
      run('tour', 'b', 'Session', { statut: bloques > 1 ? 'bloque' : 'vol', lance: 20 })] }]);
    for (const largeur of [1440, 700, 390]) {
      const { n, pousser } = await page(largeur, v(0));
      const sel = largeur < 600 ? '.lr.bloque' : '#avions .appareil[data-statut="bloque"]';
      const blocs = await n.eval(BLOCS);
      expect(await n.eval<number>(`document.querySelectorAll('${sel}').length`)).toBe(0);
      await pousser(v(1));
      expect(await n.eval(`[...document.querySelectorAll('${sel}')].map((e) => e.dataset.run)`)).toEqual(['tour/a']);
      await pousser(v(2));
      expect(await n.eval(BLOCS)).toEqual(blocs);
      expect(await n.eval(`[...document.querySelectorAll('${sel}')].map((e) => [e.dataset.run, /bloqué depuis (< )?1 min/.test(e.textContent)])`)).toEqual([['tour/a', true], ['tour/b', true]]);
      if (largeur >= 600) expect(await n.eval(`[...document.querySelectorAll('${sel} path')].map((p) => p.getAttribute('fill'))`)).toEqual(['#ff5a5a', '#ff5a5a']);
      expect(await n.eval(`document.getElementById('bord-nom').textContent`)).toBe('atlas:b'); // par défaut : le plus récent
      await n.eval(`document.querySelector('${sel}').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
      expect(await n.eval(`document.getElementById('bord-nom').textContent`)).toBe('atlas:a');
      await fermer.splice(0).reverse().reduce((p, f) => p.then(f), Promise.resolve());
    }
  }, 120_000);

  it('intégration vue en direct : l’éclair attend l’arrivée à Intégré ; un clic pendant le trajet ne l’annule pas ; deux intégrations, deux trajets', async () => {
    const { n, s } = await page(1440, vue([{ nom: 'tour', runs: [run('tour', 'a', 'Porte', { lance: 40 }), run('tour', 'b', 'Porte', { lance: 30 }), run('tour', 'c', 'Session', { lance: 10 })] }]));
    await n.eval(attendreQue(`document.querySelectorAll('#avions .appareil').length === 3`));
    const x0 = await n.eval<Record<string, [number, number]>>(auRepos(POSITIONS));
    // L1301 : pendant le trajet (250 ms), puis après l'arrivée (800 ms), à des instants posés ; le clic tombe entre les deux, l'éclat est resté le même
    await n.eval(auRendu(`document.querySelectorAll('#avions .arrive').length === 2`, `const g = document.querySelector('#avions [data-run="tour/a"]'), eclat = g.querySelector('.eclat'), o = (s) => +getComputedStyle(g.querySelector(s)).opacity;
      a(250); const pendant = { eclat: o('.eclat'), anneaux: o('.anneaux'), x: ${ou('tour/a')}.x };
      document.querySelector('#avions [data-run="tour/c"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); // on choisit un autre run en plein trajet
      const x = ${ou('tour/a')}.x, e = g.querySelector('.eclat');
      a(800); const apres = { meme: e === eclat, etat: e.getAnimations()[0]?.playState ?? 'aucune', opacite: o('.eclat'), bord: document.getElementById('bord-nom').textContent };
      a(0); return { pendant, x, apres };`));
    s.pousser(vue([{ nom: 'tour', runs: [run('tour', 'a', 'Intégré', { lance: 40, statut: 'fini' }), run('tour', 'b', 'Intégré', { lance: 30, statut: 'fini' }), run('tour', 'c', 'Session', { lance: 10 })] }]));
    const { pendant, x, apres } = await n.eval<{ pendant: { eclat: number; anneaux: number; x: number }; x: number; apres: { meme: boolean; etat: string; opacite: number; bord: string } }>(LU);
    expect([pendant.eclat, pendant.anneaux]).toEqual([0, 0]); // pendant le trajet : ni éclat ni anneaux
    expect(pendant.x).toBeGreaterThan(x0['tour/a']![0]);
    expect(x).toBeCloseTo(pendant.x, 0); // le clic ne remet pas le trajet au départ
    expect(apres).toMatchObject({ meme: true, etat: 'running', bord: 'atlas:c' });
    expect(apres.opacite).toBeGreaterThan(0);
    const fin = await n.eval<Record<string, [number, number]>>(auRepos(POSITIONS));
    expect(fin['tour/a']![0]).toBe(fin['tour/b']![0]); // les deux à Intégré
    expect(await n.eval(`[...document.querySelectorAll('#avions .anneaux')].map((a) => getComputedStyle(a).opacity)`)).toEqual(['1', '1']);
  }, 60_000);

  it('deux machines donnent le même id à deux runs (même seconde, même pid) : deux appareils, deux traînées, chacun suivi à part', async () => {
    const { n } = await page(1440, vue([{ nom: 'tour', runs: [run('tour', '20261210100000-42', 'Porte')] }, { nom: 'ci', runs: [run('ci', '20261210100000-42', 'Session')] }]));
    await n.eval(attendreQue(`document.querySelectorAll('#avions .appareil').length === 2`));
    expect(await n.eval(`document.querySelectorAll('#trainees .trainee').length`)).toBe(2);
    await n.eval(`document.querySelector('#avions [data-run="ci/20261210100000-42"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    expect(await n.eval(`document.getElementById('bord-meta').textContent.split(' · ')[0]`)).toBe('ci');
    expect(await n.eval(`[...document.querySelectorAll('#chaine .st.on b')].map((b) => b.textContent)`)).toEqual(['Session']);
  }, 60_000);

  it('Revue : sur la route (colonne) et dans « À bord » (case « Revue auto ») quand le run en a une ; absente de « À bord » sinon', async () => {
    const six = ['Lancé', 'Maquette', 'Session', 'Porte', 'Revue', 'Intégré'];
    const { n } = await page(1440, vue([{ nom: 'tour', runs: [run('tour', 'a', 'Revue', { noms: six, lance: 5 })] }, { nom: 'ci', runs: [run('ci', 'b', 'Porte')] }]));
    await n.eval(attendreQue(`document.querySelectorAll('#avions .appareil').length === 2`));
    expect(await n.eval(`[...document.querySelectorAll('.lib-col')].map((t) => t.textContent)`)).toEqual(['Lecture', 'Code', 'Tests', 'Porte', 'Revue', 'Intégré']);
    expect(await n.eval(`[...document.querySelectorAll('#chaine .st b')].map((b) => b.textContent)`)).toEqual(['Session', 'Porte', 'Revue auto', 'Lead']);
    await n.eval(`document.querySelector('#avions [data-run="ci/b"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    expect(await n.eval(`[...document.querySelectorAll('#chaine .st b')].map((b) => b.textContent)`)).toEqual(['Session', 'Porte', 'Lead']);
  }, 60_000);

  it('30 runs sur trois machines : aucune étiquette n’en recouvre une autre ; une nuit de 300 vues ne fait rien croître', async () => {
    const trente = (k: number) => vue(['portable', 'tour', 'ci'].map((m, j) => ({ nom: m, runs: Array.from({ length: 10 }, (_, i) =>
      run(m, `r${k}-${j}-${i}`, BASE[(i + k) % 3]!, { lance: 5 + i * 3, statut: i % 7 === 3 ? 'bloque' : i === 9 ? 'attend' : 'vol' })) })));
    const { n, pousser } = await page(1440, trente(0));
    await n.eval(attendreQue(`document.querySelectorAll('#avions .appareil').length === 30`));
    const chev = await n.eval<string[]>(auRepos(`(() => { const b = [...document.querySelectorAll('#avions [data-etiquette]')].map((e) => [e.textContent, e.getBoundingClientRect()]); const out = [];
      for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) { const p = b[i][1], q = b[j][1];
        if (p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom) out.push(b[i][0] + ' / ' + b[j][0]); } return out; })()`));
    expect(chev).toEqual([]);
    // revue L1126/t1 (mineur) : aucun seuil de durée de rendu ici — un chiffre de perf sorti du Chrome sans tête ne prouve rien (règle du 21-11)
    // une nuit : des runs qui avancent, partent et arrivent (ids neufs) ; on compare l'état gardé et le tas entre la vue 50 et la vue 300
    for (let k = 1; k <= 50; k++) await pousser(trente(k));
    const t50 = await n.tas(), e50 = await n.eval<Record<string, number>>('window.salleEtat()');
    for (let k = 51; k <= 300; k++) await pousser(trente(k));
    const t300 = await n.tas(), e300 = await n.eval<Record<string, number>>('window.salleEtat()');
    expect({ ...e300, rendreMs: 0, vues: 0 }).toEqual({ ...e50, rendreMs: 0, vues: 0 }); // rangées, statuts, fil vus, nœuds du DOM : les mêmes
    expect(e300.rangs).toBe(30);
    expect(t300 - t50, `tas : ${t50} → ${t300} octets`).toBeLessThan(1_000_000);
  }, 180_000);
});

// Revue L1126/t1 (majeur 4) : le critère de 18 h 47 (2) veut que « la page le dise » ; ces tests lisent ce que la page montre, pas la vue.
describe.skipIf(!AVEC_CHROME)('L1126/t1 la page dit les pannes : source illisible, machine injoignable', () => {
  const panne = (heure: string) => ({ heure, type: 'source', machine: 'tour', lot: '', texte: '/srv/moteur.log illisible : ENOENT', panne: true });
  /** Une vue chargée : la panne d'abord (le serveur la met en tête, filDeBord), puis 200 événements plus récents qu'elle. */
  function chargee(avecPanne: boolean): VueSalle {
    const v = vue([{ nom: 'tour', runs: [run('tour', 'a', 'Porte')] }]);
    const recents = Array.from({ length: 200 }, (_, i) => ({ heure: avant(i / 10), type: 'lance', machine: 'tour', lot: `atlas:L${i}`, texte: `ligne ${i}` }));
    return { ...v, evenements: [...(avecPanne ? [panne(avant(300))] : []), ...recents] };
  }

  // passe « maquette + spec » : la phrase du titre est celle de la spec (« N machines, M projets : … ») ; la panne se lit en tête du fil
  it('une source illisible sous 200 événements plus récents : le fil la montre en tête, et n’en garde que 12 lignes ; guérie, plus rien', async () => {
    const { n, pousser } = await page(1440, chargee(true));
    expect(await n.eval<string>(`document.getElementById('sous-titre').textContent`)).toBe('1 machine, 0 projet : ce qui vole en ce moment, et l\'altitude atteinte aujourd\'hui.');
    expect(await n.eval<number>(`document.querySelectorAll('#fil li').length`)).toBe(12);
    expect(await n.eval(`(() => { const li = document.querySelector('#fil li'); return [li.classList.contains('panne'), li.textContent.includes('/srv/moteur.log illisible')]; })()`)).toEqual([true, true]);
    await pousser(chargee(false));
    expect(await n.eval<number>(`document.querySelectorAll('#fil li.panne').length`)).toBe(0);
  }, 60_000);

  const injoignable = (runs: RunSalle[], erreur?: string): VueSalle => {
    const v = vue([{ nom: 'portable', runs: [run('portable', 'p', 'Session')] }, { nom: 'tour', runs }]);
    return { ...v, machines: v.machines.map((m) => (m.nom === 'tour' && erreur ? { ...m, lire: 'ssh' as const, erreur, lu: '2026-12-10T14:27:41.000Z' } : m)) };
  };
  const ERREUR = 'ssh: connect to host tour port 22: Connection refused';

  // spec v3, R2 (était « injoignable ») : « non lue depuis HH:MM » (l'heure de la dernière lecture réussie), l'erreur au survol, ses avions grisés
  // L1126/t9 : avec le jour quand la dernière lecture n'est pas d'aujourd'hui (« depuis hier à 15:27 », « depuis le 10/12 à 15:27 »), comme l'avion
  const DEPUIS = `non lue ${depuisLe('2026-12-10T14:27:41.000Z')}`;
  const ROUTES = `[...document.querySelectorAll('.etat-route')].map((t) => [t.querySelector('title').textContent, [...t.querySelectorAll('tspan')].map((s) => s.textContent).join(' ')])`;
  it('à 1440 px : une machine injoignable le dit sous sa route en pointillé ambre (ses derniers avions grisés, les autres non) ; lue, rien de tel', async () => {
    const { n, pousser } = await page(1440, injoignable([run('tour', 't', 'Porte')], ERREUR));
    expect(await n.eval(ROUTES)).toEqual([[`non lue : ssh : ${ERREUR}`, DEPUIS]]);
    expect(await n.eval<number>(`document.querySelectorAll('#avions .appareil').length`)).toBe(2); // ses derniers runs restent
    expect(await n.eval(`[...document.querySelectorAll('#avions .appareil')].map((g) => [g.dataset.run, g.classList.contains('grise'), g.querySelector('path').getAttribute('fill')])`))
      .toEqual([['portable/p', false, '#3ee07a'], ['tour/t', true, '#05080d']]); // L1126/t8 : en contour (fond de la carte, trait gris)
    expect(await n.eval(`document.querySelector('#avions [data-run="tour/t"] path').getAttribute('stroke')`)).toBe('#8a9aab');
    expect(await n.eval(`[...document.querySelectorAll('line.route')].map((l) => [l.classList.contains('panne'), l.getAttribute('stroke'), l.getAttribute('stroke-dasharray')])`))
      .toEqual([[false, '#ff5ad9', null], [true, '#ffb627', '6 6']]);
    // le texte de la marge ne recouvre aucune étiquette d'appareil
    expect(await n.eval(`(() => { const t = document.querySelector('.etat-route').getBoundingClientRect();
      return [...document.querySelectorAll('#avions [data-etiquette]')].filter((e) => { const b = e.getBoundingClientRect(); return t.left < b.right && b.left < t.right && t.top < b.bottom && b.top < t.bottom; }).length; })()`)).toBe(0);
    await pousser(injoignable([], ERREUR)); // sans aucun run lu : la route en pointillés le dit
    expect(await n.eval(ROUTES)).toEqual([[`non lue : ssh : ${ERREUR}`, DEPUIS]]);
    await pousser(injoignable([run('tour', 't', 'Porte')]));
    expect(await n.eval<number>(`document.querySelectorAll('.etat-route').length`)).toBe(0);
    expect(await n.eval<number>(`document.querySelectorAll('#avions .appareil.grise, line.route.panne').length`)).toBe(0);
  }, 60_000);

  it('à 390 px : la carte de la machine en panne dit « injoignable depuis » l’heure de sa dernière lecture (l’erreur au survol) ; lue, son sous-titre', async () => {
    const { n, pousser } = await page(390, injoignable([run('tour', 't', 'Porte')], ERREUR));
    expect(await n.eval(`[...document.querySelectorAll('#cartes-etroites .machine')].map((m) => [m.querySelector('.mt b').textContent, m.classList.contains('panne-m'), m.querySelector('.md').textContent, m.querySelector('.md').title])`))
      .toEqual([['portable', false, '', ''], ['tour', true, DEPUIS, `non lue : ssh : ${ERREUR}`]]);
    expect(await n.eval<number>(`document.querySelectorAll('#cartes-etroites .machine.panne-m .lr.grise').length`)).toBe(1); // grisés
    expect(await n.eval<number>(`document.querySelectorAll('#cartes-etroites .machine.panne-m .lr').length`)).toBe(1); // ses derniers runs restent
    await pousser(injoignable([run('tour', 't', 'Porte')]));
    expect(await n.eval<number>(`document.querySelectorAll('#cartes-etroites .panne-m').length`)).toBe(0);
  }, 60_000);
});

describe.skipIf(!AVEC_CHROME)('L1126/t1 téléphone : les balises d’une machine dans l’ordre de la chaîne', () => {
  it('à 390 px : les balises sont les colonnes de la maquette, dans son ordre (Revue avant Intégré quand un run en a une)', async () => {
    const six = ['Lancé', 'Maquette', 'Session', 'Porte', 'Revue', 'Intégré'];
    const { n } = await page(390, vue([{ nom: 'tour', runs: [run('tour', 'a', 'Porte'), run('tour', 'b', 'Maquette', { noms: six, lance: 5 })] }]));
    expect(await n.eval(`[...document.querySelectorAll('#cartes-etroites .balise')].map((b) => b.textContent)`)).toEqual(['Lecture', 'Code', 'Tests', 'Porte', 'Revue', 'Intégré']);
  }, 60_000);
});
