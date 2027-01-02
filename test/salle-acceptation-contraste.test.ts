// L1348 : critère 9 de la fiche v11 (§ 12) : axe-core sans faute de contraste ni de cible, et le contraste des cartes remesuré par pixel.
// Jeu figé : test/fixtures/salle-acceptation/ (formes de src/salle/salle-types.ts et du § 6.2, noms inventés).
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import { a, contrastes, fermerTout, lotDe, ouvrir, teinte, vingtARegarder, vue, z, ZONES, type Page } from './salle-acceptation.js';

afterEach(fermerTout);

/** Les fautes `color-contrast` et `target-size` de la page, et le nombre d'éléments que chaque règle a vus sans faute. */
async function axeCore(p: Page) {
  await p.n.eval(`${axe.source};0`);
  return p.lire(async () => {
    const outil = (window as unknown as { axe: { run: (c: unknown, o: unknown) => Promise<Record<'violations' | 'passes', { id: string; nodes: { target: string[]; failureSummary?: string }[] }[]>> } }).axe;
    const r = await outil.run(document, { runOnly: { type: 'rule', values: ['color-contrast', 'target-size'] } });
    const vus = (regle: string) => r.passes.filter((x) => x.id === regle).flatMap((x) => x.nodes);
    return { fautes: r.violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')} : ${n.failureSummary ?? ''}`)),
      cibles: vus('target-size').length, textes: vus('color-contrast').length };
  });
}
const sansFaute = { fautes: [], cibles: expect.any(Number) as number, textes: expect.any(Number) as number };
/** axe-core rend « à vérifier » un texte posé sur un dégradé ou un pseudo-élément : chaque zone est donc aussi mesurée par pixel, 4,5 au moins. */
async function parPixel(p: Page, zones: string[]) {
  const fautes: string[] = [];
  for (const id of zones) {
    const l = await contrastes(p, z(id));
    if (!l.length) fautes.push(`${id} : aucun texte mesuré`);
    fautes.push(...l.filter((t) => t.pire < 4.5).map((t) => `${id} : ${t.t} : ${t.pire.toFixed(2)}`));
  }
  return fautes;
}

/** Une carte longue sur chaque barre : N101 jaune (lent), N102 bleue (au-delà de la moyenne), N105 rouge (bloqué). */
const barres = () => vue((v) => {
  Object.assign(lotDe(v, 'N102'), { depuis: a('14:48') });
  Object.assign(lotDe(v, 'N105'), { signe: 'bloque', note: 'bloqué', depuis: a('14:12'), jusqua: a('15:42') });
});

// Joué partout, sans navigateur : un fichier dont tous les tests sont sautés ne fait pas son ménage et compte « non joué » (L1003).
it('jeu figé du critère 9 : une carte par couleur de barre', () => {
  const v = barres();
  expect(['N101', 'N102', 'N105'].map((n) => lotDe(v, n).signe ?? 'sans signe')).toEqual(['lent', 'sans signe', 'bloque']);
});

describe.skipIf(!process.env.CADENCE_ACCEPTATION)('L1348 — critère 9, contraste et cibles', () => {
  it('critère 9a : axe-core sans faute (color-contrast, target-size) sur [etat] à [legende] ; texte des cartes [lot] ≥ 4,5 sur barre bleue, jaune, rouge et sur le bassin, par pixel', async () => {
    const p = await ouvrir(barres(), 1920, 900), fautes: Record<string, unknown> = {};
    const tailles = [[1920, 900], [2560, 720], [1440, 900], [840, 900], [390, 844]] as const;
    for (const [l, h] of tailles) {
      await p.taille(l, h);
      const r = await axeCore(p);
      expect(r.cibles, 'des cibles sont mesurées').toBeGreaterThan(9);
      fautes[`${l}×${h}`] = r;
    }
    expect(fautes).toEqual(Object.fromEntries(tailles.map(([l, h]) => [`${l}×${h}`, sansFaute])));

    await p.taille(1920, 900);
    expect(await parPixel(p, ['etat', 'regarder', 'afaire', 'evenements', 'legende'])).toEqual([]);
    const textes = await contrastes(p, z('parcours'));
    expect(textes.length).toBeGreaterThan(40);
    expect(textes.filter((t) => t.pire < 4.5).map((t) => `${t.t} : ${t.pire.toFixed(2)}`)).toEqual([]);
    // le texte mesuré est bien sur sa barre : le fond derrière le nom du lot en porte la couleur
    const fond = (lot: string) => teinte(textes.find((t) => t.t === lot)!.fond);
    expect({ N101: fond('N101'), N102: fond('N102'), N105: fond('N105') }).toEqual({ N101: 'jaune', N102: 'bleu', N105: 'rouge' });
    const bassin = ['refusé', 'corrigé', 'Correction', 'Comment lire'];
    expect(bassin.filter((t) => !textes.some((x) => x.t === t)), 'les textes posés sur le bassin sont mesurés').toEqual([]);
  }, 90_000);

  it('critère 9b : axe-core sans faute sur [temps] [histoire] [journee] [plus] [resultats], et sur chaque [detail] ouvert', async () => {
    const p = await ouvrir(barres(), 2464, 1290), fautes: Record<string, unknown> = {};
    fautes['page'] = await axeCore(p);
    expect(await parPixel(p, [...ZONES.b, 'plus'])).toEqual([]);
    for (const [l, h] of [[1920, 900], [390, 844]] as const) {
      await p.taille(l, h);
      for (const bouton of ['afaire-ouvrir', 'journal-ouvrir', 'histoire-detail', 'integres-ouvrir', 'tableau-ouvrir']) {
        await p.clic(z(bouton));
        await p.attendre(`le détail de [${bouton}]`, 3000, () => !!document.querySelector('dialog[open][data-testid="detail"]'));
        fautes[`${bouton} ${l}×${h}`] = await axeCore(p);
        await p.frappe('Escape');
        await p.attendre(`[${bouton}] refermé`, 3000, () => !document.querySelector('dialog[open]'));
      }
    }
    // les deux détails qui n'existent qu'au-delà de la place : 20 entrées à regarder, 12 lots sur une machine
    await p.taille(1920, 900);
    await p.pousser(vingtARegarder());
    for (const bouton of ['regarder-autres', 'machine-autres']) {
      await p.clic(z(bouton));
      await p.attendre(`le détail de [${bouton}]`, 3000, () => !!document.querySelector('dialog[open][data-testid="detail"]'));
      fautes[bouton] = await axeCore(p);
      await p.frappe('Escape');
    }
    expect(fautes).toEqual(Object.fromEntries(Object.keys(fautes).map((k) => [k, sansFaute])));
  }, 120_000);
});
