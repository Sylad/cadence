// L816/t1 : au banc, « Les captures vont dans <dossier>.captures/, jamais dans le dépôt » n'était suivie que 6 fois sur 21 (29 %,
// docs/etudes/respect-consignes-L816.md). Un hook PreToolUse de chaque session de cadence run refuse l'appel qui écrirait une capture dans le dépôt.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { capturesDansLeDepot, capturesDemandees } from '../../scripts/captures-hors-depot.mjs';
import { BRAS_COMPLET } from '../src/run/aiguillage.js';
import { CAPTURES, HOOKS, reglagesRun } from '../src/socle.js';
import { depot } from './run-outils.js';
import { dossierTemp } from './temp.js';

const D = '/srv/p/run-1';
const SCRIPT = join(HOOKS, '..', '..', 'scripts', 'captures-hors-depot.mjs');
const outil = (filename?: string) => ({ nom: 'mcp__plugin_playwright_playwright__browser_take_screenshot', entree: filename === undefined ? {} : { filename } });
const bash = (command: string) => ({ nom: 'Bash', entree: { command } });
const jouer = (entree: unknown, env: NodeJS.ProcessEnv = {}, args: string[] = []) => spawnSync('node', [SCRIPT, ...args],
  { input: typeof entree === 'string' ? entree : JSON.stringify(entree), encoding: 'utf8', env: { ...process.env, CADENCE_CLONE: '', CLAUDE_PROJECT_DIR: '', ...env } });
const dansLeDepot = (a: { nom: string; entree: object }, cwd = D) => capturesDansLeDepot(a.nom, a.entree, cwd, D);

describe('L816/t1 : les captures que lit le hook', () => {
  it('outil de capture : un nom nu ou un chemin du dépôt tombe dans le dépôt ; <dépôt>.captures, /tmp, ou sans nom, non', () => {
    expect(dansLeDepot(outil('a.png'))).toEqual([`${D}/a.png`]);
    expect(dansLeDepot(outil(`${D}/docs/a.png`))).toEqual([`${D}/docs/a.png`]);
    expect(dansLeDepot(outil('../run-1/x.png'))).toEqual([`${D}/x.png`]);
    for (const f of [`${D}.captures/a.png`, '/tmp/a.png', '../run-1.captures/a.png', undefined]) expect(dansLeDepot(outil(f)), String(f)).toEqual([]);
    expect(dansLeDepot({ nom: 'mcp__p__browser_take_screenshot', entree: { path: 'b.png' } })).toEqual([`${D}/b.png`]); // `path` aussi
  });

  it('code d\'un outil MCP : screenshot({ path }), screenshot(path=…), save_screenshot(…)', () => {
    const code = (c: string) => ({ nom: 'mcp__playwright__browser_run_code', entree: { code: c } });
    expect(dansLeDepot(code("await page.screenshot({ fullPage: true, path: 'shot.png' })"))).toEqual([`${D}/shot.png`]);
    expect(dansLeDepot(code(`await page.screenshot({ path: '${D}.captures/s.png' })`))).toEqual([]);
    expect(dansLeDepot({ nom: 'mcp__x__eval', entree: { function: 'page.screenshot(path="p.png")' } })).toEqual([`${D}/p.png`]);
    expect(dansLeDepot(code("driver.save_screenshot('sel.png')"))).toEqual([`${D}/sel.png`]);
    expect(dansLeDepot(code('await page.screenshot()'))).toEqual([]);
  });

  it('Bash : interpréteur (-e ou heredoc), playwright screenshot, --screenshot ; un cd est suivi ; du code écrit dans un fichier n\'est pas une capture', () => {
    expect(dansLeDepot(bash(`node -e "await p.screenshot({ path: 'a.png' })"`))).toEqual([`${D}/a.png`]);
    expect(dansLeDepot(bash('python3 - <<\'EOF\'\npage.screenshot(path="b.png")\nEOF'))).toEqual([`${D}/b.png`]);
    expect(dansLeDepot(bash('npx playwright screenshot --full-page http://localhost:5173 shots/c.png'))).toEqual([`${D}/shots/c.png`]);
    expect(dansLeDepot(bash(`npx playwright screenshot http://localhost:5173 ${D}.captures/c.png`))).toEqual([]);
    expect(dansLeDepot(bash('chromium --headless --screenshot=d.png http://x'))).toEqual([`${D}/d.png`]);
    expect(dansLeDepot(bash('chromium --headless --screenshot http://x'))).toEqual([`${D}/screenshot.png`]); // sans fichier : dans le dossier courant
    expect(dansLeDepot(bash('cd /tmp && chromium --headless --screenshot http://x'))).toEqual([]);
    expect(dansLeDepot(bash(`cd .. && node -e "p.screenshot({path:'run-1/e.png'})"`))).toEqual([`${D}/e.png`]);
    expect(dansLeDepot(bash('cat > e2e/a.spec.ts <<\'EOF\'\nawait page.screenshot({ path: "x.png" })\nEOF'))).toEqual([]);
    expect(dansLeDepot(bash('npx vitest run'))).toEqual([]);
  });

  it('un chemin relatif se lit depuis le dossier courant de l\'appel', () => {
    expect(dansLeDepot(outil('a.png'), '/tmp')).toEqual([]);
    expect(capturesDemandees('Bash', { command: 'chromium --screenshot=a.png' }, `${D}/web`)).toEqual([`${D}/web/a.png`]);
  });
});

