// L897 : blue-fleet L7, 26-11 à 15 h 08 — « Error: Exit code 137 / killed <pid de l'enveloppe> » : un pkill -f de la session a tué sa propre enveloppe
// (sa ligne de commande porte tout le brief), run en echec. L898 (absorbé) : systemd-analyze --user verify a cassé le bus systemd de l'utilisateur.
// Un hook PreToolUse de chaque session de cadence run refuse ces commandes ; --liste nomme une session tuée par sa propre commande.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandeRefusee, commandeTueuse } from '../../scripts/commandes-hote.mjs';
import { cmdRun } from '../src/run/cli.js';
import { executerRun } from '../src/run/run.js';
import { HOOKS, HOTE } from '../src/socle.js';
import { depot } from './run-outils.js';

const SCRIPT = join(HOOKS, '..', '..', 'scripts', 'commandes-hote.mjs');
const raison = (c: string) => commandeRefusee(c)?.raison ?? null;
const jouer = (tool_name: string, tool_input: object) => spawnSync('node', [SCRIPT], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input }), encoding: 'utf8' });

describe('L897 : les commandes refusées', () => {
  it('par motif : pkill, killall, kill nourri par pgrep ou pidof, derrière un préfixe ou dans bash -c', () => {
    for (const c of ['pkill -f vite', 'pkill node', 'killall node', '/usr/bin/pkill -f "next dev"', 'kill $(pgrep -f vite)', 'kill -9 `pidof node`',
      'pgrep -f vite | xargs -r kill -9', 'env FOO=1 timeout 5 pkill x', 'nohup pkill -f x', 'npm run build && pkill -f serve', 'bash -c "killall node"'])
      expect(raison(c), c).toBe('motif');
  });

  it('vers un groupe : kill 0, -1, -<pgid>', () => {
    for (const c of ['kill 0', 'kill -9 -1', 'kill -- -1234', 'kill -s TERM -4321', 'kill -KILL 0']) expect(raison(c), c).toBe('groupe');
  });

  it('sur l\'hôte : sudo, systemctl qui change un état, systemd-analyze --user ou verify, arrêt de la machine', () => {
    for (const c of ['sudo apt install x', 'systemctl --user restart node-exporter', 'systemctl --user enable --now x.service', 'systemctl --user daemon-reload',
      'systemd-analyze --user verify x.service', 'systemd-analyze verify x.service', 'reboot'])
      expect(raison(c), c).toBe('hote');
  });

  it('passent : un pid connu, la lecture, et les mots cités sans être lancés', () => {
    for (const c of ['kill 1234', 'kill -TERM 1234', 'kill $!', 'kill %1', 'kill $(lsof -ti :3000)', 'lsof -ti :3000 | xargs kill', 'kill $(cat server.pid)', 'kill -l',
      'pgrep -fa vite', 'systemctl --user status x', 'systemctl --user list-units', 'systemd-analyze time', 'echo pkill -f x', 'grep -rn "pkill" src',
      'git commit -m "refuse pkill et sudo"', 'npx vitest run'])
      expect(raison(c), c).toBeNull();
  });
});

describe('L897 : suite de revue — les quatre trous du filtre', () => {
  it('majeur (:75) : un kill nourri par ps | grep, ou par un pgrep dans sh -c, est refusé comme pkill -f', () => {
    for (const c of ["ps aux | grep vite | awk '{print $2}' | xargs kill", 'kill $(ps -ef | grep node | awk \'{print $2}\')', 'sh -c "pgrep -f vite" | xargs kill -9'])
      expect(raison(c), c).toBe('motif');
    expect(raison('ps aux | grep vite')).toBeNull();
  });

  it('mineur (:75) : un pgrep lu dans une autre partie de la ligne ne nourrit pas un kill <pid>', () => {
    for (const c of ['pgrep -fa vite; kill 1234', 'pgrep -fa vite && kill $!', 'pgrep -f vite\nkill %1', 'npm run dev > log 2>&1 & pgrep -f vite || kill 12'])
      expect(raison(c), c).toBeNull();
    expect(raison('pgrep -fa vite; kill $(pgrep -f vite)')).toBe('motif');
  });

  it('mineur (:62) : kill vers un groupe en variable ou vers $PPID (la session) est refusé ; un signal en variable passe', () => {
    for (const c of ['kill -9 -$PGID', 'kill -- -$$', 'kill -TERM -$(ps -o pgid= $$)', 'kill $PPID', 'kill -9 ${PPID}']) expect(raison(c), c).toBe('groupe');
    expect(raison('kill -$SIG 1234')).toBeNull();
  });

  it('mineur (:19) : loginctl qui change un état, systemd-run, crontab hors -l et telinit touchent l\'hôte', () => {
    for (const c of ['loginctl kill-user sylvain', 'loginctl terminate-session 3', 'systemd-run --user sleep 1', 'crontab -r', 'telinit 0']) expect(raison(c), c).toBe('hote');
    for (const c of ['loginctl list-sessions', 'crontab -l']) expect(raison(c), c).toBeNull();
  });
});

