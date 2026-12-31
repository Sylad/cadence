// L1239 (arbitrage de L1105) : un lien `file:` qui sort du dépôt pointait dans le vide dans le worktree d'un run (../.cadence-run/<worktree>).
// Données : l'installation est écrite par le vrai npm du PATH (lockfile, lockfile caché, liens), hors ligne ; le lien interne reprend la forme des
// espaces de travail du package-lock.json de discotheque (`node_modules/discotheque-backend` → `backend`), le worktree la place de ceux de cadence run.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copierDeps } from '../scripts/copie-run.mjs';
import { ecartsLockfile } from '../scripts/ecarts-lockfile.mjs';
import { remettreANiveau } from '../scripts/environnement-porte.mjs';
import { perimeALaReprise, perimeAuLancement, perimeDuRun } from '../scripts/environnement-run.mjs';
import { envNpm } from './env-npm.js';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const ecrire = (d: string, pj: object) => {
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'package.json'), JSON.stringify({ version: '1.0.0', ...pj }));
  writeFileSync(join(d, 'index.js'), `module.exports = ${JSON.stringify(d.split('/').at(-1))};\n`);
};
const npm = (d: string, ...a: string[]) => execFileSync('npm', a, { cwd: d, env: envNpm(), encoding: 'utf8', stdio: 'pipe' });

/** <racine>/discotheque (backend en espace de travail, voisin en file:../voisin) installé par npm ; le worktree du run dans <racine>/.cadence-run. */
function projet(): { repo: string; wt: string; voisin: string } {
  const racine = realpathSync(tempDir()), repo = join(racine, 'discotheque'), wt = join(racine, '.cadence-run', 'discotheque-x'), voisin = join(racine, 'voisin');
  ecrire(voisin, { name: 'voisin' });
  ecrire(join(repo, 'backend'), { name: 'discotheque-backend' });
  ecrire(repo, { name: 'discotheque', workspaces: ['backend'], dependencies: { voisin: 'file:../voisin' } });
  npm(repo, 'install', '--offline', '--no-audit', '--no-fund');
  ecrire(join(wt, 'backend'), { name: 'discotheque-backend' });
  for (const f of ['package.json', 'package-lock.json']) cpSync(join(repo, f), join(wt, f));
  return { repo, wt, voisin };
}
const charge = (d: string, nom: string) => execFileSync(process.execPath, ['-p', `require('${nom}')`], { cwd: d, encoding: 'utf8' }).trim();

describe('L1239 : un lien file: qui sort du dépôt est vivant dans le worktree du run', { timeout: 60_000 }, () => {
  it('refait vers sa cible vivante, chargé par Node ; le lien de l\'arbre principal n\'est pas changé', () => {
    const { repo, wt, voisin } = projet(), avant = readlinkSync(join(repo, 'node_modules', 'voisin'));
    copierDeps(repo, wt);
    expect(realpathSync(join(wt, 'node_modules', 'voisin'))).toBe(voisin);
    expect(charge(wt, 'voisin')).toBe('voisin');
    expect(readlinkSync(join(repo, 'node_modules', 'voisin'))).toBe(avant);
  });

  it('un lien interne (espace de travail) mène au backend du worktree, pas à celui de l\'arbre principal ; un lien mort reste tel quel', () => {
    const { repo, wt } = projet();
    symlinkSync('../../disparu', join(repo, 'node_modules', 'mort'));
    copierDeps(repo, wt);
    expect(realpathSync(join(wt, 'node_modules', 'discotheque-backend'))).toBe(join(wt, 'backend'));
    expect(readlinkSync(join(wt, 'node_modules', 'mort'))).toBe('../../disparu');
  });

  it('une dépendance déclarée qui est un lien vers un dossier hors du dépôt : ses liens internes restent dans la copie, ses sortants sont refaits', () => {
    const { repo, wt, voisin } = projet(), magasin = join(voisin, '..', 'magasin');
    ecrire(join(magasin, 'a'), { name: 'a' });
    symlinkSync('a', join(magasin, 'b'));
    symlinkSync('../voisin', join(magasin, 'v'));
    symlinkSync(magasin, join(repo, 'vendor'));
    copierDeps(repo, wt, { worktreeDeps: ['vendor'] });
    expect(realpathSync(join(wt, 'vendor', 'b'))).toBe(join(wt, 'vendor', 'a'));
    expect(realpathSync(join(wt, 'vendor', 'v'))).toBe(voisin);
  });

  it('porte.worktreeFiles : un lien sortant d\'un dossier copié est refait aussi', () => {
    const { repo, wt, voisin } = projet();
    mkdirSync(join(repo, 'frontend', 'dist'), { recursive: true });
    symlinkSync('../../../voisin', join(repo, 'frontend', 'dist', 'v'));
    copierDeps(repo, wt, { worktreeFiles: ['frontend/dist'] });
    expect(realpathSync(join(wt, 'frontend', 'dist', 'v'))).toBe(voisin);
  });
});

