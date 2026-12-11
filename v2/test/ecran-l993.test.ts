// L993 : recette d'écran des bras (v2/scripts/ecran.mjs) et temps « app + Playwright » par étape (tempsEcran).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it, onTestFailed } from 'vitest';
import { BancInvalide, chargerBanc, type Banc } from '../src/bench/banc.js';
import { lancerBras, type Executeur } from '../src/bench/bras.js';
import { lireEcran, paragrapheEcran, poserRecette, RECETTE, tempsEcran, type Ecran } from '../src/bench/ecran.js';
import { ARGS_WEBGL, cheminsPlaywright, lancerWebgl, lireOptions, main } from '../scripts/ecran.mjs';
import { dossierTemp } from './temp.js';

const FIX = join(import.meta.dirname, 'fixtures', 'ecran');
const ECRAN: Ecran = { commande: `node ${join(FIX, 'serveur.mjs')} {{PORT}}`, url: 'http://127.0.0.1:{{PORT}}/' };
const ko = (m: string): never => { throw new Error(m); };

describe('L993 — clé ecran: (banc.yaml, sequence.yaml)', () => {
  it('absente : rien ; complète : commande, url et dossier gardés', () => {
    expect(lireEcran(undefined, ko)).toBeUndefined();
    expect(lireEcran({ commande: 'npx ng serve --port {{PORT}}', url: 'http://127.0.0.1:{{PORT}}/', dossier: 'frontend' }, ko))
      .toEqual({ commande: 'npx ng serve --port {{PORT}}', url: 'http://127.0.0.1:{{PORT}}/', dossier: 'frontend' });
    expect(lireEcran({ commande: 'x', url: 'https://a.b/' }, ko)).toEqual({ commande: 'x', url: 'https://a.b/' });
  });
  it.each([
    ['une liste', ['x'], /doit être \{ commande, url, dossier \}/],
    ['nulle', null, /doit être \{ commande, url, dossier \}/],
    ['clé inconnue', { commande: 'x', url: 'http://a/', port: 3 }, /ecran\.port » inconnue/],
    ['sans commande', { url: 'http://a/' }, /ecran\.commande » manquante/],
    ['commande vide', { commande: '  ', url: 'http://a/' }, /ecran\.commande » manquante/],
    ['url sans http', { commande: 'x', url: '127.0.0.1:4200' }, /ecran\.url » doit être une url/],
    ['dossier absolu', { commande: 'x', url: 'http://a/', dossier: '/tmp' }, /ecran\.dossier » doit être un dossier du dépôt/],
    ['dossier qui remonte', { commande: 'x', url: 'http://a/', dossier: 'a/../..' }, /ecran\.dossier » doit être un dossier du dépôt/],
  ])('mal formée (%s) : refusée', (_n, v, m) => { expect(() => lireEcran(v, ko)).toThrow(m); });

  it('chargerBanc : la clé lue, ou le banc refusé en la nommant', () => {
    const r = dossierTemp('ecran-banc-'), dir = join(r, 'bancs', '1-t'); mkdirSync(dir, { recursive: true });
    const yaml = (e: string) => writeFileSync(join(dir, 'banc.yaml'), `projet: p\nsource: /s\nbase: main\ninstall: "true"\ntests: "true"\ntaille: fonction\nvisible: true\n${e}`);
    yaml('ecran: { commande: "npm start -- --port {{PORT}}", url: "http://127.0.0.1:{{PORT}}/" }\n');
    expect(chargerBanc(r, '1-t').ecran).toEqual({ commande: 'npm start -- --port {{PORT}}', url: 'http://127.0.0.1:{{PORT}}/' });
    yaml('');
    expect(chargerBanc(r, '1-t')).not.toHaveProperty('ecran');
    yaml('ecran: { commande: "npm start", url: "localhost" }\n');
    expect(() => chargerBanc(r, '1-t')).toThrow(BancInvalide);
    expect(() => chargerBanc(r, '1-t')).toThrow(/banc 1-t : « ecran\.url »/);
  });
});

