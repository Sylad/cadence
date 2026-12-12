// Revue L1014 (bloquant et majeur) : sous les options d'isolation, un vrai `claude -p` chargeait encore les mods de ~/.claude/mods (cadence-hud,
// discord-idle sur Big-Blue), que CLAUDE_CODE_PLUGIN_DIRS fait charger (docs/cadence-hud.md) ; le contrôle refusait chaque session. Et sans
// --include-hook-events, le flux ne montrait que les hooks SessionStart. Sonde réelle : un mod factice (hooks SessionStart, UserPromptSubmit, Stop)
// dans un HOME jetable, une clé d'API bidon (la session s'arrête au premier appel : aucun coût), jamais les réglages de l'utilisateur.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import type { DefBras } from '../src/session/claude.js';
import { argsVanilla, ecartsIsolation, ISOLATION } from '../src/bench/vanilla.js';
import { dossierTemp } from './temp.js';

const V: DefBras = { nom: 'V', modele: 'opus', brief: join(import.meta.dirname, '..', 'briefs', 'bras-vanilla.md'), vanilla: true,
  claude_md: join(import.meta.dirname, '..', 'briefs', 'claude-md-vanilla.md') };
const banc = { projet: 'p', tests: 'npm test' } as Banc;

/** Un HOME jetable avec un mod factice sous .claude/mods, et l'environnement d'une machine qui le charge par CLAUDE_CODE_PLUGIN_DIRS. */
function machineAvecMod(): { env: NodeJS.ProcessEnv; cwd: string } {
  const home = dossierTemp('vanilla-mods-'), mod = join(home, '.claude', 'mods', 'factice'), cwd = join(home, 'clone');
  for (const d of [join(mod, '.claude-plugin'), join(mod, 'hooks'), cwd]) mkdirSync(d, { recursive: true });
  writeFileSync(join(mod, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'factice', version: '0.1.0', description: 'mod factice du test' }));
  const hook = [{ hooks: [{ type: 'command', command: 'true' }] }];
  writeFileSync(join(mod, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { SessionStart: hook, UserPromptSubmit: hook, Stop: hook } }));
  return { cwd, env: { PATH: process.env.PATH, HOME: home, ANTHROPIC_API_KEY: 'sk-ant-bidon-l1014', CLAUDE_CODE_PLUGIN_DIRS: mod } };
}
const flux = (args: string[], m: { env: NodeJS.ProcessEnv; cwd: string }) =>
  spawnSync('claude', [...args, '-p', 'bonjour', '--output-format', 'stream-json', '--verbose'], { cwd: m.cwd, env: m.env, encoding: 'utf8', timeout: 25_000 }).stdout ?? '';

describe('bras vanilla : arguments (revue L1014)', () => {
  it('--settings vide CLAUDE_CODE_PLUGIN_DIRS même sans aucun réglage utilisateur à reprendre', () => {
    const { env } = machineAvecMod(); // HOME jetable : aucun settings.json
    const a = argsVanilla(V, banc, env);
    expect(JSON.parse(a[a.indexOf('--settings') + 1])).toEqual({ env: { CLAUDE_CODE_PLUGIN_DIRS: '', CLAUDE_CODE_AUTO_COMPACT_WINDOW: '400000' } }); // L1087 : la fenêtre du banc
    expect(a).toContain('--include-hook-events');
  });
});

// Comme porte-mod (R5) : la sonde demande le vrai binaire ; un runner de CI n'a pas claude.
const claudeDisponible = spawnSync('claude', ['--version'], { stdio: 'ignore' }).status === 0 && !process.env.CI;
describe.skipIf(!claudeDisponible)('bras vanilla : vrai claude -p, mod factice dans un HOME jetable (revue L1014)', () => {
  it('témoin : sous les seules options d\'isolation, le mod se charge et chacun de ses hooks paraît au flux (UserPromptSubmit compris)', () => {
    const e = ecartsIsolation(flux(ISOLATION, machineAvecMod()));
    expect(e).toContain('greffon factice');
    expect(e).toEqual(expect.arrayContaining(['hook SessionStart:startup', 'hook UserPromptSubmit'])); // UserPromptSubmit : --include-hook-events
  });

  it('les arguments du bras vanilla coupent le mod : session isolée, aucun écart', () => {
    const m = machineAvecMod();
    const out = flux(argsVanilla(V, banc, m.env), m);
    expect(out).toContain('"subtype":"init"');
    expect(ecartsIsolation(out)).toEqual([]);
  });
});