describe('L1239 : la vérification de l\'environnement du run accepte ce lien, et npm ci ne le recasse pas', { timeout: 60_000 }, () => {
  it('worktree à jour : aucun écart, npm ci n\'est pas joué', () => {
    const { repo, wt } = projet();
    copierDeps(repo, wt);
    expect(ecartsLockfile(wt)).toEqual([]);
    const r = remettreANiveau({ qui: 'test', racine: wt, arbre: repo, node: null, lancer: () => { throw new Error('npm ci joué'); } });
    expect(r).toMatchObject({ problemes: [], remis: [] });
  });

  it('un écart vrai fait jouer le vrai npm ci, qui repose le lien relatif : il reprend sa cible vivante, l\'environnement est à jour', () => {
    const { repo, wt, voisin } = projet();
    copierDeps(repo, wt);
    ecrire(join(wt, 'neuf'), { name: 'neuf' });
    writeFileSync(join(wt, 'package.json'), readFileSync(join(wt, 'package.json'), 'utf8').replace('"file:../voisin"', '"file:../voisin","neuf":"file:./neuf"'));
    // le verrou que la session aurait écrit : celui de npm, sans toucher node_modules
    npm(wt, 'install', '--package-lock-only', '--offline', '--no-audit', '--no-fund');
    const r = remettreANiveau({ qui: 'test', racine: wt, arbre: repo, env: envNpm(), node: null });
    expect(r.remis.map((m) => m.dossier)).toEqual([wt]);
    expect(lstatSync(join(wt, 'node_modules', 'neuf')).isSymbolicLink()).toBe(true);
    expect(realpathSync(join(wt, 'node_modules', 'voisin'))).toBe(voisin);
    expect(r.problemes).toEqual([]);
  });

  // Trouvé par la relecture : la session joue elle-même npm ci, son node_modules ne porte plus la cible vivante.
  it('npm ci joué par la session : le contrôle reprend la cible vivante dans l\'arbre principal', () => {
    const { repo, wt, voisin } = projet();
    copierDeps(repo, wt);
    npm(wt, 'ci', '--offline', '--no-audit', '--no-fund');
    expect(existsSync(join(wt, 'node_modules', 'voisin'))).toBe(false);
    const r = remettreANiveau({ qui: 'test', racine: wt, arbre: repo, env: envNpm(), node: null });
    expect(r.problemes).toEqual([]);
    expect(realpathSync(join(wt, 'node_modules', 'voisin'))).toBe(voisin);
  });

  it('node_modules retiré par la session, un autre au-dessus en retard : npm ci joue sans ancien, la cible vient de l\'arbre principal', () => {
    const { repo, wt, voisin } = projet();
    ecrire(join(wt, '..', 'node_modules', 'voisin'), { name: 'voisin', version: '0.9.0' }); // ce que Node trouve depuis le worktree sans node_modules
    const r = remettreANiveau({ qui: 'test', racine: wt, arbre: repo, env: envNpm(), node: null });
    expect(r.remis).toHaveLength(1);
    expect(r.problemes).toEqual([]);
    expect(realpathSync(join(wt, 'node_modules', 'voisin'))).toBe(voisin);
  });

  it('la session passe la dépendance à un autre voisin : le vrai npm ci joue, le lien ne garde pas le premier voisin, et l\'écart est dit', () => {
    const { repo, wt, voisin } = projet();
    copierDeps(repo, wt);
    for (const f of ['package.json', 'package-lock.json']) writeFileSync(join(wt, f), readFileSync(join(wt, f), 'utf8').replaceAll('../voisin', '../voisin2'));
    ecrire(`${voisin}2`, { name: 'voisin' });
    expect(ecartsLockfile(wt)).toEqual(['voisin lien vers ../voisin installé, vers ../voisin2 au lockfile']);
    const r = remettreANiveau({ qui: 'test', racine: wt, arbre: repo, env: envNpm(), node: null });
    expect(r.remis).toHaveLength(1);
    expect(existsSync(join(wt, 'node_modules', 'voisin'))).toBe(false);
    expect(ecartsLockfile(wt)).toEqual(['voisin absent (lien vers ../voisin2 au lockfile)']);
  });

  // Revue du 31-12 : la porte du run n'indiquait pas l'arbre principal ; les cas ci-dessus le donnaient à sa place. Ceux-ci passent par elle.
  it.each([
    ['la session a joué npm ci', (wt: string) => { npm(wt, 'ci', '--offline', '--no-audit', '--no-fund'); }],
    ['la session a retiré son node_modules, un autre au-dessus en retard', (wt: string) => {
      rmSync(join(wt, 'node_modules'), { recursive: true });
      ecrire(join(wt, '..', 'node_modules', 'voisin'), { name: 'voisin', version: '0.9.0' });
    }],
  ])('porte du run, %s : la cible vivante vient de l\'arbre principal', (_, session) => {
    const { repo, wt, voisin } = projet();
    copierDeps(repo, wt);
    session(wt);
    expect(perimeDuRun({ id: 'r1', repo, worktree: wt }, () => {}, envNpm())).toBeNull();
    expect(realpathSync(join(wt, 'node_modules', 'voisin'))).toBe(voisin);
  });

  // Le geste que la porte conseille (npm ci dans le worktree) repose le lien mort : la reprise doit le refaire elle-même.
  it.each([
    ['npm ci', ['ci']],
    ['npm install d\'un paquet', ['install', './neuf']],
  ])('%s par la session : la porte passe, et --reponse aussi après le même geste', (_, geste) => {
    const { repo, wt, voisin } = projet();
    copierDeps(repo, wt);
    ecrire(join(wt, 'neuf'), { name: 'neuf' });
    const jouer = () => { npm(wt, ...geste, '--offline', '--no-audit', '--no-fund'); expect(existsSync(join(wt, 'node_modules', 'voisin'))).toBe(false); };
    const vivant = () => expect(realpathSync(join(wt, 'node_modules', 'voisin'))).toBe(voisin);
    jouer();
    expect(perimeDuRun({ id: 'r1', repo, worktree: wt }, () => {}, envNpm())).toBeNull();
    vivant();
    jouer();
    const e = { id: 'r1', repo, worktree: wt, etat: 'environnement-perime' };
    expect(perimeALaReprise(e, () => {}, 'ok', envNpm())).toBeNull();
    vivant();
  });

  // Son propre voisin : le même qu'à la racine serait trouvé par Node au-dessus, et le lien mort du sous-dossier ne se verrait pas.
  it('un projet en sous-dossier : la cible vivante vient du même sous-dossier de l\'arbre principal, à la porte et à la reprise', () => {
    const { repo, wt, voisin } = projet(), front = join(repo, 'front'), copie = join(wt, 'front'), outil = join(voisin, '..', 'outil');
    ecrire(outil, { name: 'outil' });
    ecrire(front, { name: 'front', dependencies: { outil: 'file:../../outil' } });
    npm(front, 'install', '--workspaces=false', '--offline', '--no-audit', '--no-fund');
    ecrire(copie, { name: 'front', dependencies: { outil: 'file:../../outil' } });
    cpSync(join(front, 'package-lock.json'), join(copie, 'package-lock.json'));
    copierDeps(repo, wt);
    for (const controle of [
      () => perimeDuRun({ id: 'r1', repo, worktree: wt }, () => {}, envNpm()),
      () => perimeALaReprise({ id: 'r1', repo, worktree: wt, etat: 'environnement-perime' }, () => {}, 'ok', envNpm()),
    ]) {
      npm(copie, 'ci', '--workspaces=false', '--offline', '--no-audit', '--no-fund');
      expect(existsSync(join(copie, 'node_modules', 'outil'))).toBe(false);
      expect(controle()).toBeNull();
      expect(realpathSync(join(copie, 'node_modules', 'outil'))).toBe(outil);
    }
  });

  it('porte du run, npm ci en échec : la remise à niveau nomme le worktree, pas l\'arbre principal au verrou différent', () => {
    const { repo, wt } = projet();
    copierDeps(repo, wt);
    writeFileSync(join(wt, 'package.json'), readFileSync(join(wt, 'package.json'), 'utf8').replace('"file:../voisin"', '"file:../voisin","absent-du-cache-l1239":"1.0.0"'));
    const lock = JSON.parse(readFileSync(join(wt, 'package-lock.json'), 'utf8')) as { packages: Record<string, object> };
    lock.packages['node_modules/absent-du-cache-l1239'] = { version: '1.0.0', resolved: 'https://registry.npmjs.org/absent-du-cache-l1239/-/absent-du-cache-l1239-1.0.0.tgz' };
    writeFileSync(join(wt, 'package-lock.json'), JSON.stringify(lock));
    const r = perimeDuRun({ id: 'r1', repo, worktree: wt }, () => {}, envNpm());
    expect(r).toContain(`remise à niveau : cd ${wt} && npm ci`);
  });

  it('un lien vers un autre dossier que celui du verrou reste un écart quand la cible du verrou existe ; un lien mort aussi', () => {
    const { repo } = projet(), nm = join(repo, 'node_modules');
    execFileSync('ln', ['-sfn', '../backend', join(nm, 'voisin')]);
    expect(ecartsLockfile(repo)).toEqual(['voisin lien vers backend installé, vers ../voisin au lockfile']);
    execFileSync('ln', ['-sfn', '../../disparu', join(nm, 'voisin')]);
    expect(existsSync(join(nm, 'voisin'))).toBe(false);
    expect(ecartsLockfile(repo)).toEqual(['voisin absent (lien vers ../voisin au lockfile)']);
  });
});

