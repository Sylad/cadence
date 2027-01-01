// L1348 : critère 16 de la fiche v11 (§ 12) : au clavier seul, aucun clic de souris. Jeu figé : test/fixtures/salle-acceptation/ (noms inventés).
import { afterEach, describe, expect, it } from 'vitest';
import { fermerTout, manquants, ouvrir, texteVisible, vue, z, type Page } from './salle-acceptation.js';

afterEach(fermerTout);

/** L'ordre du § 4, qui est celui du DOM. */
const ORDRE = ['etat', 'regarder', 'afaire', 'evenements', 'parcours', 'temps', 'histoire', 'journee', 'plus', 'resultats'];

/** L'élément qui a le focus : son testid, son texte, la zone du § 4 où il est ; null hors de la page. */
const ici = (p: Page) => p.lire((ordre: string[]) => {
  const e = document.activeElement;
  if (!e || e === document.body) return null;
  return { testid: e.getAttribute('data-testid'), texte: (e.textContent ?? '').replace(/[\s\u00a0\u202f]+/g, ' ').trim(), presse: e.getAttribute('aria-pressed'), bouton: e.tagName === 'BUTTON', x: e.getBoundingClientRect().x, y: e.getBoundingClientRect().y,
    zone: ordre.find((id) => e.closest(`[data-testid="${id}"]`)) ?? null, detail: !!e.closest('[data-testid="detail"]') };
}, ORDRE);
/** Tab jusqu'à l'élément voulu : ce que le clavier n'atteint pas est une faute. */
async function jusqua(p: Page, sel: string, contenu = '') {
  for (let i = 0; i < 200; i++) {
    if (await p.lire((q: string, c: string) => { const e = document.activeElement; return !!e && e.matches(q) && (e.textContent ?? '').includes(c); }, sel, contenu)) return;
    await p.frappe('Tab');
  }
  throw new Error(`Tab n'atteint pas ${sel} ${contenu}`);
}
const detailOuvert = (p: Page) => p.lire((q: string) => !!document.querySelector(q)?.matches('dialog[open]'), z('detail'));
/** Combien de lignes différentes de [detail] portent chacun de ces textes, mot entier : une ligne est une hauteur. */
const lignesDe = (p: Page, mots: string[]) => p.lire((q: string, l: string[]) => {
  const hauts: Record<string, number[]> = {};
  const w = document.createTreeWalker(document.querySelector(q)!, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) for (const mot of (n.textContent!.match(/[\p{L}\p{N}]+/gu) ?? [])) {
    if (!l.includes(mot)) continue;
    const r = document.createRange();
    r.selectNodeContents(n);
    (hauts[mot] ??= []).push(Math.round(r.getBoundingClientRect().top));
  }
  return { absents: l.filter((m) => !hauts[m]), hauteurs: new Set(Object.values(hauts).map((h) => h[0])).size };
}, z('detail'), mots);

/** Parcourt toute la page à Tab, depuis le début, et rend la zone et le nom de chaque arrêt. */
async function arrets(p: Page) {
  const vus: { zone: string | null; testid: string | null; texte: string }[] = [];
  await p.lire(() => { // un blur seul laisserait Tab repartir de là où il était
    const debut = document.createElement('span');
    debut.tabIndex = -1;
    document.body.prepend(debut);
    debut.focus();
    debut.remove();
  });
  let premier = '';
  for (let i = 0; i < 200; i++) {
    await p.frappe('Tab');
    const e = await ici(p);
    if (!e) { if (vus.length) break; continue; }
    const cle = `${e.testid} ${e.texte} ${Math.round(e.x)} ${Math.round(e.y)}`;
    if (cle === premier) break;
    premier ||= cle;
    vus.push(e);
  }
  return vus;
}
/** Les zones traversées, chacune une fois par passage : l'ordre de tabulation. */
const traversees = (vus: { zone: string | null }[]) => vus.map((e) => e.zone).filter((x, i, l) => x !== l[i - 1]);

// Joué partout, sans navigateur : un fichier dont tous les tests sont sautés ne fait pas son ménage et compte « non joué » (L1003).
it('jeu figé du critère 16 : 42 lots en file, 11 intégrés, 4 mises en ligne', () => {
  const v = vue();
  expect([v.complement.donnees.file!.lots.length, v.lots.filter((l) => l.colonne === 'integres').length, v.chiffres.livraisons!.liste.length]).toEqual([42, 11, 4]);
});

