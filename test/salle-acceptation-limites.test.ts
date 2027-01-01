// L1348 : critères 11 et 12 de la fiche v11 (§ 12) : vingt entrées à regarder, douze lots pour trois places ; ce qui ne tient pas est compté.
// Jeu figé : test/fixtures/salle-acceptation/ (formes de src/salle/salle-types.ts et du § 6.2, noms inventés).
import { afterEach, describe, expect, it } from 'vitest';
import { a, fermerTout, lots, miseEnPage, ouvrir, teinteDe, vue, z, type Entree, type Page } from './salle-acceptation.js';

afterEach(fermerTout);

const QUESTION = '« Faut-il garder l’ancien format de date dans l’export, ou le remplacer partout ? »';
/** 20 entrées, rouges d'abord : des raisons d'une ligne et de trois, deux questions. */
const VINGT: Entree[] = Array.from({ length: 20 }, (_, i) => {
  const sujet = `N${501 + i}`, projet = ['alpha', 'beta', 'gamma'][i % 3]!, depuis = a(`10:${10 + i}`);
  if (i < 2) return { niveau: 'rouge', sujet, projet, depuis, texte: `bloqué : push refusé au sha 94b129${i}` };
  if (i < 4) return { niveau: 'jaune', sujet, projet, depuis, texte: QUESTION };
  return { niveau: 'jaune', sujet, projet, depuis, texte: i % 2 ? `1 h ${10 + i} de code, 2 fois plus que la moyenne` : `1 h ${10 + i} de code` };
});
const vingt = () => vue((v) => { v.regarder = structuredClone(VINGT); });

