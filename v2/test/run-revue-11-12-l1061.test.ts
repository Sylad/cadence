// L1061, revue du 11-12 (second avis compris), dans de vrais processus :
// (a) SIGTERM à la seule reprise pendant son npm ci : npm est arrêté, la reprise suivante, immédiate, installe et part sans rien retirer sous lui ;
// (b) deux reprises --fond à la suite : une seule répond « repris en arrière-plan », l'autre est refusée au premier plan (plus dans le seul journal) ;
// (c) --clore prend le verrou du run : une reprise lancée pendant qu'il archive est refusée, son worktree ne part pas sous elle ;
// (d) le rôle du verrou change d'un coup (jamais de fichier tronqué), et le verrou d'une reprise --fond passe au run qu'elle a détaché ;
// (e) --liste : un run chargé « en-cours » en lancement, intégré pendant l'affichage des lignes d'avant, est dit intégré.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fichierRun, type Etat } from '../src/run/run.js';
import { cmdRun } from '../src/run/cli.js';
import { debutProcessus, occupantVivant, prendreVerrou, rendreVerrou, roleVerrou } from '../src/verrou.js';
import { reprendreAuFond } from '../../scripts/reponse-fond.mjs';
import { depot, git, poserTranscript, sortieProcessus } from './run-outils.js';
import { dossierTemp } from './temp.js';

const FOND = join(import.meta.dirname, 'fond');
const GIT = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
const verrouNpm = (deps: Record<string, string>) => JSON.stringify({ lockfileVersion: 3, packages: {
  '': { name: 'x', dependencies: Object.fromEntries(Object.keys(deps).map((n) => [n, `^${deps[n]}`])) },
  ...Object.fromEntries(Object.entries(deps).map(([n, v]) => [`node_modules/${n}`, { version: v }])) } });

/** Monorepo : la racine installe yaml 2.8.2 (node_modules ignoré) ; frontend, sans node_modules, verrouille yaml 2.9.0 : le lancement y joue npm ci. */
function monorepo(): string {
  const repo = depot('test -f fait.txt');
  writeFileSync(join(repo, 'package-lock.json'), verrouNpm({ yaml: '2.8.2' }));
  mkdirSync(join(repo, 'node_modules', 'yaml'), { recursive: true });
  writeFileSync(join(repo, 'node_modules', 'yaml', 'package.json'), JSON.stringify({ version: '2.8.2' }));
  mkdirSync(join(repo, 'frontend'));
  writeFileSync(join(repo, 'frontend', 'package-lock.json'), verrouNpm({ yaml: '2.9.0' }));
  git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'monorepo');
  return repo;
}

/** Ce que le faux npm fait pour installer yaml 2.9.0 (le verrou de frontend). */
const INSTALLE = 'mkdir -p node_modules/yaml && echo \'{"name":"yaml","version":"2.9.0"}\' > node_modules/yaml/package.json';

/** `cadence run <args>` dans un vrai processus, chef de son groupe, avec ces faux `npm`, `claude` et, s'il est donné, `git` sur le PATH. */
function cadence(repo: string, args: string[], bins: { npm?: string; claude?: string; git?: string }) {
  const bin = dossierTemp('l1061-r2-bin-');
  for (const [nom, script] of Object.entries({ npm: INSTALLE, claude: 'exit 3', ...bins })) writeFileSync(join(bin, nom), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return spawn(process.execPath, ['--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs'), 'run', ...args], { cwd: repo, detached: true, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
}

async function attendreQue(quoi: () => boolean, sinon: string, ms = 30_000): Promise<void> {
  for (const fin = Date.now() + ms; !quoi(); await new Promise((r) => setTimeout(r, 25))) if (Date.now() > fin) throw new Error(sinon);
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const etatsDe = (repo: string): Etat[] => { const d = join(dirname(repo), '.cadence-run'); return readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(d, f), 'utf8')) as Etat); };
const verrouDe = (e: Etat) => e.fichier.replace(/\.json$/, '.verrou');
const appel = async (repo: string, a: string[]) => { const sortie: string[] = []; const code = await cmdRun(a, { cwd: repo, env: {}, now: () => new Date(), out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l) } as never); return { code, sortie: sortie.join('\n') }; };

