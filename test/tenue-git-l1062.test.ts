import { afterEach, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { installHook } from '../src/hook/hook.js';
import { processStart, processStartedAt } from '../src/proc.js';
import { gitCommands, gitSubcommand, parseRefLines, PASS_HELD_ENV, refRefusal } from '../src/repo/ref-guard.js';
import { HELD_DIR } from '../src/repo/repo-held.js';
import { gitRepo, tempDir, testPackage } from './helpers.js';

// L1062 : un git cherry-pick, merge, pull ou update-ref du lead sur la branche qu'une porte en place (ou un cadence run) tient est refusé par le
// hook reference-transaction, avec le geste ; la porte n'est plus rendue « non probante » par le lead (vécu 04-12 14 h, L1031 intégré pendant L1038).

const RAF_JS = () => join(testPackage(), 'bin/raf.js');
const VITE_NODE = join(process.cwd(), 'node_modules/.bin/vite-node');
const src = (p: string) => JSON.stringify(join(process.cwd(), p));

/** `raf` réel (paquet jetable) en tête du PATH, pour les hooks git. */
function rafEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const bin = tempDir();
  writeFileSync(join(bin, 'raf'), `#!/bin/sh\nexec node "${RAF_JS()}" "$@"\n`);
  chmodSync(join(bin, 'raf'), 0o755);
  return { ...process.env, PATH: `${bin}:${process.env.PATH}`, RAF_TODAY: '2026-12-10', ...extra };
}

const sh = (cwd: string, env: NodeJS.ProcessEnv, ...args: string[]) => spawnSync('git', args, { cwd, env, encoding: 'utf8' });
const rev = (cwd: string, ref = 'HEAD') => sh(cwd, process.env, 'rev-parse', ref).stdout.trim();
const status = (cwd: string) => sh(cwd, process.env, 'status', '--porcelain').stdout.trim();

/** main (a), et une branche f : f~1 ajoute b.txt, f modifie a.txt ; hooks raf installés. */
function repo(): { dir: string; env: NodeJS.ProcessEnv } {
  const dir = gitRepo(tempDir());
  const env = rafEnv();
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  sh(dir, env, 'add', '.');
  sh(dir, env, 'commit', '-qm', 'a');
  sh(dir, env, 'switch', '-qc', 'f');
  writeFileSync(join(dir, 'b.txt'), 'b\n');
  sh(dir, env, 'add', '.');
  sh(dir, env, 'commit', '-qm', 'b');
  writeFileSync(join(dir, 'a.txt'), 'a\nc\n');
  sh(dir, env, 'commit', '-qam', 'c');
  sh(dir, env, 'switch', '-q', 'main');
  installHook(dir);
  return { dir, env };
}

const sleepers: number[] = [];
afterEach(() => {
  for (const pid of sleepers.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // déjà mort
    }
  }
});

/** Un porteur vivant qui n'est pas un ancêtre des commandes du test (le lead est un autre processus que la porte). */
function stranger(): number {
  const c = spawn('sleep', ['120'], { stdio: 'ignore' });
  sleepers.push(c.pid!);
  return c.pid!;
}

function hold(dir: string, o: { pid: number; kind?: string; label?: string; branch?: string; worktree?: string }): void {
  const d = join(dir, '.git', 'cadence', HELD_DIR);
  mkdirSync(d, { recursive: true });
  const kind = o.kind ?? 'porte';
  writeFileSync(join(d, `${kind}-${o.pid}.json`), JSON.stringify({
    pid: o.pid, start: processStart(o.pid) ?? undefined, kind, label: o.label ?? 'cadence verify --gate abc1234', branch: o.branch ?? 'main',
    since: '2026-12-10T14:00:00.000Z', ...(o.worktree ? { worktree: o.worktree } : {}),
  }));
}

describe('L1062 : lecture de l entrée du hook et des commandes git', () => {
  it('parseRefLines lit les lignes « ancien nouveau réf », ignore les vides', () => {
    expect(parseRefLines('0000 abcd HEAD\n\n1111 2222 refs/heads/main\n')).toEqual([
      { old: '0000', new: 'abcd', ref: 'HEAD' }, { old: '1111', new: '2222', ref: 'refs/heads/main' },
    ]);
  });

  it('gitSubcommand saute les options globales et leur valeur', () => {
    expect(gitSubcommand(['git', '-C', 'dossier', '-c', 'a=b', 'cherry-pick', 'x'])).toBe('cherry-pick');
    expect(gitSubcommand(['/usr/bin/git', '--no-pager', 'merge', '--ff-only'])).toBe('merge');
    expect(gitSubcommand(['/usr/lib/git-core/git-merge', 'x'])).toBe('merge');
    expect(gitSubcommand(['node', 'git', 'commit'])).toBeNull();
    expect(gitSubcommand(['git'])).toBeNull();
  });

  it('gitCommands rend la plus proche d abord, celle tapée en dernier (un cherry-pick -e lance git commit -n)', () => {
    const argv: Record<number, string[]> = { 3: ['git', 'commit', '-n'], 2: ['sh', 'hook'], 1: ['git', 'cherry-pick', '-e', 'x'] };
    expect(gitCommands([2, 3, 1], (p) => argv[p] ?? null)).toEqual(['commit', 'cherry-pick']);
  });
});

