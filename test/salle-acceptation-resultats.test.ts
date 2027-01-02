// L1348 : critères 13 et 21 de la fiche v11 (§ 12) : les graphiques de 30 jours et les trois cadrans, lus à l'écran point par point : la fiche ne dit
// pas comment ils sont faits, elle dit ce qu'on y voit (§ 4.11, § 9). Jeu figé : test/fixtures/salle-acceptation/calculs.json (noms inventés).
import { afterEach, describe, expect, it } from 'vitest';
import { a, fermerTout, ouvrir, presents, surEcran, teinteDe, vue, z, type Page, type Vue } from './salle-acceptation.js';

afterEach(fermerTout);

/** Les graphiques de [resultats], dans l'ordre de la fiche : chacun est un arrêt de tabulation (§ 11) qui n'est pas un bouton. */
const GRAPHIQUES = `${z('resultats')} [tabindex="0"]:not(button)`;
const INTEGRES = 0, DUREE = 2;

/** Les 30 colonnes d'un graphique : points dessinés depuis la base, hauteur du sommet, trous entre les deux, couleur du bas. */
async function colonnes(p: Page, rang: number) {
  const r = await p.lire((q: string, i: number) => {
    const e = [...document.querySelectorAll(q)].filter((x) => x.checkVisibility())[i];
    if (!e) return null;
    e.scrollIntoView({ block: 'center' });
    const b = e.getBoundingClientRect();
    return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)];
  }, GRAPHIQUES, rang);
  if (!r) throw new Error(`pas de graphique n° ${rang + 1} dans [resultats] (arrêt de tabulation du § 11)`);
  return surEcran(p, (px, l, [x0, y0, w, h]: number[]) => {
    const en = (x: number, y: number) => { const i = (y * l + x) * 4; return [px[i]!, px[i + 1]!, px[i + 2]!]; };
    const compte = new Map<string, number>();
    for (let y = y0!; y < y0! + h!; y++) for (let x = x0!; x < x0! + w!; x += 2) { const k = en(x, y).join(); compte.set(k, (compte.get(k) ?? 0) + 1); }
    const fond = [...compte].sort((p1, p2) => p2[1] - p1[1])[0]![0].split(',').map(Number);
    const plein = (x: number, y: number) => en(x, y).some((v, i) => Math.abs(v - fond[i]!) > 14);
    const xs = Array.from({ length: 30 }, (_, i) => Math.round(x0! + ((i + 0.5) * w!) / 30));
    // la base : la ligne sous laquelle le plus de colonnes s'arrêtent
    const bases = new Map<number, number>();
    for (const x of xs) for (let y = y0!; y < y0! + h!; y++) if (plein(x, y) && !plein(x, y + 1)) bases.set(y, (bases.get(y) ?? 0) + 1);
    const base = [...bases].sort((p1, p2) => p2[1] - p1[1])[0]![0];
    return xs.map((x) => {
      let haut = base, trous: number[] = [], vide = 0;
      for (let y = base; y >= y0! && vide < 6; y--) if (plein(x, y)) { if (vide) trous.push(vide); vide = 0; haut = y; } else vide++;
      if (!plein(x, base)) { haut = base + 1; trous = []; }
      let sommet = 0;
      while (sommet < base - haut && plein(x, haut + sommet)) sommet++;
      return { h: base - haut + 1, trous, sommet, rgb: en(x, base) };
    });
  }, r);
}

