import { describe, expect, it } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { run } from '../src/cli.js';
import { tempDir } from './helpers.js';

// L1223 (issue #86, compte pro, 17-12) : le mod cadence-hud avait cessé de publier vers 14:48 ; à 17:25 `cadence session context` disait
// « contexte illisible — … périmé (9446 s) ; à traiter comme au seuil » : le lead arrêtait d'enchaîner sans que rien dise pourquoi, et
// rien ne disait que `/reload-plugins` rétablissait tout. Un chiffre périmé se distingue désormais d'un seuil atteint.

const NOW = '2026-12-17T17:25:00';
const at = new Date(NOW).getTime();

async function ctxRun(dir: string, home: string, extra: string[] = [], env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(['session', 'context', ...extra], { cwd: dir, env: { CADENCE_HOME: home, ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(NOW) });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

function publish(home: string, id: string, body: Record<string, unknown>) {
  mkdirSync(join(home, 'hud-context'), { recursive: true });
  writeFileSync(join(home, 'hud-context', `${id}.json`), JSON.stringify(body));
}

describe('session context : chiffre périmé ≠ seuil atteint (L1223, #86)', () => {
  it('R1 — le cas du 17-12 : sa propre session muette depuis 9446 s → « module cadence-hud muet depuis 9446 s », /reload-plugins, pas le seuil', async () => {
    const home = tempDir();
    const dir = tempDir();
    publish(home, 'lead', { cwd: dir, percent: 31, tokens: 62_000, window: 200_000, at: at - 9_446_000 });
    const r = await ctxRun(dir, home, [], { CLAUDE_CODE_SESSION_ID: 'lead' });
    expect(r.code).toBe(2); // sans chiffre frais, rien ne s'enchaîne
    expect(r.out).toBe('');
    expect(r.err).toContain('chiffre périmé, module cadence-hud muet depuis 9446 s dans cette session → /reload-plugins');
    expect(r.err).toContain("ce n'est pas le seuil atteint");
    expect(r.err).toContain('dernier chiffre il y a 9446 s : ctx 31 % (62000/200000) ; seuil 120000 tokens : sous le seuil à ce moment-là');
    expect(r.err).not.toContain('à traiter comme au seuil');
  });

  it('R2 — un vrai seuil atteint (chiffre frais) se lit en code 0 « atteint », sans /reload-plugins', async () => {
    const home = tempDir();
    const dir = tempDir();
    publish(home, 'lead', { cwd: dir, percent: 70, tokens: 140_000, window: 200_000, at: at - 3_000 });
    const r = await ctxRun(dir, home, [], { CLAUDE_CODE_SESSION_ID: 'lead' });
    expect(r.code).toBe(0);
    expect(r.out).toBe('ctx 70 % (140000/200000)\nseuil 120000 tokens : atteint');
    expect(r.err).not.toContain('reload-plugins');
  });

  it('R3 — périmé avec un dernier chiffre déjà au-dessus du seuil : le message le dit, sans changer la cause', async () => {
    const home = tempDir();
    const dir = tempDir();
    publish(home, 'lead', { cwd: dir, percent: 70, tokens: 140_000, window: 200_000, at: at - 300_000 });
    const r = await ctxRun(dir, home, [], { CLAUDE_CODE_SESSION_ID: 'lead' });
    expect(r.code).toBe(2);
    expect(r.err).toContain('module cadence-hud muet depuis 300 s');
    expect(r.err).toContain('seuil 120000 tokens : atteint à ce moment-là');
  });

  it('R4 — une autre session (désignée par --session, ou la seule du dossier sans variable) peut être close : le message ne dit pas « cette session »', async () => {
    const home = tempDir();
    const dir = tempDir();
    publish(home, 'autre', { cwd: dir, percent: 20, tokens: 40_000, window: 200_000, at: at - 600_000 });
    for (const r of [
      await ctxRun(dir, home, ['--session', 'autre'], { CLAUDE_CODE_SESSION_ID: 'lead' }),
      await ctxRun(dir, home, ['--session', 'autre']),
      await ctxRun(dir, home),
    ]) {
      expect(r.code).toBe(2);
      expect(r.err).toContain('chiffre périmé, la session lue ne publie plus depuis 600 s (close, ou son module cadence-hud muet');
      expect(r.err).not.toContain('dans cette session');
    }
  });

  it('R5 — --session qui nomme sa propre session (la variable) : la sienne, donc « cette session »', async () => {
    const home = tempDir();
    const dir = tempDir();
    publish(home, 'lead', { cwd: dir, percent: 20, tokens: 40_000, window: 200_000, at: at - 600_000 });
    const r = await ctxRun(tempDir(), home, ['--session', 'lead'], { CLAUDE_CODE_SESSION_ID: 'lead' });
    expect(r.err).toContain('muet depuis 600 s dans cette session → /reload-plugins');
  });

  it('R6 — les autres refus restent ce qu’ils sont : jamais « périmé » pour un fichier absent, incomplet ou illisible, même vieux', async () => {
    const home = tempDir();
    const dir = tempDir();
    const absent = await ctxRun(dir, home, [], { CLAUDE_CODE_SESSION_ID: 'lead' });
    expect(absent.err).toContain('contexte illisible');
    expect(absent.err).not.toContain('périmé');
    // incomplet ET vieux : l'incomplet se dit, pas un dernier chiffre qui n'existe pas
    publish(home, 'lead', { cwd: dir, percent: 20, window: 200_000, at: at - 600_000 });
    const incomplete = await ctxRun(dir, home, [], { CLAUDE_CODE_SESSION_ID: 'lead' });
    expect(incomplete.err).toContain('incomplet');
    expect(incomplete.err).not.toContain('muet');
    writeFileSync(join(home, 'hud-context', 'lead.json'), '{pas du json');
    const unreadable = await ctxRun(dir, home, [], { CLAUDE_CODE_SESSION_ID: 'lead' });
    expect(unreadable.err).toContain('illisible');
    expect(unreadable.err).not.toContain('muet');
  });

  it('R7 — à la borne : 120 s est frais, 121 s périmé ; un seuil illisible laisse le dernier chiffre sans verdict', async () => {
    const home = tempDir();
    const dir = tempDir();
    publish(home, 'lead', { cwd: dir, percent: 20, tokens: 40_000, window: 200_000, at: at - 120_000 });
    expect((await ctxRun(dir, home, [], { CLAUDE_CODE_SESSION_ID: 'lead' })).code).toBe(0);
    publish(home, 'lead', { cwd: dir, percent: 20, tokens: 40_000, window: 200_000, at: at - 121_000 });
    expect((await ctxRun(dir, home, [], { CLAUDE_CODE_SESSION_ID: 'lead' })).err).toContain('muet depuis 121 s');
    writeFileSync(join(dir, 'cadence.yaml'), 'lead:\n  contextThreshold: -3\n');
    const r = await ctxRun(dir, home, [], { CLAUDE_CODE_SESSION_ID: 'lead' });
    expect(r.code).toBe(2);
    expect(r.err).toContain('dernier chiffre il y a 121 s : ctx 20 % (40000/200000))');
    expect(r.err).not.toContain('à ce moment-là');
  });

  it('R8 — un fichier de plus de 24 h est supprimé avec le verrou que le script d’écriture pose à côté', async () => {
    const home = tempDir();
    const dir = tempDir();
    publish(home, 'vieille', { cwd: dir, percent: 1, tokens: 1, window: 2, at: at - 25 * 3600_000 });
    writeFileSync(join(home, 'hud-context', 'vieille.lock'), '');
    publish(home, 'lead', { cwd: dir, percent: 1, tokens: 1, window: 2, at: at - 1_000 });
    writeFileSync(join(home, 'hud-context', 'lead.lock'), '');
    await ctxRun(dir, home, [], { CLAUDE_CODE_SESSION_ID: 'lead' });
    expect(existsSync(join(home, 'hud-context', 'vieille.json'))).toBe(false);
    expect(existsSync(join(home, 'hud-context', 'vieille.lock'))).toBe(false);
    expect(existsSync(join(home, 'hud-context', 'lead.lock'))).toBe(true);
  });
});

describe('le script d’écriture du contexte : une écriture en retard n’écrase pas une plus récente (L1223)', () => {
  const source = readFileSync(new URL('../plugins/cadence-hud/hooks/collect.ts', import.meta.url), 'utf8');
  const writer = /CONTEXT_WRITER = `([^`]*)`/.exec(source)![1]!;
  const write = (home: string, body: Record<string, unknown>) =>
    execFileSync('python3', ['-I', '-c', writer, JSON.stringify({ session: 's', cwd: '/d', percent: 1, tokens: 1, window: 2, ...body })], {
      env: { ...process.env, CADENCE_HOME: home },
    });
  const read = (home: string) => JSON.parse(readFileSync(join(home, 'hud-context', 's.json'), 'utf8')) as { at: number; percent: number };

  it('W1 — plus ancien que le fichier : refusé ; plus récent ou égal : écrit', () => {
    const home = tempDir();
    const now = Date.now();
    write(home, { at: now, percent: 50 });
    write(home, { at: now - 10_000, percent: 10 }); // la réponse d'un rafraîchissement resté bloqué
    expect(read(home)).toMatchObject({ at: now, percent: 50 });
    write(home, { at: now, percent: 51 });
    expect(read(home).percent).toBe(51);
    write(home, { at: now + 5_000, percent: 60 });
    expect(read(home)).toMatchObject({ at: now + 5_000, percent: 60 });
  });

  it('W2 — un fichier daté de plus d’1 min après l’horloge (horloge revenue en arrière) ne retient rien', () => {
    const home = tempDir();
    const now = Date.now();
    write(home, { at: now + 3_600_000, percent: 99 });
    write(home, { at: now, percent: 30 });
    expect(read(home)).toMatchObject({ at: now, percent: 30 });
  });

  it('W3 — un fichier illisible, sans `at` ou d’une autre forme est remplacé', () => {
    const home = tempDir();
    const now = Date.now();
    mkdirSync(join(home, 'hud-context'), { recursive: true });
    for (const old of ['{pas du json', '{"percent": 3}', '[1, 2]', '{"at": "hier"}']) {
      writeFileSync(join(home, 'hud-context', 's.json'), old);
      write(home, { at: now, percent: 40 });
      expect(read(home)).toMatchObject({ at: now, percent: 40 });
    }
  });

  it('W4 — douze écritures lancées ensemble, dans le désordre : le fichier garde la plus récente', async () => {
    const home = tempDir();
    const now = Date.now();
    const ats = [7, 2, 11, 0, 5, 9, 1, 10, 3, 8, 4, 6].map((i) => now - 60_000 + i * 1_000);
    await Promise.all(
      ats.map((a) =>
        promisify(execFile)('python3', ['-I', '-c', writer, JSON.stringify({ session: 's', cwd: '/d', percent: a % 97, tokens: 1, window: 2, at: a })], {
          env: { ...process.env, CADENCE_HOME: home },
        }),
      ),
    );
    expect(read(home).at).toBe(Math.max(...ats));
  });
});
