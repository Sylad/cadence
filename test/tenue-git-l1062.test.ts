import { afterEach, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { installHook } from '../src/hook/hook.js';
import { processStart } from '../src/proc.js';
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
    // ORIG_HEAD n'annonce un déplacement que sous un merge (pull compris) : un reset --merge, le geste qui rend l'arbre, passe
    expect(refRefusal(dir, `0000000000000000000000000000000000000000 ${rev(dir)} ORIG_HEAD\n`, {}, who)).toBeNull();
    expect(refRefusal(dir, `0000000000000000000000000000000000000000 ${rev(dir)} ORIG_HEAD\n`, {}, () => ({ chain: [], commands: ['merge', 'pull'] }))?.text)
      .toMatch(/^git pull refusé .* Rien n'a changé, ni la branche ni l'arbre\./);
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
    expect(r.stderr).toMatch(/À faire : attendre sa fin \(la fin de la porte\) puis rejouer la commande, ou intégrer sur une autre branche .* CADENCE_PASSER_TENUE=1 pour passer outre\./);
    expect(status(dir)).toBe('A  b.txt'); // ce que dit le message est vrai
    expect(sh(dir, env, 'reset', '--merge').status).toBe(0);
    expect(sh(dir, env, 'cherry-pick', '--quit').status).toBe(0);
    expect(status(dir)).toBe('');
    expect(rev(dir)).toBe(head);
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
    const dir = gitRepo(tempDir());
    const bin = tempDir();
    const log = join(tempDir(), 'raf.log');
    writeFileSync(join(bin, 'raf'), `#!/bin/sh\necho "$@" >> ${log}\ncat >> ${log}\n`);
    chmodSync(join(bin, 'raf'), 0o755);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const seen = join(tempDir(), 'maison.log');
    const hooks = join(dir, '.git', 'hooks');
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, 'reference-transaction'), `#!/bin/sh\necho "$1 $(cat)" >> ${seen}\n`);
    chmodSync(join(hooks, 'reference-transaction'), 0o755);
    installHook(dir);
    const script = readFileSync(join(hooks, 'reference-transaction'), 'utf8');
    expect(script.indexOf('# >>> raf (cadence)')).toBeLessThan(script.indexOf('maison'));
    writeFileSync(join(dir, 'x'), 'x');
    sh(dir, env, 'add', 'x');
    expect(sh(dir, env, 'commit', '-qm', 'x').status).toBe(0);
    expect(existsSync(log) ? readFileSync(log, 'utf8') : '').not.toMatch(/reference-transaction/); // pre- et post-commit l'appellent
    expect(readFileSync(seen, 'utf8')).toMatch(/^prepared \w+ \w+ HEAD\n\w+ \w+ refs\/heads\/main$/m);
    // avec un fichier de tenue, raf reçoit les lignes
    hold(dir, { pid: stranger() });
    writeFileSync(join(dir, 'y'), 'y');
    sh(dir, env, 'add', 'y');
    sh(dir, env, 'commit', '-qm', 'y');
    expect(readFileSync(log, 'utf8')).toMatch(/^hook reference-transaction\n\w+ \w+ HEAD$/m);
    expect(readFileSync(seen, 'utf8').match(/^prepared \w+ \w+ HEAD\n\w+ \w+ refs\/heads\/main$/gm)).toHaveLength(2); // rendue après raf
  });
});

describe('L1062, la mesure : une porte en place n est plus rendue non probante par un cherry-pick ou un merge du lead', () => {
  it('pendant verify --gate en place, merge et cherry-pick du lead refusés ; le lead rend l arbre ; la porte finit verte (code 0, pas 2)', async () => {
    const { dir, env } = repo();
    const flag = join(tempDir(), 'fin');
    const started = join(tempDir(), 'debut');
    writeFileSync(join(dir, 'cadence.yaml'), `porte:\n  test: ${JSON.stringify(`touch ${started}; while [ ! -f ${flag} ]; do sleep 0.1; done`)}\nverify:\n  inPlace: true\n`);
    sh(dir, env, 'add', 'cadence.yaml');
    sh(dir, env, 'commit', '-qm', 'porte');
    const sha = rev(dir);
    const out = join(tempDir(), 'porte.out');
    const f = join(tempDir(), 'porte.ts');
    writeFileSync(f, `import { writeFileSync, appendFileSync } from 'node:fs';\n`
      + `import { verifyGate } from ${src('src/verify/verify-gate.ts')};\n`
      + `import { readPorteConfig } from ${src('src/porte/porte-config.ts')};\n`
      + `import { readVerifyConfig } from ${src('src/verify/verify-config.ts')};\n`
      + `const y = ${JSON.stringify(join(dir, 'cadence.yaml'))};\n`
      + `const code = await verifyGate({ repo: ${JSON.stringify(dir)}, sha: ${JSON.stringify(sha)}, config: readPorteConfig(y), verify: readVerifyConfig(y), out: (l) => appendFileSync(${JSON.stringify(out)}, l + '\\n') });\n`
      + `writeFileSync(${JSON.stringify(out)} + '.code', String(code));\n`);
    const c = spawn(VITE_NODE, [f], { stdio: 'ignore' });
    const done = new Promise((r) => c.on('exit', r));
    try {
      const t0 = Date.now();
      while (!existsSync(started) && Date.now() - t0 < 60_000) await new Promise((r) => setTimeout(r, 50));
      expect(readdirSync(join(dir, '.git', 'cadence', HELD_DIR))).toHaveLength(1);
      const merge = sh(dir, env, 'merge', '--ff-only', 'f');
      expect(merge.status).not.toBe(0);
      expect(merge.stderr).toMatch(new RegExp(`git merge refusé : la branche main est tenue par cadence verify --gate ${sha.slice(0, 7)}`));
      const pick = sh(dir, env, 'cherry-pick', 'f~1');
      expect(pick.status).not.toBe(0);
      expect(sh(dir, env, 'reset', '--merge').status).toBe(0);
      expect(sh(dir, env, 'cherry-pick', '--quit').status).toBe(0);
    } finally {
      writeFileSync(flag, '');
      await done;
    }
    expect(readFileSync(out, 'utf8')).not.toMatch(/non probant/);
    expect(readFileSync(`${out}.code`, 'utf8')).toBe('0');
    expect(rev(dir)).toBe(sha);
    // la porte rendue, la même commande passe
    expect(sh(dir, env, 'cherry-pick', 'f~1').status).toBe(0);
  });
});

it('raf hook reference-transaction : sans entrée lisible ni tenue, code 0', () => {
  const dir = gitRepo(tempDir());
  const err: string[] = [];
  const code = run(['hook', 'reference-transaction'], { cwd: dir, env: {}, out: () => {}, err: (l) => err.push(l), stdin: () => 'x y HEAD\n', now: () => new Date() });
  expect(code).toBe(0);
  expect(err).toEqual([]);
});
