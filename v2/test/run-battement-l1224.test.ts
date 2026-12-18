// L1224 (issue #87 du compte pro) : le journal d'un run --fond ne disait rien après le démarrage. Le veilleur bat toutes les 10 min (dernier commit du
// run, commande en cours et sa durée) ; --liste marque ⚠ un run --fond sans battement ni commit depuis 30 min.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { battre, commandesEnCours, dernierBattement, dernierCommit, heureBattement, horodatageZone, ligneBattement, noteSilence, texteCommande }
  from '../../scripts/battement-run.mjs';
import { VARIABLES_SESSION } from '../../test/variables-session.js';
import { cmdRun } from '../src/run/cli.js';
import { executerRun } from '../src/run/run.js';
import { debutProcessus } from '../src/verrou.js';
import { attendre, commite, depot, etats, fauxClaude, fauxClaudeBin, git, vivant } from './run-outils.js';
import { dossierTemp } from './temp.js';

const MIN = 60_000, T0 = Date.parse('2026-12-17T12:00:00Z');
const commit = (cwd: string, f: string, msg: string, date?: string) => {
  writeFileSync(join(cwd, f), msg);
  git(cwd, 'add', f);
  execGit(cwd, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', msg], date);
};
const execGit = (cwd: string, a: string[], date?: string) => spawnSync('git', a, { cwd, env: { ...process.env, ...(date ? { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } : {}) } });

/** Un dépôt et le worktree d'un run (branche cadence/run-x sur main), comme executerRun les pose. */
function runFactice() {
  const repo = depot(), worktree = join(dirname(repo), 'wt');
  git(repo, 'worktree', 'add', '-q', '-b', 'cadence/run-x', worktree);
  const base = git(worktree, 'rev-parse', 'HEAD');
  return { repo, worktree, e: { id: 'x', repo, worktree, branche: 'cadence/run-x', cible: 'main', base, debut: new Date(T0 - 120 * MIN).toISOString(), etat: 'en-cours', session: 'sess-1' } };
}

describe('L1224 : l\'heure d\'un battement', () => {
  it('relue telle qu\'écrite, décalage compris', () => {
    const d = new Date(T0 + 1234_000);
    expect(heureBattement(`battement (${horodatageZone(d)}) : run en-cours`)).toBe(Math.floor(d.getTime() / 1000) * 1000);
  });

  it('même heure locale, décalages différents (heure qui se répète en octobre) : deux instants distincts', () => {
    const a = heureBattement('battement (2026-10-25 02:30:00 +02:00) : x'), b = heureBattement('battement (2026-10-25 02:30:00 +01:00) : x');
    expect(b! - a!).toBe(60 * MIN);
  });

  it('une ligne coupée en cours d\'écriture, une date impossible, une autre ligne : rien', () => {
    for (const l of ['battement (2026-12-17 12:00:00 +01:0', 'battement (2026-12-17 12:00:00 +01:00)', 'battement (2026-02-31 12:00:00 +01:00) : x',
      'battement (2026-12-17 24:00:00 +01:00) : x', 'processus du run (2026-12-17 12:00:00) : pid 1', '  battement (2026-12-17 12:00:00 +01:00) : x'])
      expect(heureBattement(l), l).toBeNull();
  });

  it('le dernier battement est le plus tardif, pas le dernier écrit (deux veilleurs dans le journal d\'un run repris)', () => {
    const t = ['battement (2026-12-17 13:00:00 +00:00) : a', 'battement (2026-12-17 12:00:00 +00:00) : b', 'battement (2026-12-17 13:1'].join('\n');
    expect(dernierBattement(t)).toBe(Date.parse('2026-12-17T13:00:00Z'));
    expect(dernierBattement('rien\n')).toBeNull();
  });
});

describe('L1224 : le dernier commit du run', () => {
  it('aucun tant que la branche n\'a que des commits de la cible, même après que la cible a avancé et que la tête a changé', () => {
    const { repo, worktree, e } = runFactice();
    expect(dernierCommit(e)).toEqual({ lisible: true, aucun: true });
    commit(repo, 'b.txt', 'avance de main');
    git(worktree, 'rebase', '-q', 'main'); // tête du worktree ≠ base, mais commit de la cible : ce n'est pas un commit du run
    expect(git(worktree, 'rev-parse', 'HEAD')).not.toBe(e.base);
    expect(dernierCommit(e)).toEqual({ lisible: true, aucun: true });
  });

  it('le commit du run, son heure et son sujet ; sans worktree, lu sur la branche ; branche retirée : illisible', () => {
    const { repo, worktree, e } = runFactice();
    commit(worktree, 'r.txt', 'travail du run', '2026-12-17T11:50:00Z');
    const c = dernierCommit(e);
    expect(c).toMatchObject({ lisible: true, sujet: 'travail du run', quand: Date.parse('2026-12-17T11:50:00Z') });
    git(repo, 'worktree', 'remove', '--force', worktree);
    expect(dernierCommit(e)).toMatchObject({ lisible: true, sujet: 'travail du run' });
    git(repo, 'branch', '-D', 'cadence/run-x');
    expect(dernierCommit(e)).toEqual({ lisible: false });
  });
  it('lancé en HEAD détachée (cible « HEAD », run --sans-integration depuis un tag) : le commit du run est vu, worktree présent ou retiré', () => {
    const { repo, worktree, e } = runFactice();
    git(repo, 'tag', 'v1');
    git(repo, 'checkout', '-q', '--detach', 'v1');
    const d = { ...e, cible: 'HEAD' };
    expect(dernierCommit(d)).toEqual({ lisible: true, aucun: true });
    commit(worktree, 'r.txt', 'travail détaché');
    expect(dernierCommit(d)).toMatchObject({ lisible: true, sujet: 'travail détaché' });
    git(repo, 'worktree', 'remove', '--force', worktree);
    expect(dernierCommit(d)).toMatchObject({ lisible: true, sujet: 'travail détaché' });
  });

  it('cible supprimée : les commits du run depuis son départ restent lus ; une étiquette du nom de la cible ne la remplace pas', () => {
    const { repo, worktree, e } = runFactice();
    commit(worktree, 'r.txt', 'travail du run');
    git(repo, 'checkout', '-q', '--detach');
    git(repo, 'branch', '-D', 'main');
    expect(dernierCommit(e)).toMatchObject({ lisible: true, sujet: 'travail du run' });
    git(repo, 'tag', 'main', git(worktree, 'rev-parse', 'HEAD')); // étiquette « main » posée sur la tête du run : pas la cible
    expect(dernierCommit(e)).toMatchObject({ lisible: true, sujet: 'travail du run' });
  });

  it('ni départ ni cible connus : illisible, sans lire l\'histoire entière comme travail du run', () => {
    const { e } = runFactice(), appels: string[][] = [];
    const espion = (_cwd: string, a: string[]) => (appels.push(a), a[0] === 'log' ? 'abc\u00001\u0000premier commit du dépôt' : null);
    expect(dernierCommit({ ...e, base: '', cible: 'HEAD' }, espion)).toEqual({ lisible: false });
    expect(appels.some((a) => a[0] === 'log')).toBe(false);
    expect(dernierCommit({ ...e, base: '', cible: 'main' }, espion)).toEqual({ lisible: false }); // la cible n'existe pas (rev-parse muet)
    expect(dernierCommit({ ...e, cible: 'HEAD' }, espion)).toMatchObject({ lisible: true, sujet: 'premier commit du dépôt' });
    expect(appels.at(-1)).toEqual(['log', '-1', '--format=%h%x00%ct%x00%s', 'HEAD', '--not', e.base]);
  });

  it('worktree sur un sha (HEAD détachée dans le worktree) : son commit est lu ; après rebase sur la cible avancée, seul le commit du run compte', () => {
    const { repo, worktree, e } = runFactice();
    git(worktree, 'checkout', '-q', '--detach');
    commit(worktree, 'r.txt', 'travail sur sha');
    expect(dernierCommit(e)).toMatchObject({ lisible: true, sujet: 'travail sur sha' });
    commit(repo, 'b.txt', 'avance de main', '2030-01-01T00:00:00Z');
    git(worktree, 'rebase', '-q', 'main');
    expect(dernierCommit(e)).toMatchObject({ lisible: true, sujet: 'travail sur sha' });
  });
});

describe('L1224 : la commande en cours', () => {
  const claude = { pid: 20, ppid: 11, comm: 'claude', cmdline: 'claude -p --session-id sess-1', age: 5 * MIN };
  const procs = [
    { pid: 10, ppid: 1, comm: 'node', cmdline: 'node cadence run --veilleur', age: 9 * MIN },
    { pid: 11, ppid: 10, comm: 'node', cmdline: 'node cadence run x', age: 9 * MIN },
    { pid: 12, ppid: 11, comm: 'bash', cmdline: 'bash enveloppe claude -p --session-id sess-1', age: 5 * MIN },
    { ...claude, ppid: 12 },
    { pid: 21, ppid: 20, comm: 'node', cmdline: 'node serveur-mcp', age: 5 * MIN },
    { pid: 22, ppid: 20, comm: 'bash', cmdline: "/bin/bash -c -l source /x/snapshot.sh && eval 'npx vitest run test/a.test.ts' < /dev/null && pwd -P >| /tmp/c", age: 200_000 },
    { pid: 23, ppid: 22, comm: 'node', cmdline: 'node vitest', age: 199_000 },
  ];

  it('les shells enfants de la session claude, pas son serveur MCP ni l\'enveloppe', () => {
    expect(commandesEnCours(11, 'sess-1', procs).map((x: { pid: number }) => x.pid)).toEqual([22]);
    expect(texteCommande(procs[5].cmdline)).toBe('npx vitest run test/a.test.ts');
    expect(texteCommande("bash -c -l eval 'echo '\\''a b'\\''' < /dev/null")).toBe("echo 'a b'");
  });

  it('une session réfléchit (aucun shell) : aucune ; sans claude (porte), les enfants directs du run hors l\'enveloppe', () => {
    expect(commandesEnCours(11, 'sess-1', procs.filter((x) => x.pid !== 22 && x.pid !== 23))).toEqual([]);
    const porte = [procs[0], procs[1], { pid: 30, ppid: 11, comm: 'sh', cmdline: 'sh -c npx vitest run', age: MIN }];
    expect(commandesEnCours(11, 'sess-1', porte).map((x: { pid: number }) => x.pid)).toEqual([30]);
    expect(commandesEnCours(11, 'sess-1', [...porte, { pid: 12, ppid: 11, comm: 'bash', cmdline: 'bash enveloppe --session-id sess-1', age: 1 }]).length).toBe(1);
  });

  it('la ligne : état relu à chaque battement, dernier commit, commande et sa durée', () => {
    const { worktree, e } = runFactice(), fichier = join(dossierTemp('battement-'), 'r.json');
    writeFileSync(fichier, JSON.stringify(e));
    const maintenant = new Date(T0);
    expect(ligneBattement(fichier, 11, { procs, maintenant })).toMatch(
      /^battement \(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{2}:\d{2}\) : run en-cours ; aucun commit du run ; commande en cours : npx vitest run test\/a\.test\.ts \(depuis 3 min 20 s\)$/);
    commit(worktree, 'r.txt', 'travail', '2026-12-17T11:48:00Z');
    writeFileSync(fichier, JSON.stringify({ ...e, etat: 'quota' }));
    expect(ligneBattement(fichier, 11, { procs: [], maintenant })).toMatch(/ : run quota ; dernier commit [0-9a-f]+ il y a 12 min « travail » ; aucune commande en cours$/);
    expect(ligneBattement(join(dirname(fichier), 'absent.json'), 11, { procs: null, maintenant })).toMatch(/état du run pas encore écrit ou illisible .* ; commande en cours illisible \(pas de \/proc\)$/);
  });
});

describe('L1224 : --liste marque ⚠ un run --fond muet', () => {
  /** Un run en cours de 2 h et son journal ; `lignes` : le contenu du journal. */
  function runMuet(lignes: string[]) {
    const r = runFactice(), journal = join(dirname(r.repo), 'fond-x.log');
    writeFileSync(journal, lignes.map((l) => `${l}\n`).join('')); // chaque ligne finie, comme le veilleur l'écrit
    return { ...r, e: { ...r.e, journal } };
  }
  const bat = (ms: number) => `battement (${horodatageZone(new Date(ms))}) : run en-cours ; aucun commit du run ; aucune commande en cours`;
  const o = { maintenant: T0, estDuFond: () => true, veilleurBat: () => true };

  it('ni battement ni commit depuis 30 min : ⚠ ; un battement ou un commit récents, ou un run tout juste lancé : rien', () => {
    const { e, worktree } = runMuet([bat(T0 - 40 * MIN)]);
    expect(noteSilence(e, 'en-cours', { pid: 42 }, o)).toMatch(/^⚠ ni battement ni commit depuis 40 min \(seuil 30 min ; dernier battement il y a 40 min ; aucun commit du run\) : .* lire .*fond-x\.log$/);
    writeFileSync(e.journal, `${bat(T0 - 40 * MIN)}\n${bat(T0 - 5 * MIN)}\n`);
    expect(noteSilence(e, 'en-cours', { pid: 42 }, o)).toBe('');
    writeFileSync(e.journal, `${bat(T0 - 50 * MIN)}\n`);
    commit(worktree, 'r.txt', 'travail', new Date(T0 - 10 * MIN).toISOString());
    expect(noteSilence(e, 'en-cours', { pid: 42 }, o)).toBe('');
    expect(noteSilence({ ...runMuet([]).e, debut: new Date(T0 - 5 * MIN).toISOString() }, 'en-cours', { pid: 42 }, o)).toBe('');
  });

  it('journal sans battement (veilleur mort avant d\'écrire) ou retiré : ⚠ qui le dit', () => {
    const { e } = runMuet(['processus du run (2026-12-17 10:00:00) : pid 1']);
    expect(noteSilence(e, 'en-cours', { pid: 42 }, o)).toMatch(/^⚠ ni battement ni commit depuis 2 h 00 \(seuil 30 min ; aucun battement au journal ; aucun commit du run\)/);
    expect(noteSilence({ ...e, journal: `${e.journal}.absent` }, 'en-cours', { pid: 42 }, o)).toContain('journal illisible');
  });

  it('rien pour un run qui n\'est pas en cours, sans journal, ou repris au premier plan (son processus n\'est pas un run --fond)', () => {
    const { e } = runMuet([bat(T0 - 90 * MIN)]);
    for (const vu of ['interrompu', 'quota', 'attente', 'integre', 'echec']) expect(noteSilence(e, vu, { pid: 42 }, o), vu).toBe('');
    expect(noteSilence({ ...e, journal: undefined }, 'en-cours', { pid: 42 }, o)).toBe('');
    expect(noteSilence(e, 'en-cours', { pid: 42 }, { ...o, estDuFond: () => false })).toBe('');
    expect(noteSilence(e, 'en-cours', { pid: 42 }, { ...o, estDuFond: () => null })).toMatch(/^⚠/); // /proc ne dit rien : le journal fait foi
  });

  let enfant: ChildProcess | undefined;
  afterEach(() => { enfant?.kill(); enfant = undefined; });

  it('cadence run --liste : la ⚠ sur la ligne d\'un run --fond vivant et muet, pas sur celle d\'un run vivant au premier plan', async () => {
    const { repo, e } = runMuet([bat(Date.now() - 45 * MIN)]), d = join(dirname(repo), '.cadence-run');
    mkdirSync(d, { recursive: true });
    const poser = (id: string, env: NodeJS.ProcessEnv) => {
      const p = spawn('sleep', ['60'], { env: { ...process.env, ...env } }), fichier = join(d, `projet-${id}.json`);
      writeFileSync(fichier, JSON.stringify({ ...e, id, fichier, debut: new Date(Date.now() - 120 * MIN).toISOString(), demande: `run ${id}` }));
      writeFileSync(fichier.replace(/\.json$/, '.verrou'), JSON.stringify({ pid: p.pid, start: debutProcessus(p.pid!), role: 'session', depuis: '' }));
      return p;
    };
    enfant = poser('fond', { CADENCE_RUN_JOURNAL: e.journal, CADENCE_RUN_VEILLEUR_BAT: '1' });
    const premier = poser('premier', {}), ancien = poser('ancien', { CADENCE_RUN_JOURNAL: e.journal }); // ancien : veilleur d'avant L1224, sans marque
    try {
      const sortie: string[] = [];
      expect(await cmdRun(['--liste'], { cwd: repo, env: {}, now: () => new Date(), out: (x: string) => sortie.push(x), err: (x: string) => sortie.push(x) } as never)).toBe(0);
      expect(sortie.find((x) => x.startsWith('fond '))).toMatch(/ {2}· ⚠ ni battement ni commit depuis 45 min/);
      expect(sortie.find((x) => x.startsWith('premier '))).not.toContain('⚠');
      expect(sortie.find((x) => x.startsWith('ancien '))).not.toContain('⚠');
    } finally { premier.kill(); ancien.kill(); }
  });
});

describe('L1224 : un vrai run --fond bat dans son journal', { timeout: 120_000 }, () => {
  it('une ligne au départ du veilleur, puis des battements qui disent l\'état, le commit et la commande', async () => {
    const repo = depot(), trace = dossierTemp('battement-trace-'), bin = fauxClaudeBin(trace), FOND = join(import.meta.dirname, 'fond');
    const r = spawnSync(process.execPath, ['--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs'), 'run', 'Crée fait.txt', '--fond'],
      { cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CADENCE_RUN_BATTEMENT_MS: '1000' } });
    const journal = /journal : (\S+) ;/.exec(r.stdout)?.[1];
    expect(journal, r.stdout + r.stderr).toBeTruthy();
    const lu = () => readFileSync(journal!, 'utf8');
    try {
      await attendre(() => (/^battement .* : run en-cours ; aucun commit du run ; aucune commande en cours$/m.test(lu()) || undefined), 60_000, `aucun battement :\n${existsSync(journal!) ? lu() : ''}`);
      const veilleur = /^battement \(.*\) : veilleur (\d+) démarré ; un battement toutes les 1 s/m.exec(lu())?.[1];
      expect(veilleur).toBeTruthy();
      // le processus du run (porteur du verrou) sait que son veilleur bat : --liste ne le prend pas pour un run d'avant L1224
      const verrou = JSON.parse(readFileSync(etats(repo)[0].fichier.replace(/\.json$/, '.verrou'), 'utf8')) as { pid: number };
      expect(readFileSync(`/proc/${verrou.pid}/environ`, 'utf8').split('\0')).toContain(`CADENCE_RUN_VEILLEUR_BAT=${veilleur}`);
      // revue du 18-12 (3e passe) : la marque est celle du processus du run ; sa session claude (et ce qu'elle lance) ne la reçoit pas
      await attendre(() => (existsSync(join(trace, 'env')) || undefined), 60_000, 'le faux claude n\'a pas écrit son environnement');
      const envSession = readFileSync(join(trace, 'env'), 'utf8');
      expect(envSession).toMatch(/^CADENCE_CLONE=/m);
      expect(envSession).not.toMatch(/^CADENCE_RUN_VEILLEUR_BAT=/m);
    } finally {
      writeFileSync(join(trace, 'go'), '');
      const pid = Number(readFileSync(join(trace, 'claude.pid'), 'utf8'));
      await attendre(() => (vivant(pid) ? undefined : true), 60_000, 'claude ne s\'est pas arrêté');
      await attendre(() => (etats(repo)[0]?.etat !== 'en-cours' || undefined), 60_000, 'le run ne finit pas');
    }
  });
});