describe('L993 — la recette donnée aux deux bras de la même façon', () => {
  const brief = (r: string, nom: string) => { const f = join(r, `brief-${nom}.md`); writeFileSync(f, `BRAS ${nom}\n{{DEMANDE}}\nDépôt : {{CLONE}}`); return f; };
  const banc = (r: string, visible: boolean, ecran?: Ecran): Banc => ({ id: '1-t', dir: join(r, 'bancs', '1-t'), secrets: join(r, 'secrets'), projet: 't', source: '/s', base: 'abc',
    install: 'true', tests: 'true', visible, taille: 'fonction', frais: false, reponses: false, demande_texte: 'Montre le globe.', ...(ecran ? { ecran } : {}) });
  const jouer = (b: Banc, r: string, bras: string, briefDe = bras) => {
    const clone = join(r, 'runs', 'x', bras); mkdirSync(clone, { recursive: true });
    let prompt = '';
    const exec: Executeur = (args) => { prompt = args[args.indexOf('-p') + 1]; return { stdout: JSON.stringify({ session_id: 's', total_cost_usd: 0, modelUsage: {} }), code: 0 }; };
    const m = lancerBras(b, { nom: bras, modele: 'opus', brief: brief(r, briefDe) }, clone, exec);
    return { clone, prompt, m };
  };
  const paragraphe = (p: string) => p.slice(p.indexOf('Écran (recette du banc'));

  it('étape visible : même paragraphe pour A et pour le candidat (au chemin du clone près), recette et app copiées à côté de chaque clone', () => {
    const r = dossierTemp('ecran-bras-'), b = banc(r, true, { ...ECRAN, dossier: 'frontend' });
    const a = jouer(b, r, 'A'), c = jouer(b, r, 'C');
    expect(a.prompt).toContain('Écran (recette du banc');
    expect(paragraphe(a.prompt).replaceAll(a.clone, '<clone>')).toBe(paragraphe(c.prompt).replaceAll(c.clone, '<clone>'));
    expect(a.prompt).toContain(`node ${a.clone}.captures/ecran.mjs`);
    expect(a.prompt).toContain(`\`${ECRAN.commande}\` dans frontend/`);
    expect(a.prompt).toContain('WebGL logiciel (SwiftShader)');
    expect(a.prompt).not.toContain('{{CLONE}}');
    for (const x of [a, c]) {
      expect(readFileSync(`${x.clone}.captures/ecran.mjs`, 'utf8')).toBe(readFileSync(RECETTE, 'utf8'));
      expect(JSON.parse(readFileSync(`${x.clone}.captures/ecran.json`, 'utf8'))).toEqual({ ...ECRAN, dossier: 'frontend' });
    }
  });

  it('même brief des deux côtés : même empreinte avec la recette (L992), et la recette change l\'empreinte', () => {
    const r = dossierTemp('ecran-emp-');
    const avec = [jouer(banc(r, true, ECRAN), r, 'A', 'X'), jouer(banc(r, true, ECRAN), r, 'C', 'X')];
    expect(avec[0].m.empreinte_bras).toBe(avec[1].m.empreinte_bras);
    expect(jouer(banc(r, false), r, 'D', 'X').m.empreinte_bras).not.toBe(avec[0].m.empreinte_bras);
  });

  it('étape non visible : ni paragraphe ni recette', () => {
    const r = dossierTemp('ecran-nv-'), a = jouer(banc(r, false, ECRAN), r, 'A');
    expect(a.prompt).not.toContain('Écran (recette du banc');
    expect(existsSync(`${a.clone}.captures/ecran.mjs`)).toBe(false);
  });

  it('visible sans clé ecran: : la recette dit de lui donner la commande et l\'url, et aucun ecran.json ne reste d\'une étape d\'avant', () => {
    const r = dossierTemp('ecran-sans-'), clone = join(r, 'c1');
    poserRecette(clone, ECRAN);
    expect(existsSync(`${clone}.captures/ecran.json`)).toBe(true);
    poserRecette(clone, undefined);
    expect(existsSync(`${clone}.captures/ecran.json`)).toBe(false);
    expect(paragrapheEcran()).toContain('--commande "<commande qui sert l\'app, {{PORT}} pour le port>" --url http://127.0.0.1:{{PORT}}/');
    expect(paragrapheEcran(ECRAN)).not.toContain('--commande "<');
  });
});

