// L1252 (issue #97 du pro, D-99) : trois revues de conformité ont laissé le contour d'un groupe sur les icônes de mode. Les sondes mesurent
// désormais, au repos, les chevauchements (boîtes de deux contrôles qui se coupent) et les contours (bordure, outline, anneau de box-shadow) qui
// passent sur une icône ou un contrôle, avec l'écart de chaque groupe à contour ; une ligne par mesure dans le compte rendu que lit l'ux-reviewer.
import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { codeSortie, DEFAUTS, formater, lancerNavigateur, nonMesures, sonder, tousLesConstats, type Rapport } from '../scripts/sondes-interaction.mjs';
import { constatsGeometrie, lignesGeometrie, mesurerGeometrie, pures, type Bande, type Geometrie } from '../scripts/sondes-geometrie.mjs';
import { sousTempDir } from './sondes-tmp-l778.js';
import { tempDir } from './helpers.js';

const { sgAlpha, sgAnneaux, sgBandes, sgCroise, sgEcart } = pures;
const page = (nom: string) => pathToFileURL(join(import.meta.dirname, 'fixtures', 'sondes', `${nom}.html`)).href;
const plat = (s: string) => s.replace(/\s+/g, ' ');

/** Un style calculé sans contour, à compléter. */
const style = (o: Record<string, string> = {}) => ({
  borderTopWidth: '0px', borderRightWidth: '0px', borderBottomWidth: '0px', borderLeftWidth: '0px',
  borderTopStyle: 'none', borderRightStyle: 'none', borderBottomStyle: 'none', borderLeftStyle: 'none',
  borderTopColor: 'rgb(0, 0, 0)', borderRightColor: 'rgb(0, 0, 0)', borderBottomColor: 'rgb(0, 0, 0)', borderLeftColor: 'rgb(0, 0, 0)',
  outlineWidth: '0px', outlineStyle: 'none', outlineColor: 'rgb(0, 0, 0)', outlineOffset: '0px', boxShadow: 'none', ...o });
const BOITE = { x1: 0, y1: 0, x2: 100, y2: 40 };
const haut = (epaisseur = 2): Bande => ({ cote: 'haut', sorte: 'bordure', epaisseur, x1: 0, y1: 0, x2: 100, y2: epaisseur });