describe('L1062 : refRefusal, cas aux bords', () => {
  const line = (dir: string) => `${rev(dir)} ${rev(dir, 'f')} refs/heads/main\n`;

  it('ancêtres illisibles : rien n est refusé (le porteur ne se reconnaîtrait pas)', () => {
    const { dir } = repo();
    hold(dir, { pid: stranger() });
    expect(refRefusal(dir, line(dir), {}, () => null)).toBeNull();
    expect(refRefusal(dir, line(dir), {}, () => ({ chain: [], commands: ['update-ref'] }))?.text).toMatch(/^git update-ref refusé/);
  });

  it('un programme (CADENCE_COMMIT_PROGRAMME) passe ; un git commit tapé est laissé au pre-commit, même lancé avec -n par cherry-pick -e non', () => {
    const { dir } = repo();
    hold(dir, { pid: stranger() });
    expect(refRefusal(dir, line(dir), { CADENCE_COMMIT_PROGRAMME: '1' }, () => ({ chain: [], commands: ['cherry-pick'] }))).toBeNull();
    expect(refRefusal(dir, line(dir), {}, () => ({ chain: [], commands: ['commit'] }))).toBeNull();
    expect(refRefusal(dir, line(dir), {}, () => ({ chain: [], commands: ['commit', 'cherry-pick'] }))?.text).toMatch(/^git cherry-pick refusé/);
  });

  it('une ligne qui ne déplace pas la branche (HEAD réécrit au même sha, autre branche) passe', () => {
    const { dir } = repo();
    hold(dir, { pid: stranger() });
    const who = () => ({ chain: [], commands: ['reset'] });
    expect(refRefusal(dir, `${rev(dir)} ${rev(dir)} HEAD\n`, {}, who)).toBeNull();
    expect(refRefusal(dir, `${rev(dir)} ${rev(dir, 'f')} refs/heads/f\n`, {}, who)).toBeNull();
    // git 2.45+ : rattacher HEAD à main (git rebase --abort) est une réf symbolique, elle ne déplace pas main ; HEAD déplacé vers un autre commit, si
    const rebase = () => ({ chain: [], commands: ['rebase'] });
    expect(refRefusal(dir, `0000000000000000000000000000000000000000 ref:refs/heads/main HEAD\n`, {}, rebase)).toBeNull();
    expect(refRefusal(dir, `ref:refs/heads/f ref:refs/heads/main HEAD\n`, {}, rebase)).toBeNull();
    expect(refRefusal(dir, `${rev(dir)} ${rev(dir, 'f')} HEAD\n`, {}, rebase)?.text).toMatch(/^git rebase refusé/);
    // ORIG_HEAD n'annonce un déplacement que sous un merge (pull compris) : un reset --merge, le geste qui rend l'arbre, passe
    expect(refRefusal(dir, `0000000000000000000000000000000000000000 ${rev(dir)} ORIG_HEAD\n`, {}, who)).toBeNull();
    expect(refRefusal(dir, `0000000000000000000000000000000000000000 ${rev(dir)} ORIG_HEAD\n`, {}, () => ({ chain: [], commands: ['merge', 'pull'] }))?.text)
      .toMatch(/^git pull refusé .* Rien n'a changé, ni la branche ni l'arbre\./);
  });

  it('L1064 : une ligne symbolique ne passe que sur HEAD ; une branche tenue rattachée à une autre (git symbolic-ref, git 2.45+) est jugée sur le commit visé', () => {
    const { dir } = repo();
    hold(dir, { pid: stranger() });
    const who = () => ({ chain: [], commands: ['symbolic-ref'] });
    const zero = '0000000000000000000000000000000000000000';
    sh(dir, process.env, 'branch', 'pareille', 'main'); // une autre branche sur le commit de main
    // git symbolic-ref refs/heads/main refs/heads/f : main pointerait sur le commit de f
    const r = refRefusal(dir, `${rev(dir)} ref:refs/heads/f refs/heads/main\n`, {}, who);
    expect(r?.text).toMatch(/^git symbolic-ref refusé : la branche main est tenue par cadence verify --gate abc1234/);
    expect(refRefusal(dir, `ref:refs/heads/pareille ref:refs/heads/f refs/heads/main\n`, {}, who)?.text).toMatch(/^git symbolic-ref refusé : la branche main est tenue/);
    // vers une branche sans commit : main n'aurait plus de commit, refusé aussi
    expect(refRefusal(dir, `${rev(dir)} ref:refs/heads/absente refs/heads/main\n`, {}, who)?.text).toMatch(/^git symbolic-ref refusé/);
    // vers une branche sur le même commit : main ne bouge pas, la ligne passe ; redevenue une réf ordinaire au même commit aussi
    expect(refRefusal(dir, `${rev(dir)} ref:refs/heads/pareille refs/heads/main\n`, {}, who)).toBeNull();
    expect(refRefusal(dir, `ref:refs/heads/pareille ${rev(dir)} refs/heads/main\n`, {}, who)).toBeNull();
    // l'ancienne valeur symbolique ne fait pas passer un vrai déplacement
    expect(refRefusal(dir, `ref:refs/heads/pareille ${rev(dir, 'f')} refs/heads/main\n`, {}, who)?.text).toMatch(/^git symbolic-ref refusé/);
    // une branche que personne ne tient passe, et HEAD rattaché (git rebase --abort, git switch) passe toujours
    expect(refRefusal(dir, `${rev(dir, 'f')} ref:refs/heads/main refs/heads/f\n`, {}, who)).toBeNull();
    expect(refRefusal(dir, `${zero} ref:refs/heads/main HEAD\n`, {}, who)).toBeNull();
    expect(refRefusal(dir, `ref:refs/heads/main ref:refs/heads/f HEAD\n`, {}, who)).toBeNull();
    // la ligne HEAD symbolique n'arrête pas la lecture : la ligne refusée qui la suit l'est toujours
    expect(refRefusal(dir, `${zero} ref:refs/heads/main HEAD\n${rev(dir)} ref:refs/heads/f refs/heads/main\n`, {}, who)?.text).toMatch(/^git symbolic-ref refusé/);
  });

  it('suppression de la branche tenue : refusée', () => {
    const { dir } = repo();
    hold(dir, { pid: stranger() });
    expect(refRefusal(dir, `${rev(dir)} 0000000000000000000000000000000000000000 refs/heads/main\n`, {}, () => ({ chain: [], commands: ['update-ref'] })))
      .not.toBeNull();
  });
});