describe('L993 — temps « app + Playwright » d\'une étape (tool_use → tool_result)', () => {
  const t = (s: number) => new Date(Date.UTC(2026, 11, 1, 23, 0, s)).toISOString();
  let n = 0;
  const appel = (name: string, input: object, debut: number, fin: number) => { const id = `t${++n}`;
    return [JSON.stringify({ type: 'assistant', timestamp: t(debut), message: { content: [{ type: 'tool_use', id, name, input }] } }),
      JSON.stringify({ type: 'user', timestamp: t(fin), message: { content: [{ type: 'tool_result', tool_use_id: id }] } })]; };

  it('compte la sonde Playwright, l\'app servie, le navigateur MCP et la recette ; pas les tests ni le build', () => {
    expect(tempsEcran([...appel('Bash', { command: 'cd frontend && npx vitest run' }, 0, 30), ...appel('Bash', { command: 'npx ng build' }, 30, 90)])).toBe(0);
    expect(tempsEcran([...appel('Bash', { command: 'cd frontend && node -e "require(\'playwright\')"' }, 0, 79)])).toBe(79);
    expect(tempsEcran([...appel('Bash', { command: 'cd frontend && npx ng serve --port 4300 &' }, 0, 2), ...appel('Bash', { command: 'sleep 20; curl -s localhost:4300' }, 2, 22)])).toBe(22);
    expect(tempsEcran(appel('mcp__plugin_playwright_playwright__browser_take_screenshot', {}, 0, 5))).toBe(5);
    expect(tempsEcran(appel('Bash', { command: 'node /r/c1.captures/ecran.mjs --chemin /forecast' }, 0, 41))).toBe(41);
  });

  it('une sonde au nom quelconque compte quand la session l\'a écrite pour Playwright (Write ou heredoc), pas un script sans rapport', () => {
    const ecrite = appel('Write', { file_path: '/r/c1/frontend/probe.cjs', content: 'const { chromium } = require("playwright");' }, 0, 1);
    expect(tempsEcran([...ecrite, ...appel('Bash', { command: 'cd frontend && node probe.cjs' }, 1, 80)])).toBe(79);
    const heredoc = appel('Bash', { command: "cat > frontend/look2.mjs <<'EOF'\nimport { chromium } from 'playwright';\nEOF" }, 0, 1);
    expect(tempsEcran([...heredoc, ...appel('Bash', { command: 'node frontend/look2.mjs' }, 1, 61)])).toBe(61);
    const autre = appel('Write', { file_path: '/r/c1/scripts/migre.mjs', content: 'console.log(1)' }, 0, 1);
    expect(tempsEcran([...autre, ...appel('Bash', { command: 'node scripts/migre.mjs' }, 1, 61)])).toBe(0);
  });

  it('deux appels en parallèle comptent une fois ; un appel sans résultat ne compte pas ; une ligne illisible est sautée', () => {
    const a = appel('Bash', { command: 'node look.mjs --playwright' }, 0, 60), b = appel('mcp__playwright__browser_navigate', {}, 30, 90);
    expect(tempsEcran([a[0], b[0], a[1], b[1]])).toBe(90);
    expect(tempsEcran([appel('Bash', { command: 'npx ng serve' }, 0, 50)[0], 'pas du json'])).toBe(0);
    expect(tempsEcran([...appel('Bash', { command: 'npx ng serve' }, 0, 10), ...appel('Bash', { command: 'npx ng serve' }, 20, 25)])).toBe(15);
  });

  // Revue L993 : la doc (docs/v2/banc.md) dit tests, builds et commits exclus ; ils l'étaient seulement quand ils ne citaient rien de l'écran.
  it('tests, builds et git exclus même quand ils citent Playwright, localhost ou une sonde (L993/t1)', () => {
    const sonde = appel('Write', { file_path: '/r/c1/frontend/probe.cjs', content: 'require("playwright")' }, 0, 0);
    const exclus = [
      'npx playwright test', 'cd frontend && npx vitest run src/app/globe.e2e.ts --reporter=verbose 2>&1 | tail -40', 'CI=1 npm test -- --grep webgl',
      'npx ng test --browsers=ChromeHeadless', 'cd frontend && npm run build', 'API=http://localhost:3000 npx ng build', 'npx tsc --noEmit',
      'git add frontend/probe.cjs && git commit -m "sonde playwright"', `git commit -m "$(cat <<'EOF'\nfix: globe WebGL sous chromium headless\nEOF\n)"`,
      'git diff -- frontend/probe.cjs', './mvnw -q verify -Dplaywright', 'timeout 300 npx vitest run probe.cjs',
    ];
    for (const command of exclus) expect(tempsEcran([...sonde, ...appel('Bash', { command }, 1, 61)]), command).toBe(0);
    const spec = appel('Write', { file_path: '/r/c1/frontend/e2e/globe.spec.ts', content: 'import { test } from "@playwright/test";' }, 0, 0);
    expect(tempsEcran([...spec, ...appel('Bash', { command: 'node --test frontend/e2e/globe.spec.ts' }, 1, 61)])).toBe(0);
    const edit = appel('Edit', { file_path: '/r/c1/frontend/src/globe.ts', new_string: 'canvas.getContext("webgl2")' }, 0, 0);
    expect(tempsEcran([...edit, ...appel('Bash', { command: 'npx eslint frontend/src/globe.ts' }, 1, 61)])).toBe(0);
    expect(tempsEcran([...sonde, ...appel('Bash', { command: 'cd frontend && npm run build && node probe.cjs' }, 1, 61)])).toBe(60);
  });
});

