// L1074 : le 05-12 (10 h 19 à 10 h 34), un hook de notification de l'utilisateur, hérité par les sessions claude -p des bras, a envoyé
// « === FINI === » sur Discord pendant un banc. Le banc pose CADENCE_BANC=1 dans l'environnement de toute session qu'il lance (bras A,
// cadence-run, vanilla, juges : même environnement neutre), qu'un hook de l'utilisateur teste pour se taire ; les hooks que pose le banc,
// eux, jouent toujours. Sonde réelle : un HOME jetable dont les réglages utilisateur portent un hook de notification factice, une clé d'API
// bidon (la session s'arrête au premier appel : aucun coût, aucun hook réel de la machine).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { environnementNeutre, lancerBras, REGLAGES_BANC } from '../src/bench/bras.js';
import { hooksNonNeutralises, ligneHooksNotification, VARIABLE_BANC } from '../src/bench/notifications.js';
import { executerRun } from '../src/run/run.js';
import { argsClaude, type DefBras, type Executeur } from '../src/session/claude.js';
import { commite, depot, fauxClaude } from './run-outils.js';
import { dossierTemp } from './temp.js';

const BRIEFS = join(import.meta.dirname, '..', 'briefs');

/** Un banc avec une pièce : le bras cadence-run passe en mode complet (ses propres réglages), A garde la garde minimale du banc. */
function banc(): { b: Banc; racine: string } {
  const racine = dossierTemp('l1074-');
  const dir = join(racine, 'bancs', '1-t'); mkdirSync(join(dir, 'pieces'), { recursive: true });
  writeFileSync(join(dir, 'demande.md'), 'Ajoute un séparateur.'); writeFileSync(join(dir, 'pieces', 'capture.webp'), 'x');
  const b: Banc = { id: '1-t', dir, secrets: join(racine, 'secrets', '1-t'), projet: 't', source: '/s', base: 'abc1234',
    install: 'true', tests: 'true', visible: false, taille: 'fonction', frais: false, reponses: false };
  return { b, racine };
}
type Appel = { args: string[]; env: NodeJS.ProcessEnv; reglages: string };
function lancer(d: DefBras, env: NodeJS.ProcessEnv = { HOME: '/h', PATH: '/usr/bin' }): Appel {
  const { b, racine } = banc(), clone = join(racine, 'runs', 'x', '1-t', `c-${d.nom}`); mkdirSync(clone, { recursive: true });
  const appels: Appel[] = [];
  const exec: Executeur = (args, o) => {
    const i = args.indexOf('--settings');
    appels.push({ args, env: o.env, reglages: i < 0 ? '' : args[i + 1].startsWith('{') ? args[i + 1] : readFileSync(args[i + 1], 'utf8') });
    return { stdout: JSON.stringify({ session_id: 's', total_cost_usd: 0, modelUsage: {} }), code: 0 };
  };
  const avant = process.env; process.env = { ...env, CADENCE_BANC: undefined }; // la session qui lance le banc n'a pas la variable
  try { lancerBras(b, d, clone, exec, () => new Date(), { pieces: [join(b.dir, 'pieces', 'capture.webp')], racine }); } finally { process.env = avant; }
  return appels[0];
}
const A: DefBras = { nom: 'A', modele: 'opus', brief: join(BRIEFS, 'bras-A.md') };
const CADENCE_RUN: DefBras = { nom: 'cadence-run', modele: 'opus', brief: join(BRIEFS, 'bras-A.md'), aiguillage: true };
const VANILLA: DefBras = { nom: 'vanilla', modele: 'opus', brief: join(BRIEFS, 'bras-vanilla.md'), vanilla: true, claude_md: join(BRIEFS, 'claude-md-vanilla.md') };

