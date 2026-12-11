// L1086 : la sortie « carte au clic » d'aether-b68 restait « incertain » des deux côtés quand la carte MapLibre ne se dessinait pas dans le Chromium que
// le juge lançait lui-même. Le juge reçoit la recette d'écran des bras (v2/scripts/ecran.mjs) à côté de chaque copie, la règle d'une carte non dessinée,
// et la recette sait se joindre au Chrome de la machine par CDP (--cdp, CADENCE_CDP) avant de lancer Chromium en SwiftShader.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { RECETTE } from '../src/bench/ecran.js';
import { juger } from '../src/bench/juges.js';
import type { Executeur } from '../src/session/claude.js';
import { ARGS_WEBGL, cheminsPlaywright, lancerWebgl, lireOptions, main } from '../scripts/ecran.mjs';
import { dossierTemp } from './temp.js';
import { tempDir } from '../../test/helpers.js';

// Correctif de publication 3.2.0 : Chromium lancé par la recette (profil, artefacts) écrit dans un tempDir() de ce fichier,
// supprimé à sa fin, jamais dans la racine temporaire de la suite (la garde de test/global-setup.ts les comptait comme restes).
const TMP_AVANT = Object.fromEntries((['TMPDIR', 'TEMP', 'TMP'] as const).map((n) => [n, process.env[n]]));
{ const d = tempDir(); for (const n of Object.keys(TMP_AVANT)) process.env[n] = d; }
afterAll(() => { for (const [n, v] of Object.entries(TMP_AVANT)) { if (v === undefined) delete process.env[n]; else process.env[n] = v; } });

const meca = { suite_ok: true, caches_passes: 1, caches_total: 1, mutations_tuees: 1, mutations_total: 1, attendu: 'oui', mutations: [] };
const aveugle = { X: { bloquants: 0, majeurs: 0, mineurs: 0 }, Y: { bloquants: 0, majeurs: 0, mineurs: 0 }, prefere: 'egal', ui: 'egal', raisons: 'r' };
const sortie = [{ k: 1, sortie: 'clic sur un centre de pression : la fiche s\'ouvre' }];

function decor(visible: boolean): { b: Banc; clones: Record<string, string>; dirEval: string } {
  const r = dossierTemp('juge-ecran-');
  const dir = join(r, 'bancs', '1-t'); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'demande.md'), 'd');
  const secrets = join(r, 'secrets', '1-t'); mkdirSync(secrets, { recursive: true }); writeFileSync(join(secrets, 'mesure.md'), '# m\n## Écran\nnpx ng serve --proxy-config p.mjs\n');
  const A = join(r, 'runs', 'A'); mkdirSync(A, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: A });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'base'], { cwd: A });
  const cand = join(r, 'runs', 'cand'); execFileSync('git', ['clone', '-q', A, cand]);
  const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: A, encoding: 'utf8' }).trim();
  return { b: { id: '1-t', dir, secrets, projet: 't', source: '/s', base, install: 'true', tests: 'true', visible, taille: 'retouche', frais: false, reponses: false,
    ecran: { commande: 'npm start', url: 'http://127.0.0.1:{{PORT}}/' } }, clones: { A, cand }, dirEval: join(r, 'runs', 'eval') };
}
/** Faux claude : relève le brief et ce qui est posé à côté des copies au moment où il est lancé, puis écrit le JSON attendu. */
function fauxJuge(rendus: object[], vus: { p: string; cwd: string; recettes: string[]; json: string[] }[]): Executeur {
  let i = 0;
  return (args, o) => {
    const p = args[args.indexOf('-p') + 1], cwd = String(o.cwd);
    const recettes = ['X', 'Y'].filter((k) => existsSync(join(cwd, `${k}.captures`, 'ecran.mjs')) && readFileSync(join(cwd, `${k}.captures`, 'ecran.mjs'), 'utf8') === readFileSync(RECETTE, 'utf8'));
    vus.push({ p, cwd, recettes, json: ['X', 'Y'].filter((k) => existsSync(join(cwd, `${k}.captures`, 'ecran.json'))) });
    writeFileSync(/dans (\S+\.json)/.exec(p)![1], JSON.stringify(rendus[i++] ?? {}));
    return { stdout: JSON.stringify({ session_id: `j${i}`, total_cost_usd: 0, modelUsage: {} }), code: 0 };
  };
}
const sorties = (v: string) => ({ ...meca, sorties: [{ i: 1, verdict: v, preuve: 'p' }] });

