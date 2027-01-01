// L1349 : la page neuve de la salle (templates/salle/neuve/, docs/salle.md, « The new page »), sur la vue que le vrai serveur compose
// (test/fixtures/salle-places/vue.json, écrite par composerJeu) ; les états rares sont cette vue retouchée. Les critères de la fiche d'écran sont dans
// test/salle-acceptation-*.test.ts ; ici, les modules purs, les adresses servies et ce qui se passe entre deux vues.
process.env.TZ = 'Europe/Paris';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigSalle } from '../src/salle/salle-config.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import type { MachineSalle, PlaceLot, RiviereSalle, VueSalle } from '../src/salle/salle-types.js';
import { tempDir } from './helpers.js';
import { navigateur, serveurDeVues } from './salle-navigateur.js';

const NEUVE = join(import.meta.dirname, '..', 'templates', 'salle', 'neuve');
const { duree, esc, heure, jour } = await import(join(NEUVE, 'textes.mjs')) as Record<'duree' | 'esc' | 'heure' | 'jour', (x: unknown) => string>;
const { couper, hauteurPermise, partager } = await import(join(NEUVE, 'rangees.mjs')) as {
  couper: (c: unknown[], libres: number, max: number) => { vues: unknown[]; cachees: unknown[]; libres: number; rangs: number };
  hauteurPermise: (d: object, h: number, r: number) => number; partager: (v: number[], d: object, h: number, r: number) => { rangs: number[]; deborde: boolean } };
const { barreDe, carte, riviere } = await import(join(NEUVE, 'cartes.mjs')) as {
  barreDe: (l: PlaceLot, m: unknown, t: number) => number | null; carte: (l: PlaceLot, o: object) => string;
  riviere: (x: { m: MachineSalle; r: RiviereSalle; cartes: PlaceLot[] }, max: number, o: object) => string };
const { detail } = await import(join(NEUVE, 'detail.mjs')) as { detail: (q: string, v: VueSalle, t: number) => { titre: string; corps: string } | null };
const { connexion, deColonne, machinesDe, page } = await import(join(NEUVE, 'zones.mjs')) as {
  connexion: (e: object) => string; deColonne: (v: VueSalle, c: string) => PlaceLot[];
  machinesDe: (v: VueSalle) => { m: MachineSalle; r: RiviereSalle; cartes: PlaceLot[] }[]; page: (v: object, e: object, m: unknown[], rangs: number[]) => string };

const lireVue = () => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'salle-places', 'vue.json'), 'utf8')) as Required<VueSalle>;
/** Ce qui se lit d'un HTML : sans balises, espaces insécables ramenées à des espaces. */
const lisible = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/[\s\u00a0]+/g, ' ').trim();
const lotDe = (v: VueSalle, lot: string) => v.lots!.find((l) => l.lot === lot)!;
const T = Date.parse(lireVue().maintenant), LARGE = { mono: false, large: true, fixe: true, bande: false, bandeHaute: false, extra: false };
const options = (plus: object = {}) => ({ lu: true, maintenant: T, moyennes: null, choisi: null, large: true, arrete: false, lue: null, index: 0, rienEnTests: false, ...plus });
const ligneDe = (v: VueSalle, nom: string, max = 9, plus: object = {}) => lisible(riviere(machinesDe(v).find((x) => x.m.nom === nom)!, max, options(plus)));

describe('formats', () => {
  it('durées : minutes, heures, jours, et « – » sans mesure', () => {
    expect([0, 0.9, 45, 60, 70, 65, 1439, 1440, 1560, NaN, -3].map((m) => duree(m).replace(/\u00a0/g, ' ')))
      .toEqual(['0 min', '0 min', '45 min', '1 h', '1 h 10', '1 h 05', '23 h 59', '1 j', '1 j 2 h', '–', '0 min']);
    expect(duree(45)).toBe('45\u00a0min');
  });
  it('heure et jour de la page, à l’heure locale ; le premier du mois', () => {
    expect([heure(T), heure('2026-12-31T23:05:00.000Z'), jour(T), jour('2026-12-31T23:05:00.000Z')].map((s) => s.replace(/\u00a0/g, ' '))).toEqual(['18 h 00', '0 h 05', '30 décembre', '1er janvier']);
  });
  it('un texte reçu ne devient jamais du HTML', () => {
    const v = lireVue(), l = lotDe(v, 'L201');
    Object.assign(l, { lot: '<img src=x>', projet: '"><em>', titre: '<script>', titreCourt: '<script>', note: '<i>' });
    v.regarder[0]!.texte = '<u>a</u>';
    v.evenements[1]!.phrase!.texte = '<u>b</u>';
    const html = page(v, { horloge: T, maintenant: T, recue: true, disposition: LARGE }, machinesDe(v), [9, 9, 9]);
    expect(html.match(/<img|<script|<u>|<em>/g)).toBeNull();
    expect(esc('a"<&>')).toBe('a&quot;&lt;&amp;&gt;');
  });
});

