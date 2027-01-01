// L1348 : critères 5, 6, 7 et 8 de la fiche v11 (§ 12) : tailles d'écran, place des titres, textes jamais coupés ni superposés, 13 px au moins.
// Jeu figé : test/fixtures/salle-acceptation/ (formes de src/salle/salle-types.ts et du § 6.2, noms inventés).
import { afterEach, describe, expect, it } from 'vitest';
import { cartesCoupees, fermerTout, lots, machineDe, miseEnPage, ouvrir, titresMalPlaces, vingtARegarder, vue, vueChargee, z, zonesCoupees, ZONES, type Page } from './salle-acceptation.js';

afterEach(fermerTout);

/** Les tailles sans défilement du critère 5. */
const SANS_DEFILER = [[1920, 900], [1920, 1080], [2464, 1290], [2460, 630], [2560, 630], [2560, 720], [3440, 1290], [5120, 1290]] as const;
/** Les tailles du critère 7, avec des cartes dans Tests et 12 lots sur une machine. */
const ETROITES = [[1440, 900], [1180, 900], [840, 900], [640, 900], [390, 844], [320, 568], [844, 390]] as const;
const TEXTE_32 = [[1440, 900], [390, 844]] as const;
/** [plus] est à l'écran à partir de 1920 × 1150 et de 3400 × 900 (§ 5). */
const zonesA = (lot: 'a' | 'b', l: number, h: number) => (lot === 'a' ? ZONES.a : [...ZONES.b, ...(h >= 1150 || (l >= 3400 && h >= 900) ? ['plus'] : [])]);

const page = (p: Page) => p.lire(() => ({ sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, w: innerWidth, h: innerHeight, cw: document.documentElement.clientWidth }));
const quatreMachines = () => vue((v) => {
  const ouest = { ...structuredClone(machineDe(v, 'sud')), nom: 'ouest', creneaux: 4 };
  v.machines.push(ouest);
  for (const m of v.machines) m.creneaux = 4;
  v.complement.donnees.machines = Object.fromEntries(v.machines.map((m) => [m.nom, { places: 4, prises: 4, temperature: 70 }]));
  v.lots = [...v.lots.filter((l) => !l.machine), ...v.machines.flatMap((m, i) => lots(4, m.nom, 410 + 10 * i))];
});

/** Ce qui déborde ou se coupe à l'écran du moment, `[]` quand tout tient. */
async function debords(p: Page, lot: 'a' | 'b', l: number, h: number) {
  const { sw, sh } = await page(p), m = await p.lire(miseEnPage);
  return [...(sh > h ? [`scrollHeight ${sh} > ${h}`] : []), ...(sw > l ? [`scrollWidth ${sw} > ${l}`] : []), ...m.coupes, ...m.superposes.map((x) => `superposés : ${x}`),
    ...(await p.lire(zonesCoupees, zonesA(lot, l, h), true))];
}

// Joué partout, sans navigateur : un fichier dont tous les tests sont sautés ne fait pas son ménage et compte « non joué » (L1003).
it('jeu figé du critère 5 : 3 machines, 9 cartes, 6 entrées à regarder', () => {
  const v = vue(), cartes = v.lots.filter((l) => ['code', 'tests', 'relecture', 'correction', 'entree'].includes(l.colonne));
  expect([v.machines.length, cartes.length, v.regarder.length]).toEqual([3, 9, 6]);
});

