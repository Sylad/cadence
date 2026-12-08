// L932 : une commande de la porte de cadence run, ou un outil d'analyse, tuée par un signal (code 128 + n : V8 « Trace/breakpoint trap » 133) est
// rejouée UNE fois avant de compter rouge ; tuée encore, la porte est rouge et rendue sans passe de correction. Vécu 27-11 (codex L110) : ESLint
// planté une fois, une correction lancée qui a changé la commande eslint de cadence.yaml, 9,18 $ et un run rendu.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { ligneSignal } from '../src/run/rejeu.js';
import { SCRIPT } from '../../scripts/analyse.mjs';
import { codeDeSignal, DEJA_REJOUE, nomDuSignal } from '../../scripts/signal-porte.mjs';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';

const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];

/** Un script qui se tue par SIGTRAP ses `plantages` premières fois (compte dans `compteur`, hors du dépôt), puis sort en 0. */
const plante = (compteur: string, plantages: number) => `n=$(cat ${compteur} 2>/dev/null || echo 0); echo $((n + 1)) > ${compteur}
if [ "$n" -lt ${plantages} ]; then echo 'Trace/breakpoint trap' >&2; kill -TRAP $$; fi
echo ok\n`;
const passages = (compteur: string) => (existsSync(compteur) ? Number(readFileSync(compteur, 'utf8').trim()) : 0);

describe('codeDeSignal : une mort par signal, ni un délai ni une sortie ordinaire (L932)', () => {
  it('128 + n par le shell, ou status nul et signal ; jamais au délai, ni pour 1, 128 ou 255', () => {
    expect(codeDeSignal({ status: 133 })).toBe(133);
    expect(codeDeSignal({ status: null, signal: 'SIGTRAP' })).toBe(133);
    expect(codeDeSignal({ status: null, signal: 'SIGSEGV' })).toBe(139);
    expect(codeDeSignal({ status: null, signal: 'SIGTERM', error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }) })).toBeNull();
    for (const status of [0, 1, 2, 128, 255]) expect(codeDeSignal({ status })).toBeNull();
    expect(nomDuSignal(133)).toBe('SIGTRAP');
  });
  it('lit un vrai bash dont l\'outil meurt de SIGTRAP, en commande simple (exec) comme composée', () => {
    expect(codeDeSignal(spawnSync('bash', ['-c', 'kill -TRAP $$']))).toBe(133);
    expect(codeDeSignal(spawnSync('bash', ['-c', 'bash -c "kill -TRAP \\$\\$"; true; exit $?']))).toBeNull(); // le shell a survécu et sort en 0
    expect(codeDeSignal(spawnSync('bash', ['-c', 'bash -c "kill -TRAP \\$\\$"; exit $?']))).toBe(133);
  });
});

describe('cadence run : une commande de porte tuée par un signal (L932)', () => {
  it('tuée une fois : rejouée, verte au rejeu, intégrée sans passe de correction', () => {
    const repo = depot('x'), compteur = join(repo, '..', 'compteur');
    writeFileSync(join(repo, 'plante.sh'), plante(compteur, 1));
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: bash plante.sh\n');
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'porte');
    const { l, out } = io(), appels: unknown[] = [];
    const e = relire(executerRun({ repo, demande: 'x', exec: fauxClaude([commite('a.txt')], appels as never), out }));
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(1); // la session du travail seule
    expect(e.corrections).toBeUndefined();
    expect(passages(compteur)).toBe(2);
    expect(l.join('\n')).toContain(`porte du run : « bash plante.sh » tuée par un signal (code 133, SIGTRAP) : ${DEJA_REJOUE}`);
  });

  it('tuée au rejeu aussi : porte rouge rendue, aucune passe de correction, la sortie le dit ; rejouée une fois seulement', () => {
    const repo = depot('x'), compteur = join(repo, '..', 'compteur');
    writeFileSync(join(repo, 'plante.sh'), plante(compteur, 99));
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: bash plante.sh\n');
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'porte');
    const { l, out } = io(), appels: unknown[] = [];
    const e = relire(executerRun({ repo, demande: 'x', exec: fauxClaude([commite('a.txt'), commite('b.txt')], appels as never), out }));
    expect(e.etat).toBe('porte-rouge');
    expect(appels).toHaveLength(1);
    expect(e.corrections).toBeUndefined();
    expect(passages(compteur)).toBe(2);
    expect(e.detail).toContain(ligneSignal('bash plante.sh', 133));
    expect(l.join('\n')).not.toContain('reprise de la session pour corriger');
  });

  it('un rouge ordinaire garde sa correction (aucun rejeu pour un code 1)', () => {
    const repo = depot(), { l, out } = io(), appels: unknown[] = [];
    const e = relire(executerRun({ repo, demande: 'x', exec: fauxClaude([commite('a.txt'), commite('fait.txt')], appels as never), out }));
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(2);
    expect(l.join('\n')).not.toContain(DEJA_REJOUE);
  });
});

