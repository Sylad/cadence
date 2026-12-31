import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { avecRefusCadence } from '../../scripts/commandes-du-brief.mjs';
import { HOOKS, reglagesRun } from '../src/socle.js';

// L1286 : les réglages que cadence run écrit à ses sessions. Une garde introuvable, plantée ou trop lente refuse (onFailure, hooks.md de Claude Code).
interface Hook { command: string; timeout?: number; onFailure?: string }
type Reglages = { hooks: { PreToolUse: { hooks: Hook[] }[] } };
const lus = (r: unknown) => (r as Reglages).hooks.PreToolUse.flatMap((g) => g.hooks);
const brief = (f: string) => lus(JSON.parse(readFileSync(join(HOOKS, '..', 'briefs', f), 'utf8').replaceAll('{{HOOKS}}', HOOKS)));
const DU_RUN = ['premier-plan', 'captures-hors-depot', 'commandes-hote', 'cadence-permise'];
const duRun = () => lus(avecRefusCadence(reglagesRun(tmpdir()) as never, HOOKS));

describe('L1286 — les gardes d\'une session de cadence run', () => {
  it('chacune porte onFailure: block et 30 s ; celles du run sont les quatre attendues', () => {
    const run = duRun();
    for (const n of DU_RUN) expect(run.some((h) => h.command.includes(`${n}.mjs`)), n).toBe(true);
    for (const h of [...run, ...brief('settings-sequence-v2.json'), ...brief('settings-banc.json')]) expect(h, h.command).toMatchObject({ timeout: 30, onFailure: 'block' });
  });

  it('une garde introuvable sort en erreur, jamais en 0 ; une entrée vide ou tronquée est refusée (code 2) avec sa cause', () => {
    for (const h of [...duRun(), ...brief('settings-sequence-v2.json'), ...brief('settings-banc.json')]) {
      const jouer = (c: string, input: string) => spawnSync('sh', ['-c', c], { input, encoding: 'utf8' });
      expect(jouer(h.command.replace('.mjs', '-absent.mjs'), '{}').status, h.command).not.toBe(0);
      for (const input of ['', '{"tool_name":"Bash","tool_in']) {
        const r = jouer(h.command, input);
        expect(r.status, h.command).toBe(2);
        expect(r.stderr).toMatch(/JSON/);
      }
    }
  });
});
