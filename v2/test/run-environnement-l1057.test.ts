// L1057, revue r1 : (M1) au lancement, un monorepo aux dépendances remontées est vérifié sur ce que chaque dossier résout (scénario de Codex) ; (M2) --reponse
// sur un run rendu environnement-perime revérifie l'environnement avant d'appeler Claude ; (m4) --liste montre la cause et la commande du refus ; (m5) l'état
// du run est écrit avant le npm ci du lancement, et un Node refusé l'est avant tout npm ci.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { cmdRun } from '../src/run/cli.js';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const verrou = (deps: Record<string, string>) => JSON.stringify({ lockfileVersion: 3, packages: {
  '': { name: 'x', dependencies: Object.fromEntries(Object.keys(deps).map((n) => [n, `^${deps[n]}`])) },
  ...Object.fromEntries(Object.entries(deps).map(([n, v]) => [`node_modules/${n}`, { version: v }])) } });
const installe = (d: string, nom: string, v: string) => { mkdirSync(join(d, 'node_modules', nom), { recursive: true }); writeFileSync(join(d, 'node_modules', nom, 'package.json'), JSON.stringify({ name: nom, version: v })); };
const commit = (repo: string, m: string) => { git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', m); };
const ioListe = (cwd: string) => { const sortie: string[] = []; return { cwd, env: {}, now: () => new Date(), out: (l: string) => sortie.push(l), err: (l: string) => sortie.push(l), sortie }; };

/**
 * `f` joué avec un faux npm devant le PATH : il note « <dossier> ci » et l'état des runs du dépôt vus à ce moment, puis installe d'après package-lock.json
 * (chaque dépendance directe sous node_modules/<nom>), ou échoue comme un registre injoignable.
 */
function avecNpm<T>(repo: string, echec: boolean, f: (appels: () => string[]) => T): T {
  const bin = join(dossierTemp('npm-'), 'bin'), log = join(bin, 'npm.log'), runs = join(dirname(repo), '.cadence-run');
  mkdirSync(bin);
  const installer = `node -e 'const fs=require("fs");const l=JSON.parse(fs.readFileSync("package-lock.json"));for(const[k,v]of Object.entries(l.packages)){if(!k)continue;fs.mkdirSync(k,{recursive:true});fs.writeFileSync(k+"/package.json",JSON.stringify({version:v.version}))}'`;
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho "$PWD $* · états : $(cat ${runs}/*.json 2>/dev/null | grep -o '"etat": "[^"]*"' | tr '\\n' ' ')" >> ${log}\n`
    + (echec ? 'mkdir -p node_modules && touch node_modules/partiel\necho "npm error code E503 registre injoignable"\nexit 1\n' : `rm -rf node_modules && ${installer}\n`));
  chmodSync(join(bin, 'npm'), 0o755);
  const avant = process.env.PATH;
  process.env.PATH = `${bin}:${avant}`;
  try { return f(() => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [])); } finally { process.env.PATH = avant; }
}

/** Monorepo de Codex : la racine installe yaml 2.8.2 (node_modules ignoré, lié dans le worktree) ; frontend, sans node_modules, verrouille yaml 2.9.0. */
function monorepo(): string {
  const repo = depot('test -f fait.txt');
  writeFileSync(join(repo, 'package-lock.json'), verrou({ yaml: '2.8.2' }));
  installe(repo, 'yaml', '2.8.2');
  mkdirSync(join(repo, 'frontend'));
  writeFileSync(join(repo, 'frontend', 'package-lock.json'), verrou({ yaml: '2.9.0' }));
  commit(repo, 'monorepo');
  return repo;
}

