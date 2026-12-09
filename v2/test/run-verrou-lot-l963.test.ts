// L963 : dans cadence run, le verrou de dépendances changé par le lot est vérifié par npm ci avant la porte ; refusé (package.json et package-lock.json
// qui ne s'accordent pas, la CI le refuserait), c'est une porte rouge rendue à la session, pas un environnement périmé rendu au lead — écarts de
// versions ou non (revue L963, défaut majeur : le cas d'un lot qui monte une dépendance sans npm install).
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, fauxClaude, git } from './run-outils.js';
import { dossierTemp } from './temp.js';

const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const verrou = (deps: Record<string, string>, casse = false) => JSON.stringify({ lockfileVersion: 3, packages: {
  '': { name: 'x', ...(casse ? { casse: true } : {}), dependencies: Object.fromEntries(Object.keys(deps).map((n) => [n, `^${deps[n]}`])) },
  ...Object.fromEntries(Object.entries(deps).map(([n, v]) => [`node_modules/${n}`, { version: v }])) } });

/**
 * `f` joué avec un faux npm devant le PATH : il note son dossier, refuse un verrou marqué « casse » comme le vrai npm ci refuse un package-lock.json
 * qui ne suit pas package.json (EUSAGE), échoue comme un registre injoignable avec `reseau`, sinon installe d'après package-lock.json.
 */
function avecNpm<T>(f: (appels: () => string[]) => T, reseau = false): T {
  const bin = join(dossierTemp('npm-'), 'bin'), log = join(bin, 'npm.log');
  mkdirSync(bin);
  const installer = `node -e 'const fs=require("fs");const l=JSON.parse(fs.readFileSync("package-lock.json"));for(const[k,v]of Object.entries(l.packages)){if(!k)continue;fs.mkdirSync(k,{recursive:true});fs.writeFileSync(k+"/package.json",JSON.stringify({version:v.version}))}'`;
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$PWD $*" >> ${log}\n`
    + (reseau ? 'echo "npm error code E503 registre injoignable" >&2\nexit 1\n' : '')
    + 'if grep -q casse package-lock.json; then echo "npm error code EUSAGE" >&2; echo "npm error Missing: tailwindcss@4.1.0 from lock file" >&2; exit 1; fi\n'
    + `rm -rf node_modules && ${installer}\n`);
  chmodSync(join(bin, 'npm'), 0o755);
  const avant = process.env.PATH;
  process.env.PATH = `${bin}:${avant}`;
  try { return f(() => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [])); } finally { process.env.PATH = avant; }
}

/** Dépôt à jour (tailwindcss 3.4.17 verrouillé et installé). */
function depotAJour(): string {
  const repo = depot('test -f fait.txt');
  writeFileSync(join(repo, 'package-lock.json'), verrou({ tailwindcss: '3.4.17' }));
  mkdirSync(join(repo, 'node_modules', 'tailwindcss'), { recursive: true });
  writeFileSync(join(repo, 'node_modules', 'tailwindcss', 'package.json'), JSON.stringify({ name: 'tailwindcss', version: '3.4.17' }));
  git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'lockfile');
  return repo;
}
/** La session monte tailwindcss dans le verrou sans npm install (un écart : node_modules reste en 3.4.17), verrou refusé par npm ci si `casse`. */
const monte = (casse: boolean, version = '4.1.0') => (cwd: string) => { writeFileSync(join(cwd, 'package-lock.json'), verrou({ tailwindcss: version }, casse)); commite('fait.txt')(cwd); };
/** La correction : le verrou remis d'accord avec package.json, commité. */
const corrige = (cwd: string) => {
  writeFileSync(join(cwd, 'package-lock.json'), verrou({ tailwindcss: '4.1.0' }));
  git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'verrou corrigé');
};
const prompt = (a: { args: string[] }) => a.args.join(' ');

describe('L963 : verrou du lot refusé par npm ci dans cadence run', () => {
  it('avec écart de versions : porte rouge rendue à la session, qui corrige ; npm ci rejoué, le run s\'intègre', () => {
    const repo = depotAJour(), appels: { args: string[] }[] = [];
    avecNpm((npm) => {
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([monte(true), corrige], appels as never), out: () => {} });
      expect(relire(e).etat).toBe('integre');
      expect(appels).toHaveLength(2);
      expect(prompt(appels[1])).toContain('porte du run : le package-lock.json du lot est refusé par npm ci');
      expect(prompt(appels[1])).toContain('npm install dans ce dossier (package.json et package-lock.json accordés), puis commiter les deux ensemble');
      expect(npm()).toHaveLength(2);
    });
  });

  it('sans correction : porte-rouge (pas environnement-perime), le détail dit le verrou refusé et la correction', () => {
    const repo = depotAJour(), appels: unknown[] = [];
    avecNpm(() => {
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([monte(true), () => {}], appels as never), out: () => {} });
      const etat = relire(e);
      expect(etat.etat).not.toBe('environnement-perime');
      expect(etat.perime).toBeUndefined();
      expect(appels).toHaveLength(2);
      expect(JSON.stringify(etat)).toContain('le package-lock.json du lot est refusé par npm ci');
    });
  });

  it('sans écart de versions (verrou changé, même version installée), refusé : rouge rendu à la session aussi', () => {
    const repo = depotAJour(), appels: { args: string[] }[] = [];
    avecNpm((npm) => {
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([monte(true, '3.4.17'), corrige], appels as never), out: () => {} });
      expect(appels).toHaveLength(2);
      expect(prompt(appels[1])).toContain('le package-lock.json du lot est refusé par npm ci');
      expect(relire(e).etat).toBe('integre');
      expect(npm().length).toBeGreaterThanOrEqual(2);
    });
  });

  it('verrou changé accepté par npm ci, sans écart : npm ci joué une fois avant la porte, le run s\'intègre sans correction', () => {
    const repo = depotAJour(), appels: unknown[] = [];
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'x' }));
    git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'package.json');
    avecNpm((npm) => {
      const touche = (cwd: string) => { writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'x', description: 'lot' })); commite('fait.txt')(cwd); };
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([touche], appels as never), out: () => {} });
      expect(relire(e).etat).toBe('integre');
      expect(appels).toHaveLength(1);
      expect(npm()).toEqual([]); // package-lock.json inchangé : rien à vérifier
    });
    avecNpm((npm) => {
      const lot = (cwd: string) => { writeFileSync(join(cwd, 'package-lock.json'), verrou({ tailwindcss: '3.4.17' }).replace('"name":"x"', '"name":"x","version":"1.0.1"')); commite('autre.txt')(cwd); };
      const e = executerRun({ repo, demande: 'y', exec: fauxClaude([lot], appels as never), out: () => {} });
      expect(relire(e).etat).toBe('integre');
      expect(appels).toHaveLength(2);
      expect(npm()).toEqual([`${e.worktree} ci`]);
    });
  });

  it('échec réseau sur le verrou du lot : environnement-perime rendu au lead, aucune correction demandée', () => {
    const repo = depotAJour(), appels: unknown[] = [];
    avecNpm(() => {
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([monte(false)], appels as never), out: () => {} });
      expect(relire(e).etat).toBe('environnement-perime');
      expect(appels).toHaveLength(1);
    }, true);
  });
});