describe('les rangées', () => {
  it('hauteur permise selon la disposition (fiche, § 4.6)', () => {
    expect([hauteurPermise(LARGE, 900, 1), hauteurPermise(LARGE, 700, 1), hauteurPermise({ ...LARGE, extra: true }, 1290, 1), hauteurPermise({ ...LARGE, bande: true }, 650, 1),
      hauteurPermise({ ...LARGE, bande: true, bandeHaute: true }, 720, 1), hauteurPermise({ ...LARGE, fixe: false }, 900, 1)]).toEqual([530, 530, 700, 638, 532, 888]);
  });
  it('la rivière la plus longue cède la première, à égalité la plus basse, jamais sous 2 ; sinon la page défile', () => {
    expect(partager([12, 3, 1], LARGE, 900, 1)).toEqual({ rangs: [4, 3, 2], deborde: false });
    expect(partager([4, 4, 4, 4], LARGE, 1000, 1)).toEqual({ rangs: [3, 3, 2, 2], deborde: false });
    expect(partager([1, 1, 1, 1, 1, 1], LARGE, 900, 1)).toEqual({ rangs: [2, 2, 2, 2, 2, 2], deborde: true });
    expect([partager([20, 1], { large: false, mono: false }, 900, 1).rangs, partager([20, 1], { large: false, mono: true }, 900, 1).rangs]).toEqual([[12, 2], [6, 2]]);
    expect(partager([], LARGE, 900, 1)).toEqual({ rangs: [], deborde: false });
  });
  it('les places libres partent avant les cartes, et leur nombre reste vrai ; puis « + n autres » prend la dernière rangée', () => {
    expect(couper(['a', 'b'], 3, 9)).toEqual({ vues: ['a', 'b'], cachees: [], libres: 3, rangs: 5 });
    expect(couper(['a', 'b'], 3, 3)).toEqual({ vues: ['a', 'b'], cachees: [], libres: 3, rangs: 3 });
    expect(couper(['a', 'b'], 3, 2)).toEqual({ vues: ['a', 'b'], cachees: [], libres: 0, rangs: 2 });
    expect(couper(['a', 'b', 'c', 'd'], 0, 3)).toEqual({ vues: ['a', 'b'], cachees: ['c', 'd'], libres: 0, rangs: 3 });
  });
});

