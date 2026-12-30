// L1061 (suite de L1057, revue Codex du 04-12) : Ctrl-C pendant le npm ci du lancement d'un run. Le terminal envoie SIGINT à tout le groupe (le run et
// npm) ; avant, le run mourait là : état « en-cours » sur disque, worktree et branche laissés, et --liste disait « reprendre : cadence run --reponse »
// vers une session qui n'a jamais existé. Maintenant : run refusé au lancement (0 $, ni worktree ni branche), geste « relancer la même commande ».
// Un lanceur tué sans pouvoir rien écrire (kill -9) laisse l'état du lancement : --liste et --reponse disent de relancer, --clore le retire.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Etat } from '../src/run/run.js';
import { cmdRun } from '../src/run/cli.js';
import { marqueGarde } from '../../scripts/environnement-porte.mjs';
import { depot, git, poserTranscript, sortieProcessus } from './run-outils.js';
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
 * `cadence run x` dans un vrai processus, chef de son groupe (comme au terminal), un claude qui échoue s'il était appelé. Le faux npm écrit une
 * installation partielle puis joue `npm(t)` (`t` : un dossier du test ; il y écrit `go` quand il est prêt) ; `geste` est alors joué sur le processus du
 * run (Ctrl-C : SIGINT à son groupe ; le lanceur tué seul). Revue du 11-12 : npm ci tourne sous un garde (scripts/npm-ci-garde.mjs), dans son propre
 * groupe : le signal vient du test, comme du terminal, plus du faux npm (« kill -INT 0 » n'atteindrait que npm, « $PPID » le garde).
 */
const lancer = async (repo: string, npm: (t: string) => string, geste: (p: ChildProcess) => void, env: Record<string, string> = {}) => {
  const bin = dossierTemp('l1061-bin-'), t = dossierTemp('l1061-t-');
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "claude appelé" >&2; exit 3\n', { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nmkdir -p node_modules && touch node_modules/partiel\n${npm(t)}\n`, { mode: 0o755 });
  // L1048 (revue du 10-12) : sortie lue tubes fermés ('close'), pas sur 'exit' qui peut précéder la dernière ligne (« relance la même commande… ») sous charge.
  const p = spawn(process.execPath, ['--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs'), 'run', 'x'],
    { cwd: repo, detached: true, env: { ...process.env, ...env, PATH: `${bin}:${process.env.PATH}` } });
  const fini = sortieProcessus(p);
  await attendreFichier(join(t, 'go'));
  geste(p);
  const r = await fini;
  return { sortie: r.sortie + r.err, code: r.code, sig: r.sig, t };
};

/** Le npm de la mesure du relecteur (11-12) : pendant le script d'installation d'une dépendance, il attrape SIGINT, écrit « npm error signal SIGINT » et sort en code 1, sans signal. */
const npmQuiAttrape = (t: string) => `trap 'echo "npm error signal SIGINT" >&2; exit 1' INT\ntouch ${t}/go\nsleep 6 &\nwait $!`;
/** Un npm lent : `fini` n'est écrit que s'il va au bout. */
const npmLong = (t: string) => `touch ${t}/go; sleep 2; touch ${t}/fini`;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const etatDuRun = (repo: string): Etat => { const d = join(dirname(repo), '.cadence-run'); return JSON.parse(readFileSync(join(d, readdirSync(d).find((f) => f.endsWith('.json'))!), 'utf8')) as Etat; };
const appel = async (repo: string, a: string[]) => { const sortie: string[] = []; const code = await cmdRun(a, { cwd: repo, env: {}, now: () => new Date(), out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l) } as never); return { code, sortie: sortie.join('\n') }; };

