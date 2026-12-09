// L764 : la porte d'un cadence run (1) lisait cadence.yaml dans le dépôt principal, si bien qu'un run qui corrigeait sa propre commande de porte restait rouge ;
// (2) jouait sur un environnement périmé (node_modules en retard sur package-lock.json, Node du PATH hors de .nvmrc / engines.node) et demandait à la session de
// « corriger » un rouge qui n'était pas le sien.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { etatListe } from '../src/run/clore.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const lockfile = (v: string, nom = 'tailwindcss') => JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'x' }, [`node_modules/${nom}`]: { version: v } } });
/** Écrit cadence.yaml (porte `porte`) dans le worktree et le commite. */
const changePorte = (porte: string) => (cwd: string) => {
  writeFileSync(join(cwd, 'cadence.yaml'), `porte:\n  test: ${porte}\n`);
  git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'porte corrigée');
};

describe('cadence run : porte lue au commit du run (L764 c)', () => {
  it('un run qui corrige sa propre commande de porte est jugé par elle, et la sortie dit qu\'elle diffère de celle de l\'arbre principal', () => {
    const repo = depot('test -f introuvable.txt'), { l, out } = io(), appels: unknown[] = [];
    const e = executerRun({ repo, demande: 'corrige la porte', exec: fauxClaude([changePorte('test -f cadence.yaml')], appels as never), out });
    expect(relire(e).etat).toBe('integre');
    expect(appels).toHaveLength(1); // aucune session de correction : la porte du run était verte
    const dit = 'porte lue au commit du run (cadence.yaml changé par le run) : test -f cadence.yaml — l\'arbre principal (main) aurait joué : test -f introuvable.txt';
    expect(l.join('\n')).toContain(dit);
    // Revue L764 r1 (M3) : comme un conflit résolu (L723), dans le détail de l'état integre et sous la ligne de fin, pas au seul journal ; m1 : dite une fois.
    expect(relire(e).detail).toContain(dit);
    const finRun = l.findIndex((x) => x.startsWith(`cadence run ${e.id} : integre`));
    expect(l[finRun]).toContain(dit);
    expect(l.join('\n').split('porte lue au commit du run').length - 1).toBe(2); // une fois au journal de la porte, une fois sous la ligne de fin
  });

  it('porte inchangée par le run : aucune ligne de plus', () => {
    const repo = depot(), { l, out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(relire(e).etat).toBe('integre');
    expect(l.join('\n')).not.toContain('porte lue au commit du run');
  });

  it('la session de correction corrige la commande de porte : la porte rejouée est la nouvelle', () => {
    const repo = depot('test -f introuvable.txt'), { out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('a.txt'), changePorte('test -f a.txt')]), out });
    expect(relire(e).etat).toBe('integre');
    expect(relire(e).corrections?.map((c) => c.verte)).toEqual([true]);
    expect(relire(e).detail).toContain('porte lue au commit du run (cadence.yaml changé par le run) : test -f a.txt — l\'arbre principal (main) aurait joué : test -f introuvable.txt');
  });
});