describe('les rivières de la vraie vue', () => {
  it('une place tenue par une correction garde sa rangée, sa carte est dans le bassin ; une machine muette ; une place libre', () => {
    const v = lireVue();
    expect(ligneDe(v, 'nord')).toBe('nord 4 lots, 3 places 64 °C L201 alpha 40 min Tri des lignes par date B32 , en correction L202 alpha 12 min B31 beta 10 min Envoi du courrier du soir en trop');
    expect(ligneDe(v, 'sud')).toMatch(/^sud 4 lots, 2 places 51 °C .* L210 \+ 2 alpha 1 h Couleurs du thème sombre 1 place libre$/);
    expect(ligneDe(v, 'est')).toBe('est 1 lot muette depuis 12 h 58 L204 alpha 28 min Recherche sans accents lu à 12 h 58');
  });
  it('« + n autres » : jaune dès qu’une carte cachée est jaune, rouge ou en trop ; moteur arrêté : places fermées ; rien lu encore : rien d’affirmé', () => {
    const v = lireVue(), nord = machinesDe(v).find((x) => x.m.nom === 'nord')!;
    expect(riviere(nord, 3, options())).toMatch(/class="plusn code j" data-testid="machine-autres"[^>]*>\+\u00a02\u00a0autres</);
    delete lotDe(v, 'B31').enTrop;
    delete lotDe(v, 'B31').signe;
    expect(riviere(nord, 3, options())).toContain('class="plusn code" data-testid="machine-autres"');
    expect(ligneDe(v, 'sud', 9, { arrete: true })).toMatch(/1 place fermée$/);
    Object.assign(nord, { cartes: [] });
    expect(lisible(riviere(nord, 3, options({ lu: false })))).toBe('nord 4 lots, 3 places lecture en cours');
  });
  it('l’état d’une machine, le premier vrai : figée, places prises, trop chaude, relevé qui date, température inconnue', () => {
    const avec = (r: Partial<RiviereSalle>, plus: object = {}) => {
      const v = lireVue(), x = machinesDe(v).find((y) => y.m.nom === 'sud')!;
      delete x.r.temperature;
      Object.assign(x.r, r);
      return lisible(riviere({ ...x, cartes: [] }, 2, options(plus))).replace(/^sud 4 lots, 2 places /, '').replace(/ 1 place libre$/, '');
    };
    expect([avec({ figee: '2026-12-30T14:20:00.000Z', temperature: 50 }), avec({ prises: 7 }), avec({ temperature: 90, ecartee: 'trop chaude' }), avec({ ecartee: 'au repos' }),
      avec({ temperature: 51 }, { lue: '2026-12-30T16:41:00.000Z' }), avec({})])
      .toEqual(['figée depuis 15 h 20', '7 places prises', '90 °C, trop chaude', 'au repos', '51 °C à 17 h 41', 'température inconnue']);
  });
  it('la barre : la moyenne est à la moitié, jamais au-delà de la carte ; ni moyenne, ni étape qui avance : pas de barre', () => {
    const v = lireVue(), m = { code: { minutes: 20, mesures: 12 }, relecture: null }, l = lotDe(v, 'B31');
    expect([barreDe(l, m, T), barreDe(l, m, T + 10 * 60_000), barreDe(l, m, T + 1e9), barreDe(l, null, T), barreDe(lotDe(v, 'B34'), m, T), barreDe(lotDe(v, 'B35'), { entree: { minutes: 3 } }, T)])
      .toEqual([25, 50, 100, null, null, null]);
  });
  it('un travail hors lot n’est pas un bouton ; une carte choisie le dit', () => {
    const v = lireVue(), hors = { cle: 'travail:0:banc', projet: '', lot: 'Banc du soir', titre: 'mesure', titreCourt: 'mesure', detail: 'mesure', colonne: 'code', actif: true,
      depuis: '2026-12-30T16:00:00.000Z', signe: 'horslot', note: 'hors lot', machine: 'nord', places: 2 } as unknown as PlaceLot;
    const html = carte(hors, options({ rang: 1 }));
    expect(html).toMatch(/^<div class="lot horslot code"/);
    expect(lisible(html)).toBe('Banc du soir 1 h mesure hors lot');
    expect(html).toContain('data-bulle="Banc du soir\nmesure\ndepuis 17\u00a0h\u00a000\n2\u00a0places tenues"');
    expect([carte(lotDe(v, 'L201'), options({ choisi: 'alpha:L201' })), carte(lotDe(v, 'L201'), options())].map((h) => /aria-pressed="(\w+)"/.exec(h)![1])).toEqual(['true', 'false']);
  });
});

describe('ce que la page écrit', () => {
  const rendu = (v: object, e: object = {}) => lisible(page(v, { horloge: T, maintenant: T, recue: true, disposition: LARGE, ...e }, machinesDe(v as VueSalle), [9, 9, 9]));
  it('avant la première lecture : ni nombre, ni « rien à regarder », ni « rien ici »', () => {
    const t = rendu({ phrase: { etat: 'lecture', titre: 'Lecture en cours', detail: '' } });
    expect(t).toContain('À regarder À faire – non mesuré');
    expect(t).not.toMatch(/Rien|Personne|\d lot/);
    expect(connexion({ recue: false })).toBe('Connexion en cours');
  });
  it('un relevé du complément en échec : ses valeurs restent, avec leur heure', () => {
    const v = lireVue();
    v.complement = { ...v.complement, lu: '2026-12-30T16:41:00.000Z', echec: 'sortie 1' };
    expect(rendu(v)).toMatch(/À faire 13 Le prochain L220 alpha à 17 h 41 Voir la file/);
    expect(rendu(lireVue())).not.toContain('à 17 h 41');
  });
  it('coupée sans avoir rien reçu : elle ne parle pas de « dernières données »', () => {
    expect(lisible(connexion({ coupee: T, recue: false }))).toBe('Coupé depuis 18 h 00, aucune donnée reçue');
    expect(lisible(connexion({ coupee: T, recue: true }))).toBe('Coupé depuis 18 h 00, dernières données affichées');
  });
});