describe.skipIf(!process.env.CADENCE_ACCEPTATION)('L1348 — critère 16, au clavier seul', () => {
  it('critère 16a : Tab suit l’ordre du § 4 de [etat] à [parcours] ; une carte [lot] se choisit par Entrée ou Espace et garde le focus', async () => {
    const p = await ouvrir(vue(), 1920, 900);
    const vus = await arrets(p), zones = traversees(vus).filter((x) => x !== null && ORDRE.indexOf(x) <= ORDRE.indexOf('parcours'));
    expect(zones.filter((x) => x !== 'regarder'), '[regarder] n’a d’arrêt que pour « et N autres »').toEqual(['etat', 'afaire', 'evenements', 'parcours']);
    expect(zones).toEqual(ORDRE.filter((x) => zones.includes(x)));
    const cartes = vus.filter((e) => e.zone === 'parcours' && e.testid === 'lot').map((e) => /N\d{3}/.exec(e.texte)?.[0]);
    expect(cartes, 'dans [parcours] : les rivières, puis Relecture, Correction, Entrée').toEqual(['N101', 'N102', 'N103', 'N104', 'N105', 'N106', 'N108', 'N109', 'N110']);

    for (const touche of ['Enter', ' ']) {
      await jusqua(p, z('lot'), 'N102');
      await p.frappe(touche);
      expect(await ici(p), `choisi par « ${touche} »`).toMatchObject({ testid: 'lot', presse: 'true', texte: expect.stringContaining('N102') as string });
      await p.frappe('Escape');
      expect(await ici(p), 'Échap rend le lot par défaut').toMatchObject({ testid: 'lot', presse: 'false' });
    }
  }, 90_000);

  it('critère 16b : « Voir la file » [afaire-ouvrir] montre 42 lignes dans [detail], se ferme par Échap et par « Fermer », rend le focus', async () => {
    const p = await ouvrir(vue(), 1920, 900);
    await jusqua(p, z('afaire-ouvrir'));
    await p.frappe('Enter');
    expect(await detailOuvert(p)).toBe(true);
    expect((await ici(p))?.detail, 'le focus est dans le détail').toBe(true);
    const file = vue().complement.donnees.file!.lots;
    expect(await lignesDe(p, file.map((l) => l.lot))).toEqual({ absents: [], hauteurs: 42 });
    expect(await p.manque('detail', ['42 lots, file lue à 15 h 41', 'Fermer', ...file.map((l) => l.titre)])).toEqual([]);
    await p.frappe('Escape');
    expect(await detailOuvert(p)).toBe(false);
    expect(await ici(p), 'le focus revient à son bouton').toMatchObject({ testid: 'afaire-ouvrir' });
    // et par « Fermer »
    await p.frappe('Enter');
    await jusqua(p, `${z('detail')} button`, 'Fermer');
    await p.frappe('Enter');
    expect(await detailOuvert(p)).toBe(false);
    expect(await ici(p)).toMatchObject({ testid: 'afaire-ouvrir' });
  }, 60_000);

  it('critère 16b : l’histoire d’un lot choisi se lit dans [histoire] et par [histoire-detail], « Rien de lu sur ce lot » sinon ; « Tout voir » [integres-ouvrir] montre toutes les lignes du jour, un intégré s’y choisit ; focus rendu ; Tab suit l’ordre du § 4', async () => {
    const v = vue(), p = await ouvrir(v, 1920, 900);
    await jusqua(p, z('lot'), 'N102');
    await p.frappe('Enter');
    await p.attendre('« Histoire de N102 »', 5000, (q: string) => /Histoire de[\s\u00a0]N102/.test(document.querySelector(q)!.textContent!), z('histoire'));
    expect(await ici(p)).toMatchObject({ testid: 'lot', presse: 'true' });
    await jusqua(p, z('histoire-detail'));
    await p.frappe('Enter');
    expect(await p.manque('detail', ['N102', 'beta', 'Total', '33 min'])).toEqual([]);
    await p.frappe('Escape');
    expect(await ici(p)).toMatchObject({ testid: 'histoire-detail' });
    await p.frappe('Escape');
    await p.attendre('le lot par défaut, N211', 5000, (q: string) => /Histoire de[\s\u00a0]N211/.test(document.querySelector(q)!.textContent!), z('histoire'));
    await p.frappe('Enter');
    expect(await p.manque('detail', ['Total : 3 h 21, au moins 6,55 $'])).toEqual([]);
    await p.frappe('Escape');

    // un lot en cours dont rien n'a été lu
    await jusqua(p, z('lot'), 'N101');
    await p.frappe('Enter');
    await p.attendre('« Rien de lu sur ce lot »', 5000, (q: string) => /Rien de lu sur ce lot/.test(document.querySelector(q)!.textContent!.replace(/[\s\u00a0]+/g, ' ')), z('histoire'));
    expect(await p.manque('histoire', ['Rien de lu sur ce lot'])).toEqual([]);
    await p.frappe('Escape');

    await jusqua(p, z('integres-ouvrir'));
    await p.frappe('Enter');
    const integres = Array.from({ length: 11 }, (_, i) => `N${201 + i}`), shas = v.chiffres.livraisons!.liste.map((l) => l.sha!);
    expect(shas).toHaveLength(4);
    expect(await lignesDe(p, [...integres, ...shas]), '11 intégrés et 4 mises en ligne').toEqual({ absents: [], hauteurs: 15 });
    await jusqua(p, `${z('detail')} button`, 'N208');
    await p.frappe('Enter');
    expect(await detailOuvert(p), 'le détail se ferme').toBe(false);
    await p.attendre('« Histoire de N208 »', 5000, (q: string) => /Histoire de[\s\u00a0]N208/.test(document.querySelector(q)!.textContent!), z('histoire'));
    expect(await ici(p), 'le focus revient à « Tout voir »').toMatchObject({ testid: 'integres-ouvrir' });
    await p.frappe('Escape');

    const ordre = traversees(await arrets(p));
    expect(ordre).toEqual(ORDRE.filter((x) => ordre.includes(x)));
    expect(ordre).toEqual(expect.arrayContaining(['etat', 'afaire', 'evenements', 'parcours', 'temps', 'histoire', 'journee', 'resultats']));
  }, 90_000);

  it('critère 16b : chaque valeur des trois graphiques de [resultats] se lit au clavier : Début, →, ←, Fin ; Échap ferme la bulle', async () => {
    const v = vue(), p = await ouvrir(v, 1920, 900), jours = v.performance.jours;
    const duree = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m / 60} h`);
    const attendus = [jours.map((j) => (j.integres === null ? 'non mesuré' : String(j.integres))), jours.map((j) => (j.premierCoup ? `${Math.round((100 * j.premierCoup.n) / j.premierCoup.sur)} %` : 'non mesuré')),
      jours.map((j) => (j.duree === null ? 'non mesuré' : duree(j.duree)))];
    /** Ce qui s'est ajouté à l'écran depuis `avant`, hors de l'horloge. */
    const textes = async () => (await p.lire((f: string) => { const voir = (0, eval)(`(${f})`) as (s: string) => string; return [...document.body.children].map((e) => { e.setAttribute('data-x', ''); const t = voir('[data-x]'); e.removeAttribute('data-x'); return t; }).join(' '); }, String(texteVisible))).split(/\s+/);
    const ajout = (avant: string[], apres: string[]) => { const reste = [...avant]; return apres.filter((m) => { const i = reste.indexOf(m); if (i >= 0) reste.splice(i, 1); return i < 0; }).join(' '); };
    const graphique = `${z('resultats')} [tabindex="0"]:not(button)`;
    expect(await p.lire((q: string) => document.querySelectorAll(q).length, graphique), 'un arrêt de tabulation par graphique').toBe(3);
    for (const [g, valeurs] of attendus.entries()) {
      for (let k = 0; k < 200; k++) {
        if (await p.lire((q: string, n: number) => document.activeElement === document.querySelectorAll(q)[n], graphique, g)) break;
        await p.frappe('Tab');
      }
      await p.frappe('Escape'); // la bulle que le focus a pu ouvrir
      const avant = await textes(), faux: string[] = [];
      const bulle = async (i: number) => { const t = ajout(avant, await textes()); if (manquants(t, [valeurs[i]!]).length) faux.push(`${jours[i]!.jour} : « ${t} » au lieu de ${valeurs[i]}`); };
      await p.frappe('Home');
      await bulle(0);
      for (let i = 1; i < 30; i++) { await p.frappe('ArrowRight'); await bulle(i); }
      await p.frappe('ArrowLeft');
      await bulle(28);
      await p.frappe('End');
      await bulle(29);
      expect(faux, `graphique ${g + 1}`).toEqual([]);
      await p.frappe('Escape');
      expect(ajout(avant, await textes()).replace(/[\d\s:]/g, ''), 'la bulle est fermée').toBe('');
      expect(await p.lire((q: string, n: number) => document.activeElement === document.querySelectorAll(q)[n], graphique, g), 'le focus reste').toBe(true);
    }
  }, 90_000);
});