/** Un run lancé pour de bon dont la session échoue (faux claude) : rendu, avec son worktree et sa branche ; `--reponse` le reprend. */
async function runRendu(repo: string): Promise<Etat> {
  const avant = existsSync(join(dirname(repo), '.cadence-run')) ? etatsDe(repo).map((e) => e.id) : [];
  const lance = await sortieProcessus(cadence(repo, ['x'], {}));
  const e = etatsDe(repo).find((x) => !avant.includes(x.id))!;
  expect(e?.worktree && existsSync(e.worktree), lance.sortie + lance.err).toBe(true);
  expect(existsSync(verrouDe(e))).toBe(false);
  poserTranscript(e); // L1307 : la session que --reponse reprend
  return e;
}

describe('L1061, revue du 11-12 : verrous et npm ci, vrais processus', { timeout: 120_000 }, () => {
  it.concurrent('(a) SIGTERM à la reprise seule pendant son npm ci : npm ne va pas au bout ; la reprise suivante, immédiate, installe et lance sa session', async () => {
    const repo = monorepo(), t = dossierTemp('l1061-r2-a-'), e = await runRendu(repo), front = join(e.worktree, 'frontend');
    // Rendu environnement-perime à la porte, frontend de nouveau à remettre à niveau
    writeFileSync(e.fichier, JSON.stringify({ ...JSON.parse(readFileSync(e.fichier, 'utf8')), etat: 'environnement-perime', detail: 'porte du run : environnement périmé' }, null, 1));
    rmSync(join(front, 'node_modules'), { recursive: true, force: true });
    const un = cadence(repo, ['--reponse', e.id, 'un'], { npm: `echo un >> ${t}/trace; mkdir -p node_modules && touch node_modules/partiel; touch ${t}/go; sleep 2; touch ${t}/fini` });
    await attendreQue(() => existsSync(join(t, 'go')), 'le npm ci de la première reprise n\'a jamais démarré');
    un.kill('SIGTERM'); // la reprise seule, pas son groupe : npm continuait d'écrire dans le worktree
    expect((await sortieProcessus(un)).sig).toBe('SIGTERM');
    const deux = await sortieProcessus(cadence(repo, ['--reponse', e.id, 'deux'], { npm: `echo deux >> ${t}/trace; ${INSTALLE}`, claude: `touch ${t}/claude; exit 3` }));
    expect(existsSync(join(t, 'claude')), deux.sortie + deux.err).toBe(true); // l'environnement relu à jour, la session est partie
    expect(readFileSync(join(t, 'trace'), 'utf8').trim().split('\n')).toEqual(['un', 'deux']);
    await pause(2500);
    expect(existsSync(join(t, 'fini')), 'le premier npm ci a continué après la mort de sa reprise').toBe(false);
    expect(JSON.parse(readFileSync(join(front, 'node_modules', 'yaml', 'package.json'), 'utf8'))).toMatchObject({ version: '2.9.0' }); // l'installation de la seconde est restée
    expect(existsSync(join(front, 'node_modules', 'partiel'))).toBe(false);
  });

  it.concurrent('(b) deux reprises --fond à la suite : la première « repris en arrière-plan », la seconde refusée au premier plan (code 1), pas dans le seul journal', async () => {
    const repo = monorepo(), e = await runRendu(repo), lent = { claude: 'sleep 4; exit 3' };
    const un = await sortieProcessus(cadence(repo, ['--reponse', e.id, 'un', '--fond'], lent));
    expect(un.code, un.sortie + un.err).toBe(0);
    expect(un.sortie).toContain(`cadence run ${e.id} repris en arrière-plan`);
    // Dès que la première a répondu, le run détaché tient déjà le verrou (il l'a repris à la reprise, qui ne l'a jamais rendu)
    const tenu = occupantVivant(verrouDe(e));
    expect(tenu, 'verrou libre après « repris en arrière-plan »').toMatchObject({ role: 'session' });
    const deux = await sortieProcessus(cadence(repo, ['--reponse', e.id, 'deux', '--fond'], lent));
    try {
      expect(deux.code, deux.sortie + deux.err).toBe(1);
      expect(deux.err).toContain(`cadence run : une session de ${e.id} tourne déjà (processus ${tenu!.pid}) : aucune reprise lancée`);
      expect(deux.sortie).not.toContain('repris en arrière-plan');
      const journal = readFileSync(join(dirname(repo), '.cadence-run', `fond-${e.id}.log`), 'utf8');
      expect(journal).not.toContain('tourne déjà'); // aucun refus caché dans le journal : la seconde n'est jamais partie
    } finally { await attendreQue(() => !occupantVivant(verrouDe(e)), 'le run repris ne finit pas'); }
  });

  it('(b) le run détaché ne prend jamais le verrou : pas de « repris », code 1, le journal à lire, verrou rendu', () => {
    const repo = depot(), id = '20261211-relais', fichier = fichierRun(repo, id), err: string[] = [], out: string[] = [], argv1 = process.argv[1]!;
    mkdirSync(dirname(fichier), { recursive: true });
    writeFileSync(fichier, JSON.stringify({ id, etat: 'echec', repo, fichier, worktree: repo, session: 's1' }));
    poserTranscript({ worktree: repo, session: 's1' }); // L1307
    const cale = join(dossierTemp('l1061-r2-cale-'), 'rien.mjs');
    writeFileSync(cale, 'process.exit(0);\n');
    process.argv[1] = cale; // le « run détaché » de ce test sort aussitôt, sans rien prendre
    try {
      const code = reprendreAuFond({ cwd: repo, out: (l) => out.push(l), err: (l) => err.push(l) }, { id, texte: 'x', fond: true, args: ['--reponse', id, 'x'] }, fichier, { prendreVerrou, rendreVerrou, occupantVivant }, 300);
      expect(code).toBe(1);
      expect(err.join('\n')).toContain(`cadence run : la reprise de ${id} est lancée en arrière-plan mais n'a pas encore pris le run après 0.3 s`);
      expect(err.join('\n')).toContain(`lire son journal : ${join(dirname(repo), '.cadence-run', `fond-${id}.log`)}`);
      expect(out.join('\n')).not.toContain('repris en arrière-plan');
      // 3e revue de L1061 (mineur 4) : l'attente bloque ; dit avant elle qu'un Ctrl-C ne l'arrête qu'elle, avec le journal
      expect(out[0]).toBe(`cadence run ${id} : reprise lancée en arrière-plan, attente qu'elle prenne le run (0.3 s au plus) ; un Ctrl-C n'arrête que cette attente, `
        + `pas la reprise ; journal : ${join(dirname(repo), '.cadence-run', `fond-${id}.log`)} ; état : cadence run --liste`);
      expect(existsSync(fichier.replace(/\.json$/, '.verrou'))).toBe(false);
    } finally { process.argv[1] = argv1; }
  });

  it.concurrent('(c) --clore tient le verrou pendant qu\'il archive : --reponse et --reponse --fond sont refusés, aucune session ; ensuite le verrou est rendu', async () => {
    const repo = monorepo(), t = dossierTemp('l1061-r2-c-'), e = await runRendu(repo);
    const gitLent = `case " $* " in *" update-ref "*) touch ${t}/go; sleep 3;; esac\nexec ${GIT} "$@"`;
    const clore = cadence(repo, ['--clore', e.id], { git: gitLent }), fini = sortieProcessus(clore);
    await attendreQue(() => existsSync(join(t, 'go')), '--clore n\'a jamais archivé');
    const motif = `un cadence run --clore de ${e.id} est en cours (processus ${clore.pid}) : attends sa fin`;
    const rep = await sortieProcessus(cadence(repo, ['--reponse', e.id, 'reprends'], { claude: `touch ${t}/claude; exit 3` }));
    expect(rep.code, rep.sortie + rep.err).toBe(1);
    expect(rep.err).toContain(`cadence run : ${motif}`);
    const fond = await sortieProcessus(cadence(repo, ['--reponse', e.id, 'reprends', '--fond'], { claude: `touch ${t}/claude; exit 3` }));
    expect(fond.code, fond.sortie + fond.err).toBe(1);
    expect(fond.err).toContain(`cadence run : ${motif} ; aucune reprise lancée`);
    const c = await fini;
    expect(c.code, c.sortie + c.err).toBe(0);
    expect(c.sortie).toContain(`cadence run ${e.id} : clos`);
    expect(existsSync(join(t, 'claude')), 'une session est partie pendant --clore').toBe(false);
    expect(existsSync(e.worktree)).toBe(false);
    expect(existsSync(verrouDe(e))).toBe(false); // rendu : un second --clore répond, il n'est pas refusé par un verrou resté
    expect(await appel(repo, ['--clore', e.id])).toMatchObject({ code: 0, sortie: expect.stringContaining('déjà clos') });
  });

  it('(c) --clore d\'un run que joue un processus vivant reste refusé, sans rien prendre : le verrou est toujours le sien', async () => {
    const repo = monorepo(), e = await runRendu(repo), autre = spawn('sleep', ['30'], { stdio: 'ignore' });
    try {
      const porteur = { pid: autre.pid!, start: debutProcessus(autre.pid!), role: 'session', depuis: new Date().toISOString() };
      writeFileSync(verrouDe(e), JSON.stringify(porteur));
      writeFileSync(e.fichier, JSON.stringify({ ...JSON.parse(readFileSync(e.fichier, 'utf8')), etat: 'en-cours' }, null, 1));
      const c = await appel(repo, ['--clore', e.id]);
      expect(c.code).toBe(1);
      expect(c.sortie).toContain(`cadence run --clore ${e.id} refusé : le run est en-cours (processus ${autre.pid}) : il se reprend`);
      expect(JSON.parse(readFileSync(verrouDe(e), 'utf8'))).toEqual(porteur);
      expect(existsSync(e.worktree)).toBe(true);
    } finally { autre.kill('SIGKILL'); rmSync(verrouDe(e), { force: true }); }
  });

  it('(e) --liste : un run chargé « en-cours » en lancement qui s\'intègre et rend son verrou pendant les lignes d\'avant est dit intégré', async () => {
    const repo = monorepo(), t = dossierTemp('l1061-r2-e-'), d = join(dirname(repo), '.cadence-run');
    await runRendu(repo); await runRendu(repo);
    // Dans l'ordre où --liste lit le dossier : A (rendu, sa ligne appelle git) puis B (en lancement, tenu par un processus vivant : ce test)
    const [a, b] = readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(d, f), 'utf8')) as Etat);
    const brut = JSON.parse(readFileSync(b!.fichier, 'utf8')) as Etat;
    writeFileSync(b!.fichier, JSON.stringify({ ...brut, etat: 'en-cours', lancement: true }, null, 1));
    writeFileSync(verrouDe(b!), JSON.stringify({ pid: process.pid, start: debutProcessus(process.pid), role: 'lancement', depuis: new Date().toISOString() }));
    writeFileSync(join(t, 'final.json'), JSON.stringify({ ...brut, etat: 'integre' }, null, 1));
    expect(readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => (JSON.parse(readFileSync(join(d, f), 'utf8')) as Etat).id)).toEqual([a!.id, b!.id]);
    // Pendant la ligne de A (son premier git), B finit : état final écrit, puis verrou rendu
    writeFileSync(join(t, 'git'), `#!/bin/sh\ncase " $* " in *" --verify "*|*" merge-base "*) [ -e ${t}/fait ] || { touch ${t}/fait; mv ${t}/final.json '${b!.fichier}'; rm -f '${verrouDe(b!)}'; };; esac\nexec ${GIT} "$@"\n`, { mode: 0o755 });
    const chemin = process.env.PATH;
    process.env.PATH = `${t}:${chemin}`;
    let l: { code: number; sortie: string };
    try { l = await appel(repo, ['--liste']); } finally { process.env.PATH = chemin; rmSync(verrouDe(b!), { force: true }); }
    expect(existsSync(join(t, 'fait')), 'la ligne de A n\'a pas appelé git : le scénario n\'est pas joué').toBe(true);
    const ligneB = l.sortie.split('\n').find((x) => x.startsWith(`${b!.id}  `))!;
    expect(ligneB).toMatch(new RegExp(`^${b!.id}  integre  `));
    expect(l.sortie).not.toContain('arrêté pendant son lancement');
    expect(l.sortie).not.toContain(`reprendre : cadence run --reponse ${b!.id}`);
  });

  it('(e) --liste : en lancement et toujours tenu → en-cours ; en lancement, verrou d\'un mort → « arrêté pendant son lancement »', async () => {
    const repo = monorepo(), e = await runRendu(repo), brut = JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
    writeFileSync(e.fichier, JSON.stringify({ ...brut, etat: 'en-cours', lancement: true }, null, 1));
    writeFileSync(verrouDe(e), JSON.stringify({ pid: process.pid, start: debutProcessus(process.pid), role: 'lancement', depuis: new Date().toISOString() }));
    try {
      const tenu = await appel(repo, ['--liste']);
      expect(tenu.sortie).toMatch(new RegExp(`^${e.id}  en-cours  `, 'm'));
      expect(tenu.sortie).not.toContain('arrêté pendant son lancement');
    } finally { rmSync(verrouDe(e), { force: true }); }
    expect((await appel(repo, ['--liste'])).sortie).toContain(`arrêté pendant son lancement, avant toute session (L1061) : rien à reprendre ; worktree et branche : cadence run --clore ${e.id}`);
  });
});

