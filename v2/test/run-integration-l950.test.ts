// L950 (suite de la revue de L865) : le test à deux vrais processus de L865 restait vert sans le verrou d'intégration, le réessai sur index.lock suffisait.
// Ici, le cas « modifications non commitées dans l'arbre principal » de L774, que le réessai ne couvre pas, joué sans dépendre d'un tirage : un premier run
// tient le verrou et son avance rapide (ralentie) a écrit dans l'arbre principal un fichier que le second modifie aussi, sans avoir encore bougé main.
// Sans le verrou, le second lit cet arbre à mi-chemin et rend refus-integration ; avec, il attend, voit main avancé, se rebase et s'intègre.
// Puis : seul un verrou git présent (« File exists ») est réessayé ; un conflit de ref durable est rendu sans les 5 s d'essais.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ESSAIS_VERROU_GIT, fichierIntegration, gitAvecReessai } from '../src/run/integration.js';
import { executerRun } from '../src/run/run.js';
import { debutProcessus } from '../src/verrou.js';
import { depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const LIGNES = Array.from({ length: 12 }, (_, i) => `ligne ${i + 1}`);
const ecrire = (f: string, l: string[]) => writeFileSync(f, `${l.join('\n')}\n`);
const commit = (cwd: string, m: string) => git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qam', m);

/**
 * Le premier run, au milieu de son avance rapide : `commun.txt` (sa première ligne changée) est écrit dans l'arbre principal, main n'a pas encore bougé.
 * Il finit (commit, verrou rendu) 2 s après que la porte du second a écrit `barriere` : le second lit l'arbre principal dans cet intervalle. Petit-fils
 * détaché (repris par init à sa mort : jamais zombie pendant l'appel synchrone de executerRun), qui tient le verrou d'intégration sous son pid.
 */
function premierRunEnCours(repo: string, barriere: string): number {
  const premiere = [...LIGNES]; premiere[0] = 'ligne 1 (premier run)';
  const script = `printf '%s\\n' ${premiere.map((l) => `'${l}'`).join(' ')} > commun.txt
for i in $(seq 600); do [ -f '${barriere}' ] && break; sleep 0.05; done; sleep 2
git -c user.email=t@t -c user.name=t commit -qam 'premier run'; rm -f '${fichierIntegration(repo)}'`;
  const pid = Number(spawnSync('bash', ['-c', `(cd '${repo}' && ${script}) >/dev/null 2>&1 & echo $!`], { encoding: 'utf8' }).stdout.trim());
  writeFileSync(fichierIntegration(repo), JSON.stringify({ pid, start: debutProcessus(pid), role: 'integration 20261129000000-1', depuis: new Date().toISOString() }));
  return pid;
}

describe('deux runs qui modifient le même fichier s\'intègrent ensemble (L950, cas « modifications non commitées » de L774)', { timeout: 60_000 }, () => {
  it('le second attend le verrou au lieu de lire l\'arbre principal à mi-chemin du premier : intégré, les deux changements gardés', () => {
    const barriere = join(dossierTemp('l950-barriere-'), 'porte-jouee'), repo = depot(`touch ${barriere}`), { l, out } = io();
    ecrire(join(repo, 'commun.txt'), LIGNES); git(repo, 'add', 'commun.txt'); commit(repo, 'commun');
    let premier = 0;
    const e = executerRun({ repo, demande: 'Change la dernière ligne de commun.txt', out, attendre: null, exec: fauxClaude([(cwd) => {
      const d = [...LIGNES]; d[LIGNES.length - 1] = 'ligne 12 (second run)'; ecrire(join(cwd, 'commun.txt'), d); commit(cwd, 'second run');
      premier = premierRunEnCours(repo, barriere);
    }]) });
    try {
      expect(e.etat, `${e.detail}\n${l.join('\n')}`).toBe('integre'); // sans le verrou : refus-integration, « modifications non commitées … : commun.txt »
      expect(l.join('\n')).not.toMatch(/modifications non commitées dans l'arbre principal/);
      expect(l.filter((x) => /integration 20261129000000-1 .*attente de son verrou d'intégration/.test(x))).toHaveLength(1);
      expect(git(repo, 'log', '--format=%s', '-3').split('\n')).toEqual(['second run', 'premier run', 'commun']);
      expect(readFileSync(join(repo, 'commun.txt'), 'utf8')).toMatch(/^ligne 1 \(premier run\)\n[^]*\nligne 12 \(second run\)\n$/);
      expect(git(repo, 'status', '--porcelain')).toBe('');
    } finally {
      try { process.kill(premier, 'SIGKILL'); } catch { /* déjà fini */ }
    }
  });
});

describe('seul un verrou git présent est réessayé (L950)', () => {
  it('ref verrouillée par un autre processus (refs/heads/x.lock) : nouveaux essais, comme index.lock', () => {
    const repo = depot(), pauses: number[] = [];
    writeFileSync(join(repo, '.git', 'refs', 'heads', 'x.lock'), '');
    const r = gitAvecReessai(repo, ['branch', 'x'], () => {}, (ms) => pauses.push(ms));
    expect(r.stderr).toMatch(/cannot lock ref 'refs\/heads\/x': Unable to create '[^']*x\.lock': File exists/);
    expect(pauses).toHaveLength(ESSAIS_VERROU_GIT);
  });

  it('conflit de dossier de ref (« refs/heads/a exists ») : durable, rendu au premier échec sans attendre', () => {
    const repo = depot(), pauses: number[] = [], l: string[] = [];
    git(repo, 'branch', 'a');
    const r = gitAvecReessai(repo, ['branch', 'a/b'], (x) => l.push(x), (ms) => pauses.push(ms));
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/cannot lock ref 'refs\/heads\/a\/b': 'refs\/heads\/a' exists/); // avant L950 : 10 essais, 5 s
    expect(gitAvecReessai(repo, ['fetch', '-q', '.', 'main:a/b'], (x) => l.push(x), (ms) => pauses.push(ms)).status).not.toBe(0); // l'avance hors de main
    expect(pauses).toEqual([]);
    expect(l).toEqual([]);
  });
});
