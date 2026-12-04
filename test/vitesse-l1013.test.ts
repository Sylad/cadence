// L1013 (D-53) : mesure de vitesse en vrai Chrome joint par CDP. Calcul (métriques, budget, comparaison), lecture de la clé vitesse: et commande
// jouée contre un faux CDP (faux fetch, fausse WebSocket) : aucun test n'exige un vrai Chrome, et aucun ne lance de navigateur.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  aGarder, BUDGET, clsDe, codeSortie, FICHIER_MESURES, formater, inpDe, juger, lcpDe, lireVitesse, main, routesDesAttendus, valeurDistincte, valeurLue,
} from '../scripts/vitesse.mjs';
import { connecter, jouer, mesurerPage, RESEAU_4G, type Cdp } from '../scripts/vitesse-cdp.mjs';
import { readQaSettings } from '../src/config/qa-keys.js';
import { validateConfig } from '../src/config/config-set.js';
import { run } from '../src/cli.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const lire = (v: unknown) => lireVitesse(v, 'cadence.yaml');
const pause = async () => {};

describe('la clé vitesse: de cadence.yaml', () => {
  it('sans clé : null ; avec la clé, les défauts du lot (CPU 4×, réseau 4G, budgets « bon » des Core Web Vitals)', () => {
    expect(lire(undefined)).toBeNull();
    const c = lire({ cdp: 'http://127.0.0.1:9222', base: 'http://localhost:5173' })!;
    expect(c).toMatchObject({ cdp: 'http://127.0.0.1:9222', base: 'http://localhost:5173', cpu: 4, reseau: '4g', tolerance: 10, budget: { lcp: 2500, inp: 200, cls: 0.1 } });
    expect(c.pages).toBeUndefined();
  });

  it('lit les pages : route seule, budget de page, interaction en étapes de parcours', () => {
    const c = lire({ cdp: 'http://h:9222', budget: { lcp: 3000 }, pages: ['/', { route: '/map', budget: { inp: 150 }, interaction: 'cliquer button.fab ×2 ; attendre 300 ; touche Escape' }] })!;
    expect(c.budget).toEqual({ lcp: 3000, inp: 200, cls: 0.1 });
    expect(c.pages![0]).toEqual({ route: '/', budget: {} });
    expect(c.pages![1]!.etapes).toEqual([{ type: 'cliquer', sel: 'button.fab', n: 2 }, { type: 'attendre', ms: 300 }, { type: 'touche', touche: 'Escape' }]);
    expect(c.pages![1]!.budget).toEqual({ inp: 150 });
  });

  it.each([
    [{ cdp: 'localhost:9222' }, 'vitesse.cdp : une adresse http(s)'],
    [{ cpu: 0.5 }, 'vitesse.cpu'],
    [{ reseau: '3g' }, 'vitesse.reseau : 4g ou aucun'],
    [{ budget: { fcp: 1 } }, 'vitesse.budget.fcp inconnu'],
    [{ budget: { cls: '0.1' } }, 'vitesse.budget.cls : nombre positif'],
    [{ pages: [{ route: 'map' }] }, 'vitesse.pages[0].route'],
    [{ pages: [{ route: '/', interaction: 'survoler a' }] }, 'vitesse.pages[0].interaction : étape illisible « survoler a »'],
    [{ chrome: 'x' }, 'vitesse.chrome inconnu'],
  ])('refuse %j en nommant la clé', (v, attendu) => {
    expect(() => lire(v)).toThrow(attendu);
  });

  it('la validation de cadence.yaml (cadence config set, porte) lit la clé par le même code', () => {
    const dir = tempDir();
    const f = join(dir, 'cadence.yaml');
    writeFileSync(f, 'vitesse:\n  cdp: http://127.0.0.1:9222\n  budget: { lcp: -1 }\n');
    expect(() => validateConfig(f, dir)).toThrow('vitesse.budget.lcp');
    writeFileSync(f, 'vitesse:\n  cdp: http://127.0.0.1:9222\n  pages: [/]\n');
    expect(() => validateConfig(f, dir)).not.toThrow();
  });

  it('sans pages déclarées, les routes du fichier d\'attendus QA, sans `*` ni paramètre', () => {
    expect(routesDesAttendus('# QA\n## *\n- shows: x\n## /\n## /players\n## `/map`\n## /fixtures/:id   (le premier)\n## Notes\n## /players\n')).toEqual(['/', '/players', '/map']);
  });
});