describe.concurrent('L1061 : Ctrl-C pendant le npm ci du lancement', { timeout: 60_000 }, () => {
  // Revue du 11-12 (majeur) : npm attrape le SIGINT et sort en code 1 ; lu « a échoué », le run disait « environnement périmé » et, avec
  // CADENCE_PORTE_ENV=jouer, lançait la session payante malgré le Ctrl-C
  it.each([[{}], [{ CADENCE_PORTE_ENV: 'jouer' }]])('SIGINT au groupe, npm l\'attrape et sort en code 1 (%o) : run refusé à 0 $, ni worktree ni branche, geste « relancer » ; --liste et --reponse le disent', async (env) => {
    const repo = monorepo(), r = await lancer(repo, npmQuiAttrape, (p) => process.kill(-p.pid!, 'SIGINT'), env);
    expect(r.code, r.sortie).toBe(1);
    expect(r.sortie).not.toContain('claude appelé');
    expect(r.sortie).not.toContain('session lancée quand même');
    expect(r.sortie).toContain('npm ci interrompu dans frontend (code 130');
    expect(r.sortie).not.toContain('npm ci a échoué');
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
    const repo = monorepo(), r = await lancer(repo, npmLong, (p) => p.kill('SIGKILL'));
    expect(r.sig).toBe('SIGKILL');
    const e = etatDuRun(repo);
    expect(e).toMatchObject({ etat: 'en-cours', lancement: true });
    const l = await appel(repo, ['--liste']);
    expect(l.sortie).toContain(`arrêté pendant son lancement, avant toute session (L1061) : rien à reprendre ; worktree et branche : cadence run --clore ${e.id}, puis relancer la même commande cadence run`);
    expect(l.sortie).not.toContain('reprendre : cadence run --reponse');
    const rep = await appel(repo, ['--reponse', e.id, 'reprends']);
    expect(rep.code).toBe(1);
    expect(rep.sortie).toContain(`${e.id} s'est arrêté pendant son lancement (vérification de l'environnement), avant toute session (L1061) : rien à reprendre`);
    await pause(2500); // revue du 11-12 : le npm ci du lanceur tué est arrêté par son garde, il ne va pas au bout
    expect(existsSync(join(r.t, 'fini')), 'npm ci a continué après la mort du lanceur').toBe(false);
    expect(existsSync(e.worktree)).toBe(true);
    const c = await appel(repo, ['--clore', e.id]);
    expect(c.code, c.sortie).toBe(0);
    expect(existsSync(e.worktree), c.sortie).toBe(false); // revue du 11-12 (mineur) : le titre dit « worktree et branche », le worktree n'était pas vérifié
    expect(git(repo, 'branch', '--list', e.branche)).toBe('');
  });
});

// Revue du 10-12 (D-87) : un signal au run seul, un --reponse pendant un lancement vivant, deux reprises qui se chevauchent sur le même worktree.