describe('L993 — options de la recette', () => {
  it('ecran.json donne commande et url ; la ligne de commande les remplace ; défauts 1440 et 390 px', () => {
    expect(lireOptions(['--chemin', '/forecast'], ECRAN)).toMatchObject({ ...ECRAN, chemin: '/forecast', largeurs: [1440, 390], pause: 2000 });
    expect(lireOptions(['--url', 'http://x/', '--largeurs', '800', '--pause', '0'], ECRAN)).toMatchObject({ url: 'http://x/', largeurs: [800], pause: 0 });
  });
  it.each([
    [['--port', '3'], /option inconnue : --port/], [['chemin', '/x'], /option inconnue : chemin/], [['--chemin'], /--chemin sans valeur/],
    [['--largeurs', '1440,abc'], /--largeurs/], [['--largeurs', '100'], /--largeurs/],
  ])('%j refusé', (argv, m) => { expect(() => lireOptions(argv as string[], ECRAN)).toThrow(m); });
  it('sans url ni clé ecran: : refus qui dit quoi donner', () => { expect(() => lireOptions([], {})).toThrow(/aucune url : --url/); });

  it('Playwright cherché dans le dépôt et ses sous-projets avant le serveur MCP et le cache npx', () => {
    const d = dossierTemp('ecran-pw-'); mkdirSync(join(d, 'frontend')); mkdirSync(join(d, 'node_modules')); mkdirSync(join(d, '.git'));
    const c = cheminsPlaywright(d, { CADENCE_PLAYWRIGHT: '/pw' }, ['node /m/node_modules/.bin/playwright-mcp', 'node /m/node_modules/.bin/playwright-mcp'], ['/npx/playwright']);
    expect(c.slice(0, 2)).toEqual(['/pw', join(d, 'node_modules', 'playwright')]);
    expect(c).toContain(join(d, 'frontend', 'node_modules', 'playwright'));
    expect(c).toContain(join(d, 'frontend', 'node_modules', 'playwright-core'));
    expect(c.some((x) => x.includes('/.git/') || x.includes('node_modules/node_modules'))).toBe(false);
    expect(c.slice(-2)).toEqual(['/m/node_modules/playwright', '/npx/playwright']);
  });
});