describe('L1086 — le juge dessine la carte avec la recette des bras', () => {
  it('séquence à sorties : recette intacte à côté de X et de Y dans chaque passe, sans ecran.json (la commande vient de la section Écran de mesure.md)', () => {
    const { b, clones, dirEval } = decor(true), vus: Parameters<typeof fauxJuge>[1] = [];
    const j = juger(b, clones, dirEval, 'opus', fauxJuge([{ X: sorties('oui'), Y: sorties('incertain'), remplaces: [] }, { verdicts: ['oui'] }, aveugle, aveugle], vus), () => 0.2, '', sortie);
    expect(j).not.toBeNull();
    const juges = vus.filter((v) => !v.cwd.endsWith('preuves')); // la relecture des preuves, sans outil, n'a pas de copie
    expect(juges.map((v) => v.cwd)).toEqual(['meca', 'ordre-1', 'ordre-2'].map((x) => join(dirEval, x)));
    for (const v of juges) { expect(v.recettes).toEqual(['X', 'Y']); expect(v.json).toEqual([]); } // la clé ecran: des bras n'est jamais donnée au juge
    const p = juges[0].p;
    expect(p).toContain(`node ${dirEval}/meca/X.captures/ecran.mjs --commande "<la commande de la section Écran`);
    expect(p).toContain(`--sortie ${dirEval}/meca/captures-sorties-X`);
    expect(p).toContain(`${dirEval}/meca/Y.captures/ecran.mjs et captures-sorties-Y`);
    for (const t of ['--use-angle=swiftshader --enable-unsafe-swiftshader', 'jamais `--disable-gpu`', 'CADENCE_CDP', '« incertain »', 'Jamais « non » sur une carte que le navigateur n\'a pas dessinée'])
      expect(p).toContain(t);
    expect(p.indexOf('X.captures/ecran.mjs')).toBeLessThan(p.indexOf('La preuve est une capture')); // la recette avant la preuve, comme la section Écran
    expect(p).not.toContain('{{');
    expect(p).not.toMatch(/captures-X\b/); // jamais les dossiers du juge aveugle
    const a = juges[1].p;
    expect(a).toContain(`--sortie ${dirEval}/ordre-1/captures-X`);
    expect(a).not.toContain('captures-sorties');
    expect(a).not.toContain('{{');
  });

  it('copies effacées à la fin, recette et captures du juge gardées ; un second jugement repart d\'une passe vide', () => {
    const { b, clones, dirEval } = decor(true);
    const rendus = () => [{ X: meca, Y: meca, remplaces: [] }, aveugle, aveugle];
    juger(b, clones, dirEval, 'opus', fauxJuge(rendus(), []), () => 0.2);
    expect(readdirSync(join(dirEval, 'meca')).filter((f) => f === 'X' || f === 'Y')).toEqual([]);
    writeFileSync(join(dirEval, 'meca', 'X.captures', 'ecran.json'), '{"commande":"npm start","url":"http://prod/"}'); // reste d'un passage d'avant
    const vus: Parameters<typeof fauxJuge>[1] = [];
    juger(b, clones, dirEval, 'opus', fauxJuge(rendus(), vus), () => 0.2);
    expect(vus[0].json).toEqual([]);
    expect(vus[0].recettes).toEqual(['X', 'Y']);
  });

  it('ni écran ni sortie : aucune recette posée, rien dans le brief', () => {
    const { b, clones, dirEval } = decor(false), vus: Parameters<typeof fauxJuge>[1] = [];
    juger(b, clones, dirEval, 'opus', fauxJuge([{ X: meca, Y: meca, remplaces: [] }, aveugle, aveugle], vus), () => 0.2);
    for (const v of vus) { expect(v.recettes).toEqual([]); expect(v.p).not.toContain('ecran.mjs'); }
  });

  it('écran sans sortie déclarée : le juge aveugle reçoit la recette, le juge mécanique pas de consigne de sortie', () => {
    const { b, clones, dirEval } = decor(true), vus: Parameters<typeof fauxJuge>[1] = [];
    juger(b, clones, dirEval, 'opus', fauxJuge([{ X: meca, Y: meca, remplaces: [] }, aveugle, aveugle], vus), () => 0.2);
    expect(vus[0].p).not.toContain('ecran.mjs');
    expect(vus[1].p).toContain(`node ${dirEval}/ordre-1/X.captures/ecran.mjs`);
    expect(vus[2].p).toContain(`${dirEval}/ordre-2/Y.captures/ecran.mjs et captures-Y`);
  });

  it('la consigne de chaque passe ne nomme que ses copies ; le juge mécanique et le juge aveugle lisent la même recette, à leurs dossiers de captures près', () => {
    const { b, clones, dirEval } = decor(true), vus: Parameters<typeof fauxJuge>[1] = [];
    juger(b, clones, dirEval, 'opus', fauxJuge([{ X: sorties('oui'), Y: sorties('oui'), remplaces: [] }, { verdicts: ['oui', 'oui'] }, aveugle, aveugle], vus), () => 0.2, '', sortie);
    const [m, , o1, o2] = vus.map((v) => v.p);
    expect(o2).toContain(`cd ${dirEval}/ordre-2/X`);
    expect(o2).not.toMatch(/ordre-1|\/meca\//);
    const recette = (t: string, passe: string, cap: string) => t.slice(t.indexOf('Pour regarder l\'écran'), t.indexOf('de sa capture.') + 14).replaceAll(`${dirEval}/${passe}`, 'P').replaceAll(`${cap}-`, 'C-');
    expect(recette(m, 'meca', 'captures-sorties')).toBe(recette(o1, 'ordre-1', 'captures'));
    expect(recette(o1, 'ordre-1', 'captures').length).toBeGreaterThan(500);
  });
});

// Playwright factice : un Chrome joignable par CDP (ou non), avec ou sans WebGL, et le Chromium lancé qui ne rend WebGL qu'avec ARGS_WEBGL.
function factice(cdp: 'webgl' | 'sans-webgl' | 'injoignable' | 'absent') {
  const d = join(dossierTemp('ecran-cdp-'), 'playwright'); mkdirSync(d);
  writeFileSync(join(d, 'package.json'), '{ "name": "playwright", "main": "index.cjs" }');
  writeFileSync(join(d, 'index.cjs'), `exports.journal = [];
const nav = (gl, nom) => ({ close: async () => { exports.journal.push('close ' + nom); }, newPage: async () => ({ close: async () => {}, evaluate: async () => gl }) });
exports.chromium = { launch: async (o) => { exports.journal.push('launch'); return nav(o.args.includes('--use-angle=swiftshader') ? 'SwiftShader' : null, 'lancé'); },
  ${cdp === 'absent' ? '' : `connectOverCDP: async (url) => { exports.journal.push('cdp ' + url); ${cdp === 'injoignable' ? "throw new Error('connect ECONNREFUSED 127.0.0.1:9222\\nsuite');" : `return nav(${cdp === 'webgl' ? "'ANGLE (NVIDIA)'" : 'null'}, 'cdp');`} },`} };`);
  return { d, journal: (createRequire(join(d, 'package.json'))(d) as { journal: string[] }).journal };
}

describe('L1086 — recette : Chrome de la machine par CDP, puis Chromium SwiftShader', () => {
  const url = 'http://127.0.0.1:9222';
  it('Chrome joint avec WebGL : gardé, nommé, aucun Chromium lancé', async () => {
    const { d, journal } = factice('webgl');
    expect(await lancerWebgl([d], ARGS_WEBGL, url)).toMatchObject({ chemin: `Chrome par CDP ${url}`, renderer: 'ANGLE (NVIDIA)', cdp: true });
    expect(journal).toEqual([`cdp ${url}`]);
  });
  it('Chrome injoignable (réseau tombé, Chrome fermé) : Chromium SwiftShader, et l\'échec CDP dit tel quel', async () => {
    const { d, journal } = factice('injoignable');
    const r = await lancerWebgl([d], ARGS_WEBGL, url);
    expect(r).toMatchObject({ chemin: d, renderer: 'SwiftShader', essais: [`Chrome par CDP ${url} : injoignable (connect ECONNREFUSED 127.0.0.1:9222)`] });
    expect(r).not.toHaveProperty('cdp');
    expect(journal).toEqual([`cdp ${url}`, 'launch']);
  });
  it('Chrome joint mais sans WebGL : déconnecté, pas gardé ; Chromium SwiftShader à la place', async () => {
    const { d, journal } = factice('sans-webgl');
    expect(await lancerWebgl([d], ARGS_WEBGL, url)).toMatchObject({ chemin: d, essais: [`Chrome par CDP ${url} : joint, mais sans WebGL`] });
    expect(journal).toEqual([`cdp ${url}`, 'close cdp', 'launch']);
  });
  it('aucun des deux : code 3 dont les essais nomment le CDP et le Chromium', async () => {
    const { d } = factice('injoignable');
    expect(await lancerWebgl([d], [], url)).toEqual({ essais: [`Chrome par CDP ${url} : injoignable (connect ECONNREFUSED 127.0.0.1:9222)`, `${d} : Chromium lancé, mais sans WebGL`] });
    const sans = factice('absent');
    expect((await lancerWebgl([sans.d], ARGS_WEBGL, url)).essais).toEqual([`Chrome par CDP ${url} : aucun paquet Playwright pour s'y connecter`]);
  });
  it('sans --cdp : jamais de connexion CDP (comportement de L993)', async () => {
    const { d, journal } = factice('webgl');
    expect(await lancerWebgl([d])).toMatchObject({ chemin: d, renderer: 'SwiftShader' });
    expect(journal).toEqual(['launch']);
  });
  it('--cdp est une option de la recette', () => {
    expect(lireOptions(['--url', 'http://x/', '--cdp', url]).cdp).toBe(url);
    expect(lireOptions(['--url', 'http://x/']).cdp).toBeUndefined();
  });
});

// Navigateur réel : un Chromium ouvert avec un port de débogage, comme le Chrome de mini-blue, partagé par deux juges en même temps.
const npx = join(process.env.HOME ?? '/', '.npm', '_npx');
const ps = (() => { try { return execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).split('\n'); } catch { return []; } })();
const chemins = cheminsPlaywright(process.cwd(), process.env, ps, existsSync(npx) ? readdirSync(npx).map((x) => join(npx, x, 'node_modules', 'playwright')) : []).filter((c) => existsSync(c));
const portLibre = () => new Promise<number>((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); }); });
type Nav = { close: () => Promise<void> };
const chrome = await (async () => {
  for (const c of chemins) {
    try { const port = await portLibre(), pw = createRequire(join(c, 'package.json'))(c);
      const nav: Nav = await pw.chromium.launch({ headless: true, args: [...ARGS_WEBGL, `--remote-debugging-port=${port}`] }); return { nav, url: `http://127.0.0.1:${port}` };
    } catch { /* paquet suivant */ }
  }
  return null;
})();
const FIX = join(import.meta.dirname, 'fixtures', 'ecran');