/** `cadence run <args>` dans un vrai processus, `npm` et un claude qui échoue s'il était appelé sur le PATH ; rend le processus. */
function cadence(repo: string, args: string[], npm: string) {
  const bin = dossierTemp('l1061-revue-bin-');
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "claude appelé" >&2; exit 3\n', { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\n${npm}\n`, { mode: 0o755 });
  return spawn(process.execPath, ['--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs'), 'run', ...args], { cwd: repo, detached: true, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
}

/** Attend qu'un fichier existe (le faux npm l'écrit en démarrant). */
async function attendreFichier(f: string): Promise<void> {
  for (const fin = Date.now() + 20_000; !existsSync(f); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > fin) throw new Error(`${f} jamais écrit`);
}

/** Le faux npm de frontend : note son appel dans `trace`, écrit `go`, attend `ms`, puis installe yaml 2.9.0 (le verrou de frontend). */
const npmLent = (trace: string, go: string, s: number, apres = '') => `echo "npm $PWD" >> ${trace}; touch ${go}; sleep ${s}; ${apres}`
  + 'mkdir -p node_modules/yaml && echo \'{"name":"yaml","version":"2.9.0"}\' > node_modules/yaml/package.json';

describe.concurrent('L1061, revue du 10-12 : signal au run seul, lancement vivant, reprises qui se chevauchent', { timeout: 60_000 }, () => {
  it('SIGTERM au run seul pendant npm ci : le run s\'arrête, aucune session (avant, le signal était avalé et la session partait) ; son npm ci est arrêté par le garde (revue du 11-12)', async () => {
    const repo = monorepo(), r = await lancer(repo, npmLong, (p) => p.kill('SIGTERM'));
    expect(r.sig, r.sortie).toBe('SIGTERM');
    expect(r.sortie).not.toContain('claude appelé');
    expect(etatDuRun(repo)).toMatchObject({ etat: 'en-cours', lancement: true }); // --liste : --clore puis relancer (cas kill -9 plus haut)
    await pause(2500);
    expect(existsSync(join(r.t, 'fini')), 'npm ci a continué d\'écrire après la mort du run').toBe(false);
  });

  it('--reponse, --reponse --fond et --clore pendant un lancement vivant : « vérifie son environnement au lancement », pas « une session tourne déjà »', async () => {
    const repo = monorepo(), t = dossierTemp('l1061-lancement-'), lanceur = cadence(repo, ['x'], npmLent(join(t, 'trace'), join(t, 'go'), 20));
    try {
      await attendreFichier(join(t, 'go'));
      const e = etatDuRun(repo), motif = `${e.id} vérifie son environnement au lancement (processus ${lanceur.pid}, npm ci possible), aucune session encore`;
      const rep = await appel(repo, ['--reponse', e.id, 'reprends']);
      expect(rep).toMatchObject({ code: 1 });
      expect(rep.sortie).toContain(motif);
      const fond = await sortieProcessus(cadence(repo, ['--reponse', e.id, 'reprends', '--fond'], 'exit 9'));
      expect(fond.code).toBe(1);
      expect(fond.err).toContain(`${motif} : attends la fin du lancement ; aucune reprise lancée`);
      const c = await appel(repo, ['--clore', e.id]);
      expect(c.code).toBe(1);
      expect(c.sortie).toContain(`cadence run --clore ${e.id} refusé : ${motif}`);
      expect(readFileSync(join(t, 'trace'), 'utf8').trim().split('\n')).toHaveLength(1); // aucun second npm ci
    } finally {
      process.kill(-lanceur.pid!, 'SIGKILL'); // le garde de npm ci, tué net avec le groupe, laisse sa marque : le test la retire
      rmSync(marqueGarde(join(etatDuRun(repo).worktree, 'frontend')), { force: true });
    }
  });

  it('une reprise --fond tient le verrou pendant son npm ci : un --reponse au premier plan est refusé, aucun second npm ci dans le même worktree', async () => {
    const repo = monorepo(), t = dossierTemp('l1061-fond-'), trace = join(t, 'trace');
    // Un run rendu environnement-perime à la porte : le lancement passe (npm ci rapide), la session échoue (faux claude), l'état est mis à la main
    const lance = await sortieProcessus(cadence(repo, ['x'], npmLent(trace, join(t, 'go0'), 0)));
    const e = etatDuRun(repo);
    expect(e.worktree && existsSync(e.worktree), lance.sortie + lance.err).toBe(true);
    writeFileSync(e.fichier, JSON.stringify({ ...JSON.parse(readFileSync(e.fichier, 'utf8')), etat: 'environnement-perime', detail: 'porte du run : environnement périmé' }, null, 1));
    rmSync(join(e.worktree, 'frontend', 'node_modules'), { recursive: true, force: true }); // frontend de nouveau à remettre à niveau
    writeFileSync(trace, '');
    poserTranscript(e); // L1307
    const fond = cadence(repo, ['--reponse', e.id, 'reprends', '--fond'], npmLent(trace, join(t, 'go'), 3));
    try {
      await attendreFichier(join(t, 'go'));
      const rep = await sortieProcessus(cadence(repo, ['--reponse', e.id, 'autre'], npmLent(trace, join(t, 'go2'), 0)));
      expect(rep.code, rep.sortie + rep.err).toBe(1);
      expect(rep.err).toContain(`une reprise --fond de ${e.id} relit son environnement avant de partir (processus ${fond.pid}, npm ci possible) : attends sa fin`);
      const f = await sortieProcessus(fond);
      expect(f.sortie).toContain(`cadence run ${e.id} repris en arrière-plan`);
      expect(readFileSync(trace, 'utf8').trim().split('\n'), 'un seul npm ci pendant la relecture').toHaveLength(1);
    } finally { try { process.kill(-fond.pid!, 'SIGKILL'); } catch { /* fini */ } }
  });
});
