// L1094, porte du 12-12 : « M2 : carte vide sous un cartouche… » (ecran-juge-l1086-revue2) dépassait ses 120 s, même rejoué seul. Le Chromium sans tête de
// la recette (v2/scripts/ecran.mjs) héritait de WAYLAND_DISPLAY et DISPLAY ; au premier contexte WebGL, son processus GPU se connecte au compositeur, et
// le wayland-0 de WSLg ne prenait plus personne (file d'écoute pleine) : connect() bloqué, page.evaluate sans réponse, et la recette sans borne attendait
// sans fin. Le Chromium de la recette est lancé sans affichage (envSansAffichage), et la lecture du WebGL est bornée : un Chromium bloqué est dit, puis
// le paquet suivant est essayé.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { ARGS_WEBGL, ATTENTE_FERMETURE, ATTENTE_WEBGL, cheminsPlaywright, envSansAffichage, lancerWebgl } from '../scripts/ecran.mjs';
import { dossierTemp, redirigerTmp } from './temp.js';

redirigerTmp('ecran-wl-tmp-');

describe('L1094 — le Chromium de la recette ne lit aucun affichage', () => {
  it('envSansAffichage : DISPLAY et WAYLAND_DISPLAY retirés (clés absentes), le reste gardé ; l\'environnement donné intact', () => {
    const env = { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0', XDG_RUNTIME_DIR: '/run/user/1', HOME: '/h' };
    const e = envSansAffichage(env);
    expect(e).toEqual({ XDG_RUNTIME_DIR: '/run/user/1', HOME: '/h' });
    expect('DISPLAY' in e || 'WAYLAND_DISPLAY' in e).toBe(false);
    expect(env.DISPLAY).toBe(':0');
  });
  it('par défaut, l\'environnement du processus', () => {
    vi.stubEnv('WAYLAND_DISPLAY', 'w'); vi.stubEnv('DISPLAY', ':9'); vi.stubEnv('L1094_GARDE', 'oui');
    try { const e = envSansAffichage(); expect(e.L1094_GARDE).toBe('oui'); expect(e).not.toHaveProperty('WAYLAND_DISPLAY'); expect(e).not.toHaveProperty('DISPLAY'); }
    finally { vi.unstubAllEnvs(); }
  });
});

/** Un Playwright factice : `launch` journalise ses options ; la page du premier navigateur ne répond jamais (`bloque`), celle des suivants rend SwiftShader. */
function factice(bloque: boolean) {
  const d = join(dossierTemp('ecran-wl-'), 'playwright'); mkdirSync(d);
  writeFileSync(join(d, 'package.json'), '{ "name": "playwright", "main": "index.cjs" }');
  writeFileSync(join(d, 'index.cjs'), `exports.journal = [];
exports.chromium = { launch: async (o) => { exports.journal.push(o); const n = exports.journal.length;
  return { close: async () => { exports.journal.push('close ' + n); }, newPage: async () => ({ close: async () => {},
    evaluate: () => ${bloque ? "new Promise(() => {})" : "Promise.resolve('SwiftShader')"} }) }; } };`);
  return { d, journal: (createRequire(join(d, 'package.json'))(d) as { journal: unknown[] }).journal };
}

describe('L1094 — lecture du WebGL bornée', () => {
  it('borne par défaut : 30 s', () => expect(ATTENTE_WEBGL).toBe(30_000));
  it('Chromium lancé avec l\'environnement sans affichage', async () => {
    vi.stubEnv('WAYLAND_DISPLAY', 'wayland-0'); vi.stubEnv('DISPLAY', ':0');
    try {
      const { d, journal } = factice(false);
      expect(await lancerWebgl([d])).toMatchObject({ chemin: d, renderer: 'SwiftShader' });
      const o = journal[0] as { env: Record<string, string>; headless: boolean };
      expect(o.headless).toBe(true);
      expect(o.env).not.toHaveProperty('WAYLAND_DISPLAY'); expect(o.env).not.toHaveProperty('DISPLAY');
      expect(o.env.PATH).toBe(process.env.PATH);
    } finally { vi.unstubAllEnvs(); }
  });
  it('une page qui ne répond pas : dite « WebGL sans réponse », navigateur fermé, paquet suivant essayé', async () => {
    const lent = factice(true), bon = factice(false), t = Date.now();
    const r = await lancerWebgl([lent.d, bon.d], ARGS_WEBGL, undefined, 300);
    expect(Date.now() - t).toBeLessThan(5_000);
    expect(r).toMatchObject({ chemin: bon.d, renderer: 'SwiftShader', essais: [`${lent.d} : Chromium lancé, mais WebGL sans réponse en 0.3 s`] });
    expect(lent.journal.at(-1)).toBe('close 1');
  });
  it('seul paquet bloqué : { essais }, jamais d\'attente sans fin', async () => {
    const lent = factice(true);
    expect(await lancerWebgl([lent.d], ARGS_WEBGL, undefined, 200)).toEqual({ essais: [`${lent.d} : Chromium lancé, mais WebGL sans réponse en 0.2 s`] });
  });
});

/** Un Playwright factice au navigateur défaillant : `close()` qui ne répond jamais (`sourd`), ou `newPage()` en échec tout de suite (`sansPage`). */
function defaillant(quoi: 'sourd' | 'sansPage') {
  const d = join(dossierTemp('ecran-wl-'), 'playwright'); mkdirSync(d);
  writeFileSync(join(d, 'package.json'), '{ "name": "playwright", "main": "index.cjs" }');
  writeFileSync(join(d, 'index.cjs'), `exports.chromium = { launch: async () => ({ close: () => ${quoi === 'sourd' ? 'new Promise(() => {})' : 'Promise.resolve()'},
  newPage: async () => { ${quoi === 'sansPage' ? "throw new Error('Target closed');" : ''} return { close: () => new Promise(() => {}), evaluate: () => new Promise(() => {}) }; } }) };`);
  return d;
}

describe('seconde revue L1094 — fermeture bornée du navigateur écarté', () => {
  it('borne par défaut : 5 s', () => expect(ATTENTE_FERMETURE).toBe(5_000));
  it('un navigateur bloqué dont close() ne répond jamais : le paquet suivant est essayé quand même', async () => {
    const sourd = defaillant('sourd'), bon = factice(false), t = Date.now();
    const r = await lancerWebgl([sourd, bon.d], ARGS_WEBGL, undefined, 200, 300);
    expect(r).toMatchObject({ chemin: bon.d, renderer: 'SwiftShader', essais: [`${sourd} : Chromium lancé, mais WebGL sans réponse en 0.2 s ; fermeture sans réponse en 0.3 s, son processus est peut-être resté`] });
    expect(Date.now() - t).toBeGreaterThanOrEqual(450); // les deux bornes ont été attendues (0,2 s + 0,3 s), pas court-circuitées
    expect(Date.now() - t).toBeLessThan(5_000); // page (1 s) et navigateur (0,3 s) bornés
  }, 10_000);
  it('newPage() en échec tout de suite : dit, sans minuteur laissé derrière (le processus ne reste pas vivant 30 s)', async () => {
    const poses = new Map<unknown, number>();
    const poser = vi.spyOn(globalThis, 'setTimeout'), retirer = vi.spyOn(globalThis, 'clearTimeout');
    try {
      const d = defaillant('sansPage'), t = Date.now();
      expect(await lancerWebgl([d], ARGS_WEBGL, undefined, 30_000, 20_000)).toEqual({ essais: [`${d} : Chromium lancé, mais Target closed`] });
      expect(Date.now() - t).toBeLessThan(2_000);
      poser.mock.results.forEach((r, i) => poses.set(r.value, Number(poser.mock.calls[i]![1])));
      for (const [id] of retirer.mock.calls) poses.delete(id);
      expect([...poses.values()].filter((ms) => ms >= 20_000)).toEqual([]); // la borne WebGL (30 s) et celle de la fermeture (20 s) sont retirées
      expect(poser.mock.calls.some((c) => c[1] === 30_000)).toBe(true); // elles ont bien été posées
    } finally { poser.mockRestore(); retirer.mockRestore(); }
  });
});

// Navigateur réel : un compositeur Wayland dont la file d'écoute est pleine, comme le wayland-0 de WSLg le jour de la porte (Recv-Q 129 pour 128).
const npx = join(process.env.HOME ?? '/', '.npm', '_npx');
const ps = (() => { try { return execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).split('\n'); } catch { return []; } })();
const chemins = cheminsPlaywright(process.cwd(), process.env, ps, existsSync(npx) ? readdirSync(npx).map((x) => join(npx, x, 'node_modules', 'playwright')) : [])
  .filter((c) => existsSync(c));
