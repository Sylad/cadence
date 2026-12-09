// L1006 (QA L84-L85, 02-12) : à 390 px, `cadence sondes` balayait 0 contrôle (code 4) sur une page dont l'en-tête n'avait que le bouton du menu :
// ni case, ni bouton de liste visibles au chargement. Désormais les boutons de l'en-tête, de la navigation et des menus, et les ouvreurs
// (aria-expanded, summary), sont balayés, et ce qu'un ouvreur fait apparaître (le menu) l'est aussi ; ce que la limite --max laisse rend la passe partielle (code 3).
import { afterAll, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { codeSortie, DEFAUTS, formater, lancerNavigateur, nonMesures, sonder, type Rapport } from '../scripts/sondes-interaction.mjs';
import { sousTempDir } from './sondes-tmp-l778.js';

const page = (nom: string) => pathToFileURL(join(import.meta.dirname, 'fixtures', 'sondes', `${nom}.html`)).href;
const TELEPHONE = { ...DEFAUTS, largeur: 390, hauteur: 844, charge: 200, repos: 300, attente: 300 };

describe('L1006 — des contrôles apparus au clic laissés par la limite rendent la passe partielle (sans navigateur)', () => {
  const mesure = { sautMax: 0, sautFinal: 0, defilement: [], regions: null };
  const r: Rapport = { url: 'u', largeur: 390, hauteur: 844, seuil: 1, date: 'd', repos: [], ecrituresBloquees: 0, parcours: [],
    controles: [{ id: '1', nom: 'Menu', role: 'bouton', liste: false, mesure, constats: [] },
      { id: '1.1', nom: 'Thème sombre', role: 'bascule', liste: true, mesure, constats: [], revelePar: 'Menu' }],
    nonBalayes: [{ nom: 'Menu', nombre: 2 }] };

  it('les nomme, dit la passe partielle et rend 3 ; la ligne de mesure dit qui a fait apparaître le contrôle', () => {
    expect(nonMesures(r)).toEqual(['« Menu » — 2 contrôle(s) apparu(s) à son clic (menu ouvert) non balayé(s) : limite --max atteinte']);
    const t = formater(r);
    expect(t).toContain('passe partielle');
    expect(t).toContain('1.1. « Thème sombre » (bascule, apparu au clic sur « Menu ») : saut 0 px');
    expect(codeSortie(r)).toBe(3);
    expect(codeSortie({ ...r, nonBalayes: [] })).toBe(0);
  });
});

const { rendu: lance } = await sousTempDir(() => lancerNavigateur(process.env, process.cwd()));
afterAll(async () => { await lance?.fermer(); });

describe.skipIf(!lance)('L1006 — en-tête et menu d\'une page de téléphone (navigateur réel, 390 px)', () => {
  it('balaye l\'aide et le menu de l\'en-tête, puis le bouton et la bascule du menu ouvert ; jamais les liens ; code 0', async () => {
    const r = await sonder(lance!.navigateur, page('entete-390'), TELEPHONE, []);
    expect(r.controles.map((c) => [c.id, c.nom, c.revelePar ?? null])).toEqual([
      ['1', 'Aide', null], ['2', 'Menu', null], ['2.1', 'Langue', 'Menu'], ['2.2', 'Thème sombre', 'Menu']]);
    for (const c of r.controles) expect(c.mesure.sautMax, `${c.nom} : ${JSON.stringify(c.mesure)}`).toBe(0);
    // « Langue » referme le menu : caché par son clic, pas un saut ; le menu est rouvert pour la bascule, remise ensuite dans son état
    expect(r.controles[2].mesure.cache).toBe(true);
    expect(formater(r)).toContain('caché par son clic (menu refermé)');
    expect(r.controles[3].retour?.sautMax).toBe(0);
    // le menu resté ouvert est refermé par un second clic mesuré
    expect(r.controles[1].retour?.sautMax).toBe(0);
    expect(nonMesures(r)).toEqual([]);
    expect(codeSortie(r)).toBe(0);
  }, 60000);

  it('la limite --max laisse des contrôles du menu : ils sont comptés, la passe est partielle (code 3)', async () => {
    const r = await sonder(lance!.navigateur, page('entete-390'), { ...TELEPHONE, max: 3 }, []);
    expect(r.controles.map((c) => c.nom)).toEqual(['Aide', 'Menu', 'Langue']);
    expect(r.nonBalayes).toEqual([{ nom: 'Menu', nombre: 1 }]);
    expect(codeSortie(r)).toBe(3);
  }, 60000);
});