/** Un cadran, lu à l'écran : arc rouge et aiguille en part de l'échelle (0 à gauche, 1 à droite), et son nom lu par un lecteur d'écran. */
async function cadran(p: Page, rang: number) {
  const r = await p.lire((q: string, i: number) => {
    const e = [...document.querySelectorAll(q)].filter((x) => x.checkVisibility())[i];
    if (!e) return null;
    e.scrollIntoView({ block: 'center' });
    const b = e.getBoundingClientRect(), nomme = e.matches('[role="img"]') ? e : e.querySelector('[role="img"]');
    return { boite: [b.left, b.top, b.right, b.bottom].map(Math.round), nom: (nomme?.getAttribute('aria-label') ?? '').replace(/[\s\u00a0\u202f]+/g, ' ') };
  }, z('cadran'), rang);
  if (!r) throw new Error(`pas de [cadran] n° ${rang + 1}`);
  const vu = await surEcran(p, (px, l, [x1, y1, x2, y2]: number[]) => {
    const pres = (i: number, c: number[], d: number) => c.every((v, k) => Math.abs(px[i + k]! - v) <= d);
    const rouges: number[][] = [], bleus: number[][] = [], blancs: number[][] = [];
    for (let y = y1!; y < y2!; y++) for (let x = x1!; x < x2!; x++) {
      const i = (y * l + x) * 4;
      if (pres(i, [0xe5, 0x53, 0x4b], 10)) rouges.push([x, y]);
      else if (pres(i, [0x56, 0x77, 0xa8], 10)) bleus.push([x, y]);
      else if (px[i]! > 225 && px[i + 1]! > 225 && px[i + 2]! > 225) blancs.push([x, y]);
    }
    const arcs = [...rouges, ...bleus];
    if (!arcs.length) return null;
    const g = Math.min(...arcs.map((q) => q[0]!)), d = Math.max(...arcs.map((q) => q[0]!)), cx = (g + d) / 2, cy = Math.max(...arcs.map((q) => q[1]!)), R = (d - g) / 2;
    const part = ([x, y]: number[]) => 1 - Math.atan2(cy - y!, x! - cx) / Math.PI, loin = ([x, y]: number[]) => Math.hypot(x! - cx, y! - cy);
    const pr = rouges.filter((q) => loin(q) > 0.7 * R).map(part);
    const bout = blancs.filter((q) => q[1]! <= cy + 1 && loin(q) <= R + 3).sort((p1, p2) => loin(p2) - loin(p1))[0];
    return { rouge: pr.length ? [Math.min(...pr), Math.max(...pr)] : null, aiguille: bout && loin(bout) > 0.4 * R ? part(bout) : null };
  }, r.boite);
  if (!vu) throw new Error(`[cadran] n° ${rang + 1} : ni arc normal (#5677a8) ni arc rouge (#e5534b)`);
  return { ...vu, nom: r.nom };
}
/** À 4 % de l'échelle près : un demi-cercle de 96 px et un trait de 9 px ne se lisent pas mieux. */
const pres = (x: number | null | undefined, attendu: number, quoi: string) => { expect(x, quoi).not.toBeNull(); expect(Math.abs(x! - attendu), `${quoi} : ${x} pour ${attendu}`).toBeLessThan(0.04); };

/** La vue où le premier coup, puis les intégrés, du jour valent ceci : les seuils et `rouge` sont ceux que le serveur calcule. */
const premierCoup = (n: number | null, sur: number | null, pourcent: number | null, rouge: boolean) => vue((v) => {
  Object.assign(v.chiffres.premierCoup, { n, sur, pourcent, rouge });
  v.performance.jours.at(-1)!.premierCoup = n === null ? null : { n, sur: sur! };
});
const troisIntegres = (heure: string, rouge: boolean) => vue((v: Vue) => {
  v.maintenant = a(heure);
  for (const m of v.machines) m.lu = v.maintenant;
  Object.assign(v.chiffres.integres, { n: 3, rouge });
  v.performance.jours.at(-1)!.integres = 3;
  const gardes = v.lots.filter((l) => l.colonne === 'integres').slice(0, 3); // les plus récents, dans l’ordre du serveur
  v.lots = v.lots.filter((l) => l.colonne !== 'integres' || gardes.includes(l));
  v.chiffres.enLigne = []; v.journee = []; v.evenements = [];
});

// Joué partout, sans navigateur : un fichier dont tous les tests sont sautés ne fait pas son ménage et compte « non joué » (L1003).
it('jeu figé des critères 13 et 21 : 30 jours, un à 23 h 29, un non mesuré, des jours à zéro', () => {
  const jours = vue().performance.jours;
  expect([jours.length, jours.filter((j) => j.duree === 23 * 60 + 29).length, jours.filter((j) => j.integres === null).length]).toEqual([30, 1, 1]);
  expect(jours.filter((j) => j.integres === 0).length).toBeGreaterThan(0);
});

