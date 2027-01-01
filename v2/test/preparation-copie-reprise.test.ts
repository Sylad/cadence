// Relecture de L1377, défaut 2 : à la reprise d'une préparation coupée, seul ce que porte.gate.install a écrit est remis au commit. Un fichier changé depuis
// (la correction faite à la main dans le worktree) est gardé et nommé : le remettre au commit la perdait sans un mot.
// Quand ce fichier tourne : la porte rapide d'un lot qui touche le module, la suite entière de la porte de fin, et la CI, avant l'arrivée sur main.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { executerRun, repondreRun } from '../src/run/run.js';
import { preparerCopie, remettreDependances } from '../../scripts/preparation-copie.mjs';
import { attendre, commite, depot, fauxClaude, vivant } from './run-outils.js';
import { ecrire, lire, valide } from './preparation-outils.js';

const MODULE = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../scripts/preparation-copie.mjs');
const suivis = (wt: string) => { for (const f of ['ecrit.txt', 'retouche.txt', 'corrige.txt', 'retire.txt']) ecrire(wt, f, 'commit\n'); valide(wt); };

describe('porte.gate.install coupée puis reprise (L1377)', () => {
  it('rien de connu de la commande : une correction non commitée est gardée et nommée', () => {
    const wt = depot(), l: string[] = [];
    suivis(wt);
    void preparerCopie({ qui: 'verify', racine: wt, principal: wt, commande: 'true', out: () => {} }, () => new Promise(() => {}));
    ecrire(wt, 'corrige.txt', 'correction\n'); rmSync(join(wt, 'retire.txt'));
    expect(remettreDependances(wt, (x) => l.push(x))).toEqual([]);
    expect(lire(wt, 'corrige.txt')).toBe('correction\n');
    expect(existsSync(join(wt, 'retire.txt'))).toBe(false);
    expect(l.join()).toMatch(/gardés.*corrige\.txt, retire\.txt/);
  });

  it.each([['le run tué seul', 'SIGKILL', false], ['Ctrl-C', 'SIGINT', true]] as const)(
    '%s pendant l\'installation : ses écritures sont remises au commit, ce qui a été changé depuis est gardé', async (_, signal, groupe) => {
      const wt = depot();
      suivis(wt);
      ecrire(wt, 'cadence.yaml', "porte:\n  gate: { install: 'echo outil > ecrit.txt; echo outil > retouche.txt; touch ../commencee; sleep 5' }\n"); valide(wt);
      const p = spawn(process.execPath, ['--input-type=module', '-e', `import { preparerRun } from ${JSON.stringify(MODULE)}; preparerRun(${JSON.stringify({ repo: wt, worktree: wt })}, () => {}, { cmds: ['true'] });`], { detached: true, stdio: 'ignore' });
      await attendre(() => (existsSync(join(wt, '..', 'commencee')) ? true : undefined), 15_000, 'installation jamais commencée');
      process.kill(groupe ? -p.pid! : p.pid!, signal);
      await attendre(() => (vivant(p.pid!) ? undefined : true), 15_000, 'le run vit encore');
      await new Promise((r) => { setTimeout(r, 1000); }); // le garde arrête la commande
      ecrire(wt, 'retouche.txt', 'à la main\n'); ecrire(wt, 'corrige.txt', 'correction\n');
      expect(remettreDependances(wt)).toEqual(['ecrit.txt']);
      expect(lire(wt, 'ecrit.txt')).toBe('commit\n');
      expect(lire(wt, 'retouche.txt')).toBe('à la main\n');
      expect(lire(wt, 'corrige.txt')).toBe('correction\n');
    });

  it('cadence run --reponse : la session reprise trouve la correction, et la ligne la nomme', () => {
    const repo = depot('test -f ../fin.txt'), l: string[] = [];
    ecrire(repo, 'cadence.yaml', "porte:\n  gate: { install: 'true' }\n  test: test -f fin.txt\n"); suivis(repo);
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt'), commite('a.txt'), commite('b.txt')]), out: () => {} });
    const cote = join(e.worktree, '.cadence-avant-install');
    mkdirSync(cote); writeFileSync(join(cote, '.gitignore'), '*\n'); writeFileSync(join(cote, 'liste.json'), JSON.stringify({ noms: [], modifies: [] }));
    ecrire(e.worktree, 'corrige.txt', 'correction\n');
    let vu = '';
    repondreRun(e.id, repo, 'reprends', { exec: fauxClaude([(cwd) => { vu = lire(cwd, 'corrige.txt'); commite('fin.txt')(cwd); }]), out: (x) => l.push(x) });
    expect(vu).toBe('correction\n');
    expect(l.join('\n')).toMatch(/gardés.*corrige\.txt/);
  });
});
