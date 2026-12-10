// L1026 (étude L1019 § 6, 6 passes « plantage natif ») : une commande de porte tuée par un signal est relancée une fois au niveau de la porte du run
// (L932). L851 avait posé ce rejeu DANS scripts/qualite.mjs (d3758f92), puis l'a retiré (299fea53) : il jetait le plantage au vert sur une seule
// ligne de stderr. Ici, deux trous restants : qualite.mjs sortait en 2 sur un outil tué (la porte y voyait un rouge ordinaire et lançait une passe
// de correction), et un rejeu vert ne restait que dans le journal. Le plantage rejoué va maintenant à l'état (signaux_rejoues) et au détail de fin.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { ligneSignal } from '../src/run/rejeu.js';
import { SCRIPT } from '../../scripts/analyse.mjs';
import { ligneSignalRejoue } from '../../scripts/signal-porte.mjs';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';

const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const QUALITE = join(import.meta.dirname, '..', '..', 'scripts', 'qualite.mjs');
const passages = (compteur: string) => (existsSync(compteur) ? Number(readFileSync(compteur, 'utf8').trim()) : 0);

/** Un script qui se tue par SIGTRAP ses `plantages` premières fois (compte dans `compteur`, hors du dépôt), puis sort en 0. */
const plante = (compteur: string, plantages: number) => `n=$(cat ${compteur} 2>/dev/null || echo 0); echo $((n + 1)) > ${compteur}
if [ "$n" -lt ${plantages} ]; then kill -TRAP $$; fi
echo ok\n`;

/** Un faux ESLint sous node_modules (ignoré, partagé avec le worktree du run) qui se tue par SIGSEGV à chaque appel et compte ses appels. */
function eslintQuiPlante(repo: string): string {
  const compteur = join(repo, '..', 'compteur-eslint');
  mkdirSync(join(repo, 'node_modules', 'eslint', 'bin'), { recursive: true });
  writeFileSync(join(repo, 'node_modules', 'eslint', 'bin', 'eslint.js'), `const fs = require('node:fs'); const f = ${JSON.stringify(compteur)};
fs.writeFileSync(f, String((fs.existsSync(f) ? Number(fs.readFileSync(f, 'utf8')) : 0) + 1));
process.kill(process.pid, 'SIGSEGV');\n`);
  return compteur;
}

describe('scripts/qualite.mjs : un outil tué par un signal sort avec 128 + n, sans rejeu dans le script (L1026, L851)', () => {
  it('ESLint tué par SIGSEGV : code 139, le message nomme le plantage, un seul appel', () => {
    const repo = depot('true'), compteur = eslintQuiPlante(repo);
    const r = spawnSync(process.execPath, [QUALITE], { cwd: repo, encoding: 'utf8' });
    expect(r.status).toBe(139);
    expect(r.stderr).toContain('eslint/bin/eslint.js a échoué (code null, tué par SIGSEGV) — un plantage de l\'outil (code 139, SIGSEGV), pas une mesure');
    expect(passages(compteur)).toBe(1); // L851 : jamais rejoué dans qualite.mjs
  });

  it('un outil absent reste un refus en 2', () => {
    const r = spawnSync(process.execPath, [QUALITE], { cwd: depot('true'), encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('eslint est absent de node_modules');
  });

  it('dans la porte d\'un run, la commande composée est rejouée une fois par la porte, puis rendue porte-rouge sans passe de correction', () => {
    const repo = depot('true'), compteur = eslintQuiPlante(repo);
    writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  build: true && node ${QUALITE}\n`);
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'porte');
    const { l, out } = io(), appels: unknown[] = [];
    const e = relire(executerRun({ repo, demande: 'x', exec: fauxClaude([commite('a.txt'), commite('b.txt')], appels as never), out }));
    expect(e.etat).toBe('porte-rouge');
    expect(appels).toHaveLength(1); // aucune passe de correction pour un plantage
    expect(e.corrections).toBeUndefined();
    expect(passages(compteur)).toBe(2); // la porte a rejoué la commande, qualite.mjs n'a rien rejoué
    expect(e.detail).toContain(ligneSignal(`true && node ${QUALITE}`, 139));
    expect(l.join('\n')).not.toContain('reprise de la session pour corriger');
  });
});

describe('cadence run : un plantage rejoué vert reste dans l\'état et au détail de fin (L1026)', () => {
  it('commande tuée une fois : intégrée sans correction, signaux_rejoues et la ligne au détail', () => {
    const repo = depot('x'), compteur = join(repo, '..', 'compteur');
    writeFileSync(join(repo, 'plante.sh'), plante(compteur, 1));
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: bash plante.sh\n');
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'porte');
    const { out } = io(), appels: unknown[] = [];
    const e = relire(executerRun({ repo, demande: 'x', exec: fauxClaude([commite('a.txt')], appels as never), out }));
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(1);
    expect(e.signaux_rejoues).toEqual([{ commande: 'bash plante.sh', code: 133 }]);
    expect(e.detail).toContain(ligneSignalRejoue({ commande: 'bash plante.sh', code: 133 }));
    expect(e.detail).toContain('plantage rejoué : « bash plante.sh » tuée par un signal (code 133, SIGTRAP), rejouée une fois sans passe de correction');
  });

  it('outil d\'analyse rejoué par l\'analyse elle-même : noté avec son outil, la commande n\'est pas rejouée', () => {
    const repo = depot('true'), compteur = join(repo, '..', 'compteur-outil');
    writeFileSync(join(repo, 'outil.mjs'), `import { readFileSync, writeFileSync } from 'node:fs';
const f = ${JSON.stringify(compteur)};
let n = 0; try { n = Number(readFileSync(f, 'utf8')); } catch {}
writeFileSync(f, String(n + 1));
if (process.env.PLANTE === '1' && n < 1) process.kill(process.pid, 'SIGTRAP');
console.log('[]');
`);
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: "true"\nanalyse:\n  - { name: lint, command: node outil.mjs, format: eslint-json }\n');
    execFileSync(process.execPath, [SCRIPT, '--init'], { cwd: repo });
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'analyse');
    writeFileSync(compteur, '0');
    const { out } = io(), appels: unknown[] = [];
    process.env.PLANTE = '1';
    let e: Etat;
    try { e = relire(executerRun({ repo, demande: 'x', exec: fauxClaude([commite('a.txt')], appels as never), out })); } finally { delete process.env.PLANTE; }
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(1);
    expect(e.signaux_rejoues).toHaveLength(1);
    expect(e.signaux_rejoues![0]).toMatchObject({ outil: 'lint', code: 133 });
    expect(e.detail).toContain(', l\'outil lint tué par un signal (code 133, SIGTRAP), rejoué une fois sans passe de correction (L932)');
  });

  it('une porte sans plantage ne note rien', () => {
    const repo = depot(), { out } = io();
    const e = relire(executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out }));
    expect(e.etat).toBe('integre');
    expect(e.signaux_rejoues).toBeUndefined();
    expect(e.detail).not.toContain('plantage rejoué');
  });
});
