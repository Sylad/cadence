// Relecture de L1377, défaut 1 : ce que la copie a reçu de l'arbre principal reste mis de côté pendant porte.gate.install, même quand la déclaration
// (porte.worktreeDeps) a changé depuis : sinon la commande écrit dans l'arbre principal par le lien dur posé au lancement.
// Quand ce fichier tourne : la porte rapide d'un lot qui touche le module, la suite entière de la porte de fin, et la CI, avant l'arrivée sur main.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun } from '../src/run/run.js';
import type { PorteConfig } from '../../src/porte/porte-config.js';
import { copyGateDeps } from '../../src/verify/verify-gate-copie.js';
import { commite, depot, fauxClaude, git } from './run-outils.js';
import { ecrire, lire, valide, verifier } from './preparation-outils.js';

const DECLAREE = "porte:\n  worktreeDeps: [vendor]\n  gate: { install: 'mkdir -p vendor && echo neuf > vendor/config' }\n  test: 'true'\n";
const RETIREE = DECLAREE.replace('  worktreeDeps: [vendor]\n', '');

describe('porte.gate.install : les dépendances posées dans la copie (L1377)', () => {
  it.each(['la session', 'la cible, pendant le run'])('cadence run : une dépendance retirée de porte.worktreeDeps par %s, l\'arbre principal n\'est pas écrit', (qui) => {
    const repo = depot();
    ecrire(repo, '.gitignore', 'node_modules\nvendor\n'); ecrire(repo, 'cadence.yaml', DECLAREE); valide(repo);
    ecrire(repo, 'vendor/config', 'local');
    const retire = (cwd: string) => {
      if (qui === 'la session') ecrire(cwd, 'cadence.yaml', RETIREE);
      else { ecrire(repo, 'cadence.yaml', RETIREE); valide(repo); }
      commite('fait.txt')(cwd);
    };
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([retire]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(lire(repo, 'vendor/config')).toBe('local');
  });

  it('verify --gate --config : une venv copiée sur sa foi, que le cadence.yaml du sha ne déclare pas, n\'écrit pas dans l\'arbre principal', async () => {
    const repo = depot();
    ecrire(repo, '.gitignore', 'node_modules\nenvs\n'); valide(repo);
    expect(spawnSync('python3', ['-m', 'venv', '--without-pip', join(repo, 'envs', 'py')]).status).toBe(0);
    ecrire(repo, 'envs/py/bin/outil', `#!${join(repo, 'envs/py/bin/python')}\nimport sys\nopen(sys.prefix + '/trace', 'w').write('ici')\n`, 0o755);
    const copie = join(repo, '..', 'copie');
    git(repo, 'worktree', 'add', '-q', '--detach', copie);
    await copyGateDeps(repo, copie, { worktreeDeps: ['envs'] } as PorteConfig);
    await verifier(copie, repo, 'envs/py/bin/outil');
    expect(existsSync(join(repo, 'envs', 'py', 'trace'))).toBe(false);
  });
});