describe('L1252 — contours et écarts, sans navigateur', () => {
  it('l\'opacité d\'une couleur calculée : transparent, rgba à 0, color(… / a), pourcentage, opaque', () => {
    expect(sgAlpha('transparent')).toBe(0);
    expect(sgAlpha('rgba(0, 0, 0, 0)')).toBe(0);
    expect(sgAlpha('rgba(10, 20, 30, 0.4)')).toBe(0.4);
    expect(sgAlpha('rgb(10, 20, 30)')).toBe(1);
    expect(sgAlpha('color(srgb 1 0 0 / 0.25)')).toBe(0.25);
    expect(sgAlpha('oklch(0.5 0.1 200 / 50%)')).toBe(0.5);
    expect(sgAlpha('')).toBe(0);
  });

  it('un anneau de box-shadow est une ombre sans décalage ni flou : la virgule de rgb() ne coupe pas l\'ombre ; une ombre portée ou transparente n\'en est pas un', () => {
    expect(sgAnneaux('none')).toEqual([]);
    expect(sgAnneaux('rgb(0, 0, 255) 0px 0px 0px 3px')).toMatchObject([{ etendue: 3, inset: false, alpha: 1 }]);
    expect(sgAnneaux('rgba(0, 0, 0, 0.2) 0px 1px 3px 0px, rgb(0, 0, 255) 0px 0px 0px 2px inset')).toMatchObject([{ etendue: 2, inset: true }]);
    expect(sgAnneaux('rgba(0, 0, 0, 0) 0px 0px 0px 4px')).toEqual([]);
    expect(sgAnneaux('rgb(0, 0, 0) 0px 0px 4px 2px')).toEqual([]);
    expect(sgAnneaux('rgb(0, 0, 0) 2px 0px 0px 2px')).toEqual([]);
  });

  it('les bandes : un côté sans style, transparent ou de largeur nulle n\'en a pas ; l\'outline est dehors, décalé ; l\'anneau inset est sous la bordure', () => {
    expect(sgBandes(BOITE, style())).toEqual([]);
    const bord = sgBandes(BOITE, style({ borderTopWidth: '2px', borderTopStyle: 'solid', borderBottomWidth: '2px', borderBottomStyle: 'solid',
      borderBottomColor: 'rgba(0, 0, 0, 0)', borderLeftWidth: '1px', borderLeftStyle: 'hidden' }));
    expect(bord).toEqual([{ cote: 'haut', sorte: 'bordure', epaisseur: 2, x1: 0, x2: 100, y1: 0, y2: 2 }]);
    const outline = sgBandes(BOITE, style({ outlineWidth: '2px', outlineStyle: 'solid', outlineOffset: '1px' }));
    expect(outline.map((b) => b.cote)).toEqual(['haut', 'droite', 'bas', 'gauche']);
    expect(outline[0]).toMatchObject({ sorte: 'outline', epaisseur: 2, y1: -3, y2: -1, x1: -3, x2: 103 });
    const inset = sgBandes(BOITE, style({ borderLeftWidth: '1px', borderLeftStyle: 'solid', boxShadow: 'rgb(0, 0, 0) 0px 0px 0px 3px inset' }));
    expect(inset.find((b) => b.sorte === 'anneau' && b.cote === 'gauche')).toMatchObject({ x1: 1, x2: 4, epaisseur: 3 });
    expect(inset.find((b) => b.sorte === 'anneau' && b.cote === 'haut')).toMatchObject({ y1: 0, y2: 3 });
  });

  it('une bande passe sur une boîte coupée sur au moins 1 px d\'épaisseur et plus que le seuil de long ; un contact au demi-pixel ou bout à bout, non', () => {
    expect(sgCroise(haut(), { x1: 40, y1: -6, x2: 60, y2: 14 }, 1)).toEqual({ longueur: 20, epaisseur: 2 });
    expect(sgCroise(haut(), { x1: 40, y1: 1.5, x2: 60, y2: 20 }, 1)).toBeNull(); // 0,5 px dans la bordure : arrondi
    expect(sgCroise(haut(), { x1: 40, y1: 2, x2: 60, y2: 20 }, 1)).toBeNull(); // posée sur le bord intérieur
    expect(sgCroise(haut(), { x1: 99, y1: -6, x2: 120, y2: 14 }, 1)).toBeNull(); // 1 px de long : le seuil
    expect(sgCroise(haut(0.5), { x1: 40, y1: 0, x2: 60, y2: 10 }, 1)).toEqual({ longueur: 20, epaisseur: 0.5 }); // un filet d'un demi-pixel compte en entier
    expect(sgCroise({ ...haut(), cote: 'gauche', x1: 0, x2: 2, y1: 0, y2: 40 }, { x1: -5, y1: 10, x2: 10, y2: 30 }, 1)).toEqual({ longueur: 20, epaisseur: 2 });
  });

  it('l\'écart va du bord intérieur de la bande à la boîte, de chaque côté ; négatif quand la boîte est dessus', () => {
    const b = (cote: Bande['cote'], x1: number, y1: number, x2: number, y2: number): Bande => ({ cote, sorte: 'bordure', epaisseur: 2, x1, y1, x2, y2 });
    const r = { x1: 10, y1: 10, x2: 90, y2: 30 };
    expect([sgEcart(b('haut', 0, 0, 100, 2), r), sgEcart(b('bas', 0, 38, 100, 40), r), sgEcart(b('gauche', 0, 0, 2, 40), r), sgEcart(b('droite', 98, 0, 100, 40), r)])
      .toEqual([8, 8, 8, 8]);
    expect(sgEcart(b('haut', 0, 0, 100, 2), { ...r, y1: -4 })).toBe(-6);
  });
});

const G: Geometrie = {
  controles: 4, icones: 2, nChevauchements: 2, nTraversees: 1, nGroupes: 1,
  chevauchements: [
    { a: 'button « Annuler »', boiteA: [0, 0, 100, 32], b: 'button « Annuler »', boiteB: [80, 0, 100, 32], largeur: 20, hauteur: 32 },
    { a: 'button « Annuler »', boiteA: [0, 100, 100, 32], b: 'button « Annuler »', boiteB: [80, 100, 100, 32], largeur: 20, hauteur: 32 }],
  traversees: [{ contour: 'div.modes « Modes »', boiteContour: [16, 80, 100, 28], quoi: 'icône', cible: 'svg dans « Sombre »', boiteCible: [56, 76, 20, 20],
    longueur: 20, epaisseur: 2, cote: 'haut', sorte: 'bordure' }],
  groupes: [{ groupe: 'div.modes « Modes »', boite: [16, 80, 100, 28], ecart: -6, proche: 'svg dans « Sombre »', membres: 6 }],
};
const mesure = { sautMax: 0, sautFinal: 0, defilement: [], regions: null };
const rapport = (geometrie?: Geometrie, clics = true): Rapport => ({ url: 'u', largeur: 1440, hauteur: 900, seuil: 1, date: 'd', repos: [], ecrituresBloquees: 0,
  parcours: [], controles: clics ? [{ id: '1', nom: 'Clair', role: 'bouton', liste: false, mesure, constats: [] }] : [], ...(geometrie ? { geometrie } : {}) });