describe('L816/t1 : le hook', () => {
  const appel = (tool_name: string, tool_input: object, cwd = D) => ({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd });

  it('refuse (code 2) une capture dans le dépôt et nomme <dépôt>.captures/', () => {
    const r = jouer(appel('mcp__plugin_playwright_playwright__browser_take_screenshot', { filename: 'accueil.png' }));
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(`la capture ${D}/accueil.png serait écrite dans le dépôt ${D}`);
    expect(r.stderr).toContain(`Les captures vont dans ${D}.captures/`);
  });

  it('laisse passer : capture hors du dépôt, autre outil, entrée sans outil ; L1286 : refuse une entrée illisible', () => {
    for (const e of [appel('mcp__p__browser_take_screenshot', { filename: `${D}.captures/a.png` }), appel('Bash', { command: 'npx vitest run' }),
      appel('mcp__p__browser_navigate', { url: 'http://x' }), { cwd: D }])
      expect(jouer(e).status, JSON.stringify(e)).toBe(0);
    expect(jouer('pas du json').status).toBe(2);
  });

  it('le dépôt : l\'argument, puis CADENCE_CLONE, puis CLAUDE_PROJECT_DIR, puis le cwd de l\'appel (une session qui a fait cd dans un sous-dossier reste gardée)', () => {
    const e = appel('mcp__p__browser_take_screenshot', { filename: `${D}/a.png` }, '/ailleurs');
    expect(jouer(e).status).toBe(0); // dépôt = /ailleurs
    expect(jouer(e, { CLAUDE_PROJECT_DIR: D }).status).toBe(2);
    expect(jouer(e, { CLAUDE_PROJECT_DIR: '/ailleurs', CADENCE_CLONE: D }).status).toBe(2);
    expect(jouer(e, { CADENCE_CLONE: '/ailleurs' }, [D]).status).toBe(2);
    expect(jouer(appel('mcp__p__browser_take_screenshot', { filename: 'a.png' }, `${D}/web`), { CLAUDE_PROJECT_DIR: D }).status).toBe(2);
  });
});

describe('L816/t1 : posé dans chaque session de cadence run', () => {
  const avant = process.env.CLAUDE_CONFIG_DIR;
  beforeEach(() => { process.env.CLAUDE_CONFIG_DIR = dossierTemp('claude-home-'); });
  afterEach(() => { if (avant === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = avant; });

  it('mode léger et bras complet : le hook sur Bash et les outils MCP, après ceux du bras ; la commande posée refuse vraiment', () => {
    const repo = depot();
    for (const bras of [undefined, BRAS_COMPLET.settings]) {
      const pre = (reglagesRun(repo, process.env, bras) as { hooks: { PreToolUse: { matcher: string; hooks: { command: string }[] }[] } }).hooks.PreToolUse;
      expect(pre.at(-2)).toEqual(CAPTURES); // L897 : le refus des commandes qui tuent la session ou changent l'hôte le suit
      expect(pre.filter((h) => JSON.stringify(h).includes('captures-hors-depot'))).toHaveLength(1);
      expect(new RegExp(`^(?:${CAPTURES.matcher})$`).test('mcp__plugin_playwright_playwright__browser_take_screenshot')).toBe(true);
      expect(new RegExp(`^(?:${CAPTURES.matcher})$`).test('Bash')).toBe(true);
      const r = spawnSync('bash', ['-c', CAPTURES.hooks[0].command], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'chromium --screenshot=a.png x' }, cwd: repo }),
        encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: repo } });
      expect(r.status, r.stderr).toBe(2);
    }
  });
});
