import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { contexteHeure } from '../src/gardes/heure.js';
import { ecrireEtat } from '../src/lead/moteur-etat.js';
import { tempDir } from './helpers.js';

// L922/t3 (H3a, H3b) : l'heure, les échéances et le moteur dans le contexte du lead.
const a = (h: number, m = 0) => new Date(2026, 11, 10, h, m);
const lead = (yaml = 'lead:\n  arret: "19:30/20:00"\n') => { const d = tempDir(); writeFileSync(join(d, 'cadence.yaml'), yaml); return d; };
const appel = (cwd: string, event: string, now: Date, o: { session?: string; home?: string; etat?: string } = {}) =>
  contexteHeure({ event, cwd, session: o.session ?? 's1', now, env: { CADENCE_HOME: o.home ?? tempDir() }, dossierEtat: o.etat ?? tempDir() });

describe('L922/t3 — garde heure', () => {
  it('à chaque message : l\'heure et le temps avant chaque échéance, le ⚠ quand un run ne tient plus', () => {
    const t = appel(lead(), 'UserPromptSubmit', a(17, 23))!;
    expect(t).toBe('heure (cadence) : il est 17:23 · 19:30 dans 2 h 07 min · 20:00 dans 2 h 37 min');
    const tard = appel(lead(), 'UserPromptSubmit', a(19, 45))!;
    expect(tard).toMatch(/19:30 passée · 20:00 dans 15 min ⚠ trop tard pour un run de ~30 min/);
  });

  it('rien sans lead.arret ni moteur:, rien pour un autre événement, gardes.heure: off l\'éteint', async () => {
    expect(appel(lead('plan:\n  files: []\n'), 'UserPromptSubmit', a(17))).toBeNull();
    expect(appel(lead(), 'PreToolUse', a(17))).toBeNull();
    const off = lead('lead:\n  arret: "20:00"\ngardes:\n  heure: off\n');
    const out: string[] = [];
    await run(['claude-hook', 'heure'], { cwd: off, env: { CADENCE_HOME: tempDir() }, out: (l) => out.push(l), err: () => {}, now: () => a(17),
      stdin: () => JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd: off, session_id: 'x' }) });
    expect(out).toEqual([]);
  });

  it('après les outils : seulement à partir de 16 h, et pas deux fois en 15 min dans la même session', () => {
    const dir = lead();
    const etat = tempDir();
    expect(appel(dir, 'PostToolUse', a(15, 59), { etat })).toBeNull();
    expect(appel(dir, 'PostToolUse', a(16, 0), { etat })).toMatch(/il est 16:00/);
    expect(appel(dir, 'PostToolUse', a(16, 14), { etat })).toBeNull();
    expect(appel(dir, 'PostToolUse', a(16, 14), { etat, session: 's2' })).toMatch(/il est 16:14/);
    expect(appel(dir, 'PostToolUse', a(16, 15), { etat })).toMatch(/il est 16:15/);
    // le message de l'humain redit l'heure, même juste après un rappel
    expect(appel(dir, 'UserPromptSubmit', a(16, 16), { etat })).toMatch(/il est 16:16/);
  });

  it('moteur: déclaré : les lignes nouvelles du moteur une fois par session, et l\'alerte « aucun run vivant » hors de l\'arrêt', () => {
    const dir = lead('lead:\n  arret: "20:00"\nmoteur:\n  machines: []\n');
    const home = tempDir();
    ecrireEtat(home, { lances: [{ projet: 'p', lot: 'L1', machine: 'm', a: '2026-12-10T10:00:00Z', fini: '2026-12-10T11:00:00Z' }], refus: {}, trous: {}, questions: [], oublies: [], runsIgnores: [] });
    const etat = tempDir();
    const t1 = appel(dir, 'UserPromptSubmit', a(17), { home, etat })!;
    expect(t1).toMatch(/moteur : FINI non lu p:L1/);
    expect(t1).toMatch(/⚠ moteur : aucun run vivant/);
    const t2 = appel(dir, 'UserPromptSubmit', a(17, 5), { home, etat })!;
    expect(t2).not.toMatch(/FINI non lu/);
    expect(t2).toMatch(/aucun run vivant/);
    // dans la fenêtre d'arrêt, aucun run n'est attendu
    expect(appel(dir, 'UserPromptSubmit', a(21), { home, etat })).not.toMatch(/aucun run vivant/);
    // sans moteur: au dossier, rien du moteur
    expect(appel(lead(), 'UserPromptSubmit', a(17), { home })).not.toMatch(/moteur/);
  });

  it('par la CLI : l\'état de la session va sous CADENCE_HOME/heure, jamais dans le dossier temporaire', async () => {
    const dir = lead('lead:\n  arret: "19:30/20:00"\ngardes:\n  heure: on\n');
    const home = tempDir();
    const out: string[] = [];
    await run(['claude-hook', 'heure'], { cwd: dir, env: { CADENCE_HOME: home }, out: (l) => out.push(l), err: () => {}, now: () => a(17, 23),
      stdin: () => JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd: dir, session_id: 'abc' }) });
    expect(JSON.parse(out[0]!).hookSpecificOutput).toEqual({ hookEventName: 'UserPromptSubmit', additionalContext: expect.stringMatching(/il est 17:23/) });
    expect(existsSync(join(home, 'heure', 'cadence-heure-abc.json'))).toBe(true);
    expect(readdirSync(join(home, 'heure'))).toHaveLength(1);
  });
});
