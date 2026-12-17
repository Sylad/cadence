// Revue de L1019 : le compte de commits de L842 (avecMesure, scripts/passes-porte-rouge.mjs) comptait `avant..HEAD` : après un rebase dans la session, les commits
// du lot réécrits (et ceux de la cible repris) comptaient comme faits par la passe (L906 porte-2 : 6 pour 0). Un commit neuf est un commit de HEAD qu'aucune autre
// branche n'a et dont le patch-id n'est celui d'aucun commit sorti de la branche. Puis scripts/passes-sans-commit.mjs : dossier par défaut et absence d'états.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { avecMesure } from '../scripts/passes-porte-rouge.mjs';
import { renderTestsSansCode } from '../src/corrections/corrections-sans-code.js';
import { dossierParDefaut } from '../scripts/passes-sans-commit.mjs';

const dossiers: string[] = [];
afterEach(() => { for (const d of dossiers.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'commits-neufs-l1019-')); dossiers.push(d); return d; };
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ecrire = (cwd: string, f: string, texte: string, msg = f) => { writeFileSync(join(cwd, f), texte); git(cwd, 'add', f); git(cwd, 'commit', '-q', '-m', msg); };

/** Le dépôt d'un run : main (base), la branche du run avec deux commits du lot et un commit vide (adoption), puis main avancée d'un commit (autre fichier). */
function depotDeRun(avancer = true) {
  const d = tmp();
  git(d, 'init', '-q', '-b', 'main');
  git(d, 'config', 'user.name', 't');
  git(d, 'config', 'user.email', 't@t');
  ecrire(d, 'base.txt', 'base\n');
  git(d, 'checkout', '-q', '-b', 'cadence/run-x');
  ecrire(d, 'a.ts', 'a\n');
  ecrire(d, 'b.ts', 'b\n');
  git(d, 'commit', '-q', '--allow-empty', '-m', 'adoption (vide)');
  if (avancer) {
    git(d, 'checkout', '-q', 'main');
    ecrire(d, 'autre.ts', 'm\n', 'commit de main');
    git(d, 'checkout', '-q', 'cadence/run-x');
  }
  return d;
}
const mesure = (d: string, session: () => void) => {
  const corrections: { commits?: number; fichiers?: string[] }[] = [{}];
  avecMesure(corrections, d, true, session);
  return corrections[0];
};

describe('revue L1019 — commits d\'une correction comptés par patch-id, pas avant..HEAD', () => {
  it('L906 : la session rebase sur main et ne commite rien → 0 commit (avant : les 3 réécrits + celui de main)', () => {
    const d = depotDeRun();
    expect(mesure(d, () => git(d, 'rebase', '-q', 'main'))).toEqual({ commits: 0, fichiers: [] });
  });
  it('rebase puis un correctif et un commit vide : 2 commits, le seul fichier du correctif', () => {
    const d = depotDeRun();
    expect(mesure(d, () => { git(d, 'rebase', '-q', 'main'); ecrire(d, 'fix.ts', 'f\n'); git(d, 'commit', '-q', '--allow-empty', '-m', 'adoption, bis'); })).toEqual({ commits: 2, fichiers: ['fix.ts'] });
  });
  it('sans rebase : chaque commit de la session compte, un commit qui refait un patch déjà dans la branche aussi', () => {
    const d = depotDeRun(false);
    expect(mesure(d, () => { ecrire(d, 'fix.ts', 'f\n'); git(d, 'revert', '--no-edit', 'HEAD'); git(d, 'revert', '--no-edit', 'HEAD'); })).toEqual({ commits: 3, fichiers: ['fix.ts'] });
  });
  it('un commit du lot amendé avec un vrai changement compte ; reformulé seulement (même patch), il ne compte pas', () => {
    const d = depotDeRun(false);
    git(d, 'reset', '-q', '--hard', 'HEAD~1'); // tête : b.ts
    expect(mesure(d, () => { writeFileSync(join(d, 'b.ts'), 'b corrigé\n'); git(d, 'commit', '-q', '-a', '--amend', '--no-edit'); })).toEqual({ commits: 1, fichiers: ['b.ts'] });
    expect(mesure(d, () => git(d, 'commit', '-q', '--amend', '-m', 'b, message repris'))).toEqual({ commits: 0, fichiers: [] });
  });
  it('commit vide réécrit (même auteur, date, message) : 0 ; un commit vide nouveau : 1', () => {
    const d = depotDeRun();
    const vide = git(d, 'rev-parse', 'HEAD');
    expect(mesure(d, () => { git(d, 'reset', '-q', '--hard', 'HEAD~1'); git(d, 'rebase', '-q', 'main'); git(d, 'cherry-pick', '--allow-empty', vide); })).toEqual({ commits: 0, fichiers: [] });
    expect(mesure(d, () => git(d, 'commit', '-q', '--allow-empty', '-m', 'adoption (vide)'))).toEqual({ commits: 1, fichiers: [] });
  });
  it('cumulé sur les sessions d\'une même correction (reprise) ; une session hors correction ne touche à rien', () => {
    const d = depotDeRun();
    const corrections: { commits?: number; fichiers?: string[] }[] = [{}];
    avecMesure(corrections, d, true, () => ecrire(d, 'un.ts', '1\n'));
    avecMesure(corrections, d, true, () => { git(d, 'rebase', '-q', 'main'); ecrire(d, 'deux.ts', '2\n'); });
    avecMesure(corrections, d, false, () => ecrire(d, 'trois.ts', '3\n'));
    expect(corrections).toEqual([{ commits: 2, fichiers: ['deux.ts', 'un.ts'] }]);
  });
});

