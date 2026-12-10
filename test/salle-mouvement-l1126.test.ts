// L1126/t1 — le mouvement des appareils jugé « très bizarre » par Sylvain (10-12 16 h 12), et la revue de la passe d'avant (b9fafa21).
// Critère du lot : sur une suite de vues de 4 runs, aucune permutation de rangée, aucun saut de mise en page, chaque changement d'étape montre un
// trajet continu (~0,6 s) ; la traînée part de la balise Lancé ; l'éclair part à l'arrivée et un clic ne l'annule pas ; deux intégrations d'une
// même machine ont chacune leur trajet ; deux runs de même id sur deux machines restent deux ; une nuit de vues ne fait rien croître.
// Mesuré dans un vrai Chrome sans tête, piloté par CDP (test/salle-navigateur.ts) : le test pousse les vues une à une et lit la page.
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error module de la page, sans déclaration de types
import { attribuerRangs, boitesEtiquettes, disposerCarte, memoireCarte, recouvre, sousEtiquette } from '../templates/salle/disposition.mjs';
import type { EtapeRun, RunSalle, VueSalle } from '../src/salle/salle-types.js';
import { AVEC_CHROME, navigateur, serveurDeVues } from './salle-navigateur.js';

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
  await n.eval(attendreQue(`document.querySelector('#alertes .calme, #alertes .alerte') && document.fonts.status === 'loaded' && window.salleEtat`));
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