describe('L1224, revue du 18-12 : les défauts de la seconde passe', () => {
  const T = Date.parse('2026-12-17T12:00:00Z');
  it('défaut 1 : la commande d\'une apostrophe échappée par Claude Code (\'"\'"\') est rendue entière', () => {
    const cc = (c: string) => `/bin/bash -c source /x/snapshot.sh && eval '${c.replaceAll("'", `'"'"'`)}' < /dev/null && pwd -P >| /tmp/c`;
    expect(texteCommande("/bin/bash -c source /x/snapshot.sh && eval 'git commit -m '\"'\"'feat(L12): x'\"'\"'' < /dev/null && pwd -P >| /tmp/c"))
      .toBe("git commit -m 'feat(L12): x'");
    expect(texteCommande(cc("grep 'motif' a.txt"))).toBe("grep 'motif' a.txt");
    expect(texteCommande(cc(`node --input-type=module -e "import('/tmp/x.mjs')"`))).toBe(`node --input-type=module -e "import('/tmp/x.mjs')"`);
    expect(texteCommande("bash -c eval 'echo '\\''a b'\\''' < /dev/null")).toBe("echo 'a b'"); // l'autre échappement reste lu
    expect(texteCommande("bash -c eval 'echo \"a\\\"b\"' < /dev/null")).toBe('echo "a\\"b"'); // \" dans une apostrophe : littéral
    expect(texteCommande(cc('ls'))).toBe('ls');
    expect(texteCommande('bash -c eval "echo \\"x\\" \\$HOME" < /dev/null')).toBe('echo "x" $HOME'); // mot entre guillemets : \" et \$ perdent leur barre
    expect(texteCommande('sh -c npx vitest run')).toBe('sh -c npx vitest run'); // sans eval : la ligne de commande
    expect(texteCommande("bash -c eval 'echo coupée")).toBe('echo coupée'); // ligne de commande sans apostrophe de fin
  });

  it('défaut 2 (Codex) : pendant le conflit d\'un rebase, le commit du run reste vu (sa branche le garde, la tête détachée est sur la cible)', () => {
    const { repo, worktree, e } = runFactice();
    commit(worktree, 'x', 'travail', '2026-12-17T11:00:00Z');
    commit(repo, 'x', 'autre');
    expect(execGit(worktree, ['rebase', 'main']).status).not.toBe(0); // conflit
    expect(git(worktree, 'status', '--short')).toMatch(/^(UU|AA) x$/m); // conflit en cours, tête détachée
    expect(dernierCommit(e)).toMatchObject({ lisible: true, sujet: 'travail' });
    execGit(worktree, ['rebase', '--abort']);
    expect(dernierCommit(e)).toMatchObject({ lisible: true, sujet: 'travail' });
  });

  it('défaut 2 (Codex), cas voisins : conflit sans commit du run : aucun ; branche du run déplacée hors du worktree, sur la base : aucun', () => {
    const { repo, worktree, e } = runFactice();
    commit(repo, 'x', 'autre');
    git(worktree, 'rebase', '-q', 'main');
    expect(dernierCommit(e)).toEqual({ lisible: true, aucun: true });
    git(worktree, 'checkout', '-q', '--detach');
    git(repo, 'branch', '-f', 'cadence/run-x', e.base); // la branche sur le départ : rien du run
    expect(dernierCommit(e)).toEqual({ lisible: true, aucun: true });
  });

  it('défaut 3 (Codex) : une ligne de battement coupée juste après « : » (ou sans fin de ligne) ne repousse pas l\'alerte', () => {
    const a = 'battement (2026-12-18 10:00:00 +00:00) : run en-cours\n';
    expect(dernierBattement(`${a}battement (2026-12-18 10:40:00 +00:00) : `)).toBe(Date.parse('2026-12-18T10:00:00Z'));
    expect(dernierBattement(`${a}battement (2026-12-18 10:40:00 +00:00) : \n`)).toBe(Date.parse('2026-12-18T10:00:00Z'));
    expect(dernierBattement(`${a}battement (2026-12-18 10:40:00 +00:00) : run en-co`)).toBe(Date.parse('2026-12-18T10:00:00Z'));
    expect(dernierBattement(`${a}battement (2026-12-18 10:40:00 +00:00) : run en-cours\n`)).toBe(Date.parse('2026-12-18T10:40:00Z'));
    expect(dernierBattement(a.trimEnd())).toBeNull(); // seule ligne, sans fin : coupée
  });

  it('défaut 4 (Codex) : au-delà de trois commandes en cours, la ligne dit combien sont tues', () => {
    const fichier = join(dossierTemp('battement-'), 'r.json');
    writeFileSync(fichier, JSON.stringify({ etat: 'en-cours', session: 'abc', base: 'HEAD', cible: 'HEAD', repo: '/nulle/part', worktree: '' }));
    const procs = (n: number) => [{ pid: 2, ppid: 1, comm: 'claude', cmdline: 'claude --session-id abc', age: 0 },
      ...Array.from({ length: n }, (_, i) => ({ pid: 3 + i, ppid: 2, comm: 'bash', cmdline: `npm test -- lot${i + 1}`, age: 60_000 }))];
    const l4 = ligneBattement(fichier, 1, { procs: procs(4), git: () => '' });
    expect(l4.split('commande en cours : ').length - 1).toBe(3);
    expect(l4).toMatch(/lot3 \(depuis 1 min\) ; et 1 autre commande en cours$/);
    expect(ligneBattement(fichier, 1, { procs: procs(5), git: () => '' })).toMatch(/ ; et 2 autres commandes en cours$/);
    expect(ligneBattement(fichier, 1, { procs: procs(3), git: () => '' })).toMatch(/lot3 \(depuis 1 min\)$/);
  });

  it('défaut 2 (revue) : un run dont le veilleur est d\'avant L1224 (sans marque de battement) n\'est pas signalé ; avec la marque, il l\'est', () => {
    const r = runFactice(), journal = join(dirname(r.repo), 'fond-v.log');
    writeFileSync(journal, 'processus du run (2026-12-17 10:00:00) : pid 42\n');
    const e = { ...r.e, journal }, o = { maintenant: T, estDuFond: () => true };
    expect(noteSilence(e, 'en-cours', { pid: 42 }, { ...o, veilleurBat: () => false })).toBe('');
    expect(noteSilence(e, 'en-cours', { pid: 42 }, { ...o, veilleurBat: () => true })).toMatch(/^⚠ .*aucun battement au journal/);
    expect(noteSilence(e, 'en-cours', { pid: 42 }, { ...o, veilleurBat: () => null })).toMatch(/^⚠/); // /proc ne dit rien : le journal fait foi
  });
});