const SCRIPTS = join(import.meta.dirname, '..', 'scripts');
/** Une installation comme celle de la machine : <racine>/projets/depot (le script et son classement), états dans <racine>/projets/.cadence-run, worktree d'un run dedans. */
function installation() {
  const r = tmp(), depot = join(r, 'projets', 'depot');
  mkdirSync(join(depot, 'scripts'), { recursive: true });
  mkdirSync(join(depot, 'docs', 'etudes'), { recursive: true });
  for (const f of ['passes-sans-commit.mjs', 'passes-porte-rouge.mjs', 'git-tampon.mjs']) cpSync(join(SCRIPTS, f), join(depot, 'scripts', f));
  writeFileSync(join(depot, 'docs', 'etudes', 'passes-sans-commit-2026-12-02.json'), JSON.stringify({ 'run:r1/porte-1': { cause: 'charge', commit: 'aucun' } }));
  git(depot, 'init', '-q', '-b', 'main');
  git(depot, 'add', '.');
  git(depot, 'commit', '-q', '-m', 'x');
  const runs = join(r, 'projets', '.cadence-run');
  mkdirSync(runs);
  git(depot, 'worktree', 'add', '-q', '-b', 'cadence/run-r1', join(runs, 'depot-r1'));
  writeFileSync(join(runs, 'depot-r1.json'), JSON.stringify({ id: 'r1', repo: depot, lot: 'L1', etat: 'integre', debut: '2026-12-02T08:00:00Z', corrections: [{ rouge: 'r', commits: 0 }] }));
  return { r, depot, runs };
}
const jouer = (script: string, cwd: string, ...a: string[]) => spawnSync(process.execPath, [script, ...a], { cwd, encoding: 'utf8' });

describe('revue L1019 — scripts/passes-sans-commit.mjs : dossier des états et absence d\'états', () => {
  it('le dossier par défaut est le .cadence-run voisin du dépôt principal, depuis le dépôt comme depuis le worktree d\'un run', () => {
    const { depot, runs } = installation();
    expect(dossierParDefaut(join(depot, 'scripts'))).toBe(runs);
    expect(dossierParDefaut(join(runs, 'depot-r1', 'scripts'))).toBe(runs);
  });
  it('sans --runs, le même compte quel que soit le dossier courant (avant : <parent du dossier courant>/.cadence-run, « 0 passes » ailleurs)', () => {
    const { r, depot, runs } = installation();
    for (const cwd of [r, depot, join(runs, 'depot-r1'), tmpdir()]) {
      const p = jouer(join(depot, 'scripts', 'passes-sans-commit.mjs'), cwd);
      expect(p.stderr).toBe('');
      expect(p.stdout).toMatch(/^1 passes « porte rouge », 1 classées, 0 à classer\./);
    }
    expect(jouer(join(runs, 'depot-r1', 'scripts', 'passes-sans-commit.mjs'), r).stdout).toMatch(/^1 passes/);
  });
  it('aucun état : erreur qui nomme le dossier et --runs, code 2, jamais « 0 passes » — dossier absent comme dossier sans état lisible', () => {
    const { depot } = installation();
    const vide = tmp();
    writeFileSync(join(vide, 'pas-un-etat.json'), '{"x":1}');
    writeFileSync(join(vide, 'illisible.json'), '{');
    for (const [dossier, pourquoi] of [[join(vide, 'absent'), 'dossier absent'], [vide, 'aucun état de run lisible']] as const) {
      const p = jouer(join(depot, 'scripts', 'passes-sans-commit.mjs'), depot, '--runs', dossier);
      expect(p.status).toBe(2);
      expect(p.stdout).toBe('');
      expect(p.stderr).toBe(`passes-sans-commit : aucun état de cadence run dans ${dossier} (${pourquoi}) — donner le dossier .cadence-run des états : --runs <dossier>\n`);
    }
  });
});

describe('revue L1019 — docs/corrections.md décrit la ligne « mesurées » et la clé nonMesurees', () => {
  const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'corrections.md'), 'utf8');
  it('la forme écrite est celle que rend cadence corrections, les deux formes de la ligne et les deux formes du --json', () => {
    const forme = "N passes lancées sur des tests, M terminées sans changement de code sur K mesurées (P %, passes sans commit) ; U non mesurées (corrections d'avant L842, sans compte de commits)";
    expect(doc).toContain(`\`${forme}\``);
    const rendu = renderTestsSansCode({ passes: 9, sansCode: 2, nonMesurees: 5 })[0];
    expect(`${forme.replace('N ', '9 ').replace('M ', '2 ').replace('K ', '4 ').replace('P ', '50 ').replace('U ', '5 ')}.`).toBe(rendu);
    expect(doc).toContain('`N passes lancées sur des tests, M terminées sans changement de code (P %)`');
    expect(doc).toContain('`testsSansCode: { passes, sansCode }`');
    expect(doc).toContain('`testsSansCode: { passes, sansCode, nonMesurees }`');
    expect(doc).toContain('`aucune mesurée`');
  });
});
