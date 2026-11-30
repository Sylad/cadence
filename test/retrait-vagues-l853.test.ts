import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { addHold } from '../src/orchestrate/registry.js';
import { processStart } from '../src/proc.js';
import { slotsLine } from '../src/orchestrate/status.js';
import { run } from '../src/cli.js';
import { writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L853 (D-51, retrait des vagues R4, docs/etudes/retrait-vagues.md §4) : depuis L850, aucune vague ne peut plus tourner ; les gardes qui
// lisaient les vagues vivantes (registre `<CADENCE_HOME>/waves/<pid>.json`, lots ouverts d'une vague, verrou du dépôt tenu par une vague)
// sont retirées. Mesure de fin : plus aucun lecteur de liveWaves, waveLotsIn ni openWavesIn ; créneaux = plafond − lead hold − cadence run,
// et la ligne des créneaux de lead tour est identique hors vague.

const RACINE = join(import.meta.dirname, '..');
const NOW = new Date('2026-11-30T10:00:00Z');

/** Les fichiers .ts sous `dir` (récursif). */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const children: ChildProcess[] = [];
afterEach(() => {
  for (const c of children.splice(0)) c.kill();
});

/** Un processus vivant, que le registre jugeait « vague vivante » quand son pid était inscrit dans waves/. */
function living(): number {
  const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  children.push(c);
  return c.pid!;
}

/** Inscrit au format d'avant L850 une vague vivante dans `<home>/waves/` : un reste qu'aucun lecteur ne doit plus compter. */
function resteDeVague(home: string, cwd: string): void {
  const pid = living();
  mkdirSync(join(home, 'waves'), { recursive: true });
  writeFileSync(join(home, 'waves', `${pid}.json`), JSON.stringify({ pid, wave: 'w-ancienne', started: NOW.toISOString(), cwd, repos: [join(cwd, 'a'), join(cwd, 'b')], cap: 3, lanes: 2, start: processStart(pid) ?? undefined }));
}

function withHome<T>(f: (home: string, dir: string) => T): T {
  const dir = tempDir(), home = join(dir, 'home'), before = process.env.CADENCE_HOME;
  process.env.CADENCE_HOME = home;
  try {
    return f(home, dir);
  } finally {
    if (before === undefined) delete process.env.CADENCE_HOME;
    else process.env.CADENCE_HOME = before;
  }
}

describe('retrait des vagues R4 (L853) : plus aucune garde ne lit les vagues vivantes', () => {
  it('mesure de fin — aucun lecteur de liveWaves, waveLotsIn, openWavesIn (ni openLotsIn, mainTreeWorkers), ni du dossier waves/ du registre, dans src/ et v2/src/', () => {
    const lecteurs = [...sources(join(RACINE, 'src')), ...sources(join(RACINE, 'v2', 'src'))].flatMap((f) => {
      const texte = readFileSync(f, 'utf8');
      const cites = ['liveWaves', 'waveLotsIn', 'openWavesIn', 'openLotsIn', 'mainTreeWorkers'].filter((n) => new RegExp(`\\b${n}\\b`).test(texte));
      if (/join\([^)]*['"]waves['"]/.test(texte)) cites.push("join(…, 'waves')");
      return cites.map((n) => `${relative(RACINE, f)}: ${n}`);
    });
    expect(lecteurs).toEqual([]);
  });

  it('créneaux = plafond − lead hold − cadence run : un reste de vague « vivante » au registre ne prend plus aucun créneau', () => {
    withHome((home, dir) => {
      resteDeVague(home, dir);
      addHold(home, 'qa', 30, NOW);
      writeRun(home, dir, 'run-1');
      expect(slotsLine(3, NOW)).toEqual({ line: 'vagues en cours : 0 · sessions en cours : 1 · runs cadence run : 1 (proj run-1) · sessions du lead : 1 (qa) · créneaux libres : 1 sur 3', free: 1 });
    });
  });

  it('contrat — hors vague, la ligne des créneaux est celle d\'avant R4, caractère pour caractère (plafond du lead compris)', () => {
    withHome((home, dir) => {
      expect(slotsLine(3, NOW).line).toBe('vagues en cours : 0 · sessions en cours : 0 · créneaux libres : 3 sur 3');
      addHold(home, 'correctif-L12', 30, NOW);
      expect(slotsLine(3, NOW, 5).line).toBe('vagues en cours : 0 · sessions en cours : 0 · sessions du lead : 1 (correctif-L12) · créneaux libres : 2 sur 3 (plafond du lead, réglage 5)');
      writeRun(home, dir, 'run-2');
      writeRun(home, dir, 'run-3');
      expect(slotsLine(2, NOW).line).toBe('vagues en cours : 0 · sessions en cours : 2 · runs cadence run : 2 (proj run-2, proj run-3) · sessions du lead : 1 (correctif-L12) · créneaux libres : 0 sur 2');
    });
  });

  it('claude-hook retour : les refus de cadence orchestrate (retiré) ne rendent plus de geste ; un 137 de cadence orchestrate dit de relancer, sans reprise de vague', async () => {
    const hook = async (stdin: string) => {
      const out: string[] = [];
      await run(['claude-hook', 'retour'], { cwd: process.cwd(), env: {}, out: (l) => out.push(l), err: () => {}, now: () => NOW, stdin: () => stdin });
      return out.join('\n');
    };
    const post = (command: string, stdout: string) => JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, tool_response: { stdout, stderr: '' } });
    for (const refus of [
      'cadence : une orchestration y est déjà en cours (w1, pid 42)',
      "le lot n'est pas rendu à l'étape d'intégration (doing)",
      'la vague w1 tourne encore (pid 7)',
      'a:L1 : lot déjà dans la vague w1',
      'a:L1 : le budget restant de la vague (1000 tokens) ne tient pas le budget du lot (50000)',
    ]) expect(await hook(post('cadence deliver', refus)), refus).toBe('');
    const killed = await hook(JSON.stringify({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'cadence orchestrate a:L1 --wave w9' }, error: 'Exit code 137' }));
    expect(killed).not.toContain('--resume');
    expect(killed).toContain('relancer la même commande en tâche de fond');
  });
});