describe('L897 : le hook', () => {
  it('refuse (code 2) et dit quoi faire à la place ; laisse passer le reste ; L1286 : refuse une entrée illisible', () => {
    const r = jouer('Bash', { command: 'kill $(pgrep -f vite)' });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('Refusé par cadence run (L897) : `kill $(pgrep -f vite)`');
    expect(r.stderr).toContain('kill $(lsof -ti :<port>)');
    const h = jouer('Bash', { command: 'systemd-analyze --user verify x.service' });
    expect([h.status, h.stderr]).toEqual([2, expect.stringContaining('la session n\'y touche pas')]);
    expect(jouer('Bash', { command: 'kill $!' }).status).toBe(0);
    expect(jouer('Read', { file_path: '/x' }).status).toBe(0);
    expect(spawnSync('node', [SCRIPT], { input: 'pas du json', encoding: 'utf8' }).status).toBe(2);
  });

  it('est posé sur Bash dans le socle de chaque session de cadence run', () => {
    expect(HOTE).toEqual({ matcher: 'Bash', hooks: [{ type: 'command', command: `node "${SCRIPT}"`, timeout: 30, onFailure: 'block' }] });
  });
});

const flux = (...commandes: string[]) => [JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
  ...commandes.map((command, i) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command } }] } }))].join('\n');

describe('L897 : --liste nomme une session tuée par sa propre commande', () => {
  it('commandeTueuse : la dernière commande Bash, quand elle tue (kill, pkill, killall…) ; null sinon', () => {
    expect(commandeTueuse(flux('npm test', 'pkill -f vite'))).toBe('pkill -f vite');
    expect(commandeTueuse(flux('pkill -f vite', 'npm test'))).toBeNull();
    expect(commandeTueuse(flux('kill 4242'))).toBe('kill 4242');
    expect(commandeTueuse(flux('git commit -m "kill"'))).toBeNull();
    expect(commandeTueuse('')).toBeNull();
  });

  it('le run en echec le dit au journal et à --liste, avec la reprise ; une session arrêtée sur une autre commande, non', async () => {
    const repo = depot(), l: string[] = [];
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: () => ({ stdout: flux('npm run dev &', 'pkill -f "Crée fait"'), code: 137 }), out: (x) => l.push(x) });
    expect(e.etat).toBe('echec');
    expect(e.tuee_par).toBe('pkill -f "Crée fait"');
    expect(l.join('\n')).toMatch(/cause d'arrêt \(.*\) : la session s'est arrêtée sur sa propre commande \(L897\) : pkill -f "Crée fait"/);
    const sortie: string[] = [];
    expect(await cmdRun(['--liste'], { cwd: repo, env: {}, now: () => new Date(), out: (x: string) => sortie.push(x), err: (x: string) => sortie.push(x) } as never)).toBe(0);
    expect(sortie.find((x) => x.startsWith(e.id))).toContain(`session tuée par sa propre commande (L897) : pkill -f "Crée fait" — reprendre : cadence run --reponse ${e.id} "reprends"`);
    const autre = executerRun({ repo: depot(), demande: 'x', exec: () => ({ stdout: flux('npm test'), code: 137 }), out: () => {} });
    expect([autre.etat, autre.tuee_par]).toEqual(['echec', undefined]);
  });
});