describe.skipIf(!chrome)('L1086 — la recette jointe à un Chrome ouvert (navigateur réel)', () => {
  it('deux juges en même temps sur le même Chrome : chacun sa capture du globe dessiné, et le Chrome reste ouvert après eux', async () => {
    const jouer = async () => {
      const sortieD = dossierTemp('ecran-cdp-sortie-'), lignes: string[] = [];
      const code = await main(['--commande', `node ${join(FIX, 'serveur.mjs')} {{PORT}}`, '--url', 'http://127.0.0.1:{{PORT}}/', '--chemin', '/globe.html', '--largeurs', '800',
        '--pause', '200', '--sortie', sortieD, '--cdp', chrome!.url], { env: { ...process.env, CADENCE_PORT: '' }, out: (l: string) => lignes.push(l), chemins, ici: dossierTemp('ecran-ici-') });
      return { code, texte: lignes.join('\n') };
    };
    try {
      const [a, b] = await Promise.all([jouer(), jouer()]);
      for (const r of [a, b]) {
        expect(r.code, r.texte).toBe(0);
        expect(r.texte).toContain(`ecran : Chrome par CDP ${chrome!.url}, WebGL`);
        expect(r.texte).toMatch(/ecran-800\.png · canvas 800×900 dessiné/);
      }
      expect(await fetch(`${chrome!.url}/json/version`).then((x) => x.ok, () => false)).toBe(true); // déconnecté, pas fermé
    } finally { await chrome!.nav.close(); }
  }, 120_000);

  it('Chrome fermé entre-temps : la recette le dit et dessine avec Chromium SwiftShader', async () => {
    const port = await portLibre(), lignes: string[] = [];
    const code = await main(['--commande', `node ${join(FIX, 'serveur.mjs')} {{PORT}}`, '--url', 'http://127.0.0.1:{{PORT}}/', '--chemin', '/globe.html', '--largeurs', '800',
      '--pause', '200', '--sortie', dossierTemp('ecran-cdp-sortie-'), '--cdp', `http://127.0.0.1:${port}`], { env: { ...process.env, CADENCE_PORT: '' }, out: (l: string) => lignes.push(l), chemins, ici: dossierTemp('ecran-ici-') });
    const t = lignes.join('\n');
    expect(code, t).toBe(0);
    expect(t).toMatch(new RegExp(`Chromium sans tête de .*, WebGL .*\\(avant : Chrome par CDP http://127\\.0\\.0\\.1:${port} : injoignable`));
    expect(t).toMatch(/canvas 800×900 dessiné/);
  }, 120_000);
});