describe('le détail', () => {
  it('« Voir la file » : chaque lot nommé, et combien le relevé n’en nomme pas ; « + n autres » : toutes les cartes de la machine', () => {
    const v = lireVue(), f = detail('file', v, T)!;
    expect(lisible(f.corps)).toMatch(/^13 lots, file lue à 18 h 00 Rang Lot Projet Titre 1 L220 alpha .* 2 B40 beta .* et 11 autres, que le relevé ne nomme pas$/);
    expect(lisible(detail('cartes:machine:nord', v, T)!.corps)).toMatch(/4 lots, 3 places .*L201 alpha Code 40 min en cours B32 beta Correction 25 min 1 refus L202 alpha Tests .*B31 beta Code 10 min en trop$/);
    expect(lisible(detail('cartes:entree', v, T)!.corps)).toContain('B35 beta Entrée 3 h 33 ratée');
    expect(detail('cartes:machine:partie', v, T)).toBeNull();
  });
  it('sans file entière : « les prochains connus », jamais un total inventé', () => {
    const v = lireVue();
    v.afaire = { ...v.afaire, n: null, entiere: false };
    expect(lisible(detail('file', v, T)!.corps)).toMatch(/^Les prochains connus Rang/);
  });
  it('le journal garde la ligne d’origine sous sa phrase, et omet un type sans phrase', () => {
    const v = lireVue(), t = lisible(detail('journal', v, T)!.corps);
    expect(t).toContain('17 h 53 B34 relu par sonnet relecture beta:B34 sonnet, 1re passe');
    expect(t).not.toContain('session commence');
  });
  it('les colonnes de la vue sont celles du serveur', () => {
    const v = lireVue();
    expect(['code', 'tests', 'relecture', 'correction', 'entree'].map((c) => deColonne(v, c).length)).toEqual([5, 1, 1, 1, 1]);
  });
});

// ---------------------------------------------------------------- servie, puis dans un navigateur

const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0).reverse()) await f(); });

it('le vrai serveur sert sous /neuve/ tous les fichiers de la page et ses polices ; /neuve y mène ; chaque chargement est une ouverture', async () => {
  const journal = join(realpathSync(tempDir()), 'ouvertures.log');
  const config = { machines: [{ nom: 'locale', libelle: '', lire: 'local' }], bloqueApresMin: 20, sources: [] } as unknown as ConfigSalle;
  const s = serveurSalle({ config, dossiers: [], projets: [], env: {}, compterCommits: async () => 0, ouvertures: { fichier: journal, signaler: () => {} } });
  fermer.push(s.fermer);
  const url = await s.ecouter(0), lire = async (chemin: string) => { const r = await fetch(new URL(chemin, url), { redirect: 'manual' }); return [r.status, r.headers.get('content-type') ?? '', await r.text()] as const; };
  const [code, type, html] = await lire('/neuve/');
  expect([code, type, html]).toEqual([200, 'text/html; charset=utf-8', readFileSync(join(NEUVE, 'index.html'), 'utf8')]);
  for (const f of readdirSync(NEUVE)) expect([f, (await lire(`/neuve/${f}`))[0]]).toEqual([f, 200]);
  const polices = ['Staatliches.woff2', 'HankenGrotesk.woff2', 'OFL-Staatliches.txt', 'OFL-HankenGrotesk.txt'];
  for (const f of polices) { expect(existsSync(join(NEUVE, '..', 'polices', f))).toBe(true); expect([f, (await lire(`/polices/${f}`))[0]]).toEqual([f, 200]); }
  const r = await fetch(new URL('/neuve', url), { redirect: 'manual' });
  expect([r.status, r.headers.get('location')]).toEqual([302, '/neuve/']);
  for (const absent of ['/neuve/absent.mjs', '/neuve/../index.html/', '/neuve/vue', '/neuve//']) expect([absent, (await lire(absent))[0]]).toEqual([absent, 404]);
  expect((await lire('/'))[2]).toBe(readFileSync(join(NEUVE, '..', 'index.html'), 'utf8'));
  expect(readFileSync(journal, 'utf8').trim().split('\n'), '/neuve/, neuve/index.html et /').toHaveLength(3);
});

