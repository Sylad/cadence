import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { genre, mesurer, rendre } from '../scripts/suivi-lead.mjs';
import { tempDir } from './helpers.js';

// L996 : la mesure annoncée au plan, les appels de suivi du lead par heure (recup, --liste, tail), avant et après le panneau des machines.

const assistant = (timestamp: string, commandes: string[], extra: Record<string, unknown> = {}) => JSON.stringify({
  type: 'assistant', timestamp, ...extra,
  message: { role: 'assistant', content: [{ type: 'text', text: 'je regarde' }, ...commandes.map((command, i) => ({ type: 'tool_use', id: `t${i}`, name: i === 9 ? 'Monitor' : 'Bash', input: { command } }))] },
});

const TRANSCRIPT = [
  JSON.stringify({ type: 'user', timestamp: '2026-12-01T08:00:00Z', message: { role: 'user', content: 'go' } }),
  assistant('2026-12-01T08:00:00Z', ['v2/scripts/banc-mini-blue.sh recup', 'git status']),
  assistant('2026-12-01T08:30:00Z', ["ssh mini-blue-wsl 'cd ~/dev/cadence && cadence run --liste'"]),
  assistant('2026-12-01T09:00:00Z', ['tail -n 40 ../.cadence-run/cadence-1.log', 'cadence run --liste | tail -3']),
  // un sous-agent : ses appels ne sont pas ceux du lead
  assistant('2026-12-01T09:10:00Z', ['cadence run --liste'], { isSidechain: true }),
  assistant('2026-12-01T10:00:00Z', ['v2/scripts/banc-mini-blue.sh attendre', 'npx vitest run']),
  '{ pas du json',
].join('\n');

it('L996 — genre : recup (banc-mini-blue.sh recup|etat|attendre), --liste, tail ; une commande qui en cite deux compte pour le premier ; une autre, aucun', () => {
  expect(genre('v2/scripts/banc-mini-blue.sh etat')).toBe('recup');
  expect(genre("ssh h 'cadence run --liste'")).toBe('liste');
  expect(genre('cadence run --liste | tail -3')).toBe('liste');
  expect(genre('tail -f journal.log')).toBe('tail');
  expect(genre('cadence run --reponse 1 "ok"')).toBeNull();
  expect(genre('git log --tail')).toBeNull();
});

it('L996 — mesurer : les appels du lead sur la plage, par genre et par heure ; sans plage, l’écart entre le premier et le dernier appel', () => {
  const m = mesurer(TRANSCRIPT.split('\n'));
  expect(m).toMatchObject({ debut: '2026-12-01T08:00:00.000Z', fin: '2026-12-01T10:00:00.000Z', heures: 2, compte: { recup: 2, liste: 2, tail: 1 }, total: 5, parHeure: { recup: 1, liste: 1, tail: 0.5, total: 2.5 } });
  const borne = mesurer(TRANSCRIPT.split('\n'), { depuis: Date.parse('2026-12-01T08:15:00Z'), jusqu: Date.parse('2026-12-01T09:15:00Z') });
  expect(borne).toMatchObject({ heures: 1, compte: { recup: 0, liste: 2, tail: 1 }, total: 3, parHeure: { total: 3 } });
  expect(rendre(borne).split('\n')).toEqual([
    'appels de suivi du lead : 2026-12-01T08:15:00.000Z → 2026-12-01T09:15:00.000Z (1 h)',
    '  recup     0  0 / h',
    '  liste     2  2 / h',
    '  tail      1  1 / h',
    '  total     3  3 / h',
  ]);
  expect(mesurer([]).parHeure.total).toBeNull();
});

it('L996 — en ligne de commande : un dossier de transcripts, --depuis, --jusqu, --json ; une option inconnue est refusée (code 2)', () => {
  const dir = join(tempDir(), 'projets');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.jsonl'), TRANSCRIPT);
  writeFileSync(join(dir, 'b.txt'), assistant('2026-12-01T09:00:00Z', ['cadence run --liste']));
  const script = new URL('../scripts/suivi-lead.mjs', import.meta.url).pathname;
  const r = spawnSync(process.execPath, [script, dir, '--depuis', '2026-12-01T08:00:00Z', '--jusqu', '2026-12-01T12:00:00Z', '--json'], { encoding: 'utf8' });
  expect(r.status, r.stderr).toBe(0);
  expect(JSON.parse(r.stdout)).toMatchObject({ heures: 4, total: 5, parHeure: { total: 1.3 } });
  const refus = spawnSync(process.execPath, [script, dir, '--jour', 'x'], { encoding: 'utf8' });
  expect(refus.status).toBe(2);
  expect(refus.stderr).toMatch(/option inconnue : --jour/);
});