/** Les blocs de la page : haut et hauteur de chacun. */
const BLOCS = `(() => { const r = (s) => { const e = document.querySelector(s).getBoundingClientRect(); return [Math.round(e.top), Math.round(e.height)]; };
  return { alertes: r('#alertes'), carte: r('#carte-bloc'), bord: r('#bord'), bas: r('.low')[0] }; })()`; // le fil, en bas, grandit vers le bas : seul son haut compte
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
    expect(h([...deux, run('tour', 'c', 'Lancé')], 2)).toBeGreaterThan(h0); // un troisième run au-delà des 2 créneaux déclarés : elle grandit, une fois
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
    const carte = (n: number) => disposerCarte([{ nom: 'tour', runs: runs(n) }, { nom: 'ci', runs: [run('ci', 'z', 'Session')] }], 1200, mesure, t, memoire);
    const pos = (c: { appareils: { id: string; x: number; y: number }[] }) => Object.fromEntries(c.appareils.map((a) => [a.id, [a.x, a.y]]));
    const p3 = pos(carte(3)), c4 = carte(4), p4 = pos(c4);
    for (const id of Object.keys(p3)) expect(p4[id], id).toEqual(p3[id]);
    const b = boitesEtiquettes(c4) as { x: number; y: number; l: number; h: number }[];
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) expect(recouvre(b[i], b[j])).toBe(false);
  });

  it('les colonnes de cadence run sont là d’emblée : une étape Revue qui apparaît ne déplace aucun appareil resté à son étape', () => {
    const memoire = memoireCarte(), t = Date.now(), six = ['Lancé', 'Maquette', 'Session', 'Porte', 'Revue', 'Intégré'];
    const avantRevue = disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Session'), run('tour', 'b', 'Porte', { lance: 20 })] }], 1200, mesure, t, memoire);
    expect(avantRevue.colonnes.map((c: { nom: string }) => c.nom)).toEqual(six);
    const apres = disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Session'), run('tour', 'b', 'Revue', { lance: 20, noms: six })] }], 1200, mesure, t, memoire);
    const x = (c: { appareils: { id: string; x: number }[] }, id: string) => c.appareils.find((a) => a.id === id)!.x;
    expect(x(apres, 'tour/a')).toBe(x(avantRevue, 'tour/a'));
    expect(x(apres, 'tour/b')).toBeGreaterThan(x(avantRevue, 'tour/b'));
    // une étape hors de la chaîne de cadence run (une source la déclare) entre quand un run l'a, puis reste
    const pre = disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Session', { noms: ['Pré-lecture', ...BASE] })] }], 1200, mesure, t, memoire);
    expect(pre.colonnes.map((c: { nom: string }) => c.nom)).toEqual(['Pré-lecture', ...six]);
    expect(disposerCarte([{ nom: 'tour', runs: [] }], 1200, mesure, t, memoire).colonnes.map((c: { nom: string }) => c.nom)).toEqual(['Pré-lecture', ...six]);
  });

  it('la route passe entre deux rangées : aucune traînée sur elle, avec 1, 2, 3 ou 4 rangées', () => {
    for (const creneaux of [1, 2, 3, 4]) {
      const runs = Array.from({ length: creneaux }, (_, i) => run('tour', `r${i}`, 'Porte', { lance: 40 - i }));
      const c = disposerCarte([{ nom: 'tour', creneaux, runs }], 1200, mesure);
      for (const a of c.appareils) expect(Math.abs(a.y - c.routes[0].y), `${creneaux} rangées, ${a.id}`).toBeGreaterThanOrEqual(13); // une demi-rangée (26 px depuis la revue L1126/t1)
    }
  });

  it('deux runs intégrés d’une même machine dans la même vue : deux appareils à Intégré, chacun sur sa rangée', () => {
    const c = disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Intégré', { statut: 'fini' }), run('tour', 'b', 'Intégré', { statut: 'fini', lance: 20 })] }], 1200, mesure);
    const int = c.colonnes.find((x: { nom: string }) => x.nom === 'Intégré').x;
    expect(c.appareils.map((a: { id: string; x: number; eclair: boolean }) => [a.id, a.x, a.eclair])).toEqual([['tour/a', int, true], ['tour/b', int, true]]);
    expect(new Set(c.appareils.map((a: { y: number }) => a.y)).size).toBe(2);
  });

  it('un intégré reste 15 min à Intégré ; à 15 min, il part ; un fini sans intégration n’y est pas', () => {
    const at = (fin: number) => disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Intégré', { statut: 'fini', fin })] }], 1200, mesure).appareils.length;
    expect([at(14.9), at(15.1)]).toEqual([1, 0]);
    const sans = { ...run('tour', 'b', 'Porte', { statut: 'fini' }), integre: undefined };
    expect(disposerCarte([{ nom: 'tour', runs: [sans] }], 1200, mesure).appareils).toEqual([]);
  });

  it('la traînée part de la balise Lancé, même quand une source déclare une étape avant elle', () => {
    const noms = ['Pré-lecture', ...BASE];
    const c = disposerCarte([{ nom: 'tour', runs: [run('tour', 'a', 'Porte', { noms })] }], 1200, mesure);
    const x = (n: string) => c.colonnes.find((k: { nom: string }) => k.nom === n).x;
    expect(c.appareils[0].depart).toBe(x('Lancé'));
    expect(c.appareils[0].depart).toBeGreaterThan(x('Pré-lecture'));
  });

  it('l’étiquette dit le temps de vol depuis le lancement, pas « 0 min » à l’entrée d’une étape ; « < 1 min » au départ', () => {
    const t = Date.now(), r1 = run('tour', 'a', 'Porte', { lance: 7 });
    r1.etapes[2]!.debut = new Date(t - 10_000).toISOString(); // entré en porte il y a 10 s
    expect(sousEtiquette(r1, t)).toBe('porte · en vol 7 min');
    expect(sousEtiquette({ ...r1, debut: new Date(t - 20_000).toISOString() }, t)).toBe('porte · en vol < 1 min');
    expect(sousEtiquette({ ...r1, debut: avant(75, t) }, t)).toBe('porte · en vol 1 h 15');
  });
});