describe('L1057 r1 (M1) : monorepo aux dépendances remontées, vérifié au lancement', () => {
  it('frontend résout yaml 2.8.2 au-dessus, verrou 2.9.0, npm ci en échec : refusé à 0 $, aucune session, la cause et le geste nomment frontend', () => {
    const repo = monorepo(), { out } = io(), appels: unknown[] = [];
    avecNpm(repo, true, (npm) => {
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out });
      const etat = relire(e);
      expect(appels).toHaveLength(0);
      expect(etat).toMatchObject({ etat: 'environnement-perime', cout_usd: 0, perime_au_lancement: true });
      expect(npm().map((l) => l.split(' ')[0])).toEqual([join(e.worktree, 'frontend')]);
      expect(etat.detail).toContain('npm ci a échoué dans frontend (code 1');
      expect(etat.detail).toContain('frontend n\'a pas de node_modules et résout ses dépendances au-dessus, en retard sur frontend/package-lock.json (1 écart(s) : yaml 2.8.2 installé, 2.9.0 au lockfile)');
      expect(etat.detail).toContain(`remise à niveau : cd ${join(repo, 'frontend')} && npm ci`);
      expect(existsSync(join(repo, 'frontend', 'node_modules'))).toBe(false);
    });
  });

  it('npm ci réussi dans frontend au lancement : la session part et le run s\'intègre', () => {
    const repo = monorepo(), appels: unknown[] = [];
    avecNpm(repo, false, (npm) => {
      const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out: () => {} });
      expect(relire(e).etat).toBe('integre');
      expect(appels).toHaveLength(1);
      expect(npm().map((l) => l.split(' ')[0])).toEqual([join(e.worktree, 'frontend')]);
    });
  });
});

/** Dépôt à jour au lancement ; la session monte le lockfile (tailwindcss 4.1.0) : la porte le verra en retard. */
function depotAJour(): string {
  const repo = depot('test -f fait.txt');
  writeFileSync(join(repo, 'package-lock.json'), verrou({ tailwindcss: '3.4.17' }));
  installe(repo, 'tailwindcss', '3.4.17');
  commit(repo, 'lockfile');
  return repo;
}
const monte = (cwd: string) => { writeFileSync(join(cwd, 'package-lock.json'), verrou({ tailwindcss: '4.1.0' })); commite('fait.txt')(cwd); };

describe('L1057 r1 (M2) : --reponse sur un run rendu environnement-perime revérifie l\'environnement avant Claude', () => {
  it('rendu à la porte, défaut non corrigé, --reponse : aucune session, coût inchangé, refus avec le geste', () => {
    const repo = depotAJour(), appels: unknown[] = [];
    avecNpm(repo, true, (npm) => {
      const exec = fauxClaude([monte, () => {}], appels as never);
      const e1 = executerRun({ repo, demande: 'x', exec, out: () => {} });
      expect(e1.etat).toBe('environnement-perime');
      const cout = relire(e1).cout_usd, { l, out } = io();
      expect(cout).toBeGreaterThan(0);
      expect(() => repondreRun(e1.id, repo, 'environnement remis à niveau', { exec, out })).toThrow(
        new RegExp(`cadence run ${e1.id} \\(reprise\\) : environnement toujours périmé : aucune session lancée \\(0 \\$\\)[^]*remise à niveau : cd ${e1.worktree} && npm ci[^]*puis : cadence run --reponse ${e1.id} 'environnement remis à niveau'`));
      expect(appels).toHaveLength(1);
      expect(relire(e1)).toMatchObject({ etat: 'environnement-perime', cout_usd: cout });
      expect(relire(e1).detail).toContain(`cadence run ${e1.id} (reprise) : environnement toujours périmé`);
      expect(npm()).toHaveLength(2); // la reprise a retenté npm ci, comme la porte
      expect(l.join('\n')).toContain('npm ci en échec dans .');
    });
  });

  it('rendu à la porte, défaut corrigé par npm ci de la reprise : la session reprend et le run s\'intègre', () => {
    const repo = depotAJour(), appels: unknown[] = [];
    const exec = fauxClaude([monte, () => {}], appels as never);
    const e1 = avecNpm(repo, true, () => executerRun({ repo, demande: 'x', exec, out: () => {} }));
    expect(e1.etat).toBe('environnement-perime');
    avecNpm(repo, false, () => {
      const e2 = repondreRun(e1.id, repo, 'environnement remis à niveau', { exec, out: () => {} });
      expect(relire(e2).etat).toBe('integre');
      expect(appels).toHaveLength(2);
    });
  });

  it('CADENCE_PORTE_ENV=jouer : la reprise appelle Claude quand même', () => {
    const repo = depotAJour(), appels: unknown[] = [];
    avecNpm(repo, true, () => {
      const exec = fauxClaude([monte, () => {}], appels as never);
      const e1 = executerRun({ repo, demande: 'x', exec, out: () => {} });
      process.env.CADENCE_PORTE_ENV = 'jouer';
      try { repondreRun(e1.id, repo, 'joue', { exec, out: () => {} }); } finally { delete process.env.CADENCE_PORTE_ENV; }
      expect(appels).toHaveLength(2);
    });
  });
});