describe('L1252 — le compte rendu de la géométrie, sans navigateur', () => {
  it('une ligne ✗ par paire et par contour, nommés par leur boîte : deux paires d\'homonymes restent deux constats distincts', () => {
    const k = constatsGeometrie(G);
    expect(k.map((c) => c.type)).toEqual(['chevauchement', 'chevauchement', 'contour']);
    expect(k[0].ou).not.toBe(k[1].ou);
    expect(k[0].ou).toBe('button « Annuler » [x 0, y 0, 100×32] et button « Annuler » [x 80, y 0, 100×32]');
    expect(k[0].texte).toBe('les boîtes de deux contrôles se coupent sur 20×32 px : cible ambiguë au clic (WCAG 2.5.8)');
    expect(k[2]).toMatchObject({ ou: 'contour de div.modes « Modes » [x 16, y 80, 100×28]',
      texte: 'sa bordure du haut passe sur l\'icône svg dans « Sombre » [x 56, y 76, 20×20] sur 20 px (2 px d\'épaisseur)' });
  });

  it('les constats de géométrie comptent : code 1 même sans clic mesuré ; sans constat, la ligne dit que seule la géométrie est vérifiée (code 4)', () => {
    expect(tousLesConstats(rapport(G)).filter((c) => c.type === 'chevauchement' || c.type === 'contour')).toHaveLength(3);
    expect(codeSortie(rapport(G))).toBe(1);
    expect(codeSortie(rapport(G, false))).toBe(1);
    const vide: Geometrie = { controles: 0, icones: 0, nChevauchements: 0, nTraversees: 0, nGroupes: 0, chevauchements: [], traversees: [], groupes: [] };
    expect(codeSortie(rapport(vide, false))).toBe(4);
    expect(formater(rapport(vide, false))).toContain('aucun clic mesuré : non mesurable, seule la géométrie au repos est vérifiée (sans constat)');
    expect(formater(rapport(undefined, false))).toContain('aucun clic mesuré : non mesurable, rien n\'est vérifié');
    expect(codeSortie(rapport(vide))).toBe(0);
  });

  it('une ligne de mesure par groupe, l\'écart le plus petit d\'abord ; les comptes entiers même au-delà du plafond', () => {
    expect(lignesGeometrie(G)).toEqual([
      '  géométrie : 4 contrôle(s), 2 icône(s), 2 chevauchement(s), 1 contour(s) sur un contrôle ou une icône, 1 groupe(s) à contour',
      '  groupe div.modes « Modes » [x 16, y 80, 100×28] : écart -6 px (svg dans « Sombre »), 6 élément(s) — sur ou au-delà du contour']);
    const plein = { ...G, nChevauchements: 45, nGroupes: 12 };
    const k = constatsGeometrie(plein);
    expect(k.at(-1)).toMatchObject({ ou: 'géométrie', type: 'chevauchement', valeur: 43, texte: 'et 43 autre(s) chevauchement(s) non détaillé(s) (plafond 2, 45 en tout)' });
    expect(lignesGeometrie(plein)[0]).toContain('45 chevauchement(s)');
    expect(lignesGeometrie(plein).at(-1)).toBe('  … et 11 autre(s) groupe(s) (plafond 1)');
    expect(formater(rapport(G))).toContain('mesures :\n  géométrie : 4 contrôle(s)');
  });

  it('une page qui navigue ou se ferme pendant la mesure : « non mesurée » avec la raison, passe partielle (code 3), jamais « aucun constat »', async () => {
    const tombee = { evaluate: () => Promise.reject(new Error('Execution context was destroyed, most likely because of a navigation\n  at …')) };
    const g = await mesurerGeometrie(tombee, 1);
    expect(g).toEqual({ nonMesure: 'mesure interrompue : Execution context was destroyed, most likely because of a navigation' });
    expect(constatsGeometrie(g)).toEqual([]);
    expect(lignesGeometrie(g)).toEqual(['  géométrie : non mesurée (mesure interrompue : Execution context was destroyed, most likely because of a navigation)']);
    expect(nonMesures(rapport(g))).toEqual(['géométrie au repos (chevauchements, contours) — mesure interrompue : Execution context was destroyed, most likely because of a navigation']);
    expect(codeSortie(rapport(g))).toBe(3);
    expect(formater(rapport(g))).not.toContain('aucun constat\n');
    expect(formater(rapport(g, false))).toContain('rien n\'est vérifié');
  });
});

const { rendu: lance } = await sousTempDir(() => lancerNavigateur(process.env, process.cwd()));
afterAll(async () => { await lance?.fermer(); });
const RAPIDE = { ...DEFAUTS, charge: 200, repos: 200, attente: 200, sansBalayage: true };

