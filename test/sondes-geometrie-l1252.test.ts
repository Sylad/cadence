// L1252 (issue #97 du pro, D-99) : trois revues de conformité ont laissé le contour d'un groupe sur les icônes de mode. Les sondes mesurent
// désormais, au repos, les chevauchements (boîtes de deux contrôles qui se coupent) et les contours (bordure, outline, anneau de box-shadow) qui
// passent sur une icône ou un contrôle, avec l'écart de chaque groupe à contour ; une ligne par mesure dans le compte rendu que lit l'ux-reviewer.
import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { codeSortie, DEFAUTS, formater, lancerNavigateur, nonMesures, sonder, tousLesConstats, type Rapport } from '../scripts/sondes-interaction.mjs';
import { constatsGeometrie, ecrireCapture, lignesGeometrie, mesurerGeometrie, pures, type Bande, type Geometrie } from '../scripts/sondes-geometrie.mjs';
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
  it('deux boîtes de lignes voisines sont empilées (exemption des liens dans le texte) ; deux boîtes de la même ligne, même décalées, non', () => {
    const { sgEmpilees } = pures;
    const a = { x1: 0, y1: 0, x2: 60, y2: 17 };
    expect(sgEmpilees(a, { x1: 10, y1: 14, x2: 80, y2: 31 })).toBe(true); // ligne suivante, interligne 14 px pour 17 px de glyphes
    expect(sgEmpilees({ x1: 10, y1: 14, x2: 80, y2: 31 }, a)).toBe(true); // dans les deux sens
    expect(sgEmpilees(a, { x1: 40, y1: 0, x2: 100, y2: 17 })).toBe(false); // même ligne, 20 px de recouvrement
    expect(sgEmpilees(a, { x1: 40, y1: 3, x2: 100, y2: 14 })).toBe(false); // même ligne, plus petit (milieu dedans)
    expect(sgEmpilees(a, { x1: 40, y1: 0, x2: 100, y2: 30 })).toBe(false); // plus haut, milieux à 15 et 8,5, chacun dans l'autre
    expect(sgEmpilees(a, { x1: 40, y1: 17, x2: 100, y2: 34 })).toBe(true); // bout à bout : milieu sur le bord
  });

  it('un élément en ligne sur deux lignes : gauche sur la première boîte, droite sur la dernière ; rtl l\'inverse ; clone et outline partout', () => {
    const { sgBandesEnLigne } = pures;
    const rects = [{ x1: 50, y1: 0, x2: 100, y2: 20 }, { x1: 0, y1: 30, x2: 40, y2: 50 }];
    const bord = style({ borderTopWidth: '2px', borderRightWidth: '2px', borderBottomWidth: '2px', borderLeftWidth: '2px',
      borderTopStyle: 'solid', borderRightStyle: 'solid', borderBottomStyle: 'solid', borderLeftStyle: 'solid' });
    const cotes = (st: Record<string, string>) => sgBandesEnLigne(rects, st).map((b) => `${b.frag} ${b.sorte} ${b.cote}`);
    expect(cotes(bord)).toEqual(['0 bordure haut', '0 bordure bas', '0 bordure gauche', '1 bordure haut', '1 bordure droite', '1 bordure bas']);
    expect(cotes({ ...bord, direction: 'rtl' })).toEqual(['0 bordure haut', '0 bordure droite', '0 bordure bas', '1 bordure haut', '1 bordure bas', '1 bordure gauche']);
    expect(cotes({ ...bord, boxDecorationBreak: 'clone' })).toHaveLength(8);
    expect(cotes(style({ outlineWidth: '1px', outlineStyle: 'solid' }))).toHaveLength(8);
    expect(cotes(style({ boxShadow: 'rgb(0, 0, 0) 0px 0px 0px 2px' }))).toHaveLength(6);
    expect(sgBandesEnLigne([rects[0]], bord)).toHaveLength(4); // une seule boîte : les quatre côtés
  });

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
  it('une capture n\'écrase jamais une capture déjà là (deux passes dans le même dossier) : -2, -3… ; le fichier d\'avant garde ses octets', () => {
    const dir = join(tempDir(), 'captures');
    const a = ecrireCapture(dir, 'geometrie-390x844', Buffer.from('un'));
    expect(a).toBe(join(dir, 'geometrie-390x844.png'));
    expect(ecrireCapture(dir, 'geometrie-390x844', Buffer.from('deux'))).toBe(join(dir, 'geometrie-390x844-2.png'));
    writeFileSync(join(dir, 'geometrie-390x844-3.png'), 'posé par une autre passe');
    expect(ecrireCapture(dir, 'geometrie-390x844', Buffer.from('quatre'))).toBe(join(dir, 'geometrie-390x844-4.png'));
    expect(readFileSync(a, 'utf8')).toBe('un');
    expect(readFileSync(join(dir, 'geometrie-390x844-3.png'), 'utf8')).toBe('posé par une autre passe');
    expect(ecrireCapture(dir, 'geometrie-1440x900', Buffer.from('x'))).toBe(join(dir, 'geometrie-1440x900.png'));
  });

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

  it('une ligne de mesure par groupe, l\'écart le plus petit d\'abord ; une ligne par mesure, sans plafond (revue L1252)', () => {
    expect(lignesGeometrie(G)).toEqual([
      '  géométrie : 4 contrôle(s), 2 icône(s), 2 chevauchement(s), 1 contour(s) sur un contrôle ou une icône, 1 groupe(s) à contour',
      '  groupe div.modes « Modes » [x 16, y 80, 100×28] : écart -6 px (svg dans « Sombre »), 6 élément(s) — sur ou au-delà du contour']);
    const groupes = Array.from({ length: 31 }, (_, i) => ({ ...G.groupes![0], boite: [16, 80 + 40 * i, 100, 28] as [number, number, number, number], ecart: i }));
    const plein = { ...G, nChevauchements: 31, chevauchements: Array.from({ length: 31 }, (_, i) => ({ ...G.chevauchements![0], boiteA: [0, 40 * i, 100, 32] as [number, number, number, number] })),
      nGroupes: 31, groupes };
    expect(constatsGeometrie(plein).filter((c) => c.type === 'chevauchement')).toHaveLength(31);
    expect(constatsGeometrie(plein).at(-1)!.type).toBe('contour');
    const lignes = lignesGeometrie(plein);
    expect(lignes).toHaveLength(32);
    expect(lignes.at(-1)).toBe('  groupe div.modes « Modes » [x 16, y 1280, 100×28] : écart 30 px (svg dans « Sombre »), 6 élément(s)');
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
    expect(r.geometrie!.capture).toBe(join(dir, 'captures', 'geometrie-1440x900.png'));
    expect(readFileSync(r.geometrie!.capture!).subarray(1, 4).toString()).toBe('PNG');
    expect(formater(r)).toContain(`  capture de la géométrie (pleine page) : ${r.geometrie!.capture}`);
    // une seconde passe dans le même dossier (autre page, même largeur : le brief de l'ux-reviewer) n'écrase pas la capture que cite le 1er rapport
    const avant = readFileSync(r.geometrie!.capture!);
    const r2 = await sonder(lance!.navigateur, page('chevauche'), { ...RAPIDE, captures: join(dir, 'captures') }, []);
    expect(r2.geometrie!.capture).toBe(join(dir, 'captures', 'geometrie-1440x900-2.png'));
    expect(readFileSync(r.geometrie!.capture!).equals(avant)).toBe(true);
    const r3 = await sonder(lance!.navigateur, page('chevauche'), { ...RAPIDE, largeur: 390, captures: join(dir, 'captures') }, []);
    expect(r3.geometrie!.capture).toBe(join(dir, 'captures', 'geometrie-390x900.png'));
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

/** Une page jetable du navigateur réel, mesurée au repos (scénarios de la revue de L1252, rejoués tels quels). */
const mesurerHtml = async (html: string, largeur = 1280) => {
  type Page = { setContent(h: string): Promise<void>; close(): Promise<void> };
  const navigateur = lance!.navigateur as { newPage(o: object): Promise<Page> };
  const p = await navigateur.newPage({ viewport: { width: largeur, height: 800 } });
  try {
    await p.setContent(html);
    return await mesurerGeometrie(p, 1);
  } finally {
    await p.close();
  }
};

describe.skipIf(!lance)('L1252 — revue du 18-12 (navigateur réel)', () => {
  it('défaut 1 : deux boutons ARIA en ligne qui se coupent de 20 px sur la même ligne sont un chevauchement ; deux liens de lignes voisines, non', async () => {
    const g = await mesurerHtml('<span role=button tabindex=0>Annuler</span><span role=button tabindex=0 style="margin-left:-20px">Valider</span>');
    expect([g.controles, g.nChevauchements]).toEqual([2, 1]);
    expect(g.chevauchements![0]).toMatchObject({ a: 'span « Annuler »', b: 'span « Valider »' });
    // deux liens en ligne côte à côte, sans se couper : rien
    expect((await mesurerHtml('<a href="#a">Annuler</a> <a href="#b">Valider</a>')).nChevauchements).toBe(0);
    // l'exemption reste : deux liens de deux lignes d'un texte serré dont les boîtes se touchent
    const texte = await mesurerHtml('<p style="width:120px;line-height:1;font:14px sans-serif">Voir <a href="#c">les conditions générales</a> et '
      + '<a href="#d">la politique de confidentialité</a> du service.</p>');
    expect(texte.nChevauchements).toBe(0);
  }, 60000);

  it('défaut 2 : la bordure d\'un span en ligne qui traverse deux icônes SVG est un contour sur chacune, et le span un groupe à écart négatif', async () => {
    const g = await mesurerHtml('<span style="border:2px solid"><svg width="28" height="32"><rect width="28" height="32"/></svg>'
      + '<svg width="28" height="32"><circle cx="14" cy="16" r="13"/></svg></span>');
    expect(g.icones).toBe(2);
    // le span est peint de y 23 à 46, les icônes de 8 à 40 (marge du body 8 px, bordure 2 px) : la bordure du haut les traverse, celle du bas passe dessous
    expect(g.traversees!.map((t) => `${t.cote} ${t.boiteCible.join(',')} ${t.epaisseur}`)).toEqual(['haut 10,8,28,32 2', 'haut 38,8,28,32 2']);
    expect(g.traversees!.every((t) => t.sorte === 'bordure' && t.contour === 'span')).toBe(true);
    expect(g.nGroupes).toBe(1);
    expect(g.groupes![0].ecart).toBeLessThan(0);
    // un span en ligne sans bordure, ou dont la bordure passe au-dessus des icônes (icônes plus basses que le texte), n'a pas de contour
    expect((await mesurerHtml('<span><svg width="28" height="32"><rect width="28" height="32"/></svg><svg width="28" height="32"></svg></span>')).nTraversees).toBe(0);
    const fines = await mesurerHtml('<span style="border:2px solid;font:14px sans-serif;line-height:1">a <svg width="10" height="10" style="vertical-align:middle"></svg>'
      + ' <svg width="10" height="10" style="vertical-align:middle"></svg> b</span>');
    expect([fines.nTraversees, fines.nGroupes], JSON.stringify(fines)).toEqual([0, 1]);
    expect(fines.groupes![0].ecart).toBeGreaterThan(0);
  }, 60000);

  it('défaut 2 : un lien en ligne coupé sur deux lignes a sa bordure gauche sur la première boîte, la droite sur la dernière (box-decoration-break: slice)', async () => {
    const g = await mesurerHtml('<p style="width:80px;font:14px sans-serif;line-height:3">x <a href="#a" style="border:2px solid">un lien assez long</a></p>');
    expect([g.nChevauchements, g.nTraversees, g.nGroupes]).toEqual([0, 0, 0]);
  }, 60000);

  it('un span bordé autour de deux icônes, coupé sur deux lignes, n\'est pas un groupe (pas de contour fermé) ; ses bordures restent mesurées', async () => {
    const g = await mesurerHtml('<p style="width:70px;font:14px sans-serif;line-height:3;margin:20px">x <span style="border:2px solid">'
      + '<svg width="12" height="12"></svg> un mot <svg width="12" height="12"></svg></span></p>');
    expect([g.icones, g.nGroupes, g.nTraversees]).toEqual([2, 0, 0]);
    const une = await mesurerHtml('<p style="width:400px;font:14px sans-serif;line-height:3;margin:20px">x <span style="border:2px solid">'
      + '<svg width="12" height="12"></svg> un mot <svg width="12" height="12"></svg></span></p>');
    expect([une.icones, une.nGroupes]).toEqual([2, 1]);
  }, 60000);

  it('défaut 3 : 31 cartes bordées à deux actions : 31 lignes de groupe, aucune ligne « plafond »', async () => {
    const g = await mesurerHtml('<div style="border:1px solid"><button>Voir</button><button>Modifier</button></div>'.repeat(31));
    expect([g.nGroupes, g.groupes!.length]).toEqual([31, 31]);
    const lignes = lignesGeometrie(g);
    expect(lignes.filter((l) => l.startsWith('  groupe div'))).toHaveLength(31);
    expect(lignes.join('\n')).not.toContain('plafond');
  }, 60000);

  it('défaut 3 : 31 paires de boutons qui se coupent : 31 lignes ✗, aucune ligne « plafond »', async () => {
    const g = await mesurerHtml(('<div style="position:relative;height:40px"><button style="position:absolute;left:0;width:100px">A</button>'
      + '<button style="position:absolute;left:80px;width:100px">B</button></div>').repeat(31));
    expect([g.nChevauchements, g.chevauchements!.length]).toEqual([31, 31]);
    expect(constatsGeometrie(g)).toHaveLength(31);
  }, 60000);

  it('mineur : un groupe en overflow:hidden dont les icônes de 28 px dépassent ses 24 px : écart négatif, « sur ou au-delà du contour »', async () => {
    const grp = (h: number) => `<div class="grp" role="group" aria-label="Modes" style="display:inline-flex;height:${h}px;overflow:hidden;border:2px solid;border-radius:6px;margin:16px">`
      + '<button aria-label="Clair" style="border:0;padding:0;width:28px;height:28px"><svg width="28" height="28"></svg></button>'
      + '<button aria-label="Sombre" style="border:0;padding:0;width:28px;height:28px"><svg width="28" height="28"></svg></button></div>';
    const coupe = await mesurerHtml(grp(24));
    expect(coupe.groupes).toHaveLength(1);
    expect(coupe.groupes![0].ecart).toBe(-4); // 24 px de contenu, 28 px d'icônes posées en haut : 4 px sous le bord intérieur du bas
    expect(lignesGeometrie(coupe).join('\n')).toContain('— sur ou au-delà du contour');
    // la bordure du bas coupe les deux icônes (et les deux boutons) : le bord du groupe passe là où elles sont peintes jusqu'au rognage
    expect(coupe.traversees!.filter((t) => t.quoi === 'icône').map((t) => [t.cote, t.cible])).toEqual([['bas', 'svg dans « Clair »'], ['bas', 'svg dans « Sombre »']]);
    const large = await mesurerHtml(grp(36));
    expect(large.groupes![0].ecart).toBe(0); // 36 px de haut, 28 px d'icônes, en haut du contenu : posées sur le bord, pas au-delà
    expect(lignesGeometrie(large).join('\n')).not.toContain('au-delà');
    expect(large.nTraversees).toBe(0);
    // une liste qui défile (overflow:auto) garde ses éléments hors de la vue rognés : pas d'écart de -1000 px
    const liste = await mesurerHtml('<div style="height:60px;overflow:auto;border:1px solid;padding:4px">'
      + '<button style="display:block;height:30px">Un</button>'.repeat(40) + '</div>');
    expect(liste.groupes![0].ecart).toBeGreaterThanOrEqual(0);
    expect(liste.nTraversees).toBe(0);
    // coupée en largeur, qui défile en hauteur (overflow-x:hidden, overflow-y:auto) : la hauteur reste rognée, seule la largeur coupe
    const mixte = await mesurerHtml('<div style="height:60px;overflow-x:hidden;overflow-y:auto;border:1px solid;padding:4px">'
      + '<button style="display:block;height:30px">Un</button>'.repeat(40) + '</div>');
    expect([mixte.groupes![0].ecart >= 0, mixte.nTraversees]).toEqual([true, 0]);
    const large2 = await mesurerHtml('<div style="width:100px;overflow-x:hidden;overflow-y:auto;border:1px solid">'
      + '<button style="display:block;width:140px">Un</button><button style="display:block;width:60px">Deux</button></div>');
    expect(large2.groupes![0]).toMatchObject({ ecart: -40, proche: 'button « Un »' });
  }, 60000);
});

/** Tout ce que le rapport peut reprendre de la géométrie : le JSON, les lignes de mesure et les constats. */
const toutLeRapport = (g: Geometrie) => [JSON.stringify(g), ...lignesGeometrie(g), JSON.stringify(constatsGeometrie(g))].join('\n');
/** Un groupe bordé dont le champ est le premier membre : la ligne du groupe nomme le champ. */
const groupe = (champ: string) => `<div style="border:1px solid">${champ}<button>Afficher</button></div>`;

describe.skipIf(!lance)('L1252 — revue du 19-12 : une saisie n\'entre jamais dans le rapport (navigateur réel)', () => {
  it.each([
    ['mot de passe', '<input type=password placeholder="Clé API" value="CLE_DE_TEST">', 'input « Clé API »'],
    ['mot de passe sans libellé : son attribut name', '<input type=password name=cle_api value="CLE_DE_TEST">', 'input « cle_api »'],
    ['mot de passe sans rien : son sélecteur', '<input type=password id=cle value="CLE_DE_TEST">', 'input#cle'],
    ['champ texte rempli', '<input value="CLE_DE_TEST" name=jeton>', 'input « jeton »'],
    ['champ rempli à la frappe (propriété value)', '<input id=j><script>document.getElementById("j").value="CLE_DE_TEST"</script>', 'input#j'],
    ['textarea', '<textarea name=notes>CLE_DE_TEST</textarea>', 'textarea « notes »'],
    ['contenteditable', '<div contenteditable tabindex=0 id=ed>CLE_DE_TEST</div>', 'div#ed'],
    ['lien dans un contenteditable', '<div contenteditable><a href="#x" id=li>CLE_DE_TEST</a></div>', 'a#li'],
    ['role=combobox', '<div role=combobox tabindex=0 id=cb>CLE_DE_TEST</div>', 'div#cb'],
    ['select', '<select name=pays><option>AUTRE</option><option selected>CLE_DE_TEST</option></select>', 'select « pays »'],
    ['label qui enveloppe un select', '<label>Pays <select style="vertical-align:top;height:40px"><option selected>CLE_DE_TEST</option></select></label>', 'select « Pays »'],
    ['title qui reprend la valeur', '<input title="CLE_DE_TEST" value="CLE_DE_TEST" placeholder="Jeton">', 'input « Jeton »'],
    ['aria-label qui reprend la valeur', '<input aria-label="Jeton CLE_DE_TEST" value="CLE_DE_TEST" name=jeton>', 'input « jeton »'],
    ['aria-label d\'un bouton qui reprend le mot de passe', '<input type=password value="CLE_DE_TEST" name=mdp><button aria-label="Copier CLE_DE_TEST" id=copier></button>', 'input « mdp »'],
    ['attribut value d\'un bouton sans texte', '<button id=b value="CLE_DE_TEST" style="width:20px;height:20px"></button>', 'button#b'],
  ])('%s', async (_cas, champ, nomme) => {
    const g = await mesurerHtml(groupe(champ));
    expect(g.nonMesure).toBeUndefined();
    expect(g.nGroupes).toBeGreaterThan(0);
    expect(toutLeRapport(g)).not.toContain('CLE_DE_TEST');
    expect(lignesGeometrie(g).join('\n')).toContain(nomme);
  }, 60000);

  it('le libellé d\'un bouton input (son attribut value) reste son nom', async () => {
    const g = await mesurerHtml(groupe('<input type=submit value="Envoyer">'));
    expect(lignesGeometrie(g).join('\n')).toContain('input « Envoyer »');
  }, 60000);

  it('un chevauchement de deux champs remplis les nomme sans leur valeur', async () => {
    const g = await mesurerHtml('<input value="CLE_DE_TEST" name=un><input value="CLE_DE_TEST" name=deux style="margin-left:-30px">');
    expect(g.chevauchements![0]).toMatchObject({ a: 'input « un »', b: 'input « deux »' });
    expect(toutLeRapport(g)).not.toContain('CLE_DE_TEST');
  }, 60000);
});

describe.skipIf(!lance)('L1252 — revue du 19-12 : lignes, tailles mélangées et troncatures (navigateur réel)', () => {
  it('deux liens de tailles différentes qui se couvrent sur la même ligne sont un chevauchement', async () => {
    for (const [a, b] of [['48px', '16px'], ['16px', '48px'], ['32px', '10px']]) {
      const g = await mesurerHtml(`<nav style="white-space:nowrap"><a href="/" style="font-size:${a}">Cadence</a><a href="/aide" style="font-size:${b};margin-left:-20px">Aide</a></nav>`);
      expect(g.nChevauchements, `${a} / ${b}`).toBe(1);
    }
  }, 60000);

  it('deux liens de lignes voisines, de tailles différentes, ne sont pas signalés', async () => {
    for (const [a, b] of [['32px', '14px'], ['14px', '32px']]) {
      const g = await mesurerHtml(`<p style="font:14px sans-serif;line-height:1.2"><a href="#a" style="font-size:${a}">Cadence</a><br><a href="#b" style="font-size:${b}">Aide</a></p>`);
      expect(g.nChevauchements, `${a} / ${b}`).toBe(0);
    }
  }, 60000);

  it('une case bordée tronquée par ellipsis (ou line-clamp) ne fait pas passer sa bordure sur le lien coupé', async () => {
    const td = await mesurerHtml('<table><tr><td style="border:1px solid;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'
      + '<a href="#m">jean.dupont@exemple-tres-long.fr</a></td></tr></table>');
    expect(constatsGeometrie(td)).toEqual([]);
    const chip = await mesurerHtml('<span style="display:inline-block;border:1px solid;width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'
      + '<a href="#m">jean.dupont@exemple-tres-long.fr</a></span>');
    expect(constatsGeometrie(chip)).toEqual([]);
    const clamp = await mesurerHtml('<div style="border:1px solid;width:80px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden">'
      + 'un texte<br><a href="#s">la suite cachée</a></div>');
    expect(constatsGeometrie(clamp)).toEqual([]);
  }, 60000);

  it('la bordure du bas d\'un lien en ligne ne passe pas sur le lien de la ligne voisine', async () => {
    const g = await mesurerHtml('<p style="width:140px;font:14px sans-serif;line-height:1">Voir <a href="#c" style="border-bottom:1px solid">les conditions générales</a> et '
      + '<a href="#d" style="border-bottom:1px solid">la politique de confidentialité</a></p>');
    expect(constatsGeometrie(g)).toEqual([]);
  }, 60000);

  it('un svg cliquable n\'est compté qu\'une fois : seul dans un cadre, pas un « groupe de 2 »', async () => {
    const g = await mesurerHtml('<div style="border:1px solid"><svg role=button tabindex=0 width="20" height="20"></svg></div>');
    expect([g.controles, g.icones, g.nGroupes]).toEqual([1, 0, 0]);
  }, 60000);
});