describe('L1061, revue du 11-12 : le fichier du verrou', () => {
  it('(d) roleVerrou remplace le fichier d\'un coup (autre inode, jamais tronqué en place), garde le porteur, ne laisse aucun fichier à côté', () => {
    const d = dossierTemp('l1061-r2-verrou-'), f = join(d, 'run.verrou');
    expect(prendreVerrou(f, 'lancement')).toBeNull();
    const avant = statSync(f).ino, porteur = JSON.parse(readFileSync(f, 'utf8')) as { pid: number; start?: string; depuis: string };
    roleVerrou(f, 'session');
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ ...porteur, role: 'session' });
    expect(statSync(f).ino, 'réécrit en place : un lecteur peut le lire tronqué et l\'écarter comme illisible').not.toBe(avant);
    expect(occupantVivant(f)).toMatchObject({ pid: process.pid, role: 'session' });
    expect(readdirSync(d)).toEqual(['run.verrou']);
    rendreVerrou(f);
    expect(existsSync(f)).toBe(false);
  });

  it('(2) rendreVerrou : un verrou repris par un autre entre la lecture et le retrait reste le sien ; le sien rendu, rien ne reste à côté', () => {
    const d = dossierTemp('l1061-r3-verrou-'), f = join(d, 'run.verrou'), autre = JSON.stringify({ pid: process.ppid, role: 'session', depuis: 'x' });
    expect(prendreVerrou(f, 'reprise')).toBeNull();
    rendreVerrou(f, () => { writeFileSync(`${f}.t`, autre); renameSync(`${f}.t`, f); }); // le run détaché le reprend par rename (prendreAuRelais) à cet instant
    expect(readFileSync(f, 'utf8')).toBe(autre);
    expect(readdirSync(d)).toEqual(['run.verrou']);
    rmSync(f);
    expect(prendreVerrou(f, 'reprise')).toBeNull();
    rendreVerrou(f, () => {});
    expect(readdirSync(d)).toEqual([]);
  });

  it('(d) roleVerrou ne touche pas le verrou d\'un autre', () => {
    const f = join(dossierTemp('l1061-r2-verrou-'), 'run.verrou'), autre = JSON.stringify({ pid: process.ppid, role: 'attente', depuis: 'x' });
    writeFileSync(f, autre);
    roleVerrou(f, 'session');
    expect(readFileSync(f, 'utf8')).toBe(autre);
  });

  it('(b) le verrou d\'une reprise --fond passe au run qu\'elle a détaché (CADENCE_RUN_RELAIS = son pid), et à lui seul', () => {
    const f = join(dossierTemp('l1061-r2-verrou-'), 'run.verrou'), reprise = spawn('sleep', ['30'], { stdio: 'ignore' }), relais = process.env.CADENCE_RUN_RELAIS;
    const tenuPar = (role: string) => writeFileSync(f, JSON.stringify({ pid: reprise.pid, start: debutProcessus(reprise.pid!), role, depuis: new Date().toISOString() }));
    try {
      tenuPar('reprise');
      delete process.env.CADENCE_RUN_RELAIS; // un --reponse quelconque : refusé, la reprise garde son verrou
      expect(prendreVerrou(f, 'session')).toMatchObject({ pid: reprise.pid, role: 'reprise' });
      process.env.CADENCE_RUN_RELAIS = String(reprise.pid! + 1); // détaché par une autre reprise
      expect(prendreVerrou(f, 'session')).toMatchObject({ pid: reprise.pid, role: 'reprise' });
      process.env.CADENCE_RUN_RELAIS = String(reprise.pid);
      tenuPar('session'); // le même pid, mais il joue une session : rien ne passe
      expect(prendreVerrou(f, 'session')).toMatchObject({ pid: reprise.pid, role: 'session' });
      tenuPar('reprise');
      expect(prendreVerrou(f, 'session')).toBeNull();
      expect(occupantVivant(f)).toMatchObject({ pid: process.pid, role: 'session' });
    } finally {
      reprise.kill('SIGKILL'); rendreVerrou(f);
      if (relais === undefined) delete process.env.CADENCE_RUN_RELAIS; else process.env.CADENCE_RUN_RELAIS = relais;
    }
  });
});