/** La page neuve ouverte sur la vraie vue. */
async function ouverte(largeur: number, hauteur: number, premiere: VueSalle = lireVue()) {
  const s = await serveurDeVues(), n = await navigateur(largeur, hauteur);
  fermer.push(s.fermer, n.fermer);
  s.pousser(premiere);
  const attendre = async (condition: string) => {
    for (const t0 = performance.now(); !await n.eval<boolean>(`!!(${condition})`);) { if (performance.now() - t0 > 8000) throw new Error(`pas venu : ${condition}`); await new Promise((ok) => setTimeout(ok, 30)); }
  };
  const aller = async () => { await n.aller(`${s.url}neuve/`); await attendre('document.fonts.status === "loaded" && window.salleEtat?.().vues >= 1'); };
  await aller();
  const pousser = async (v: VueSalle) => { const avant = await n.eval<number>('window.salleEtat().vues'); s.pousser(v); await attendre(`window.salleEtat().vues > ${avant}`); };
  return { n, pousser, attendre, aller };
}
const CARTE = (cle: string) => `document.querySelector('#salle .lot[data-cle="${cle}"]')`;

describe('entre deux vues', () => {
  it('une carte inchangée reste la même : focus, mouvement ; la carte qui change de colonne garde le focus ; une carte finie part', async () => {
    const { n, pousser } = await ouverte(1920, 900);
    await n.eval(`window.gardee = ${CARTE('alpha:L201')}; window.vague = gardee.parentElement; ${CARTE('beta:B31')}.focus(); 0`);
    const v = lireVue();
    v.lots = v.lots.filter((l) => l.lot !== 'L202');
    lotDe(v, 'B31').titreCourt = 'Titre changé';
    await pousser(v);
    expect(await n.eval(`[gardee === ${CARTE('alpha:L201')}, document.activeElement === ${CARTE('beta:B31')}, ${CARTE('beta:B31')}.textContent.includes('Titre changé'), ${CARTE('alpha:L202')}]`)).toEqual([true, true, true, null]);
    const { machine: _m, ...b31 } = lotDe(v, 'B31');
    Object.assign(b31, { colonne: 'relecture', regle: '9b' });
    v.lots = v.lots.map((l) => (l.lot === 'B31' ? b31 : l));
    await pousser(v);
    expect(await n.eval(`[!!document.activeElement.closest('[data-testid="relecture"]'), document.activeElement.dataset.cle]`)).toEqual([true, 'beta:B31']);
  }, 60_000);

  it('le mouvement arrêté l’est encore après rechargement ; l’eau dont rien ne change n’est pas redessinée', async () => {
    const { n, pousser, aller } = await ouverte(1440, 900);
    await n.eval(`window.trait = document.querySelector('#eau .coule'); 0`);
    await pousser(lireVue());
    expect(await n.eval(`trait === document.querySelector('#eau .coule')`)).toBe(true);
    await n.eval(`document.querySelector('#mouv').click()`);
    await aller();
    expect(await n.eval(`[document.querySelector('#mouv').textContent, document.querySelector('#mouv').getAttribute('aria-pressed'), document.getAnimations().length]`)).toEqual(['Relancer le mouvement', 'true', 0]);
  }, 60_000);

  it('page cachée : le flux est fermé, puis rouvert au retour', async () => {
    const { n, attendre } = await ouverte(1440, 900);
    const cacher = (oui: boolean) => n.eval(`Object.defineProperty(document, 'hidden', { configurable: true, value: ${oui} }); document.dispatchEvent(new Event('visibilitychange')); 0`);
    await n.eval(`window.flux = []; window.EventSource = class extends EventSource { constructor(u) { super(u); flux.push(this); } }; 0`);
    await cacher(true);
    await cacher(false);
    await attendre('flux.length === 1 && flux[0].readyState === 1');
    await cacher(true);
    expect(await n.eval('flux[0].readyState')).toBe(2);
  }, 60_000);

  it('la bulle : au survol et au toucher, dans l’écran ; Échap la ferme avant de rendre le choix', async () => {
    const { n } = await ouverte(390, 844), bulle = `(() => { const b = document.getElementById('bulle'), r = b.getBoundingClientRect(); return b.hidden ? null : { texte: b.textContent, dedans: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight }; })()`;
    const centre = await n.eval<{ x: number; y: number }>(`(() => { const e = ${CARTE('alpha:L202')}; e.scrollIntoView({ block: 'end' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await n.eval('new Promise((ok) => setTimeout(ok, 100))');
    await n.souris(centre.x, centre.y);
    const attendue = { texte: 'alpha, L202\u00a0: Import d’un tableau de 100 000 lignes\u00a0: lecture par morceaux, sans bloquer la page', dedans: true };
    expect(await n.eval(bulle)).toEqual(attendue);
    await n.touche('Escape');
    expect(await n.eval(bulle)).toBeNull();
    await n.souris(2, 2);
    for (const type of ['touchStart', 'touchEnd']) await n.envoyer('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchStart' ? [centre] : [] });
    await n.eval('new Promise((ok) => setTimeout(ok, 400))');
    expect(await n.eval(bulle)).toEqual(attendue);
    const choisie = `${CARTE('alpha:L202')}.getAttribute('aria-pressed')`;
    expect(await n.eval(choisie)).toBe('true');
    await n.touche('Escape');
    expect([await n.eval(bulle), await n.eval(choisie)]).toEqual([null, 'true']);
    await n.touche('Escape');
    expect(await n.eval(choisie)).toBe('false');
  }, 60_000);

  it('un détail ouvert suit la vue', async () => {
    const { n, pousser } = await ouverte(1920, 900), v = lireVue();
    await n.eval(`document.querySelector('[data-testid="afaire-ouvrir"]').click()`);
    v.afaire.lots.push({ cle: 'beta:B77', projet: 'beta', lot: 'B77', titre: 'Arrivé entre-temps' });
    await pousser(v);
    expect(await n.eval(`[document.getElementById('detail').open, document.getElementById('detail').textContent.includes('Arrivé entre-temps'), document.activeElement.textContent]`)).toEqual([true, true, 'Fermer']);
  }, 60_000);
});

it('utilisable à 320, 390, 600, 840, 1280 et 844×390 : rien ne dépasse, axe-core sans faute, page puis détail ouvert', async () => {
  const { n } = await ouverte(320, 800), fautes: unknown[] = [];
  await n.eval(`${axe.source};0`);
  const regles = ['color-contrast', 'meta-viewport', 'button-name', 'aria-dialog-name', 'target-size', 'aria-valid-attr-value', 'aria-allowed-attr', 'duplicate-id-aria', 'list', 'listitem', 'definition-list', 'heading-order', 'scrollable-region-focusable'];
  const controler = `axe.run(document, { runOnly: { type: 'rule', values: ${JSON.stringify(regles)} } }).then((r) => r.violations.flatMap((v) => v.nodes.map((x) => v.id + ' ' + x.target.join(' '))).concat(document.documentElement.scrollWidth > innerWidth ? ['déborde'] : []))`;
  for (const [l, h] of [[320, 800], [390, 844], [600, 900], [840, 900], [1280, 900], [844, 390]] as const) {
    await n.largeur(l, h);
    await n.eval('new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))).then(() => 0)');
    fautes.push(...(await n.eval<string[]>(controler)).map((f) => `${l} ${f}`));
    await n.eval(`document.querySelector('[data-testid="afaire-ouvrir"]').click()`);
    fautes.push(...(await n.eval<string[]>(controler)).map((f) => `${l} détail ${f}`));
    await n.eval(`document.getElementById('detail').close()`);
  }
  expect(fautes).toEqual([]);
}, 90_000);

it('ni 100vh, ni zoom interdit, ni adresse du dehors dans la page', () => {
  const tout = readdirSync(NEUVE).map((f) => readFileSync(join(NEUVE, f), 'utf8')).join('\n');
  expect(tout.match(/100vh|user-scalable|maximum-scale|https?:\/\//g)).toBeNull();
});