// L1355 (revue de L1239, défaut 1 : preuves rejouées de .cadence/revues/cadence-L1239.md, « vendor/x » déclaré en file:vendor/x et « v » en file:./v).
// La session supprime dans le worktree un paquet interne encore déclaré : sa copie restée dans l'arbre principal ne doit pas en revenir.
describe('L1355 : un paquet interne supprimé par la session ne revient pas de l\'arbre principal', { timeout: 120_000 }, () => {
  const NPM = ['--offline', '--no-audit', '--no-fund', '--workspaces=false'];
  /** Le projet, plus `x` déclaré en `spec` dans le dossier `sous` ('' : la racine) ; `vendor/x` à la racine du dépôt, dans l'arbre et le worktree. */
  function interne(spec = 'file:vendor/x', sous = '') {
    const p = projet(), ici = join(p.repo, sous), la = join(p.wt, sous);
    for (const d of [p.repo, p.wt]) ecrire(join(d, 'vendor', 'x'), { name: 'x' });
    ecrire(ici, { name: 'app', dependencies: { x: spec, voisin: `file:${sous ? '../' : ''}../voisin` } });
    rmSync(join(ici, 'package-lock.json'), { force: true });
    npm(ici, 'install', ...NPM);
    mkdirSync(la, { recursive: true });
    for (const f of ['package.json', 'package-lock.json']) cpSync(join(ici, f), join(la, f));
    copierDeps(p.repo, p.wt);
    return { ...p, la };
  }
  const porte = (repo: string, wt: string) => perimeDuRun({ id: 'r1', repo, worktree: wt }, () => {}, envNpm());
  const reprise = (repo: string, wt: string) => perimeALaReprise({ id: 'r1', repo, worktree: wt, etat: 'environnement-perime' }, () => {}, 'ok', envNpm());
  const refuse = (r: unknown, la: string) => {
    expect(r).toContain('x absent (lien vers ');
    expect(r).toContain("remise à niveau : introuvable(s) dans ce dossier de travail, présent(s) dans l'arbre principal, d'où rien n'est repris : vendor/x — ");
    expect(existsSync(join(la, 'node_modules', 'x'))).toBe(false);
    expect(() => execFileSync(process.execPath, ['-p', "require('x')"], { cwd: la, stdio: 'pipe' })).toThrow(/Cannot find module/);
  };

  it.each([
    ['la porte', 'file:vendor/x', '', false, porte],
    ['la porte, après un npm ci de la session', 'file:./vendor/x', '', true, porte],
    ['la reprise', 'file:vendor/x', '', false, reprise],
    ['la reprise, après un npm ci de la session', 'file:./vendor/x', '', true, reprise],
    ['la porte, projet en sous-dossier (cible hors de lui, dans le dépôt)', 'file:../vendor/x', 'front', true, porte],
  ])('%s (%s) refuse, et ne charge pas la copie de l\'arbre principal ; le voisin sortant reste vivant', (_, spec, sous, ci, controle) => {
    const { repo, wt, la, voisin } = interne(spec, sous);
    rmSync(join(wt, 'vendor'), { recursive: true });
    if (ci) npm(la, 'ci', ...NPM);
    refuse(controle(repo, wt), la);
    expect(realpathSync(join(la, 'node_modules', 'voisin'))).toBe(voisin);
  });

  it('le paquet gardé par la session : la porte passe et charge celui du worktree', () => {
    const { repo, wt } = interne();
    npm(wt, 'ci', ...NPM);
    expect(porte(repo, wt)).toBeNull();
    expect(realpathSync(join(wt, 'node_modules', 'x'))).toBe(join(wt, 'vendor', 'x'));
  });

  it('un voisin dont le nom commence par celui du dépôt n\'est pas pris pour un paquet interne', () => {
    const { repo, wt } = projet(), voisin = `${repo}-outils`;
    ecrire(voisin, { name: 'outils' });
    ecrire(repo, { name: 'discotheque', dependencies: { outils: 'file:../discotheque-outils' } });
    npm(repo, 'install', ...NPM);
    for (const f of ['package.json', 'package-lock.json']) cpSync(join(repo, f), join(wt, f));
    copierDeps(repo, wt);
    npm(wt, 'ci', ...NPM);
    expect(porte(repo, wt)).toBeNull();
    expect(realpathSync(join(wt, 'node_modules', 'outils'))).toBe(voisin);
  });

  it.each([
    ['remettre le paquet', (wt: string) => ecrire(join(wt, 'vendor', 'x'), { name: 'x' })],
    ['l\'ôter de package.json', (wt: string) => ecrire(wt, { name: 'app', dependencies: { voisin: 'file:../voisin' } })],
  ])('le geste conseillé, %s, puis la commande citée : la reprise passe', (_, geste) => {
    const { repo, wt } = interne();
    rmSync(join(wt, 'vendor'), { recursive: true });
    const commande = /puis : (cd .* && npm install)$/m.exec(String(porte(repo, wt)))?.[1];
    expect(commande).toBe(`cd ${wt} && npm install`);
    geste(wt);
    execFileSync('bash', ['-c', commande!], { env: envNpm(), stdio: 'pipe' });
    expect(reprise(repo, wt)).toBeNull();
  });

  // Trouvés par la relecture de L1355.
  it('vendor/x lien vers src/x du dépôt, supprimé seul : le geste nomme vendor/x, pas src/x resté là ; déclaré deux fois, il est cité une fois', () => {
    const { repo, wt } = projet();
    for (const d of [repo, wt]) {
      ecrire(join(d, 'src', 'x'), { name: 'x' });
      mkdirSync(join(d, 'vendor'));
      symlinkSync('../src/x', join(d, 'vendor', 'x'));
    }
    ecrire(repo, { name: 'app', dependencies: { x: 'file:vendor/x', y: 'file:vendor/x' } });
    npm(repo, 'install', ...NPM);
    for (const f of ['package.json', 'package-lock.json']) cpSync(join(repo, f), join(wt, f));
    copierDeps(repo, wt);
    rmSync(join(wt, 'vendor'), { recursive: true });
    expect(existsSync(join(wt, 'src', 'x'))).toBe(true);
    refuse(porte(repo, wt), wt);
    mkdirSync(join(wt, 'vendor'));
    symlinkSync('../src/x', join(wt, 'vendor', 'x'));
    expect(porte(repo, wt)).toBeNull();
    expect(realpathSync(join(wt, 'node_modules', 'x'))).toBe(join(wt, 'src', 'x'));
  });

  it('optionnel (L1200) et supprimé : la porte passe sans lui, jamais avec la copie de l\'arbre principal', () => {
    const { repo, wt } = interne();
    for (const d of [repo, wt]) ecrire(d, { name: 'app', optionalDependencies: { x: 'file:vendor/x' } });
    npm(repo, 'install', ...NPM);
    cpSync(join(repo, 'package-lock.json'), join(wt, 'package-lock.json'));
    rmSync(join(wt, 'vendor'), { recursive: true });
    expect(porte(repo, wt)).toBeNull();
    expect(existsSync(join(wt, 'node_modules', 'x'))).toBe(false);
  });

  // Copie jetable (verify --gate) et lancement d'un run : le dossier de travail est retiré après le refus, le geste se fait dans l'arbre principal.
  it('au lancement, un paquet interne absent du commit est refusé ; nommé dans porte.worktreeFiles, il est copié et le lancement passe', () => {
    const { repo, wt } = interne(), e = { id: 'r1', repo, worktree: wt };
    rmSync(join(wt, 'vendor'), { recursive: true });
    const r = perimeAuLancement(e, () => {}, envNpm());
    refuse(r, wt);
    expect(r).toContain('vendor/x — à commiter, à nommer dans porte.worktreeFiles de cadence.yaml, ou à ôter de package.json');
    expect(r).not.toContain(`cd ${wt}`);
    copierDeps(repo, wt, { worktreeFiles: ['vendor/x'] });
    expect(perimeAuLancement(e, () => {}, envNpm())).toBeNull();
    expect(realpathSync(join(wt, 'node_modules', 'x'))).toBe(join(wt, 'vendor', 'x'));
  });
});