describe('L1062 : la garde jouée par git (hook reference-transaction installé, porte tenant main)', () => {
  it('git cherry-pick : refusé, main ne bouge pas ; le message dit l état de l arbre et le geste, qui passe et le rend propre', () => {
    const { dir, env } = repo();
    hold(dir, { pid: stranger() });
    const head = rev(dir);
    const r = sh(dir, env, 'cherry-pick', 'f~1');
    expect(r.status).not.toBe(0);
    expect(rev(dir)).toBe(head);
    expect(r.stderr).toMatch(/raf: git cherry-pick refusé : la branche main est tenue par cadence verify --gate abc1234 \(pid \d+, depuis 14:00\) — déplacer main maintenant rendrait sa porte non probante\./);
    expect(r.stderr).toMatch(/main n'a pas bougé, mais l'arbre diffère de HEAD \(1 fichier\(s\), git status\) : git cherry-pick écrit l'arbre avant la branche ; `git reset --merge` puis `git cherry-pick --quit` le rend/);
    // revue bde3787f : un autre worktree, plus « git switch -c » (dans l'arbre d'une porte, il y écrivait)
    expect(r.stderr).toMatch(/À faire : attendre sa fin \(la fin de la porte\) puis rejouer la commande, ou intégrer dans un autre worktree \(git worktree add -b <branche> <dossier> main, git cherry-pick dans <dossier>, puis l'amener sur main après\) ; .* CADENCE_PASSER_TENUE=1 pour passer outre\./);
    expect(status(dir)).toBe('A  b.txt'); // ce que dit le message est vrai
    expect(sh(dir, env, 'reset', '--merge').status).toBe(0);
    expect(sh(dir, env, 'cherry-pick', '--quit').status).toBe(0);
    expect(status(dir)).toBe('');
    expect(rev(dir)).toBe(head);
  });

  it.each([['--hard', '`git reset --merge`'], ['--keep', '`git reset --merge`'], ['--mixed', '`git reset`'], ['', '`git reset`']])(
    'git reset %s refusé : le geste dit (%s) passe et rend l arbre propre', (mode, gesture) => {
      const { dir, env } = repo();
      hold(dir, { pid: stranger() });
      const head = rev(dir);
      const r = sh(dir, env, 'reset', ...(mode ? [mode] : []), 'f');
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain(`git reset écrit l'arbre avant la branche ; ${gesture} le rend`);
      expect(status(dir)).not.toBe('');
      expect(sh(dir, env, ...gesture.slice(5, -1).split(' ')).status).toBe(0);
      expect([rev(dir), status(dir)]).toEqual([head, '']);
    });

  it('git cherry-pick de deux commits : le premier est refusé, la séquence s arrête, main ne bouge pas', () => {
    const { dir, env } = repo();
    hold(dir, { pid: stranger() });
    const head = rev(dir);
    expect(sh(dir, env, 'cherry-pick', 'f~1', 'f').status).not.toBe(0);
    expect(rev(dir)).toBe(head);
    sh(dir, env, 'reset', '--merge');
    expect(sh(dir, env, 'cherry-pick', '--quit').status).toBe(0);
    expect(status(dir)).toBe('');
  });

  it.each([['merge', '--ff-only', 'f'], ['merge', '--no-ff', '-m', 'm', 'f'], ['pull', '--ff-only', '.', 'f']])('git %s : refusé avant de toucher l arbre', (...args) => {
    const { dir, env } = repo();
    hold(dir, { pid: stranger() });
    const head = rev(dir);
    const r = sh(dir, env, ...args);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(new RegExp(`git ${args[0]} refusé : la branche main est tenue .* Rien n'a changé, ni la branche ni l'arbre\\.`));
    expect(rev(dir)).toBe(head);
    expect(status(dir)).toBe('');
  });

  it.each([['rebase', 'f'], ['pull', '--rebase', '.', 'f']])('git %s : refusé, le geste dit est git rebase --abort, qui passe et rend main', (...args) => {
    const { dir, env } = repo();
    writeFileSync(join(dir, 'm.txt'), 'm');
    sh(dir, env, 'add', 'm.txt');
    sh(dir, env, 'commit', '-qm', 'm');
    hold(dir, { pid: stranger() });
    const head = rev(dir);
    const r = sh(dir, env, ...args);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(new RegExp(`git ${args[0]} refusé : la branche main est tenue .* \`git rebase --abort\` le rend`));
    expect(rev(dir, 'refs/heads/main')).toBe(head);
    expect(sh(dir, env, 'rebase', '--abort').status).toBe(0);
    expect(rev(dir)).toBe(head);
    expect(status(dir)).toBe('');
    expect(sh(dir, env, 'symbolic-ref', 'HEAD').stdout.trim()).toBe('refs/heads/main');
  });

  it('git update-ref de main depuis un autre worktree : refusé', () => {
    const { dir, env } = repo();
    const wt = join(tempDir(), 'wt');
    sh(dir, env, 'worktree', 'add', '-q', '--detach', wt, 'f');
    hold(dir, { pid: stranger() });
    const head = rev(dir);
    const r = sh(wt, env, 'update-ref', 'refs/heads/main', 'f');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/git update-ref refusé : la branche main est tenue/);
    expect(rev(dir)).toBe(head);
    // le worktree jetable d'une porte (détaché, autre HEAD) bouge librement
    expect(sh(wt, env, 'checkout', '-q', '--detach', 'f~1').status).toBe(0);
  });

  it('git commit : toujours jugé par le pre-commit (même refus qu avant), --no-verify passe comme le dit son message', () => {
    const { dir, env } = repo();
    hold(dir, { pid: stranger() });
    writeFileSync(join(dir, 'z.txt'), 'z');
    sh(dir, env, 'add', 'z.txt');
    const r = sh(dir, env, 'commit', '-qm', 'z');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/commit refusé : la branche main est tenue/);
    expect(r.stderr).not.toMatch(/git commit refusé/);
    expect(sh(dir, env, 'commit', '-qm', 'z', '--no-verify').status).toBe(0);
  });

  it('CADENCE_PASSER_TENUE=1 : passe, en le disant', () => {
    const { dir, env } = repo();
    hold(dir, { pid: stranger() });
    const r = sh(dir, { ...env, [PASS_HELD_ENV]: '1' }, 'merge', '-q', '--ff-only', 'f');
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/raf: git merge passé outre \(CADENCE_PASSER_TENUE=1\) : la branche main est tenue par cadence verify --gate abc1234/);
    expect(rev(dir)).toBe(rev(dir, 'f'));
  });

  it('porteur mort, autre branche tenue, ou porteur ancêtre de la commande (l intégration du run, les commandes de la porte) : passe', () => {
    const { dir, env } = repo();
    hold(dir, { pid: spawnSync('true').pid! }); // sorti et récolté : un porteur mort
    hold(dir, { pid: stranger(), branch: 'autre' });
    hold(dir, { pid: process.pid, kind: 'run', label: 'cadence run test' }); // le test lance git : il en est l'ancêtre
    expect(sh(dir, env, 'cherry-pick', 'f~1').status).toBe(0);
  });

  it('deux cadence run sur main : l intégration de l un passe même sur les fichiers que l autre touche (il se rebasera, comme avant L1062)', () => {
    const { dir, env } = repo();
    const wt = join(tempDir(), 'run-a');
    sh(dir, env, 'worktree', 'add', '-q', '-b', 'cadence/run-a', wt, 'main');
    writeFileSync(join(wt, 'b.txt'), 'du run A\n');
    hold(dir, { pid: stranger(), kind: 'run', label: 'cadence run A', worktree: wt });
    hold(dir, { pid: process.pid, kind: 'run', label: 'cadence run B' }); // le run B (ce test) intègre f~1, qui crée b.txt
    const r = sh(dir, env, 'merge', '-q', '--ff-only', 'f~1');
    expect(r.stderr).toBe('');
    expect(rev(dir)).toBe(rev(dir, 'f~1'));
  });

  it('sous un cadence run : refusé sur un fichier que le run touche (nommé), un déplacement disjoint passe', () => {
    const { dir, env } = repo();
    const wt = join(tempDir(), 'run');
    sh(dir, env, 'worktree', 'add', '-q', '-b', 'cadence/run-x', wt, 'main');
    writeFileSync(join(wt, 'b.txt'), 'du run\n');
    hold(dir, { pid: stranger(), kind: 'run', label: 'cadence run 20261210-1', worktree: wt });
    const r = sh(dir, env, 'cherry-pick', 'f~1');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/git cherry-pick refusé : la branche main est tenue par cadence run 20261210-1 .* sur des fichiers que le run touche aussi : b\.txt — déplacer main ici lui ferait échouer son intégration\./);
    expect(r.stderr).toMatch(/attendre sa fin \(cadence run --liste\)/);
    sh(dir, env, 'reset', '-q', '--merge');
    sh(dir, env, 'cherry-pick', '--quit');
    // f ne touche que a.txt : disjoint du run, il se rebasera dessus
    const disjoint = sh(dir, env, 'cherry-pick', 'f');
    expect(disjoint.stderr).toBe('');
    expect(disjoint.status).toBe(0);
  });

  it('sans fichier de tenue, raf n est pas lancé (le hook tourne à chaque transaction) ; un script maison après le bloc reçoit toujours l entrée', () => {
    const bin = tempDir();
    const log = join(tempDir(), 'raf.log');
    writeFileSync(join(bin, 'raf'), `#!/bin/sh\necho "$@" >> ${log}\ncat >> ${log}\n`);
    chmodSync(join(bin, 'raf'), 0o755);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    /** Un dépôt avec le script maison (qui note chaque transaction), avec ou sans le bloc raf devant lui ; rend le chemin de ses notes. */
    const depot = (avecRaf: boolean) => {
      const dir = gitRepo(tempDir()), seen = join(tempDir(), 'maison.log'), hooks = join(dir, '.git', 'hooks');
      mkdirSync(hooks, { recursive: true });
      writeFileSync(join(hooks, 'reference-transaction'), `#!/bin/sh\necho "$1 $(cat)" >> ${seen}\n`);
      chmodSync(join(hooks, 'reference-transaction'), 0o755);
      if (avecRaf) installHook(dir);
      return { dir, seen };
    };
    const commit = (dir: string, f: string) => { writeFileSync(join(dir, f), f); sh(dir, env, 'add', f); return sh(dir, env, 'commit', '-qm', f).status; };
    // ce que git donne au script maison seul (témoin) : les lignes dépendent de la version de git (2.43 passe la ligne HEAD avant refs/heads/main ; 2.53 ne passe plus HEAD, passe AUTO_MERGE)
    const sans = (t: string) => t.replace(/\b[0-9a-f]{40}\b/g, '<sha>');
    const temoin = depot(false), d = depot(true);
    const script = readFileSync(join(d.dir, '.git', 'hooks', 'reference-transaction'), 'utf8');
    expect(script.indexOf('# >>> raf (cadence)')).toBeLessThan(script.indexOf('maison'));
    expect([commit(temoin.dir, 'x'), commit(d.dir, 'x')]).toEqual([0, 0]);
    expect(existsSync(log) ? readFileSync(log, 'utf8') : '').not.toMatch(/reference-transaction/); // pre- et post-commit l'appellent
    expect(readFileSync(d.seen, 'utf8')).toMatch(/^prepared \w+ \w+ (HEAD\n\w+ \w+ )?refs\/heads\/main$/m); // git 2.43 passe HEAD d'abord, 2.45+ non
    expect(sans(readFileSync(d.seen, 'utf8'))).toBe(sans(readFileSync(temoin.seen, 'utf8'))); // reçue entière, telle que git la donne
    // avec un fichier de tenue, raf reçoit les lignes, et le script maison les reçoit encore après lui
    hold(d.dir, { pid: stranger() });
    const avant = rev(d.dir);
    expect([commit(temoin.dir, 'y'), commit(d.dir, 'y')]).toEqual([0, 0]);
    expect(readFileSync(log, 'utf8')).toMatch(new RegExp(`^hook reference-transaction\\n(\\S+ \\S+ \\S+\\n)*${avant} ${rev(d.dir)} refs/heads/main$`, 'm'));
    expect(sans(readFileSync(d.seen, 'utf8'))).toBe(sans(readFileSync(temoin.seen, 'utf8')));
  });
});