// Revue L993 : vider ARGS_WEBGL laissait les tests verts (le Chromium sans tête de la machine de test rend WebGL sans drapeau). Un Playwright factice
// ne rend WebGL qu'avec ANGLE sur SwiftShader, comme le globe de mini-blue : la recette doit lui passer ces drapeaux d'elle-même.
describe('L993 — Chromium lancé avec le rendu WebGL logiciel (L993/t1)', () => {
  const factice = () => {
    const d = join(dossierTemp('ecran-factice-'), 'playwright'); mkdirSync(d);
    writeFileSync(join(d, 'package.json'), '{ "name": "playwright", "main": "index.cjs" }');
    writeFileSync(join(d, 'index.cjs'), `exports.recus = [];
exports.chromium = { launch: async (o) => { exports.recus.push(o.args); const gl = o.args.includes('--use-gl=angle') && o.args.includes('--use-angle=swiftshader');
  return { close: async () => {}, newPage: async () => ({ close: async () => {}, evaluate: async () => (gl ? 'ANGLE (Google, Vulkan (SwiftShader Device))' : null) }) }; } };`);
    return { d, recus: (createRequire(join(d, 'package.json'))(d) as { recus: string[][] }).recus };
  };
  it('les drapeaux par défaut donnent WebGL là où Chromium sans drapeau n\'en a pas ; jamais --use-gl=disabled ni --disable-gpu', async () => {
    const { d, recus } = factice();
    const r = await lancerWebgl([d]);
    expect(r, JSON.stringify(r.essais)).toHaveProperty('renderer', 'ANGLE (Google, Vulkan (SwiftShader Device))');
    expect(recus).toEqual([ARGS_WEBGL]);
    expect(ARGS_WEBGL).toEqual(expect.arrayContaining(['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']));
    expect(ARGS_WEBGL.filter((a: string) => /--use-gl=disabled|--disable-gpu|--disable-webgl/.test(a))).toEqual([]);
    expect(await lancerWebgl([d], [])).toEqual({ essais: [`${d} : Chromium lancé, mais sans WebGL`] });
  });
});