describe('L1057 r1 (m4) : --liste montre la cause et la commande du refus', () => {
  it('refusé au lancement : cause et remise à niveau sous la ligne du run', async () => {
    const repo = monorepo();
    const e = avecNpm(repo, true, () => executerRun({ repo, demande: 'x', exec: fauxClaude([]), out: () => {} }));
    const l = ioListe(repo);
    expect(await cmdRun(['--liste'], l as never)).toBe(0);
    const i = l.sortie.findIndex((x) => x.startsWith(`${e.id}  environnement-perime`));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(l.sortie[i + 1]).toMatch(/^ {4}cause : npm ci a échoué dans frontend \(code 1, .*\), joué par le lancement du run parce que frontend n'a pas de node_modules/);
    expect(l.sortie[i + 1]).not.toContain('|');
    expect(l.sortie[i + 2]).toBe(`    remise à niveau : cd ${join(repo, 'frontend')} && npm ci`);
  });

  it('rendu à la porte : cause et remise à niveau aussi', async () => {
    const repo = depotAJour();
    const e = avecNpm(repo, true, () => executerRun({ repo, demande: 'x', exec: fauxClaude([monte]), out: () => {} }));
    const l = ioListe(repo);
    await cmdRun(['--liste'], l as never);
    expect(l.sortie.join('\n')).toContain(`    remise à niveau : cd ${e.worktree} && npm ci`);
    expect(l.sortie.join('\n')).toContain('    cause : npm ci a échoué dans . (code 1');
  });

  it('un run intégré n\'a pas ces lignes', async () => {
    const repo = depot();
    executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    const l = ioListe(repo);
    await cmdRun(['--liste'], l as never);
    expect(l.sortie.join('\n')).not.toContain('remise à niveau');
  });
});

describe('L1057 r1 (m5) : l\'état avant le npm ci du lancement, le Node avant npm ci', () => {
  it('pendant le npm ci du lancement, l\'état du run est déjà écrit (en-cours)', () => {
    const repo = monorepo();
    avecNpm(repo, false, (npm) => {
      executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
      expect(npm()[0]).toContain('états : "etat": "en-cours"');
    });
  });

  it('Node hors de engines.node et node_modules en retard : refusé au lancement sans npm ci', () => {
    const repo = depot('test -f fait.txt');
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'x', engines: { node: '>=24' } }));
    writeFileSync(join(repo, 'package-lock.json'), verrou({ yaml: '2.9.0' }));
    installe(repo, 'yaml', '2.8.2');
    commit(repo, 'engines');
    const bin = join(dossierTemp('node-'), 'bin');
    mkdirSync(bin); writeFileSync(join(bin, 'node'), '#!/bin/sh\necho v22.22.3\n'); chmodSync(join(bin, 'node'), 0o755);
    avecNpm(repo, false, (npm) => {
      const avant = process.env.PATH;
      process.env.PATH = `${bin}:${avant}`;
      try {
        const appels: unknown[] = [];
        const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')], appels as never), out: () => {} });
        expect(relire(e)).toMatchObject({ etat: 'environnement-perime', perime_au_lancement: true, cout_usd: 0 });
        expect(appels).toHaveLength(0);
        expect(npm()).toEqual([]);
        expect(relire(e).detail).toContain('le Node du PATH de la porte est v22.22.3, package.json (engines.node) demande >=24');
        expect(relire(e).detail).toContain(`remise à niveau : cd ${repo} && nvm install 24 && nvm use 24, puis relancer`); // L1061 : même forme que .nvmrc
      } finally { process.env.PATH = avant; }
    });
  });
});
