import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { refusProcessus, PROCESSUS_SYSTEME, type Processus } from '../src/gardes/processus.js';
import { tempDir } from './helpers.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// L922/t4 (H1) : le refus d'arrêter un processus par son nom, par son port, ou en visant la session elle-même.
const aucun: Processus = { ancetres: () => [], estClaude: () => false };
// une session : le hook (500), son shell (400, groupe 400), Claude Code (300, groupe 300)
const session: Processus = { ancetres: () => [{ pid: 500, pgid: 400 }, { pid: 400, pgid: 400 }, { pid: 300, pgid: 300 }], estClaude: (pid) => pid === 777 };

async function hook(command: string, cwd = tempDir(), extra: Record<string, unknown> = {}) {
  const out: string[] = [];
  const code = await run(['claude-hook', 'processus'], {
    cwd, env: {}, out: (l) => out.push(l), err: () => {}, now: () => new Date(),
    stdin: () => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, tool_input: { command }, ...extra }),
  });
  return { code, out: out.join('\n') };
}

describe('L922/t4 — garde processus', () => {
  it.each([
    ['pkill -f vite', /pkill/],
    ['killall node', /killall/],
    ['/usr/bin/pkill node', /pkill/],
    ['while pgrep -f "npm run dev" >/dev/null; do sleep 1; done', /pgrep -f/],
    ['kill $(pgrep -af serveur)', /pgrep -f/],
    ['pgrep --full serveur', /pgrep -f/],
    ['fuser -k 3000/tcp', /fuser -k/],
    ['fuser -vk 3000/tcp', /fuser -k/],
    ['kill $(lsof -t -i:3000)', /lecture de port/],
    ['lsof -ti:5173 | xargs kill -9', /lecture de port/],
    ['PID=$(lsof -t -i:3000); kill -9 $PID', /lecture de port/],
    ['for p in $(ss -ltnp | awk \'{print $6}\'); do kill "$p"; done', /lecture de port/],
    ['lsof -t -i:3000 | while read p; do kill ${p}; done', /lecture de port/],
    ['pgrep -f x | xargs pkill', /pgrep -f|pkill/],
  ])('refuse « %s »', (command, raison) => {
    const r = refusProcessus(command, aucun);
    expect(r).toMatch(/^refusé : /);
    expect(r).toMatch(raison);
    expect(r).toContain('kill -- -<numéro>');
  });

  it.each([
    'pgrep node',
    'pgrep -l node',
    'pgrep -u sylad vite',
    'kill 4242',
    'kill -- -4242',
    'kill -TERM -- -4243',
    'lsof -i:3000',
    'ss -ltnp',
    'fuser 3000/tcp',
    'echo "pkill est refusé" > note.txt',
    'git log --grep=killall',
  ])('laisse passer « %s »', (command) => {
    expect(refusProcessus(command, session)).toBeNull();
  });

  it('refuse le kill d\'un ancêtre de la commande, d\'un processus Claude Code et du groupe de la session ; laisse le groupe lancé à part', () => {
    expect(refusProcessus('kill 300', session)).toMatch(/session elle-même/);
    expect(refusProcessus('kill -9 400', session)).toMatch(/session elle-même/);
    expect(refusProcessus('kill 777', session)).toMatch(/Claude Code/);
    expect(refusProcessus('kill -- -300', session)).toMatch(/groupe de processus de la session/);
    expect(refusProcessus('kill -- -400', session)).toMatch(/groupe de processus/);
    expect(refusProcessus('kill -- -4242', session)).toBeNull();
    expect(refusProcessus('kill 778', session)).toBeNull();
  });

  it('lecture système : le pid du processus de test est un ancêtre (Linux)', () => {
    if (process.platform !== 'linux') return;
    expect(PROCESSUS_SYSTEME.ancetres().some((a) => a.pid === process.pid)).toBe(true);
    expect(refusProcessus(`kill ${process.pid}`)).toMatch(/session elle-même/);
  });

  it('revue L922/t13 : lire un port et arrêter un pid écrit en clair dans la même commande n\'a pas de lien, permis', () => {
    expect(refusProcessus('ss -ltnp | grep 3000 && kill 1234', aucun)).toBeNull();
    expect(refusProcessus('lsof -i:3000; kill -- -4242', aucun)).toBeNull();
    expect(refusProcessus('kill 4242; netstat -tlnp', aucun)).toBeNull();
    expect(refusProcessus('PID=$(cat serveur.pid); lsof -i:3000; kill $PID', aucun)).toBeNull();
  });

  it('revue L922/t13 : sans clé gardes: (ou sans processus: on), le hook ne refuse rien', async () => {
    const dir = tempDir();
    expect((await hook('pkill -f vite', dir)).out).toBe('');
    writeFileSync(join(dir, 'cadence.yaml'), 'porte:\n  test: vitest\n');
    expect((await hook('pkill -f vite', dir)).out).toBe('');
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  heure: on\n');
    expect((await hook('pkill -f vite', dir)).out).toBe('');
  });

  it('le hook répond deny en JSON, se tait pour une commande permise, et s\'éteint par gardes.processus: off', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  processus: on\n');
    const r = await hook('pkill -f vite', dir);
    expect(r.code).toBe(0);
    const o = JSON.parse(r.out).hookSpecificOutput;
    expect(o).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' });
    expect(o.permissionDecisionReason).toMatch(/pkill/);
    expect((await hook('pgrep node', dir)).out).toBe('');
    // un sous-agent tue aussi bien qu'une session : il est refusé de même
    expect((await hook('pkill node', dir, { agent_id: 'a1' })).out).toMatch(/deny/);
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  processus: off\n');
    expect((await hook('pkill -f vite', dir)).out).toBe('');
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  processus: on\n');
    expect((await hook('pkill -f vite', dir)).out).toMatch(/deny/);
  });
});