describe('L1224, revue du 18-12 (3e passe) : la marque du veilleur ne sort pas du processus du run', () => {
  const MARQUE = 'CADENCE_RUN_VEILLEUR_BAT';

  it('la session claude du run n\'en hérite pas (elle garde ce que le run pose pour elle)', () => {
    const repo = depot(), appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [];
    vi.stubEnv(MARQUE, '4242'); vi.stubEnv('CADENCE_TEST_TEMOIN_L1224', 'reste');
    let e: ReturnType<typeof executerRun>;
    try { e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([commite('fait.txt')], appels), out: () => {} }); } finally { vi.unstubAllEnvs(); }
    expect(appels.length).toBeGreaterThan(0);
    for (const a of appels) {
      expect(a.env[MARQUE]).toBeUndefined();
      expect(a.env.CADENCE_TEST_TEMOIN_L1224).toBe('reste'); // le filtre ne retire pas tout : une variable voisine passe
      expect(a.env.CADENCE_CLONE).toBe(e!.worktree);
    }
  });

  it('convention L715 : la marque est une variable de session, retirée par les deux suites (porte d\'un run : npx vitest run avec l\'environnement du run)', () => {
    expect(VARIABLES_SESSION).toContain(MARQUE);
    expect(process.env[MARQUE]).toBeUndefined(); // vrai aussi quand cette suite est jouée par la porte d'un run --fond
  });

  it('donnée périmée : un veilleur qui ne bat pas (hors --fond) retire une marque héritée ; celui qui bat pose la sienne, pas celle dont il hérite', () => {
    const sans: NodeJS.ProcessEnv = { [MARQUE]: '4242', CADENCE_RUN_ID: 'x' }; // pas de journal : pas de battement
    expect(battre(dossierTemp('battement-'), sans, () => {})).toBeNull();
    expect(MARQUE in sans).toBe(false);
    const lignes: string[] = [], avec: NodeJS.ProcessEnv = { [MARQUE]: '4242', CADENCE_RUN_ID: 'x', CADENCE_RUN_JOURNAL: '/tmp/j.log' };
    const t = battre(dossierTemp('battement-'), avec, (l: string) => lignes.push(l));
    try {
      expect(t).not.toBeNull();
      expect(avec[MARQUE]).toBe(String(process.pid));
      expect(lignes).toHaveLength(1);
      expect(heureBattement(lignes[0])).not.toBeNull(); // la ligne du départ est un battement relu par --liste
    } finally { clearInterval(t!); }
  });

  it('séquence concurrente : le run finit entre la lecture de son état et celle de son verrou (plus de porteur) : pas de ⚠ sur un run qui n\'est plus vivant', () => {
    const r = runFactice(), journal = join(dirname(r.repo), 'fond-fini.log');
    writeFileSync(journal, 'processus du run (2026-12-17 10:00:00) : pid 42\n');
    const e = { ...r.e, journal }, o = { maintenant: T0, estDuFond: () => true, veilleurBat: () => true };
    expect(noteSilence(e, 'en-cours', null, o)).toBe('');
    expect(noteSilence(e, 'en-cours', undefined, o)).toBe('');
    expect(noteSilence(e, 'en-cours', { pid: 42 }, o)).toMatch(/^⚠/); // le même run, son porteur vivant : signalé
  });

  // Le scénario de la revue : `CADENCE_RUN_VEILLEUR_BAT=1 npx vitest run v2/test/run-battement-l1224.test.ts -t "cadence run --liste"`. Le run « ancien »
  // du test --liste est lancé avec l'environnement de la suite : avec la marque héritée, il prenait une ⚠ et la porte du run était rouge.
  it('scénario de la revue : la suite lancée avec la marque héritée (porte d\'un run --fond) garde le test --liste vert, sous les deux configs', { timeout: 240_000 }, () => {
    const racine = fileURLToPath(new URL('../../', import.meta.url)), vitest = join(racine, 'node_modules', 'vitest', 'vitest.mjs');
    const herite = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITEST')));
    for (const [cwd, fichier] of [[racine, 'v2/test/run-battement-l1224.test.ts'], [join(racine, 'v2'), 'test/run-battement-l1224.test.ts']]) {
      const r = spawnSync(process.execPath, [vitest, 'run', fichier, '-t', 'cadence run --liste'], { cwd, env: { ...herite, [MARQUE]: '1' }, encoding: 'utf8', timeout: 110_000 });
      expect(r.status, `${cwd}\n${r.stdout}\n${r.stderr}`).toBe(0);
      // la porte d'un run joue la suite avec les couleurs forcées : des séquences ANSI séparent « Tests » de « 1 passed », on les retire avant de lire
      expect(r.stdout.replace(/\x1b\[[0-9;]*m/g, ''), cwd).toMatch(/Tests\s+1 passed/); // le test --liste a bien été joué (pas un filtre vide)
    }
  });
});