describe.skipIf(!lance)('L1252 — une page qui se chevauche (navigateur réel)', () => {
  it('deux boutons qui se coupent, le contour du groupe des modes sur l\'icône « Sombre », un anneau sur une icône : trois constats, code 1', async () => {
    const r = await sonder(lance!.navigateur, page('chevauche'), RAPIDE, []);
    const g = r.geometrie!;
    expect(g.nonMesure).toBeUndefined();
    expect([g.controles, g.icones, g.nChevauchements, g.nTraversees, g.nGroupes]).toEqual([5, 4, 1, 2, 1]);
    expect(g.chevauchements![0]).toMatchObject({ a: 'button#enregistrer « Garder »', b: 'button#annuler « Annuler »', largeur: 20, hauteur: 32 });
    // la coupe des deux boutons n'est pas comptée une seconde fois comme la bordure de l'un sur l'autre
    expect(g.traversees!.map((t) => [t.contour, t.sorte, t.cote, t.quoi, t.cible, t.epaisseur])).toEqual([
      ['div.modes « Modes »', 'bordure', 'haut', 'icône', 'svg dans « Sombre »', 2],
      ['div.carte « Carte »', 'anneau', 'gauche', 'icône', 'span.alerte « Alerte »', 3]]);
    expect(g.groupes).toEqual([{ groupe: 'div.modes « Modes »', boite: [16, 80, 100, 28], ecart: -6, proche: 'svg dans « Sombre »', membres: 6 }]);
    const t = formater(r);
    expect(t).toContain('3 constat(s) :');
    expect(t).toContain('  ✗ contour de div.modes « Modes » [x 16, y 80, 100×28] : sa bordure du haut passe sur l\'icône svg dans « Sombre »');
    expect(t).toContain('  groupe div.modes « Modes » [x 16, y 80, 100×28] : écart -6 px (svg dans « Sombre »), 6 élément(s) — sur ou au-delà du contour');
    expect(codeSortie(r)).toBe(1);
  }, 60000);

  it('avec --captures, la page entière est capturée quand la géométrie a un constat', async () => {
    const dir = tempDir();
    const r = await sonder(lance!.navigateur, page('chevauche'), { ...RAPIDE, captures: join(dir, 'captures') }, []);
    expect(r.geometrie!.capture).toBe(join(dir, 'captures', 'geometrie.png'));
    expect(readFileSync(r.geometrie!.capture!).subarray(1, 4).toString()).toBe('PNG');
    expect(formater(r)).toContain(`  capture de la géométrie (pleine page) : ${r.geometrie!.capture}`);
  }, 60000);

  it('sans faux constat : onglets posés à -1 px, boutons collés, case dessinée sur un input transparent, liens dans le texte, bouton rogné, légende de fieldset', async () => {
    const r = await sonder(lance!.navigateur, page('geometrie-propre'), RAPIDE, []);
    const g = r.geometrie!;
    expect(tousLesConstats(r), formater(r)).toEqual([]);
    expect([g.nChevauchements, g.nTraversees]).toEqual([0, 0]);
    // le groupe aéré est mesuré, pas un constat : 8 px de remplissage jusqu'à la bordure du premier bouton
    expect(g.groupes).toEqual([expect.objectContaining({ groupe: 'div.outils « Outils »', ecart: 8, proche: 'button « Couper »', membres: 2 })]);
    expect(codeSortie(r)).toBe(4); // aucun clic (--sans-balayage) : la géométrie seule ne vaut pas un clic mesuré
  }, 60000);

  it('les pages des sondes d\'avant restent sans constat de géométrie (liste, dialogues, contrôles couverts)', async () => {
    for (const nom of ['stable', 'dialogues', 'couvert', 'entete-390']) {
      const r = await sonder(lance!.navigateur, page(nom), RAPIDE, []);
      expect(constatsGeometrie(r.geometrie), `${nom} : ${lignesGeometrie(r.geometrie).join('\n')}`).toEqual([]);
    }
  }, 120000);
});

describe('L1252 — l\'ux-reviewer lit les mesures', () => {
  const agent = plat(readFileSync(join(import.meta.dirname, '..', 'agents', 'ux-reviewer.md'), 'utf8'));
  it('chaque ✗ de géométrie est un constat, avec une ligne de liste par page et largeur et une par groupe', () => {
    expect(agent).toContain('## Overlaps and contours');
    expect(agent).toContain('`géométrie <largeur> : <n> chevauchements, <t> contours sur un contrôle ou une icône`');
    expect(agent).toContain('`contour <largeur> — <groupe> : écart <g> px (<le plus proche>)`');
    expect(agent).toContain('--sans-balayage');
    expect(agent).toMatch(/issue #97/);
  });
});