// Navigateur réel : le Playwright de la machine (serveur MCP en cours ou cache npx), comme la recette le cherche au banc.
const npx = join(process.env.HOME ?? '/', '.npm', '_npx');
const ps = (() => { try { return execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).split('\n'); } catch { return []; } })();
const chemins = cheminsPlaywright(process.cwd(), process.env, ps, existsSync(npx) ? readdirSync(npx).map((x) => join(npx, x, 'node_modules', 'playwright')) : []).filter((c) => existsSync(c));
// `navigateur` : le premier paquet dont le Chromium se lance (porte du 11-12 : le premier paquet trouvé, un cache npx dont le Chromium n'est pas installé,
// faisait tomber le test « sans WebGL » sur « Chromium ne se lance pas »). Le test ne passe outre que sans Chromium du tout : lancé sans les drapeaux de la recette, pour qu'un drapeau qui coupe WebGL fasse tomber les tests, pas les sauter.
// Un lancement raté laisse ses dossiers playwright-artifacts-* et playwright_chromiumdev_profile-* dans os.tmpdir() : la sonde essaie sous un TMPDIR à elle
// (dossierTemp, retiré en fin de fichier), et la recette ne reçoit que le paquet qui se lance (porte du 11-12 : 9 lancements ratés, 18 dossiers laissés).
const sonde = await (async () => {
  const tmp = process.env.TMPDIR; process.env.TMPDIR = dossierTemp('ecran-sonde-');
  try {
    for (const c of chemins) { try { const pw = createRequire(join(c, 'package.json'))(c); const b = await pw.chromium.launch({ headless: true }); await b.close(); return { navigateur: c }; } catch { /* paquet suivant */ } }
    return {};
  } finally { if (tmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmp; }
})();
const largeurPng = (f: string) => readFileSync(f).readUInt32BE(16);

// Le budget d'un test qui lance Chromium : la recette se donne elle-même 60 s pour charger la page (page.goto) et autant pour le sélecteur attendu ;
// un test à 60 s était coupé par vitest avant que la recette ne dise où elle en est (porte du 09-12 : « Test timed out in 60000ms », rouge aussi rejoué seul,
// vert en 1 à 2 s sur Big-Blue, même sous 40 processus qui occupent ses 20 cœurs).
const NAVIGATEUR_MS = 120_000;

describe.skipIf(!sonde.navigateur)('L993 — la recette jouée (navigateur réel, WebGL logiciel)', () => {
  const lancer = async (argv: string[], o: { ici?: string; chemins?: string[] } = {}) => {
    const sortie = dossierTemp('ecran-sortie-'), lignes: string[] = [];
    // un rouge (délai dépassé compris) montre les lignes de la recette déjà écrites : l'étape où elle s'est arrêtée
    onTestFailed(() => console.error(`recette d'écran, lignes écrites avant l'échec :\n${lignes.join('\n') || '(aucune)'}`));
    const code = await main([...argv, '--sortie', sortie, '--pause', '200'], { env: { ...process.env, CADENCE_PORT: '' }, cwd: process.cwd(), out: (l: string) => lignes.push(l), chemins: o.chemins ?? [sonde.navigateur!], ici: o.ici ?? dossierTemp('ecran-ici-') });
    return { code, texte: lignes.join('\n'), sortie };
  };

  it('sert l\'app déclarée (ecran.json), capture à 1440 et 390 px un globe WebGL dessiné, joue les étapes, puis arrête l\'app', async () => {
    const ici = dossierTemp('ecran-ici-'); writeFileSync(join(ici, 'ecran.json'), JSON.stringify(ECRAN));
    const trace = join(dossierTemp('ecran-trace-'), 'trace.txt'); process.env.ECRAN_TRACE = trace;
    const r = await lancer(['--chemin', '/globe.html', '--nom', 'apres', '--etapes', join(FIX, 'clic.mjs')], { ici });
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toMatch(/WebGL .*SwiftShader/);
    expect(largeurPng(join(r.sortie, 'apres-1440.png'))).toBe(1440);
    expect(largeurPng(join(r.sortie, 'apres-390.png'))).toBe(390);
    expect(r.texte).toMatch(/apres-1440\.png · canvas 1440×900 dessiné/);
    expect(r.texte).toMatch(/apres-390\.png · canvas 390×844 dessiné/);
    expect(r.texte).not.toContain('⚠');
    expect(readFileSync(trace, 'utf8')).toBe('1440 globe\n390 globe\n');
    const port = /port (\d+)/.exec(r.texte)![1];
    await new Promise((ok) => setTimeout(ok, 500));
    expect(await fetch(`http://127.0.0.1:${port}/`).then(() => 'répond', () => 'arrêtée')).toBe('arrêtée');
  }, NAVIGATEUR_MS);

  it('un canvas que rien ne dessine est signalé', async () => {
    const r = await lancer(['--commande', ECRAN.commande, '--url', ECRAN.url, '--chemin', '/vide.html', '--largeurs', '800']);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toMatch(/⚠ canvas 800×900 uniforme : rien n'y est dessiné/);
  }, NAVIGATEUR_MS);

  it('l\'app qui s\'arrête avant de répondre : code 4, journal nommé, sans attendre le délai', async () => {
    const t = Date.now(), r = await lancer(['--commande', 'echo panne; exit 3', '--url', ECRAN.url, '--delai', '60']);
    expect(r.code).toBe(4);
    expect(r.texte).toMatch(/l'app s'est arrêtée \(code 3\) avant de répondre ; voir .*ecran-app\.log/);
    expect(readFileSync(join(r.sortie, 'ecran-app.log'), 'utf8')).toBe('panne\n');
    expect(Date.now() - t).toBeLessThan(20_000);
  }, 60_000);

  it('aucun Playwright : code 3 qui le dit ; un Chromium sans WebGL n\'est pas gardé', async () => {
    const r = await lancer(['--commande', ECRAN.commande, '--url', ECRAN.url], { chemins: ['/nulle/part/playwright'] });
    expect(r.code).toBe(3);
    expect(r.texte).toContain('aucun Chromium avec WebGL ; essayés : aucun paquet Playwright trouvé');
    const sans = await lancerWebgl([sonde.navigateur!], ['--use-gl=disabled']);
    expect(sans).not.toHaveProperty('navigateur');
    expect(sans.essais).toEqual([`${sonde.navigateur} : Chromium lancé, mais sans WebGL`]);
  }, NAVIGATEUR_MS);

  it('option inconnue : code 2 avant de lancer quoi que ce soit', async () => {
    const r = await lancer(['--port', '3']);
    expect(r.code).toBe(2);
    expect(readdirSync(r.sortie)).toEqual([]);
    expect(statSync(r.sortie).isDirectory()).toBe(true);
  });
});