describe('le calcul des métriques', () => {
  it('LCP : la dernière entrée relevée ; null sans entrée', () => {
    expect(lcpDe([800, 1900.5])).toBe(1900.5);
    expect(lcpDe([])).toBeNull();
  });

  it('CLS : la plus forte fenêtre de session (trou < 1 s, 5 s au plus), décalages après saisie exclus', () => {
    const d = (valeur: number, debut: number, entree = false) => ({ valeur, debut, entree });
    expect(clsDe([])).toBe(0);
    expect(clsDe([d(0.05, 100), d(0.05, 900), d(0.3, 1000, true), d(0.08, 3000)])).toBeCloseTo(0.1);
    // fenêtre plafonnée à 5 s : 11 décalages à 600 ms d'écart, la fenêtre se coupe au bout de 5 s
    expect(clsDe(Array.from({ length: 11 }, (_, i) => d(0.01, i * 600)))).toBeCloseTo(0.09);
  });

  it('INP : la plus longue interaction (durée max par interactionId), au-delà de 50 le 98e centile ; null sans interaction', () => {
    expect(inpDe([])).toBeNull();
    expect(inpDe([{ id: 1, duree: 40 }, { id: 1, duree: 120 }, { id: 2, duree: 90 }])).toBe(120);
    const cent = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, duree: i + 1 }));
    expect(inpDe(cent)).toBe(98);
  });
});

describe('budget et mesure précédente', () => {
  it('dépassement de budget jugé sur la valeur brute, même quand l\'arrondi l\'égale', () => {
    const e = juger({ lcp: 2500.4, inp: 200, cls: 0.1004 }, BUDGET, null, 10);
    expect(e.map((x) => `${x.type}:${x.metrique}`)).toEqual(['budget:lcp', 'budget:cls']);
    expect(valeurLue('cls', 0.1004)).toBe(valeurLue('cls', 0.1));
    expect(valeurDistincte('cls', 0.1004, 0.1)).toBe('0,10040');
    expect(valeurDistincte('lcp', 2500.4, 2500)).toBe('2500,4 ms');
  });

  it('régression : au-delà de la tolérance en % ET du plancher de la métrique', () => {
    const avant = { lcp: 1000, inp: 100, cls: 0 };
    expect(juger({ lcp: 1150, inp: 105, cls: 0.005 }, {}, avant, 10).map((x) => x.metrique)).toEqual(['lcp']);
    expect(juger({ lcp: 1090, inp: 150, cls: 0.02 }, {}, avant, 10).map((x) => x.metrique)).toEqual(['inp', 'cls']);
    expect(juger({ lcp: null, inp: null, cls: null }, BUDGET, avant, 10)).toEqual([]);
  });

  it('la mesure gardée garde la valeur précédente d\'une métrique non mesurée, et repart de zéro si les conditions changent', () => {
    const c = { cpu: 4, reseau: '4g' as const };
    const prec = aGarder(null, c, [{ route: '/', valeurs: { lcp: 1000, inp: 80, cls: 0 } }], '2026-12-01T10:00:00.000Z');
    const suite = aGarder(prec, c, [{ route: '/', valeurs: { lcp: 1200, inp: null, cls: 0.01 } }], '2026-12-02T10:00:00.000Z');
    expect(suite.pages['/']).toEqual({ lcp: 1200, inp: 80, cls: 0.01, date: '2026-12-02T10:00:00.000Z' });
    expect(aGarder(prec, { cpu: 2, reseau: '4g' }, [], 'x').pages).toEqual({});
    expect(aGarder(prec, c, [{ route: '/', valeurs: { lcp: null, inp: null, cls: null } }], 'x').pages['/']).toEqual(prec.pages['/']);
  });

  it('code : 1 dépassement ou régression, 3 passe partielle, 0 sinon', () => {
    expect(codeSortie({ bilan: { budget: 1, regressions: 0, nonMesurees: 1 } })).toBe(1);
    expect(codeSortie({ bilan: { budget: 0, regressions: 1, nonMesurees: 0 } })).toBe(1);
    expect(codeSortie({ bilan: { budget: 0, regressions: 0, nonMesurees: 2 } })).toBe(3);
    expect(codeSortie({ bilan: { budget: 0, regressions: 0, nonMesurees: 0 } })).toBe(0);
  });
});

