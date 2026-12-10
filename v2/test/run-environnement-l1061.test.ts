// L1061 (suite de L1057, revue Codex du 04-12) : Ctrl-C pendant le npm ci du lancement d'un run. Le terminal envoie SIGINT à tout le groupe (le run et
// npm) ; avant, le run mourait là : état « en-cours » sur disque, worktree et branche laissés, et --liste disait « reprendre : cadence run --reponse »
// vers une session qui n'a jamais existé. Maintenant : run refusé au lancement (0 $, ni worktree ni branche), geste « relancer la même commande ».
// Un lanceur tué sans pouvoir rien écrire (kill -9) laisse l'état du lancement : --liste et --reponse disent de relancer, --clore le retire.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Etat } from '../src/run/run.js';
import { cmdRun } from '../src/run/cli.js';
import { depot, git, sortieProcessus } from './run-outils.js';
import { dossierTemp } from './temp.js';

const FOND = join(import.meta.dirname, 'fond');
const verrou = (deps: Record<string, string>) => JSON.stringify({ lockfileVersion: 3, packages: {
  '': { name: 'x', dependencies: Object.fromEntries(Object.keys(deps).map((n) => [n, `^${deps[n]}`])) },
  ...Object.fromEntries(Object.entries(deps).map(([n, v]) => [`node_modules/${n}`, { version: v }])) } });

/** Monorepo : la racine installe yaml 2.8.2 (node_modules ignoré) ; frontend, sans node_modules, verrouille yaml 2.9.0 : le lancement y joue npm ci. */
function monorepo(): string {
  const repo = depot('test -f fait.txt');
  writeFileSync(join(repo, 'package-lock.json'), verrou({ yaml: '2.8.2' }));
  mkdirSync(join(repo, 'node_modules', 'yaml'), { recursive: true });
  writeFileSync(join(repo, 'node_modules', 'yaml', 'package.json'), JSON.stringify({ version: '2.8.2' }));
  mkdirSync(join(repo, 'frontend'));
  writeFileSync(join(repo, 'frontend', 'package-lock.json'), verrou({ yaml: '2.9.0' }));
  git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'monorepo');
  return repo;
}

/**
 * `cadence run x` dans un vrai processus, chef de son groupe (comme au terminal) ; le faux npm joue `signal` (« kill -INT 0 » : Ctrl-C, tout le
 * groupe ; « kill -KILL $PPID » : le lanceur tué net), un claude qui échoue s'il était appelé.
 */
const lancer = async (repo: string, signal: string) => {
  const bin = dossierTemp('l1061-bin-');
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "claude appelé" >&2; exit 3\n', { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nmkdir -p node_modules && touch node_modules/partiel\n${signal}\nsleep 5\n`, { mode: 0o755 });
  // L1048 (revue du 10-12) : sortie lue tubes fermés ('close'), pas sur 'exit' qui peut précéder la dernière ligne (« relance la même commande… ») sous
  // charge. Mesuré le 10-12 : le cas kill -9 n'attend pas le sleep 5 du faux npm (test en 0,4 s) ; s'il tenait les tubes, ce serait 5 s sous un plafond de 60 s.
  const r = await sortieProcessus(spawn(process.execPath, ['--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs'), 'run', 'x'],
    { cwd: repo, detached: true, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } }));
  return { sortie: r.sortie + r.err, code: r.code, sig: r.sig };
};

const etatDuRun = (repo: string): Etat => { const d = join(dirname(repo), '.cadence-run'); return JSON.parse(readFileSync(join(d, readdirSync(d).find((f) => f.endsWith('.json'))!), 'utf8')) as Etat; };
const appel = async (repo: string, a: string[]) => { const sortie: string[] = []; const code = await cmdRun(a, { cwd: repo, env: {}, now: () => new Date(), out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l) } as never); return { code, sortie: sortie.join('\n') }; };

describe('L1061 : Ctrl-C pendant le npm ci du lancement', { timeout: 60_000 }, () => {
  it('SIGINT au groupe : run refusé à 0 $, ni worktree ni branche, geste « relancer » ; --liste et --reponse le disent', async () => {
    const repo = monorepo(), r = await lancer(repo, 'kill -INT 0');
    expect(r.code, r.sortie).toBe(1);
    expect(r.sortie).not.toContain('claude appelé');
    const e = etatDuRun(repo);
    expect(e).toMatchObject({ etat: 'environnement-perime', cout_usd: 0, perime_au_lancement: true, interrompu_au_lancement: true });
    expect(e.lancement).toBeUndefined();
    expect(e.detail).toContain('npm ci interrompu pendant la vérification de l\'environnement : aucune session lancée (0 $), worktree et branche retirés');
    expect(e.detail).toContain('relance la même commande cadence run');
    expect(e.detail).not.toMatch(/cadence run --reponse \S+ /);
    expect(r.sortie).toContain('relance la même commande cadence run');
    expect(existsSync(e.worktree)).toBe(false);
    expect(git(repo, 'branch', '--list', e.branche)).toBe('');
    expect(existsSync(join(repo, 'frontend', 'node_modules'))).toBe(false); // l'installation partielle retirée
    const l = await appel(repo, ['--liste']);
    expect(l.sortie).toContain(`${e.id}  environnement-perime (L1061 : npm ci interrompu au lancement, aucune session, 0 $, ni worktree ni branche ; relancer la même commande cadence run)`);
    expect(l.sortie).not.toContain('reprendre : cadence run --reponse');
    const rep = await appel(repo, ['--reponse', e.id, 'reprends']);
    expect(rep.code).toBe(1);
    expect(rep.sortie).toContain(`${e.id} n'a lancé aucune session (npm ci interrompu au lancement, L1061) : relance la même commande cadence run`);
  });

  it('lanceur tué net (kill -9) pendant npm ci : --liste dit de relancer (pas --reponse), --reponse refuse, --clore retire worktree et branche', async () => {
    const repo = monorepo(), r = await lancer(repo, 'kill -KILL $PPID');
    expect(r.sig).toBe('SIGKILL');
    const e = etatDuRun(repo);
    expect(e).toMatchObject({ etat: 'en-cours', lancement: true });
    const l = await appel(repo, ['--liste']);
    expect(l.sortie).toContain(`arrêté pendant son lancement, avant toute session (L1061) : rien à reprendre ; worktree et branche : cadence run --clore ${e.id}, puis relancer la même commande cadence run`);
    expect(l.sortie).not.toContain('reprendre : cadence run --reponse');
    const rep = await appel(repo, ['--reponse', e.id, 'reprends']);
    expect(rep.code).toBe(1);
    expect(rep.sortie).toContain(`${e.id} s'est arrêté pendant son lancement (vérification de l'environnement), avant toute session (L1061) : rien à reprendre`);
    const c = await appel(repo, ['--clore', e.id]);
    expect(c.code, c.sortie).toBe(0);
    expect(git(repo, 'branch', '--list', e.branche)).toBe('');
  });
});