/** Un projet dont l'analyse est un outil au format ESLint qui se tue par SIGTRAP ses `plantages` premières fois. */
function projetAnalyse(plantages: number): { repo: string; compteur: string } {
  const repo = depot('true'), compteur = join(repo, '..', 'compteur-outil');
  writeFileSync(join(repo, 'outil.mjs'), `import { readFileSync, writeFileSync } from 'node:fs';
const f = ${JSON.stringify(compteur)};
let n = 0; try { n = Number(readFileSync(f, 'utf8')); } catch {}
writeFileSync(f, String(n + 1));
if (process.env.PLANTE === '1' && n < ${plantages}) process.kill(process.pid, 'SIGTRAP');
console.log('[]');
`);
  writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: "true"\nanalyse:\n  - { name: lint, command: node outil.mjs, format: eslint-json }\n');
  execFileSync(process.execPath, [SCRIPT, '--init'], { cwd: repo });
  git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'analyse');
  writeFileSync(compteur, '0');
  return { repo, compteur };
}

describe('cadence analyse : un outil tué par un signal (L932)', () => {
  it('tué une fois : rejoué par l\'analyse elle-même, vert, et le run est intégré sans correction', () => {
    const { repo, compteur } = projetAnalyse(1), { l, out } = io(), appels: unknown[] = [];
    process.env.PLANTE = '1';
    try {
      const e = relire(executerRun({ repo, demande: 'x', exec: fauxClaude([commite('a.txt')], appels as never), out }));
      expect(e.etat).toBe('integre');
      expect(appels).toHaveLength(1);
      expect(passages(compteur)).toBeGreaterThanOrEqual(2); // le gel du formatage peut mesurer aussi ; le plantage n'a coûté qu'un rejeu
    } finally { delete process.env.PLANTE; }
    expect(l.join('\n')).not.toContain('tuée par un signal'); // la porte du run n'a pas rejoué la commande : l'analyse a rejoué son outil
  });

  it('tué deux fois : l\'analyse sort avec le code du signal et le dit ; le run rend la porte rouge sans correction ni second rejeu', () => {
    const r = projetAnalyse(99);
    const sortie = spawnSync(process.execPath, [SCRIPT], { cwd: r.repo, encoding: 'utf8', env: { ...process.env, PLANTE: '1' } });
    expect(sortie.status).toBe(133);
    expect(sortie.stderr).toContain(`analyse : lint tué par un signal (code 133, SIGTRAP) : ${DEJA_REJOUE}`);
    expect(sortie.stderr).toMatch(/lint : « node outil\.mjs » tué par un signal deux fois de suite \(code 133, SIGTRAP\) — un plantage de l'outil/);
    expect(passages(r.compteur)).toBe(2);

    const { repo, compteur } = projetAnalyse(99), { l, out } = io(), appels: unknown[] = [];
    process.env.PLANTE = '1';
    try {
      const e = relire(executerRun({ repo, demande: 'x', exec: fauxClaude([commite('a.txt'), commite('b.txt')], appels as never), out }));
      expect(e.etat).toBe('porte-rouge');
      expect(appels).toHaveLength(1);
      expect(e.corrections).toBeUndefined();
      expect(e.detail).toMatch(/tuée par un signal \(code 133, SIGTRAP\) au rejeu aussi — un plantage de l'outil, pas un rouge du code : aucune passe de correction lancée \(L932\)/);
      expect(l.join('\n')).not.toContain(`» tuée par un signal (code 133, SIGTRAP) : ${DEJA_REJOUE}`); // la commande d'analyse n'est pas rejouée une seconde fois
    } finally { delete process.env.PLANTE; }
    expect(passages(compteur)).toBe(2);
  });
});