describe('L1074 : chaque session du banc porte CADENCE_BANC=1, les hooks du banc restent', () => {
  it('A et cadence-run : même variable, et chacun garde le hook de lecture que pose le banc', () => {
    const a = lancer(A), c = lancer(CADENCE_RUN);
    for (const x of [a, c]) {
      expect(x.env[VARIABLE_BANC]).toBe('1');
      expect(x.reglages).toMatch(/lecture-obligatoire\.mjs/); // hook du banc (garde minimale de A, réglages complets de cadence-run)
    }
    const banc = JSON.parse(readFileSync(REGLAGES_BANC, 'utf8').replaceAll('{{HOOKS}}', JSON.parse(a.reglages).hooks.PreToolUse[0].hooks[0].command.match(/"(.*)\/lecture-obligatoire/)[1]));
    expect(JSON.parse(a.reglages)).toEqual({ ...banc, env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '400000' } }); // L1087 : la fenêtre du banc, en plus
    expect(a.args).not.toContain('--setting-sources'); // A garde les réglages, CLAUDE.md, skills et greffons de l'utilisateur
    expect(c.args).not.toContain('--setting-sources');
  });

  it('vanilla et juges : le même environnement neutre, donc la même variable', () => {
    expect(lancer(VANILLA).env[VARIABLE_BANC]).toBe('1');
    expect(environnementNeutre({ HOME: '/h' })[VARIABLE_BANC]).toBe('1'); // juges.ts lance ses sessions sous environnementNeutre(process.env)
  });

  it('un cadence run n\'est pas un banc : la variable héritée n\'est pas transmise à sa session', () => {
    const repo = depot(), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    const avant = process.env[VARIABLE_BANC]; process.env[VARIABLE_BANC] = '1';
    try { executerRun({ repo, demande: 'Crée fait.txt', pieces: ['cadence.yaml'], exec: fauxClaude([commite('fait.txt')], appels), out: () => {} }); }
    finally { if (avant === undefined) delete process.env[VARIABLE_BANC]; else process.env[VARIABLE_BANC] = avant; }
    expect(appels[0].env[VARIABLE_BANC]).toBeUndefined();
  });
});

/** Réglages utilisateur d'un HOME jetable ; `scripts` : fichiers à créer à côté (chemin relatif au HOME → contenu). */
function home(hooks: Record<string, string[]>, scripts: Record<string, string> = {}): NodeJS.ProcessEnv {
  const h = dossierTemp('l1074-home-'); mkdirSync(join(h, '.claude'), { recursive: true });
  for (const [f, t] of Object.entries(scripts)) { mkdirSync(join(h, f, '..'), { recursive: true }); writeFileSync(join(h, f), t); }
  writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify({ hooks: Object.fromEntries(Object.entries(hooks).map(([ev, cs]) => [ev, [{ hooks: cs.map((command) => ({ type: 'command', command })) }]])) }));
  return { HOME: h };
}

describe('L1074 : avertissement au lancement d\'un passage', () => {
  it('liste les hooks de notification qui ne testent pas la variable, ni dans leur commande, ni dans le script qu\'ils nomment', () => {
    const env = home({
      Stop: ['curl -s https://discord.example/webhook -d fini', '[ -n "$CADENCE_BANC" ] && exit 0; notify-send fini', 'bash ~/.claude/hooks/discord.sh'],
      Notification: ['node "$HOME/.claude/hooks/sait.mjs"'],
      PreToolUse: ['curl -s https://discord.example/x'], // pas un évènement de notification
    }, { '.claude/hooks/discord.sh': '#!/bin/bash\ncurl -s https://discord.example/webhook\n', '.claude/hooks/sait.mjs': 'if (process.env.CADENCE_BANC) process.exit(0);\n' });
    expect(hooksNonNeutralises(env)).toEqual(['Stop : curl -s https://discord.example/webhook -d fini', 'Stop : bash ~/.claude/hooks/discord.sh']);
    expect(ligneHooksNotification(env)).toMatch(/^⚠ hook de notification de l'utilisateur qui ne teste pas CADENCE_BANC .* \[ -n "\$CADENCE_BANC" \] && exit 0/);
  });

  it('rien à dire : aucun réglage, réglages illisibles, ou hooks qui se taisent', () => {
    expect(ligneHooksNotification({ HOME: dossierTemp('l1074-vide-') })).toBeNull();
    const illisible = home({}); writeFileSync(join(illisible.HOME!, '.claude', 'settings.json'), '{');
    expect(ligneHooksNotification(illisible)).toBeNull();
    expect(ligneHooksNotification(home({ Stop: ['[ -n "$CADENCE_BANC" ] && exit 0; curl x'] }))).toBeNull();
  });

  it('r1 : $HOME, ${HOME} et ~ collés à un segment entre guillemets sont résolus (forme des réglages réels : "$HOME"/.local/lib/x.sh)', () => {
    const tait = 'if [ -n "$CADENCE_BANC" ]; then exit 0; fi\n', parle = 'curl -s https://discord.example/webhook\n';
    const scripts = { '.local/lib/tait.sh': tait, '.local/lib/parle.sh': parle };
    const se = (c: string) => hooksNonNeutralises(home({ Stop: [c] }, scripts));
    for (const c of ['"$HOME"/.local/lib/tait.sh', 'bash "${HOME}"/.local/lib/tait.sh', "bash '$HOME'/.local/lib/tait.sh", 'bash "$HOME/.local/lib/tait.sh"',
      '~/".local/lib/tait.sh"', 'bash ~/.local/lib/"tait.sh" fini']) expect(se(c), c).toEqual([]);
    expect(se('"$HOME"/.local/lib/parle.sh')).toEqual(['Stop : "$HOME"/.local/lib/parle.sh']); // le script nommé ne teste pas la variable : signalé
    expect(se('"$HOMEX"/.local/lib/tait.sh')).toEqual(['Stop : "$HOMEX"/.local/lib/tait.sh']); // une autre variable n'est pas HOME
  });

  it('CLAUDE_CONFIG_DIR prime sur ~/.claude', () => {
    const env = home({ Stop: ['curl x'] }), autre = home({});
    expect(hooksNonNeutralises({ ...autre, CLAUDE_CONFIG_DIR: join(env.HOME!, '.claude') })).toEqual(['Stop : curl x']);
  });
});

// Comme la sonde de L1014 : le vrai binaire, sauté sans claude ou sous CI.
const claudeDisponible = spawnSync('claude', ['--version'], { stdio: 'ignore' }).status === 0 && !process.env.CI;
describe.skipIf(!claudeDisponible)('L1074 : vrai claude -p, hook de notification factice dans un HOME jetable', () => {
  /** HOME jetable : un hook de notification qui suit la consigne (se tait sous CADENCE_BANC) et un témoin qui ne la suit pas, sur SessionStart
   * (le seul évènement joué avant l'appel d'API, refusé ici par la clé bidon) ; et un bras dont les réglages du banc ajoutent un hook à eux. */
  function sonde(env: (e: NodeJS.ProcessEnv) => NodeJS.ProcessEnv) {
    const h = dossierTemp('l1074-sonde-'), out = join(h, 'out'), clone = join(h, 'clone');
    for (const d of [join(h, '.claude'), out, clone]) mkdirSync(d, { recursive: true });
    const notification = `[ -n "$CADENCE_BANC" ] && exit 0; echo envoyé >> ${out}/notification`;
    writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify({ hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: notification }, { type: 'command', command: `echo joué >> ${out}/temoin` }] }],
      Stop: [{ hooks: [{ type: 'command', command: notification }] }] } }));
    const banc = JSON.parse(readFileSync(REGLAGES_BANC, 'utf8')) as { hooks: Record<string, unknown[]> };
    banc.hooks.SessionStart = [{ hooks: [{ type: 'command', command: `echo joué >> ${out}/banc` }] }];
    writeFileSync(join(h, 'settings-banc.json'), JSON.stringify(banc));
    const args = argsClaude({ nom: 'A', modele: 'haiku', brief: '', settings: join(h, 'settings-banc.json') }, clone);
    spawnSync('claude', ['-p', 'bonjour', ...args], { cwd: clone, env: env({ PATH: process.env.PATH, HOME: h, ANTHROPIC_API_KEY: 'sk-ant-bidon-l1074' }), encoding: 'utf8', timeout: 40_000 });
    return { notification: existsSync(join(out, 'notification')), temoin: existsSync(join(out, 'temoin')), banc: existsSync(join(out, 'banc')) };
  }

  it('témoin : sans la variable, le hook de notification de l\'utilisateur part', () => {
    expect(sonde((e) => e)).toEqual({ notification: true, temoin: true, banc: true });
  });

  it('sous l\'environnement d\'un bras : la notification se tait, les autres hooks de l\'utilisateur et ceux du banc jouent', () => {
    expect(sonde(environnementNeutre)).toEqual({ notification: false, temoin: true, banc: true });
  });
});