// Les paquets dont le Chromium se lance sans affichage (sonde d'ecran-l993) : un paquet trouvé (serveur MCP en cours) dont le navigateur n'est pas sous ce HOME
// (celui, vide, de la CI rejouée par la release) ne compte pas (L1264). Tous, pas le premier : les Chromium 1226 et 1228 de ce poste ne se connectent jamais au
// compositeur, le 1255 (Playwright 1.65) si ; joué sur le premier seul, le test restait vert sans envSansAffichage. Lancés sans les drapeaux de la recette :
// une régression fait tomber le test, pas le sauter. Sous un TMPDIR à elle : un lancement raté laisse ses dossiers playwright-* dans os.tmpdir().
const navigateurs = await (async () => {
  const tmp = process.env.TMPDIR; process.env.TMPDIR = dossierTemp('ecran-wl-sonde-');
  const lances: string[] = [];
  try {
    for (const c of chemins) {
      try { const b = await createRequire(join(c, 'package.json'))(c).chromium.launch({ headless: true, env: envSansAffichage() }); await b.close(); lances.push(c); } catch { /* paquet suivant */ }
    }
    return lances;
  } finally { if (tmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmp; }
})();
const python = (() => { try { execFileSync('python3', ['-c', 'import socket; socket.AF_UNIX'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// Socket Unix en écoute qui n'accepte jamais (listen(0)) et dont la file est déjà remplie : tout connect() bloquant de plus y reste.
const PLEIN = `import socket, sys, time
p = sys.argv[1]
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM); s.bind(p); s.listen(0)
cs = []
for i in range(8):
    c = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM); c.setblocking(False)
    try: c.connect(p); cs.append(c)
    except OSError: break
print('plein', len(cs), flush=True)
time.sleep(600)
`;
const enfants: ChildProcess[] = [];
afterAll(() => { for (const e of enfants) e.kill(); });

describe.skipIf(!navigateurs.length || !python)('L1094 — compositeur Wayland plein (navigateur réel)', () => {
  it('la recette trouve son WebGL vite, comme sans compositeur, avec chaque Chromium de la machine', async () => {
    const dir = dossierTemp('ecran-wl-run-'), script = join(dir, 'plein.py');
    writeFileSync(script, PLEIN);
    const enfant = spawn('python3', ['-I', script, join(dir, 'wl')], { stdio: ['ignore', 'pipe', 'inherit'] }); enfants.push(enfant);
    await new Promise<void>((ok, ko) => { enfant.stdout!.on('data', (b: Buffer) => { if (String(b).startsWith('plein')) ok(); }); enfant.on('exit', (c) => ko(new Error(`python3 : ${c}`))); });
    vi.stubEnv('WAYLAND_DISPLAY', 'wl'); vi.stubEnv('XDG_RUNTIME_DIR', dir); vi.stubEnv('DISPLAY', ':0');
    try {
      for (const chemin of navigateurs) {
        const t = Date.now(), r = await lancerWebgl([chemin], ARGS_WEBGL, undefined, 20_000);
        try {
          expect((r.essais ?? []).filter((e: string) => /sans réponse|sans WebGL/.test(e)), chemin).toEqual([]);
          expect(r.renderer, chemin).toBeTruthy();
          expect(Date.now() - t).toBeLessThan(20_000);
        } finally { await r.navigateur?.close(); }
      }
    } finally { vi.unstubAllEnvs(); }
  }, 60_000);
});