/** Les entrées dont le sujet se voit vraiment, avec leur texte entier ou non : ce que rendrait le point au milieu de chaque ligne. */
const entreesVues = (p: Page) => p.lire((sel: string, sujets: string[]) => {
  const zone = document.querySelector(sel)!;
  const vues: string[] = [];
  let cachees = 0;
  const w = document.createTreeWalker(zone, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const e = n.parentElement!;
    if (!n.textContent!.trim() || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const r = document.createRange();
    r.selectNodeContents(n);
    const voit = (b: DOMRect) => { const d = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!d && zone.contains(d); };
    const lignes = [...r.getClientRects()].filter((b) => b.width > 1 && b.height > 1);
    if (!lignes.length) continue;
    const s = sujets.find((x) => n!.textContent!.trim() === x);
    if (s && lignes.every(voit)) vues.push(s);
    else if (!lignes.every(voit) && getComputedStyle(e).webkitLineClamp === 'none' && getComputedStyle(e).textOverflow !== 'ellipsis') cachees++;
  }
  return { vues, cachees };
}, z('regarder'), VINGT.map((x) => x.sujet));

// Joué partout, sans navigateur : un fichier dont tous les tests sont sautés ne fait pas son ménage et compte « non joué » (L1003).
it('jeu figé du critère 11 : 20 entrées, rouges d’abord', () => {
  const niveaux = vingt().regarder.map((x) => x.niveau);
  expect(niveaux).toHaveLength(20);
  expect(niveaux.lastIndexOf('rouge')).toBeLessThan(niveaux.indexOf('jaune'));
});

describe.skipIf(!process.env.CADENCE_ACCEPTATION)('L1348 — critères 11 et 12, plus qu’il n’en tient', () => {
  it('critère 11a : [regarder] est ouvert, sans commande pour le replier, la question est écrite ; 20 entrées, aucune coupée, montrées + N de « et N autres » [regarder-autres] = 20', async () => {
    const p = await ouvrir(vue(), 1920, 900);
    expect(await p.manque('regarder', ['6 à regarder', 'N105', QUESTION, '« Qui prévient les lecteurs du changement d’horaire ? »'])).toEqual([]);
    expect(await p.lire((q: string) => [...document.querySelectorAll(`${q}, ${q} *`)].filter((e) => e.matches('details, summary, [aria-expanded]')).length, z('regarder')), 'rien ne replie la zone').toBe(0);
    expect(await p.lire((q: string) => [...document.querySelectorAll(`${q} button`)].filter((e) => e.checkVisibility()).map((e) => e.getAttribute('data-testid')).filter((id) => id !== 'regarder-autres'), z('regarder')), 'un seul bouton admis : « et N autres »').toEqual([]);
    await p.taille(1440, 900); // sous 1920 px, toutes sont montrées, sans bouton
    expect(await p.manque('regarder', ['N105', 'Question', '2 lots restés dehors', 'nord', 'sud', 'N101'])).toEqual([]);
    expect(await p.lire((q: string) => [...document.querySelectorAll(q)].some((e) => e.checkVisibility()), z('regarder-autres'))).toBe(false);

    for (const [l, h] of [[1920, 900], [2560, 720]] as const) {
      await p.taille(l, h);
      await p.pousser(vingt());
      expect(await p.manque('regarder', ['20 à regarder'])).toEqual([]);
      const { vues, cachees } = await entreesVues(p), reste = /^et\s(\d+)\sautres$/.exec(await p.texte(z('regarder-autres')));
      expect(cachees, `${l}×${h} : du texte d’une entrée est coupé au milieu`).toBe(0);
      expect((await p.lire(miseEnPage)).coupes).toEqual([]);
      expect(vues.length).toBeGreaterThan(0);
      expect(vues, 'les premières, dans leur ordre').toEqual(VINGT.slice(0, vues.length).map((x) => x.sujet));
      expect(vues.length + Number(reste?.[1] ?? NaN), `${l}×${h} : ${vues.length} montrées et « ${reste?.[0]} »`).toBe(20);
    }
    // sous 1920 px de large, toutes sont montrées
    await p.taille(1440, 900);
    expect(await p.manque('regarder', VINGT.flatMap((x) => [x.sujet, x.texte]))).toEqual([]);
    expect(await p.texte(z('regarder-autres'))).toBe('');
    expect((await p.lire(miseEnPage)).coupes).toEqual([]);
  }, 60_000);

  it('critère 11b : « et N autres » [regarder-autres] ouvre [detail] avec les 20 entrées, textes entiers', async () => {
    const p = await ouvrir(vingt(), 1920, 900);
    await p.clic(z('regarder-autres'));
    expect(await p.manque('detail', VINGT.flatMap((x) => [x.sujet, x.texte]))).toEqual([]);
    expect((await p.lire(miseEnPage)).coupes).toEqual([]);
  }, 60_000);

  /** `n` lots sur nord (3 places) ; le serveur donne l'ordre du § 4.6 : bloqué, question et lent d'abord, fussent-ils les plus courts ; « en trop » à la fin. */
  const sur3Places = (n: number) => vue((v) => {
    const l = lots(n, 'nord', 401), [lent, question, bloque] = [l.pop()!, l.pop()!, l.pop()!];
    Object.assign(bloque, { signe: 'bloque', note: 'bloqué', actif: false });
    Object.assign(question, { signe: 'question', note: 'question', actif: false });
    Object.assign(lent, { signe: 'lent', note: '2 fois plus' });
    const ordre = [bloque, question, lent, ...l];
    ordre.forEach((x, i) => Object.assign(x, { rang: i + 1, ...(i > 2 ? { signe: 'entrop', note: 'en trop' } : {}) }));
    v.lots = [...ordre, ...v.lots.filter((x) => x.machine !== 'nord')];
    v.complement.donnees.machines!.nord = { places: 3, prises: n, temperature: 71 };
    v.complement.donnees.machines!.sud!.prises = 2; // aucune place libre à sud : 2 rangées, comme est
  });
  const montrees = (p: Page) => p.lire((q: string) => [...document.querySelectorAll(q)].filter((e) => e.checkVisibility()).map((e) => ({ lot: /N4\d\d/.exec(e.textContent!)?.[0], y: e.getBoundingClientRect().top }))
    .filter((x) => x.lot).sort((x, y) => x.y - y.y).map((x) => x.lot!), z('lot'));
  /** Hauteurs permises et cartes montrées, comptées à la main sur le § 4.6 : rangées = (permise − 76 − 20 × 2) ÷ 46, sud et est gardant 2 rangées. */
  const CAS = [
    { l: 1920, h: 900, n: 12, permise: 530, cartes: 4 }, // max(900, H) − 370 ; 9 rangées : 5 pour nord, dont le bouton
    { l: 1440, h: 900, n: 12, permise: 888, cartes: 12 }, // H − 12 ; 16 rangées : tout tient, sans bouton
    { l: 1440, h: 900, n: 18, permise: 888, cartes: 11 }, // 12 rangées pour nord, dont le bouton
  ];

  it('critère 12a : 12 lots pour 3 places, « + n autres » [machine-autres] exact, rouges et jaunes d’abord, [parcours] pas plus haut que permis, à 1920×900 et 1440×900', async () => {
    const p = await ouvrir(sur3Places(12), 1920, 900);
    for (const { l, h, n, permise, cartes } of CAS) {
      await p.taille(l, h);
      await p.pousser(sur3Places(n));
      const vus = await montrees(p), cas = `${n} lots à ${l}×${h}`;
      expect(vus, cas).toHaveLength(cartes);
      expect(vus.slice(0, 3), `${cas} : bloqué, question, lent`).toEqual([`N${398 + n}`, `N${399 + n}`, `N${400 + n}`]);
      expect((await p.texte(z('machine-autres'))).replace(/[\s\u00a0\u202f]+/g, ' '), cas).toBe(n === cartes ? '' : `+ ${n - cartes} autres`);
      if (n > cartes) expect(await teinteDe(p, z('machine-autres'), 'autres'), 'des cartes cachées sont en trop').toBe('jaune');
      expect(await p.manque('parcours', [`${n} lots, 3 places`, `${n + 2} lots, 6 places`]), `${cas} : les cachées sont comptées`).toEqual([]);
      expect(await p.lire((q: string) => document.querySelector(q)!.getBoundingClientRect().height, z('parcours')), cas).toBeLessThanOrEqual(permise + 1);
    }
  }, 60_000);

  it('critère 12b : « + n autres » [machine-autres] ouvre [detail], qui montre les 12 lots de la machine et son matériel en tête', async () => {
    const v = sur3Places(12), p = await ouvrir(v, 1920, 900);
    await p.clic(z('machine-autres'));
    expect(await p.manque('detail', ['nord', '16 cœurs, 64 Go', ...v.lots.filter((x) => x.machine === 'nord').flatMap((x) => [x.lot, x.projet]), 'bloqué', 'question', 'en trop'])).toEqual([]);
  }, 60_000);
});
