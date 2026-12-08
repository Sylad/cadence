// L966 : un index.lock orphelin (vide, plus de 2 min, aucun git vivant dans le dépôt) à l'intégration d'un cadence run est retiré, avec une ligne au journal ;
// sinon le refus nomme le verrou et la commande pour le retirer. Vécu du 30-11 : L965 rendu refus-integration pour un index.lock orphelin (0,94 $, 29 min).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGE_VERROU_ORPHELIN_MS, gitsVivants, pourquoiPasOrphelin, verrouNomme } from '../../scripts/verrou-git-orphelin.mjs';
import { gitAvecReessai } from '../src/run/integration.js';
import { executerRun } from '../src/run/run.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const lockDe = (repo: string) => join(repo, '.git', 'index.lock');
/** Un index.lock posé dans l'arbre principal, vieux de `ageMs`, avec `contenu`. */
function poser(repo: string, ageMs: number, contenu = ''): string {
  const f = lockDe(repo);
  writeFileSync(f, contenu);
  const t = (Date.now() - ageMs) / 1000;
  utimesSync(f, t, t);
  return f;
}
const VIEUX = 3 * 60_000; // en dur : la règle est « plus de 2 min », pas la constante

describe('index.lock à l\'avance rapide d\'un cadence run (L966)', { timeout: 60_000 }, () => {
  it('orphelin (vide, 3 min, aucun git vivant) : retiré avec une ligne au journal, le run est intégré', () => {
    const repo = depot(), { l, out } = io();
    let f = '';
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([(cwd) => { commite('fait.txt')(cwd); f = poser(repo, VIEUX); }]), out, attendre: null });
    expect(e.etat, e.detail).toBe('integre');
    expect(existsSync(f)).toBe(false);
    expect(l.filter((x) => /orphelin retiré .*\(L966\)/.test(x))).toHaveLength(1);
    expect(l.join('\n')).toContain(`${f} orphelin retiré`);
    expect(l.join('\n')).not.toMatch(/nouvel essai/); // retiré au premier échec, pas après 10 essais en vain
    expect(git(repo, 'log', '--format=%s', '-1')).toBe('ajoute fait.txt');
  });

  it('récent (vide, 10 s) : laissé ; le refus nomme le verrou, la commande pour le retirer et la reprise', () => {
    const repo = depot(), { l, out } = io();
    let f = '';
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([(cwd) => { commite('fait.txt')(cwd); f = poser(repo, 10_000); }]), out, attendre: null });
    expect(e.etat).toBe('refus-integration');
    expect(existsSync(f)).toBe(true);
    expect(e.detail).toContain(`verrou git ${f} laissé (récent de`);
    expect(e.detail).toContain(`rm '${f}'`);
    expect(e.detail).toContain(`cadence run --reponse ${e.id} "intègre"`);
    expect(l.join('\n')).not.toMatch(/orphelin retiré/);
    expect(git(repo, 'log', '--format=%s', '-1')).toBe('base');
  });

  it('vieux et vide mais tenu par un git vivant dans le dépôt : laissé, le refus nomme le git qui le tient', () => {
    const repo = depot(), { l, out } = io();
    const vivant = spawn('git', ['cat-file', '--batch'], { cwd: repo, stdio: ['pipe', 'ignore', 'ignore'] });
    try {
      let f = '';
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([(cwd) => { commite('fait.txt')(cwd); f = poser(repo, VIEUX); }]), out, attendre: null });
      expect(e.etat).toBe('refus-integration');
      expect(existsSync(f)).toBe(true);
      expect(e.detail).toMatch(new RegExp(`verrou git ${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} laissé \\(tenu par git pid [\\d, ]*${vivant.pid}`));
      expect(e.detail).toContain(`rm '${f}'`);
      expect(l.join('\n')).not.toMatch(/orphelin retiré/);
    } finally { vivant.kill('SIGKILL'); }
  });
});

