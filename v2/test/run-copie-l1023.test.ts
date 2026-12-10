// L1023 (étude L1019 § 6) : le worktree d'un cadence run reçoit les fichiers ignorés de porte.worktreeFiles (L789) avant la session, et un worktree
// dont le package-lock.json n'est pas celui de l'arbre principal (d'où viennent ses node_modules) voit npm ci au lancement.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const commit = (repo: string, m: string) => { git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', m); };

describe('L1023 : fichiers ignorés nommés dans le worktree du run', () => {
  it('porte.worktreeFiles : .termes-prives copié avant la session, dit au lancement ; la porte qui le lit est verte du premier coup', () => {
    const repo = depot('grep -q terme .termes-prives');
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: grep -q terme .termes-prives\n  worktreeFiles: [.termes-prives]\n');
    writeFileSync(join(repo, '.gitignore'), 'node_modules\n.termes-prives\n');
    commit(repo, 'worktreeFiles');
    writeFileSync(join(repo, '.termes-prives'), 'terme\n');
    const { l, out } = io(), vus: boolean[] = [];
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([(cwd) => { vus.push(existsSync(join(cwd, '.termes-prives'))); commite('fait.txt')(cwd); }]), out });
    expect(vus).toEqual([true]);
    expect(relire(e).etat).toBe('integre');
    expect(relire(e).corrections ?? []).toEqual([]);
    expect(l).toContain(`cadence run ${e.id} : fichiers ignorés copiés (porte.worktreeFiles) : .termes-prives`);
  });

  it('sans la clé, le même fichier ignoré n\'est pas repris (rien n\'est deviné)', () => {
    const repo = depot('true');
    writeFileSync(join(repo, '.gitignore'), 'node_modules\n.termes-prives\n');
    commit(repo, 'ignore');
    writeFileSync(join(repo, '.termes-prives'), 'terme\n');
    const vus: boolean[] = [];
    executerRun({ repo, demande: 'x', exec: fauxClaude([(cwd) => { vus.push(existsSync(join(cwd, '.termes-prives'))); commite('fait.txt')(cwd); }]), out: () => {} });
    expect(vus).toEqual([false]);
  });
});

describe('L1023 : verrou du worktree autre que celui de l\'installation', () => {
  it('package-lock.json modifié sans commit dans l\'arbre principal (node_modules installé depuis lui) : npm ci dans le worktree au lancement, puis la session', () => {
    const repo = depot('true');
    const lock = (x: string) => JSON.stringify({ lockfileVersion: 3, x, packages: { '': { name: 'x' } } });
    writeFileSync(join(repo, 'package-lock.json'), lock('commit'));
    commit(repo, 'verrou');
    writeFileSync(join(repo, 'package-lock.json'), lock('installation'));
    const bin = join(dossierTemp('npm-'), 'bin'), log = join(bin, 'npm.log');
    mkdirSync(bin);
    writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$PWD $*" >> ${log}\nrm -rf node_modules && mkdir node_modules\n`);
    chmodSync(join(bin, 'npm'), 0o755);
    const avant = process.env.PATH, { l, out } = io(), appels: unknown[] = [];
    process.env.PATH = `${bin}:${avant}`;
    try {
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out });
      expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([`${e.worktree} ci`]);
      expect(appels).toHaveLength(1);
      expect(l.join('\n')).toContain('./node_modules copié de l\'arbre principal, installé depuis un autre ./package-lock.json (L1023) : npm ci joué dans');
      expect(existsSync(join(repo, 'node_modules', 'dep', 'index.js'))).toBe(true);
    } finally { process.env.PATH = avant; }
  });
});