describe.skipIf(!AVEC_CHROME)('L1126/t1 mouvement dans un vrai navigateur', () => {
  it('changement d’étape : un trajet continu de ~0,6 s le long de la rangée ; la traînée part de Lancé et s’allonge avec l’appareil', async () => {
    const { n, s } = await page(1440, vue([{ nom: 'tour', runs: [run('tour', 'a', 'Session'), run('tour', 'b', 'Lancé', { lance: 5 })] }]));
    await n.eval(attendreQue(`document.querySelectorAll('#avions .appareil').length === 2`));
    const lance = await n.eval<number>(`+[...document.querySelectorAll('.lib-col')].find((t) => t.textContent === 'Lancé').getAttribute('x')`);
    await n.eval(`void (window.__ech = (async () => { const g = document.querySelector('#avions [data-run="tour/a"]'), t = document.querySelector('#trainees [data-run="tour/a"]');
      const out = []; const x0 = new DOMMatrix(getComputedStyle(g).transform).e;
      for (let i = 0; i < 1000 && new DOMMatrix(getComputedStyle(g).transform).e === x0; i++) await new Promise((r) => setTimeout(r, 5));
      const t0 = performance.now();
      while (performance.now() - t0 < 1000) { const m = new DOMMatrix(getComputedStyle(g).transform), tm = new DOMMatrix(getComputedStyle(t).transform);
        out.push({ t: performance.now() - t0, x: m.e, y: m.f, tx: tm.e, ty: tm.f, w: parseFloat(getComputedStyle(t.firstChild).width) }); await new Promise((r) => requestAnimationFrame(r)); }
      return { x0, out }; })())`);
    s.pousser(vue([{ nom: 'tour', runs: [run('tour', 'a', 'Porte'), run('tour', 'b', 'Lancé', { lance: 5 })] }]));
    const { x0, out } = await n.eval<{ x0: number; out: { t: number; x: number; y: number; tx: number; ty: number; w: number }[] }>('window.__ech');
    const x1 = out.at(-1)!.x, entre = out.filter((e) => e.x > x0 + 1 && e.x < x1 - 1);
    expect(x1).toBeGreaterThan(x0 + 100);
    expect(entre.length, JSON.stringify(out.map((e) => Math.round(e.x)))).toBeGreaterThanOrEqual(5); // des positions intermédiaires : pas de saut
    expect(out.every((e, i) => i === 0 || e.x >= out[i - 1]!.x - 0.5)).toBe(true); // vers l'avant seulement
    expect(new Set(out.map((e) => Math.round(e.y))).size).toBe(1); // le long de sa rangée
    const arrivee = out.find((e) => Math.abs(e.x - x1) < 0.5)!.t;
    expect(arrivee).toBeGreaterThan(400);
    expect(arrivee).toBeLessThan(900);
    for (const e of out) { expect(e.tx).toBeCloseTo(lance, 0); expect(e.ty).toBeCloseTo(e.y, 0); expect(e.tx + e.w).toBeCloseTo(e.x, -0.5); }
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
      await new Promise((ok) => setTimeout(ok, 700)); // trajets finis
      expect(await n.eval(BLOCS), `vue ${i + 1}`).toEqual(blocs0);
      if (largeur < 600) continue;
      const pos = await n.eval<Record<string, [number, number]>>(POSITIONS);
      if (i === 0) expect(pos['tour/a']![1] > pos['tour/b']![1] && pos['tour/b']![1] > pos['tour/c']![1]).toBe(true); // l'ordre de lancement, le plus ancien contre la route
      for (const [id, [, y]] of Object.entries(pos)) {
        if (ys.has(id)) expect(y, `${id}, vue ${i + 1}`).toBe(ys.get(id));
        ys.set(id, y);
      }
    }
    expect(await n.eval<number>(`document.querySelectorAll('#alertes [data-run]').length`)).toBe(0); // la dernière vue n'a plus de bloqué
    if (largeur >= 600) expect([...ys.keys()].sort()).toEqual(['ci/z', 'tour/a', 'tour/b', 'tour/c', 'tour/d']);
  }, 90_000);

  it('deux runs bloqués : la ligne d’alerte garde sa hauteur, nomme les deux, et chacun se choisit d’un clic', async () => {
    const v = (bloques: number) => vue([{ nom: 'tour', runs: [run('tour', 'a', 'Porte', { statut: bloques > 0 ? 'bloque' : 'vol', lance: 40 }),
      run('tour', 'b', 'Session', { statut: bloques > 1 ? 'bloque' : 'vol', lance: 20 })] }]);
    for (const largeur of [1440, 700, 390]) {
      const { n, pousser } = await page(largeur, v(0));
      const h = await n.eval<number>(`document.getElementById('alertes').getBoundingClientRect().height`);
      await pousser(v(1));
      expect(await n.eval<number>(`document.getElementById('alertes').getBoundingClientRect().height`)).toBe(h);
      await pousser(v(2));
      expect(await n.eval<number>(`document.getElementById('alertes').getBoundingClientRect().height`)).toBe(h);
      expect(await n.eval(`[...document.querySelectorAll('#alertes [data-run]')].map((e) => e.dataset.run)`)).toEqual(['tour/a', 'tour/b']);
      await n.eval(`document.querySelector('#alertes .puce').click()`);
      expect(await n.eval(`document.getElementById('bord-nom').textContent`)).toBe('atlas:b');
      await fermer.splice(0).reverse().reduce((p, f) => p.then(f), Promise.resolve());
    }
  }, 120_000);

  it('intégration vue en direct : l’éclair attend l’arrivée à Intégré ; un clic pendant le trajet ne l’annule pas ; deux intégrations, deux trajets', async () => {
    const { n, s } = await page(1440, vue([{ nom: 'tour', runs: [run('tour', 'a', 'Porte', { lance: 40 }), run('tour', 'b', 'Porte', { lance: 30 }), run('tour', 'c', 'Session', { lance: 10 })] }]));
    await n.eval(attendreQue(`document.querySelectorAll('#avions .appareil').length === 3`));
    const x0 = await n.eval<Record<string, [number, number]>>(POSITIONS);
    s.pousser(vue([{ nom: 'tour', runs: [run('tour', 'a', 'Intégré', { lance: 40, statut: 'fini' }), run('tour', 'b', 'Intégré', { lance: 30, statut: 'fini' }), run('tour', 'c', 'Session', { lance: 10 })] }]));
    await n.eval(attendreQue(`document.querySelectorAll('#avions .arrive').length === 2`, `window.__eclat = document.querySelector('#avions [data-run="tour/a"] .eclat')`));
    const pendant = await n.eval<{ eclat: string; anneaux: string; x: number }>(`new Promise((ok) => setTimeout(() => { const g = document.querySelector('#avions [data-run="tour/a"]');
      ok({ eclat: getComputedStyle(g.querySelector('.eclat')).opacity, anneaux: getComputedStyle(g.querySelector('.anneaux')).opacity, x: new DOMMatrix(getComputedStyle(g).transform).e }); }, 250))`);
    expect([pendant.eclat, pendant.anneaux]).toEqual(['0', '0']); // pendant le trajet : ni éclat ni anneaux
    expect(pendant.x).toBeGreaterThan(x0['tour/a']![0]);
    await n.eval(`document.querySelector('#avions [data-run="tour/c"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`); // on choisit un autre run en plein trajet
    const apres = await n.eval<{ meme: boolean; etat: string; opacite: number; bord: string }>(`new Promise((ok) => setTimeout(() => { const e = document.querySelector('#avions [data-run="tour/a"] .eclat');
      ok({ meme: e === window.__eclat, etat: e.getAnimations()[0]?.playState ?? 'aucune', opacite: +getComputedStyle(e).opacity, bord: document.getElementById('bord-nom').textContent }); }, 550))`);
    expect(apres).toMatchObject({ meme: true, etat: 'running', bord: 'atlas:c' });
    expect(apres.opacite).toBeGreaterThan(0);
    const fin = await n.eval<Record<string, [number, number]>>(`new Promise((ok) => setTimeout(() => ok(${POSITIONS}), 1500))`);
    expect(fin['tour/a']![0]).toBe(fin['tour/b']![0]); // les deux à Intégré
    expect(await n.eval(`[...document.querySelectorAll('#avions .anneaux')].map((a) => getComputedStyle(a).opacity)`)).toEqual(['1', '1']);
  }, 60_000);

  it('deux machines donnent le même id à deux runs (même seconde, même pid) : deux appareils, deux traînées, chacun suivi à part', async () => {
    const { n } = await page(1440, vue([{ nom: 'tour', runs: [run('tour', '20261210100000-42', 'Porte')] }, { nom: 'ci', runs: [run('ci', '20261210100000-42', 'Session')] }]));
    await n.eval(attendreQue(`document.querySelectorAll('#avions .appareil').length === 2`));
    expect(await n.eval(`document.querySelectorAll('#trainees .trainee').length`)).toBe(2);
    await n.eval(`document.querySelector('#avions [data-run="ci/20261210100000-42"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    expect(await n.eval(`document.getElementById('bord-meta').textContent.split(' · ')[0]`)).toBe('ci');
    expect(await n.eval(`[...document.querySelectorAll('#chaine .st.actif b')].map((b) => b.textContent)`)).toEqual(['Session']);
  }, 60_000);

  it('Maquette et Revue : sur la route (balises) et dans « À bord » quand le run les a ; absentes sinon', async () => {
    const six = ['Lancé', 'Maquette', 'Session', 'Porte', 'Revue', 'Intégré'];
    const { n } = await page(1440, vue([{ nom: 'tour', runs: [run('tour', 'a', 'Revue', { noms: six })] }, { nom: 'ci', runs: [run('ci', 'b', 'Porte')] }]));
    await n.eval(attendreQue(`document.querySelectorAll('#avions .appareil').length === 2`));
    expect(await n.eval(`[...document.querySelectorAll('.lib-col')].map((t) => t.textContent)`)).toEqual(six);
    expect(await n.eval(`[...document.querySelectorAll('#chaine .st b')].map((b) => b.textContent)`)).toEqual(six);
    await n.eval(`document.querySelector('#avions [data-run="ci/b"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    expect(await n.eval(`[...document.querySelectorAll('#chaine .st b')].map((b) => b.textContent)`)).toEqual(BASE);
  }, 60_000);

  it('30 runs sur trois machines : aucune étiquette n’en recouvre une autre ; une nuit de 300 vues ne fait rien croître', async () => {
    const trente = (k: number) => vue(['portable', 'tour', 'ci'].map((m, j) => ({ nom: m, runs: Array.from({ length: 10 }, (_, i) =>
      run(m, `r${k}-${j}-${i}`, BASE[(i + k) % 3]!, { lance: 5 + i * 3, statut: i % 7 === 3 ? 'bloque' : i === 9 ? 'attend' : 'vol' })) })));
    const { n, pousser } = await page(1440, trente(0));
    await n.eval(attendreQue(`document.querySelectorAll('#avions .appareil').length === 30`));
    const chev = await n.eval<string[]>(`(() => { const b = [...document.querySelectorAll('#avions [data-etiquette]')].map((e) => [e.textContent, e.getBoundingClientRect()]); const out = [];
      for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) { const p = b[i][1], q = b[j][1];
        if (p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom) out.push(b[i][0] + ' / ' + b[j][0]); } return out; })()`);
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

  it('une source illisible sous 200 événements plus récents : le titre la compte, le fil la montre en tête ; guérie, ni l’un ni l’autre', async () => {
    const { n, pousser } = await page(1440, chargee(true));
    expect(await n.eval<string>(`document.getElementById('sous-titre').textContent`)).toMatch(/· 1 source illisible ·/);
    expect(await n.eval(`(() => { const li = document.querySelector('#fil li'); return [li.classList.contains('panne'), li.textContent.includes('/srv/moteur.log illisible')]; })()`)).toEqual([true, true]);
    await pousser(chargee(false));
    expect(await n.eval<string>(`document.getElementById('sous-titre').textContent`)).not.toMatch(/illisible/);
    expect(await n.eval<number>(`document.querySelectorAll('#fil li.panne').length`)).toBe(0);
  }, 60_000);

  const injoignable = (runs: RunSalle[], erreur?: string): VueSalle => {
    const v = vue([{ nom: 'portable', runs: [run('portable', 'p', 'Session')] }, { nom: 'tour', runs }]);
    return { ...v, machines: v.machines.map((m) => (m.nom === 'tour' && erreur ? { ...m, lire: 'ssh' as const, erreur, lu: '2026-12-10T14:27:41.000Z' } : m)) };
  };
  const ERREUR = 'ssh: connect to host tour port 22: Connection refused';

  it('à 1440 px : une machine injoignable le dit dans la marge de sa route (avec ses derniers runs) et dans le titre ; lue, rien de tel', async () => {
    const { n, pousser } = await page(1440, injoignable([run('tour', 't', 'Porte')], ERREUR));
    expect(await n.eval(`[...document.querySelectorAll('.etat-route')].map((t) => t.textContent)`)).toEqual([`injoignable : ${ERREUR}`]);
    expect(await n.eval<number>(`document.querySelectorAll('#avions .appareil').length`)).toBe(2); // ses derniers runs restent
    expect(await n.eval<string>(`document.getElementById('sous-titre').textContent`)).toMatch(/· 1 injoignable ·/);
    // le texte de la marge ne recouvre aucune étiquette d'appareil
    expect(await n.eval(`(() => { const t = document.querySelector('.etat-route').getBoundingClientRect();
      return [...document.querySelectorAll('#avions [data-etiquette]')].filter((e) => { const b = e.getBoundingClientRect(); return t.left < b.right && b.left < t.right && t.top < b.bottom && b.top < t.bottom; }).length; })()`)).toBe(0);
    await pousser(injoignable([], ERREUR)); // sans aucun run lu : la route en pointillés le dit
    expect(await n.eval(`[...document.querySelectorAll('.etat-route')].map((t) => t.textContent)`)).toEqual([`injoignable : ${ERREUR}`]);
    await pousser(injoignable([run('tour', 't', 'Porte')]));
    expect(await n.eval<number>(`document.querySelectorAll('.etat-route').length`)).toBe(0);
    expect(await n.eval<string>(`document.getElementById('sous-titre').textContent`)).not.toMatch(/injoignable/);
  }, 60_000);

  it('à 390 px : la carte de la machine en panne dit l’erreur et l’heure de sa dernière lecture ; lue, son libellé', async () => {
    const { n, pousser } = await page(390, injoignable([run('tour', 't', 'Porte')], ERREUR));
    const heure = new Date('2026-12-10T14:27:41.000Z').toTimeString().slice(0, 8);
    expect(await n.eval(`[...document.querySelectorAll('#cartes-etroites .machine')].map((m) => [m.querySelector('.mt b').textContent, m.classList.contains('panne-m'), m.querySelector('.md').textContent])`))
      .toEqual([['portable', false, 'local'], ['tour', true, `injoignable : ${ERREUR} · dernière lecture ${heure}`]]);
    expect(await n.eval<number>(`document.querySelectorAll('#cartes-etroites .machine.panne-m .lr').length`)).toBe(1); // ses derniers runs restent
    await pousser(injoignable([run('tour', 't', 'Porte')]));
    expect(await n.eval<number>(`document.querySelectorAll('#cartes-etroites .panne-m').length`)).toBe(0);
  }, 60_000);
});

describe.skipIf(!AVEC_CHROME)('L1126/t1 téléphone : les balises d’une machine dans l’ordre de la chaîne', () => {
  it('à 390 px, un run avec Maquette après un run sans : Maquette entre Lancé et Session, pas en dernier', async () => {
    const six = ['Lancé', 'Maquette', 'Session', 'Porte', 'Revue', 'Intégré'];
    const { n } = await page(390, vue([{ nom: 'tour', runs: [run('tour', 'a', 'Porte'), run('tour', 'b', 'Maquette', { noms: six, lance: 5 })] }]));
    expect(await n.eval(`[...document.querySelectorAll('#cartes-etroites .balise')].map((b) => b.textContent)`)).toEqual(six);
  }, 60_000);
});