/** Une porte en place (verifyGate réel, verify.inPlace: true) dont l'étape attend un drapeau ; `during` joue pendant qu'elle tient l'arbre. */
/** Plus que l'intervalle où la porte relit son arbre (1 s) : une écriture laissée ce temps-là est vue, sans dépendre des événements du système. */
const SEEN_MS = 1_500;
const pause = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** Commite la config de la porte (son étape attend `flag` après avoir touché `started`). */
function gateConfig(dir: string, env: NodeJS.ProcessEnv): { flag: string; started: string } {
  const flag = join(tempDir(), 'fin');
  const started = join(tempDir(), 'debut');
  writeFileSync(join(dir, 'cadence.yaml'), `porte:\n  test: ${JSON.stringify(`touch ${started}; while [ ! -f ${flag} ]; do sleep 0.1; done`)}\nverify:\n  inPlace: true\n`);
  sh(dir, env, 'add', 'cadence.yaml');
  sh(dir, env, 'commit', '-qm', 'porte');
  return { flag, started };
}

async function withGate(
  dir: string, env: NodeJS.ProcessEnv, during: (sha: string) => void | Promise<void>, config = gateConfig(dir, env),
): Promise<{ sha: string; out: string; code: string }> {
  const { flag, started } = config;
  const sha = rev(dir);
  const out = join(tempDir(), 'porte.out');
  const f = join(tempDir(), 'porte.ts');
  writeFileSync(f, `import { writeFileSync, appendFileSync } from 'node:fs';\n`
    + `import { verifyGate } from ${src('src/verify/verify-gate.ts')};\n`
    + `import { VEILLE_STABLE } from ${src('test/horloge-stable.mjs')};\n`
    + `import { readPorteConfig } from ${src('src/porte/porte-config.ts')};\n`
    + `import { readVerifyConfig } from ${src('src/verify/verify-config.ts')};\n`
    + `const y = ${JSON.stringify(join(dir, 'cadence.yaml'))};\n`
    + `const code = await verifyGate({ repo: ${JSON.stringify(dir)}, sha: ${JSON.stringify(sha)}, config: readPorteConfig(y), verify: readVerifyConfig(y), out: (l) => appendFileSync(${JSON.stringify(out)}, l + '\\n'), horloge: () => VEILLE_STABLE });\n`
    + `writeFileSync(${JSON.stringify(out)} + '.code', String(code));\n`);
  const c = spawn(VITE_NODE, [f], { stdio: 'ignore' });
  const done = new Promise((r) => c.on('exit', r));
  try {
    const t0 = Date.now();
    while (!existsSync(started) && Date.now() - t0 < 60_000) await new Promise((r) => setTimeout(r, 50));
    expect(readdirSync(join(dir, '.git', 'cadence', HELD_DIR))).toHaveLength(1);
    await during(sha);
  } finally {
    writeFileSync(flag, '');
    await done;
  }
  return { sha, out: readFileSync(out, 'utf8'), code: readFileSync(`${out}.code`, 'utf8') };
}