describe.skipIf(!process.env.CADENCE_ACCEPTATION)('L1348 — critères 13 et 21, graphiques et cadrans', () => {
  it('critère 13b : dans [resultats], le jour à 23 h 29 a sa barre coupée par une encoche et « 23 h 29 » se lit ; null et 0 sont dessinés différemment', async () => {
    const v = vue(), p = await ouvrir(v, 1920, 900), jours = v.performance.jours;
    const coupe = jours.findIndex((j) => j.duree === 1409), nul = jours.findIndex((j) => j.integres === null), zeros = jours.flatMap((j, i) => (j.integres === 0 ? [i] : []));
    expect([coupe, nul, zeros]).toEqual([11, 3, [4, 12, 18, 19]]);

    const duree = await colonnes(p, DUREE), haut = Math.max(...duree.map((c) => c.h));
    expect(duree[coupe]!.h, 'elle monte jusqu’en haut').toBe(haut);
    expect(duree[coupe]!.trous, 'une seule encoche').toHaveLength(1);
    expect(Math.abs(duree[coupe]!.trous[0]! - 3), 'de 3 px').toBeLessThanOrEqual(1);
    expect(Math.abs(duree[coupe]!.sommet - 8), 'à 8 px du sommet').toBeLessThanOrEqual(1);
    jours.forEach((j, i) => { if (j.duree !== null && j.duree < 360) expect(duree[i]!.trous, `${j.jour} tient sous 6 h : entière`).toEqual([]); });
    // 3 h font la moitié de la hauteur : l'échelle s'arrête à 6 h, le jour à 23 h n'écrase pas les autres
    jours.forEach((j, i) => { if (j.duree !== null && j.duree < 360 && j.duree > 30) expect(Math.abs(duree[i]!.h / haut - j.duree / 360), `${j.jour} : ${j.duree} min`).toBeLessThan(0.06); });

    const integres = await colonnes(p, INTEGRES), sommet = Math.max(...integres.map((c) => c.h));
    expect(integres[nul]!.h, 'pas mesuré : un trait de 2 px').toBeLessThanOrEqual(2);
    for (const i of zeros) {
      expect(integres[i]!, `${jours[i]!.jour} : 0 ne se dessine pas comme null`).not.toEqual(integres[nul]!);
      expect(Math.abs(integres[i]!.h - sommet * 0.06), '0 : une barre pleine de 6 % de la hauteur').toBeLessThanOrEqual(1.5);
    }

    await p.clic(z('tableau-ouvrir'));
    expect(await p.manque('detail', ['23 h 29'])).toEqual([]);
  }, 60_000);

  it('critère 21b : 47 % → aiguille de [cadran] hors du rouge ; 13 % de 15 lots → dans le rouge, valeur rouge et « zone rouge » ; 13 % de 4 lots → pas de rouge', async () => {
    const p = await ouvrir(vue(), 1920, 900), COUP = 1;
    const sain = await cadran(p, COUP);
    pres(sain.rouge?.[0], 0, 'l’arc rouge part de la gauche');
    pres(sain.rouge?.[1], 0.4, 'et finit à 40 %');
    pres(sain.aiguille, 0.47, 'l’aiguille');
    expect(sain.nom).toBe('cadran : 47 sur 100, rouge sous 40 %');
    expect(await teinteDe(p, z('resultats'), '47 %')).toBe('gris');
    expect(presents(await p.texte(z('resultats')), ['zone rouge'])).toEqual([]);
    const delai = await cadran(p, 2);
    pres(delai.rouge?.[0], 2 / 3, 'durée : rouge dès 8 h sur 12');
    pres(delai.rouge?.[1], 1, 'durée : rouge à droite');
    pres(delai.aiguille, 95 / 720, 'durée : 1 h 35 sur 12 h');

    await p.pousser(premierCoup(2, 15, 13, true));
    const bas = await cadran(p, COUP);
    pres(bas.aiguille, 0.13, 'l’aiguille');
    expect(bas.aiguille!).toBeLessThan(bas.rouge![1]!);
    expect(await teinteDe(p, z('resultats'), '13 %')).toBe('rouge');
    expect(await p.manque('resultats', ['zone rouge', 'rouge sous 40 %'])).toEqual([]);

    await p.pousser(premierCoup(1, 4, 13, false));
    expect(await teinteDe(p, z('resultats'), '13 %'), 'trop peu de lots jugés').not.toBe('rouge');
    expect(presents(await p.texte(z('resultats')), ['zone rouge'])).toEqual([]);
    expect((await cadran(p, COUP)).aiguille, 'pas assez de lots jugés : aucune aiguille').toBeNull();
    expect(await p.manque('resultats', ['non mesuré'])).toEqual([]);
  }, 60_000);

  it('critère 21b : 3 intégrés à 10 h → pas de rouge dans [resultats], à 15 h → rouge ; l’aiguille de [cadran] à 3 sur 74', async () => {
    const p = await ouvrir(troisIntegres('10:00', false), 1920, 900);
    const valeur = () => p.lire((q: string) => { // le « 3 » en 32 px du bloc « Lots intégrés »
      const w = document.createTreeWalker(document.querySelector(q)!, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.textContent!.trim() === '3' && parseFloat(getComputedStyle(n.parentElement!).fontSize) < 50) return getComputedStyle(n.parentElement!).color;
      return null;
    }, z('resultats'));
    pres((await cadran(p, 0)).aiguille, 3 / 74, 'l’aiguille');
    pres((await cadran(p, 0)).rouge?.[1], 0.1, 'rouge sous 10 % du record');
    expect(presents(await p.texte(z('resultats')), ['zone rouge'])).toEqual([]);
    const matin = await valeur();
    expect(matin).not.toBeNull();
    expect(matin).not.toBe('rgb(255, 156, 148)');
    await p.pousser(troisIntegres('15:00', true));
    pres((await cadran(p, 0)).aiguille, 3 / 74, 'l’aiguille');
    expect(await valeur()).toBe('rgb(255, 156, 148)');
    expect(await p.manque('resultats', ['zone rouge', 'rouge sous 8'])).toEqual([]);
  }, 60_000);

  it('critère 21b : valeur nulle → aucune aiguille de [cadran], « non mesuré » ; au-delà de l’échelle → en butée', async () => {
    const p = await ouvrir(vue((v) => {
      Object.assign(v.chiffres.integres, { n: null, record: null });
      Object.assign(v.chiffres.premierCoup, { n: null, sur: null, pourcent: null });
      Object.assign(v.chiffres.delai, { minutes: null, lots: null });
      Object.assign(v.performance.jours.at(-1)!, { integres: null, premierCoup: null, duree: null });
      v.performance.record = null;
    }), 1920, 900);
    for (const i of [0, 1, 2]) expect((await cadran(p, i)).aiguille, `cadran ${i + 1}`).toBeNull();
    expect(((await p.texte(z('resultats'))).match(/non[\s\u00a0]mesuré/g) ?? []).length, 'une fois par cadran au moins').toBeGreaterThanOrEqual(3);
    await p.pousser(vue((v) => { Object.assign(v.chiffres.delai, { minutes: 1409, rouge: true }); v.performance.jours.at(-1)!.duree = 1409; }));
    pres((await cadran(p, 2)).aiguille, 1, 'butée à droite');
    expect(await teinteDe(p, z('resultats'), '23 h 29')).toBe('rouge');
  }, 60_000);

  it('critère 21b : un seuil changé dans salle.seuils déplace l’arc de [cadran] et sa légende dans [resultats]', async () => {
    const p = await ouvrir(vue((v) => {
      Object.assign(v.chiffres.integres.borne, { sousPourcentDuRecord: 20 });
      Object.assign(v.chiffres.integres, { rouge: true });
      Object.assign(v.chiffres.premierCoup, { rouge: true });
      Object.assign(v.chiffres.premierCoup.borne, { sousPourcent: 60 });
      Object.assign(v.chiffres.delai.borne, { desMinutes: 360 });
    }), 1920, 900);
    expect(await p.manque('resultats', ['rouge sous 15', 'rouge sous 60 %', 'rouge dès 6 h', 'zone rouge'])).toEqual([]);
    pres((await cadran(p, 0)).rouge?.[1], 0.2, 'intégrés : 20 % du record');
    const coup = await cadran(p, 1);
    pres(coup.rouge?.[1], 0.6, 'premier coup : 60 %');
    expect(coup.nom).toBe('cadran : 47 sur 100, rouge sous 60 %');
    const delai = await cadran(p, 2); // l'échelle vaut 1,5 fois le seuil : l'arc garde sa place, l'aiguille avance
    pres(delai.rouge?.[0], 2 / 3, 'durée : rouge dès 6 h sur 9');
    pres(delai.aiguille, 95 / 540, 'durée : 1 h 35 sur 9 h');
  }, 60_000);
});