describe('pourquoiPasOrphelin et gitsVivants (L966)', () => {
  it('la borne de 2 min, des deux côtés ; un verrou non vide ou qui n\'est pas un index.lock n\'est jamais orphelin', () => {
    const repo = depot(), procVide = dossierTemp('l966-proc-'), f = lockDe(repo);
    poser(repo, 0);
    const mtime = Date.now();
    utimesSync(f, mtime / 1000, mtime / 1000);
    expect(pourquoiPasOrphelin(f, repo, mtime + AGE_VERROU_ORPHELIN_MS - 1000, procVide)).toBe('récent de 119 s');
    expect(pourquoiPasOrphelin(f, repo, mtime + AGE_VERROU_ORPHELIN_MS + 1000, procVide)).toBeNull();
    writeFileSync(f, 'x'); utimesSync(f, mtime / 1000, mtime / 1000);
    expect(pourquoiPasOrphelin(f, repo, mtime + 10 * AGE_VERROU_ORPHELIN_MS, procVide)).toBe('non vide (1 octets)');
    const ref = join(repo, '.git', 'refs', 'heads', 'main.lock');
    writeFileSync(ref, ''); utimesSync(ref, mtime / 1000, mtime / 1000);
    expect(pourquoiPasOrphelin(ref, repo, mtime + 10 * AGE_VERROU_ORPHELIN_MS, procVide)).toBe('pas un index.lock');
  });

  it('seul un git dont le dossier courant ou la commande est dans le dépôt le tient ; un dossier courant illisible compte, un processus parti non', () => {
    const repo = depot(), ailleurs = dossierTemp('l966-ailleurs-'), proc = dossierTemp('l966-proc-');
    // cwd : le lien du dossier courant ; null : illisible (un fichier ordinaire, readlink rend EINVAL comme EACCES pour un autre utilisateur) ; 'parti' : absent
    const proces = (pid: number, comm: string, cwd: string | null, cmd: string[] = [comm]) => {
      const d = join(proc, String(pid)); mkdirSync(d);
      writeFileSync(join(d, 'comm'), `${comm}\n`); writeFileSync(join(d, 'cmdline'), `${cmd.join('\0')}\0`);
      if (cwd === null) writeFileSync(join(d, 'cwd'), ''); else if (cwd !== 'parti') symlinkSync(cwd, join(d, 'cwd'));
    };
    proces(11, 'git', join(repo, 'node_modules')); // dans l'arbre
    proces(12, 'git', ailleurs); // ailleurs
    proces(13, 'bash', repo); // pas un git
    proces(14, 'git', ailleurs, ['git', '-C', repo, 'status']); // nomme le dépôt
    proces(15, 'git-remote-https', join(repo, '.git')); // dans le dossier git
    proces(16, 'git', null); // dossier courant illisible
    proces(17, 'git', 'parti', ['git', '-C', repo, 'status']); // parti entre la lecture de comm et celle de cwd (ENOENT) : vu sous la charge de la suite complète
    expect(gitsVivants(repo, join(repo, '.git'), proc).sort()).toEqual([11, 14, 15, 16]);
    expect(gitsVivants(ailleurs + '-x', join(ailleurs, 'rien'), dossierTemp('l966-proc-'))).toEqual([]);
  });

  it('L958 : un git au dossier courant illisible dans un conteneur (espace de pid sous le nôtre) ne compte que si sa commande nomme le dépôt', () => {
    // Vu sur la machine de la porte : Rancher lance toutes les 10 s un git root (NSpid à deux niveaux, cwd en EACCES) ; il rougissait le test d'intégration ci-dessus
    const repo = depot(), proc = dossierTemp('l958-proc-'), soi = join(dossierTemp('l958-soi-'), 'status');
    const proces = (pid: number, nspid: string | null, cmd: string[]) => {
      const d = join(proc, String(pid)); mkdirSync(d);
      writeFileSync(join(d, 'comm'), 'git\n'); writeFileSync(join(d, 'cmdline'), `${cmd.join('\0')}\0`); writeFileSync(join(d, 'cwd'), ''); // cwd illisible
      if (nspid !== null) writeFileSync(join(d, 'status'), `Name:\tgit\nUid:\t0\t0\t0\t0\nNSpid:\t${nspid}\n`);
    };
    proces(21, '80990 6419', ['git', '-C', '/var/lib/rancher-data/local-catalogs/x', 'fetch']); // conteneur, ailleurs : ne tient rien
    proces(22, '80991 6420', ['git', '-C', repo, 'status']); // conteneur, mais nomme le dépôt
    proces(23, '80992', ['git', 'status']); // même espace de pid que nous : dans le doute, vivant
    proces(24, null, ['git', 'status']); // status illisible : vivant
    writeFileSync(soi, 'Name:\tnode\nNSpid:\t4242\n');
    expect(gitsVivants(repo, join(repo, '.git'), proc, soi).sort()).toEqual([22, 23, 24]);
    writeFileSync(soi, 'Name:\tnode\nNSpid:\t4242\t17\n'); // nous-mêmes dans un conteneur : le git d'un même niveau n'est pas « sous » nous
    expect(gitsVivants(repo, join(repo, '.git'), proc, soi).sort()).toEqual([21, 22, 23, 24]);
    expect(gitsVivants(repo, join(repo, '.git'), proc, join(proc, 'absent')).sort()).toEqual([21, 22, 23, 24]); // notre niveau illisible : tout compte
  });

  it('revue M1 : sans /proc (macOS), tout git compte vivant ; un index.lock vieux et vide est gardé « peut-être vivant »', () => {
    const repo = depot(), absent = join(dossierTemp('l966-sans-proc-'), 'proc'), f = poser(repo, VIEUX);
    expect(gitsVivants(repo, join(repo, '.git'), absent)).toEqual([-1]);
    expect(pourquoiPasOrphelin(f, repo, Date.now(), absent)).toBe('tenu par un git peut-être vivant (/proc illisible)');
    expect(existsSync(f)).toBe(true);
  });

  it('verrouNomme lit le chemin du verrou dans l\'échec de git ; une autre erreur n\'en nomme aucun et n\'est ni retirée ni réessayée', () => {
    expect(verrouNomme("fatal: Unable to create '/d/.git/index.lock': File exists.")).toBe('/d/.git/index.lock');
    expect(verrouNomme("fatal: Unable to create '.git/index.lock': File exists.")).toBeNull(); // relatif : jamais retiré à l'aveugle
    expect(verrouNomme('fatal: Not possible to fast-forward, aborting.')).toBeNull();
    const repo = depot(), pauses: number[] = [], l: string[] = [];
    const r = gitAvecReessai(repo, ['merge', '--ff-only', 'inconnue'], (x) => l.push(x), (ms) => pauses.push(ms));
    expect(r.status).not.toBe(0);
    expect(`${r.stderr}`).not.toMatch(/L966/);
    expect([pauses, l]).toEqual([[], []]);
  });
});