describe.skipIf(!process.env.CADENCE_ACCEPTATION)('L1348 — critères 5 à 8, tailles d’écran', () => {
  describe.each(['a', 'b'] as const)('lot %s', (lot) => {
    it(`critère 5${lot} : sans défilement ni zone coupée aux 8 tailles, et avec 4 machines de 4 lots ; à 2459×630, 3 zones et un défilement vertical ([${lot === 'a' ? 'etat] [parcours' : 'temps] [histoire] [journee] [plus] [resultats'}])`, async () => {
      const p = await ouvrir(vue(), 1920, 900), fautes: Record<string, string[]> = {};
      expect(await p.lire(() => document.querySelectorAll('[data-testid="lot"]').length), '9 cartes').toBe(9);
      for (const [l, h] of SANS_DEFILER) {
        await p.taille(l, h);
        fautes[`${l}×${h}`] = await debords(p, lot, l, h);
      }
      await p.taille(1920, 900);
      await p.pousser(quatreMachines());
      expect(await p.lire(() => document.querySelectorAll('[data-testid="parcours"] [data-testid="machine"]').length)).toBe(4);
      fautes['4 machines de 4 lots, 1920×900'] = await debords(p, lot, 1920, 900);
      expect(fautes).toEqual(Object.fromEntries(Object.keys(fautes).map((k) => [k, []])));

      // 2459 px : un de moins que les six bandes, trop bas pour tenir
      await p.pousser(vue());
      await p.taille(2459, 630);
      const { sw, sh } = await page(p);
      expect(sw).toBeLessThanOrEqual(2459);
      expect(sh, 'la page défile en hauteur').toBeGreaterThan(630);
      const zones = await p.lire((ids: string[]) => Object.fromEntries(ids.map((id) => { const r = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect(); return [id, { g: r.left, d: r.right, h: r.top, b: r.bottom }]; })),
        ['etat', 'regarder', 'afaire', 'evenements', 'parcours', ...(lot === 'b' ? ['temps', 'journee', 'resultats'] : [])]);
      const { etat, regarder, afaire, evenements, parcours } = zones as Record<string, { g: number; d: number; h: number; b: number }>;
      for (const q of [regarder!, afaire!, evenements!]) expect(Math.abs(q.g - etat!.g), 'le panneau gauche est une seule colonne').toBeLessThan(4);
      expect(afaire!.h).toBeGreaterThanOrEqual(regarder!.b - 1);
      expect(parcours!.g).toBeGreaterThanOrEqual(etat!.d - 1);
      if (lot === 'b') {
        expect(zones.resultats!.g).toBeGreaterThanOrEqual(parcours!.d - 1);
        expect(zones.temps!.h).toBeGreaterThanOrEqual(parcours!.b - 1);
        expect(zones.journee!.h).toBeGreaterThanOrEqual(zones.temps!.b - 1);
      }
    }, 120_000);

    it(`critère 6${lot} : chaque titre marqué aria-labelledby est au-dessus ou à gauche de son contenu, dans chaque zone${lot === 'b' ? ' ; seule exception, les segments de [histoire]' : ''}`, async () => {
      const p = await ouvrir(vue(), 1920, 900), fautes: Record<string, unknown> = {};
      const tailles = [[1920, 900], [2560, 630], [2560, 720], [3440, 1290], [1440, 900], [840, 900], [390, 844]] as const;
      for (const [l, h] of tailles) {
        await p.taille(l, h);
        const zones = lot === 'a' ? [...ZONES.a.filter((x) => x !== 'parcours' && x !== 'etat'), 'machine'] : zonesA(lot, l, h);
        fautes[`${l}×${h}`] = await p.lire(titresMalPlaces, zones);
      }
      expect(fautes).toEqual(Object.fromEntries(tailles.map(([l, h]) => [`${l}×${h}`, { sans: [], fautes: [] }])));
    }, 90_000);

    it(`critère 7${lot} : ${lot === 'a' ? '[etat] et [regarder] sans défiler à 1440×780, barres classiques comprises ; ' : ''}rien ne déborde, ne se superpose ni ne se coupe de 1440 à 320 px, ni avec un texte à 32 px${lot === 'b' ? ' ([temps] [histoire] [journee] [resultats])' : ', cartes [lot] comprises'}`, async () => {
      if (lot === 'a') {
        const bas = (p: Page, ids: string[]) => p.lire((l: string[]) => l.map((id) => `${id} ${Math.ceil(document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect().bottom) <= innerHeight ? 'visible' : 'plus bas'}`), ids);
        const net = await ouvrir(vue(), 1440, 780);
        expect(await bas(net, ['etat', 'regarder', 'parcours'])).toEqual(['etat visible', 'regarder visible', 'parcours visible']);
        // 1425 px utiles : la disposition empilée, comme la fiche la décrit
        await net.taille(1425, 780);
        expect(await bas(net, ['etat', 'regarder'])).toEqual(['etat visible', 'regarder visible']);
        // de vraies barres classiques, dans une fenêtre de 1440 px
        const barres = await ouvrir(vue(), 1440, 780, { barres: true });
        expect((await page(barres)).cw, 'la barre de défilement prend 15 px').toBe(1425);
        expect(await bas(barres, ['etat', 'regarder'])).toEqual(['etat visible', 'regarder visible']);
      }
      const v = vueChargee(), fautes: Record<string, string[]> = {}, attendu: string[] = [];
      const mesure = async (p: Page, nom: string, l: number) => {
        const { sw, cw } = await page(p), m = await p.lire(miseEnPage), c = lot === 'a' ? await p.lire(cartesCoupees, v.lots) : { vues: 1, fautes: [] };
        fautes[nom] = [...(sw > cw ? [`scrollWidth ${sw} > ${cw}`] : []), ...m.coupes, ...m.superposes.map((x) => `superposés : ${x}`), ...c.fautes, ...(c.vues ? [] : ['aucune carte']),
          ...(await p.lire(zonesCoupees, zonesA(lot, l, 0), false))];
        attendu.push(nom);
      };
      const p = await ouvrir(v, 1440, 900);
      for (const [l, h] of ETROITES) { await p.taille(l, h); await mesure(p, `${l}×${h}`, l); }
      for (const [l, h] of TEXTE_32) await mesure(await ouvrir(v, l, h, { texte: 32 }), `${l}×${h}, texte à 32 px`, l);
      expect(fautes).toEqual(Object.fromEntries(attendu.map((k) => [k, []])));
    }, 150_000);

    it(`critère 8${lot} : aucun texte sous 13 px, à toutes les largeurs (${zonesA(lot, 1920, 1290).map((x) => `[${x}]`).join(' ')}${lot === 'b' ? ', chaque [detail] ouvert, la bulle d’un graphique' : ''})`, async () => {
      const petits: Record<string, string[]> = {};
      const mesure = async (p: Page, nom: string, l: number, h: number) => { petits[nom] = [...(await p.lire(miseEnPage)).petits, ...(await p.lire(zonesCoupees, zonesA(lot, l, h), false)).filter((x) => x.endsWith('absente'))]; };
      const p = await ouvrir(vueChargee(), 1440, 900);
      for (const [l, h] of [...SANS_DEFILER, [2459, 630], [1440, 780], [1425, 780], ...ETROITES] as [number, number][]) { await p.taille(l, h); await mesure(p, `${l}×${h}`, l, h); }
      for (const [l, h] of TEXTE_32) await mesure(await ouvrir(vueChargee(), l, h, { texte: 32 }), `${l}×${h}, texte à 32 px`, l, 0);
      if (lot === 'b') {
        const q = await ouvrir(vingtARegarder(), 1920, 900), ouvreurs = ['afaire-ouvrir', 'journal-ouvrir', 'histoire-detail', 'integres-ouvrir', 'tableau-ouvrir'];
        for (const [l, h, boutons] of [[1920, 900, [...ouvreurs, 'regarder-autres', 'machine-autres']], [390, 844, ouvreurs]] as [number, number, string[]][]) {
          await q.taille(l, h);
          for (const bouton of boutons) {
            await q.clic(z(bouton));
            await q.attendre(`le détail de [${bouton}]`, 3000, () => !!document.querySelector('dialog[open][data-testid="detail"]'));
            petits[`${bouton} ${l}×${h}`] = (await q.lire(miseEnPage)).petits;
            await q.frappe('Escape');
            await q.attendre(`[${bouton}] refermé`, 3000, () => !document.querySelector('dialog[open]'));
          }
          const sans = (await q.lire(miseEnPage)).textes;
          await q.lire((s: string) => { const g = document.querySelector<HTMLElement>(s)!; g.scrollIntoView({ block: 'center' }); g.focus({ preventScroll: true }); }, `${z('resultats')} [tabindex="0"]:not(button)`);
          await q.frappe('Home');
          const avec = await q.lire(miseEnPage);
          expect(avec.textes, `une bulle est à l’écran à ${l}×${h}`).toBeGreaterThan(sans);
          petits[`bulle ${l}×${h}`] = avec.petits;
          await q.frappe('Escape');
        }
      }
      expect(petits).toEqual(Object.fromEntries(Object.keys(petits).map((k) => [k, []])));
    }, 120_000);
  });
});