describe('cadence run : environnement périmé avant la porte (L764 a, L906)', () => {
  /** Dépôt dont package-lock.json demande tailwindcss 4.1.0 alors que node_modules (lié dans le worktree) a 3.4.17. */
  function depotPerime(): string {
    const repo = depot('test -f fait.txt');
    writeFileSync(join(repo, 'package-lock.json'), lockfile('4.1.0'));
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'lockfile');
    writeFileSync(join(repo, 'node_modules', '.package-lock.json'), lockfile('3.4.17'));
    return repo;
  }
  /** L906 : `f` joué avec un faux npm devant le PATH (`npm ci` note son dossier, puis refait node_modules d'après package-lock.json comme le vrai, ou échoue
   * comme un registre injoignable : revue L963, un ERESOLVE sur le verrou changé par la session est un rouge du lot, plus un environnement périmé). */
  function avecNpm<T>(echec: boolean, f: (appels: () => string[]) => T): T {
    const bin = join(dossierTemp('npm-'), 'bin'), log = join(bin, 'npm.log');
    mkdirSync(bin);
    writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$PWD $*" >> ${log}\n${echec ? 'rm -rf node_modules && mkdir node_modules && touch node_modules/partiel\necho "npm error code ENOTFOUND registre injoignable"\nexit 1' : 'rm -rf node_modules && mkdir node_modules && cp package-lock.json node_modules/.package-lock.json'}\n`);
    chmodSync(join(bin, 'npm'), 0o755);
    const avant = process.env.PATH;
    process.env.PATH = `${bin}:${avant}`;
    try { return f(() => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [])); } finally { process.env.PATH = avant; }
  }

  it('L906, L1057 : node_modules en retard, npm ci joué dans le worktree au lancement, avant la session, et pas de nouveau à la porte : intégré, l\'arbre principal intact', () => {
    const repo = depotPerime(), { l, out } = io();
    avecNpm(false, (appels) => {
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
      expect(relire(e).etat).toBe('integre');
      expect(appels()).toEqual([`${e.worktree} ci`]);
      const remis = l.findIndex((x) => new RegExp(`^cadence run ${e.id} \\(lancement\\) : \\./node_modules en retard sur \\./package-lock\\.json \\(1 écart\\(s\\)\\) : npm ci joué dans ${e.worktree} \\(\\d+,\\d s\\)`).test(x));
      expect(remis).toBeGreaterThanOrEqual(0);
      expect(remis).toBeLessThan(l.findIndex((x) => x.startsWith(`cadence run ${e.id} : session`)));
      expect(readFileSync(join(repo, 'node_modules', '.package-lock.json'), 'utf8')).toBe(lockfile('3.4.17')); // node_modules lié en dur : npm ci retire, il n'écrit pas dedans
    });
  });

  it('L1057 (retour du compte pro 03-12) : npm ci en échec au lancement : aucune session (0 $), ni worktree ni branche, état environnement-perime avec la cause et le geste', () => {
    const repo = depotPerime(), { l, out } = io(), appels: unknown[] = [];
    avecNpm(true, () => {
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out });
      const etat = relire(e);
      expect(appels).toHaveLength(0);
      expect(etat).toMatchObject({ etat: 'environnement-perime', cout_usd: 0, perime_au_lancement: true });
      expect(etat.detail).toContain(`cadence run ${e.id} (lancement) : environnement périmé, la porte du run le refuserait après le travail : aucune session lancée (0 $)`);
      expect(etat.detail).toContain('npm ci a échoué dans . (code 1');
      expect(etat.detail).toContain('tailwindcss 3.4.17 installé, 4.1.0 au lockfile');
      expect(etat.detail).toContain('| npm error code ENOTFOUND registre injoignable');
      expect(etat.detail).toContain(`remise à niveau : cd ${repo} && npm ci`); // le geste vise l'arbre principal, d'où le prochain run reprend ses node_modules
      expect(etat.detail).toContain('relance la même commande cadence run');
      expect(etat.detail).not.toContain('cadence run --reponse');
      expect(etat.detail).toContain('joué par le lancement du run parce que ./node_modules n\'est pas à jour');
      expect(l.join('\n')).toContain(`cadence run ${e.id} : environnement-perime · 0 s · 0.00 $`);
      expect(l.join('\n')).not.toContain(`cadence run ${e.id} : session`);
      expect(existsSync(e.worktree)).toBe(false);
      expect(git(repo, 'branch', '--list', e.branche)).toBe('');
      expect(readFileSync(join(repo, 'node_modules', '.package-lock.json'), 'utf8')).toBe(lockfile('3.4.17'));
      expect(readFileSync(join(repo, 'node_modules', 'dep', 'index.js'), 'utf8')).toBe('x');
      // rien à reprendre ; --liste le dit
      expect(() => repondreRun(e.id, repo, 'environnement remis à niveau', { exec: fauxClaude([]), out: () => {} })).toThrow(/n'a lancé aucune session \(environnement périmé au lancement, L1057\)/);
      expect(etatListe(etat).etat).toContain('L1057 : refusé au lancement, aucune session, 0 $, ni worktree ni branche');
    });
  });

  it('L1057 : l\'arbre principal remis à niveau, la même commande relancée part et s\'intègre', () => {
    const repo = depotPerime(), exec = fauxClaude([commite('fait.txt')]);
    avecNpm(true, (appels) => {
      expect(executerRun({ repo, demande: 'x', exec, out: () => {} }).etat).toBe('environnement-perime');
      rmSync(join(repo, 'node_modules', '.package-lock.json')); // npm ci à la main dans l'arbre principal
      writeFileSync(join(repo, 'node_modules', '.package-lock.json'), lockfile('4.1.0'));
      const e = executerRun({ repo, demande: 'x', exec, out: () => {} });
      expect(relire(e).etat).toBe('integre');
      expect(appels()).toHaveLength(1); // le seul npm ci, celui du premier lancement
    });
  });

  it('L1057 : CADENCE_PORTE_ENV=jouer, la session est lancée quand même et le lancement le dit', () => {
    const repo = depotPerime(), { l, out } = io(), appels: unknown[] = [];
    process.env.CADENCE_PORTE_ENV = 'jouer';
    try {
      avecNpm(true, () => {
        const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out });
        expect(appels).toHaveLength(1);
        expect(relire(e).perime_au_lancement).toBeUndefined();
        expect(l.join('\n')).toContain(`cadence run ${e.id} (lancement) : environnement périmé, session lancée quand même (CADENCE_PORTE_ENV=jouer)`);
      });
    } finally { delete process.env.CADENCE_PORTE_ENV; }
  });

  /** Dépôt à jour au lancement ; la session monte le lockfile (tailwindcss 4.1.0) : la porte le verra en retard. */
  function depotAJour(): string {
    const repo = depot('test -f fait.txt');
    writeFileSync(join(repo, 'package-lock.json'), lockfile('3.4.17'));
    writeFileSync(join(repo, 'node_modules', '.package-lock.json'), lockfile('3.4.17'));
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'lockfile');
    return repo;
  }
  const monte = (cwd: string) => { writeFileSync(join(cwd, 'package-lock.json'), lockfile('4.1.0')); commite('fait.txt')(cwd); };

  it('L906 : le lockfile change pendant la session et npm ci échoue à la porte : rien n\'est joué, aucune correction demandée, environnement-perime avec la reprise', () => {
    const repo = depotAJour(), { l, out } = io(), appels: unknown[] = [];
    avecNpm(true, () => {
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([monte], appels as never), out });
      const etat = relire(e);
      expect(etat.etat).toBe('environnement-perime');
      expect(etat.perime_au_lancement).toBeUndefined();
      expect(appels).toHaveLength(1);
      expect(etat.corrections).toBeUndefined();
      expect(etat.detail).toContain('porte du run : environnement périmé, rien n\'est joué');
      expect(etat.detail).toContain('npm ci a échoué dans . (code 1');
      expect(etat.detail).toContain(`remise à niveau : cd ${e.worktree} && npm ci`);
      expect(etat.detail).toContain(`cadence run --reponse ${e.id} "environnement remis à niveau"`);
      expect(l.join('\n')).toContain(`cadence run ${e.id} : environnement-perime`);
      // L906/t1 : le node_modules du worktree est celui d'avant (lié à l'arbre principal), l'installation partielle retirée ; l'arbre principal intact
      expect(readFileSync(join(e.worktree, 'node_modules', 'dep', 'index.js'), 'utf8')).toBe('x');
      expect(existsSync(join(e.worktree, 'node_modules', 'partiel'))).toBe(false);
      expect(readFileSync(join(repo, 'node_modules', '.package-lock.json'), 'utf8')).toBe(lockfile('3.4.17'));
    });
  });

  it('vécu 02-12 (run L868) : vitest 4 arrive dans la cible pendant le run (racine et v2/) ; après le rebase, npm ci dans les deux dossiers du worktree, et le run passe seul', () => {
    const repo = depot('test -f fait.txt');
    mkdirSync(join(repo, 'v2', 'node_modules'), { recursive: true });
    for (const d of [repo, join(repo, 'v2')]) {
      writeFileSync(join(d, 'package-lock.json'), lockfile('3.2.4', 'vitest'));
      writeFileSync(join(d, 'node_modules', '.package-lock.json'), lockfile('3.2.4', 'vitest'));
    }
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'vitest 3');
    /** Le lead intègre vitest 4 dans la cible pendant la session du run, puis remet son arbre à niveau (npm ci : fichiers neufs, pas réécrits en place). */
    const vitest4 = () => {
      for (const d of [repo, join(repo, 'v2')]) {
        writeFileSync(join(d, 'package-lock.json'), lockfile('4.1.12', 'vitest'));
        rmSync(join(d, 'node_modules', '.package-lock.json'));
        writeFileSync(join(d, 'node_modules', '.package-lock.json'), lockfile('4.1.12', 'vitest'));
      }
      git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'vitest 4 (L994)');
    };
    const { l, out } = io(), appels: unknown[] = [];
    avecNpm(false, (npm) => {
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([(cwd) => { commite('fait.txt')(cwd); vitest4(); }], appels as never), out });
      expect(relire(e).etat).toBe('integre');
      expect(appels).toHaveLength(1); // aucune session de correction, aucune reprise demandée
      expect(npm().sort()).toEqual([`${e.worktree} ci`, `${join(e.worktree, 'v2')} ci`].sort());
      expect(l.join('\n')).not.toContain('environnement-perime');
    });
  });

  // L963 : le lot monte le verrou ; un npm ci fait à la main ne porte pas la marque de la porte (scripts/verrou-lot.mjs), la porte rejoue donc
  // npm ci depuis le verrou du lot (comme la CI) avant de jouer, une seule fois : la porte suivante voit la marque.
  it('npm ci en échec à la porte, remis à niveau à la main puis --reponse : npm ci rejoué sur le verrou du lot (L963), la porte jouée et le run intégré', () => {
    const repo = depotAJour(), exec = fauxClaude([monte, () => {}]);
    const e1 = avecNpm(true, (appels) => {
      const e = executerRun({ repo, demande: 'x', exec, out: () => {} });
      expect(e.etat).toBe('environnement-perime');
      expect(appels()).toHaveLength(1);
      return e;
    });
    rmSync(join(e1.worktree, 'node_modules'), { recursive: true }); // npm ci à la main : node_modules refait, sans écrire dans les fichiers liés à l'arbre principal
    mkdirSync(join(e1.worktree, 'node_modules'));
    writeFileSync(join(e1.worktree, 'node_modules', '.package-lock.json'), lockfile('4.1.0'));
    avecNpm(false, (appels) => {
      const e2 = repondreRun(e1.id, repo, 'environnement remis à niveau', { exec, out: () => {} });
      expect(relire(e2).etat).toBe('integre');
      expect(appels()).toEqual([`${e1.worktree} ci`]);
    });
  });

  it('L963 : verrou monté par la session (npm install, écarts nuls) que npm ci refuse : porte rouge rendue à la session, qui corrige, npm ci rejoué, intégré', () => {
    const repo = depotAJour(), { l, out } = io(), appels: unknown[] = [];
    const bin = join(dossierTemp('npm-'), 'bin'), log = join(bin, 'npm.log');
    mkdirSync(bin); // npm ci refuse le verrou tant que le lot porte desaccord.txt (package.json et package-lock.json désaccordés)
    writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$PWD $*" >> ${log}\nif [ -f desaccord.txt ]; then echo "npm error \\\`npm ci\\\` can only install packages when your package.json and package-lock.json are in sync" >&2; exit 1; fi\n`
      + 'rm -rf node_modules && mkdir node_modules && cp package-lock.json node_modules/.package-lock.json\n');
    chmodSync(join(bin, 'npm'), 0o755);
    const npmInstall = (cwd: string) => { // la session monte le verrou et node_modules par npm install : versions à jour, aucun écart lu
      writeFileSync(join(cwd, 'package-lock.json'), lockfile('4.1.0'));
      rmSync(join(cwd, 'node_modules', '.package-lock.json'));
      writeFileSync(join(cwd, 'node_modules', '.package-lock.json'), lockfile('4.1.0'));
      writeFileSync(join(cwd, 'desaccord.txt'), '');
      commite('fait.txt')(cwd);
    };
    const corrige = (cwd: string) => { git(cwd, 'rm', '-q', 'desaccord.txt'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'verrou accordé'); };
    const avant = process.env.PATH;
    process.env.PATH = `${bin}:${avant}`;
    try {
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([npmInstall, corrige], appels as never), out });
      const etat = relire(e);
      expect(etat.etat).toBe('integre');
      expect(appels).toHaveLength(2); // le travail, puis la correction après porte rouge
      expect(etat.corrections?.map((c) => c.verte)).toEqual([true]);
      expect(etat.corrections?.[0].rouge).toContain('porte du run : le package-lock.json du lot est refusé par npm ci, comme il le sera en CI (L963)');
      expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([`${e.worktree} ci`, `${e.worktree} ci`]);
      expect(l.join('\n')).toContain('./package-lock.json changé par le lot (contre main) : npm ci joué');
      expect(l.join('\n')).not.toContain('environnement-perime');
    } finally { process.env.PATH = avant; }
  });
});

describe('cadence run : Node du PATH hors de engines.node (L764 b)', () => {
  it('la porte hérite du PATH de la session qui a lancé le run : Node 22.22.3 contre engines >=24, rien n\'est joué, la remise à niveau dit de relancer la session', () => {
    const repo = depot('test -f fait.txt');
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'x', engines: { node: '>=24' } }));
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'engines');
    const bin = join(dossierTemp('node-'), 'bin');
    mkdirSync(bin); writeFileSync(join(bin, 'node'), '#!/bin/sh\necho v22.22.3\n'); chmodSync(join(bin, 'node'), 0o755);
    const avant = process.env.PATH;
    process.env.PATH = `${bin}:${avant}`;
    try {
      const appels: unknown[] = [];
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out: () => {} });
      expect(relire(e).etat).toBe('environnement-perime');
      expect(appels).toHaveLength(0); // L1057 : refusé au lancement, avant toute session
      expect(relire(e)).toMatchObject({ cout_usd: 0, perime_au_lancement: true });
      expect(relire(e).detail).toContain('le Node du PATH de la porte est v22.22.3, package.json (engines.node) demande >=24');
      expect(relire(e).detail).toContain('relancer cette session');
    } finally { process.env.PATH = avant; }
  });
});