describe('L1062, la mesure : une porte en place n est plus rendue non probante par un cherry-pick ou un merge du lead', () => {
  it('pendant verify --gate en place, le merge du lead est refusé avant l arbre : la porte finit verte (code 0, pas 2)', async () => {
    const { dir, env } = repo();
    const g = await withGate(dir, env, (sha) => {
      const merge = sh(dir, env, 'merge', '--ff-only', 'f');
      expect(merge.status).not.toBe(0);
      expect(merge.stderr).toMatch(new RegExp(`git merge refusé : la branche main est tenue par cadence verify --gate ${sha.slice(0, 7)}`));
    });
    expect(g.out).not.toMatch(/non probant/);
    expect(g.code).toBe('0');
    expect(rev(dir)).toBe(g.sha);
    // la porte rendue, la même commande passe
    expect(sh(dir, env, 'cherry-pick', 'f~1').status).toBe(0);
  });

  // Mis à jour par la revue (bde3787f, mineur 3 et second avis) : un cherry-pick refusé a écrit l'arbre avant d'être refusé ; rendu ensuite par
  // git reset --merge, les étapes de la porte ont pu le lire. La porte finissait verte : elle finit non probante, et le message du refus le disait.
  it('un cherry-pick refusé écrit l arbre avant la branche : même rendu, la porte finit non probante (code 2), comme le refus l annonce', async () => {
    const { dir, env } = repo();
    let said = '';
    const g = await withGate(dir, env, () => {
      const pick = sh(dir, env, 'cherry-pick', 'f~1');
      expect(pick.status).not.toBe(0);
      said = pick.stderr;
      pause(SEEN_MS);
      expect(sh(dir, env, 'reset', '--merge').status).toBe(0);
      expect(sh(dir, env, 'cherry-pick', '--quit').status).toBe(0);
      expect(status(dir)).toBe('');
    });
    expect(said).toMatch(/la porte a pu lire cette écriture : elle finira non probante, la rejouer une fois l'arbre rendu/);
    expect(g.code).toBe('2');
    expect(g.out).toMatch(/verdict non probant — l'arbre principal a été écrit \(à \d\d:\d\d:\d\d : A {2}b\.txt\) puis rendu pendant la porte/);
    expect(rev(dir)).toBe(g.sha);
  });
});

describe('L1062, revue bde3787f : le geste conseillé, l arbre de la porte, les écritures sans réf, le commit commencé avant la tenue', () => {
  it('majeur 1 : le refus conseille un autre worktree (pas git switch -c) ; le geste suivi passe et la porte finit verte', async () => {
    const { dir, env } = repo();
    const wt = join(tempDir(), 'integ');
    const g = await withGate(dir, env, () => {
      const merge = sh(dir, env, 'merge', '--ff-only', 'f');
      expect(merge.status).not.toBe(0);
      expect(merge.stderr).toMatch(/intégrer dans un autre worktree \(git worktree add -b <branche> <dossier> main, git merge dans <dossier>, puis l'amener sur main après\)/);
      expect(merge.stderr).not.toMatch(/switch/);
      // le geste, à la lettre
      expect(sh(dir, env, 'worktree', 'add', '-q', '-b', 'integ', wt, 'main').status).toBe(0);
      const there = sh(wt, env, 'merge', '-q', '--no-edit', 'f');
      expect(there.stderr).toBe('');
      expect(there.status).toBe(0);
      expect(existsSync(join(wt, 'b.txt'))).toBe(true);
      pause(SEEN_MS);
    });
    expect(g.out).not.toMatch(/non probant/);
    expect(g.code).toBe('0');
    expect([rev(dir), status(dir)]).toEqual([g.sha, '']);
    expect(rev(wt, 'HEAD^2')).toBe(rev(dir, 'f'));
  });

  it('majeur 1, l ancien geste : git switch -c dans l arbre de la porte passe (HEAD reste au sha), le merge qui suit y est refusé avant l arbre', async () => {
    const { dir, env } = repo();
    const g = await withGate(dir, env, () => {
      expect(sh(dir, env, 'switch', '-qc', 'integ').status).toBe(0);
      const merge = sh(dir, env, 'merge', '--no-edit', 'f');
      expect(merge.status).not.toBe(0);
      expect(merge.stderr).toMatch(/git merge refusé : l'arbre .* est celui de cadence verify --gate \w+ \(pid \d+, depuis \d\d:\d\d\), qui tient main — y changer HEAD rendrait sa porte non probante\. Rien n'a changé, ni la branche ni l'arbre\./);
      expect([rev(dir, 'integ'), status(dir)]).toEqual([rev(dir, 'main'), '']);
      // une mise à jour directe de la branche que l'arbre porte maintenant : refusée aussi
      expect(sh(dir, env, 'update-ref', 'refs/heads/integ', 'f').status).not.toBe(0);
      expect(sh(dir, env, 'switch', '-q', 'main').status).toBe(0);
      pause(SEEN_MS);
    });
    expect(g.out).not.toMatch(/non probant/);
    expect(g.code).toBe('0');
    // la porte rendue, la branche integ bouge librement
    expect(sh(dir, env, 'update-ref', 'refs/heads/integ', 'f').status).toBe(0);
  });

  it('mineur 2 : un git reset --soft refusé n écrit rien ; le message le dit sans se contredire, la porte finit verte', async () => {
    const { dir, env } = repo();
    const g = await withGate(dir, env, () => {
      const r = sh(dir, env, 'reset', '--soft', 'HEAD~1');
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/main n'a pas bougé et l'arbre est propre : la porte n'a rien vu\./);
      expect(r.stderr).not.toMatch(/non probante, la rejouer|finira non probante/);
      pause(SEEN_MS);
    });
    expect(g.out).not.toMatch(/non probant/);
    expect(g.code).toBe('0');
  });

  it('mineur 2, l autre côté : un git reset --mixed refusé a écrit l index ; rendu, la porte finit non probante', async () => {
    const { dir, env } = repo();
    const g = await withGate(dir, env, () => {
      const r = sh(dir, env, 'reset', '--mixed', 'f');
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/l'arbre diffère de HEAD .* `git reset` le rend .* elle finira non probante/);
      pause(SEEN_MS);
      expect(sh(dir, env, 'reset', '-q').status).toBe(0);
      expect(status(dir)).toBe('');
    });
    expect(g.code).toBe('2');
    expect(g.out).toMatch(/verdict non probant — l'arbre principal a été écrit \(à [\d:]+ : .*a\.txt.*\) puis rendu pendant la porte/);
  });

  it('mineur 3 : git cherry-pick -n ne déplace aucune réf (rien à refuser) ; écrit puis rendu par git reset --merge, la porte finit non probante', async () => {
    const { dir, env } = repo();
    const g = await withGate(dir, env, () => {
      const r = sh(dir, env, 'cherry-pick', '-n', 'f~1');
      expect(r.status).toBe(0);
      expect(status(dir)).toBe('A  b.txt');
      pause(SEEN_MS);
      expect(sh(dir, env, 'reset', '-q', '--merge').status).toBe(0);
      expect(status(dir)).toBe('');
    });
    expect(g.code).toBe('2');
    expect(g.out).toMatch(/verdict non probant — l'arbre principal a été écrit \(à \d\d:\d\d:\d\d : A {2}b\.txt\) puis rendu pendant la porte/);
    expect(g.out).not.toMatch(/porte \w+ verte|✓ .* vert/);
  });

  it('second avis : un git commit ouvert dans l éditeur avant la tenue, validé pendant, est refusé (le pre-commit ne l a pas vu) ; la porte finit verte', async () => {
    const { dir, env } = repo();
    const config = gateConfig(dir, env);
    const editing = join(tempDir(), 'edite'), release = join(tempDir(), 'valide');
    const editor = join(tempDir(), 'editeur.sh');
    writeFileSync(editor, `#!/bin/sh\ntouch ${editing}\nwhile [ ! -f ${release} ]; do sleep 0.05; done\necho "z" > "$1"\n`);
    chmodSync(editor, 0o755);
    // un commit vide : l'arbre reste propre, la porte en place peut partir pendant qu'il attend dans l'éditeur
    const c = spawn('git', ['commit', '--allow-empty'], { cwd: dir, env: { ...env, GIT_EDITOR: editor }, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    c.stderr.on('data', (d) => { err += String(d); });
    const committed = new Promise<number | null>((r) => c.on('exit', r));
    try {
      const t0 = Date.now();
      while (!existsSync(editing) && Date.now() - t0 < 30_000) pause(50);
      // le commit attend : son pre-commit est passé (aucune tenue). La porte prend l'arbre, puis le lead valide le message.
      const g = await withGate(dir, env, async () => {
        const before = rev(dir);
        writeFileSync(release, '');
        expect(await committed).not.toBe(0);
        expect(err).toMatch(/git commit refusé : la branche main est tenue par cadence verify --gate \w+ .* \(git commit commencé avant la tenue : le pre-commit ne l'a pas jugé\)/);
        expect(err).toMatch(/le commit n'est pas fait/);
        expect(rev(dir)).toBe(before);
      }, config);
      expect(g.code).toBe('0');
      expect(rev(dir)).toBe(g.sha);
    } finally {
      writeFileSync(release, '');
      c.kill();
    }
  });

  it('second avis : en tête détachée, la porte tient son arbre ; un merge y est refusé avant l arbre (aussi par un chemin à lien symbolique)', async () => {
    const { dir, env } = repo();
    sh(dir, env, 'switch', '-q', '--detach');
    const link = join(tempDir(), 'lien');
    symlinkSync(dir, link);
    const g = await withGate(dir, env, () => {
      const held = JSON.parse(readFileSync(join(dir, '.git', 'cadence', HELD_DIR, readdirSync(join(dir, '.git', 'cadence', HELD_DIR))[0]!), 'utf8'));
      expect(held).toMatchObject({ kind: 'porte', branch: '', arbre: realpathSync(dir) });
      for (const cwd of [dir, link]) {
        const merge = sh(cwd, env, 'merge', '--no-edit', 'f');
        expect(merge.status).not.toBe(0);
        expect(merge.stderr).toMatch(/git merge refusé : l'arbre .* est celui de cadence verify --gate \w+ .*, en tête détachée — y changer HEAD rendrait sa porte non probante\. Rien n'a changé/);
      }
      expect(status(dir)).toBe('');
      pause(SEEN_MS);
    });
    expect(g.code).toBe('0');
    expect(rev(dir)).toBe(g.sha);
  });
});

describe('L1062, revue bde3787f : refRefusal d un git commit selon son départ', () => {
  const line = (dir: string) => `${rev(dir)} ${rev(dir, 'f')} refs/heads/main\n`;
  const since = Date.parse('2026-12-10T14:00:00.000Z');
  it('commencé avant la tenue : jugé et refusé ; après : laissé au pre-commit ; départ illisible : laissé au pre-commit (comme avant)', () => {
    const { dir } = repo();
    hold(dir, { pid: stranger() });
    const commit = (typedStart: number | null) => () => ({ chain: [], commands: ['commit'], typedStart });
    expect(refRefusal(dir, line(dir), {}, commit(since - 1))?.text).toMatch(/^git commit refusé .* \(git commit commencé avant la tenue/);
    expect(refRefusal(dir, line(dir), {}, commit(since + 1))).toBeNull();
    expect(refRefusal(dir, line(dir), {}, commit(null))).toBeNull();
    // un cherry-pick, quel que soit son départ, est toujours jugé
    expect(refRefusal(dir, line(dir), {}, () => ({ chain: [], commands: ['cherry-pick'], typedStart: since + 1 }))?.text).toMatch(/^git cherry-pick refusé/);
  });

  it('processStartedAt : l heure de départ d un processus vivant, à la seconde près ; null pour un pid absent', () => {
    const t0 = Date.now();
    const pid = stranger();
    const at = processStartedAt(pid);
    expect(at).not.toBeNull();
    expect(Math.abs(at! - t0)).toBeLessThan(2_000);
    expect(processStartedAt(spawnSync('true').pid!)).toBeNull();
  });
});

it('raf hook reference-transaction : sans entrée lisible ni tenue, code 0', () => {
  const dir = gitRepo(tempDir());
  const err: string[] = [];
  const code = run(['hook', 'reference-transaction'], { cwd: dir, env: {}, out: () => {}, err: (l) => err.push(l), stdin: () => 'x y HEAD\n', now: () => new Date() });
  expect(code).toBe(0);
  expect(err).toEqual([]);
});

// L1109 : un porteur (l'intégration d'un cadence run) passait la garde partout ; dans l'arbre d'une porte jouée en place par un autre, son avance
// rapide la rendait non probante (vécu 08-12 maritime, 30 min). Elle y est refusée avant l'arbre ; la porte finit verte, le run rend le lot.
describe('L1109 : l avance rapide d un run dans l arbre d une porte en place', () => {
  it('merge --ff-only du run (porteur), update-ref de main depuis son worktree : refusés avant l arbre, la porte finit verte ; la porte rendue, la même avance passe', async () => {
    const { dir, env } = repo();
    const config = gateConfig(dir, env);
    // la branche du run : un commit au-delà de main (une vraie avance rapide)
    const wt = join(tempDir(), 'run');
    sh(dir, env, 'worktree', 'add', '-q', '-b', 'cadence/run-r', wt, 'main');
    writeFileSync(join(wt, 'r.txt'), 'du run\n');
    sh(wt, env, 'add', 'r.txt');
    sh(wt, env, 'commit', '-qm', 'r');
    const g = await withGate(dir, env, (sha) => {
      hold(dir, { pid: process.pid, kind: 'run', label: 'cadence run R' }); // le run (ce test) est l'ancêtre de git
      const merge = sh(dir, env, 'merge', '-q', '--ff-only', 'cadence/run-r');
      expect(merge.status).not.toBe(0);
      expect(merge.stderr).toMatch(new RegExp(`git merge refusé : la branche main est tenue par cadence verify --gate ${sha.slice(0, 7)} .* — déplacer main maintenant rendrait sa porte non probante\\.`));
      // revue L1109, défaut 1 : ce refus devient le détail du refus-integration du run ; le geste est sa reprise, pas un git rejoué à la main
      expect(merge.stderr).toMatch(/À faire : rien à la main — le run finit en refus-integration, son worktree et sa branche gardés ; une fois la porte finie, cadence run --reponse R "intègre" l'intègre et le clôt/);
      expect(merge.stderr).not.toMatch(/rejouer la commande|pour passer outre|git worktree add/);
      // depuis un autre arbre (la branche que porte l'arbre de la porte) : refusé aussi
      const upd = sh(wt, env, 'update-ref', 'refs/heads/main', 'cadence/run-r');
      expect(upd.status).not.toBe(0);
      expect(status(dir)).toBe('');
      expect(rev(dir)).toBe(sha);
      pause(SEEN_MS);
    }, config);
    expect(g.out).not.toMatch(/non probant/);
    expect(g.code).toBe('0');
    expect(rev(dir)).toBe(g.sha);
    const apres = sh(dir, env, 'merge', '-q', '--ff-only', 'cadence/run-r');
    expect(apres.stderr).toBe('');
    expect(rev(dir)).toBe(rev(dir, 'cadence/run-r'));
  });

  it('la porte en place elle-même (ses commandes), et un run sans porte en place à côté : passent comme avant', () => {
    const { dir, env } = repo();
    const d = join(dir, '.git', 'cadence', HELD_DIR);
    mkdirSync(d, { recursive: true });
    // la porte en place, ancêtre de la commande (ses étapes) : son propre arbre ne la retient pas
    writeFileSync(join(d, `porte-${process.pid}.json`), JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? undefined, kind: 'porte',
      label: 'cadence verify --gate abc1234', branch: 'main', since: '2026-12-10T14:00:00.000Z', arbre: realpathSync(dir) }));
    expect(sh(dir, env, 'cherry-pick', 'f~1').status).toBe(0);
    const line = `${rev(dir)} ${rev(dir, 'f')} refs/heads/main\n`;
    const self = () => ({ chain: [process.pid], commands: ['merge'] });
    expect(refRefusal(dir, line, {}, self)).toBeNull();
    // un run porteur, une porte d'un autre processus sans arbre (d'avant L1062) : rien n'est jugé pour le run
    writeFileSync(join(d, `porte-${process.pid}.json`), JSON.stringify({ pid: stranger(), kind: 'porte', label: 'x', branch: 'main', since: '2026-12-10T14:00:00.000Z' }));
    writeFileSync(join(d, `run-${process.pid}.json`), JSON.stringify({ pid: process.pid, kind: 'run', label: 'cadence run R', branch: 'main', since: '2026-12-10T14:00:00.000Z' }));
    expect(refRefusal(dir, line, {}, self)).toBeNull();
  });

  it('revue L1109, défaut 1 : le refus fait au run nomme sa reprise (id tiré de son label, sinon cadence run --liste) ; celui fait au lead garde son geste', () => {
    const { dir } = repo();
    const d = join(dir, '.git', 'cadence', HELD_DIR);
    mkdirSync(d, { recursive: true });
    const autre = stranger();
    writeFileSync(join(d, `porte-${autre}.json`), JSON.stringify({ pid: autre, kind: 'porte', label: 'cadence verify --gate abc1234', branch: 'main',
      since: '2026-12-10T14:00:00.000Z', arbre: realpathSync(dir) }));
    const line = `${rev(dir)} ${rev(dir, 'f')} refs/heads/main\n`;
    const self = () => ({ chain: [process.pid], commands: ['merge'] });
    const tenirRun = (label: string) => writeFileSync(join(d, `run-${process.pid}.json`), JSON.stringify({ pid: process.pid, kind: 'run', label, branch: 'main',
      since: '2026-12-10T14:00:00.000Z' }));
    tenirRun('cadence run 20261210-abc');
    expect(refRefusal(dir, line, {}, self)?.text).toMatch(/cadence run --reponse 20261210-abc "intègre" l'intègre et le clôt/);
    tenirRun('un run au label inattendu');
    expect(refRefusal(dir, line, {}, self)?.text).toMatch(/cadence run --reponse <id> "intègre" \(id : cadence run --liste\)/);
    // le lead (aucune tenue à lui) : le geste d'avant, rejouer après la porte ou un autre worktree
    rmSync(join(d, `run-${process.pid}.json`));
    const lead = refRefusal(dir, line, {}, () => ({ chain: [stranger()], commands: ['merge'] }))?.text;
    expect(lead).toMatch(/attendre sa fin \(la fin de la porte\) puis rejouer la commande/);
    expect(lead).not.toMatch(/cadence run --reponse/);
  });
});
