import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { dansArret, readLeadReprise } from '../src/lead/arret.js';
import { tempDir } from './helpers.js';

// L922/t2 (H2, R5) : la garde d'arrêt à heure fixe refuse un lancement entre la dernière échéance de lead.arret et lead.reprise.
const a = (h: number, m = 0) => new Date(2026, 11, 10, h, m);

function dossier(yaml = 'lead:\n  arret: "19:30/20:00"\n'): string {
  const dir = tempDir();
  writeFileSync(join(dir, 'cadence.yaml'), yaml.includes('gardes:') ? yaml : `${yaml}gardes:\n  arret: on\n`);
  return dir;
}

async function hook(dir: string, now: Date, input: Record<string, unknown>, tool = 'Bash', env: NodeJS.ProcessEnv = {}) {
  const out: string[] = [];
  await run(['claude-hook', 'arret'], {
    cwd: dir, env, out: (l) => out.push(l), err: () => {}, now: () => now,
    stdin: () => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, cwd: dir, tool_input: input }),
  });
  return out.join('\n');
}
const refuse = (out: string) => {
  const o = JSON.parse(out).hookSpecificOutput;
  expect(o.permissionDecision).toBe('deny');
  return o.permissionDecisionReason as string;
};

describe('L922/t2 — la fenêtre d\'arrêt', () => {
  it('de la dernière échéance à la reprise ; minuit ne couvre que la nuit', () => {
    expect(dansArret([1170, 1200], 360, a(19, 59))).toBe(false);
    expect(dansArret([1170, 1200], 360, a(20, 0))).toBe(true);
    expect(dansArret([1170, 1200], 360, a(23, 30))).toBe(true);
    expect(dansArret([1170, 1200], 360, a(5, 59))).toBe(true);
    expect(dansArret([1170, 1200], 360, a(6, 0))).toBe(false);
    expect(dansArret([1440], 360, a(23, 59))).toBe(false);
    expect(dansArret([1440], 360, a(0, 10))).toBe(true);
    expect(dansArret([], 360, a(23))).toBe(false);
  });

  it('lead.reprise : 06:00 par défaut, une heure posée, une valeur refusée en nommant la clé', () => {
    expect(readLeadReprise(dossier())).toBe(360);
    expect(readLeadReprise(dossier('lead:\n  arret: "20:00"\n  reprise: "07:30"\n'))).toBe(450);
    expect(() => readLeadReprise(dossier('lead:\n  reprise: "7h"\n'))).toThrow(/lead\.reprise/);
    expect(() => readLeadReprise(dossier('lead:\n  reprise: "00:00"\n'))).toThrow(/lead\.reprise/);
  });
});

describe('L922/t2 — le hook arret', () => {
  it.each([
    'cadence run "ajoute un bouton"',
    'cd ../x && cadence run --reponse 123-4 "reprends"',
    'cadence moteur passe',
    'cadence deliver',
    'raf deliver',
    'cadence local start L3',
    'claude -p "fais ceci"',
  ])('refuse « %s » à 20:05', async (command) => {
    const r = refuse(await hook(dossier(), a(20, 5), { command }));
    expect(r).toMatch(/il est 20:05/);
    expect(r).toMatch(/de 20:00 à 06:00/);
    expect(r).toContain('CADENCE_ACCORD_ARRET');
  });

  it.each([
    'cadence run --liste',
    'cadence run --clore 123-4',
    'cadence lead tour',
    'cadence deliver --dry-run',
    'raf done L3',
    'cadence session close',
    'claude --version',
  ])('laisse passer la lecture ou la clôture « %s » à 20:05', async (command) => {
    expect(await hook(dossier(), a(20, 5), { command })).toBe('');
  });

  it('refuse un sous-agent (Agent et Task) dans la fenêtre, le laisse passer avec le mot convenu dans sa consigne', async () => {
    const dir = dossier();
    expect(refuse(await hook(dir, a(22), { subagent_type: 'Explore', prompt: 'lis' }, 'Agent'))).toMatch(/un sous-agent/);
    expect(refuse(await hook(dir, a(22), { prompt: 'lis' }, 'Task'))).toMatch(/un sous-agent/);
    expect(await hook(dir, a(22), { prompt: 'lis CADENCE_ACCORD_ARRET' }, 'Agent')).toBe('');
  });

  it('laisse passer : avant l\'arrêt, après la reprise, avec le mot convenu, sans lead.arret, une valeur refusée, gardes.arret: off, une session de run', async () => {
    const cmd = { command: 'cadence run "x"' };
    expect(await hook(dossier(), a(19, 59), cmd)).toBe('');
    expect(await hook(dossier(), a(6, 0), cmd)).toBe('');
    expect(await hook(dossier(), a(20, 5), { command: 'CADENCE_ACCORD_ARRET=1 cadence run "x"' })).toBe('');
    expect(await hook(dossier('plan:\n  files: []\n'), a(20, 5), cmd)).toBe('');
    expect(await hook(dossier('lead:\n  arret: "vingt heures"\n'), a(20, 5), cmd)).toBe('');
    expect(await hook(dossier('lead:\n  arret: "19:30/20:00"\ngardes:\n  arret: off\n'), a(20, 5), cmd)).toBe('');
    expect(await hook(dossier(), a(20, 5), cmd, 'Bash', { CADENCE_ORCHESTRATED: 'run-1' })).toBe('');
    // la reprise posée plus tard : à 06:30 c'est encore l'arrêt
    expect(refuse(await hook(dossier('lead:\n  arret: "20:00"\n  reprise: "07:00"\n'), a(6, 30), cmd))).toMatch(/de 20:00 à 07:00/);
  });

  it('revue L922/t13 : sans gardes.arret: on, rien n\'est refusé, même avec lead.arret et dans la fenêtre', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'cadence.yaml'), 'lead:\n  arret: "19:30/20:00"\n');
    expect(await hook(dir, a(22), { command: 'cadence run "x"' })).toBe('');
    expect(await hook(dir, a(22), { subagent_type: 'Explore', prompt: 'lis' }, 'Agent')).toBe('');
  });

  it('un projet sans clé gardes: suit celle de son dossier de lead ; la sienne prime', async () => {
    const lead = dossier('lead:\n  arret: "18:30"\npriority: []\n');
    const projet = join(lead, 'app');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(projet);
    writeFileSync(join(projet, 'cadence.yaml'), 'porte:\n  test: vitest\n');
    expect(refuse(await hook(projet, a(18, 45), { command: 'cadence run "x"' }))).toMatch(/de 18:30/);
    writeFileSync(join(projet, 'cadence.yaml'), 'gardes:\n  arret: off\n');
    expect(await hook(projet, a(18, 45), { command: 'cadence run "x"' })).toBe('');
  });

  it('lit lead.arret dans le dossier du lead au-dessus du projet', async () => {
    const lead = dossier('lead:\n  arret: "18:30"\npriority: []\n');
    const projet = join(lead, 'projet');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(projet);
    expect(refuse(await hook(projet, a(18, 45), { command: 'cadence run "x"' }))).toMatch(/de 18:30 à 06:00/);
  });
});