// ── le faux CDP ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface Appel { method: string; params: Record<string, unknown> }
type Releve = { lcp: number[]; decalages: Array<{ valeur: number; debut: number; entree: boolean }>; evenements: Array<{ id: number; duree: number }> };

/** Une page simulée : ce que rend l'observateur avant puis après l'interaction, et les éléments visibles par sélecteur. */
interface PageSimulee { avant: Releve; apres?: Releve; cibles?: Record<string, number>; navErreur?: string }
/** Ce que la sonde « sans tête » lit dans l'onglet : agent de la page, écran et fenêtre (0 × 0 : pas d'écran). */
interface Navigateur { agent: string; ecran: [number, number]; fenetre: [number, number] }
const A_ECRAN: Navigateur = { agent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36', ecran: [1920, 1080], fenetre: [1280, 800] };

function fauxCdp(page: PageSimulee, navigateur: Navigateur = A_ECRAN): Cdp & { appels: Appel[] } {
  const appels: Appel[] = [];
  let releves = 0;
  return {
    appels,
    async send(method: string, params: Record<string, unknown> = {}) {
      appels.push({ method, params });
      if (method === 'Page.navigate') return page.navErreur ? { errorText: page.navErreur } : { frameId: 'f' };
      if (method !== 'Runtime.evaluate') return {};
      const ex = String(params.expression);
      if (ex.includes('outerWidth')) return { result: { value: navigateur } };
      if (ex.includes('__cadenceVitesse')) return { result: { value: JSON.stringify(releves++ === 0 ? page.avant : page.apres ?? page.avant) } };
      const sel = Object.keys(page.cibles ?? {}).find((s) => ex.includes(JSON.stringify(s)));
      const n = sel ? page.cibles![sel]! : 0;
      return { result: { value: Array.from({ length: n }, (_, i) => ({ x: 10 + i, y: 20 })) } };
    },
    async attendre() { return {}; },
    fermer() {},
  };
}

const OPTIONS = { cpu: 4, reseau: '4g' as const, repos: 0, charge: 1000, etapes: [] };

describe('la mesure d\'une page par CDP (faux CDP)', () => {
  it('ralentit le CPU 4× et le réseau en 4G avant de naviguer, cache coupé, observateur posé avant le document', async () => {
    const cdp = fauxCdp({ avant: { lcp: [1500], decalages: [], evenements: [] } });
    const r = await mesurerPage(cdp, 'http://app/', OPTIONS, pause);
    const ordre = cdp.appels.map((a) => a.method);
    expect(cdp.appels.find((a) => a.method === 'Emulation.setCPUThrottlingRate')!.params).toEqual({ rate: 4 });
    expect(cdp.appels.find((a) => a.method === 'Network.emulateNetworkConditions')!.params).toEqual(RESEAU_4G);
    expect(RESEAU_4G).toMatchObject({ latency: 562.5, downloadThroughput: 188744, uploadThroughput: 86400 });
    expect(cdp.appels.find((a) => a.method === 'Network.setCacheDisabled')!.params).toEqual({ cacheDisabled: true });
    expect(ordre.indexOf('Page.addScriptToEvaluateOnNewDocument')).toBeLessThan(ordre.indexOf('Page.navigate'));
    expect(ordre.indexOf('Network.emulateNetworkConditions')).toBeLessThan(ordre.indexOf('Page.navigate'));
    expect(r).toEqual({ lcp: [1500], decalages: [], evenements: [], manques: [] });
  });

  it('joue l\'interaction par de vrais événements d\'entrée (souris, clavier) et dit un sélecteur sans élément visible', async () => {
    const cdp = fauxCdp({ avant: { lcp: [1], decalages: [], evenements: [] }, cibles: { 'button.fab': 1 } });
    const manques = await jouer(cdp, [{ type: 'cliquer', sel: 'button.fab', n: 2 }, { type: 'touche', touche: 'Escape' }, { type: 'cliquer', sel: '.absent', n: 1 }], pause);
    expect(manques).toEqual(['cliquer button.fab : 1 élément(s) visible(s) sur 2', 'cliquer .absent : 0 élément(s) visible(s) sur 1']);
    const souris = cdp.appels.filter((a) => a.method === 'Input.dispatchMouseEvent').map((a) => a.params.type);
    expect(souris).toEqual(['mousePressed', 'mouseReleased']);
    expect(cdp.appels.filter((a) => a.method === 'Input.dispatchKeyEvent').map((a) => [a.params.type, a.params.key, a.params.windowsVirtualKeyCode])).toEqual([['keyDown', 'Escape', 27], ['keyUp', 'Escape', 27]]);
  });

  it('le LCP est relevé avant l\'interaction, décalages et interactions après', async () => {
    const cdp = fauxCdp({
      avant: { lcp: [1200], decalages: [], evenements: [] },
      apres: { lcp: [1200, 4000], decalages: [{ valeur: 0.2, debut: 5000, entree: false }], evenements: [{ id: 7, duree: 260 }] },
      cibles: { a: 1 },
    });
    const r = await mesurerPage(cdp, 'http://app/', { ...OPTIONS, etapes: [{ type: 'cliquer', sel: 'a', n: 1 }] }, pause);
    expect(r.lcp).toEqual([1200]);
    expect(r.evenements).toEqual([{ id: 7, duree: 260 }]);
  });

  it('une navigation refusée est une erreur de la page, pas une page rapide', async () => {
    const r = await mesurerPage(fauxCdp({ avant: { lcp: [], decalages: [], evenements: [] }, navErreur: 'net::ERR_CONNECTION_REFUSED' }), 'http://app/', OPTIONS, pause);
    expect(r).toEqual({ erreur: 'navigation refusée : net::ERR_CONNECTION_REFUSED' });
  });
});

describe('la session CDP (connecter)', () => {
  it('une fermeture de la WebSocket rejette les commandes et les attentes en cours, puis les suivantes', async () => {
    let ws!: { emettre: (t: string, e: object) => void };
    class Muette {
      ecouteurs: Record<string, Array<(e: object) => void>> = {};
      constructor() { ws = this; queueMicrotask(() => this.emettre('open', {})); }
      addEventListener(t: string, f: (e: object) => void) { (this.ecouteurs[t] ??= []).push(f); }
      emettre(t: string, e: object) { for (const f of this.ecouteurs[t] ?? []) f(e); }
      send() {}
      close() {}
    }
    const cdp = connecter('ws://faux/1', Muette);
    const commande = cdp.send('Page.navigate', { url: 'http://app/' });
    const evenement = cdp.attendre('Page.loadEventFired', 60_000);
    await Promise.resolve();
    await Promise.resolve();
    ws.emettre('close', { code: 1006 });
    await expect(commande).rejects.toThrow('WebSocket ws://faux/1 fermée (code 1006)');
    await expect(evenement).rejects.toThrow('fermée');
    await expect(cdp.send('Runtime.evaluate')).rejects.toThrow('fermée');
  });
});

// ── la commande, contre un faux Chrome ──────────────────────────────────────────────────────────────────────────────────────────

/** Les pannes d'un faux Chrome : `onglets` onglets ouverts avant que /json/* ne réponde plus (Chrome coupé), `coupeSur` la méthode CDP sur laquelle la WebSocket se ferme. */
interface Pannes { onglets?: number; coupeSur?: string; navigateur?: Navigateur }

/** Un faux Chrome : /json/version, /json/new, /json/close, et une WebSocket par onglet qui répond comme `fauxCdp` sur la page simulée de l'URL. */
function fauxChrome(pages: Record<string, PageSimulee>, agent = 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36', pannes: Pannes = {}) {
  const urls: string[] = [];
  let onglets = 0;
  const fetch = async (url: string) => {
    urls.push(url);
    if (url.endsWith('/json/version')) return { ok: true, status: 200, json: async () => ({ Browser: 'Chrome/131.0.6778.86', 'User-Agent': agent }) };
    if (pannes.onglets != null && onglets >= pannes.onglets) throw new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:9222') });
    if (url.includes('/json/new')) { onglets++; return { ok: true, status: 200, json: async () => ({ id: `t${urls.length}`, webSocketDebuggerUrl: `ws://faux/${urls.length}` }) }; }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  class FausseWs {
    private ecouteurs: Record<string, Array<(e: { data?: string; code?: number }) => void>> = {};
    private cdp: ReturnType<typeof fauxCdp> | null = null;
    private fermee = false;
    constructor() { queueMicrotask(() => this.emettre('open', {})); }
    addEventListener(type: string, f: (e: { data?: string; code?: number }) => void) { (this.ecouteurs[type] ??= []).push(f); }
    private emettre(type: string, e: { data?: string; code?: number }) { for (const f of this.ecouteurs[type] ?? []) f(e); }
    send(texte: string) {
      if (this.fermee) throw new Error('WebSocket is not open');
      const { id, method, params } = JSON.parse(texte) as { id: number; method: string; params: Record<string, unknown> };
      // Chrome se ferme : la socket tombe sans répondre à la commande en cours
      if (method === pannes.coupeSur) { this.fermee = true; queueMicrotask(() => this.emettre('close', { code: 1006 })); return; }
      if (method === 'Page.navigate') this.cdp = fauxCdp(pages[String(params.url)] ?? { avant: { lcp: [], decalages: [], evenements: [] }, navErreur: 'net::ERR_NAME_NOT_RESOLVED' });
      const cdp = this.cdp ?? fauxCdp({ avant: { lcp: [], decalages: [], evenements: [] } }, pannes.navigateur);
      void cdp.send(method, params).then((result) => {
        this.emettre('message', { data: JSON.stringify({ id, result }) });
        if (method === 'Page.navigate' && !result.errorText) queueMicrotask(() => this.emettre('message', { data: JSON.stringify({ method: 'Page.loadEventFired', params: {} }) }));
      });
    }
    close() { if (!this.fermee) { this.fermee = true; queueMicrotask(() => this.emettre('close', { code: 1000 })); } }
  }
  return { fetch, WebSocket: FausseWs, urls };
}

function projet(yaml: string, attendus?: string) {
  const dir = tempDir();
  writeFileSync(join(dir, 'cadence.yaml'), yaml);
  if (attendus) { mkdirSync(join(dir, 'docs/qa'), { recursive: true }); writeFileSync(join(dir, 'docs/qa/expectations.md'), attendus); }
  return dir;
}

async function vitesse(cwd: string, chrome: Partial<ReturnType<typeof fauxChrome>>, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { cwd, out: (l) => out.push(l), err: (l) => err.push(l), fetch: chrome.fetch, WebSocket: chrome.WebSocket, lireQa: readQaSettings, now: () => new Date('2026-12-02T15:00:00Z') });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const YAML = 'vitesse:\n  cdp: http://127.0.0.1:9222\n  base: http://app.test\n  repos: 0\n  pages:\n    - /\n    - route: /map\n      budget: { inp: 150 }\n      interaction: "cliquer button.fab"\n';
const RAPIDE: PageSimulee = { avant: { lcp: [900], decalages: [], evenements: [] } };
const CARTE: PageSimulee = { avant: { lcp: [2100], decalages: [], evenements: [] }, apres: { lcp: [2100], decalages: [], evenements: [{ id: 1, duree: 120 }] }, cibles: { 'button.fab': 1 } };

describe('cadence vitesse', () => {
  it('refuse (code 2, message clair) quand aucun Chrome CDP ne répond, sans lancer de navigateur', async () => {
    const injoignable = async () => { throw new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:9222') }); };
    const r = await vitesse(projet(YAML), { fetch: injoignable });
    expect(r.code).toBe(2);
    expect(r.err).toContain('aucun Chrome joignable par CDP à http://127.0.0.1:9222');
    expect(r.err).toContain('ECONNREFUSED');
    expect(r.err).toContain('jamais de repli sur un Chromium sans tête');
    expect(r.out).toBe('');
  });

  it('refuse un Chrome sans tête derrière le point CDP', async () => {
    const r = await vitesse(projet(YAML), fauxChrome({}, 'Mozilla/5.0 HeadlessChrome/131.0.0.0'));
    expect(r.code).toBe(2);
    expect(r.err).toContain('tourne sans tête');
  });

  it('refuse sans clé vitesse:, et --cdp passe par-dessus la clé', async () => {
    expect((await vitesse(projet('plan: {}\n'), fauxChrome({}))).err).toContain('aucune clé vitesse:');
    const chrome = fauxChrome({ 'http://app.test/': RAPIDE, 'http://app.test/map': CARTE });
    expect((await vitesse(projet(YAML), chrome, '--cdp', 'http://autre:9333', '--sans-garder')).code).toBe(0);
    expect(chrome.urls[0]).toBe('http://autre:9333/json/version');
  });

  it('mesure, compare au budget, garde la mesure sous .cadence/ puis voit la régression au passage suivant', async () => {
    const dir = projet(YAML);
    const r1 = await vitesse(dir, fauxChrome({ 'http://app.test/': RAPIDE, 'http://app.test/map': CARTE }));
    expect(r1.code).toBe(0);
    expect(r1.out).toContain('CPU ralenti 4×, réseau 4G lent');
    expect(r1.out).toContain('/  LCP 900 ms (budget 2500 ms) · INP — (aucune interaction déclarée) · CLS 0,000 (budget 0,100)');
    expect(r1.out).toContain('/map  LCP 2100 ms (budget 2500 ms) · INP 120 ms (budget 150 ms)');
    const garde = JSON.parse(readFileSync(join(dir, FICHIER_MESURES), 'utf8'));
    expect(garde.pages['/map']).toMatchObject({ lcp: 2100, inp: 120, cls: 0 });

    const lente: PageSimulee = { ...CARTE, apres: { ...CARTE.apres!, evenements: [{ id: 1, duree: 180 }] } };
    const r2 = await vitesse(dir, fauxChrome({ 'http://app.test/': RAPIDE, 'http://app.test/map': lente }), '--json');
    expect(r2.code).toBe(1);
    const rapport = JSON.parse(r2.out);
    expect(rapport.pages[1].ecarts).toEqual([
      { type: 'budget', metrique: 'inp', valeur: 180, limite: 150 },
      { type: 'regression', metrique: 'inp', valeur: 180, avant: 120 },
    ]);
    expect(formater(rapport)).toContain('✗ INP 180 ms au-dessus du budget (150 ms)');
    expect(formater(rapport)).toContain('✗ INP 180 ms : régression depuis la mesure précédente (120 ms)');
  });

  it('passe partielle (code 3) : page injoignable ou interaction qui ne trouve rien ; --sans-garder n\'écrit rien', async () => {
    const dir = projet(YAML);
    const r = await vitesse(dir, fauxChrome({ 'http://app.test/map': { ...CARTE, cibles: {} } }), '--sans-garder');
    expect(r.code).toBe(3);
    expect(r.out).toContain('? non mesuré : navigation refusée : net::ERR_NAME_NOT_RESOLVED');
    expect(r.out).toContain('? non mesuré : cliquer button.fab : 0 élément(s) visible(s) sur 1');
    expect(existsSync(join(dir, FICHIER_MESURES))).toBe(false);
  });

  it('sans pages déclarées, joue les routes du fichier d\'attendus QA ; --route n\'en garde qu\'une', async () => {
    const dir = projet('vitesse:\n  cdp: http://127.0.0.1:9222\n  base: http://app.test/\n  repos: 0\n', '## *\n## /\n## /joueurs\n## /match/:id\n');
    const chrome = fauxChrome({ 'http://app.test/': RAPIDE, 'http://app.test/joueurs': RAPIDE });
    const r = await vitesse(dir, chrome, '--sans-garder', '--json');
    expect(JSON.parse(r.out).pages.map((p: { url: string }) => p.url)).toEqual(['http://app.test/', 'http://app.test/joueurs']);
    const seule = await vitesse(dir, chrome, '--sans-garder', '--route', '/joueurs', '--json');
    expect(JSON.parse(seule.out).pages).toHaveLength(1);
  });

  it('refuse un Chrome sans tête que son agent ne trahit pas : écran ou fenêtre de 0 × 0 lus dans un onglet', async () => {
    const sansEcran = await vitesse(projet(YAML), fauxChrome({}, undefined, { navigateur: { ...A_ECRAN, ecran: [0, 0] } }));
    expect(sansEcran.code).toBe(2);
    expect(sansEcran.err).toContain('tourne sans tête (écran de 0 × 0)');
    const sansFenetre = await vitesse(projet(YAML), fauxChrome({}, undefined, { navigateur: { ...A_ECRAN, fenetre: [0, 0] } }));
    expect(sansFenetre.err).toContain('tourne sans tête (fenêtre de 0 × 0)');
    const agentDePage = await vitesse(projet(YAML), fauxChrome({}, undefined, { navigateur: { ...A_ECRAN, agent: 'Mozilla/5.0 HeadlessChrome/131.0.0.0' } }));
    expect(agentDePage.err).toContain('tourne sans tête');
    expect(sansEcran.out + sansFenetre.out + agentDePage.out).toBe('');
  });

  it('Chrome qui se coupe après /json/version : mesure impossible, code 2 (pas 1, qui se lirait en dépassement de budget)', async () => {
    for (const onglets of [0, 1]) { // 0 : coupé avant l'onglet de la sonde ; 1 : coupé avant l'onglet de la première page
      const dir = projet(YAML);
      const r = await vitesse(dir, fauxChrome({ 'http://app.test/': RAPIDE, 'http://app.test/map': CARTE }, undefined, { onglets }));
      expect(r.code).toBe(2);
      expect(r.err).toContain('ECONNREFUSED');
      expect(r.err).toMatch(onglets ? /mesure impossible : http:\/\/app\.test\/ : / : /aucune mesure/);
      expect(r.out).toBe('');
      expect(existsSync(join(dir, FICHIER_MESURES))).toBe(false);
    }
  });

  it('WebSocket fermée pendant la mesure (Chrome fermé) : les commandes en attente échouent, code 2', async () => {
    const r = await vitesse(projet(YAML), fauxChrome({ 'http://app.test/': RAPIDE }, undefined, { coupeSur: 'Page.navigate' }));
    expect(r.code).toBe(2);
    expect(r.err).toContain('mesure impossible : http://app.test/ : ');
    expect(r.err).toContain('fermée');
  });

  it('qa.expectations est lu comme src/config/qa-keys.ts le lit : rogné, et vide vaut absent', async () => {
    const base = 'vitesse:\n  cdp: http://127.0.0.1:9222\n  base: http://app.test\n  repos: 0\n';
    const chrome = fauxChrome({ 'http://app.test/': RAPIDE, 'http://app.test/autre': RAPIDE, 'http://app.test/joueurs': RAPIDE });
    const rogne = projet(`${base}qa:\n  expectations: "  docs/autres.md  "\n`);
    mkdirSync(join(rogne, 'docs'), { recursive: true });
    writeFileSync(join(rogne, 'docs/autres.md'), '## /autre\n');
    const r1 = await vitesse(rogne, chrome, '--sans-garder', '--json');
    expect(r1.err).toBe('');
    expect(JSON.parse(r1.out).pages.map((p: { route: string }) => p.route)).toEqual(['/autre']);
    const vide = projet(`${base}qa:\n  expectations: "  "\n`, '## /joueurs\n');
    const r2 = await vitesse(vide, chrome, '--sans-garder', '--json');
    expect(r2.err).toBe('');
    expect(JSON.parse(r2.out).pages.map((p: { route: string }) => p.route)).toEqual(['/joueurs']);
  });

  it('figure dans l\'aide de cadence', async () => {
    const out: string[] = [];
    await run(['help'], { cwd: tempDir(), env: {}, out: (l) => out.push(l), err: () => {}, now: () => new Date() });
    expect(out.join('\n')).toMatch(/cadence vitesse .*jamais de repli headless/);
  });
});
